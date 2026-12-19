// The radial hangar: every slot's upgrade tree round the mech, on the canvas the mech is drawn in. ui/hangar.js says
// what is in it (a model, below) and what a pick means; ui/ringlayout.js says where everything rests; the preview
// (ui/preview.js: the game's Phaser renderer, or its 2D schematic before the game is up) draws the mech and calls
// paint() each frame to draw the rest in the same canvas, in the same world.
//
// What you can do with it:
//   drag empty space       pan               wheel / pinch     zoom round the pointer
//   click a seed or node   fly in to that tree (a node of the tree you are in: fit it)
//   drag a node            pull it out of place; it springs back, its branch trailing after it
//   right-click / Delete   clear that slot   Esc / double-click empty space: back to the whole ring
//   arrow keys             move between nodes; Enter fits; Tab leaves the canvas
// A part carries no text unless it is hovered or has the keyboard's focus: then its name and cost, and a card with what
// it does (setCard). The chips of the tree flown into (the fitted part's mods and options) always show their names and
// costs, and a name is as good to click as its chip.
//
// createRing(canvas, { onPick, onClear, onHover, onToggle, onFocusSeed, invalidate }) -> {
//   set(model)          what to show (see below)
//   view()              the camera: { s (CSS px per metre), ox, oy (the world point at the canvas centre) }
//   toScreen(x, y)      a world point (metres) -> CSS px on the canvas; ringBox(): the whole ring's world box
//   panBy(dx, dy), wheel(e), refit(): move the camera from things laid over the canvas; refit frames the whole again
//   tick(dt)            advance the animations; true while anything still moves (the renderer keeps drawing)
//   paint(target)       draw: { kind: '2d', g, toPx(x, y), u (device px per CSS px) } or
//                       { kind: 'phaser', scene, metal, P(x, y) -> world px, zoom (camera), k (render px per CSS px), depth }
//   setCard(card|null)  the card of the hovered node: { key, title, cost, bad, desc, change }
//   onAnchor({ x, y, r, w, h })   each paint: the core and the points ring's radius on screen (CSS px), and the canvas size;
//                                 may return the box ({ x0, y0, x1, y1 }) of what it placed there: names keep clear of it
//   focusSeed(key|null), overview(), focus(), destroy()
// }
// model: {
//   hub,                         metres from the core to the seeds (the mech's size decides it)
//   seeds: [{ key, tree }],      ringlayout seedTree roots, in ring order
//   nodes: Map key -> { key, kind ('seed' | 'section' | 'node'), icon: { kind, id }, name, cost ('+2' | ''),
//                       bad, state, overview (shown on the whole ring), families (flown into, its families show beside
//                       the part it holds), aria, data }
//   chips: [{ key, at (a node key), name, on, bad, aria, data }]   a fitted part's mods and options, round it
// }
// state: on (fitted) | next (affordable, ahead of what is fitted) | open (affordable alternative) | ahead (further
//        down, not affordable yet) | behind (paid for on the way) | off (another branch / out of reach) |
//        seed | blank (an empty slot's seed: a quiet "+") | section
import { ringLayout, boxOf, fitBox, elasticStep, chipLabels } from './ringlayout.js';
import { navPick } from './treelayout.js';
import { iconCanvas, ICON_INK, SLOT_INK } from './iconraster.js';
import { reducedMotion } from './dom.js';

export const SIZES = { seed: 0.62, section: 0.36, node: 0.46, chip: 0.24 };   // disc radii, metres at BASE_HUB
// The ring is laid out for a hub of BASE_HUB metres and scaled with the mech (unit = hub / BASE_HUB), so a bigger
// mech does not shrink the icons on screen: the camera zooms out, the ring keeps its size, and the meter grid behind
// it (one line a metre) is what shows how big the mech is.
const BASE_HUB = 5.2;
const DRAG_PX = 5;                 // a press that moves less than this is a click
const ZOOM = { min: 3, max: 150 };
const CAM_RATE = 9;                // how fast the camera eases to a target (1/s)
const VIS_RATE = 10;               // how fast a node fades in or out
const HOVER_RATE = 14;
const GLIDE_RATE = 9;
const DOUBLE_MS = 230;             // two clicks within this are a double-click
const PART_HOLD = 40;              // CSS px the pointer may stray from where it found a part before it lets go
const NUDGE = { zoom: 0.1, pan: 0.38, rate: 6, kickZoom: 0, kickPan: 0, kickRate: 3.2, flashRate: 3 };   // a hovered part draws the view well over towards it; a click only flashes it
const LEAN = { reach: 120, most: 9, rate: 12 };   // CSS px: how near the pointer must be, and the most a node leans

const css = (name, fallback) => (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '') || fallback;
const hexNum = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c.trim()); return m ? parseInt(m[1], 16) : 0xffffff; };

