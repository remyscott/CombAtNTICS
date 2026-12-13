// Repair family (Hive, Scavenger, Vampire Nanites; Emergency Patch, Field Weld, Overplate) and core family
// (Depleted Uranium, Gyro, Hollow, Reactive, Magnetic): each measured in the sim against what its desc says, and
// the plain parts shown unchanged without them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { foundry } from '../shared/maps.js';
import { PARTS, CATALOG, CONFIG, normalizeLoadout, loadoutCost, modsIn, rootOf } from '../shared/parts/index.js';
import { encodeEntities, sharedState } from '../shared/protocol.js';
import { BTN, DT, FLAG } from '../shared/constants.js';

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (body, w0 = 'none', modules = [], mods = {}, extra = {}) =>
  normalizeLoadout({ body, material: 'steel', modules, weapons: [w0, 'none'], mods, budget: 99, ...extra }, 99);

function drive(sim, mech, buttons, ticks, aim = [1, 0]) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: aim[0], aimY: aim[1] };
    sim.step();
    for (const e of sim.events) events.push({ ...e, tick: sim.tick });
    sim.events.length = 0;
  }
  return events;
}

// A build with mods and options set after normalizing: parked mods (Emergency Patch) survive, and so does a
// repairAuto the hangar no longer lets you change (the part still reads loadout.config).
const fit = (l, mods = {}, config = {}) => ({ ...l, mods: { ...l.mods, ...mods }, config: { ...l.config, ...config } });
// A hover with a repair module (and mods) at the origin, reactor off.
function repairer(id, mods = [], { body = 'hover', y = 0, config = {} } = {}) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, fit(lo(body, 'none', [id]), { repair: mods }, config), 0, y);
  mech.regen = 0;
  return { sim, mech, bots: mech.modules[0] };
}
// A floating crate that stays where it is put.
function crateAt(sim, x, y) {
  const c = sim.spawn('crate', { x, y });
  c.body.setGravityScale(0);
  return c;
}

// ---- registry --------------------------------------------------------------------------------------------------

test('registry: the new variants hang off the right parents, and every repair variant takes the mods', () => {
  const tree = {
    repairHive: ['repairSwarm', 2], repairScavenger: ['repair', 2], repairVampire: ['repair', 2],
    coreUranium: ['coreTungsten', 2], coreGyro: ['coreTitanium', 2], coreHollow: ['coreTitanium', 0],
    coreReactive: ['coreTitanium', 2], coreMagnetic: ['coreTitanium', 2],
  };
  for (const [id, [parent, cost]] of Object.entries(tree)) {
    assert.deepEqual([PARTS[id].meta.parent, PARTS[id].meta.cost, PARTS[id].meta.slot], [parent, cost, 'module'], id);
    assert.equal(PARTS[id].meta.family, rootOf(id), id);
  }
  const ids = ['emergencyPatch', 'fieldWeld', 'overplate'];
  for (const id of ['repair', 'repairSwarm', 'repairHive', 'repairScavenger', 'repairVampire']) assert.deepEqual(PARTS[id].meta.mods.map((m) => m.id), ids, id);
  // Stored under the family key, priced, and a mech knows them.
  const l = lo('hover', 'none', ['repairHive'], { repair: ['overplate', 'fieldWeld', 'nope'] });
  assert.deepEqual(l.mods, { repair: ['fieldWeld', 'overplate'] });
  assert.deepEqual(modsIn(l, 'repair').map((m) => m.cost), [1, 1]);
  assert.equal(loadoutCost(l) - loadoutCost(lo('hover', 'none', ['repairHive'])), 2);
  const mech = new Mech(new Sim({ map: range }), 1, l, 0, 0);
  assert.ok(mech.modules[0].has('overplate') && !mech.modules[0].has('emergencyPatch'));
  // Emergency Patch is parked: not on offer, and a build drops it.
  assert.deepEqual(CATALOG.modules.find((m) => m.id === 'repair').mods.map((m) => m.id), ['fieldWeld', 'overplate']);
  assert.deepEqual(lo('hover', 'none', ['repair'], { repair: ['emergencyPatch', 'overplate'] }).mods, { repair: ['overplate'] });
  // When the nanobots start by themselves is fixed, whatever a build asks for.
  const { repairAuto, repairAt } = lo('hover', 'none', ['repair'], {}, { config: { repairAuto: false, repairAt: 10 } }).config;
  assert.deepEqual([repairAuto, repairAt], [CONFIG.repairAuto, CONFIG.repairAt]);
  // Only one core: a hollow core and a titanium one are the same family.
  assert.deepEqual(lo('hover', 'none', ['coreHollow', 'coreTitanium']).modules, ['coreHollow']);
});

