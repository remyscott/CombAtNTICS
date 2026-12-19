// The maths of the hangar's upgrade graph (ui/hangargraph.js draws it; ui/hangar.js says what is in it). No DOM here,
// nothing random and no clock: the same nodes in the same box always give the same picture, so it runs under node
// (test/treelayout.test.js).
//
//   nodeBox(kind, name, rem, compact)   the room a node takes round its centre, in px
//   graphShape(list, cur, opts)         the nodes of the fitted part's family, and which of them are shown
//   layoutGraph(nodes, box, opts)       where every node rests: a radial tree, fitted to the box, overlaps parted
//   springStep(items, dt, k)            one step of the springs that carry a node that pops in to its place
//   navPick(points, from, dir)          the node an arrow key moves to
//
// Stable on purpose. graphShape always returns a family's WHOLE tree (it does not depend on which part of it is
// fitted), so the layout of a family is worked out once and every node keeps its place while the family is shown:
// fitting a part only changes which nodes are visible and how they look. ui/hangargraph.js lays a family out again
// only when the family or the room changes.
//
// The rest pose, in short. The hub is the centre; every node sits one ring further out than its parent, in the
// middle of a wedge of the circle as wide as its own branch needs.
// The family's deepest branch points right (opts.anchor), where a window has the most room. The picture is then
// stretched or squeezed, each axis on its own, to the box, and anything still touching is pushed apart. A run of
// single upgrades too long to lie straight (the frame sizes) is coiled round the hub instead. If a graph cannot be
// made to fit at all, it is laid out without the walls and the box it needs is returned (fits: false): the view
// scrolls rather than overlap.

// Sizes in rem, shared with css/hangar.css (.gn and its kinds). key: the icon's circle (the selected ring's
// diameter); label: the width of the name under it; font / line: the name's size and line height; badge: how far
// the cost figure stands above the circle.
export const METRICS = {
  ring: 7.6, gap: 0.4, pad: 0.5,
  node: { key: 2.9, label: 6.4, font: 0.66, line: 0.8, badge: 0.45 },
  hub: { key: 3.5, label: 7, font: 0.72, line: 0.86, badge: 0.45 },
};
export const COMPACT = {
  ring: 6.6, gap: 0.3, pad: 0.35,
  node: { key: 2.6, label: 5.6, font: 0.62, line: 0.75, badge: 0.4 },
  hub: { key: 3.1, label: 6.2, font: 0.66, line: 0.8, badge: 0.4 },
};
const GLYPH = 0.6;        // a monospace character's width, in em
const MAX_LINES = 3;

// How many lines `name` takes in a label `per` characters wide (words wrap; a word longer than a line breaks).
export function wrapLines(name, per) {
  const words = String(name || '').split(/\s+/).filter(Boolean);
  if (!words.length || per < 1) return 0;
  let lines = 1, used = 0;
  for (const w of words) {
    let len = w.length;
    if (used && used + 1 + len <= per) { used += 1 + len; continue; }
    if (used) lines++;
    while (len > per) { lines++; len -= per; }
    used = len;
  }
  return lines;
}

// The box of a node round its centre (the middle of its round key): { hw, up, down } in px.
export function nodeBox(kind, name, rem = 16, compact = false) {
  const m = (compact ? COMPACT : METRICS)[kind] || (compact ? COMPACT : METRICS).node;
  const per = m.font ? Math.floor(m.label / (m.font * GLYPH)) : 0;
  const lines = Math.min(MAX_LINES, wrapLines(name, per));
  return {
    hw: Math.max(m.key, m.label) / 2 * rem,
    up: (m.key / 2 + m.badge) * rem,
    down: (m.key / 2 + (lines ? 0.25 + lines * m.line : 0.1)) * rem,
  };
}