export function createRing(canvas, { onPick, onClear, onHover, onToggle, onFocusSeed, invalidate, partAt, onAnchor, fixture } = {}) {
  let model = { hub: 5.2, seeds: [], nodes: new Map(), chips: [] };
  let U = 1;                       // metres per layout metre: model.hub / BASE_HUB
  let layout = new Map(), layoutKey = '';   // where the shown nodes rest (only those: a tree takes the room it shows)
  let seedMap = new Map(), parentMap = new Map();   // every node's seed and parent, shown or not
  let dispParent = new Map();      // key -> the shown node it is drawn hanging from
  const anim = new Map();          // key -> { x, y } where a node is drawn, easing to its rest (and back home when hidden)
  let focusSeed = null;            // the seed flown into, or null: the whole ring
  let ringBox = null;              // the whole ring's world box (metres), as last laid out with no tree flown into
  const cam = { s: 30, ox: 0, oy: 0 };
  let target = null;               // where the camera is easing to, or null
  let userMoved = false;           // the pilot panned or zoomed since the last fit: a resize keeps their view
  let hoverKey = null, kbKey = null, card = null;
  const vis = new Map();           // key -> 0..1 how shown a node is
  const hot = new Map();           // key -> 0..1 hover glow
  const pull = new Map();          // key -> { x, y, vx, vy, held } elastic offset of a dragged node (metres)
  const lean = new Map();          // key -> { x, y } how far a node leans towards the resting pointer (metres)
  let ptr = null;                  // the pointer over the canvas while nothing is pressed (CSS px), or null
  let lastSize = { w: 0, h: 0 };
  let alive = true;
  const ink = {};
  const loadInk = () => Object.assign(ink, {
    cold: css('--cold', '#5ccaf0'), tx: css('--tx', '#e8ecef'), tx2: css('--tx2', '#a9b3bd'), tx3: css('--tx3', '#6c7682'),
    bad: css('--bad', '#f8665e'), rule: css('--rule', '#232a33'), ruleHi: css('--rule-hi', '#3a434f'), bg: css('--bg', '#0b0d10'),
    hot: css('--hot', '#ff8a3d'), ok: css('--ok', '#7fd18b'),
  });
  loadInk();
  const poke = () => invalidate?.();

  // ---- the model and its layout ----
  function set(next) {
    model = next;
    U = Math.max(0.5, (next.hub || BASE_HUB) / BASE_HUB);
    seedMap = new Map(); parentMap = new Map();
    for (const s of next.seeds) {
      const visit = (n, parent) => { seedMap.set(n.key, s.key); parentMap.set(n.key, parent); for (const c of n.children || []) visit(c, n.key); };
      visit(s.tree, null);
    }
    relayout();
    for (const k of [...vis.keys()]) if (!next.nodes.has(k) && !k.startsWith('chip:')) vis.delete(k);
    if (hoverKey && !hoverKey.startsWith('chip:') && !shownTarget(hoverKey)) hoverKey = null;
    if (kbKey && !next.nodes.has(kbKey)) kbKey = null;
    if (!lastSize.w) fitNow(); else if (!userMoved) aim(fitTarget());
    poke();
  }
  const seedOf = (key) => seedMap.get(key) ?? null;
  // Shown: on the whole ring, what is fitted and the next step from it; flown into, the whole of that tree, and the
  // other trees fold back to their seeds.
  // Inside the tree flown into, a branch opens one layer at a time: the seed's own children, the path to what is
  // fitted (fitted and bought), and the children of the node last clicked (and of the nodes on its way down). Clicking
  // another node closes the branch that was open, so neighbouring families stay folded.
  const openNode = new Map();      // seed key -> the node whose children are revealed
  // The open node and the nodes on its way down; not a part already bought or fitted on the way (its seed or section
  // stands in for it, and its other children are no longer next).
  function openSet(seed) {
    const set = new Set([seed]);
    const first = openNode.get(seed);
    for (let at = first, g = 0; at && g < 40; at = parentMap.get(at), g++) {
      const st = model.nodes.get(at)?.state;
      if (at !== first && (st === 'on' || st === 'behind')) break;
      set.add(at);
    }
    return set;
  }
  // Sections that cannot be emptied show their families again on asking (right-click, the Change chip).
  const choosing = new Set();
  // A double-click opens a node's whole tree: seed key -> that node.
  const fullNode = new Map();
  const underFull = (seed, key) => {
    const top = fullNode.get(seed);
    if (!top) return false;
    for (let at = parentMap.get(key), g = 0; at && g < 40; at = parentMap.get(at), g++) if (at === top) return true;
    return false;
  };
  const shownTarget = (key) => {
    const n = model.nodes.get(key);
    if (!n) return false;
    if (n.kind === 'seed') return true;
    const seed = seedOf(key);
    // A whole tree: everything, in its true shape. The fitted part is left out (its seed or section shows it) unless
    // parts bought on the way to it are drawn too, which it must hang from.
    if (focusSeed && seed === focusSeed && underFull(seed, key)) return n.state !== 'on' || model.nodes.get(parentMap.get(key))?.state === 'behind';
    if (!focusSeed) return n.overview;
    if (seed !== focusSeed) return false;
    // A slot with a part in it: the seed is that part, so the tree shows what grows from it, not the part again.
    if (n.kind === 'section') return true;
    // Under a seed or section that stands for its fitted part: show what grows from it, not the part again (nor the
    // other families: Back steps down to them).
    let holder = null;
    for (let at = parentMap.get(key), g = 0; at && g < 40; at = parentMap.get(at), g++) {
      const h = model.nodes.get(at);
      if (h && (h.kind === 'seed' || h.kind === 'section')) { if (h.state === 'seedOn') holder = at; break; }
    }
    if (holder) {
      if (n.overview) return true;
      // Choosing again (a section that cannot be emptied, or a seed that always offers them: families): its families,
      // beside the part it holds.
      if ((choosing.has(holder) || model.nodes.get(holder).families) && parentMap.get(key) === holder && n.state !== 'on' && n.state !== 'behind') return true;
      const open = openSet(seed); open.delete(holder); open.delete(seed);
      return open.has(parentMap.get(key)) && n.state !== 'on' && n.state !== 'behind';
    }
    if (n.overview || n.state === 'on' || n.state === 'behind') return true;
    return openSet(seed).has(parentMap.get(key));
  };
  // Lays out only the shown nodes: a tree on the whole ring is small, so it sits close; the tree flown into gets most
  // of the circle. Recomputed when what is shown changes; nodes glide to their new places (tick).
  function relayout() {
    const shown = [...model.nodes.keys()].filter(shownTarget);
    const key = `${model.hub.toFixed(2)}|${focusSeed}|${shown.join(',')}`;
    if (key === layoutKey) return;
    layoutKey = key;
    const keep = new Set(shown);
    // A hidden node passes its shown descendants up to its nearest shown ancestor (a slot's seed stands for the part in
    // it, so its next upgrades hang straight off the seed); dispParent says which node each one is drawn from.
    dispParent = new Map();
    const lift = (n, shownAt) => {
      const out = [];
      for (const c of n.children || []) {
        if (keep.has(c.key)) { dispParent.set(c.key, shownAt); out.push({ ...c, children: lift(c, c.key) }); } else out.push(...lift(c, shownAt));
      }
      return out;
    };
    const prune = (root) => ({ ...root, children: lift(root, root.key) });
    const total = model.seeds.reduce((t, s) => t + (s.share ?? 1), 0) || 1;
    layout = ringLayout(model.seeds.map((s) => ({
      key: s.key, root: prune(s.tree), share: s.share,
      // Flown into, the other trees are folded: even an empty slot's (a small share) may spread wide, so it stays close.
      span: s.key === focusSeed ? Math.min(Math.PI * 1.25, Math.max(2.4, ((Math.PI * 2 * (s.share ?? 1)) / total) * 2.6)) : undefined,
    })), { hub: BASE_HUB });
    for (const p of layout.values()) { p.x *= U; p.y *= U; if (typeof p.r === 'number') p.r *= U; }
    if (!focusSeed) { const r = model.hub + 1.2 * U; ringBox = boxOf([...layout.values(), { x: -r, y: -r }, { x: r, y: r }], 1.6 * U); }
    if (!anim.size) for (const [k, p] of layout) anim.set(k, { x: p.x, y: p.y });
  }

  // ---- the camera ----
  const size = () => ({ w: canvas.clientWidth || 1, h: canvas.clientHeight || 1 });
  function fitTarget() {
    const { w, h } = size();
    const pts = [{ x: 0, y: 0 }];
    for (const [k, p] of layout) if (shownTarget(k) && (!focusSeed || p.seed === focusSeed)) pts.push(p);
    if (!focusSeed) { const r = model.hub + 1.2 * U; pts.push({ x: -r, y: -r }, { x: r, y: r }); }
    const box = boxOf(pts, 1.6 * U);
    // Something else standing on the floor (the hangar's controls board) is part of the whole ring's view.
    const f = !focusSeed && fixture?.();
    if (f) { box.x0 = Math.min(box.x0, f.x0); box.y0 = Math.min(box.y0, f.y0); box.x1 = Math.max(box.x1, f.x1); box.y1 = Math.max(box.y1, f.y1); }
    const t = fitBox(box, w, h, { margin: focusSeed ? 56 : 40, maxS: (focusSeed ? 70 : 60) / U, minS: ZOOM.min / U });
    return t;
  }
  function aim(t) { target = t; userMoved = false; poke(); }
  function fitNow() { const t = fitTarget(); Object.assign(cam, t); target = null; lastSize = size(); }
  function zoomAt(px, py, factor) {
    const { w, h } = size();
    const wx = cam.ox + (px - w / 2) / cam.s, wy = cam.oy + (py - h / 2) / cam.s;
    cam.s = Math.max(ZOOM.min / U, Math.min(ZOOM.max / U, cam.s * factor));
    cam.ox = wx - (px - w / 2) / cam.s; cam.oy = wy - (py - h / 2) / cam.s;
    target = null; userMoved = true; poke();
  }
  // A part of the mech under the pointer (setPart) draws the view a little towards it: a touch closer, a touch over.
  let part = null, nudge = 0;      // { seed, name, cost, x, y, r } and how far the view leans to it (0..1, eased)
  let nudgeAt = { x: 0, y: 0 };
  let kick = 0, flash = null;      // a click on a part: a harder lean that dies away (0..1), and a flash on it
  const eye = () => {
    const n = NUDGE.zoom * nudge + NUDGE.kickZoom * kick, m = NUDGE.pan * nudge + NUDGE.kickPan * kick;
    return n < 1e-4 && m < 1e-4 ? cam : { s: cam.s * (1 + n), ox: cam.ox + (nudgeAt.x - cam.ox) * m, oy: cam.oy + (nudgeAt.y - cam.oy) * m };
  };
  const toWorld = (px, py) => { const { w, h } = size(), c = eye(); return { x: c.ox + (px - w / 2) / c.s, y: c.oy + (py - h / 2) / c.s }; };
  const toScreen = (x, y) => { const { w, h } = size(), c = eye(); return { x: (x - c.ox) * c.s + w / 2, y: (y - c.oy) * c.s + h / 2 }; };

  // ---- where a node is drawn now: its rest, plus its own pull and a share of its ancestors' ----
  function offsetOf(key) {
    let x = 0, y = 0, k = 1;
    for (let at = key, guard = 0; at && guard < 40; at = parentMap.get(at), guard++) {
      const p = pull.get(at);
      if (p) { x += p.x * k; y += p.y * k; }
      k *= 0.55;
    }
    return { x, y };
  }
  function posOf(key) {
    const p = anim.get(key);
    if (!p) return null;
    const o = offsetOf(key), l = lean.get(key);
    return { x: p.x + o.x + (l ? l.x : 0), y: p.y + o.y + (l ? l.y : 0) };
  }
  const radiusOf = (n) => U * (n.kind === 'seed' ? SIZES.seed : n.kind === 'section' ? SIZES.section : SIZES.node);
  const chipR = () => SIZES.chip * U;

  // Chips (mods, options) round a fitted node, on the side facing away from the core.
  function chipSpots() {
    if (!focusSeed) return [];
    const out = [];
    const byNode = new Map();
    for (const c of model.chips) { if (seedOf(c.at) !== focusSeed) continue; if (!byNode.has(c.at)) byNode.set(c.at, []); byNode.get(c.at).push(c); }
    for (const [at, list] of byNode) {
      const p = posOf(at), rest = layout.get(at) || (p && { a: Math.atan2(p.y, p.x) });
      if (!p || !rest) continue;
      // Round a node, on its far side; round a seed, on its near side (its upgrades grow outward); round a section,
      // on its outer flank, between its seed and its upgrades.
      const n = model.nodes.get(at), seed = n?.kind === 'seed', sec = n?.kind === 'section';
      const r = radiusOf(n) + chipR() + (seed || sec ? 0.12 : 0.22) * U;
      let mid = seed ? rest.a + Math.PI : rest.a;
      if (sec) {
        const q = posOf(seedOf(at)) || { x: 0, y: 0 }, toSeed = Math.atan2(q.y - p.y, q.x - p.x);
        const side = Math.sign(Math.cos(rest.a) * (p.y - q.y) - Math.sin(rest.a) * (p.x - q.x)) || 1;
        mid = toSeed - side * 1.35;
      }
      const step = seed || sec ? 0.7 : 0.62, a0 = mid - (step * (list.length - 1)) / 2;
      list.forEach((c, i) => {
        const a = a0 + i * step;
        out.push({ chip: c, x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, r: chipR() });
      });
    }
    return out;
  }

  let keep = null;   // what onAnchor placed over the canvas (Drop in), for the names to stand clear of
  // The chips' names on screen (CSS px): [{ chip, x, y, r (the chip), tag (chipLabels: where its name stands) }].
  function chipTags(spots) {
    const c = eye(), byNode = new Map(), out = [];
    for (const s of spots) { if (!byNode.has(s.chip.at)) byNode.set(s.chip.at, []); byNode.get(s.chip.at).push(s); }
    for (const [at, list] of byNode) {
      const p = posOf(at), o = p && toScreen(p.x, p.y);
      if (!o) continue;
      const chips = list.map((s) => ({ ...toScreen(s.x, s.y), r: s.r * c.s, w: tagWidth(s.chip) }));
      const tags = chipLabels(chips, { cx: o.x, cy: o.y }, size(), { row: TAG.row, keep });
      list.forEach((s, i) => out.push({ chip: s.chip, ...chips[i], tag: tags[i] }));
    }
    return out;
  }

  // ---- what is under a point (CSS px in the canvas) ----
  function hitAt(px, py) {
    const w = toWorld(px, py), slack = 4 / cam.s, spots = chipSpots();
    for (const s of spots) if (Math.hypot(s.x - w.x, s.y - w.y) <= chipR() + slack) return { chip: s.chip };
    for (const { chip, tag } of chipTags(spots)) if (px >= tag.x - TAG.pad && px <= tag.x + tag.w + TAG.pad && Math.abs(py - tag.y) <= TAG.row / 2) return { chip };
    let best = null, least = Infinity;
    for (const [k, n] of model.nodes) {
      if ((vis.get(k) || 0) < 0.4) continue;
      const p = posOf(k); if (!p) continue;
      const d = Math.hypot(p.x - w.x, p.y - w.y), r = Math.max(radiusOf(n), 9 / cam.s) + slack;
      if (d <= r && d < least) { least = d; best = k; }
    }
    return best ? { key: best } : null;
  }

  // ---- input ----
  const pointers = new Map();      // id -> { x, y }
  let press = null;                // { id, x, y, hit, moved, mode: 'pan' | 'node' | null, last }
  let pinch = null;                // { d, cx, cy }
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  function setHover(key) {
    if (key === hoverKey) return;
    hoverKey = key;
    canvas.style.cursor = key ? 'pointer' : press?.mode === 'pan' ? 'grabbing' : 'grab';
    const chip = key?.startsWith('chip:') ? model.chips.find((c) => `chip:${c.key}` === key) : null;
    onHover?.(chip || (key ? model.nodes.get(key) : null));
    poke();
  }
  function onDown(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    canvas.setPointerCapture?.(e.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      if (press?.mode === 'node') release();
      press = null;
      return;
    }
    press = { id: e.pointerId, x: p.x, y: p.y, hit: hitAt(p.x, p.y), moved: false, mode: null, last: p };
    ptr = null;
  }
  function onMove(e) {
    const p = local(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      cam.ox -= (cx - pinch.cx) / cam.s; cam.oy -= (cy - pinch.cy) / cam.s;
      if (pinch.d > 0) zoomAt(cx, cy, d / pinch.d);
      pinch = { d, cx, cy };
      return;
    }
    if (!press || press.id !== e.pointerId) {
      ptr = p;
      if (part?.start && Math.hypot(p.x - part.start.x, p.y - part.start.y) >= PART_HOLD) { part = null; poke(); }
      const h = hitAt(p.x, p.y);
      setHover(h?.key ?? (h?.chip ? `chip:${h.chip.key}` : null));
      poke();
      return;
    }
    const dx = p.x - press.last.x, dy = p.y - press.last.y;
    if (!press.moved && Math.hypot(p.x - press.x, p.y - press.y) > DRAG_PX) {
      press.moved = true;
      press.mode = press.hit?.key ? 'node' : 'pan';
      if (press.mode === 'node') { const k = press.hit.key; const q = pull.get(k) || { x: 0, y: 0, vx: 0, vy: 0 }; q.held = true; pull.set(k, q); }
      canvas.style.cursor = 'grabbing';
    }
    press.last = p;
    if (press.mode === 'pan') { cam.ox -= dx / cam.s; cam.oy -= dy / cam.s; target = null; userMoved = true; poke(); }
    else if (press.mode === 'node') {
      const q = pull.get(press.hit.key);
      // Elastic: the further it is pulled, the harder it resists.
      const stretch = Math.hypot(q.x, q.y), give = 1 / (1 + stretch * 0.35);
      q.x += (dx / cam.s) * give; q.y += (dy / cam.s) * give; q.vx = q.vy = 0;
      poke();
    }
  }
  function release() {
    if (press?.mode === 'node') { const q = pull.get(press.hit.key); if (q) q.held = false; poke(); }
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (!press || press.id !== e.pointerId) return;
    const was = press;
    release();
    press = null;
    canvas.style.cursor = hoverKey ? 'pointer' : 'grab';
    if (was.moved) return;
    kbKey = null;   // a pointer click ends the keyboard's place
    // A click waits a moment for a second one: two quick clicks open a whole tree and fit nothing. Our own (short)
    // double-click time, not the system's, so a single click still answers quickly.
    const at = { clientX: e.clientX, clientY: e.clientY }, now = performance.now();
    if (pendingClick && now - pendingClick.t <= DOUBLE_MS && Math.hypot(at.clientX - pendingClick.at.clientX, at.clientY - pendingClick.at.clientY) <= DRAG_PX * 2) {
      clearTimeout(pendingClick.timer);
      pendingClick = null;
      double(at);
      return;
    }
    if (pendingClick) { clearTimeout(pendingClick.timer); const p = pendingClick; pendingClick = null; click(p.hit, p.at); }
    const hit = was.hit;
    pendingClick = { t: now, at, hit, timer: setTimeout(() => { pendingClick = null; if (alive) click(hit, at); }, DOUBLE_MS) };
  }
  let pendingClick = null;
  function click(hit, e) {
    // A part of the mech (asked where the click is, not where the pointer was): a kick and a flash, and its tree.
    const pp = !hit && e && partAt ? partAt(e.clientX, e.clientY) : !hit ? part : null;
    if (pp?.seed) {
      const seed = pp.seed;
      kick = 1; nudgeAt = { x: pp.x, y: pp.y }; flash = { x: pp.x, y: pp.y, r: pp.r, t: 1 };
      part = null;
      openNode.delete(seed); setFocusSeed(seed); return;
    }
    // The backdrop: back to the whole ring.
    if (!hit) { if (focusSeed) setFocusSeed(null); return; }
    if (hit.chip) { onToggle?.(hit.chip); return; }
    const n = model.nodes.get(hit.key);
    if (!n) return;
    const seed = seedOf(hit.key);
    if (seed !== focusSeed) { openNode.delete(seed); setFocusSeed(seed); return; }
    // A node: open its branch (and close the one that was open), and fit it.
    if (fullNode.get(seed) !== hit.key) fullNode.delete(seed);   // a click elsewhere folds a double-clicked tree
    if (n.kind !== 'seed') openNode.set(seed, hit.key); else openNode.delete(seed);
    relayout();
    if (n.kind === 'node') { choosing.clear(); onPick?.(n); }
    aim(fitTarget());
  }
  function onWheel(e) {
    e.preventDefault();
    const p = local(e);
    const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    zoomAt(p.x, p.y, Math.exp(-e.deltaY * lines * 0.0015));
  }
  // A double-click on a node opens all of its tree; on the backdrop, the whole ring.
  function double(e) {
    const p = local(e), h = hitAt(p.x, p.y);
    if (!h?.key) { if (!partAt?.(e.clientX, e.clientY)) setFocusSeed(null); return; }
    const seed = seedOf(h.key);
    if (seed !== focusSeed) setFocusSeed(seed);
    fullNode.set(seed, h.key);
    relayout();
    aim(fitTarget());
  }
  function onContext(e) {
    const p = local(e), h = hitAt(p.x, p.y);
    if (!h?.key) { e.preventDefault(); if (focusSeed) setFocusSeed(null); return; }
    e.preventDefault();
    const n = model.nodes.get(h.key);
    if (n) onClear?.(n);
  }
  function onLeave() { ptr = null; part = null; if (!press) setHover(null); poke(); }
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const dirs = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (dirs[e.key]) {
      e.preventDefault();
      const pts = [];
      for (const [k] of model.nodes) if ((vis.get(k) || 0) > 0.4 || shownTarget(k)) { const p = posOf(k); if (p) pts.push({ key: k, x: p.x, y: p.y }); }
      const from = kbKey && pts.some((p) => p.key === kbKey) ? kbKey : model.seeds[0]?.key;
      const next = from === kbKey ? navPick(pts, from, dirs[e.key]) : from;
      if (next) { kbKey = next; onHover?.(model.nodes.get(next)); ensureVisible(next); poke(); }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') { if (kbKey) { e.preventDefault(); const k = kbKey; click({ key: k }); kbKey = k; } return; }
    if (e.key === 'Escape' && focusSeed) { e.preventDefault(); e.stopPropagation(); setFocusSeed(null); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && kbKey) { e.preventDefault(); const n = model.nodes.get(kbKey); if (n) onClear?.(n); }
  }
  function onBlur() { if (kbKey) { kbKey = null; onHover?.(null); poke(); } }
  // The keyboard moved to a node off the screen: bring it in.
  function ensureVisible(key) {
    const p = posOf(key); if (!p) return;
    const s = toScreen(p.x, p.y), { w, h } = size(), m = 40;
    if (s.x < m || s.y < m || s.x > w - m || s.y > h - m) { target = { s: cam.s, ox: p.x, oy: p.y }; }
  }
  canvas.tabIndex = 0;
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContext);
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('blur', onBlur);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const s = size();
    if (s.w === lastSize.w && s.h === lastSize.h) return;
    lastSize = s;
    if (!userMoved) fitNow();
    poke();
  }) : null;
  ro?.observe(canvas);

  function setFocusSeed(key) {
    if (key === focusSeed) { aim(fitTarget()); return; }
    if (focusSeed) fullNode.delete(focusSeed);
    choosing.clear();
    focusSeed = key;
    part = null;   // the camera moves: what was under the pointer is not any more
    relayout();
    onFocusSeed?.(key);
    aim(fitTarget());
  }

  // ---- animation ----
  function tick(dt) {
    let moving = false;
    const still = reducedMotion();
    {
      const want = part ? 1 : 0, e = still ? 1 : 1 - Math.exp(-NUDGE.rate * dt);
      if (part) { nudgeAt.x += (part.x - nudgeAt.x) * e; nudgeAt.y += (part.y - nudgeAt.y) * e; }
      nudge += (want - nudge) * e;
      if (Math.abs(want - nudge) < 0.002) nudge = want; else moving = true;
      if (kick > 0) { kick = still ? 0 : kick * Math.exp(-NUDGE.kickRate * dt); if (kick < 0.003) kick = 0; else moving = true; }
      if (flash) { flash.t -= (still ? 1 : dt * NUDGE.flashRate); if (flash.t <= 0) flash = null; else moving = true; }
    }
    if (target) {
      const e = still ? 1 : 1 - Math.exp(-CAM_RATE * dt);
      cam.s += (target.s - cam.s) * e; cam.ox += (target.ox - cam.ox) * e; cam.oy += (target.oy - cam.oy) * e;
      if (Math.abs(target.s - cam.s) < 0.01 * target.s && Math.abs(target.ox - cam.ox) * cam.s < 0.5 && Math.abs(target.oy - cam.oy) * cam.s < 0.5) { Object.assign(cam, target); target = null; } else moving = true;
    }
    const ev = still ? 1 : 1 - Math.exp(-VIS_RATE * dt), eh = still ? 1 : 1 - Math.exp(-HOVER_RATE * dt);
    for (const [k] of model.nodes) {
      const want = shownTarget(k) ? 1 : 0, v = vis.get(k) ?? (want && !lastSize.w ? 1 : 0);
      const nv = Math.abs(want - v) < 0.01 ? want : v + (want - v) * ev;
      vis.set(k, nv);
      if (nv !== want) moving = true;
      const hw = k === hoverKey || k === kbKey || (part && !hoverKey && k === part.seed) ? 1 : 0, hv = hot.get(k) || 0;
      const nh = Math.abs(hw - hv) < 0.01 ? hw : hv + (hw - hv) * eh;
      if (nh) hot.set(k, nh); else hot.delete(k);
      if (nh !== hw) moving = true;
    }
    // Nodes glide to where the layout puts them; a node that appears grows out of its parent, one that goes folds back
    // into it.
    {
      const e = still ? 1 : 1 - Math.exp(-GLIDE_RATE * dt);
      const from = (k) => { for (let at = parentMap.get(k), g = 0; at && g < 40; at = parentMap.get(at), g++) { const a = anim.get(at); if (a && layout.has(at)) return a; } return null; };
      for (const [k, p] of layout) {
        let a = anim.get(k);
        if (!a) { const f = from(k); a = f ? { x: f.x, y: f.y } : { x: p.x, y: p.y }; anim.set(k, a); }
        a.x += (p.x - a.x) * e; a.y += (p.y - a.y) * e;
        if (Math.abs(p.x - a.x) * cam.s > 0.3 || Math.abs(p.y - a.y) * cam.s > 0.3) moving = true; else { a.x = p.x; a.y = p.y; }
      }
      for (const [k, a] of anim) {
        if (layout.has(k)) continue;
        if ((vis.get(k) || 0) < 0.02) { anim.delete(k); continue; }
        const f = from(k);
        if (f) { a.x += (f.x - a.x) * e; a.y += (f.y - a.y) * e; }
        moving = true;
      }
    }
    // Nodes near the resting pointer lean towards it, a few pixels at most, the nearest most: easier to land on.
    {
      const want = new Map();
      if (ptr && !press && !still) {
        const w = toWorld(ptr.x, ptr.y), reach = LEAN.reach / cam.s;
        for (const [k] of model.nodes) {
          if ((vis.get(k) || 0) < 0.5) continue;
          const p = anim.get(k); if (!p) continue;
          const o = offsetOf(k), dx = w.x - (p.x + o.x), dy = w.y - (p.y + o.y), d = Math.hypot(dx, dy);
          if (d >= reach || d < 1e-6) continue;
          const f = (1 - d / reach) ** 2 * Math.min(d, LEAN.most / cam.s);
          want.set(k, { x: (dx / d) * f, y: (dy / d) * f });
        }
      }
      const el = 1 - Math.exp(-LEAN.rate * dt);
      for (const k of new Set([...lean.keys(), ...want.keys()])) {
        const cur = lean.get(k) || { x: 0, y: 0 }, t = want.get(k) || { x: 0, y: 0 };
        cur.x += (t.x - cur.x) * el; cur.y += (t.y - cur.y) * el;
        if (!want.has(k) && Math.abs(cur.x) * cam.s < 0.05 && Math.abs(cur.y) * cam.s < 0.05) { lean.delete(k); continue; }
        lean.set(k, cur);
        if (Math.abs(t.x - cur.x) * cam.s > 0.05 || Math.abs(t.y - cur.y) * cam.s > 0.05) moving = true;
      }
    }
    if (pull.size) {
      const items = [...pull.values()];
      const rest = still ? (items.forEach((q) => { if (!q.held) q.x = q.y = q.vx = q.vy = 0; }), items.every((q) => !q.held)) : elasticStep(items, dt);
      for (const [k, q] of pull) if (!q.held && !q.x && !q.y && !q.vx && !q.vy) pull.delete(k);
      if (!rest) moving = true;
    }
    return moving;
  }

  const pointsR = () => Math.max(1.5 * U, model.hub - 1.45 * U);
  // ---- what to draw this frame, in world metres ----
  function frameItems() {
    const discs = [], edges = [];
    for (const [k, n] of model.nodes) {
      const v = vis.get(k) || 0;
      if (v < 0.02) continue;
      const p = posOf(k); if (!p) continue;
      const rest = { seed: seedOf(k), parent: dispParent.get(k) ?? parentMap.get(k) };
      const dim = focusSeed && rest.seed !== focusSeed ? 0.6 : 1;
      discs.push({ key: k, n, x: p.x, y: p.y, r: radiusOf(n) * (0.55 + 0.45 * v), alpha: v * dim, hot: hot.get(k) || 0, focus: k === kbKey });
      if (rest.parent) {
        const q = posOf(rest.parent), pv = vis.get(rest.parent) || 0;
        if (q && pv > 0.02) {
          const pn = model.nodes.get(rest.parent);
          const live = (n.state === 'on' || n.state === 'behind') && pn && pn.state !== 'off';
          edges.push({ ax: q.x, ay: q.y, bx: p.x, by: p.y, ar: radiusOf(pn || n), br: radiusOf(n), alpha: Math.min(v, pv) * dim, live });
        }
      }
    }
    const chips = chipSpots().map((c) => ({ ...c, hot: hoverKey === `chip:${c.chip.key}` }));
    // The callout of the hovered (or keyboard-focused) node or chip, with its card.
    const labelKey = hoverKey || kbKey;
    let label = null;
    if (labelKey?.startsWith('chip:')) {
      const c = chips.find((x) => `chip:${x.chip.key}` === labelKey);
      if (c) label = { x: c.x, y: c.y, r: chipR(), name: c.chip.name, cost: c.chip.cost || '', bad: c.chip.bad, card: card && card.key === labelKey ? card : null };
    } else if (labelKey && model.nodes.has(labelKey)) {
      const n = model.nodes.get(labelKey), p = posOf(labelKey);
      if (p) label = { x: p.x, y: p.y, r: radiusOf(n), name: n.name, cost: n.cost, bad: n.bad, card: card && card.key === labelKey ? card : null };
    }
    if (!label && part && !press) label = { x: part.x, y: part.y, r: part.r, name: part.name, cost: part.cost, card: null };
    if (label) { const sp = toScreen(label.x, label.y); label.side = sp.x > size().w * 0.62 ? -1 : 1; label.up = sp.y > 90 ? 1 : -1; }
    const points = model.points ? { r: pointsR(), used: model.points.used, budget: model.points.budget } : null;
    // The meter grid: the world box the canvas shows, in metres from the core.
    const c = eye(), { w, h } = size();
    const grid = { x0: c.ox - w / 2 / c.s, x1: c.ox + w / 2 / c.s, y0: c.oy - h / 2 / c.s, y1: c.oy + h / 2 / c.s, s: c.s };
    return { discs, edges, chips, label, points, flash, grid, u: U };
  }

  // The callout is drawn on a canvas of its own over the ring, at the screen's full pixel density: the stage may
  // render at one pixel per CSS pixel (it is the game's canvas), and its words would be scaled up and blurred.
  const callout = typeof document !== 'undefined' && document.createElement ? document.createElement('canvas') : null;
  if (callout) {
    callout.className = 'hg-callout';
    callout.setAttribute('aria-hidden', 'true');
  }
  function paintCallout(label, chips) {
    if (callout && !callout.isConnected && canvas.parentNode) canvas.after(callout);   // the ring may be made before it is placed
    const g = callout?.getContext?.('2d');
    if (!g) return;
    const d = (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1, { w, h } = size();
    const W = Math.round(w * d), H = Math.round(h * d);
    if (callout.width !== W || callout.height !== H) { callout.width = W; callout.height = H; }
    g.clearRect(0, 0, W, H);
    const c = eye();
    if (chips.length) drawTags2d(g, chipTags(chips), ink, d, hoverKey);
    if (!label) return;
    drawLabel2d(g, (x, y) => { const p = toScreen(x, y); return [p.x * d, p.y * d]; }, label, ink, c.s * d, d);
  }

  function paint(t) {
    if (!alive) return;
    const items = frameItems();
    const c = eye();
    // Where the points ring is on screen (CSS px): the hangar hangs Drop in inside its foot.
    if (onAnchor) { const o = toScreen(0, 0); keep = onAnchor({ x: o.x, y: o.y, r: pointsR() * c.s, w: size().w, h: size().h }) || null; }
    paintCallout(items.label, items.chips);
    items.label = null;
    if (t.kind === '2d') paint2d(t, items, ink, c);
    else phaserPainter(t.scene).paint(t, items, ink, c);
  }

  return {
    set, tick, paint,
    view: () => { const c = eye(); return { s: c.s, ox: c.ox, oy: c.oy }; },
    toScreen: (x, y) => toScreen(x, y),
    ringBox: () => ringBox,
    // Pan by a drag in CSS px, zoom by a wheel at a point (client px): for things laid over the canvas.
    panBy: (dx, dy) => { cam.ox -= dx / cam.s; cam.oy -= dy / cam.s; target = null; userMoved = true; poke(); },
    wheel: (e) => onWheel(e),
    refit: () => { if (!userMoved) aim(fitTarget()); },
    setCard(c) { card = c; poke(); },
    // Show the families of a section that stands for its part (or fold them again), flying to its seed.
    choose(key) {
      if (choosing.has(key)) choosing.delete(key);
      else { const seed = seedOf(key); if (seed !== focusSeed) setFocusSeed(seed); choosing.add(key); }
      relayout(); aim(fitTarget()); poke();
    },
    // The part of the mech under the pointer: { seed, name, cost, x, y, r (where it is, metres from the core) } or null. It is named, its seed
    // glows, the view leans a little towards it, and a click flies to its tree.
    setPart(p) {
      if (p) {
        const start = part && part.seed === p.seed && part.name === p.name ? part.start : ptr && { ...ptr };
        part = { seed: p.seed, name: p.name, cost: p.cost, x: p.x, y: p.y, r: p.r, start };
        if (nudge < 0.05) nudgeAt = { x: p.x, y: p.y };
      } else if (part && ptr && part.start && Math.hypot(ptr.x - part.start.x, ptr.y - part.start.y) < PART_HOLD && !hoverKey) {
        // The view leans to the part, so it slides from under a still pointer: it stays named until the pointer goes.
      } else part = null;
      canvas.style.cursor = part ? 'pointer' : hoverKey ? 'pointer' : 'grab';
      poke();
    },
    focusSeed: (k) => setFocusSeed(k),
    overview: () => setFocusSeed(null),
    get focused() { return focusSeed; },
    focus() { canvas.focus({ preventScroll: true }); },
    refit() { aim(fitTarget()); },
    destroy() {
      alive = false;
      callout?.remove?.();
      ro?.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      clearTimeout(pendingClick?.timer);
      canvas.removeEventListener('contextmenu', onContext);
      canvas.removeEventListener('keydown', onKey);
      canvas.removeEventListener('blur', onBlur);
    },
  };
}

