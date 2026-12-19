// The radial hangar's maths (ui/hangarring.js draws it; ui/hangar.js says what is in it). No DOM, nothing random and
// no clock: the same seeds always give the same picture, so it runs under node (test/ringlayout.test.js).
//
//   ringLayout(seeds, opts)      where every node rests, in metres round the mech's core
//   fitBox(box, w, h, opts)      the camera ({ s, ox, oy }) that shows a box of the world in a w x h view
//   boxOf(points, pad)           the box round some laid-out points
//   elasticStep(items, dt, k, z) one step of the under-damped springs that pull a dragged node home
//
// The picture. The mech's core is the centre. Each seed (a slot: Body, Weapon 1, ...) sits on a ring of radius `hub`
// round it, the seeds evenly spaced, the first straight up. Each seed's tree grows outward inside its own slice of the
// circle: every node one step further out than its parent, in the middle of a share of its parent's angle as wide as
// its own branch needs (counted in leaves). The sections of a merged seed (Body: body, hull, size) are kept apart by a
// gap, so they read as separate choices and not as rivals. A node that is its parent's only child (a run of single
// upgrades, the frame sizes) follows it a shorter step out. A ring that would crowd its nodes is pushed out until
// neighbours are `minArc` apart.
//
// A seed with more than `row` children (an empty module slot: every family) does not line them up on one far ring: they
// fan out round the seed itself, in two layers, by turns near and far. Each far one stands in the gap between two near
// ones, so all are close by and no line to one runs under another. What grows from them starts beyond the far layer.
//
// Stable on purpose: the layout depends only on the trees (which are always whole, whatever is fitted) and `hub`, so
// fitting a part never moves a node; it only changes which nodes are shown and how they look.

export const RING = {
  hub: 5.2,          // metres from the core to the seeds
  step: 1.7,         // metres from a node to its children
  chainStep: 1.15,   // ... to an only child
  minArc: 1.3,       // the least distance between neighbours on one ring
  fill: 0.88,        // the share of a seed's slice its tree may spread over
  sectionGap: 0.6,   // leaves' worth of empty angle between the sections of a merged seed
  row: 4,            // the most children a seed lines up on one ring; more fan out round it in two layers
  fan: 2.1,          // radians round the seed the two layers may spread over (clear of the seeds beside it)
  layer: 1.05,       // metres from the near layer to the far one
};

const TAU = Math.PI * 2;

// seeds: [{ key, root, share? (its slice of the circle, relative; default 1), span? (radians its tree may spread
// over; default its slice times `fill`) }] where a node is { key, kind?, children: [node] }; kind 'section' marks a merged seed's
// sections. -> Map key -> { x, y, a (angle), r (radius), depth, seed (its seed's key), parent (key | null) }
export function ringLayout(seeds, opts = {}) {
  const o = { ...RING, ...opts };
  const out = new Map();
  // Each seed's slice of the circle is in proportion to its `share` (default 1: all even); the first is centred
  // straight up. An unused slot takes a small share, leaving the room to the trees that are in use.
  const shares = seeds.map((x) => Math.max(0.05, x.share ?? 1));
  const unit = TAU / Math.max(1e-9, shares.reduce((t, x) => t + x, 0));
  let around = -Math.PI / 2 - (shares[0] * unit) / 2;
  seeds.forEach((seed, i) => {
    const slice = shares[i] * unit;
    const mid = around + slice / 2;
    around += slice;
    const span = seed.span ?? slice * o.fill;
    const put = (key, a, r, depth, parent) => out.set(key, { x: Math.cos(a) * r, y: Math.sin(a) * r, a, r, depth, seed: seed.key, parent });
    const kids = seed.root.children || [];
    if (kids.length <= o.row || kids.some((c) => c.kind === 'section')) {
      for (const p of grow(seed.root, mid, span, o.hub, o)) put(p.node.key, p.a, p.r, p.depth, p.parent ? p.parent.node.key : null);
      return;
    }
    put(seed.root.key, mid, o.hub, 0, null);
    const fan = fanOut(kids.length, mid, o);
    kids.forEach((c, j) => put(c.key, fan[j].a, fan[j].r, 1, seed.root.key));
    // Open branches: their trees grow as usual, from a ring at the far layer's reach, about the angle of their own roots.
    const open = kids.filter((c) => c.children?.length);
    if (!open.length) return;
    const edge = Math.max(...fan.map((p) => p.r)) - (open.length === 1 ? o.chainStep : o.step);
    const about = open.reduce((t, c) => t + out.get(c.key).a, 0) / open.length;
    for (const p of grow({ children: open }, mid, span, edge, o, about)) if (p.depth > 1) put(p.node.key, p.a, p.r, p.depth, p.parent.node.key);
  });
  return out;
}

