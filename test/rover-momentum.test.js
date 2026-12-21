// Rovers and ground momentum (shared/parts/bodies/momentum.js): speed gathered above top speed is carried, not
// braked off; holding top speed builds a stride; a fast rover rams harder; on its wheels it is planted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, normalizeLoadout } from '../shared/parts/index.js';
import { BTN, DT } from '../shared/constants.js';
import { BUILD, BUILD_MOD, CARRY_DECAY, CARRY_DECAY_MOD, PLANTED_TAKEN, SPEED_CAP, ramK } from '../shared/parts/bodies/momentum.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// A long flat floor at y = 20.
const flat = { id: 'flat', solids: [R(-80, 20, 2000, 24)], bounds: { x0: -80, y0: -80, x1: 2000, y1: 24, killY: 40 } };
const ROVERS = ['rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle'];

const lo = (body, mods = [], weapons = ['none', 'none']) => {
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons });
  if (mods.length) l.mods = { ...l.mods, body: [...mods] };
  return l;
};
const speed = (m) => m.core.body.getLinearVelocity().x;

// A rover on the flat floor, settled; `kick` m/s given to every piece (wheels spun to match) before the run.
function run(body, { mods = [], kick = 0, buttons = () => BTN.RIGHT, ticks = 60, sim = new Sim({ map: flat }), x = 0 } = {}) {
  const mech = new Mech(sim, 1, lo(body, mods), x, 18.8);
  for (let i = 0; i < 60; i++) sim.step();
  if (kick) {
    for (const e of mech.ents) {
      e.body.setLinearVelocity({ x: kick, y: e.body.getLinearVelocity().y });
      e.body.setAngularVelocity(e === mech.core ? 0 : kick / e.body.getFixtureList().getShape().getRadius());
    }
  }
  for (let i = 0; i < ticks; i++) {
    mech.energy = mech.maxEnergy;
    mech.input = { buttons: buttons(i), aimX: 1, aimY: 0 };
    sim.step();
    sim.events.length = 0;
  }
  return mech;
}

test('every rover takes the Momentum mod, and keeps a stride var in its vars', () => {
  for (const body of ROVERS) {
    assert.ok(PARTS[body].meta.mods.some((m) => m.id === 'momentum'), body);
    const mech = new Mech(new Sim({ map: flat }), 1, lo(body, ['momentum']), 0, 18.8);
    assert.ok(mech.body.has('momentum'), body);
    assert.equal(mech.body.v.length, 10, body);   // (after the stride, its grace on a wall it held: bodies/rover.js)
    assert.equal(mech.body.v[8], 0, body);
  }
});

test('carry: driven above top speed with the throttle held, a rover keeps the speed and loses only the carry rate', (t) => {
  const out = [];
  for (const body of ['rover', 'roverMonster', 'roverTreads', 'roverUnicycle']) {
    const s = PARTS[body].meta.spec.speed, v0 = 1.6 * s;
    const held = speed(run(body, { kick: v0 })), mod = speed(run(body, { kick: v0, mods: ['momentum'] }));
    const free = speed(run(body, { kick: v0, buttons: () => 0 }));
    out.push(`${body} ${v0.toFixed(1)} -> held ${held.toFixed(1)}, momentum ${mod.toFixed(1)}, no key ${free.toFixed(1)}`);
    // About CARRY_DECAY m/s lost in the second (the unicycle's gyro takes a little more as it catches the kick).
    assert.ok(held > v0 - CARRY_DECAY - 1.2 && held < v0 - CARRY_DECAY + 0.6, `${body} held ${held.toFixed(2)}`);
    assert.ok(mod > v0 - CARRY_DECAY_MOD - 1.2 && mod < v0 - CARRY_DECAY_MOD + 0.6, `${body} momentum ${mod.toFixed(2)}`);
    assert.ok(held > v0 * 0.78, `${body} kept most of it`);
    assert.ok(free < held, `${body}: no key brakes`);
  }
  // The Dragster too, though its little front wheel cannot spin past about 20.7 m/s (planck's turn-per-step limit)
  // and skids above that, so it loses more.
  const drag = speed(run('roverDragster', { kick: 1.6 * 21 }));
  out.push(`roverDragster 33.6 -> held ${drag.toFixed(1)}`);
  assert.ok(drag > 21 * 1.15, `dragster held ${drag.toFixed(2)}`);
  t.diagnostic(out.join('; '));
  // The plain rover's decay, measured tick by tick over the last half second: the carry rate.
  const mech = run('rover', { kick: 25, ticks: 30 }), a = speed(mech);
  for (let i = 0; i < 30; i++) { mech.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; mech.energy = mech.maxEnergy; mech.sim.step(); }
  const rate = (a - speed(mech)) / (30 * DT);
  t.diagnostic(`plain rover decay ${rate.toFixed(2)} m/s²`);
  assert.ok(Math.abs(rate - CARRY_DECAY) < 0.4, `decay ${rate.toFixed(2)}`);
  // Throttle the other way still brakes hard.
  const back = speed(run('rover', { kick: 25, buttons: () => BTN.LEFT, ticks: 30 }));
  assert.ok(back < 18, `reversing from 25: ${back.toFixed(2)}`);
});

