// Every registered part (the five bodies, the dash module and the sword): built on the real map and driven hard,
// checked for sanity, determinism and prediction consistency, then the sword's and the dash's own behaviour.
// Parked parts (not in the registry) are not tested here; their files are kept but nothing imports them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2, Distance, DistanceInput, DistanceOutput, SimplexCache } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { foundry } from '../shared/maps.js';
import { CATALOG, PARTS, DEFAULT_LOADOUT } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';

const BODIES = CATALOG.bodies.map((p) => p.id);
const MATS = ['steel', 'tungsten', 'aluminium', 'silicone', 'titanium'];
const ALL_BUTTONS = Object.values(BTN).reduce((a, b) => a | b, 0);
const SPEED_CAP = 80;     // m/s: anything a mech piece does faster than this is a physics blow-up
const SPIN_CAP = 250;     // rad/s

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (body, w0 = 'none', w1 = 'none', module = 'none', material = 'steel') => ({ body, material, module, weapons: [w0, w1] });
const DUMMY = lo('hover');
const GROUND_Y = { hover: 0, walker: 18.8, ball: 18.8, thruster: 18.8, rover: 18.8 };

// Every body with each sword/dash combination, materials rotating.
const COMBOS = [['sword', 'none', 'dash'], ['sword', 'sword', 'none'], ['none', 'none', 'dash'], ['sword', 'none', 'none'], ['none', 'sword', 'dash']];
function soakLoadouts() {
  const out = [];
  let k = 0;
  for (const body of BODIES) for (const [w0, w1, m] of COMBOS) out.push(lo(body, w0, w1, m, MATS[k++ % MATS.length]));
  return out;
}

// Scripted "player": a seeded random walk over every button (movement, jump, the three sword keys, both mouse
// buttons, ability), with the aim sweeping round. The same seed always gives the same inputs.
function inputScript(seed) {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const bits = Object.values(BTN);
  let buttons = 0;
  return (i) => {
    if (i % 13 === 0) {
      buttons = 0;
      for (const b of bits) if (rnd() < (b === BTN.BRAKE ? 0.15 : 0.35)) buttons |= b;
    } else if (rnd() < 0.1) buttons ^= bits[Math.floor(rnd() * bits.length)];   // single presses and releases
    const a = i * 0.045 + Math.sin(i * 0.013) * 2, r = 1 + 6 * (0.5 + 0.5 * Math.sin(i * 0.021));
    return { buttons, aimX: Math.cos(a) * r, aimY: Math.sin(a) * r };
  };
}

function bodyState(ent) {
  const b = ent.body, p = b.getPosition(), v = b.getLinearVelocity();
  return [p.x, p.y, b.getAngle(), v.x, v.y, b.getAngularVelocity()];
}

function checkMech(mech, label, bounds = foundry.bounds) {
  for (const ent of mech.ents) {
    const [x, y, a, vx, vy, w] = bodyState(ent);
    for (const n of [x, y, a, vx, vy, w]) assert.ok(Number.isFinite(n), `${label}: ${ent.kind.name} has a non-finite state`);
    // Pointers that collide with nothing (the dash fin) cannot hurt anyone however they spin; see the fin test.
    if (ent.kind.mask === 0) continue;
    assert.ok(Math.hypot(vx, vy) < SPEED_CAP, `${label}: ${ent.kind.name} moving at ${Math.hypot(vx, vy).toFixed(1)} m/s`);
    assert.ok(Math.abs(w) < SPIN_CAP, `${label}: ${ent.kind.name} spinning at ${w.toFixed(0)} rad/s`);
    assert.ok(x > bounds.x0 - 1 && x < bounds.x1 + 1 && y > bounds.y0 - 1 && y < bounds.killY + 1, `${label}: ${ent.kind.name} left the arena at ${x.toFixed(1)}, ${y.toFixed(1)}`);
  }
}

// The way the browser applies a snapshot of its own mech.
function copyMech(from, to) {
  for (let i = 0; i < from.ents.length; i++) {
    const s = from.ents[i].body, d = to.ents[i].body;
    d.setTransform(s.getPosition(), s.getAngle());
    d.setLinearVelocity(s.getLinearVelocity());
    d.setAngularVelocity(s.getAngularVelocity());
    d.setAwake(true);
  }
  to.setVars(from.getVars());
}