// ---- how a state looks: icon brightness (0..1), disc tint, the fitted ring ----
const LOOK = {
  // ring: fit (fitted: a solid cold ring and a halo), own (bought on the way to it: a thin cold ring), avail (can be
  // fitted now: a thin light ring). Nothing round what is out of reach.
  on: { icon: 1, disc: 1, ring: 'fit' },
  seedOn: { icon: 1, disc: 1, ring: 'fit' },
  next: { icon: 0.95, disc: 0.7, ring: 'avail' },
  open: { icon: 0.85, disc: 0.6, ring: 'avail' },
  ahead: { icon: 0.5, disc: 0.4 },
  behind: { icon: 0.8, disc: 0.7, ring: 'own' },
  off: { icon: 0.28, disc: 0.32 },
  seed: { icon: 0.9, disc: 0.85 },
  section: { icon: 0.6, disc: 0.5 },
  blank: { icon: 0.45, disc: 0, blank: true },
  none: { icon: 0.4, disc: 0.35 },
};
const lookOf = (n) => LOOK[n.state] || LOOK.open;
const INK_KEY = { '--tx': 'tx', '--hot': 'hot', '--ok': 'ok', '--cold': 'cold' };
const inkOf = (n, ink) => ink[INK_KEY[(n.icon?.kind === 'slot' ? SLOT_INK[n.icon.id] : ICON_INK[n.icon?.kind]) || '--tx']] || ink.tx;

