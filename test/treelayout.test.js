// The hangar's upgrade graph (public/js/ui/treelayout.js): which nodes are in the picture, and where they rest.
// Every family of every bay is laid out, with every one of its parts fitted in turn, in the room the hangar's centre
// has on a 1366x768 and a 1920x1080 screen: nothing may touch, nothing may leave the box, and the same build must
// give the same picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG } from '../shared/parts/index.js';
import { graphShape, layoutGraph, nodeBox, wrapLines, springStep, nudgeOffsets, navPick, METRICS, COMPACT } from '../public/js/ui/treelayout.js';

// The graph's field (the centre column less its two straps) with the browser's own bars taken off the height, and
// the root font size css/base.css uses at that width.
const ROOMS = [
  { name: '1366x768', w: 780, h: 530, rem: 14 },
  { name: '1920x1080', w: 1250, h: 830, rem: 16 },
];
const BAYS = { body: CATALOG.bodies, hull: CATALOG.materials, size: CATALOG.sizes, weapon: CATALOG.weapons, module: CATALOG.modules, reactor: CATALOG.reactor, battery: CATALOG.battery };
const MAY_BE_EMPTY = new Set(['weapon', 'module']);

// The nodes ui/hangar.js would hand the graph, with their boxes.
function nodesFor(list, cur, { expanded = new Set(), rem, compact = false }) {
  const shape = graphShape(list, cur, { expanded });
  const key = (n) => (n.kind === 'mod' ? `~${n.mod.id}` : n.kind === 'stub' ? `${n.entry.id}+` : n.entry ? String(n.entry.id) : 'none');
  const name = (n) => (n.kind === 'mod' ? n.mod.name : n.kind === 'stub' ? '' : n.entry ? n.entry.name : 'Empty');
  const nodes = shape.nodes.map((n) => ({ key: key(n), parent: n.kind === 'hub' ? null : n.parent ? String(n.parent.id) : 'none', kind: n.kind, box: nodeBox(n.kind, name(n), rem, compact) }));
  return { nodes, shape, anchor: shape.anchor ? String(shape.anchor.id) : null };
}
// As ui/hangargraph.js does it: the usual sizes, the compact ones when those do not fit.
function lay(list, cur, room, expanded) {
  let out = null;
  for (const compact of [false, true]) {
    const M = compact ? COMPACT : METRICS, { nodes, anchor } = nodesFor(list, cur, { expanded, rem: room.rem, compact });
    const res = layoutGraph(nodes, { w: room.w, h: room.h }, { ring: M.ring * room.rem, gap: M.gap * room.rem, pad: M.pad * room.rem, anchor });
    out = { res, nodes, compact };
    if (res.fits) break;
  }
  return out;
}
// Checked here on its own terms: plain rectangles.
function check({ res, nodes }, what) {
  const rects = nodes.map((n) => { const p = res.pos.get(n.key); assert.ok(p, `${what}: ${n.key} was placed`); return { key: n.key, l: p.x - n.box.hw, r: p.x + n.box.hw, t: p.y - n.box.up, b: p.y + n.box.down }; });
  assert.equal(new Set(nodes.map((n) => n.key)).size, nodes.length, `${what}: keys are unique`);
  for (const a of rects) {
    assert.ok(a.l >= -0.5 && a.t >= -0.5 && a.r <= res.w + 0.5 && a.b <= res.h + 0.5, `${what}: ${a.key} is inside the box`);
    for (const b of rects) if (a !== b) assert.ok(a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5, `${what}: ${a.key} and ${b.key} overlap`);
  }
}

test('names wrap as the labels do', () => {
  assert.equal(wrapLines('Gun', 16), 1);
  assert.equal(wrapLines('Ultra Ultra Shotgun', 16), 2);
  assert.equal(wrapLines('Extremely Unstable Battery', 16), 2);
  assert.equal(wrapLines('Extremely Unstable Battery', 12), 3);
  assert.equal(wrapLines('', 16), 0);
  const one = nodeBox('node', 'Gun', 16), three = nodeBox('node', 'Extremely Unstable Battery', 16);
  assert.ok(three.down > one.down && three.up === one.up && three.hw === one.hw);
  assert.ok(nodeBox('hub', 'Gun', 16).up > one.up, 'the hub is bigger');
  assert.ok(nodeBox('node', 'Gun', 16, true).hw < one.hw, 'compact is smaller');
});