// ---- repair: unchanged without the new things ------------------------------------------------------------------

test('repair: the plain module is unchanged (state, rate, cost, stops at full)', () => {
  for (const [id, heal, drain] of [['repair', 4, 10], ['repairSwarm', 7.5, 15]]) {
    const { sim, mech, bots } = repairer(id);
    assert.equal(bots.v.length, 1);
    mech.hp = 30;
    drive(sim, mech, 0, 60);
    assert.ok(Math.abs(mech.hp - 30 - heal) < 1e-6, `${id} healed ${(mech.hp - 30).toFixed(3)}`);
    assert.ok(Math.abs(mech.maxEnergy - mech.energy - drain) < 1e-6);
    mech.energy = mech.maxEnergy; mech.hp = mech.maxHp - 1;
    drive(sim, mech, 0, 60);
    assert.ok(mech.hp <= mech.maxHp && mech.hp > mech.maxHp - 0.011, `${id} stops at full: ${mech.hp}`);
  }
});

// ---- variants --------------------------------------------------------------------------------------------------

test('hive: own repair as the swarm, and anyone within 4 m is mended at 40% of it', () => {
  const { sim, mech } = repairer('repairHive');
  const near = new Mech(sim, 2, lo('hover'), 3, 0), far = new Mech(sim, 3, lo('hover'), -9, 0);
  mech.hp = near.hp = far.hp = 30;
  drive(sim, mech, 0, 60);
  assert.ok(Math.abs(mech.hp - 30 - 7.5) < 1e-6, `own ${(mech.hp - 30).toFixed(2)}`);
  assert.ok(Math.abs(near.hp - 30 - 3) < 0.06, `near ${(near.hp - 30).toFixed(2)} (at ${Math.hypot(near.x - mech.x, near.y - mech.y).toFixed(1)} m)`);
  assert.equal(far.hp, 30);
  // Not working (own hull full): nobody is mended, and nobody is ever pushed past full.
  mech.hp = mech.maxHp; near.hp = 50;
  drive(sim, mech, 0, 60);
  assert.equal(near.hp, 50);
  mech.hp = 30; near.hp = near.maxHp - 0.5;
  drive(sim, mech, 0, 60);
  assert.equal(near.hp, near.maxHp);
});

test('scavenger: eats the nearest crate in reach instead of energy, breaks it when done, and does nothing without', () => {
  const { sim, mech } = repairer('repairScavenger');
  mech.hp = 30;
  drive(sim, mech, 0, 60);
  assert.deepEqual([mech.hp, mech.energy, mech.flags()], [30, mech.maxEnergy, 0], 'nothing in reach: nothing');
  const crate = crateAt(sim, 2.2, 0);
  const far = crateAt(sim, -6, 0);
  drive(sim, mech, 0, 60);
  assert.ok(Math.abs(mech.hp - 35) < 1e-6, `healed ${(mech.hp - 30).toFixed(2)} in a second`);
  assert.ok(Math.abs(crate.hp - 40) < 1e-6, `crate left at ${crate.hp}`);
  assert.equal(far.hp, 45);
  assert.equal(mech.energy, mech.maxEnergy, 'no energy spent');
  assert.equal(mech.flags(), FLAG.REPAIR);
  // A crate eaten to nothing breaks.
  crate.hp = 1;
  const events = drive(sim, mech, 0, 30);
  assert.ok(crate.gone && events.some((e) => e.t === 'break' && e.id === crate.id), 'eaten crate breaks');
  // Explosives are left alone.
  const barrel = sim.spawn('barrel', { x: 0, y: -2.2 });
  barrel.body.setGravityScale(0);
  const hp = mech.hp;
  drive(sim, mech, 0, 30);
  assert.deepEqual([mech.hp, barrel.hp], [hp, 22]);
});