// ---- what is in the picture ----
// list: a bay's entries ({ id, parent }); cur: the fitted entry, or null for an empty slot.
// opts: { roots (the families' roots, in display order; by default the entries with no parent in the list),
//         opened (Set of ids that were on the lineage earlier while this family showed: their children stay shown),
//         lookahead (generations shown below each node of the lineage: 1, its children) }
// -> { family: a key for the layout ('empty', 'flat' or the root's id: the same for every part of a family),
//      nodes: [{ entry, parent (entry | null), kind: 'hub' | 'node' }] (the hub first; its entry is null for an
//               empty slot). The WHOLE family, whatever is fitted, so its layout never changes with a pick.
//      visible: Set of the ids shown ('none' for an empty slot's hub),
//      strip: the roots of the other families, anchor: the hub's child that should point right (or null),
//      lineage: root..cur }
//   empty slot         the hub and every family's root round it, all shown
//   a flat bay         (nothing upgrades from anything: hull materials) the first of them in the middle, the others
//                      round it, all shown; the fitted one is only marked
//   otherwise          the fitted part's family from its root. Shown: the lineage (root to fitted) and the children
//                      of each node on it (and of `opened`): picking a part reveals what it leads to.
export function graphShape(list, cur, { roots = null, opened = null, lookahead = 1 } = {}) {
  const ids = new Set(list.map((e) => e.id));
  const kidsOf = (e) => list.filter((k) => k !== e && k.parent != null && k.parent === e.id);
  const tops = roots || list.filter((e) => e.parent == null || !ids.has(e.parent));
  const flat = list.every((e) => !kidsOf(e).length);
  const nodes = [];
  if (!cur || flat) {
    const hub = cur ? tops[0] : null;
    nodes.push({ entry: hub, parent: null, kind: 'hub' });
    for (const r of tops) if (r !== hub) nodes.push({ entry: r, parent: hub, kind: 'node' });
    const visible = new Set(nodes.map((n) => (n.entry ? n.entry.id : 'none')));
    return { family: cur ? 'flat' : 'empty', nodes, visible, strip: [], anchor: null, lineage: cur ? [cur] : [] };
  }
  const lineage = [cur];
  for (let e = cur, guard = 0; e.parent != null && guard < 64; guard++) { const up = list.find((x) => x.id === e.parent); if (!up || lineage.includes(up)) break; lineage.unshift(up); e = up; }
  const root = lineage[0];
  const depth = (e, guard = 0) => 1 + (guard < 64 ? kidsOf(e).reduce((t, k) => Math.max(t, depth(k, guard + 1)), 0) : 0);
  const walk = (e, parent, guard) => {
    nodes.push({ entry: e, parent, kind: parent ? 'node' : 'hub' });
    if (guard < 64) for (const k of kidsOf(e)) walk(k, e, guard + 1);
  };
  walk(root, null, 0);
  // Shown: from each open node (the lineage, and what was opened before), `lookahead` generations down.
  const open = new Set([...lineage.map((e) => e.id), ...(opened || [])]);
  const visible = new Set();
  const visit = (e, reach, guard) => {
    visible.add(e.id);
    const r = open.has(e.id) ? Math.max(reach, lookahead) : reach;
    if (r > 0 && guard < 64) for (const k of kidsOf(e)) visit(k, r - 1, guard + 1);
  };
  visit(root, 0, 0);
  // The deepest branch points right; with nothing deeper than the rest, the first.
  const first = kidsOf(root), depths = first.map((k) => depth(k));
  const most = Math.max(0, ...depths);
  const anchor = first.length && depths.some((d) => d < most) ? first[depths.indexOf(most)] : null;
  return { family: String(root.id), nodes, visible, strip: tops.filter((r) => r !== root), anchor, lineage };
}

const TAU = Math.PI * 2;
const isReal = (n) => n.kind !== 'mod' && n.kind !== 'stub';

function buildTree(nodes) {
  const by = new Map(nodes.map((n, i) => [n.key, { ...n, i, kids: [], up: null }]));
  let root = null;
  for (const n of by.values()) {
    const p = n.parent != null ? by.get(n.parent) : null;
    if (p && p !== n) { p.kids.push(n); n.up = p; } else if (!root) root = n;
  }
  // Anything whose parent is missing hangs off the root, so nothing is ever left unplaced.
  for (const n of by.values()) if (n !== root && !n.up) { root.kids.push(n); n.up = root; }
  return { root, list: [...by.values()] };
}

