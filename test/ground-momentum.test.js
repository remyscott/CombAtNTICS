// Ground momentum (shared/parts/bodies/momentum.js) on the walkers and Spider Legs: speed gathered is kept, a held
// run builds, a fling adds to what it has, the spider swings from a ceiling out of reach, a walker mantles a ledge,
// and a mech on the ground is planted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';
import { BUILD, BUILD_MOD, SPEED_CAP, ramK, PLANTED_RECOIL } from '../shared/parts/bodies/momentum.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-300, 20, 300, 24)], bounds: { x0: -300, y0: -80, x1: 300, y1: 24, killY: 40 } };
// A long hall with a roof 16 m over the floor: out of the legs' reach at the top of a jump, in reach of a swing.
const hall = { id: 'hall', solids: [R(-300, 20, 300, 24), R(-300, 0, 300, 4)], bounds: { x0: -300, y0: -80, x1: 300, y1: 24, killY: 40 } };
const shaft = { id: 'shaft', solids: [R(-20, 20, 20, 24), R(-6, -40, -1.5, 20), R(1.5, -40, 6, 20)], bounds: { x0: -20, y0: -60, x1: 20, y1: 24, killY: 40 } };
const ledge = { id: 'ledge', solids: [R(-40, 20, 40, 24), R(2, 18.8, 40, 20)], bounds: { x0: -40, y0: -40, x1: 40, y1: 24, killY: 40 } };

const build = (body, mods = [], extra = {}) => {
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons: ['none', 'none'], ...extra });
  if (mods.length) l.mods = { ...l.mods, body: [...mods] };
  return l;
};
function run(body, mods, buttons, ticks, { map = range, x = 0, y = 18.8, before = null, each = null } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, build(body, mods), x, y);
  for (let i = 0; i < 60; i++) sim.step();
  mech.regen = 100;
  if (before) before(sim, mech);
  const x0 = mech.x, y0 = mech.y;
  let vmax = 0, swings = 0;
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: buttons(i, mech), aimX: 1, aimY: 0 };
    sim.step();
    vmax = Math.max(vmax, Math.hypot(mech.core.body.getLinearVelocity().x, mech.core.body.getLinearVelocity().y));
    for (const e of sim.events) if (e.t === 'swing' && !e.off) swings++;
    each?.(sim, mech, i);
    sim.events.length = 0;
  }
  const v = mech.core.body.getLinearVelocity();
  return { sim, mech, vx: v.x, vy: v.y, vmax, swings, dx: mech.x - x0, dy: y0 - mech.y };
}
const shove = (vx, vy = 0) => (sim, mech) => { for (const e of mech.ents) e.body.setLinearVelocity({ x: vx, y: vy }); };

test('a walker keeps speed it was given while it runs that way, and brakes when it lets go', () => {
  const held = run('walker', [], () => BTN.RIGHT, 60, { before: shove(20) });
  const let_ = run('walker', [], () => 0, 60, { before: shove(20) });
  const kept = run('walker', ['momentum'], () => BTN.RIGHT, 60, { before: shove(20) });
  console.log(`walker shoved to 20 m/s, 1 s later: held ${held.vx.toFixed(1)}, Momentum ${kept.vx.toFixed(1)}, let go ${let_.vx.toFixed(1)}`);
  assert.ok(held.vx > 15, `held it keeps most: ${held.vx.toFixed(1)}`);
  assert.ok(kept.vx > held.vx + 1, 'more with Momentum');
  assert.ok(Math.abs(let_.vx) < 1, 'and stops when let go');
});

test('held at top speed a run builds to BUILD times its base, BUILD_MOD with Momentum, and the spider runs faster', () => {
  const top = (body, mods) => run(body, mods, () => BTN.RIGHT, 240).vx;
  const w = top('walker', []), wm = top('walker', ['momentum']), sp = top('spiderLegs', []);
  console.log(`after 4 s held: walker ${w.toFixed(1)}, with Momentum ${wm.toFixed(1)}, spider ${sp.toFixed(1)} m/s`);
  assert.ok(Math.abs(w - 9.5 * BUILD) < 0.4, `walker ${w.toFixed(2)}`);
  assert.ok(Math.abs(wm - 9.5 * BUILD_MOD) < 0.5, `with Momentum ${wm.toFixed(2)}`);
  assert.ok(sp > w * 1.2, `spider ${sp.toFixed(2)}`);
  // Turned round, the stride is gone.
  const back = run('walker', [], (i) => (i < 240 ? BTN.RIGHT : BTN.LEFT), 265);
  assert.ok(back.vx > -10, `turned: ${back.vx.toFixed(1)}`);
});

test('a walker pressing into a ledge a little over its head climbs onto it', () => {
  const r = run('walker', [], () => BTN.RIGHT, 120, { map: ledge, x: -3 });
  assert.ok(r.mech.x > 3 && r.mech.y < 18.5, `ended at ${r.mech.x.toFixed(1)}, ${r.mech.y.toFixed(1)}`);
});