const maxErr = (a, b) => {
  let e = 0;
  for (let i = 0; i < a.ents.length; i++) {
    const p = a.ents[i].body.getPosition(), q = b.ents[i].body.getPosition();
    e = Math.max(e, Math.hypot(p.x - q.x, p.y - q.y));
  }
  return e;
};

const swordOf = (mech, i = 0) => mech.parts.filter((p) => p.meta.id === 'sword')[i].ent.body;
const relSpin = (mech, body) => body.getAngularVelocity() - mech.core.body.getAngularVelocity();
function centreOfMass(mech) {
  let x = 0, y = 0, vx = 0, vy = 0, m = 0;
  for (const e of mech.ents) {
    const c = e.body.getWorldCenter(), v = e.body.getLinearVelocity(), em = e.body.getMass();
    x += c.x * em; y += c.y * em; vx += v.x * em; vy += v.y * em; m += em;
  }
  return { x: x / m, y: y / m, vx: vx / m, vy: vy / m };
}

// ---- registry and generic soak -----------------------------------------------------------------------------------

test('the registry holds the five bodies, dash and sword', () => {
  assert.deepEqual(BODIES.sort(), ['ball', 'hover', 'rover', 'thruster', 'walker']);
  assert.deepEqual(CATALOG.modules.map((p) => p.id), ['dash']);
  assert.deepEqual(CATALOG.weapons.map((p) => p.id), ['sword']);
  assert.deepEqual(DEFAULT_LOADOUT, { body: 'hover', material: 'steel', module: 'dash', weapons: ['sword', 'none'] });
  for (const id of Object.keys(PARTS)) {
    const m = PARTS[id].meta;
    assert.ok(m.name && m.desc && m.slot, id);
    if (m.slot === 'body') assert.ok(m.hp > 0, id);
  }
});

test('every loadout survives 600 ticks of button mashing on the real map', () => {
  soakLoadouts().forEach((loadout, k) => {
    const label = `${loadout.body}/${loadout.material}/${loadout.module}/${loadout.weapons.join('+')}`;
    const sim = new Sim({ map: foundry });
    foundry.populate(sim);
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const mech = new Mech(sim, 1, loadout, x, y);
    const varCount = mech.getVars().length;
    const input = inputScript(k + 1);
    for (let i = 0; i < 600 && mech.alive; i++) {
      mech.input = input(i);
      sim.step();
      sim.events.length = 0;
      if (!mech.alive) break;
      checkMech(mech, `${label} tick ${i}`);
      const vars = mech.getVars();
      assert.equal(vars.length, varCount, `${label}: vars changed length`);
      for (const v of vars) assert.ok(Number.isFinite(v), `${label}: non-finite var`);
      if (i % 50 === 0) {
        mech.setVars(vars);
        assert.deepEqual(mech.getVars(), vars, `${label}: vars round-trip`);
      }
      assert.ok(mech.energy >= 0 && mech.energy <= mech.maxEnergy + 1e-9, `${label}: energy ${mech.energy}`);
    }
    for (const ent of sim.ents.values()) {
      const [px, py] = bodyState(ent);
      assert.ok(Number.isFinite(px) && Number.isFinite(py), `${label}: ${ent.kind.name} position`);
    }
    if (mech.alive) {
      mech.destroy();
      sim.step();
      for (const ent of sim.ents.values()) assert.ok(!ent.mech, `${label}: ${ent.kind.name} outlived its mech`);
    }
  });
});

test('the simulation is deterministic: same loadout and inputs, same result', () => {
  for (const [k, loadout] of soakLoadouts().entries()) {
    if (k % 2) continue;
    const run = () => {
      const sim = new Sim({ map: foundry });
      foundry.populate(sim);
      const [x, y] = foundry.spawns[k % foundry.spawns.length];
      const mech = new Mech(sim, 1, loadout, x, y);
      const input = inputScript(100 + k);
      for (let i = 0; i < 300; i++) { mech.input = input(i); sim.step(); sim.events.length = 0; }
      return { ents: [...sim.ents.values()].map((e) => [e.id, e.kind.name, ...bodyState(e)]), vars: mech.alive ? mech.getVars() : null, hp: mech.hp };
    };
    assert.deepEqual(run(), run(), `${loadout.body}/${loadout.module}/${loadout.weapons.join('+')}`);
  }
});

