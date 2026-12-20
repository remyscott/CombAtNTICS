// The piston press (shared/driftparts.js pistonPress): it hangs from a ceiling and slams down to the floor, and it
// never leaves a mech or a prop inside rock. The Foundry Works puts it under storey floors three metres thick, so
// these maps have a slab over the press with a room above it, as the Drift does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import '../shared/parts/index.js';
import { TICK_RATE } from '../shared/constants.js';
import { spawnFeature } from '../shared/driftparts.js';

const FLOOR = 20, CEIL = 14, SLAB = 11;   // the floor under the press, the underside of the slab over it, the slab's top
const rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// a passage FLOOR - CEIL tall with a press in it, a slab CEIL - SLAB thick over it and a room over that; walls far off
const ROCK = [[-40, FLOOR, 40, FLOOR + 2], [-40, SLAB, 40, CEIL], [-40, -10, -38, FLOOR], [38, -10, 40, FLOOR]];
const simOf = (rock = ROCK) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: rock.map((r) => rect(...r)) } });
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const loadout = (body) => ({ body, material: 'steel', modules: [], weapons: ['none', 'none'] });
const BODIES = ['walker', 'rover', 'hover'];

// How deep a point is in the rock (0: in the open).
const depthIn = (rock, x, y) => {
  let d = 0;
  for (const [x0, y0, x1, y1] of rock) if (x > x0 && x < x1 && y > y0 && y < y1) d = Math.max(d, Math.min(x - x0, x1 - x, y - y0, y1 - y));
  return d;
};
// The deepest any of a mech's bodies has got into rock.
const buried = (rock, mech) => Math.max(...mech.ents.filter((e) => !e.gone).map((e) => { const p = e.body.getPosition(); return depthIn(rock, p.x, p.y); }));

test('a press never carries a mech up into the slab over it, nor down into the floor of the room above', () => {
  for (const body of BODIES) for (const x of [-1.6, -0.9, -0.3, 0, 0.4, 1.1, 1.7]) {
    const sim = simOf();
    const [press] = spawnFeature(sim, { type: 'press', x: 0, y: CEIL, h: FLOOR - CEIL, period: 3 });
    const above = new Mech(sim, 1, loadout(body), x, SLAB - 2.5);
    let worst = 0;
    let up = 0;
    run(sim, 9, (i) => { worst = Math.max(worst, buried(ROCK, above)); if (i % 180 === 0) up += Math.abs(press.body.getPosition().y - press.data.y) < 0.01; });
    assert.ok(worst < 0.3, `${body} at ${x} in the room above was dragged ${worst.toFixed(2)} m into the rock`);
    assert.equal(up, 3, 'and the press below goes on as if it were not there');
  }
});

test('a mech that climbs onto the head while it is down is shed, not lifted into the ceiling', () => {
  for (const body of BODIES) for (const x of [-1.2, -0.6, 0, 0.7, 1.25]) {
    const sim = simOf();
    const [press] = spawnFeature(sim, { type: 'press', x: 0, y: CEIL, h: FLOOR - CEIL, period: 6 });
    // run to the moment it is all the way down, then set the mech on top of it
    let n = 0;
    while (press.body.getPosition().y + 0.75 < FLOOR - 0.01 && n++ < 600) sim.step();
    const top = press.body.getPosition().y - 0.75;
    const mech = new Mech(sim, 1, loadout(body), x, top - 1.6);
    let worst = 0;
    run(sim, 6, () => { worst = Math.max(worst, buried(ROCK, mech)); });
    assert.ok(worst < 0.3, `${body} stood on the head at ${x} was carried ${worst.toFixed(2)} m into the rock`);
    assert.ok(mech.y > CEIL && mech.y < FLOOR, `${body} at ${x} is in the passage still (${mech.y.toFixed(2)})`);
  }
});

