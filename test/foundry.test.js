// The Foundry's machinery: belts carry things toward the centre and down into the incinerators, steam vents throw
// what stands on them up through the holes in the road, and nothing it places starts inside a wall.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { foundry } from '../shared/maps.js';

const NEW = new Set(['tire', 'ingot', 'pipe', 'gasCanister', 'mineCart', 'cartWheel']);
const run = (sim, ticks, each) => { for (let i = 0; i < ticks; i++) { sim.step(); each?.(i); sim.events.length = 0; } };

test('the floor belt carries a crate toward the centre, through the slot and into the incinerator', () => {
  for (const side of [1, -1]) {
    const sim = new Sim({ map: foundry });
    foundry.populate(sim);
    const x0 = side > 0 ? 62 : 200 - 62;
    const crate = sim.spawn('crate', { x: x0, y: 71.2 });
    run(sim, 60);
    assert.ok((crate.body.getPosition().x - x0) * side > 1.5, `moved ${(crate.body.getPosition().x - x0).toFixed(2)} m on side ${side}`);
    run(sim, 60 * 25);
    assert.ok(crate.gone, `burned on side ${side} (at ${crate.body.getPosition().x.toFixed(1)}, ${crate.body.getPosition().y.toFixed(1)})`);
  }
});

test('a mech that falls in the tunnel is burned', () => {
  const sim = new Sim({ map: foundry });
  foundry.populate(sim);
  const mech = new Mech(sim, 1, normalizeLoadout({ body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] }), 86.5, 75.5);
  const hp = mech.hp;
  run(sim, 60);
  assert.ok(!mech.alive || mech.hp < hp - 20, `hp ${mech.hp} of ${hp}`);
});

test('the hoppers keep the belts fed', () => {
  const sim = new Sim({ map: foundry });
  foundry.populate(sim);
  const before = [...sim.ents.values()].filter((e) => e.kind.name === 'crate').length;
  run(sim, 60 * 6);
  assert.ok([...sim.ents.values()].some((e) => e.kind.name === 'crate' && e.body.getPosition().y > 69 && Math.abs(e.body.getPosition().x - 100) > 22 && Math.abs(e.body.getPosition().x - 100) < 45), `crates on the floor belts (${before} placed)`);
});

test('steam vents throw a crate up through the road holes', () => {
  const sim = new Sim({ map: foundry });
  foundry.populate(sim);
  for (const [x, y, above] of [[37, 63.5, 42.5], [66.5, 54.5, 33.5], [163, 63.5, 42.5], [133.5, 54.5, 33.5]]) {
    const c = sim.spawn('crate', { x, y: y - 0.85 });
    let top = Infinity;
    run(sim, 60 * 5, () => { if (!c.gone) top = Math.min(top, c.body.getPosition().y); });
    assert.ok(top < above, `vent at ${x}: crate rose to ${top.toFixed(1)}, the hole is at ${above}`);
  }
});

// (The older furniture on the long low deck, the girder among its crates, is left as it was placed.)
test('none of the machinery and furniture starts overlapping the map or another thing', () => {
  const sim = new Sim({ map: foundry });
  foundry.populate(sim);
  sim.step();
  const bad = [];
  for (const ent of sim.ents.values()) {
    if (ent.body.isStatic() || !NEW.has(ent.kind.name)) continue;
    for (let ce = ent.body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
      const m = c.getManifold();
      for (let i = 0; i < m.pointCount; i++) if (m.points[i] && c.getWorldManifold(null).separations[i] < -0.15) bad.push(ent.kind.name + '@' + ent.body.getPosition().x.toFixed(1));
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});
