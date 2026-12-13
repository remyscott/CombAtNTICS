// The hangar's upgrade tree (public/js/ui/treelayout.js): which nodes are in the picture, which of them show, and
// where they rest. Every family of every bay is laid out whole, in the room the hangar's node panel leaves the tree on
// a 1366x768 and a 1920x1080 screen: nothing may touch, nothing may leave the box, and a pick must never move a node
// that was already on screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG } from '../shared/parts/index.js';
import { graphShape, layoutGraph, nodeBox, wrapLines, springStep, navPick, METRICS, COMPACT, SPRING } from '../public/js/ui/treelayout.js';

// The tree's part of the node panel (css/hangar.css: the panel less the mech's share and the strip of other families),
// with the browser's own bars taken off the height, and the root font size css/base.css uses at that width.
const ROOMS = [
  { name: '1366x768', w: 560, h: 516, rem: 14 },
  { name: '1920x1080', w: 663, h: 820, rem: 16 },
];
const BAYS = { body: CATALOG.bodies, hull: CATALOG.materials, size: CATALOG.sizes, weapon: CATALOG.weapons, module: CATALOG.modules, reactor: CATALOG.reactor, battery: CATALOG.battery };
const MAY_BE_EMPTY = new Set(['weapon', 'module']);
const W = CATALOG.weapons, byId = (list, id) => list.find((e) => e.id === id);