test('a mech under the press is crushed and thrown clear, never driven into the floor or a wall beside it', () => {
  // open ground, and a passage barely wider than the head with a wall on one side
  for (const rock of [ROCK, [...ROCK, [1.9, CEIL, 6, FLOOR]], [...ROCK, [-6, CEIL, -1.9, FLOOR]]]) {
    for (const body of BODIES) for (const x of [-1.2, 0, 0.5, 1.3]) {
      const sim = simOf(rock);
      spawnFeature(sim, { type: 'press', x: 0, y: CEIL, h: FLOOR - CEIL, period: 3 });
      const mech = new Mech(sim, 1, loadout(body), x, FLOOR - 1.6);
      mech.invuln = 0;
      if (depthIn(rock, x, FLOOR - 1)) continue;
      let worst = 0;
      run(sim, 7, () => { worst = Math.max(worst, buried(rock, mech)); });
      assert.ok(worst < 0.3, `${body} at ${x} under the press went ${worst.toFixed(2)} m into the rock`);
      assert.ok(mech.hp < mech.maxHp, `${body} at ${x} was hurt`);
    }
  }
});

test('a mech pinned in a pocket the head fills is crushed where it stands, not pushed through the floor', () => {
  // walls both sides closer than the head is wide: there is nowhere to throw it
  const rock = [...ROCK, [-6, CEIL, -1.5, FLOOR], [1.5, CEIL, 6, FLOOR]];
  for (const body of BODIES) {
    const sim = simOf(rock);
    const [press] = spawnFeature(sim, { type: 'press', x: 0, y: CEIL, h: FLOOR - CEIL, period: 3 });
    const mech = new Mech(sim, 1, loadout(body), 0, FLOOR - 1.6);
    mech.invuln = 0;
    let worst = 0, low = 0;
    // (its first slam: the second one kills it, and the head comes down on the wreck)
    run(sim, 2.5, () => { worst = Math.max(worst, buried(rock, mech)); low = Math.max(low, press.body.getPosition().y + 0.75); });
    assert.ok(worst < 0.3, `${body} pinned went ${worst.toFixed(2)} m into the rock`);
    assert.ok(mech.hp < mech.maxHp - 30, `${body} pinned took ${mech.maxHp - mech.hp}`);
    assert.ok(low < FLOOR - 0.3, `the head stopped on the ${body} (${low.toFixed(2)})`);
  }
});

test('crates under it are crushed and thrown clear; none ends up in rock', () => {
  const sim = simOf();
  spawnFeature(sim, { type: 'press', x: 0, y: CEIL, h: FLOOR - CEIL, period: 3 });
  const crates = [-1.2, 0, 1.2].map((x) => sim.spawn('crateSteel', { x, y: FLOOR - 0.8 }));
  const up = [-0.5, 0.6].map((x) => sim.spawn('crate', { x, y: SLAB - 0.8 }));
  run(sim, 7, () => {
    for (const c of [...crates, ...up]) if (!c.gone) { const p = c.body.getPosition(); assert.ok(depthIn(ROCK, p.x, p.y) < 0.3, `a crate in rock at ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`); }
  });
  assert.ok(crates.every((c) => c.gone || Math.abs(c.body.getPosition().x) > 1.4), 'nothing is left under the head');
});

test('it hangs in sight under its housing, gives a hiss before it slams, and nothing of it reaches the room above', () => {
  const sim = simOf();
  const made = spawnFeature(sim, { type: 'press', x: 0, y: CEIL, h: FLOOR - CEIL, period: 4, phase: 0 });
  const press = made.find((e) => e.kind.name === 'pistonPress');
  assert.ok(made.length >= 2 && made.every((e) => sim.ents.get(e.id) === e));
  // every part of it, at every point of its cycle, stays under the slab's top
  const reach = () => Math.min(...made.map((e) => { const p = e.body.getPosition(), k = e.kind.look || e.kind.shapes; return p.y + Math.min(...k.map((s) => (s.t === 'circle' ? (s.y || 0) - s.r : Math.min(...s.pts.map((q) => q[1]))))); }));
  let hiss = -1, slam = -1, high = Infinity, low = 0;
  run(sim, 4, (i) => {
    high = Math.min(high, reach());
    const foot = press.body.getPosition().y + 0.75;
    low = Math.max(low, foot);
    if (hiss < 0 && sim.events.some((e) => e.t === 'steam')) hiss = i;
    if (slam < 0 && foot > CEIL + 2.5) slam = i;
  });
  assert.ok(high > SLAB + 0.05, `it reaches ${high.toFixed(2)}, into the room over the slab (${SLAB})`);
  assert.ok(Math.abs(low - FLOOR) < 0.05, `it comes down to the floor (${low.toFixed(2)})`);
  assert.ok(hiss >= 0 && slam - hiss >= 0.4 * TICK_RATE, `it hisses at ${hiss}, slams at ${slam}`);
});