// The length of the run of single upgrades that starts at `n` (n, its only real child, that one's, ...).
function runLength(n) {
  let len = 0;
  for (let c = n, guard = 0; c && guard < 64; guard++) {
    len++;
    const real = c.kids.filter(isReal);
    c = real.length === 1 ? real[0] : null;
  }
  return len;
}

// Where everything goes with the hub at 0,0 and no walls: polar (r, a) and x, y on every node.
function pose(tree, o, bend) {
  const { root, list } = tree;
  let ring = o.ring;
  const pitch = (n) => (2 * n.box.hw + n.box.up + n.box.down) / 2 + o.gap;
  const lenOf = (n) => n.len ?? (n.kind === 'mod' ? 0.6 : n.kind === 'stub' ? 0.5 : 1);
  const share = (n) => (isReal(n) ? 1 : 0.25);   // of the angle to spare
  const setR = (n, r) => { n.r = r; for (const k of n.kids) setR(k, r + ring * lenOf(k)); };
  const need = (n) => { n.need = Math.max(n === root ? 0 : pitch(n) / n.r, n.kids.reduce((t, k) => t + need(k), 0)); return n.need; };
  setR(root, 0);
  need(root);
  // More round the hub than a circle of this radius holds: a bigger circle.
  if (root.need > TAU * 0.96) { ring *= Math.min(1.7, root.need / (TAU * 0.96)); setR(root, 0); need(root); }

  // Splits `span` between the kids of n, starting at angle `from`: each gets what it needs and a share of the rest.
  const fan = (n, from, span) => {
    const total = n.kids.reduce((t, k) => t + k.need, 0) || 1, shares = n.kids.reduce((t, k) => t + share(k), 0) || 1;
    const spare = span - total;
    let a = from;
    for (const k of n.kids) {
      k.wedge = spare >= 0 ? k.need + spare * share(k) / shares : k.need * span / total;
      k.a = a + k.wedge / 2;
      a += k.wedge;
    }
  };
  const coil = (n) => {
    // n's only real child starts a long run: it and what follows go round the hub, each a node's width along and
    // a little further out, so that a full turn clears the one inside it.
    const arc = 2 * n.box.hw + o.gap * 2, turn = 2 * n.box.hw + o.gap * 2;
    for (let cur = n, guard = 0; guard < 64; guard++) {
      const real = cur.kids.filter(isReal), rest = cur.kids.filter((k) => !isReal(k));
      rest.forEach((k, i) => { k.r = cur.r + ring * lenOf(k); k.a = cur.a + (i - (rest.length - 1) / 2) * (pitch(k) / k.r); k.wedge = 0; });
      if (real.length !== 1) { if (real.length) { cur.wedge = Math.min(1.6, real.reduce((t, k) => t + k.need, 0) * 1.2); real.forEach((k) => place(k)); } break; }
      const c = real[0], da = arc / cur.r;
      c.r = cur.r + turn * da / TAU;
      c.a = cur.a + da;
      c.wedge = 0.5;
      cur = c;
    }
  };
  const place = (n) => {
    if (!n.kids.length) return;
    const real = n.kids.filter(isReal);
    if (bend && n !== root && real.length === 1 && runLength(real[0]) >= 3) { coil(n); return; }
    const total = n.kids.reduce((t, k) => t + k.need, 0);
    const span = Math.min(n.wedge, o.cap, Math.max(total * 1.3, total + 0.25));
    fan(n, n.a - span / 2, span);
    n.kids.forEach(place);
  };
  root.a = 0; root.wedge = TAU;
  if (root.kids.length) {
    fan(root, -Math.PI / 2, TAU);
    const anchor = root.kids.find((k) => k.key === o.anchor) || (root.kids.filter(isReal).length === 1 ? root.kids.find(isReal) : null);
    if (anchor) { const turn = anchor.a; for (const k of root.kids) k.a -= turn; }
    root.kids.forEach(place);
  }
  for (const n of list) { n.x = n.r * Math.cos(n.a); n.y = n.r * Math.sin(n.a); }
  root.x = 0; root.y = 0;
}