// The browser's prediction Sim: the same mech, built from the server's ids, fed the same inputs.
function predictionPair(loadout, x, y, map = foundry) {
  const server = new Sim({ map });
  const client = new Sim({ map, authoritative: false });
  const sm = new Mech(server, 1, loadout, x, y);
  const cm = new Mech(client, 1, loadout, x, y, sm.ids);
  assert.deepEqual(cm.ids, sm.ids);
  assert.equal(cm.getVars().length, sm.getVars().length);
  return { server, client, sm, cm };
}

test('prediction: the browser follows the server exactly for 120 ticks', () => {
  for (const [k, loadout] of soakLoadouts().entries()) {
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const { server, client, sm, cm } = predictionPair(loadout, x, y);
    const input = inputScript(7 * k + 3);
    for (let i = 0; i < 120; i++) {
      sm.input = cm.input = input(i);
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      const err = maxErr(sm, cm);
      assert.ok(err < 0.02, `${loadout.body}/${loadout.module}/${loadout.weapons.join('+')}: prediction off by ${err.toFixed(3)} m at tick ${i}`);
    }
    assert.deepEqual(cm.getVars(), sm.getVars());
  }
});

test('prediction: replaying from snapshots every 6 ticks stays on the server', (t) => {
  // Replaying from a copied state is not bit-exact (contact and joint warm-starting are not part of a snapshot),
  // so a violent moment right after a snapshot can open a short-lived gap; nearly every tick must be spot on.
  const errs = [];
  for (const [k, loadout] of soakLoadouts().entries()) {
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const { server, client, sm, cm } = predictionPair(loadout, x, y);
    const input = inputScript(300 + k);
    for (let i = 0; i < 240; i++) {
      if (i % 6 === 0) copyMech(sm, cm);
      sm.input = cm.input = input(i);
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      errs.push(maxErr(sm, cm));
      assert.ok(errs.at(-1) < 1.5, `${loadout.body}/${loadout.module}/${loadout.weapons.join('+')}: ${errs.at(-1).toFixed(2)} m off at tick ${i}`);
    }
  }
  errs.sort((a, b) => a - b);
  const p98 = errs[Math.floor(errs.length * 0.98)];
  assert.ok(p98 < 0.05, `98th percentile error ${p98.toFixed(3)} m`);
  t.diagnostic(`prediction error over ${errs.length} ticks: 98% < ${p98.toFixed(4)} m, worst ${errs.at(-1).toFixed(3)} m`);
});

test('a mech spawned in a tight spot does not fling itself about', () => {
  for (const body of BODIES) {
    for (const [w0, w1, module] of [['sword', 'sword', 'dash'], ['sword', 'none', 'none']]) {
      for (const [x, y] of foundry.spawns) {
        const sim = new Sim({ map: foundry });
        const mech = new Mech(sim, 1, lo(body, w0, w1, module), x, y);
        const label = `${body} with ${w0}+${w1}/${module} at ${x},${y}`;
        let fastest = 0;
        for (let i = 0; i < 90; i++) {
          sim.step();
          const v = mech.core.body.getLinearVelocity();
          fastest = Math.max(fastest, Math.hypot(v.x, v.y));
          checkMech(mech, label);
        }
        assert.ok(fastest < 12, `${label}: core reached ${fastest.toFixed(1)} m/s`);
        assert.ok(Math.hypot(mech.x - x, mech.y - y) < 4, `${label}: drifted to ${mech.x.toFixed(1)},${mech.y.toFixed(1)}`);
      }
    }
  }
});

test('the sword cannot be used to row along the floor or pole-vault', () => {
  // No movement keys: only the sword keys, flailed in every way. Shoving along at a crawl is tolerable;
  // climbing or flying is not.
  const scripts = [
    () => BTN.SPIN_CW,
    () => BTN.SPIN_CCW,
    (i) => (Math.floor(i / 20) % 2 ? BTN.SPIN_CW : BTN.SPIN_CCW),
    (i) => (Math.floor(i / 10) % 3 === 0 ? BTN.BRAKE : Math.floor(i / 30) % 2 ? BTN.FIRE1 : BTN.FIRE2),
    (i) => (i % 40 < 25 ? BTN.SPIN_CCW : BTN.BRAKE),
  ];
  for (const body of ['walker', 'ball', 'rover', 'thruster']) {
    for (const weapons of [['sword', 'none'], ['sword', 'sword']]) {
      scripts.forEach((script, n) => {
        const sim = new Sim({ map: range });
        const mech = new Mech(sim, 1, lo(body, ...weapons), 0, GROUND_Y[body]);
        for (let i = 0; i < 30; i++) sim.step();
        const x0 = mech.x, y0 = mech.y;
        let top = y0;
        for (let i = 0; i < 600; i++) {
          mech.input = { buttons: script(i), aimX: 1, aimY: 0 };
          sim.step();
          sim.events.length = 0;
          top = Math.min(top, mech.y);
          checkMech(mech, `${body} row ${n}`, range.bounds);
        }
        const label = `${body} with ${weapons.join('+')}, script ${n}`;
        assert.ok(Math.abs(mech.x - x0) < 40, `${label}: travelled ${(mech.x - x0).toFixed(1)} m`);
        assert.ok(y0 - top < 2.5, `${label}: rose ${(y0 - top).toFixed(1)} m`);
      });
    }
  }
});