test('spider monkey: a throw adds to the speed it has, and catch-fling chains up a shaft build speed', () => {
  // On the wall of a shaft, already sliding up it at 12 m/s: a fling up leaves faster than one from rest.
  const fl = (vy) => {
    let out = 0;
    run('spiderLegs', [], (i) => (i < 10 ? BTN.JUMP | BTN.RIGHT : i < 30 ? 0 : i === 30 ? BTN.JUMP : 0), 32, {
      map: shaft, each: (sim, m, i) => {
        if (i === 29 && vy) for (const e of m.ents) e.body.setLinearVelocity({ x: 0, y: vy });
        if (i === 31) out = -m.core.body.getLinearVelocity().y;
      },
    });
    return out;
  };
  const still = fl(0), moving = fl(-12);
  console.log(`fling into the open from rest: ${still.toFixed(1)} m/s up; already going up at 12: ${moving.toFixed(1)}`);
  assert.ok(moving > still + 2, `adds: ${moving.toFixed(1)} against ${still.toFixed(1)}`);
  assert.ok(moving <= SPEED_CAP + 0.01);
});

test('spider legs swing from a roof out of reach, pump it, and fly off with the speed', () => {
  // Run, jump, press jump again in the air and hold it: an arm goes up to the roof and it swings; D pumps; let go
  // near the top of the swing.
  let release = 0, letGo = 0, held = 0;
  const r = run('spiderLegs', [], (i, m) => {
    if (letGo) return 0;
    const v = m.core.body.getLinearVelocity(), hanging = m.body.v[19] > 0;
    if (hanging) held++;
    if (hanging && held > 30 && v.x > 0 && v.y < -1) { letGo = i; release = Math.hypot(v.x, v.y); return 0; }
    return BTN.RIGHT | (i >= 20 && i < 34 || i >= 38 ? BTN.JUMP : 0);
  }, 400, { map: hall });
  console.log(`swing: ${r.swings} holds, let go at tick ${letGo} at ${release.toFixed(1)} m/s, top ${r.vmax.toFixed(1)} m/s`);
  assert.equal(r.swings, 1, 'one leg up to the roof');
  assert.ok(letGo && release > 12, `pumped to ${release.toFixed(1)} m/s`);
  // Under a roof 12 m up it swings too; a jump merely held from the floor never does (it is a full jump).
  const room = { ...hall, solids: [R(-300, 20, 300, 24), R(-300, 4, 300, 8)] };
  assert.equal(run('spiderLegs', [], (i) => BTN.RIGHT | (i >= 20 && i < 24 || i >= 36 ? BTN.JUMP : 0), 120, { map: room }).swings, 1, 'swings in a 12 m room');
  assert.equal(run('spiderLegs', [], (i) => BTN.RIGHT | (i >= 20 ? BTN.JUMP : 0), 120, { map: room }).swings, 0, 'a held jump does not');
  // A walker under the same roof only hops.
  assert.equal(run('walker', [], (i) => BTN.RIGHT | (i >= 20 ? BTN.JUMP : 0), 200, { map: hall }).swings, 0);
});

test('planted: weapons kick half as hard on the ground, and fast hits land harder', () => {
  assert.equal(ramK(5), 1);
  assert.ok(ramK(20) > 1.5 && ramK(100) === 2.5);
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, build('walker'), 0, 18.8);
  for (let i = 0; i < 60; i++) sim.step();
  assert.equal(mech.planted, true, 'standing: planted');
  const gun = { slot: 'weapon', mech, core: mech.core.body };
  const kick = Object.getPrototypeOf(mech.body).kick;
  const v0 = mech.core.body.getLinearVelocity().x;
  kick.call(gun, 1, 0);
  const dv = mech.core.body.getLinearVelocity().x - v0;
  mech.planted = false;
  kick.call(gun, 1, 0);
  const dv2 = mech.core.body.getLinearVelocity().x - v0 - dv;
  assert.ok(Math.abs(dv / dv2 - PLANTED_RECOIL) < 1e-6, `planted kick ${dv.toFixed(3)} against ${dv2.toFixed(3)}`);
});

test('the browser\'s sim predicts a swing and a fling the same as the server', () => {
  const at = [true, false].map((authoritative) => {
    const sim = new Sim({ map: hall, authoritative });
    const mech = new Mech(sim, 1, build('spiderLegs'), 0, 18.8);
    for (let i = 0; i < 200; i++) { mech.input = { buttons: BTN.RIGHT | ((i > 80 && i < 85) || (i > 100 && i < 170) ? BTN.JUMP : 0), aimX: 1, aimY: 0 }; sim.step(); }
    return [mech.x, mech.y, ...mech.body.v];
  });
  assert.deepEqual(at[0], at[1]);
});