function bounds(list) {
  let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity, cl = Infinity, cr = -Infinity, ct = Infinity, cb = -Infinity;
  for (const n of list) {
    l = Math.min(l, n.x - n.box.hw); r = Math.max(r, n.x + n.box.hw);
    t = Math.min(t, n.y - n.box.up); b = Math.max(b, n.y + n.box.down);
    cl = Math.min(cl, n.x); cr = Math.max(cr, n.x); ct = Math.min(ct, n.y); cb = Math.max(cb, n.y);
  }
  return { l, r, t, b, w: r - l, h: b - t, cw: cr - cl, ch: cb - ct };
}

// Two boxes closer than `gap`: how far they are into each other along x and y (null when they are clear).
function overlap(a, b, gap) {
  const px = a.box.hw + b.box.hw + gap - Math.abs(a.x - b.x);
  if (px <= 0) return null;
  const py = a.y <= b.y ? a.y + a.box.down + gap - (b.y - b.box.up) : b.y + b.box.down + gap - (a.y - a.box.up);
  return py <= 0 ? null : { px, py };
}

// Pushes apart whatever touches, half each, along the way that takes least; `wall` keeps everything inside it.
// -> true when nothing touches (and nothing is outside the wall).
function part(list, gap, wall, rounds) {
  const clamp = () => {
    if (!wall) return;
    for (const n of list) {
      n.x = Math.max(wall.pad + n.box.hw, Math.min(wall.w - wall.pad - n.box.hw, n.x));
      n.y = Math.max(wall.pad + n.box.up, Math.min(wall.h - wall.pad - n.box.down, n.y));
    }
  };
  clamp();
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], o = overlap(a, b, gap);
        if (!o || (o.px < 0.01 && o.py < 0.01)) continue;
        moved = true;
        if (o.px <= o.py) {
          const s = a.x < b.x || (a.x === b.x && a.i < b.i) ? -1 : 1, d = o.px / 2 + 0.01;
          a.x += s * d; b.x -= s * d;
        } else {
          const s = a.y < b.y || (a.y === b.y && a.i < b.i) ? -1 : 1, d = o.py / 2 + 0.01;
          a.y += s * d; b.y -= s * d;
        }
      }
    }
    clamp();
    if (!moved) return true;
  }
  return clear(list, gap - 0.5, wall);
}

function clear(list, gap, wall) {
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (wall && (a.x - a.box.hw < wall.pad - 0.5 || a.x + a.box.hw > wall.w - wall.pad + 0.5 || a.y - a.box.up < wall.pad - 0.5 || a.y + a.box.down > wall.h - wall.pad + 0.5)) return false;
    for (let j = i + 1; j < list.length; j++) if (overlap(a, list[j], gap)) return false;
  }
  return true;
}

// One try at the box: pose, scale each axis to the room there is, centre, part.
function attempt(nodes, box, o, bend) {
  const tree = buildTree(nodes);
  pose(tree, o, bend);
  const list = tree.list, b0 = bounds(list);
  const scale = (room, full, centres) => (centres > 0.5 ? Math.max(o.squeeze, Math.min(o.stretch, (room - (full - centres)) / centres)) : 1);
  const sx = scale(box.w - 2 * o.pad, b0.w, b0.cw), sy = scale(box.h - 2 * o.pad, b0.h, b0.ch);
  for (const n of list) { n.x *= sx; n.y *= sy; }
  const b1 = bounds(list), dx = (box.w - b1.w) / 2 - b1.l, dy = (box.h - b1.h) / 2 - b1.t;
  for (const n of list) { n.x += dx; n.y += dy; }
  const ok = part(list, o.gap, { w: box.w, h: box.h, pad: o.pad }, 160);
  return { list, ok, squeezed: Math.min(sx, sy) };
}