// ---- the chips' names ----
const TAG = { row: 22, pad: 6, gap: 8 };   // CSS px: a row's height, the room round its words, between name and cost
const tagFont = (u, bold) => `${bold ? '600 ' : ''}${12 * u}px ${FONT()}`;
const tagCost = (chip) => (chip.back && !/\d/.test(chip.cost) ? '' : chip.cost || '');
let tagG = null;
const tagWidths = new Map();
function tagWidth(chip) {
  const cost = tagCost(chip), key = `${chip.name}|${cost}`;
  let w = tagWidths.get(key);
  if (w === undefined) {
    tagG ??= document.createElement('canvas').getContext('2d');
    tagG.font = tagFont(1, true); w = tagG.measureText(chip.name).width;
    if (cost) { tagG.font = tagFont(1); w += TAG.gap + tagG.measureText(cost).width; }
    tagWidths.set(key, w);
  }
  return w;
}
// Each chip's mark (a tick: fitted; a plus: can be added) and, tied to it by a thin line, its name and cost. While one
// is hovered its card says all that and more, so its own name is left out and the others step back. u: device px a CSS px.
function drawTags2d(g, tags, ink, u, hoverKey) {
  const busy = tags.some((t) => hoverKey === `chip:${t.chip.key}`);
  g.save();
  g.lineCap = 'round'; g.textAlign = 'left'; g.textBaseline = 'middle';
  for (const { chip, x, y, r, tag } of tags) {
    const on = !!chip.on, q = r * 0.42;
    if (!chip.back) {
      g.globalAlpha = 1; g.strokeStyle = on ? ink.bg : chip.bad ? ink.tx3 : ink.tx; g.lineWidth = Math.max(1.4, r * 0.16) * u;
      g.beginPath();
      if (on) { g.moveTo((x - q) * u, (y + q * 0.1) * u); g.lineTo((x - q * 0.25) * u, (y + q * 0.75) * u); g.lineTo((x + q) * u, (y - q * 0.7) * u); }
      else { g.moveTo((x - q) * u, y * u); g.lineTo((x + q) * u, y * u); g.moveTo(x * u, (y - q) * u); g.lineTo(x * u, (y + q) * u); }
      g.stroke();
    }
    if (hoverKey === `chip:${chip.key}`) continue;
    g.globalAlpha = busy ? 0.3 : 1;
    const ex = tag.side > 0 ? tag.x - TAG.pad : tag.x + tag.w + TAG.pad, dx = ex - x, dy = tag.y - y, len = Math.hypot(dx, dy) || 1;
    if (len > r) {
      g.strokeStyle = on ? ink.cold : ink.ruleHi; g.lineWidth = u;
      g.beginPath(); g.moveTo((x + (dx / len) * (r + 2)) * u, (y + (dy / len) * (r + 2)) * u); g.lineTo(ex * u, tag.y * u); g.stroke();
    }
    g.fillStyle = 'rgba(5,7,10,0.86)';
    g.fillRect((tag.x - TAG.pad) * u, (tag.y - TAG.row / 2 + 1) * u, (tag.w + TAG.pad * 2) * u, (TAG.row - 2) * u);
    const cost = tagCost(chip);
    g.font = tagFont(u, true); g.fillStyle = on ? ink.cold : chip.back || chip.bad ? ink.tx2 : ink.tx;
    g.fillText(chip.name, tag.x * u, tag.y * u);
    if (cost) { const nw = g.measureText(chip.name).width; g.font = tagFont(u); g.fillStyle = chip.bad ? ink.bad : ink.cold; g.fillText(cost, tag.x * u + nw + TAG.gap * u, tag.y * u); }
  }
  g.restore();
}

