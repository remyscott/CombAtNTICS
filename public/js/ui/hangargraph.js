// The hangar's upgrade tree of one slot, drawn. ui/hangar.js says what is in it (a model, below) and what a click
// means; ui/treelayout.js says where everything rests. This file is the DOM between the two: a free-floating icon per
// node with its name under it and its cost by its shoulder, thin lines between them, a strip of the other families
// under the field, and the arrow keys.
//
// Stable. A family is laid out once, from its whole tree (model.nodes holds every node of it, shown or not), and is
// laid out again only when model.layoutKey changes (another family) or the room does. A pick changes which nodes are
// shown and how they look, never where a node sits: a node that is revealed pops in from its parent (a critically
// damped spring, about 200 ms, scale and opacity with it) and nothing else moves. Nothing moves on hover.
//
// createGraph({ onPick(data, el), onClear(data), onHover(data, el), onLeave(), onSeen(data) }) -> {
//   el, view, strip,            el is display: contents; css/hangar.css places view and strip in the centre panel
//   set(model),                 show this model
//   relayout(),                 the room changed (or the view was hidden when the model was set)
//   elOf(key), focus(), state
// }
// model: {
//   layoutKey,                  the family: the same key keeps every position
//   aria,                       the field's label for a screen reader
//   anchor,                     key of the hub's child that points right (treelayout)
//   focus,                      key of the node the keyboard starts on
//   nodes: [{ key, parent (key | null: the hub), kind: 'hub' | 'node', visible, icon: () => Element, name,
//             cost (the small figure: '+2'), bad (that figure is a refusal), state, seen, aria, data }],
//   strip: [{ key, icon, name, cost, bad, state, aria, data }] (the other families' roots, as chips),
//   stripLabel }
// state, exactly one of (css/hangar.css draws them):
//   on      fitted: full brightness, the one cold circle
//   next    can be fitted now and not looked at yet (seen: false): brighter, a few slow breaths
//   open    can be fitted now (seen), or ahead: further down the path, not affordable yet: light, no glow
//   ahead
//   behind  on the way to the fitted part, paid for with it: dimmed
//   off     on another branch, or out of reach: greyed further
//   none    the hub of an empty slot
// onSeen(data): a 'next' node was pointed at or focused; it stops breathing for good (ui/hangar.js remembers).
import { h, reducedMotion } from './dom.js';
import { layoutGraph, nodeBox, springStep, navPick, METRICS, COMPACT, SPRING } from './treelayout.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  return el;
};
const POP_MS = 400;               // a pop-in is put at rest after this long, whatever the spring says
const POP_FROM = 0.4;             // the scale a node pops in from
const FALLBACK = { w: 640, h: 480 };   // the room assumed while the view has no size (hidden)
const r1 = (v) => Math.round(v * 10) / 10;
const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