// n children round their seed (on the hub at angle `mid`), near and far by turns, evenly spread about the way out.
// The near layer is pushed out until a line to a far one passes `minArc` / 2 from the near ones beside it.
// -> [{ a, r }] round the core.
function fanOut(n, mid, o) {
  const near = Math.max(o.step, o.minArc / 2 / Math.sin(o.fan / (n - 1)));
  const gap = Math.asin(o.minArc / 2 / near);
  return Array.from({ length: n }, (_, j) => {
    const b = (j - (n - 1) / 2) * gap, d = near + (j % 2) * o.layer;
    const along = o.hub + Math.cos(b) * d, across = Math.sin(b) * d;
    return { a: mid + Math.atan2(across, along), r: Math.hypot(along, across) };
  });
}

// A tree grown outward from its root at (angle `mid`, radius `hub`), over at most `most` radians about `mid`: centred on
// `about`, or as near to it as those bounds let it.
// -> [{ node, a, r, depth, parent (its record | null) }], parents first.
function grow(root, mid, most, hub, o, about = mid) {
  // The angle each branch needs: a leaf as much as keeps `minArc` between neighbours at its own distance out, a
  // branch the sum of its leaves (with the gaps between sections). Branches stay this tight, close by their parent,
  // and only spread over less when the whole tree needs more than its span.
  const weight = new Map();
  const rAt = (depth) => hub + depth * o.step;
  const measure = (node, depth) => {
    const kids = node.children || [];
    if (!kids.length) { const w = o.minArc / rAt(Math.max(1, depth)); weight.set(node, w); return w; }
    let w = 0;
    kids.forEach((c, j) => { w += measure(c, depth + 1); if (j && (c.kind === 'section' || kids[j - 1].kind === 'section')) w += (o.sectionGap * o.minArc) / rAt(depth + 1); });
    weight.set(node, w);
    return w;
  };
  measure(root, 0);
  // Angles: the root in the middle, every node in the middle of its own share.
  const span = Math.min(most, weight.get(root));
  const play = (most - span) / 2, at0 = Math.max(mid - play, Math.min(mid + play, about)) - span / 2;
  const placed = [];
  const assign = (node, a0, a1, depth, parent) => {
    const a = (a0 + a1) / 2;
    const rec = { node, a, depth, parent, r: 0 };
    placed.push(rec);
    const kids = node.children || [];
    if (!kids.length) return;
    const total = weight.get(node);
    let at = a0;
    const per = (a1 - a0) / total;
    kids.forEach((c, j) => {
      if (j && (c.kind === 'section' || kids[j - 1].kind === 'section')) at += ((o.sectionGap * o.minArc) / rAt(depth + 1)) * per;
      const w = weight.get(c) * per;
      assign(c, at, at + w, depth + 1, rec);
      at += w;
    });
  };
  // A root with a single node under it keeps that node on its own spoke rather than spreading it over the slice.
  assign(root, at0, at0 + span, 0, null);
  // Radii: a node a step out from its parent (a short step for an only child), and each depth pushed out until its
  // neighbours have room.
  const byDepth = new Map();
  for (const p of placed) { if (!byDepth.has(p.depth)) byDepth.set(p.depth, []); byDepth.get(p.depth).push(p); }
  const minR = new Map();
  for (const [d, list] of byDepth) {
    if (d === 0) continue;
    list.sort((x, y) => x.a - y.a);
    let least = Infinity;
    for (let j = 1; j < list.length; j++) least = Math.min(least, list[j].a - list[j - 1].a);
    minR.set(d, Number.isFinite(least) && least > 1e-6 ? o.minArc / least : 0);
  }
  for (const p of placed) {   // parents come before their children in `placed`
    if (!p.parent) { p.r = hub; continue; }
    const only = (p.parent.node.children || []).length === 1;
    p.r = Math.max(p.parent.r + (only ? o.chainStep : o.step), minR.get(p.depth) || 0);
  }
  return placed;
}