test('vampire nanites: no repair of their own; 30% of the damage dealt to other mechs comes back as hull', () => {
  const { sim, mech, bots } = repairer('repairVampire');
  assert.equal(PARTS.repairVampire.meta.passive, true, 'no key');
  mech.hp = 30;
  drive(sim, mech, BTN.REPAIR, 60);
  assert.deepEqual([mech.hp, mech.energy, bots.v[0]], [30, mech.maxEnergy, 0], 'no passive repair, the key does nothing');
  const victim = new Mech(sim, 2, lo('hover'), 6, 0);
  sim.damage(victim.core, 20, 1);
  assert.ok(Math.abs(mech.hp - 36) < 1e-9, `drank ${(mech.hp - 30).toFixed(2)}`);
  // Overkill does not count; damage from nobody, or to itself, gives nothing.
  victim.hp = 5;
  sim.damage(victim.core, 50, 1);
  assert.ok(Math.abs(mech.hp - 37.5) < 1e-9, `${mech.hp}`);
  sim.damage(mech.core, 5, 1);
  sim.damage(mech.core, 5, 0);
  assert.ok(Math.abs(mech.hp - 27.5) < 1e-9, `${mech.hp}`);
  // Real hits from a real gun.
  const s2 = new Sim({ map: range });
  const shooter = new Mech(s2, 1, lo('hover', 'smg', ['repairVampire']), 0, 0);
  const target = new Mech(s2, 2, lo('hover'), 6, 0);
  target.hp = 1e9;
  shooter.hp = 20;
  const events = drive(s2, shooter, BTN.FIRE1, 90);
  const dealt = events.filter((e) => e.t === 'hit' && e.pid === 2).reduce((s, e) => s + e.d, 0);
  assert.ok(dealt > 20, `smg dealt ${dealt.toFixed(1)}`);
  assert.ok(Math.abs(shooter.hp - 20 - dealt * 0.3) < 1e-6, `gained ${(shooter.hp - 20).toFixed(2)} of ${dealt.toFixed(1)} dealt`);
  // A plain repair module gets nothing from dealing damage.
  const s3 = new Sim({ map: range });
  const plain = new Mech(s3, 1, fit(lo('hover', 'none', ['repair']), {}, { repairAuto: false }), 0, 0);
  const v3 = new Mech(s3, 2, lo('hover'), 6, 0);
  plain.hp = 20;
  s3.damage(v3.core, 20, 1);
  assert.equal(plain.hp, 20);
});

// ---- mods ------------------------------------------------------------------------------------------------------

test('emergency patch: once a life, below 25% hull, triple rate for 2.5 s for nothing', () => {
  const { sim, mech, bots } = repairer('repair', ['emergencyPatch']);
  assert.equal(bots.v.length, 3);
  mech.energy = 0;
  mech.hp = 30;   // above 25: nothing
  drive(sim, mech, 0, 30);
  assert.equal(mech.hp, 30);
  mech.hp = 20;
  drive(sim, mech, 0, 60 * 3);
  assert.ok(Math.abs(mech.hp - 20 - 4 * 3 * 2.5) < 4 * 3 * DT * 1.01, `patched ${(mech.hp - 20).toFixed(2)}`);
  assert.equal(mech.energy, 0, 'free');
  // Never again this life.
  mech.hp = 10;
  drive(sim, mech, 0, 60);
  assert.equal(mech.hp, 10);
  // Without the mod, an empty battery means no repair.
  const plain = repairer('repair');
  plain.mech.energy = 0; plain.mech.hp = 20;
  drive(plain.sim, plain.mech, 0, 60);
  assert.equal(plain.mech.hp, 20);
});

