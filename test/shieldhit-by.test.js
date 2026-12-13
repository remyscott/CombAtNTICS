// Whose blow a deflector field turned: every 'shieldHit' (and the 'shieldOff' of a field broken by a blow) carries
// `by`, the attacker's pid, so the browser can tell your hit on someone's field (the ping) from your own field being
// drained (the thrum) and from fights you are not in (shared/parts/modules/shieldgen.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (body, w0 = 'none', w1 = 'none', modules = []) => normalizeLoadout({ body, material: 'steel', modules, weapons: [w0, w1], mods: {}, config: {} });

function drive(sim, mech, buttons, ticks, aim = [1, 0]) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: aim[0], aimY: aim[1] };
    sim.step();
    events.push(...sim.events);
    sim.events.length = 0;
  }
  return events;
}

// A gunner (pid 1) at the origin and a shielded target (pid 2) 8 m to its right.
function range2(weapon = 'gun') {
  const sim = new Sim({ map: range });
  const gunner = new Mech(sim, 1, lo('hover', weapon), 0, 0);
  const target = new Mech(sim, 2, lo('hover', 'none', 'none', ['shield']), 8, 0);
  target.hp = 1e9; target.regen = 0;
  target.modules[0].hold = 0;
  return { sim, gunner, target, field: target.modules[0] };
}

test('a round turned by a field: the shieldHit names the shooter', () => {
  const { sim, gunner } = range2();
  const events = drive(sim, gunner, (i) => (i < 3 ? BTN.FIRE1 : 0), 50);
  const hits = events.filter((e) => e.t === 'shieldHit' && e.pid === 2);
  assert.ok(hits.length > 0, 'the field turned something');
  assert.ok(hits.every((e) => e.by === 1), `by: ${hits.map((e) => e.by).join(', ')}`);
});

test('a round that breaks through (an anti-materiel round): the shieldHit is marked through and names the shooter', () => {
  const { sim, gunner } = range2('amr');
  const events = drive(sim, gunner, (i) => (i < 1 ? BTN.FIRE1 : 0), 60);
  const through = events.find((e) => e.t === 'shieldHit' && e.pid === 2 && e.through);
  assert.ok(through, 'the round came through');
  assert.equal(through.by, 1);
});

test('damage the field soaks (Sim.damage -> absorb): the shieldHit names the attacker, or nobody', () => {
  const { sim, gunner, target } = range2();
  drive(sim, gunner, 0, 5);
  sim.damage(target.core, 10, 1, 'energy');
  sim.damage(target.core, 10, 0, 'energy');
  sim.damage(target.core, 10, 2, 'energy');   // its own (a blast of its own, say): nobody else's blow
  const hits = sim.events.filter((e) => e.t === 'shieldHit');
  assert.deepEqual(hits.map((e) => e.by), [1, undefined, undefined]);
});

test('a blow that breaks the field: the shieldOff (broke) names who broke it', () => {
  const { sim, gunner, target } = range2();
  drive(sim, gunner, 0, 5);
  target.energy = target.maxEnergy * 0.31;   // just up (it comes up from 30%), with far less than the blow needs
  const through = sim.damage(target.core, 400, 1, 'kinetic');
  assert.ok(through > 0, 'the rest came through');
  const off = sim.events.find((e) => e.t === 'shieldOff' && e.broke);
  assert.ok(off, 'the field collapsed');
  assert.equal(off.by, 1);
  assert.equal(off.pid, 2);
});

test('a field running dry on its own (no blow) breaks with no by', () => {
  const { sim, gunner, field } = range2();
  drive(sim, gunner, 0, 5);
  sim.events.length = 0;
  field.collapse();
  const off = sim.events.find((e) => e.t === 'shieldOff' && e.broke);
  assert.ok(off);
  assert.equal(off.by, undefined);
  assert.ok(!('by' in JSON.parse(JSON.stringify(off))), 'nothing extra on the wire');
});