test('an empty slot shows only the families; a fitted one its own family and the others as a strip', () => {
  const W = CATALOG.weapons, ids = (shape) => shape.nodes.map((n) => `${n.kind}:${n.mod ? n.mod.id : n.entry ? n.entry.id : 'none'}`);
  const empty = graphShape(W, null);
  assert.deepEqual(ids(empty), ['hub:none', 'node:sword', 'node:gun', 'node:plasma']);
  assert.deepEqual(empty.strip, []);
  // A small family shows whole.
  const sword = graphShape(W, W.find((e) => e.id === 'sword'), { mods: false });
  assert.deepEqual(ids(sword).sort(), ['hub:sword', 'node:bigSword', 'node:greatsword', 'node:katana', 'node:nodachi', 'node:twinKatana'].sort());
  assert.deepEqual(sword.strip.map((e) => e.id), ['gun', 'plasma']);
  // A big one folds what is not on the way to the fitted part.
  const gun = graphShape(W, W.find((e) => e.id === 'gun'), { mods: false });
  assert.deepEqual(ids(gun), ['hub:gun', 'node:smg', 'stub:smg', 'node:shotgun', 'stub:shotgun', 'node:heavy', 'stub:heavy', 'node:sniper', 'stub:sniper']);
  assert.equal(gun.nodes.find((n) => n.kind === 'stub' && n.entry.id === 'shotgun').count, 4);
  assert.equal(gun.anchor.id, 'heavy', 'the deepest branch is the one that points right');
  const cannon = graphShape(W, W.find((e) => e.id === 'cannon'), { mods: false });
  assert.deepEqual(cannon.lineage.map((e) => e.id), ['gun', 'heavy', 'cannon']);
  assert.ok(ids(cannon).includes('node:howitzer') && ids(cannon).includes('stub:howitzer') && !ids(cannon).includes('node:mortar'));
  assert.ok(ids(cannon).includes('node:smg') && !ids(cannon).includes('node:minigun'), 'siblings of the lineage, not their branches');
  // Opened by hand: it shows.
  const opened = graphShape(W, W.find((e) => e.id === 'gun'), { mods: false, expanded: new Set(['shotgun']) });
  assert.ok(ids(opened).includes('node:sawedOff') && !ids(opened).includes('stub:shotgun') && ids(opened).includes('stub:ultraShotgun'));
  // The fitted part's mods come with it.
  const withMods = graphShape(W, W.find((e) => e.id === 'gun'));
  assert.deepEqual(withMods.nodes.filter((n) => n.kind === 'mod').map((n) => [n.mod.id, n.parent.id]), W.find((e) => e.id === 'gun').mods.map((m) => [m.id, 'gun']));
  // No family shows another family's parts.
  for (const [bay, list] of Object.entries(BAYS)) for (const cur of list) {
    const shape = graphShape(list, cur, { expanded: new Set(list.map((e) => e.id)) });
    const root = shape.lineage[0], flat = list.every((e) => !list.some((k) => k.parent === e.id));
    assert.equal(shape.nodes.filter((n) => n.kind === 'hub').length, 1, `${bay}/${cur.id}: one hub`);
    if (flat) continue;
    const family = (e) => { for (let x = e, g = 0; g < 32; g++) { const up = x.parent != null ? list.find((y) => y.id === x.parent) : null; if (!up) return x; x = up; } return null; };
    for (const n of shape.nodes) if (n.entry) assert.equal(family(n.entry), root, `${bay}/${cur.id}: ${n.entry.id} is of the fitted family`);
    assert.ok(!shape.strip.includes(root));
  }
  // A flat bay: the fitted one in the middle, the rest round it.
  const hull = graphShape(CATALOG.materials, CATALOG.materials[0]);
  assert.equal(hull.nodes.length, CATALOG.materials.length);
  assert.ok(hull.nodes.slice(1).every((n) => n.parent === CATALOG.materials[0]));
});

for (const room of ROOMS) {
  test(`every family fits the centre of a ${room.name} screen: nothing overlaps, nothing leaves the box`, () => {
    let graphs = 0, compact = 0;
    for (const [bay, list] of Object.entries(BAYS)) {
      const all = new Set(list.map((e) => e.id));
      for (const cur of [...(MAY_BE_EMPTY.has(bay) ? [null] : []), ...list]) {
        // As it opens (the lineage and its neighbours), and with every branch opened by hand.
        for (const expanded of [new Set(), all]) {
          const what = `${room.name} ${bay}/${cur ? cur.id : 'empty'}${expanded.size ? ' (all open)' : ''}`;
          const out = lay(list, cur, room, expanded);
          assert.ok(out.res.fits, `${what} fits without scrolling`);
          assert.equal(out.res.w, room.w); assert.equal(out.res.h, room.h);
          check(out, what);
          graphs++;
          if (out.compact) compact++;
          if (!expanded.size) assert.ok(!out.compact, `${what}: the usual sizes are enough`);
        }
      }
    }
    assert.ok(graphs > 200);
    assert.ok(compact <= graphs / 20, `only the fullest graphs go compact (${compact} of ${graphs})`);
  });
}