export function createGraph({ onPick, onClear, onHover, onLeave, onSeen } = {}) {
  const edgesEl = svg('svg', { class: 'gg-edges', 'aria-hidden': 'true' });
  const field = h('div.gg-field', { role: 'group' }, edgesEl);
  const view = h('div.gg-view', field);
  const stripLbl = h('span.gg-strip-l.lbl'), stripList = h('div.gg-strip-list');
  const strip = h('div.gg-strip', { role: 'group', hidden: true }, stripLbl, stripList);
  const el = h('div.gg', view, strip);

  const recs = new Map();     // key -> a shown node's record
  const chips = new Map();    // key -> a chip's record
  let model = null, raf = 0, lastT = 0, since = 0, quiet = false, byKeys = false;
  let pos = new Map(), laidFor = '', size = { w: FALLBACK.w, h: FALLBACK.h }, compact = false;

  const classes = (n, base) => `${base} is-${n.state || 'open'}${n.seen ? ' is-seen' : ''}`;
  const listen = (rec) => {
    const b = rec.el;
    b.addEventListener('click', () => onPick?.(rec.n.data, b));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); onClear?.(rec.n.data); });
    b.addEventListener('pointerenter', () => enter(rec));
    b.addEventListener('pointerleave', () => onLeave?.());
    b.addEventListener('focus', () => { roving(rec.n.key); if (!quiet) enter(rec); });
    b.addEventListener('blur', () => onLeave?.());
  };
  function enter(rec) {
    if (rec.n.state === 'next' && !rec.n.seen) {
      rec.n.seen = true;
      rec.el.classList.add('is-seen');
      onSeen?.(rec.n.data);
    }
    onHover?.(rec.n.data, rec.el);
  }

  function fill(rec, n, chip) {
    rec.n = n;
    rec.el.className = classes(n, chip ? 'gc' : `gn gn-${n.kind}`) + (rec.fadeIn ? ' is-in' : '');
    rec.el.setAttribute('aria-label', n.aria || n.name || '');
    rec.el.setAttribute('aria-pressed', String(n.state === 'on'));
    rec.nameEl.textContent = n.name || '';
    rec.costEl.textContent = n.cost || '';
    rec.costEl.className = `${chip ? 'gc-c' : 'gn-cost'} num${n.bad ? ' is-bad' : ''}`;
    rec.costEl.hidden = !n.cost;
  }
  function make(n, chip) {
    const icon = n.icon ? n.icon() : null;
    const rec = { n, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, d0: 0, p: 1, popping: false, fadeIn: false };
    rec.costEl = h('span');
    rec.nameEl = h(chip ? 'span.gc-n' : 'span.gn-name');
    if (chip) rec.el = h('button', { type: 'button', tabIndex: -1, 'data-key': n.key }, h('span.gc-ic', icon), rec.nameEl, rec.costEl);
    else {
      rec.el = h('button', { type: 'button', tabIndex: -1, 'data-key': n.key }, h('span.gn-key', icon), rec.costEl, rec.nameEl);
      rec.edge = n.parent != null ? svg('line', {}) : null;
    }
    listen(rec);
    return rec;
  }

  // One tab stop: the node the keyboard was last on, or the one the model names.
  function roving(key) {
    for (const [k, r] of recs) r.el.tabIndex = k === key ? 0 : -1;
    for (const [k, r] of chips) r.el.tabIndex = k === key ? 0 : -1;
  }
  const recOf = (key) => recs.get(key) || chips.get(key) || null;
  const hubKey = () => model?.nodes.find((n) => n.parent == null)?.key ?? null;

  function set(next) {
    const active = document.activeElement, had = !!active && el.contains(active);
    const hadKey = had ? active.dataset?.key : null;
    const prevTab = [...recs].find(([, r]) => r.el.tabIndex === 0)?.[0];
    const familyChanged = !model || model.layoutKey !== next.layoutKey;
    model = next;
    field.setAttribute('aria-label', next.aria || '');
    const relaid = layout(familyChanged);

    const shown = new Set();
    for (const n of next.nodes) {
      if (!n.visible) continue;
      shown.add(n.key);
      let rec = recs.get(n.key);
      if (rec && rec.n.kind !== n.kind) { drop(rec); recs.delete(n.key); rec = null; }
      const fresh = !rec;
      if (fresh) {
        rec = make(n, false);
        recs.set(n.key, rec);
        field.append(rec.el);
        if (rec.edge) edgesEl.append(rec.edge);
      }
      rec.fresh = fresh;
      rec.fadeIn = fresh && relaid;   // a whole new picture fades in where it stands; a revealed node pops
      fill(rec, n, false);
    }
    for (const [key, rec] of recs) if (!shown.has(key)) { drop(rec); recs.delete(key); }

    const kept = new Set();
    for (const n of next.strip || []) {
      kept.add(n.key);
      let rec = chips.get(n.key);
      if (!rec) { rec = make(n, true); chips.set(n.key, rec); }
      fill(rec, n, true);
      stripList.append(rec.el);   // in the model's order
    }
    for (const [key, rec] of chips) if (!kept.has(key)) { rec.el.remove(); chips.delete(key); }
    strip.hidden = !kept.size;
    stripLbl.textContent = next.stripLabel || 'Switch to';
    strip.setAttribute('aria-label', next.stripLabel || 'Switch to');

    place(relaid);
    const tab = recOf(hadKey) ? hadKey : recs.has(prevTab) ? prevTab : recOf(next.focus) ? next.focus : hubKey();
    roving(tab);
    // The key that had the focus is gone (a chip that became the hub): the focus stays in the graph. After a click
    // that says nothing; after a key press the new node speaks for itself.
    if (had && !el.contains(document.activeElement)) {
      const to = recOf(next.focus) || recOf(hubKey());
      quiet = !byKeys;
      to?.el.focus({ preventScroll: true });
      quiet = false;
      if (to) roving(to.n.key);
    }
  }
  function drop(rec) {
    rec.el.remove();
    rec.edge?.remove();
  }

  // Where every node of the family rests, for the room there is (the usual sizes, or the compact ones when those
  // do not fit). Worked out again only for a new family or a new room. -> true when it was.
  function layout(force) {
    if (!model) return false;
    const rem = remPx();
    const w = view.clientWidth || FALLBACK.w, hgt = view.clientHeight || FALLBACK.h;
    const key = `${model.layoutKey}|${w}|${hgt}|${rem}`;
    if (!force && key === laidFor) return false;
    laidFor = key;
    let res = null;
    for (const c of [false, true]) {
      const M = c ? COMPACT : METRICS;
      const nodes = model.nodes.map((n) => ({ key: n.key, parent: n.parent, kind: n.kind, box: nodeBox(n.kind, n.name, rem, c) }));
      res = layoutGraph(nodes, { w, h: hgt }, { ring: M.ring * rem, gap: M.gap * rem, pad: M.pad * rem, anchor: model.anchor });
      compact = c;
      if (res.fits) break;
    }
    pos = res.pos;
    size = { w: res.w, h: res.h };
    el.classList.toggle('is-compact', compact);
    view.classList.toggle('is-compact', compact);
    field.style.width = res.fits ? '' : `${res.w}px`;
    field.style.height = res.fits ? '' : `${res.h}px`;
    return true;
  }

  // Shown nodes to their places: at once after a new layout, a revealed one popping in from its parent.
  function place(relaid) {
    const still = relaid || reducedMotion() || typeof requestAnimationFrame !== 'function';
    let moving = false;
    for (const [key, rec] of recs) {
      const p = pos.get(key);
      if (!p) continue;
      rec.tx = p.x; rec.ty = p.y;
      if (rec.fresh && !still) {
        const from = recs.get(rec.n.parent);
        const src = from && !from.fresh ? from : null;
        rec.x = src ? src.x : p.x; rec.y = src ? src.y : p.y;
        rec.vx = 0; rec.vy = 0;
        rec.d0 = Math.hypot(rec.tx - rec.x, rec.ty - rec.y);
        rec.popping = rec.d0 > 0.5;
        rec.p = rec.popping ? 0 : 1;
        moving ||= rec.popping;
      } else if (still || !rec.popping) {
        rec.x = rec.tx; rec.y = rec.ty; rec.vx = 0; rec.vy = 0; rec.popping = false; rec.p = 1;
      }
      rec.fresh = false;
    }
    draw();
    if (moving) { since = 0; if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); } }
  }
  function frame(t) {
    const dt = lastT ? Math.min(0.034, (t - lastT) / 1000) : 1 / 60;
    lastT = t;
    since += dt * 1000;
    const list = [...recs.values()].filter((r) => r.popping);
    let done = springStep(list, dt, SPRING.pop);
    if (!done && since > POP_MS) { for (const r of list) { r.x = r.tx; r.y = r.ty; r.vx = 0; r.vy = 0; } done = true; }
    for (const r of list) {
      r.p = r.d0 ? Math.max(0, Math.min(1, 1 - Math.hypot(r.tx - r.x, r.ty - r.y) / r.d0)) : 1;
      if (done) { r.p = 1; r.popping = false; }
    }
    draw();
    raf = done ? 0 : requestAnimationFrame(frame);
  }
  function draw() {
    const rem = remPx(), M = compact ? COMPACT : METRICS;
    const radius = (n) => ((n.kind === 'hub' ? M.hub : M.node).key / 2) * rem + 3;   // lines stop short of the icons
    for (const r of recs.values()) {
      const s = r.p >= 1 ? '' : ` scale(${r1(POP_FROM + (1 - POP_FROM) * r.p)})`;
      r.el.style.transform = `translate(${r1(r.x)}px, ${r1(r.y)}px)${s}`;
      r.el.style.opacity = r.p >= 1 ? '' : String(Math.round(r.p * 100) / 100);
      if (!r.edge) continue;
      const p = recs.get(r.n.parent);
      const dx = p ? r.x - p.x : 0, dy = p ? r.y - p.y : 0, d = Math.hypot(dx, dy);
      const a = p ? radius(p.n) : 0, b = radius(r.n);
      if (!p || d <= a + b) { r.edge.setAttribute('class', 'gg-edge is-hidden'); continue; }
      const ux = dx / d, uy = dy / d;
      r.edge.setAttribute('x1', r1(p.x + ux * a)); r.edge.setAttribute('y1', r1(p.y + uy * a));
      r.edge.setAttribute('x2', r1(r.x - ux * b)); r.edge.setAttribute('y2', r1(r.y - uy * b));
      r.edge.setAttribute('class', `gg-edge is-${r.n.state || 'open'}`);
      r.edge.style.opacity = r.p >= 1 ? '' : String(Math.round(r.p * 100) / 100);
    }
  }

  // Arrow keys: the nearest shown node that way. The chips sit in a row under the field.
  el.addEventListener('pointerdown', () => { byKeys = false; });
  const onKey = (e) => {
    byKeys = true;
    const key = document.activeElement?.dataset?.key;
    const cur = key != null && (view.contains(document.activeElement) || strip.contains(document.activeElement)) ? recOf(key) : null;
    if (!cur) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onClear?.(cur.n.data); return; }
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    let to = null;
    if (e.key === 'Home') to = hubKey();
    else if (dir) {
      const rem = remPx();
      const pts = [...recs.values()].map((r) => ({ key: r.n.key, x: r.tx, y: r.ty }));
      let i = 0;
      for (const r of chips.values()) pts.push({ key: r.n.key, x: size.w * (++i) / (chips.size + 1), y: size.h + 3 * rem });
      to = navPick(pts, key, dir);
    } else return;
    e.preventDefault();
    e.stopPropagation();
    const rec = recOf(to);
    if (!rec) return;
    rec.el.focus({ preventScroll: true });
    rec.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  view.addEventListener('keydown', onKey);
  strip.addEventListener('keydown', onKey);

  if (typeof ResizeObserver === 'function') {
    let w = 0, hgt = 0;
    new ResizeObserver(() => {
      if (view.clientWidth === w && view.clientHeight === hgt) return;
      w = view.clientWidth; hgt = view.clientHeight;
      if (w && hgt && layout(false)) place(true);
    }).observe(view);
  }

  return {
    el, view, strip,
    set,
    relayout() { if (layout(false)) place(true); },
    elOf: (key) => recOf(key)?.el || null,
    contains: (node) => view.contains(node) || strip.contains(node),
    focus() { const rec = [...recs.values(), ...chips.values()].find((r) => r.el.tabIndex === 0) || recOf(hubKey()); rec?.el.focus({ preventScroll: true }); },
    // For checks: where the shown nodes rest, and whether a pop-in is still running.
    get state() { return { moving: !!raf, size, nodes: [...recs.values()].map((r) => ({ key: r.n.key, x: r.tx, y: r.ty })) }; },
  };
}