test('field weld: twice the rate standing still, for the same energy; the usual rate moving', () => {
  const run = (mods, buttons) => {
    const { sim, mech } = repairer('repair', mods, { config: { repairAuto: false } });
    drive(sim, mech, buttons, 60);   // get going
    mech.hp = 30; mech.energy = mech.maxEnergy;
    let slow = 0;
    drive(sim, mech, (i) => buttons | (i === 0 ? BTN.REPAIR : 0), 60);
    const v = mech.core.body.getLinearVelocity();
    slow = Math.hypot(v.x, v.y);
    return { healed: mech.hp - 30, spent: mech.maxEnergy - mech.energy, speed: slow };
  };
  const still = run(['fieldWeld'], 0), moving = run(['fieldWeld'], BTN.RIGHT), plain = run([], 0);
  assert.ok(Math.abs(plain.healed - 4 * 59 / 60) < 0.1, `plain ${plain.healed.toFixed(2)}`);
  assert.ok(Math.abs(still.healed - plain.healed * 2) < 0.1, `still ${still.healed.toFixed(2)}`);
  assert.ok(Math.abs(still.spent - plain.spent) < 1e-6, 'same energy');
  assert.ok(moving.speed > 2 && Math.abs(moving.healed - plain.healed) < 0.1, `moving at ${moving.speed.toFixed(1)} m/s: ${moving.healed.toFixed(2)}`);
});

test('overplate: repair carries on to 110% of the hull; the snapshot clamps the bar at full', () => {
  const { sim, mech } = repairer('repairSwarm', ['overplate']);
  mech.hp = mech.maxHp - 1;
  drive(sim, mech, 0, 300);
  assert.ok(Math.abs(mech.hp - mech.maxHp * 1.1) < 0.011 && mech.hp <= mech.maxHp * 1.1, `hull ${mech.hp.toFixed(2)} of ${mech.maxHp}`);
  const e = mech.energy;
  drive(sim, mech, 0, 60);
  assert.equal(mech.energy, e, 'stops at 110%');
  // Other players get a u8 fraction: clamped at 255 (a full bar), not wrapped round.
  const bytes = encodeEntities([], [mech], sharedState());
  assert.equal(bytes[1 + 2], 255);
  // Damage takes the plating first, then the hull, the usual way.
  sim.damage(mech.core, 15, 0);
  assert.ok(Math.abs(mech.hp - (mech.maxHp * 1.1 - 15)) < 0.02);
});

// ---- cores -----------------------------------------------------------------------------------------------------

const coreMech = (core, body = 'hover', { y, weapon = 'none', material = 'steel', sim = new Sim({ map: range }), pid = 1, x = 0 } = {}) =>
  new Mech(sim, pid, normalizeLoadout({ body, material, modules: core ? [core] : [], weapons: [weapon, 'none'] }, 99), x, y ?? (body === 'hover' ? 0 : 18.8));

test('cores: the old ones are unchanged', () => {
  const none = coreMech(null), ti = coreMech('coreTitanium'), tu = coreMech('coreTungsten');
  assert.ok(Math.abs(ti.core.body.getMass() - none.core.body.getMass() - 3.5) < 1e-9);
  assert.ok(Math.abs(tu.core.body.getMass() - none.core.body.getMass() - 7) < 1e-9);
  assert.deepEqual([ti.maxHp, tu.maxHp], [115, 130]);
  assert.ok(Math.abs(ti.core.body.getInertia() - none.core.body.getInertia() - 3.5 * 0.05) < 1e-9);
});

test('uranium core: heavier and tougher than tungsten, and a slow radiation tick on its own hull', () => {
  const tu = coreMech('coreTungsten'), u = coreMech('coreUranium');
  assert.ok(u.core.body.getMass() > tu.core.body.getMass() + 2.9);
  assert.equal(u.maxHp, 150);
  for (const m of [tu, u]) for (let i = 0; i < 600; i++) m.sim.step();
  assert.equal(tu.hp, tu.maxHp);
  assert.ok(Math.abs(u.maxHp - u.hp - 2.5) < 1e-9, `ten seconds cost ${(u.maxHp - u.hp).toFixed(2)}`);
});

