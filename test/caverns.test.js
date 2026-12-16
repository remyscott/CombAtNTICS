// The cavern maps (shared/caverns.data.js, drawn by scripts/gen-caverns.js; built by shared/cavern.js): their rock
// is valid planck geometry with its seams shared, every floor you can get to you can also get back from, and what
// they place starts clear of the rock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { caverns, MAPS } from '../shared/maps.js';
import { CAVERNS } from '../shared/caverns.data.js';
import { parseGrid, CELL } from '../shared/cavern.js';
import { standGraph, sccs } from '../scripts/gen-caverns.js';
import { Sim } from '../shared/sim/sim.js';

const ids = Object.keys(CAVERNS);
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

test('every cavern is listed with the other maps', () => {
  assert.ok(ids.length >= 4);
  for (const id of ids) assert.equal(MAPS[id], caverns[id]);
});

for (const id of ids) {
  const map = caverns[id];

  test(`${id}: solids are convex, wound alike, and at most 12 points`, () => {
    for (const s of map.solids) {
      assert.ok(s.pts.length >= 3 && s.pts.length <= 12, `${s.pts.length} points`);
      let sign = 0;
      for (let i = 0; i < s.pts.length; i++) {
        const c = cross(s.pts[i], s.pts[(i + 1) % s.pts.length], s.pts[(i + 2) % s.pts.length]);
        if (Math.abs(c) < 1e-9) continue;   // (points along an edge, where a neighbour's corner meets it)
        assert.ok(!sign || Math.sign(c) === sign, `not convex: ${JSON.stringify(s.pts)}`);
        sign = Math.sign(c);
      }
      assert.ok(sign > 0, 'wound like rect()');
    }
  });

  test(`${id}: no corner of one piece of rock falls inside another's edge (the renderer sees every seam)`, () => {
    const rock = map.solids.filter((s) => s.finish === map.solids[0].finish);
    const corners = new Set(rock.flatMap((s) => s.pts.map((p) => p.join(','))));
    for (const s of rock) {
      for (let i = 0; i < s.pts.length; i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
        if (a[0] !== b[0] && a[1] !== b[1]) continue;
        const steps = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL / 2));
        for (let k = 1; k < steps; k++) {
          const p = [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps];
          assert.ok(!corners.has(p.join(',')), `${p} lies inside an edge of ${JSON.stringify(s.pts)}`);
        }
      }
    }
  });

  test(`${id}: from anywhere you can stand and get to, you can get back`, () => {
    const g = parseGrid(CAVERNS[id].rows);
    g.links = CAVERNS[id].links;   // lifts and vents: moves the grid alone cannot show
    const graph = standGraph(g), { comp, main, sizes } = sccs(graph);
    const seen = new Uint8Array(graph.nodes.length), stack = graph.nodes.map((_, i) => i).filter((i) => comp[i] === main);
    for (const s of stack) seen[s] = 1;
    while (stack.length) { const v = stack.pop(); for (const u of graph.out[v]) if (!seen[u]) { seen[u] = 1; stack.push(u); } }
    const trapped = graph.nodes.filter((_, i) => seen[i] && comp[i] !== main);
    assert.deepEqual(trapped, []);
    assert.ok(sizes[main] >= graph.nodes.length * 0.98, `${sizes[main]} of ${graph.nodes.length} in the big part`);
  });

  test(`${id}: spawns are in the air with floor close below, and nothing placed starts in the rock`, () => {
    const sim = new Sim({ map });
    const inRock = (x, y) => map.solids.some((s) => {
      let pos = 0, neg = 0;
      for (let i = 0; i < s.pts.length; i++) { const c = cross(s.pts[i], s.pts[(i + 1) % s.pts.length], [x, y]); if (c > 1e-9) pos++; else if (c < -1e-9) neg++; }
      return !(pos && neg);
    });
    for (const [x, y] of map.spawns) {
      assert.ok(!inRock(x, y), `spawn ${x},${y} is in rock`);
      let d = 0; while (d < 4 && !inRock(x, y + d)) d += 0.25;
      assert.ok(d < 4, `spawn ${x},${y} has no floor under it`);
    }
    map.populate(sim);
    sim.step();
    const bad = [];
    for (const ent of sim.ents.values()) {
      if (ent.body.isStatic()) continue;
      for (let ce = ent.body.getContactList(); ce; ce = ce.next) {
        const c = ce.contact;
        if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
        if (c.getFixtureA().getBody() !== sim.ground && c.getFixtureB().getBody() !== sim.ground) continue;
        const sep = c.getWorldManifold(null).separations;
        for (let i = 0; i < c.getManifold().pointCount; i++) if (sep[i] < -0.15) bad.push(ent.kind.name + '@' + ent.body.getPosition().x.toFixed(1));
      }
    }
    assert.deepEqual([...new Set(bad)], []);
  });
}