// ---- sword --------------------------------------------------------------------------------------------------------

test('sword: spins up on every body, faster in the air than over the top from the floor', () => {
  for (const body of BODIES) {
    for (const air of [true, false]) {
      if (air && body === 'hover') continue;
      const sim = new Sim({ map: range });
      const mech = new Mech(sim, 1, lo(body, 'sword'), 0, air ? -30 : GROUND_Y[body]);
      if (air) for (const e of mech.ents) e.body.setGravityScale(0);   // spin it clear of the floor
      for (let i = 0; i < 30; i++) sim.step();
      const sw = swordOf(mech);
      const curve = [];
      let peak = 0;
      for (let i = 0; i < 90; i++) {
        mech.input = { buttons: BTN.SPIN_CCW, aimX: 1, aimY: 0 };
        sim.step();
        const w = -relSpin(mech, sw);
        peak = Math.max(peak, w);
        curve.push(w);
        checkMech(mech, `${body} spin`, range.bounds);
      }
      const label = `${body}${air ? ' (air)' : ''}: ${curve.filter((_, i) => i % 10 === 9).map((w) => w.toFixed(1)).join(' ')}`;
      if (air || body === 'hover') {
        // Picks up speed steadily: a third of the way there in 10 ticks, near its top speed by 60.
        assert.ok(curve[9] > 2.5 && curve[9] < 6, label);
        assert.ok(curve[59] > 11, label);
        assert.ok(peak > 12 && peak <= 26.01, label);
        for (let i = 1; i < 40; i++) assert.ok(curve[i] >= curve[i - 1] - 0.05, `${label}: lost speed at tick ${i}`);
      } else {
        // On the ground the blade starts on the floor and sweeps up and over the top.
        assert.ok(peak > 6 && peak <= 26.01, label);
      }
    }
  }
});

test('sword: the brake kills the spin', () => {
  for (const body of BODIES) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo(body, 'sword'), 0, -30);
    for (const e of mech.ents) e.body.setGravityScale(0);
    const sw = swordOf(mech);
    for (let i = 0; i < 90; i++) { mech.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
    const w0 = relSpin(mech, sw);
    assert.ok(w0 > 11, `${body} spun up to ${w0.toFixed(1)}`);
    let ticks = 0;
    while (Math.abs(relSpin(mech, sw)) > w0 * 0.1 && ticks < 60) { mech.input = { buttons: BTN.BRAKE, aimX: 1, aimY: 0 }; sim.step(); ticks++; }
    assert.ok(ticks <= 30, `${body}: brake took ${ticks} ticks to shed 90% of the spin`);
    // Both spin keys at once also brake; floating bodies brake on Space.
    assert.equal(sw.getAngularDamping() > 0, true);
  }
});

test('sword: the brake stops a full-speed spin within a few ticks', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword'), 0, 0);
  const sw = swordOf(mech);
  for (let i = 0; i < 90; i++) { mech.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
  for (let i = 0; i < 6; i++) { mech.input = { buttons: BTN.BRAKE, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(Math.abs(relSpin(mech, sw)) < 1, `still ${relSpin(mech, sw).toFixed(1)} rad/s after 6 ticks`);
});

// Spin a hover's blade for `spinTicks`, then float a dummy `dist` from the core, `ahead` radians in front of the
// blade, and keep spinning through it. Returns the hits the dummy took.
function spinInto(dist, { spinTicks = 90, ahead = 1, target = DUMMY } = {}) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', 'sword'), 0, 0);
  const sw = swordOf(a);
  for (let i = 0; i < spinTicks; i++) { a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
  const ang = sw.getAngle() + ahead;
  const d = new Mech(sim, 2, target, a.x + Math.cos(ang) * dist, a.y + Math.sin(ang) * dist);
  d.hp = 1e9;
  for (const e of d.ents) e.body.setGravityScale(0);
  sim.events.length = 0;
  const hits = [];
  for (let i = 0; i < 40; i++) {
    a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 };
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) hits.push(e.d);
    sim.events.length = 0;
  }
  return hits;
}