test('the same build gives the same picture', () => {
  const room = ROOMS[0];
  for (const [, list] of Object.entries(BAYS)) for (const cur of list) {
    const a = lay(list, cur, room, new Set()), b = lay(list, cur, room, new Set());
    assert.deepEqual([...a.res.pos], [...b.res.pos]);
    // ... whatever order the nodes arrive in, so long as the children of a parent keep theirs.
    const { nodes, anchor } = nodesFor(list, cur, { rem: room.rem });
    const opts = { ring: METRICS.ring * room.rem, gap: METRICS.gap * room.rem, pad: METRICS.pad * room.rem, anchor };
    const one = layoutGraph(nodes, room, opts), two = layoutGraph(nodes.map((n) => ({ ...n, box: { ...n.box } })), room, opts);
    assert.deepEqual([...one.pos], [...two.pos]);
    for (const p of one.pos.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  }
});

test('upgrades go outward: a node is further from the hub than its parent', () => {
  const room = ROOMS[1], W = CATALOG.weapons;
  for (const id of ['gun', 'cannon', 'katana', 'pulse', 'beam']) {
    const { res, nodes } = lay(W, W.find((e) => e.id === id), room, new Set());
    const hub = res.pos.get(nodes.find((n) => n.parent == null).key), far = (k) => Math.hypot(res.pos.get(k).x - hub.x, res.pos.get(k).y - hub.y);
    for (const n of nodes) if (n.parent != null && n.kind === 'node') assert.ok(far(n.key) > far(n.parent) + 20, `${id}: ${n.key} is beyond ${n.parent}`);
  }
});

test('a long run of single upgrades coils instead of running off the box', () => {
  const room = ROOMS[0], S = CATALOG.sizes, out = lay(S, S.find((e) => e.id === 0), room, new Set(S.map((e) => e.id)));
  assert.ok(out.res.fits && out.res.bent);
  check(out, 'sizes, all open');
});

test('a graph with no room is laid out bigger than the box rather than overlapping', () => {
  const W = CATALOG.weapons, room = { w: 320, h: 260, rem: 14 };
  const out = lay(W, W.find((e) => e.id === 'gun'), room, new Set(W.map((e) => e.id)));
  assert.equal(out.res.fits, false);
  assert.ok(out.res.w >= room.w && out.res.h >= room.h && (out.res.w > room.w || out.res.h > room.h));
  check(out, 'no room');
});

test('springs ease a node in and stop: no bounce, settled in about 400 ms', () => {
  const items = [{ x: 0, y: 0, vx: 0, vy: 0, tx: 300, ty: -200 }, { x: 50, y: 50, vx: 0, vy: 0, tx: 50, ty: 50 }];
  let t = 0, settled = false, at400 = null;
  while (!settled && t < 2) {
    settled = springStep(items, 1 / 60); t += 1 / 60;
    assert.ok(items[0].x <= 300.5 && items[0].y >= -200.5, 'no overshoot');
    if (at400 == null && t >= 0.4) at400 = Math.hypot(items[0].x - 300, items[0].y + 200);
  }
  assert.ok(settled && t < 0.6, `settled after ${t.toFixed(2)} s`);
  assert.ok(at400 == null || at400 < 3, `within 3px at 400 ms (${at400})`);
  assert.deepEqual([items[0].x, items[0].y, items[0].vx, items[0].vy], [300, -200, 0, 0]);
  assert.equal(springStep(items, 1 / 60), true, 'and stays settled');
  // A long frame (a tab coming back) does not blow it up.
  const far = [{ x: 0, y: 0, vx: 0, vy: 0, tx: 500, ty: 0 }];
  for (let i = 0; i < 40; i++) springStep(far, 0.5);
  assert.ok(Math.abs(far[0].x - 500) < 1);
});

test('the neighbours of the node under the pointer step aside, a little, and it does not move', () => {
  const pts = [{ key: 'a', x: 100, y: 100 }, { key: 'b', x: 160, y: 100 }, { key: 'c', x: 100, y: 20 }, { key: 'd', x: 600, y: 100 }];
  const off = nudgeOffsets(pts, 'a', 200, 8);
  assert.ok(!off.has('a') && !off.has('d'));
  assert.ok(off.get('b').dx > 0 && off.get('b').dx <= 8 && off.get('b').dy === 0);
  assert.ok(off.get('c').dy < 0 && Math.abs(off.get('c').dx) < 1e-9);
  assert.ok(off.get('b').dx > Math.abs(off.get('c').dy), 'the nearer one moves more');
  assert.equal(nudgeOffsets(pts, 'nobody', 200, 8).size, 0);
});

test('arrow keys reach every node of a graph', () => {
  const room = ROOMS[0], W = CATALOG.weapons;
  for (const id of ['gun', 'mortar', 'pulse', 'sword']) {
    const { res, nodes } = lay(W, W.find((e) => e.id === id), room, new Set());
    const pts = nodes.map((n) => ({ key: n.key, ...res.pos.get(n.key) }));
    const seen = new Set([pts[0].key]), queue = [pts[0].key];
    while (queue.length) { const from = queue.shift(); for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const to = navPick(pts, from, dir); if (to != null && !seen.has(to)) { seen.add(to); queue.push(to); } } }
    assert.equal(seen.size, pts.length, `${id}: ${pts.filter((p) => !seen.has(p.key)).map((p) => p.key)} cannot be reached`);
  }
  const row = [{ key: 'l', x: 0, y: 0 }, { key: 'm', x: 100, y: 5 }, { key: 'r', x: 200, y: 0 }, { key: 'u', x: 100, y: -90 }];
  assert.equal(navPick(row, 'm', [1, 0]), 'r'); assert.equal(navPick(row, 'm', [-1, 0]), 'l'); assert.equal(navPick(row, 'm', [0, -1]), 'u'); assert.equal(navPick(row, 'm', [0, 1]), null);
});