test('stride: held flat out for a few seconds, every rover builds past its top speed, further with Momentum', (t) => {
  const out = [];
  for (const body of ROVERS) {
    const s = PARTS[body].meta.spec.speed;
    const plain = speed(run(body, { ticks: 240 })), mod = speed(run(body, { ticks: 240, mods: ['momentum'] }));
    out.push(`${body} ${s}: ${plain.toFixed(1)} (${(plain / s).toFixed(2)}x), momentum ${mod.toFixed(1)} (${(mod / s).toFixed(2)}x)`);
    assert.ok(plain > s * 1.05 && plain < s * (BUILD + 0.04), `${body} stride ${plain.toFixed(2)}`);
    assert.ok(mod > s * (BUILD_MOD - 0.06) && mod < s * (BUILD_MOD + 0.04), `${body} momentum stride ${mod.toFixed(2)}`);
  }
  t.diagnostic(out.join('; '));
  // Let go and it is lost; it never pushes itself past the cap.
  const m = run('rover', { ticks: 300, buttons: (i) => (i < 240 ? BTN.RIGHT : 0) });
  assert.equal(m.body.v[8], 0);
  const fastest = speed(run('roverDragster', { ticks: 300, mods: ['momentum', 'torque'] }));
  t.diagnostic(`dragster with torque motors and momentum: ${fastest.toFixed(1)} m/s`);
  assert.ok(fastest <= SPEED_CAP + 0.5, `${fastest.toFixed(2)}`);
});

test('steadying the guns brakes a rover, throttle held or not; beside a blade the key is only the blade\'s', () => {
  const at = (body, key, weapons) => {
    const sim = new Sim({ map: flat }), mech = new Mech(sim, 1, lo(body, [], weapons), 0, 18.8);
    const go = (buttons, n) => { for (let i = 0; i < n; i++) { mech.energy = mech.maxEnergy; mech.input = { buttons, aimX: 1, aimY: 0 }; sim.step(); sim.events.length = 0; } };
    go(0, 60); go(BTN.RIGHT, 180);
    const v0 = speed(mech);
    go(key, 120);
    return [v0, speed(mech), Math.cos(mech.core.body.getAngle())];
  };
  for (const body of ROVERS) {
    for (const throttle of [0, BTN.RIGHT]) {
      const [v0, v, up] = at(body, BTN.BRAKE | throttle, ['gun', 'none']);
      assert.ok(v0 > 8 && Math.abs(v) < 0.5 && up > 0.9, `${body}: ${v0.toFixed(1)} to ${v.toFixed(1)} m/s in 2 s, upright ${up.toFixed(2)}`);
    }
  }
  const [v0, v] = at('rover', BTN.BRAKE | BTN.RIGHT, ['sword', 'none']);
  assert.ok(v > v0 * 0.9, `with a sword: ${v0.toFixed(1)} to ${v.toFixed(1)}`);
});