test('sword: a clean full-speed hit does about 15-25, slower hits less', () => {
  const full = [1.8, 2.4, 2.9].map((d) => spinInto(d));
  for (const hits of full) assert.equal(hits.length, 1, `one hit per pass: ${hits}`);
  const firsts = full.map((h) => h[0]);
  const avg = firsts.reduce((s, x) => s + x, 0) / firsts.length;
  assert.ok(avg >= 15 && avg <= 30, `full-speed hits ${firsts.map((x) => x.toFixed(1))}`);
  for (const h of firsts) assert.ok(h >= 12 && h <= 36, `full-speed hit ${h.toFixed(1)}`);
  // Half a spin-up hurts noticeably less.
  const slower = spinInto(2.4, { spinTicks: 10 })[0];
  assert.ok(slower < full[1][0] * 0.75, `slower hit ${slower.toFixed(1)}`);
  // A heavier target takes less (tungsten armour).
  assert.ok(spinInto(2.4, { target: { ...DUMMY, material: 'tungsten' } })[0] < full[1][0]);
});

test('sword: a blade pushed slowly against someone does nothing', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', 'sword'), 0, 0);
  const d = new Mech(sim, 2, DUMMY, 0, -2.4);
  const sw = swordOf(a);
  let total = 0, biggest = 0;
  for (let i = 0; i < 300; i++) {
    // Nudge the blade round, never letting it pass 1.5 rad/s.
    a.input = { buttons: Math.abs(sw.getAngularVelocity()) < 1.5 && i % 4 === 0 ? BTN.SPIN_CCW : 0, aimX: 1, aimY: 0 };
    d.core.body.setLinearVelocity(Vec2(0, 0));
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) { total += e.d; biggest = Math.max(biggest, e.d); }
    sim.events.length = 0;
  }
  assert.ok(Math.abs(sw.getAngle()) > Math.PI, 'the blade went round past the dummy');
  assert.ok(biggest < 2 && total < 4, `slow contact did ${total.toFixed(1)} (biggest ${biggest.toFixed(1)})`);
});

// Distance between two fixtures' polygons without their skin radius; 0 means the solid parts intersect.
// (planck's testOverlap includes the skin, so it reports every resting contact as an overlap.)
function coreGap(fa, fb) {
  const input = new DistanceInput(), out = new DistanceOutput(), cache = new SimplexCache();
  input.proxyA.set(fa.getShape(), 0);
  input.proxyB.set(fb.getShape(), 0);
  input.transformA = fa.getBody().getTransform();
  input.transformB = fb.getBody().getTransform();
  input.useRadii = false;
  Distance(out, cache, input);
  return out.distance;
}