// Kick a mech's core off-centre and see how far it turns over the next second.
function tilt(core, body = 'hover', impulse = 3) {
  const m = coreMech(core, body);
  for (let i = 0; i < 30; i++) m.sim.step();
  const b = m.core.body, c = b.getWorldCenter(), a0 = b.getAngle();
  b.applyLinearImpulse(Vec2(0, -impulse * b.getMass()), Vec2(c.x + 0.6, c.y), true);
  let most = 0, spin = 0;
  for (let i = 0; i < 60; i++) { m.sim.step(); most = Math.max(most, Math.abs(b.getAngle() - a0)); spin = Math.max(spin, Math.abs(b.getAngularVelocity())); }
  return { most, spin, end: Math.abs(b.getAngle() - a0), mass: m.core.body.getMass() };
}

test('gyro core: little extra mass, and a hit that throws the titanium core over barely turns it', () => {
  for (const body of ['hover', 'rover']) {
    const ti = tilt('coreTitanium', body, 12), gy = tilt('coreGyro', body, 12);
    assert.ok(gy.mass < ti.mass - 2, `${body} mass ${gy.mass.toFixed(2)} vs ${ti.mass.toFixed(2)}`);
    assert.ok(ti.most > 0.8, `${body}: titanium turned ${ti.most.toFixed(2)} rad`);
    assert.ok(gy.most < 0.25 && gy.spin <= 3 + 1e-9 + 2, `${body}: gyro turned ${gy.most.toFixed(2)} rad, spun at ${gy.spin.toFixed(1)}`);
  }
  assert.equal(coreMech('coreGyro').maxHp, 110);
  // The walker's core never turns anyway: the gyro changes nothing there and breaks nothing.
  const w = coreMech('coreGyro', 'walker');
  for (let i = 0; i < 60; i++) w.sim.step();
  assert.equal(w.core.body.getAngle(), 0);
});

test('hollow core: lighter than no core at all (never below half the core), less hull, and quicker off the mark', () => {
  for (const [body, material] of [['hover', 'steel'], ['walker', 'aluminium'], ['rover', 'steel']]) {
    const none = coreMech(null, body, { material }), hol = coreMech('coreHollow', body, { material });
    const m0 = none.core.body.getMass(), m1 = hol.core.body.getMass();
    assert.ok(m1 < m0 && m1 >= m0 * 0.5 - 1e-9, `${body}/${material}: ${m0.toFixed(3)} -> ${m1.toFixed(3)} kg`);
    assert.equal(hol.maxHp, Math.round(none.maxHp * 0.9));
  }
  const run = (core) => {
    const m = coreMech(core, 'hover', { weapon: 'sword' });
    drive(m.sim, m, BTN.RIGHT, 20);
    return m.core.body.getLinearVelocity().x;
  };
  const plain = run(null), hollow = run('coreHollow');
  assert.ok(hollow > plain * 1.05, `a third of a second: ${plain.toFixed(2)} -> ${hollow.toFixed(2)} m/s`);
});

test('reactive core: the mech going down sets off a blast at the core; a titanium core does not', () => {
  const blast = (core) => {
    const sim = new Sim({ map: range });
    const m = coreMech(core, 'hover', { sim });
    const near = coreMech(null, 'hover', { sim, pid: 2, x: 3 });
    for (let i = 0; i < 5; i++) sim.step();
    sim.events.length = 0;
    m.hp = 5;
    sim.damage(m.core, 10, 2);
    const events = drive(sim, near, 0, 2);
    return { events, hurt: near.maxHp - near.hp, near };
  };
  const r = blast('coreReactive'), t = blast('coreTitanium');
  assert.ok(r.events.some((e) => e.t === 'boom' && e.by === 1), 'boom');
  assert.ok(r.hurt > 15, `the neighbour took ${r.hurt.toFixed(1)}`);
  assert.ok(Math.abs(r.near.core.body.getLinearVelocity().x) > 3, 'and was thrown');
  assert.ok(!t.events.some((e) => e.t === 'boom') && t.hurt === 0);
});