// The box round some points ({ x, y }), grown by `pad` metres: { x0, y0, x1, y1 }.
export function boxOf(points, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  if (!Number.isFinite(x0)) return { x0: -pad, y0: -pad, x1: pad, y1: pad };
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

// The camera that frames `box` in a w x h view (CSS px): s = px per metre, (ox, oy) = the world point at the view's
// centre. margin: CSS px kept clear on each side; maxS / minS clamp the zoom.
export function fitBox(box, w, h, { margin = 24, maxS = 90, minS = 4 } = {}) {
  const bw = Math.max(0.5, box.x1 - box.x0), bh = Math.max(0.5, box.y1 - box.y0);
  const s = Math.max(minS, Math.min(maxS, (w - margin * 2) / bw, (h - margin * 2) / bh));
  return { s, ox: (box.x0 + box.x1) / 2, oy: (box.y0 + box.y1) / 2 };
}

// Springs that pull items ({ x, y, vx, vy }: an offset from home) back to 0, under-damped (zeta < 1) so a released
// node overshoots a little and wobbles home. -> true once all are at rest (and have been put exactly at 0).
export const ELASTIC = { k: 260, zeta: 0.42, rest: 0.002, still: 0.02 };
export function elasticStep(items, dt, k = ELASTIC.k, zeta = ELASTIC.zeta) {
  const c = 2 * zeta * Math.sqrt(k);
  let settled = true;
  let left = Math.min(dt, 0.1);
  while (left > 1e-6) {   // sub-steps, so a stall cannot blow the spring up
    const step = Math.min(left, 1 / 120);
    left -= step;
    for (const n of items) {
      if (n.held) continue;
      n.vx += (-k * n.x - c * n.vx) * step; n.vy += (-k * n.y - c * n.vy) * step;
      n.x += n.vx * step; n.y += n.vy * step;
    }
  }
  for (const n of items) {
    if (n.held) { settled = false; continue; }
    if (Math.abs(n.x) > ELASTIC.rest || Math.abs(n.y) > ELASTIC.rest || Math.abs(n.vx) > ELASTIC.still || Math.abs(n.vy) > ELASTIC.still) settled = false;
  }
  if (settled) for (const n of items) { n.x = n.y = n.vx = n.vy = 0; }
  return settled;
}

// A seed's whole tree, for ringLayout. seed: { key, sections: [{ key, list (entries { id, parent }), roots? (the
// families in display order) }] }. A seed of one section hangs that section's families straight off the seed; a
// merged seed (several sections) has a 'section' node per section between them. Keys: the seed's own key,
// `${seed}:${section}` for a section, `${seed}:${section}:${id}` for an entry.
export function seedTree(seed) {
  const multi = seed.sections.length > 1;
  const root = { key: seed.key, kind: 'seed', children: [] };
  for (const sec of seed.sections) {
    const ids = new Set(sec.list.map((e) => String(e.id)));
    const kids = new Map();
    let tops = [];
    for (const e of sec.list) {
      const p = e.parent == null ? null : String(e.parent);
      if (p == null || !ids.has(p) || p === String(e.id)) tops.push(e);
      else { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(e); }
    }
    if (sec.roots) { const order = sec.roots.map((r) => String(r.id ?? r)); tops = [...tops].sort((a, b) => order.indexOf(String(a.id)) - order.indexOf(String(b.id))); }
    const make = (e, depth) => ({
      key: `${seed.key}:${sec.key}:${e.id}`, kind: 'node', entry: e, section: sec.key,
      children: depth > 24 ? [] : (kids.get(String(e.id)) || []).map((c) => make(c, depth + 1)),
    });
    const holder = multi ? { key: `${seed.key}:${sec.key}`, kind: 'section', section: sec.key, children: [] } : root;
    holder.children.push(...tops.map((e) => make(e, 0)));
    if (multi) root.children.push(holder);
  }
  return root;
}

// Every node of a tree, parents first.
export function walk(root, fn, parent = null) {
  fn(root, parent);
  for (const c of root.children || []) walk(c, fn, root);
}

// The angle of a seed on the ring (as ringLayout places it).
export const seedAngle = (i, n) => -Math.PI / 2 + i * (TAU / Math.max(1, n));

// Where the names of a part's chips (its mods and options) stand, in CSS px: a column either side of the part, each
// name level with its chip as near as its neighbours allow. chips: [{ x, y, r, w (the text's width) }] round a part at
// (cx, cy); view: { w, h }. Returns, in the same order, [{ side (1: right of the part, -1: left), x (the text's left
// edge), y (its middle), w }]: no two rows of a column nearer than `row`, none outside the view where it can fit, and
// none under `keep` ({ x0, y0, x1, y1 }, a button standing over the canvas): the rows part above and below it.
export function chipLabels(chips, { cx, cy }, view, { row = 20, gap = 14, pad = 8, keep = null } = {}) {
  const out = chips.map(() => null);
  const reach = chips.reduce((m, c) => Math.max(m, Math.hypot(c.x - cx, c.y - cy) + c.r), 0) + gap;
  const cols = { 1: [], '-1': [] };
  chips.forEach((c, i) => {
    const dx = c.x - cx;
    cols[Math.abs(dx) > c.r * 0.5 ? Math.sign(dx) : cols[1].length <= cols[-1].length ? 1 : -1].push(i);
  });
  for (const side of [1, -1]) {
    const col = cols[side].sort((a, b) => chips[a].y - chips[b].y), want = col.map((i) => chips[i].y);
    if (!col.length) continue;
    // Spread from the top and from the bottom; halfway between the two keeps both the spacing and the middle.
    const fall = [...want], rise = [...want];
    for (let i = 1; i < col.length; i++) fall[i] = Math.max(fall[i], fall[i - 1] + row);
    for (let i = col.length - 2; i >= 0; i--) rise[i] = Math.min(rise[i], rise[i + 1] - row);
    const ys = fall.map((y, i) => (y + rise[i]) / 2), m = pad + row / 2;
    const shift = ys[0] < m ? m - ys[0] : Math.min(0, Math.max(view.h - m - ys[ys.length - 1], m - ys[0]));
    const rows = col.map((i, n) => {
      const w = chips[i].w, x = side > 0 ? cx + reach : cx - reach - w;
      return (out[i] = { side, x: Math.max(pad, Math.min(view.w - pad - w, x)), y: ys[n] + shift, w });
    });
    const under = (t) => t.x - pad < keep.x1 && t.x + t.w + pad > keep.x0 && t.y - row / 2 < keep.y1 && t.y + row / 2 > keep.y0;
    if (keep && rows.some(under)) {
      const mid = (keep.y0 + keep.y1) / 2, cut = rows.filter((t) => t.y < mid).length;
      for (let i = cut - 1, top = keep.y0 - row / 2; i >= 0; i--, top -= row) rows[i].y = Math.min(rows[i].y, top);
      for (let i = cut, low = keep.y1 + row / 2; i < rows.length; i++, low += row) rows[i].y = Math.max(rows[i].y, low);
    }
  }
  return out;
}