test('sword: blades spinning into each other never end a step overlapping', () => {
  // [body, distance apart, spin of A, spin of B, closing speed each (m/s, re-applied every 2 s)]
  const cases = [
    ['hover', 4, BTN.SPIN_CW, BTN.SPIN_CCW, 0], ['hover', 4, BTN.SPIN_CW, BTN.SPIN_CW, 0],
    ['hover', 7, BTN.SPIN_CW, BTN.SPIN_CCW, 20], ['hover', 7, BTN.SPIN_CCW, BTN.SPIN_CCW, 25],
    ['walker', 4, BTN.SPIN_CCW, BTN.SPIN_CW, 0], ['ball', 8, BTN.SPIN_CCW, BTN.SPIN_CW, 25],
    ['thruster', 7, BTN.SPIN_CW, BTN.SPIN_CCW, 30], ['rover', 6, BTN.SPIN_CCW, BTN.SPIN_CW, 20],
  ];
  let meetings = 0;
  for (const [body, dist, spinA, spinB, closing] of cases) {
    const sim = new Sim({ map: range });
    const y = GROUND_Y[body] - (body === 'hover' ? 0 : 0.1);
    const a = new Mech(sim, 1, lo(body, 'sword', 'none', 'dash'), 0, y);
    const b = new Mech(sim, 2, lo(body, 'sword', 'none', 'dash'), dist, y);
    a.hp = b.hp = 1e9;
    const pairs = [];
    for (const [m, other] of [[a, b], [b, a]]) {
      const blade = swordOf(m).getFixtureList();
      for (const e of other.ents) for (let f = e.body.getFixtureList(); f; f = f.getNext()) if (!f.isSensor() && e.kind.mask !== 0) pairs.push([blade, f]);
    }
    for (let i = 0; i < 480; i++) {
      if (closing && i % 120 === 0) {
        for (const [m, x] of [[a, 0], [b, dist]]) {
          const dx = x - m.x;
          for (const e of m.ents) { const p = e.body.getPosition(); e.body.setTransform(Vec2(p.x + dx, p.y), e.body.getAngle()); }
        }
      }
      if (closing && i % 120 === 60) {
        for (const e of a.ents) e.body.setLinearVelocity(Vec2(closing, 0));
        for (const e of b.ents) e.body.setLinearVelocity(Vec2(-closing, 0));
      }
      // A dash at each other now and then; the closing cases are put back in place every two seconds.
      const go = i % 120 === 30 && closing ? BTN.ABILITY : 0;
      a.input = { buttons: spinA | BTN.RIGHT * (i % 120 === 29 ? 1 : 0) | go, aimX: 1, aimY: 0 };
      b.input = { buttons: spinB | BTN.LEFT * (i % 120 === 29 ? 1 : 0) | go, aimX: -1, aimY: 0 };
      sim.step();
      sim.events.length = 0;
      for (const [fa, fb] of pairs) {
        const g = coreGap(fa, fb);
        if (g < 0.02) meetings++;
        assert.ok(g > 0, `${body} closing at ${closing}: ${fa.getBody().getUserData().kind.name} inside ${fb.getBody().getUserData().kind.name} after tick ${i}`);
      }
    }
  }
  assert.ok(meetings > 20, `the blades actually met (${meetings} close calls)`);
});

// ---- dash ---------------------------------------------------------------------------------------------------------

function floatingMech(body = 'hover', weapons = ['sword', 'none']) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo(body, weapons[0], weapons[1], 'dash'), 0, -30);
  for (const e of mech.ents) e.body.setGravityScale(0);
  return { sim, mech, dash: mech.module };
}

function press(sim, mech, buttons, ticks = 1) {
  for (let i = 0; i < ticks; i++) { mech.input = { buttons, aimX: 1, aimY: 0 }; sim.step(); }
}

test('dash: a 20 m/s burst the way you last steered', () => {
  for (const body of BODIES) {
    for (const [keys, dx, dy] of [[BTN.RIGHT, 1, 0], [BTN.UP | BTN.LEFT, -Math.SQRT1_2, -Math.SQRT1_2], [BTN.DOWN, 0, 1]]) {
      const { sim, mech } = floatingMech(body);
      press(sim, mech, keys, 2);
      press(sim, mech, 0, 30);              // let go of the keys: the facing is remembered
      for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 0));
      const before = centreOfMass(mech);
      press(sim, mech, BTN.ABILITY);
      const after = centreOfMass(mech);
      const dvx = after.vx - before.vx, dvy = after.vy - before.vy;
      const label = `${body} dash after ${keys}: dv ${dvx.toFixed(1)},${dvy.toFixed(1)}`;
      assert.ok(Math.abs(Math.hypot(dvx, dvy) - 20) < 2.5, label);
      assert.ok((dvx * dx + dvy * dy) / Math.hypot(dvx, dvy) > 0.97, label);
      assert.ok(sim.events.some((e) => e.t === 'dash' && Math.abs(e.dx - dx) < 1e-9 && Math.abs(e.dy - dy) < 1e-9));
    }
  }
});

test('dash: one-second cooldown, no energy needed', () => {
  const { sim, mech, dash } = floatingMech();
  mech.energy = 0;
  mech.regen = 0;
  let dashes = 0;
  const count = () => { dashes += sim.events.filter((e) => e.t === 'dash').length; sim.events.length = 0; };
  press(sim, mech, BTN.ABILITY); count();
  assert.equal(dashes, 1, 'dashed with an empty tank');
  assert.equal(mech.energy, 0);
  assert.ok(dash.cooldown() > 0.95 && dash.cooldown() <= 1);
  for (let i = 1; i < 60; i++) {
    press(sim, mech, i % 2 ? 0 : BTN.ABILITY); count();   // mashing during the cooldown does nothing
  }
  assert.equal(dashes, 1);
  assert.ok(dash.cooldown() > 0 && dash.cooldown() < 0.05);
  press(sim, mech, 0); press(sim, mech, BTN.ABILITY); count();
  assert.equal(dashes, 2, 'ready again after a second');
  // Holding the key does not repeat.
  for (let i = 0; i < 130; i++) { press(sim, mech, BTN.ABILITY); count(); }
  assert.equal(dashes, 2);
});

