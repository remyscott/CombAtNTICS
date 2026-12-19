// The radial hangar's layout (public/js/ui/ringlayout.js): the seeds evenly round the mech, every tree inside its own
// slice, neighbours never crowded, and the same picture whatever is fitted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG } from '../shared/parts/index.js';
import { ringLayout, seedTree, walk, fitBox, boxOf, elasticStep, chipLabels, RING } from '../public/js/ui/ringlayout.js';

const SEEDS = [
  { key: 'body', sections: [{ key: 'body', list: CATALOG.bodies }, { key: 'material', list: CATALOG.materials }, { key: 'size', list: CATALOG.sizes }] },
  { key: 'weapon0', sections: [{ key: 'weapon', list: CATALOG.weapons }] },
  { key: 'module0', sections: [{ key: 'module', list: CATALOG.modules }] },
  { key: 'power', sections: [{ key: 'reactor', list: CATALOG.reactor }, { key: 'battery', list: CATALOG.battery }] },
  { key: 'module1', sections: [{ key: 'module', list: CATALOG.modules }] },
  { key: 'weapon1', sections: [{ key: 'weapon', list: CATALOG.weapons }] },
];
const trees = SEEDS.map((s) => ({ key: s.key, root: seedTree(s) }));

test('every catalog entry is a node of its seed, exactly once', () => {
  for (const [i, s] of SEEDS.entries()) {
    const keys = [];
    walk(trees[i].root, (n) => { if (n.kind === 'node') keys.push(n.key); });
    const want = s.sections.reduce((t, sec) => t + sec.list.length, 0);
    assert.equal(keys.length, want, s.key);
    assert.equal(new Set(keys).size, keys.length, `${s.key}: duplicate keys`);
  }
});

test('merged seeds have a section per part, single seeds hang families off the seed', () => {
  assert.deepEqual(trees[0].root.children.map((c) => c.kind), ['section', 'section', 'section']);
  assert.ok(trees[1].root.children.every((c) => c.kind === 'node' && c.entry.parent == null));
});

test('seeds sit evenly on the ring, the first straight up', () => {
  const at = ringLayout(trees);
  trees.forEach((t, i) => {
    const p = at.get(t.key);
    assert.ok(Math.abs(p.r - RING.hub) < 1e-9);
    const want = -Math.PI / 2 + (i * Math.PI * 2) / trees.length;
    assert.ok(Math.abs(p.a - want) < 1e-9, t.key);
  });
});

test('every node stays inside its seed slice and further out than its parent', () => {
  const at = ringLayout(trees);
  const half = Math.PI / trees.length;
  for (const p of at.values()) {
    const i = trees.findIndex((t) => t.key === p.seed), mid = -Math.PI / 2 + i * 2 * half;
    assert.ok(Math.abs(p.a - mid) <= half + 1e-9, `${p.seed} leaves its slice`);
    if (p.parent) assert.ok(p.r > at.get(p.parent).r, 'a child is further out');
  }
});

test('nodes of one seed never crowd each other', () => {
  const at = ringLayout(trees);
  const list = [...at.entries()];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const [ka, a] = list[i], [kb, b] = list[j];
      if (a.seed !== b.seed) continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(d > RING.minArc * 0.55, `${ka} and ${kb} are ${d.toFixed(2)} m apart`);
    }
  }
});

test('a bigger hub moves everything out; the seeds keep their angles', () => {
  const a = ringLayout(trees), b = ringLayout(trees, { hub: 9 });
  for (const [k, p] of a) { assert.ok(b.get(k).r >= 9 - 1e-9); if (p.depth === 0) assert.ok(Math.abs(b.get(k).a - p.a) < 1e-9); }
});

test('a small branch stays close by its parent instead of spreading over the slice', () => {
  const kids = ['a', 'b', 'c'].map((k) => ({ key: k, children: [] }));
  const m = ringLayout([{ key: 's', root: { key: 's', children: kids } }, { key: 't', root: { key: 't', children: [] } }], { span: undefined });
  const s = m.get('s');
  for (const k of ['a', 'b', 'c']) {
    const p = m.get(k);
    assert.ok(Math.hypot(p.x - s.x, p.y - s.y) < RING.step + RING.minArc * 1.2, `${k} is ${Math.hypot(p.x - s.x, p.y - s.y).toFixed(2)} m from its seed`);
  }
});