// nodes: [{ key, parent (key | null: the hub), kind ('hub' | 'node' | 'mod' | 'stub'), box: { hw, up, down },
//           len (rings from its parent; by default 1, a mod 0.6, a stub 0.5) }]
// box:   { w, h } the room there is, px
// opts:  { ring, gap, pad (px), anchor (key of the hub's child that points right), stretch, squeeze, cap }
// -> { pos: Map key -> { x, y }, w, h (the box it needs: the one given when it fits), fits, bent }
export function layoutGraph(nodes, box, opts = {}) {
  const o = { ring: 110, gap: 6, pad: 8, anchor: null, stretch: 1.6, squeeze: 0.55, cap: Math.PI * 0.95, ...opts };
  const out = (list, w, h, fits, bent) => ({ pos: new Map(list.map((n) => [n.key, { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 }])), w, h, fits, bent });
  if (!nodes.length) return out([], box.w, box.h, true, false);
  const straight = attempt(nodes, box, o, false);
  if (straight.ok) return out(straight.list, box.w, box.h, true, false);
  // Too tight with the deepest branch pointing right: the branches as they come.
  const loose = o.anchor == null ? straight : attempt(nodes, box, { ...o, anchor: null }, false);
  if (loose.ok) return out(loose.list, box.w, box.h, true, false);
  const bent = attempt(nodes, box, o, true);
  if (bent.ok) return out(bent.list, box.w, box.h, true, true);
  // No room: the pose at its natural size, parted with no walls, in a box as big as it takes.
  const tree = buildTree(nodes);
  pose(tree, o, false);
  part(tree.list, o.gap, null, 400);
  const b = bounds(tree.list), w = Math.max(box.w, Math.ceil(b.w + 2 * o.pad)), h = Math.max(box.h, Math.ceil(b.h + 2 * o.pad));
  const dx = (w - b.w) / 2 - b.l, dy = (h - b.h) / 2 - b.t;
  for (const n of tree.list) { n.x += dx; n.y += dy; }
  return out(tree.list, w, h, false, false);
}

// Do the boxes of two placed nodes touch? (For the tests and for anyone checking a layout.)
export function boxesTouch(a, b, gap = 0) {
  return !!overlap(a, b, gap);
}

// ---- springs ----
// items: [{ x, y, vx, vy, tx, ty }]. Critically damped, so a node eases in and stops: no bounce, no jitter.
// -> true once everything is where it should be (and has been put exactly there). SPRING.pop is the stiffer one a
// node that is revealed pops in on: settled in about 200 ms.
export const SPRING = { k: 420, pop: 1100, rest: 0.4, still: 6 };
export function springStep(items, dt, k = SPRING.k) {
  const c = 2 * Math.sqrt(k), step = Math.min(dt, 1 / 30);
  let settled = true;
  for (const n of items) {
    const ax = k * (n.tx - n.x) - c * n.vx, ay = k * (n.ty - n.y) - c * n.vy;
    n.vx += ax * step; n.vy += ay * step;
    n.x += n.vx * step; n.y += n.vy * step;
    if (Math.abs(n.tx - n.x) > SPRING.rest || Math.abs(n.ty - n.y) > SPRING.rest || Math.abs(n.vx) > SPRING.still || Math.abs(n.vy) > SPRING.still) settled = false;
  }
  if (settled) for (const n of items) { n.x = n.tx; n.y = n.ty; n.vx = 0; n.vy = 0; }
  return settled;
}

// The nearest point from `from` in direction dir ([1,0] right, [0,1] down, ...), within a cone; null when none.
export function navPick(points, from, dir) {
  const cur = points.find((p) => p.key === from);
  if (!cur) return null;
  let best = null, least = Infinity;
  for (const p of points) {
    if (p === cur) continue;
    const dx = p.x - cur.x, dy = p.y - cur.y;
    const along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
    if (along < 1 || across > along * 2.2 + 8) continue;
    const cost = along + across * 2;
    if (cost < least) { least = cost; best = p; }
  }
  return best ? best.key : null;
}