test('dash: the fin points the way the next dash will go and touches nothing', () => {
  for (const body of BODIES) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo(body, 'sword', 'none', 'dash'), 0, GROUND_Y[body]);
    const fin = mech.module.fin.body;
    for (const [keys, a] of [[BTN.LEFT, Math.PI], [BTN.UP, -Math.PI / 2], [BTN.RIGHT | BTN.DOWN, Math.PI / 4], [BTN.RIGHT, 0]]) {
      press(sim, mech, keys, 1);
      press(sim, mech, 0, 45);
      const err = Math.atan2(Math.sin(fin.getAngle() - a), Math.cos(fin.getAngle() - a));
      assert.ok(Math.abs(err) < 0.15, `${body}: fin at ${fin.getAngle().toFixed(2)}, facing ${a.toFixed(2)}`);
    }
    for (let ce = fin.getContactList(); ce; ce = ce.next) assert.ok(!ce.contact.isTouching(), 'the fin collides with nothing');
  }
});

// ---- the bodies carrying the free-spinning sword --------------------------------------------------------------------

test('bodies stay controllable while the sword spins', () => {
  for (const body of BODIES) {
    for (const spin of [0, BTN.SPIN_CW, BTN.SPIN_CCW]) {
      const sim = new Sim({ map: range });
      const mech = new Mech(sim, 1, lo(body, 'sword', 'none', 'dash'), 0, GROUND_Y[body]);
      for (let i = 0; i < 30; i++) sim.step();
      const x0 = mech.x, y0 = mech.y;
      let maxDev = 0;
      for (let i = 0; i < 180; i++) {
        mech.input = { buttons: BTN.LEFT | spin, aimX: 1, aimY: 0 };
        sim.step();
        sim.events.length = 0;
        maxDev = Math.max(maxDev, Math.abs(mech.y - y0));
        checkMech(mech, `${body} run`, range.bounds);
      }
      const label = `${body} spin ${spin}: ${(x0 - mech.x).toFixed(1)} m in 3 s, height wobble ${maxDev.toFixed(2)}`;
      // Spinning the blade into the floor costs ground bodies speed (the blade drags), but never stalls the
      // ones that steer with their own legs or thrust, and nothing gets thrown about.
      if (body === 'walker' || body === 'hover' || body === 'thruster') assert.ok(x0 - mech.x > 20, label);
      else assert.ok(x0 - mech.x > (spin ? 0 : 20), label);
      assert.ok(maxDev < (body === 'ball' ? 3.5 : 1.5), label);
      if (body === 'walker') assert.equal(mech.core.body.getAngle(), 0);
    }
  }
  // The hover still flies to a point and parks there with the blade going full tilt.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword', 'none', 'dash'), 0, 0);
  // The core orbits the mech's centre of mass as the blade whirls, so steer and judge by the centre of mass.
  for (let i = 0; i < 360; i++) {
    const c = centreOfMass(mech);
    const dx = 10 - c.x, dy = -6 - c.y, d = Math.hypot(dx, dy);
    const v = { x: c.vx, y: c.vy };
    // Steer by wanting a velocity proportional to the distance left.
    const wx = dx * 2 - v.x, wy = dy * 2 - v.y;
    let b = BTN.SPIN_CW;
    if (d > 0.3) { if (wx > 1) b |= BTN.RIGHT; if (wx < -1) b |= BTN.LEFT; if (wy > 1) b |= BTN.DOWN; if (wy < -1) b |= BTN.UP; }
    mech.input = { buttons: b, aimX: 1, aimY: 0 };
    sim.step();
  }
  const c = centreOfMass(mech);
  assert.ok(Math.hypot(c.x - 10, c.y + 6) < 1, `hover parked at ${c.x.toFixed(1)},${c.y.toFixed(1)}`);
});

