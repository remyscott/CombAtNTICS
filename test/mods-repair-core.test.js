// Repair family (Hive, Scavenger, Vampire Nanites; Emergency Patch, Field Weld, Overplate) and Armor Plating (which
// took the retired core ballasts' place): each measured in the sim against what its desc says, and the plain parts
// shown unchanged without them.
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

// ---- armor plating ---------------------------------------------------------------------------------------------

const plated = (armor, body = 'hover', extra = {}) =>
  new Mech(new Sim({ map: range }), 1, normalizeLoadout({ body, material: 'steel', armor, modules: [], weapons: ['none', 'none'], ...extra }, 99), 0, body === 'hover' ? 0 : 18.8);

test('armor plating: each step adds 15% hull and 0.35 kg to the core, a point a step', () => {
  const none = plated(0);
  for (const n of [1, 3, 6]) {
    const m = plated(n);
    assert.ok(Math.abs(m.core.body.getMass() - none.core.body.getMass() - 0.35 * n) < 1e-9, `step ${n}`);
    assert.equal(m.maxHp, Math.round(100 * (1 + 0.15 * n)));
    assert.equal(loadoutCost(m.loadout) - loadoutCost(none.loadout), n);
  }
  assert.equal(normalizeLoadout({ armor: 40 }, 99).armor, 6, 'six steps at most');
  assert.equal(normalizeLoadout({ armor: 3, weapons: ['sword', 'none'] }, 2).armor, 1, 'trimmed to the budget');
  // Heavier is slower off the mark.
  const run = (n) => { const m = plated(n, 'hover', { weapons: ['sword', 'none'] }); drive(m.sim, m, BTN.RIGHT, 20); return m.core.body.getLinearVelocity().x; };
  assert.ok(run(6) < run(0) * 0.95, `${run(0).toFixed(2)} -> ${run(6).toFixed(2)} m/s`);
});

test('armor plating: a retired core ballast or heavy material in an old build becomes plating', () => {
  const was = (extra) => normalizeLoadout({ body: 'hover', weapons: ['none', 'none'], ...extra }, 99);
  assert.deepEqual([was({ modules: ['coreTitanium', 'dash'] }).armor, was({ modules: ['coreTitanium', 'dash'] }).modules], [1, ['dash']]);
  assert.equal(was({ modules: ['coreUranium'] }).armor, 3);
  assert.equal(was({ modules: ['coreHollow'] }).armor, 0);
  assert.equal(was({ core: 'tungsten' }).armor, 2);
  assert.deepEqual([was({ material: 'tungsten' }).material, was({ material: 'tungsten' }).armor], ['steel', 2]);
  assert.equal(was({ material: 'silicone' }).material, 'aluminium');
  assert.equal(was({ material: 'tungsten', armor: 5 }).armor, 6, 'capped');
});

// ---- prediction ------------------------------------------------------------------------------------------------

test('prediction: every new variant, with every mod, follows the server exactly', () => {
  const builds = [
    ...['repairHive', 'repairScavenger', 'repairVampire', 'repair'].map((id) => fit(lo('hover', 'gun', [id], {}, { armor: 2 }), { repair: ['emergencyPatch', 'fieldWeld', 'overplate'] })),
    ...[1, 3, 6].map((armor) => lo('rover', 'sword', ['repair'], {}, { armor })),
    lo('walker', 'none', ['repairSwarm'], { repair: ['fieldWeld'] }, { armor: 4 }),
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