test('magnetic core: loose props drift in; rounds of others passing close are bent away; own rounds are not', () => {
  const pull = (core) => {
    const sim = new Sim({ map: range });
    const m = coreMech(core, 'hover', { sim });
    const crate = crateAt(sim, 4.5, 0);
    for (let i = 0; i < 60; i++) sim.step();
    return crate.body.getPosition().x;
  };
  const tiX = pull('coreTitanium'), mgX = pull('coreMagnetic');
  assert.ok(Math.abs(tiX - 4.5) < 0.01 && mgX < 3.5, `crate ${tiX.toFixed(2)} vs ${mgX.toFixed(2)}`);
  // A round flying past 1.4 m below the core, left to right.
  const pass = (core, owner = 2) => {
    const sim = new Sim({ map: range });
    const m = coreMech(core, 'hover', { sim });
    m.core.body.setType('static');   // hold still
    const r = sim.spawn('bullet', { x: -8, y: 1.4, vx: 70, owner });
    r.body.setGravityScale(0);
    let y = 0;
    for (let i = 0; i < 18 && !r.gone; i++) { sim.step(); y = r.body.getPosition().y; }
    return { y, speed: r.body.getLinearVelocity().length() };
  };
  const plain = pass('coreTitanium'), bent = pass('coreMagnetic'), own = pass('coreMagnetic', 1);
  assert.ok(Math.abs(plain.y - 1.4) < 0.02, `plain round at ${plain.y.toFixed(2)}`);
  assert.ok(bent.y > 1.4 + 0.15, `bent away to ${bent.y.toFixed(2)}`);
  assert.ok(Math.abs(bent.speed - plain.speed) < 2, `speed ${plain.speed.toFixed(1)} -> ${bent.speed.toFixed(1)}`);
  assert.ok(Math.abs(own.y - 1.4) < 0.02, 'own rounds fly straight');
});

// ---- prediction ------------------------------------------------------------------------------------------------

test('prediction: every new variant, with every mod, follows the server exactly', () => {
  const builds = [
    ...['repairHive', 'repairScavenger', 'repairVampire', 'repair'].map((id) => fit(lo('hover', 'gun', [id, 'coreGyro']), { repair: ['emergencyPatch', 'fieldWeld', 'overplate'] })),
    ...['coreUranium', 'coreHollow', 'coreReactive', 'coreMagnetic', 'coreGyro'].map((id) => lo('rover', 'sword', [id, 'repair'])),
    lo('walker', 'none', ['coreHollow', 'repairSwarm'], { repair: ['fieldWeld'] }),
  ];
  for (const [k, l] of builds.entries()) {
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const server = new Sim({ map: foundry }), client = new Sim({ map: foundry, authoritative: false });
    const sm = new Mech(server, 1, l, x, y), cm = new Mech(client, 1, l, x, y, sm.ids);
    assert.equal(cm.getVars().length, sm.getVars().length);
    sm.hp = cm.hp = sm.maxHp * 0.2;
    for (let i = 0; i < 120; i++) {
      const a = i * 0.05;
      sm.input = cm.input = { buttons: (i % 40 < 20 ? BTN.RIGHT : BTN.LEFT) | (i % 30 === 5 ? BTN.JUMP | BTN.REPAIR : 0) | (i % 9 < 3 ? BTN.FIRE1 : 0), aimX: Math.cos(a), aimY: Math.sin(a) };
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      cm.hp = sm.hp;
      for (let e = 0; e < sm.ents.length; e++) {
        const p = sm.ents[e].body.getPosition(), q = cm.ents[e].body.getPosition();
        assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 0.02, `${l.modules.join('+')}: off at tick ${i}`);
      }
    }
    assert.deepEqual(cm.getVars(), sm.getVars(), l.modules.join('+'));
  }
});