test('ball: holding down in the air slams, and the rebound beats any jump', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('ball', 'sword'), 0, 18.5);
  for (let i = 0; i < 60; i++) sim.step();
  const y0 = a.y;
  let top = y0, jumpTop = y0;
  for (let i = 0; i < 400; i++) {
    const vy = a.core.body.getLinearVelocity().y;
    a.input = { buttons: BTN.JUMP | (i > 30 && vy > 0 ? BTN.DOWN : 0), aimX: 0, aimY: -3 };
    sim.step();
    sim.events.length = 0;
    if (i < 30) jumpTop = Math.min(jumpTop, a.y);
    top = Math.min(top, a.y);
  }
  assert.ok(y0 - jumpTop > 3, `hop ${(y0 - jumpTop).toFixed(1)}`);
  assert.ok(y0 - top > 12, `slam rebound reached ${(y0 - top).toFixed(1)} m`);
});

test('walker: jumps about 5 m, double jumps higher, and wall-jumps up a shaft', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('walker', 'sword', 'none', 'dash'), 0, 19);
  for (let i = 0; i < 30; i++) sim.step();
  const y0 = a.y;
  let single = y0, double = y0;
  for (let i = 0; i < 90; i++) { a.input = { buttons: i < 40 ? BTN.JUMP : 0, aimX: 1, aimY: 0 }; sim.step(); single = Math.min(single, a.y); }
  for (let i = 0; i < 120; i++) { a.input = { buttons: i < 40 || (i > 44 && i < 85) ? BTN.JUMP : 0, aimX: 1, aimY: 0 }; sim.step(); double = Math.min(double, a.y); }
  assert.ok(y0 - single > 4.5 && y0 - single < 6.5, `single ${(y0 - single).toFixed(1)}`);
  assert.ok(y0 - double > 8, `double ${(y0 - double).toFixed(1)}`);

  // A 3 m wide shaft, 40 m tall: kick from wall to wall to the top.
  const shaft = { id: 'shaft', solids: [R(-20, 20, 20, 24), R(-6, -20, -1.5, 20), R(1.5, -20, 6, 20)], bounds: { x0: -20, y0: -40, x1: 20, y1: 24, killY: 40 } };
  const s2 = new Sim({ map: shaft });
  const w = new Mech(s2, 1, lo('walker', 'none', 'none', 'dash'), 0, 19);
  let best = w.y, side = 1;
  for (let i = 0; i < 600; i++) {
    if (i % 14 === 0) side = -side;
    w.input = { buttons: (side > 0 ? BTN.RIGHT : BTN.LEFT) | (i % 14 < 3 ? BTN.JUMP : 0), aimX: 0, aimY: -1 };
    s2.step();
    s2.events.length = 0;
    best = Math.min(best, w.y);
  }
  assert.ok(19 - best > 15, `climbed ${(19 - best).toFixed(1)} m`);
});

test('rover: drives, jet-hops and rights itself when knocked over', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('rover', 'sword', 'sword'), 0, 18.8);
  for (let i = 0; i < 30; i++) sim.step();
  const x0 = a.x;
  for (let i = 0; i < 120; i++) { a.input = { buttons: BTN.RIGHT, aimX: 1, aimY: -1 }; sim.step(); }
  assert.ok(a.x - x0 > 8, `drove ${(a.x - x0).toFixed(1)} m in 2 s with two blades dragging`);
  for (const e of a.ents) e.body.setAngularVelocity(0);
  a.core.body.setTransform(Vec2(a.x, 18), Math.PI);
  for (let i = 0; i < 150; i++) { a.input = { buttons: 0, aimX: 1, aimY: -1 }; sim.step(); }
  assert.ok(Math.cos(a.core.body.getAngle()) > 0.8, 'back on its wheels');
  const y0 = a.y;
  let top = y0;
  for (let i = 0; i < 90; i++) { a.input = { buttons: i < 3 || (i > 20 && i < 23) ? BTN.JUMP : 0, aimX: 1, aimY: -1 }; sim.step(); top = Math.min(top, a.y); }
  assert.ok(y0 - top > 6, `double hop ${(y0 - top).toFixed(1)}`);
});

test('thruster: flies on energy and drops when the tank runs dry', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('thruster', 'sword'), 0, 19);
  for (let i = 0; i < 30; i++) sim.step();
  const y0 = a.y;
  let flamedOut = false;
  for (let i = 0; i < 400; i++) {
    a.input = { buttons: BTN.UP, aimX: 1, aimY: 0 };
    sim.step();
    if (sim.events.some((e) => e.t === 'flameout')) flamedOut = true;
    sim.events.length = 0;
    if (i === 60) assert.ok(y0 - a.y > 4, 'lifted off');
  }
  assert.ok(flamedOut);
  assert.ok(a.body.cooldown() >= 0 && a.body.cooldown() <= 1);
});