test('ram: a rover\'s chassis and wheels deal more the faster it was going, and Heavy Landing still stacks', (t) => {
  const sim = new Sim({ map: flat });
  const mech = new Mech(sim, 1, lo('roverMonster', ['heavyLanding']), 0, 18.8);
  const still = { body: { getLinearVelocity: () => ({ x: 0, y: 0 }), getWorldCenter: () => ({ x: 0, y: 0 }) } };
  const b = mech.body;
  b._ramV = { x: 5, y: 0 };
  assert.equal(b.contactDealt(10, mech.core, still), 10);
  b._ramV = { x: 25, y: 0 };
  assert.ok(Math.abs(b.contactDealt(10, mech.core, still) - 10 * ramK(25)) < 1e-9);
  assert.ok(ramK(25) > 2);
  // A wheel landing on something under it: both.
  const wheel = b.wheels[0], under = { body: { getLinearVelocity: () => ({ x: 0, y: 0 }), getWorldCenter: () => ({ x: 0, y: wheel.body.getWorldCenter().y + 1 }) } };
  assert.ok(Math.abs(b.contactDealt(10, wheel, under) - 10 * ramK(25) * 1.4) < 1e-9);
  // Something coming the same way as fast is no ram.
  const pacing = { body: { getLinearVelocity: () => ({ x: 24, y: 0 }), getWorldCenter: () => ({ x: 0, y: 0 }) } };
  assert.equal(b.contactDealt(10, mech.core, pacing), 10);

  // In the sim: driven into a parked walker at top speed, and carried in at twice that.
  const hit = (kick, body) => {
    const s = new Sim({ map: flat });
    new Mech(s, 2, normalizeLoadout({ body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] }), 14, 18.8);
    let dealt = 0;
    const m = new Mech(s, 1, lo(body), 0, 18.8);
    for (let i = 0; i < 40; i++) s.step();
    for (const e of m.ents) e.body.setLinearVelocity({ x: kick, y: 0 });
    for (let i = 0; i < 90; i++) {
      m.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 };
      s.step();
      for (const e of s.events) if (e.t === 'hit' && e.pid === 2 && e.by === 1) dealt += e.d;
      s.events.length = 0;
    }
    return dealt;
  };
  for (const body of ['rover', 'roverCrusher', 'roverTreads']) {
    const slow = hit(10, body), fast = hit(30, body);
    t.diagnostic(`${body} into a walker: at 10 m/s ${slow.toFixed(1)}, at 30 m/s ${fast.toFixed(1)}`);
    if (body === 'roverCrusher') assert.ok(fast > slow * 1.25, `crusher ram ${slow.toFixed(1)} -> ${fast.toFixed(1)}`);
  }
});

test('planted: on its wheels a rover is planted and takes less; in the air it is not', () => {
  const m = run('rover', { mods: ['rollCage'], ticks: 10, buttons: () => 0 });
  assert.equal(m.planted, true);
  assert.ok(Math.abs(m.body.damageScale('kinetic') - PLANTED_TAKEN) < 1e-9);
  for (const e of m.ents) e.body.setTransform({ x: e.body.getPosition().x, y: e.body.getPosition().y - 8 }, e.body.getAngle());
  m.input = { buttons: 0, aimX: 1, aimY: 0 };
  m.sim.step(); m.sim.step();   // (the floor's contacts last until the world steps once)
  assert.equal(m.planted, false);
  assert.equal(m.body.damageScale('kinetic'), 1);
});

test('prediction: carried speed, stride and Momentum are followed exactly by the browser', () => {
  for (const body of ['rover', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    const server = new Sim({ map: flat }), client = new Sim({ map: flat, authoritative: false });
    const sm = new Mech(server, 1, lo(body, ['momentum', 'torque'], ['gun', 'none']), 0, 18.8);
    const cm = new Mech(client, 1, lo(body, ['momentum', 'torque'], ['gun', 'none']), 0, 18.8, sm.ids);
    for (let i = 0; i < 360; i++) {
      // Flat out, then nitro, then a hop and coasting on.
      const b = i < 200 ? BTN.RIGHT : i < 260 ? BTN.RIGHT | BTN.OVERCLOCK : i === 270 ? BTN.RIGHT | BTN.JUMP : BTN.RIGHT;
      sm.input = cm.input = { buttons: b, aimX: 1, aimY: 0 };
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      for (let j = 0; j < sm.ents.length; j++) {
        const p = sm.ents[j].body.getPosition(), q = cm.ents[j].body.getPosition();
        assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 0.02, `${body}: off at tick ${i}`);
      }
    }
    assert.deepEqual(cm.getVars(), sm.getVars(), body);
    assert.ok(sm.body.v[8] > 0, `${body} built a stride`);
  }
});