// ---- the 2D painter (over the schematic) ----
function paint2d({ g, toPx, u }, items, ink, cam) {
  const s = cam.s * u;   // device px per metre
  if (!Number.isFinite(s) || !Number.isFinite(cam.ox) || !Number.isFinite(cam.oy)) return;
  g.save();
  g.lineCap = 'round';
  for (const e of items.edges) {
    const a = toPx(e.ax, e.ay), b = toPx(e.bx, e.by);
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d;
    g.globalAlpha = e.alpha * (e.live ? 0.9 : 0.45);
    g.strokeStyle = e.live ? ink.cold : ink.ruleHi;
    g.lineWidth = Math.max(1, (e.live ? 1.6 : 1) * u);
    g.beginPath(); g.moveTo(a[0] + ux * e.ar * s, a[1] + uy * e.ar * s); g.lineTo(b[0] - ux * e.br * s, b[1] - uy * e.br * s); g.stroke();
  }
  for (const d of items.discs) {
    const [x, y] = toPx(d.x, d.y), r = d.r * s, L = lookOf(d.n);
    g.globalAlpha = d.alpha;
    if (L.blank) {
      g.setLineDash([3 * u, 3 * u]);
      g.strokeStyle = d.hot ? ink.tx2 : ink.ruleHi; g.lineWidth = 1.4 * u;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
      g.beginPath(); g.moveTo(x - r * 0.35, y); g.lineTo(x + r * 0.35, y); g.moveTo(x, y - r * 0.35); g.lineTo(x, y + r * 0.35); g.stroke();
    } else {
      const grd = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
      const lift = 0.12 + L.disc * 0.2 + d.hot * 0.1;
      grd.addColorStop(0, `rgba(160,175,190,${lift})`); grd.addColorStop(1, `rgba(20,24,30,${0.85})`);
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.strokeStyle = `rgba(255,255,255,${0.08 + d.hot * 0.2})`; g.lineWidth = u; g.stroke();
      if (d.n.icon) {
        const px = Math.max(8, Math.round(r * 1.25));
        const ic = tinted(d.n.icon.kind, d.n.icon.id, inkOf(d.n, ink));
        g.globalAlpha = d.alpha * Math.min(1, L.icon + d.hot * 0.3);
        g.drawImage(ic, x - px / 2, y - px / 2, px, px);
        g.globalAlpha = d.alpha;
      }
    }
    if (L.ring === 'fit') {
      g.strokeStyle = ink.cold; g.lineWidth = 2.5 * u; g.beginPath(); g.arc(x, y, r + 3 * u, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = d.alpha * 0.25; g.lineWidth = 6 * u; g.beginPath(); g.arc(x, y, r + 7 * u, 0, Math.PI * 2); g.stroke(); g.globalAlpha = d.alpha;
    } else if (L.ring === 'own') { g.strokeStyle = ink.cold; g.globalAlpha = d.alpha * 0.6; g.lineWidth = 1.2 * u; g.beginPath(); g.arc(x, y, r + 2.5 * u, 0, Math.PI * 2); g.stroke(); g.globalAlpha = d.alpha; }
    else if (L.ring === 'avail') { g.strokeStyle = ink.tx3; g.globalAlpha = d.alpha * (0.5 + d.hot * 0.5); g.lineWidth = u; g.beginPath(); g.arc(x, y, r + 2.5 * u, 0, Math.PI * 2); g.stroke(); g.globalAlpha = d.alpha; }
    if (d.focus) { g.strokeStyle = ink.tx; g.lineWidth = 1.5 * u; g.setLineDash([2 * u, 2 * u]); g.beginPath(); g.arc(x, y, r + 6 * u, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); }
  }
  for (const c of items.chips) {
    const [x, y] = toPx(c.x, c.y), r = c.r * s;
    g.globalAlpha = 1;
    g.fillStyle = c.chip.on ? ink.cold : ink.bg; g.strokeStyle = c.chip.on ? ink.cold : c.chip.bad ? ink.ruleHi : ink.tx2; g.lineWidth = 1.4 * u;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke();
    if (c.chip.back) {   // a back arrow: a chevron pointing in, towards the core
      const a = Math.atan2(c.y, c.x) + Math.PI, q = r * 0.45;
      g.strokeStyle = ink.tx; g.lineWidth = 1.6 * u; g.beginPath();
      g.moveTo(x + Math.cos(a + 2.3) * q, y + Math.sin(a + 2.3) * q); g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); g.lineTo(x + Math.cos(a - 2.3) * q, y + Math.sin(a - 2.3) * q);
      g.stroke();
    }
  }
  g.restore();
  if (items.flash) {   // a clicked part: a cold flash that swells and fades
    const f = items.flash, [x, y] = toPx(f.x, f.y), r = (f.r + (1 - f.t) * 0.6 * items.u) * s;
    g.save();
    g.globalAlpha = f.t * 0.35; g.fillStyle = ink.cold; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.globalAlpha = f.t; g.strokeStyle = ink.cold; g.lineWidth = 2 * u; g.stroke();
    g.restore();
  }
  points2d(g, toPx, items.points, ink, s, u);
  if (items.label) drawLabel2d(g, toPx, items.label, ink, s, u);
}
const tintCache = new Map();
function tinted(kind, id, color) {
  const key = `${kind}:${id}:${color}`;
  let c = tintCache.get(key);
  if (c) return c;
  const src = iconCanvas(kind, id, 96);
  c = document.createElement('canvas'); c.width = c.height = 96;
  const g = c.getContext('2d');
  g.drawImage(src, 0, 0);
  if (kind !== 'material') { g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, 96, 96); }
  tintCache.set(key, c);
  return c;
}
let fontCache = '';
const FONT = () => fontCache || (fontCache = (typeof getComputedStyle === 'function' ? getComputedStyle(document.body).fontFamily : '') || 'sans-serif');
// Name and cost under the node; the card beside it.
function cardLines(label) {
  const lines = [];
  const c = label.card;
  if (c?.desc) lines.push(...wrap(c.desc, 40));
  if (c?.change) lines.push(c.change);
  return lines;
}
function wrap(text, per) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) { if (line && (line + ' ' + w).length > per) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; }
  if (line) out.push(line);
  return out.slice(0, 6);
}
function drawLabel2d(g, toPx, label, ink, s, u) {
  const [x, y] = toPx(label.x, label.y);
  const font = FONT();
  const cost = label.card?.cost || label.cost || '', bad = label.card ? label.card.bad : label.bad;
  const desc = cardLines(label);
  g.font = `600 13px ${font}`; const titleW = g.measureText(label.name).width;
  g.font = `12px ${font}`; const costW = cost ? g.measureText(cost).width : 0;
  const descW = desc.reduce((m, l) => Math.max(m, g.measureText(l).width), 0);
  const G = calloutGeom({ rCss: (label.r * s) / u, side: label.side, up: label.up, titleW, costW, descW, nDesc: desc.length });
  const X = (v) => x + v * u, Y = (v) => y + v * u;
  g.save();
  // A dark band behind the words, fading out towards the leader.
  const grd = g.createLinearGradient(X(G.x0), 0, X(G.x1), 0);
  const a = 'rgba(5,7,10,0.86)', z = 'rgba(5,7,10,0)';
  grd.addColorStop(0, label.side > 0 ? z : a); grd.addColorStop(0.12, a); grd.addColorStop(0.88, a); grd.addColorStop(1, label.side > 0 ? a : z);
  g.fillStyle = grd; g.fillRect(X(G.x0), Y(G.y0), (G.x1 - G.x0) * u, (G.y1 - G.y0) * u);
  // Brackets round the node, the leader out of it, a dot where it leaves and a tick where it ends.
  g.strokeStyle = bad ? ink.bad : ink.cold; g.fillStyle = g.strokeStyle; g.lineCap = 'square';
  g.lineWidth = 1.5 * u;
  for (const [a0, a1] of G.brackets) { g.beginPath(); g.arc(x, y, G.br * u, a0, a1); g.stroke(); }
  g.lineWidth = u;
  g.beginPath(); g.moveTo(X(G.p0.x), Y(G.p0.y)); g.lineTo(X(G.p1.x), Y(G.p1.y)); g.lineTo(X(G.p2.x), Y(G.p2.y)); g.stroke();
  g.beginPath(); g.arc(X(G.p0.x), Y(G.p0.y), 2 * u, 0, Math.PI * 2); g.fill();
  g.fillRect(X(G.p2.x) - (label.side > 0 ? 0 : 3 * u), Y(G.p2.y) - 3 * u, 3 * u, 6 * u);
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.font = `600 ${13 * u}px ${font}`; g.fillStyle = ink.tx; g.fillText(label.name, X(G.tx), Y(G.ty));
  if (cost) { g.font = `${12 * u}px ${font}`; g.fillStyle = bad ? ink.bad : ink.cold; g.fillText(cost, X(G.cx), Y(G.ty)); }
  g.textBaseline = 'top'; g.font = `${12 * u}px ${font}`; g.fillStyle = ink.tx2;
  desc.forEach((l, i) => g.fillText(l, X(G.tx), Y(G.dy + i * G.lh)));
  g.restore();
}
// The callout's shape, in CSS px from the node's centre: a short leader out of the node at 45 degrees, then a
// horizontal line with the name and cost standing on it and the card's lines hanging under it.
function calloutGeom({ rCss, side, up, titleW, costW, descW, nDesc }) {
  const e = rCss + 5, d = Math.SQRT1_2;
  const p0 = { x: side * e * d, y: -up * e * d };
  const p1 = { x: p0.x + side * 20, y: p0.y - up * 20 };
  const len = Math.max(titleW + (costW ? costW + 12 : 0), descW) + 16;
  const p2 = { x: p1.x + side * len, y: p1.y };
  const left = Math.min(p1.x, p2.x) + 8;
  const lh = 15, dy = p1.y + 7;
  const mid = Math.atan2(-up * d, side * d);
  return {
    p0, p1, p2, lh, dy, tx: left, ty: p1.y - 6, cx: left + titleW + 12,
    x0: Math.min(p1.x, p2.x) - 4, x1: Math.max(p1.x, p2.x) + 4, y0: p1.y - 24, y1: p1.y + (nDesc ? 9 + nDesc * lh : 4),
    br: rCss + 5, brackets: [[mid - 0.55, mid - 0.15], [mid + 0.15, mid + 0.55], [mid + Math.PI - 0.3, mid + Math.PI + 0.3]],
  };
}
function points2d(g, toPx, pt, ink, s, u) {
  if (!pt || !pt.budget) return;
  const [x, y] = toPx(0, 0), r = pt.r * s, n = pt.budget, seg = (Math.PI * 2) / n, gap = Math.min(0.06, seg * 0.25);
  g.save(); g.lineWidth = 3 * u; g.lineCap = 'butt';
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 2 + i * seg + gap / 2;
    g.strokeStyle = i < pt.used ? (pt.used > n ? ink.bad : ink.cold) : ink.ruleHi;
    g.globalAlpha = i < pt.used ? 0.85 : 0.45;
    g.beginPath(); g.arc(x, y, r, a0, a0 + seg - gap); g.stroke();
  }
  g.restore();
}