test('many families fan out close round their slot, in two layers, no line under a node', () => {
  // As the hangar asks for it: an empty slot's small slice of the circle, flown into.
  const at = (n, open = []) => {
    const kids = Array.from({ length: n }, (_, i) => ({ key: `k${i}`, children: open.includes(i) ? ['x', 'y', 'z'].map((c) => ({ key: `k${i}${c}`, children: [] })) : [] }));
    const seed = (key, children = []) => ({ key, share: 0.35, root: { key, children } });
    return ringLayout([{ key: 'body', root: { key: 'body', children: [] } }, seed('l'), { ...seed('s', kids), span: 0.8 }, seed('r'), ...['a', 'b', 'c'].map((key) => ({ key, root: { key, children: [] } }))]);
  };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (let n = RING.row + 1; n <= 12; n++) {
    const m = at(n), s = m.get('s'), kids = Array.from({ length: n }, (_, i) => m.get(`k${i}`));
    if (n <= 8) for (const k of kids) assert.ok(dist(k, s) < 3.5, `${n}: ${dist(k, s).toFixed(2)} m from the slot`);
    for (const k of kids) {
      for (const other of ['l', 'r']) assert.ok(dist(k, m.get(other)) > 1.1, `${n}: on the next slot`);
      for (const q of kids) {
        if (q === k) continue;
        assert.ok(dist(k, q) > RING.minArc * 0.9, `${n}: ${dist(k, q).toFixed(2)} m apart`);
        const d = dist(k, s), ux = (k.x - s.x) / d, uy = (k.y - s.y) / d, t = (q.x - s.x) * ux + (q.y - s.y) * uy;
        if (t > 0 && t < d) assert.ok(Math.abs((q.x - s.x) * uy - (q.y - s.y) * ux) > 0.5, `${n}: a line runs under a node`);
      }
    }
  }
  // Opening a family leaves the others where they are; what it opens stands clear beyond them.
  const shut = at(8);
  for (let i = 0; i < 8; i++) {
    const m = at(8, [i]);
    for (const [k, p] of shut) assert.ok(dist(p, m.get(k)) < 1e-9, `${k} moved`);
    for (const c of ['x', 'y', 'z']) for (const [k, p] of m) if (k !== `k${i}${c}`) assert.ok(dist(p, m.get(`k${i}${c}`)) > 1.1, `k${i}${c} on ${k}`);
  }
});

test('fitBox frames a box and clamps the zoom', () => {
  const v = fitBox({ x0: -10, y0: -5, x1: 10, y1: 5 }, 848, 448, { margin: 24 });
  assert.equal(v.s, 40);
  assert.equal(v.ox, 0);
  assert.equal(fitBox(boxOf([{ x: 1, y: 1 }], 0.1), 800, 600, { maxS: 90 }).s, 90);
});

test('a released node wobbles home and comes to rest', () => {
  const n = { x: 2, y: -1, vx: 0, vy: 0 };
  let crossed = false, done = false;
  for (let i = 0; i < 400 && !done; i++) { done = elasticStep([n], 1 / 60); if (n.x < 0) crossed = true; }
  assert.ok(crossed, 'it overshoots');
  assert.ok(done);
  assert.deepEqual([n.x, n.y], [0, 0]);
});

test('the chips\' names stand clear of each other and of the part, and stay on screen', () => {
  const view = { w: 800, h: 600 }, R = 52, r = 13, row = 22;
  for (const n of [1, 2, 4, 5, 8]) for (let mid = 0; mid < 6.28; mid += 0.35) for (const [cx, cy] of [[400, 300], [30, 300], [770, 300], [400, 20], [400, 590]]) {
    const chips = Array.from({ length: n }, (_, i) => { const a = mid + (i - (n - 1) / 2) * 0.7; return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a), r, w: 90 + i * 10 }; });
    const tags = chipLabels(chips, { cx, cy }, view, { row });
    for (const side of [1, -1]) {
      const ys = tags.filter((t) => t.side === side).map((t) => t.y).sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] >= row - 1e-6, `rows ${ys[i] - ys[i - 1]} apart`);
    }
    for (const t of tags) {
      assert.ok(t.x >= 0 && t.x + t.w <= view.w && t.y >= 0 && t.y <= view.h, 'on screen');
      if (cx === 400) assert.ok(t.side > 0 ? t.x >= cx + R + r : t.x + t.w <= cx - R - r, 'clear of the part and its chips');
    }
    const keep = { x0: 480, y0: 280, x1: 560, y1: 310 };
    const kept = chipLabels(chips, { cx, cy }, view, { row, keep });
    for (const t of kept) assert.ok(t.x >= keep.x1 || t.x + t.w <= keep.x0 || t.y + row / 2 <= keep.y0 + 1e-6 || t.y - row / 2 >= keep.y1 - 1e-6, 'clear of the button');
    for (const side of [1, -1]) {
      const ys = kept.filter((t) => t.side === side).map((t) => t.y).sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] >= row - 1e-6, 'rows still apart');
    }
  }
});