// The nodes ui/hangar.js would hand the graph (every node of the family), with their boxes.
const keyOf = (e) => (e ? String(e.id) : 'none');
function nodesFor(list, cur, { opened = null, rem, compact = false }) {
  const shape = graphShape(list, cur, { opened });
  const nodes = shape.nodes.map((n) => ({ key: keyOf(n.entry), parent: n.kind === 'hub' ? null : keyOf(n.parent), kind: n.kind, box: nodeBox(n.kind, n.entry ? n.entry.name : 'Empty', rem, compact) }));
  return { nodes, shape, anchor: shape.anchor ? String(shape.anchor.id) : null };
}
// As ui/hangargraph.js does it: the usual sizes, the compact ones when those do not fit.
function lay(list, cur, room, opened) {
  let out = null;
  for (const compact of [false, true]) {
    const M = compact ? COMPACT : METRICS, { nodes, anchor, shape } = nodesFor(list, cur, { opened, rem: room.rem, compact });
    const res = layoutGraph(nodes, { w: room.w, h: room.h }, { ring: M.ring * room.rem, gap: M.gap * room.rem, pad: M.pad * room.rem, anchor });
    out = { res, nodes, shape, compact };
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
// What a pick is: every part of every family, fitted after each of the parts next to it.
function* picks() {
  for (const [bay, list] of Object.entries(BAYS)) {
    for (const cur of list) {
      const kids = list.filter((k) => k.parent != null && k.parent === cur.id);
      const parent = cur.parent != null ? byId(list, cur.parent) : null;
      for (const next of [...kids, ...(parent ? [parent] : [])]) yield { bay, list, cur, next };
    }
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

test('the picture is the whole family; the lineage and what it leads to show; the other families are a strip', () => {
  const ids = (shape) => shape.nodes.map((n) => `${n.kind}:${n.entry ? n.entry.id : 'none'}`);
  const shown = (shape) => [...shape.visible].sort();
  const empty = graphShape(W, null);
  assert.deepEqual(ids(empty), ['hub:none', 'node:sword', 'node:gun', 'node:plasma']);
  assert.deepEqual(shown(empty), ['gun', 'none', 'plasma', 'sword']);
  assert.equal(empty.family, 'empty');
  assert.deepEqual(empty.strip, []);
  // A family is all there, whatever is fitted; what shows is the lineage and the children of each node on it.
  const sword = graphShape(W, byId(W, 'sword'));
  assert.deepEqual(ids(sword).sort(), ['hub:sword', 'node:bigSword', 'node:greatsword', 'node:katana', 'node:nodachi', 'node:twinKatana'].sort());
  assert.deepEqual(sword.strip.map((e) => e.id), ['gun', 'plasma']);
  assert.equal(sword.family, 'sword');
  const gun = graphShape(W, byId(W, 'gun'));
  const gunFamily = W.filter((e) => { for (let x = e, g = 0; x && g < 32; g++) { if (x.id === 'gun') return true; x = x.parent != null ? byId(W, x.parent) : null; } return false; });
  assert.equal(gun.nodes.length, gunFamily.length, 'every part of the family is in the picture');
  assert.deepEqual(shown(gun), ['gun', 'heavy', 'shotgun', 'smg', 'sniper']);
  assert.equal(gun.anchor.id, 'heavy', 'the deepest branch is the one that points right');
  const cannon = graphShape(W, byId(W, 'cannon'));
  assert.deepEqual(cannon.lineage.map((e) => e.id), ['gun', 'heavy', 'cannon']);
  assert.ok(cannon.visible.has('howitzer') && cannon.visible.has('smg') && cannon.visible.has('shotgun'));
  assert.ok(!cannon.visible.has('mortar'), 'what is two steps past the fitted part waits for the step between');
  assert.ok(!cannon.visible.has('minigun'), 'siblings of the lineage show, not their branches');
  assert.deepEqual(ids(cannon), ids(gun), 'the same nodes in the same order, whichever part of the family is fitted');
  assert.equal(cannon.anchor, gun.anchor);
  // What was on the lineage before stays open.
  const back = graphShape(W, byId(W, 'gun'), { opened: new Set(['heavy', 'cannon']) });
  assert.ok(back.visible.has('cannon') && back.visible.has('howitzer') && !back.visible.has('minigun'));
  // No family shows another family's parts; every shown node's parent shows too.
  for (const [bay, list] of Object.entries(BAYS)) for (const cur of list) {
    const shape = graphShape(list, cur);
    const root = shape.lineage[0], flat = list.every((e) => !list.some((k) => k.parent === e.id));
    assert.equal(shape.nodes.filter((n) => n.kind === 'hub').length, 1, `${bay}/${cur.id}: one hub`);
    for (const n of shape.nodes) if (n.parent && shape.visible.has(n.entry.id)) assert.ok(shape.visible.has(n.parent.id), `${bay}/${cur.id}: ${n.entry.id} shows without its parent`);
    if (flat) continue;
    const family = (e) => { for (let x = e, g = 0; g < 32; g++) { const up = x.parent != null ? list.find((y) => y.id === x.parent) : null; if (!up) return x; x = up; } return null; };
    for (const n of shape.nodes) assert.equal(family(n.entry), root, `${bay}/${cur.id}: ${n.entry.id} is of the fitted family`);
    assert.ok(!shape.strip.includes(root));
  }
  // A flat bay: the first in the middle whatever is fitted, the rest round it, all shown.
  for (const cur of CATALOG.materials) {
    const hull = graphShape(CATALOG.materials, cur);
    assert.equal(hull.nodes.length, CATALOG.materials.length);
    assert.equal(hull.nodes[0].entry, CATALOG.materials[0]);
    assert.ok(hull.nodes.slice(1).every((n) => n.parent === CATALOG.materials[0]));
    assert.equal(hull.visible.size, CATALOG.materials.length);
  }
});

for (const room of ROOMS) {
  test(`every family fits the tree's room on a ${room.name} screen: nothing overlaps, nothing leaves the box`, () => {
    let graphs = 0, compact = 0;
    for (const [bay, list] of Object.entries(BAYS)) {
      // A family's picture does not depend on the part fitted, so each family (and the empty slot) once.
      const seen = new Set();
      for (const cur of [...(MAY_BE_EMPTY.has(bay) ? [null] : []), ...list]) {
        const family = graphShape(list, cur).family;
        if (seen.has(family)) continue;
        seen.add(family);
        const what = `${room.name} ${bay}/${family}`;
        const out = lay(list, cur, room);
        assert.ok(out.res.fits, `${what} fits without scrolling`);
        assert.equal(out.res.w, room.w); assert.equal(out.res.h, room.h);
        check(out, what);
        graphs++;
        if (out.compact) compact++;
      }
    }
    assert.ok(graphs >= 14, `${graphs} pictures`);
    assert.ok(compact <= 2, `only the fullest families go compact (${compact} of ${graphs})`);
  });
}

test('a pick never moves a node that was on screen: positions before and after are identical', () => {
  const room = ROOMS[0];
  let checked = 0;
  for (const { bay, list, cur, next } of picks()) {
    const before = lay(list, cur, room), after = lay(list, next, room, new Set(before.shape.lineage.map((e) => e.id)));
    assert.equal(before.shape.family, after.shape.family, `${bay}: ${cur.id} -> ${next.id} stays in its family`);
    for (const id of before.shape.visible) {
      const key = String(id);
      if (!after.shape.visible.has(id)) continue;
      assert.deepEqual(after.res.pos.get(key), before.res.pos.get(key), `${bay}: ${cur.id} -> ${next.id} moved ${key}`);
      checked++;
    }
    // Stepping down and back up keeps on screen what was shown (it was opened).
    for (const id of before.shape.visible) assert.ok(after.shape.visible.has(id), `${bay}: ${cur.id} -> ${next.id} hid ${id}`);
  }
  assert.ok(checked > 300, `${checked} nodes checked`);
});

test('the same build gives the same picture', () => {
  const room = ROOMS[0];
  for (const [, list] of Object.entries(BAYS)) for (const cur of list) {
    const a = lay(list, cur, room), b = lay(list, cur, room);
    assert.deepEqual([...a.res.pos], [...b.res.pos]);
    // ... whatever order the nodes arrive in, so long as the children of a parent keep theirs.
    const { nodes, anchor } = nodesFor(list, cur, { rem: room.rem });
    const opts = { ring: METRICS.ring * room.rem, gap: METRICS.gap * room.rem, pad: METRICS.pad * room.rem, anchor };
    const one = layoutGraph(nodes, room, opts), two = layoutGraph(nodes.map((n) => ({ ...n, box: { ...n.box } })), room, opts);
    assert.deepEqual([...one.pos], [...two.pos]);
    for (const p of one.pos.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  }
});

test('upgrades go outward: a node is further from the hub than its parent (unless its run is coiled)', () => {
  let checked = 0;
  for (const room of ROOMS) for (const id of ['gun', 'katana', 'pulse', 'beam']) {
    const { res, nodes } = lay(W, byId(W, id), room);
    if (res.bent) continue;   // a coiled run goes round the hub (the next test)
    const hub = res.pos.get(nodes.find((n) => n.parent == null).key), far = (k) => Math.hypot(res.pos.get(k).x - hub.x, res.pos.get(k).y - hub.y);
    for (const n of nodes) if (n.parent != null) { assert.ok(far(n.key) > far(n.parent) + 20, `${room.name} ${id}: ${n.key} is beyond ${n.parent}`); checked++; }
  }
  assert.ok(checked > 10, `${checked} nodes checked`);
});

test('a long run of single upgrades coils instead of running off the box', () => {
  const room = ROOMS[0], S = CATALOG.sizes, out = lay(S, byId(S, 0), room);
  assert.ok(out.res.fits && out.res.bent);
  check(out, 'sizes');
});

test('a graph with no room is laid out bigger than the box rather than overlapping', () => {
  const room = { w: 320, h: 260, rem: 14 };
  const out = lay(W, byId(W, 'gun'), room);
  assert.equal(out.res.fits, false);
  assert.ok(out.res.w >= room.w && out.res.h >= room.h && (out.res.w > room.w || out.res.h > room.h));
  check(out, 'no room');
});

test('springs ease a node in and stop: no bounce; a pop-in settles in about 200 ms', () => {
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
  // The pop-in: a node's length from its parent (about 110 px), stiffer, no overshoot, most of the way in 200 ms.
  const pop = [{ x: 0, y: 0, vx: 0, vy: 0, tx: 110, ty: 0 }];
  let tp = 0, at200 = null;
  for (let done = false; !done && tp < 1; tp += 1 / 60) {
    done = springStep(pop, 1 / 60, SPRING.pop);
    assert.ok(pop[0].x <= 110.5, 'no overshoot');
    if (at200 == null && tp + 1 / 60 >= 0.2) at200 = 110 - pop[0].x;
  }
  assert.ok(at200 < 6, `within 6px at 200 ms (${at200})`);
  assert.ok(tp < 0.4, `settled after ${tp.toFixed(2)} s`);
  // A long frame (a tab coming back) does not blow it up.
  const far = [{ x: 0, y: 0, vx: 0, vy: 0, tx: 500, ty: 0 }];
  for (let i = 0; i < 40; i++) springStep(far, 0.5);
  assert.ok(Math.abs(far[0].x - 500) < 1);
});

test('arrow keys reach every shown node of a graph', () => {
  const room = ROOMS[0];
  for (const id of ['gun', 'mortar', 'pulse', 'sword']) {
    const { res, nodes, shape } = lay(W, byId(W, id), room);
    const pts = nodes.filter((n) => shape.visible.has(n.key === 'none' ? 'none' : byId(W, n.key)?.id)).map((n) => ({ key: n.key, ...res.pos.get(n.key) }));
    const seen = new Set([pts[0].key]), queue = [pts[0].key];
    while (queue.length) { const from = queue.shift(); for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const to = navPick(pts, from, dir); if (to != null && !seen.has(to)) { seen.add(to); queue.push(to); } } }
    assert.equal(seen.size, pts.length, `${id}: ${pts.filter((p) => !seen.has(p.key)).map((p) => p.key)} cannot be reached`);
  }
  const row = [{ key: 'l', x: 0, y: 0 }, { key: 'm', x: 100, y: 5 }, { key: 'r', x: 200, y: 0 }, { key: 'u', x: 100, y: -90 }];
  assert.equal(navPick(row, 'm', [1, 0]), 'r'); assert.equal(navPick(row, 'm', [-1, 0]), 'l'); assert.equal(navPick(row, 'm', [0, -1]), 'u'); assert.equal(navPick(row, 'm', [0, 1]), null);
});