// The meter grid behind the mech: a faint line every metre (every 2 or 5 when zoomed far out), a little brighter every
// 5 m and through the core. line(x0, y0, x1, y1, alpha) in metres.
function meterGrid(g, line) {
  if (!g || !(g.s > 0)) return;
  const step = g.s >= 9 ? 1 : g.s >= 4 ? 2 : 5;
  for (let x = Math.ceil(g.x0 / step) * step; x <= g.x1; x += step) line(x, g.y0, x, g.y1, x === 0 ? 0.1 : x % 5 === 0 ? 0.07 : 0.035);
  for (let y = Math.ceil(g.y0 / step) * step; y <= g.y1; y += step) line(g.x0, y, g.x1, y, y === 0 ? 0.1 : y % 5 === 0 ? 0.07 : 0.035);
}

// ---- the Phaser painter (in the stage scene, lit by its lights) ----
const painters = new WeakMap();
function phaserPainter(scene) {
  let p = painters.get(scene);
  if (!p) { p = createPhaserPainter(scene); painters.set(scene, p); }
  return p;
}
function createPhaserPainter(scene) {
  const discs = new Map(), icons = new Map(), chipObjs = [];
  let gridG = null, edgesG = null, marksG = null, cardBg = null, cardTexts = null, used = new Set(), metalRef = null;
  // The flat disc: the 2D drawing's soft gradient and faint rim, baked once, tinted per state.
  function flatDisc() {
    const key = 'ring-flat-disc';
    if (scene.textures.exists(key)) return key;
    const n = 128, c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d'), r = n / 2 - 1;
    const grd = g.createRadialGradient(n / 2 - r * 0.35, n / 2 - r * 0.4, r * 0.1, n / 2, n / 2, r);
    grd.addColorStop(0, 'rgba(200,215,230,0.42)'); grd.addColorStop(1, 'rgba(20,24,30,0.9)');
    g.fillStyle = grd; g.beginPath(); g.arc(n / 2, n / 2, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.14)'; g.lineWidth = 2; g.stroke();
    scene.textures.addCanvas(key, c);
    return key;
  }
  function iconTex(kind, id) {
    const key = `ring-icon-${kind}-${id}`;
    if (!scene.textures.exists(key)) scene.textures.addCanvas(key, iconCanvas(kind, id, 128));
    return key;
  }
  function hide() {
    for (const [k, o] of discs) if (!used.has(k)) o.setVisible(false);
    for (const [k, o] of icons) if (!used.has(k)) o.setVisible(false);
  }
  return {
    paint({ metal, P, zoom, k, depth, cardDepth }, items, ink) {
      metalRef = metal;
      used = new Set();
      const px = 32;   // world px per metre (render/metal.js PPM)
      gridG ??= scene.add.graphics();
      edgesG ??= scene.add.graphics();
      marksG ??= scene.add.graphics();
      gridG.setDepth(depth - 0.5).setVisible(true).clear();
      meterGrid(items.grid, (x0, y0, x1, y1, a) => { const [ax, ay] = P(x0, y0), [bx, by] = P(x1, y1); gridG.lineStyle(k / zoom, 0xffffff, a); gridG.lineBetween(ax, ay, bx, by); });
      edgesG.setDepth(depth).setVisible(true).clear();
      marksG.setDepth(depth + 3).setVisible(true).clear();
      const cssPx = 1 / zoom;   // one CSS px in world px (render px per CSS px is k; zoom is render px per world px)
      const onePx = k / zoom;
      for (const e of items.edges) {
        const [ax, ay] = P(e.ax, e.ay), [bx, by] = P(e.bx, e.by);
        const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
        edgesG.lineStyle(Math.max(onePx, (e.live ? 1.6 : 1) * onePx), hexNum(e.live ? ink.cold : ink.ruleHi), e.alpha * (e.live ? 0.9 : 0.5));
        edgesG.lineBetween(ax + ux * e.ar * px, ay + uy * e.ar * px, bx - ux * e.br * px, by - uy * e.br * px);
      }
      for (const d of items.discs) {
        const L = lookOf(d.n), [x, y] = P(d.x, d.y), r = d.r * px;
        used.add(d.key);
        if (L.blank) {
          marksG.lineStyle(1.4 * onePx, hexNum(d.hot ? ink.tx2 : ink.ruleHi), d.alpha);
          const segs = 18;
          for (let i = 0; i < segs; i += 1) { const a0 = (i / segs) * Math.PI * 2, a1 = a0 + (Math.PI / segs); marksG.beginPath(); marksG.arc(x, y, r, a0, a1); marksG.strokePath(); }
          marksG.lineBetween(x - r * 0.35, y, x + r * 0.35, y); marksG.lineBetween(x, y - r * 0.35, x, y + r * 0.35);
          discs.get(d.key)?.setVisible(false); icons.get(d.key)?.setVisible(false);
          continue;
        }
        // Flat discs, as the 2D drawing has them (unlit: the scene's lights are the mech's), so the icons read simply.
        let disc = discs.get(d.key);
        if (!disc) { disc = scene.add.image(0, 0, flatDisc()); discs.set(d.key, disc); }
        disc.setVisible(true).setDepth(depth + 1).setPosition(x, y).setAlpha(d.alpha).setDisplaySize(r * 2, r * 2);
        const lv = Math.round(90 + 165 * Math.min(1, L.disc + d.hot * 0.25));
        disc.setTint((lv << 16) | (lv << 8) | lv);
        if (d.n.icon) {
          let ic = icons.get(d.key);
          const tex = iconTex(d.n.icon.kind, d.n.icon.id);
          if (!ic) { ic = scene.add.image(0, 0, tex); icons.set(d.key, ic); } else if (ic.texture.key !== tex) ic.setTexture(tex);
          const size = r * 1.25;
          ic.setVisible(true).setDepth(depth + 2).setPosition(x, y).setDisplaySize(size, size);
          ic.setAlpha(d.alpha * Math.min(1, L.icon + d.hot * 0.3));
          if (d.n.icon.kind !== 'material') ic.setTint(hexNum(inkOf(d.n, ink))); else ic.clearTint();
        }
        if (L.ring === 'fit') {
          marksG.lineStyle(2.5 * onePx, hexNum(ink.cold), d.alpha); marksG.strokeCircle(x, y, r + 3 * onePx);
          marksG.lineStyle(6 * onePx, hexNum(ink.cold), d.alpha * 0.25); marksG.strokeCircle(x, y, r + 7 * onePx);
        } else if (L.ring === 'own') { marksG.lineStyle(1.2 * onePx, hexNum(ink.cold), d.alpha * 0.6); marksG.strokeCircle(x, y, r + 2.5 * onePx); }
        else if (L.ring === 'avail') { marksG.lineStyle(onePx, hexNum(ink.tx3), d.alpha * (0.5 + d.hot * 0.5)); marksG.strokeCircle(x, y, r + 2.5 * onePx); }
        if (d.focus) { marksG.lineStyle(1.5 * onePx, hexNum(ink.tx), 1); marksG.strokeCircle(x, y, r + 6 * onePx); }
      }
      for (const c of items.chips) {
        const [x, y] = P(c.x, c.y), r = c.r * px;
        marksG.fillStyle(hexNum(c.chip.on ? ink.cold : ink.bg), 1); marksG.fillCircle(x, y, r);
        marksG.lineStyle(1.4 * onePx, hexNum(c.chip.on ? ink.cold : c.chip.bad ? ink.ruleHi : ink.tx2), 1); marksG.strokeCircle(x, y, r);
        if (c.chip.back) {
          const a = Math.atan2(c.y, c.x) + Math.PI, q = r * 0.45;
          marksG.lineStyle(1.6 * onePx, hexNum(ink.tx), 1);
          marksG.beginPath(); marksG.moveTo(x + Math.cos(a + 2.3) * q, y + Math.sin(a + 2.3) * q); marksG.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
          marksG.lineTo(x + Math.cos(a - 2.3) * q, y + Math.sin(a - 2.3) * q); marksG.strokePath();
        }
      }
      hide();
      if (items.flash) {
        const f = items.flash, [x, y] = P(f.x, f.y), r = (f.r + (1 - f.t) * 0.6 * items.u) * px;
        marksG.fillStyle(hexNum(ink.cold), f.t * 0.35); marksG.fillCircle(x, y, r);
        marksG.lineStyle(2 * onePx, hexNum(ink.cold), f.t); marksG.strokeCircle(x, y, r);
      }
      if (items.points?.budget) {
        const [cx, cy] = P(0, 0), r = items.points.r * px, n = items.points.budget, seg = (Math.PI * 2) / n, gap = Math.min(0.06, seg * 0.25);
        for (let i = 0; i < n; i++) {
          const a0 = -Math.PI / 2 + i * seg + gap / 2, usedOne = i < items.points.used;
          marksG.lineStyle(3 * onePx, hexNum(usedOne ? (items.points.used > n ? ink.bad : ink.cold) : ink.ruleHi), usedOne ? 0.85 : 0.45);
          marksG.beginPath(); marksG.arc(cx, cy, r, a0, a0 + seg - gap); marksG.strokePath();
        }
      }
      drawCard(items.label, P, zoom, k, cardDepth ?? depth, ink);
    },
    destroy() {
      for (const o of discs.values()) o.destroy();
      for (const o of icons.values()) o.destroy();
      gridG?.destroy(); edgesG?.destroy(); marksG?.destroy(); cardBg?.destroy(); cardTexts?.forEach((t) => t.destroy());
      painters.delete(scene);
    },
    hideAll() {
      used = new Set(); hide(); gridG?.setVisible(false); edgesG?.setVisible(false); marksG?.setVisible(false); cardBg?.setVisible(false); cardTexts?.forEach((t) => t.setVisible(false));
    },
  };
  // The callout in screen space: text scaled so a CSS px is a CSS px whatever the zoom, rendered at k.
  function drawCard(label, P, zoom, k, depth, ink) {
    cardBg ??= scene.add.graphics();
    cardTexts ??= [0, 1, 2].map(() => scene.add.text(0, 0, '', { fontFamily: FONT(), color: '#fff' }));
    if (!label) { cardBg.setVisible(false); cardTexts.forEach((t) => t.setVisible(false)); return; }
    const unit = k / zoom;   // world px per CSS px
    const [x, y] = P(label.x, label.y);
    const [tt, tc, td] = cardTexts;
    const res = Math.max(1, k);
    const cost = label.card?.cost || label.cost || '', bad = label.card ? label.card.bad : label.bad;
    const desc = cardLines(label);
    // Re-rendered only when what they say changes (a Text redraws its texture on every change).
    const put = (t, style, text) => { const key = `${JSON.stringify(style)}|${res}|${text}`; if (t._ringKey === key) return; t._ringKey = key; t.setStyle(style).setResolution(res).setText(text); };
    const font = FONT();
    put(tt, { fontFamily: font, fontSize: '13px', fontStyle: '600', color: ink.tx }, label.name);
    put(tc, { fontFamily: font, fontSize: '12px', color: bad ? ink.bad : ink.cold }, cost);
    put(td, { fontFamily: font, fontSize: '12px', color: ink.tx2, lineSpacing: 1 }, desc.join('\n'));
    const G = calloutGeom({ rCss: (label.r * 32) / unit, side: label.side, up: label.up, titleW: tt.width, costW: cost ? tc.width : 0, descW: desc.length ? td.width : 0, nDesc: desc.length });
    const X = (v) => x + v * unit, Y = (v) => y + v * unit;
    const col = hexNum(bad ? ink.bad : ink.cold);
    cardBg.setVisible(true).setDepth(depth + 10).clear();
    cardBg.fillStyle(0x05070a, 0.86); cardBg.fillRect(X(G.x0), Y(G.y0), (G.x1 - G.x0) * unit, (G.y1 - G.y0) * unit);
    cardBg.lineStyle(1.5 * unit, col, 1);
    for (const [a0, a1] of G.brackets) { cardBg.beginPath(); cardBg.arc(x, y, G.br * unit, a0, a1); cardBg.strokePath(); }
    cardBg.lineStyle(unit, col, 1);
    cardBg.beginPath(); cardBg.moveTo(X(G.p0.x), Y(G.p0.y)); cardBg.lineTo(X(G.p1.x), Y(G.p1.y)); cardBg.lineTo(X(G.p2.x), Y(G.p2.y)); cardBg.strokePath();
    cardBg.fillStyle(col, 1); cardBg.fillCircle(X(G.p0.x), Y(G.p0.y), 2 * unit);
    cardBg.fillRect(X(G.p2.x) - (label.side > 0 ? 0 : 3 * unit), Y(G.p2.y) - 3 * unit, 3 * unit, 6 * unit);
    tt.setVisible(true).setDepth(depth + 11).setOrigin(0, 1).setScale(unit).setPosition(X(G.tx), Y(G.ty + 4));
    tc.setVisible(!!cost).setDepth(depth + 11).setOrigin(0, 1).setScale(unit).setPosition(X(G.cx), Y(G.ty + 4));
    td.setVisible(desc.length > 0).setDepth(depth + 11).setOrigin(0, 0).setScale(unit).setPosition(X(G.tx), Y(G.dy - 2));
  }
}
export const hideRingIn = (scene) => painters.get(scene)?.hideAll();
export const destroyRingIn = (scene) => painters.get(scene)?.destroy();
