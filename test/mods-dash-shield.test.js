// Dash and shield families: the new variants (Phase Blink, Ram Dash; Fortress, Mirror and Riot fields) and mods
// (Second Charge, Ground Recharge, Afterimage; Capacitive, Field Burst, Spiked), each measured in the sim, plus the
// plain parts left as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { beamHit } from '../shared/parts/weapons/energy.js';
import { PARTS, CATALOG, normalizeLoadout, loadoutCost } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const withSolids = (...solids) => ({ ...range, solids: [...range.solids, ...solids] });
const lo = (body, w0 = 'none', w1 = 'none', modules = [], mods = {}, config = {}) =>
  normalizeLoadout({ body, material: 'steel', modules: Array.isArray(modules) ? modules : [modules], weapons: [w0, w1], mods, config });
// The same with mods fitted after normalizing, so parked ones (Afterimage, Field Burst) survive: a Mech still runs them.
const fit = (body, w0, w1, modules, mods) => ({ ...lo(body, w0, w1, modules), mods });
const DUMMY = lo('hover');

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
const hitsOn = (events, pid = 2) => events.filter((e) => e.t === 'hit' && e.pid === pid);
const total = (hits) => hits.reduce((s, e) => s + e.d, 0);
const count = (events, t) => events.filter((e) => e.t === t).length;
function dummyAt(sim, x, y = 0, loadout = DUMMY, pid = 2) {
  const d = new Mech(sim, pid, loadout, x, y);
  d.hp = 1e9;
  return d;
}
function predictionPair(loadout, x, y, map = range) {
  const server = new Sim({ map }), client = new Sim({ map, authoritative: false });
  const sm = new Mech(server, 1, loadout, x, y);
  const cm = new Mech(client, 1, loadout, x, y, sm.ids);
  assert.equal(cm.getVars().length, sm.getVars().length);
  return { server, client, sm, cm };
}
const maxErr = (a, b) => Math.max(...a.ents.map((e, i) => { const p = e.body.getPosition(), q = b.ents[i].body.getPosition(); return Math.hypot(p.x - q.x, p.y - q.y); }));

// ---- dash ---------------------------------------------------------------------------------------------------

// A dash module on a weightless hover high above the floor (no weapon: the core is the mech).
function dasher(module = 'dash', mods = [], { body = 'hover', x = 0, y = -30, map = range, weapon = 'none' } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, fit(body, weapon, 'none', module, { dash: mods }), x, y);
  if (body === 'hover') for (const e of mech.ents) e.body.setGravityScale(0);
  mech.regen = 0;
  return { sim, mech, dash: mech.modules[0] };
}
// Keys mode: hold the dash key (with a direction) for a tick, then let go.
const tap = (sim, mech, keys = 0) => [...drive(sim, mech, BTN.ABILITY | keys, 1), ...drive(sim, mech, 0, 1)];

test('dash family: the plain dash keeps its numbers and state; mods are offered to every dash and cost points', () => {
  const D = PARTS.dash.meta;
  assert.deepEqual([D.cooldown, D.speed, D.energy, D.family], [1, 20, 25, 'dash']);
  assert.deepEqual(D.mods.map((m) => [m.id, m.cost]), [['secondCharge', 2], ['groundRecharge', 1], ['afterimage', 1]]);
  // Every variant takes the plain dash's mods and adds one of its own.
  for (const [id, own] of [['blinkDash', 'longBlink'], ['phaseBlink', 'longBlink'], ['ramDash', 'hardNose']]) {
    assert.deepEqual(PARTS[id].meta.mods.slice(0, -1), D.mods, id);
    assert.equal(PARTS[id].meta.mods.at(-1).id, own, id);
  }
  assert.deepEqual([PARTS.phaseBlink.meta.parent, PARTS.phaseBlink.meta.cost, PARTS.ramDash.meta.parent, PARTS.ramDash.meta.cost], ['blinkDash', 2, 'dash', 2]);
  const { dash } = dasher();
  assert.equal(dash.v.length, 3, 'a plain dash predicts what it always did');
  // Only Second Charge and Ground Recharge are on offer: Afterimage is parked, and a build cannot keep it.
  assert.deepEqual(CATALOG.modules.find((m) => m.id === 'dash').mods.map((m) => m.id), ['secondCharge', 'groundRecharge']);
  const l = lo('hover', 'none', 'none', 'dash', { dash: ['secondCharge', 'afterimage', 'nope'] });
  assert.deepEqual(l.mods.dash, ['secondCharge']);
  assert.equal(loadoutCost(l) - loadoutCost(lo('hover', 'none', 'none', 'dash')), 2);
  // Plain dash: one burst, then nothing for a second.
  const { sim, mech } = dasher();
  let ev = tap(sim, mech);
  ev = ev.concat(drive(sim, mech, (i) => (i % 2 ? 0 : BTN.ABILITY), 50));
  assert.equal(count(ev, 'dash'), 1);
  assert.ok(Math.abs(mech.maxEnergy - mech.energy - 25) < 1e-9);
  assert.equal(dash.ammo(), null);
});

test('Phase Blink: a 5 m teleport along the aim that keeps speed, hops a thin wall to a clear landing, never into one', () => {
  // In the open: one tick and it is 5 m on, still at rest, 30 energy down.
  {
    const { sim, mech } = dasher('phaseBlink');
    drive(sim, mech, BTN.ABILITY, 1);
    const x0 = mech.x, y0 = mech.y;
    const ev = drive(sim, mech, 0, 1);
    assert.ok(Math.abs(mech.x - x0 - 5) < 0.05 && Math.abs(mech.y - y0) < 0.05, `moved ${(mech.x - x0).toFixed(2)}, ${(mech.y - y0).toFixed(2)} m`);
    assert.ok(Math.hypot(mech.core.body.getLinearVelocity().x, mech.core.body.getLinearVelocity().y) < 0.5, 'not flung: moved');
    assert.ok(Math.abs(mech.maxEnergy - mech.energy - 30) < 1e-9);
    assert.ok(ev.some((e) => e.t === 'blink' && Math.abs(e.d - 5) < 1e-9));
    // It keeps the speed it had, and adds none.
    drive(sim, mech, 0, 50);
    drive(sim, mech, BTN.ABILITY | BTN.RIGHT, 1);
    for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 6));
    const x1 = mech.x;
    drive(sim, mech, 0, 1);
    const v = mech.core.body.getLinearVelocity();
    assert.ok(mech.x - x1 > 4.5 && v.y > 5 && Math.abs(v.x) < 1, `blinked ${(mech.x - x1).toFixed(2)} m, left at ${v.x.toFixed(1)}, ${v.y.toFixed(1)} m/s`);
  }
  // A crate on the way is not touched (a Blink Dash would plough into it), and nothing in between is hit.
  {
    const { sim, mech } = dasher('phaseBlink');
    const crate = sim.spawn('crate', { x: 2.5, y: -30 });
    crate.body.setGravityScale(0);
    drive(sim, mech, BTN.ABILITY, 1); drive(sim, mech, 0, 30);
    assert.ok(crate.body.getLinearVelocity().length() < 0.01 && Math.abs(crate.body.getPosition().x - 2.5) < 0.01);
    assert.ok(mech.x > 4.4);
  }
  // A thin wall: it lands on the far side. A thick one: nowhere clear to land, so it is only a dash and stops short.
  {
    const { sim, mech } = dasher('phaseBlink', [], { map: withSolids(R(2, -40, 2.4, -20)) });
    tap(sim, mech, BTN.RIGHT);
    assert.ok(mech.x > 4.5, `through a thin wall to ${mech.x.toFixed(2)}`);
  }
  {
    const { sim, mech } = dasher('phaseBlink', [], { map: withSolids(R(0.9, -40, 12, -20)) });
    const ev = tap(sim, mech, BTN.RIGHT);
    drive(sim, mech, 0, 30);
    assert.equal(count(ev, 'blink'), 0);
    assert.ok(count(ev, 'dash') === 1 && mech.x < 0.9, `stopped at ${mech.x.toFixed(2)} in front of the wall`);
  }
  // Half a wall away: it takes the furthest place it fits, not one inside the wall.
  {
    const { sim, mech } = dasher('phaseBlink', [], { map: withSolids(R(4, -40, 12, -20)) });
    tap(sim, mech, BTN.RIGHT);
    assert.ok(mech.x > 2.5 && mech.x < 4, `blinked to ${mech.x.toFixed(2)}, short of the wall at 4`);
  }
  // Standing on the floor, walkers and rovers blink along it cleanly (resting contact is not "inside").
  for (const body of ['walker', 'rover']) {
    const { sim, mech } = dasher('phaseBlink', [], { body, y: 18.8, weapon: 'sword' });
    drive(sim, mech, 0, 90);
    const x0 = mech.x;
    tap(sim, mech, BTN.RIGHT);
    let vmax = 0;
    for (let i = 0; i < 30; i++) { drive(sim, mech, 0, 1); for (const e of mech.ents) vmax = Math.max(vmax, e.body.getLinearVelocity().length()); }
    assert.ok(Math.abs(mech.x - x0 - 5) < 0.3 && vmax < 3, `${body}: ${(mech.x - x0).toFixed(2)} m, then ${vmax.toFixed(1)} m/s at most`);
  }
  // Down into the floor: never.
  {
    const { sim, mech } = dasher('phaseBlink', [], { y: 17 });
    tap(sim, mech, BTN.DOWN);
    assert.ok(mech.y < 20 - 0.3, `ended at y ${mech.y.toFixed(2)} (floor at 20)`);
  }
  // Predicted: the browser blinks exactly as the server.
  const { server, client, sm, cm } = predictionPair(lo('hover', 'sword', 'none', 'phaseBlink'), 0, 0);
  for (let i = 0; i < 150; i++) {
    sm.input = cm.input = { buttons: (i % 40 < 3 ? BTN.ABILITY : 0) | (i < 80 ? BTN.RIGHT : BTN.UP), aimX: 1, aimY: 0 };
    server.step(); client.step();
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}`);
    assert.deepEqual(cm.getVars(), sm.getVars());
  }
});

test('Ram Dash: hits harder and shoves what it runs into, and the rammer takes half the kinetic damage meanwhile', () => {
  const run = (module) => {
    const { sim, mech } = dasher(module, [], { y: 0 });
    const d = dummyAt(sim, 3, 0);
    drive(sim, mech, 0, 5);
    const ev = tap(sim, mech, BTN.RIGHT).concat(drive(sim, mech, 0, 20));
    return { dmg: total(hitsOn(ev)), push: d.core.body.getLinearVelocity().x, rams: count(ev, 'ram'), self: total(hitsOn(ev, 1)) };
  };
  const plain = run('dash'), ram = run('ramDash');
  assert.equal(plain.rams, 0);
  assert.equal(ram.rams, 1, 'one ram per dash');
  assert.ok(ram.dmg > plain.dmg + 15, `damage ${plain.dmg.toFixed(1)} -> ${ram.dmg.toFixed(1)}`);
  assert.ok(ram.push > plain.push + 5, `the target left at ${plain.push.toFixed(1)} -> ${ram.push.toFixed(1)} m/s`);
  assert.ok(ram.self <= plain.self * 0.6 + 1e-9, `the rammer took ${plain.self.toFixed(2)} -> ${ram.self.toFixed(2)}`);
  // Half kinetic damage while ramming, and only then.
  const { sim, mech, dash } = dasher('ramDash');
  mech.invuln = 0;
  assert.equal(sim.damage(mech.core, 10, 2, 'kinetic'), 10);
  tap(sim, mech, BTN.RIGHT);
  assert.equal(sim.damage(mech.core, 10, 2, 'kinetic'), 5);
  assert.equal(sim.damage(mech.core, 10, 2, 'energy'), 10);
  drive(sim, mech, 0, sec(0.5));
  assert.equal(sim.damage(mech.core, 10, 2, 'kinetic'), 10);
  assert.equal(dash.damageScale('kinetic'), 1);
});

test('Second Charge: two dashes in hand, each back on the usual cooldown', () => {
  const run = (mods) => {
    const { sim, mech, dash } = dasher('dash', mods);
    mech.energy = mech.maxEnergy = 1000;
    const times = [];
    for (let i = 0; i < 200; i++) {
      const ev = drive(sim, mech, i % 2 ? 0 : BTN.ABILITY, 1);   // mashing: a dash at every chance
      if (count(ev, 'dash')) times.push(i);
    }
    return { times, dash };
  };
  const plain = run([]).times, { times: two, dash } = run(['secondCharge']);
  assert.deepEqual(plain.slice(0, 3), [1, 61, 121]);
  // Two straight away (a quarter second apart), then one each time a charge comes back: 60 ticks after the first.
  assert.equal(two[0], 1);
  assert.ok(two[1] - two[0] >= sec(0.25) && two[1] - two[0] <= sec(0.25) + 2, `second dash after ${two[1] - two[0]} ticks`);
  assert.ok(two[2] >= 60 && two[2] <= 63, `third at tick ${two[2]}`);
  assert.ok(two[3] >= 120 && two[3] <= 124, `fourth at tick ${two[3]}`);
  assert.equal(two.filter((t) => t < 200).length, plain.filter((t) => t < 200).length + 1, 'the same rate after the first pair');
  assert.equal(dash.ammo().max, 2);
  // The HUD count.
  const { sim, mech, dash: d2 } = dasher('dash', ['secondCharge']);
  assert.deepEqual(d2.ammo(), { n: 2, max: 2, reload: 0 });
  tap(sim, mech);
  assert.equal(d2.ammo().n, 1);
  assert.equal(d2.cooldown(), 0, 'still a dash in hand');
});

test('Ground Recharge: landing after time in the air brings the dash back; on a floating body the cooldown is a quarter shorter', () => {
  // A walker dashing sideways in mid-air, landing well inside the usual second.
  const land = (mods) => {
    const { sim, mech, dash } = dasher('dash', mods, { body: 'walker', y: 14 });
    drive(sim, mech, 0, 2);
    tap(sim, mech, BTN.RIGHT);
    const before = dash.cooldown();
    drive(sim, mech, 0, 45);
    return { before, after: dash.cooldown(), grounded: mech.y > 18 };
  };
  const plain = land([]), gr = land(['groundRecharge']);
  assert.ok(plain.grounded && gr.grounded, 'both landed');
  assert.ok(plain.after > 0.15, `plain: ${plain.after.toFixed(2)} of the cooldown left after landing`);
  assert.ok(gr.before > 0.9 && gr.after === 0, `ground recharge: ${gr.after} left`);
  // Dashing along the ground does not refresh it: it has to leave the ground first.
  {
    const { sim, mech, dash } = dasher('dash', ['groundRecharge'], { body: 'walker', y: 18.8 });
    drive(sim, mech, 0, 60);
    tap(sim, mech, BTN.RIGHT);
    drive(sim, mech, 0, 15);
    assert.ok(dash.cooldown() > 0.6, `ground dash: ${dash.cooldown().toFixed(2)} left`);
  }
  // With Second Charge, landing fills both.
  {
    const { sim, mech, dash } = dasher('dash', ['groundRecharge', 'secondCharge'], { body: 'walker', y: 12 });
    mech.energy = mech.maxEnergy = 500;
    tap(sim, mech, BTN.RIGHT); drive(sim, mech, 0, 16); tap(sim, mech, BTN.LEFT);
    assert.equal(dash.ammo().n, 0);
    drive(sim, mech, 0, 60);
    assert.equal(dash.ammo().n, 2);
  }
  // Floating: 45 ticks instead of 60.
  const ready = (mods) => {
    const { sim, mech, dash } = dasher('dash', mods);
    tap(sim, mech);
    let t = 0;
    while (dash.cooldown() > 0 && t < 100) { drive(sim, mech, 0, 1); t++; }
    return t;
  };
  const a = ready([]), b = ready(['groundRecharge']);
  assert.ok(a >= 58 && a <= 60 && b >= 43 && b <= 45, `back after ${a} ticks plain, ${b} with the mod`);
});

test('Afterimage: each dash leaves a harmless copy of the core at its start for two seconds, broken by any hit', () => {
  const echoes = (sim) => [...sim.ents.values()].filter((e) => e.kind.name.endsWith('Echo') && !e.gone);
  {
    const { sim, mech } = dasher('dash');
    tap(sim, mech, BTN.RIGHT);
    assert.equal(echoes(sim).length, 0, 'no decoy without the mod');
  }
  for (const body of ['hover', 'walker', 'rover']) {
    const { sim, mech } = dasher('dash', ['afterimage'], { body, y: body === 'hover' ? -30 : 18.8 });
    drive(sim, mech, 0, 30);
    const x0 = mech.x, y0 = mech.y;
    tap(sim, mech, BTN.RIGHT);
    const [e] = echoes(sim);
    assert.ok(e, `${body}: a decoy`);
    assert.equal(e.kind.name, `${mech.core.kind.name}Echo`, 'shaped like its core');
    assert.equal(e.mat, 'steel');
    assert.ok(Math.hypot(e.body.getPosition().x - x0, e.body.getPosition().y - y0) < 0.5, 'where the dash started');
    assert.equal(e.owner, mech.pid);
    drive(sim, mech, 0, sec(1.9));
    assert.ok(!e.gone && Math.hypot(e.body.getPosition().x - x0, e.body.getPosition().y - y0) < 0.5, `${body}: it stands where it was left`);
    drive(sim, mech, 0, sec(0.2));
    assert.ok(e.gone, 'gone after two seconds');
  }
  // Anything that hurts breaks it; it hurts nothing; a new dash replaces the old copy.
  {
    const { sim, mech } = dasher('dash', ['afterimage']);
    mech.energy = mech.maxEnergy = 500;
    tap(sim, mech, BTN.RIGHT);
    const [e] = echoes(sim);
    assert.ok(sim.damage(e, 3, 2, 'kinetic') > 0);
    drive(sim, mech, 0, 1);
    assert.ok(e.gone);
    drive(sim, mech, 0, 60);
    tap(sim, mech, BTN.RIGHT);
    drive(sim, mech, 0, 60);
    tap(sim, mech, BTN.LEFT);
    assert.equal(echoes(sim).length, 1);
    assert.ok(echoes(sim)[0].kind.shapes.every((s) => s.dmg === 0));
  }
  // Shot by a gun: the round breaks it.
  {
    const sim = new Sim({ map: range });
    const shooter = new Mech(sim, 2, lo('hover', 'gun'), -6, 0);
    const mech = new Mech(sim, 1, fit('hover', 'none', 'none', 'dash', { dash: ['afterimage'] }), 0, 0);
    tap(sim, mech, BTN.UP);
    const [e] = echoes(sim);
    drive(sim, shooter, BTN.FIRE1, 30);
    assert.ok(e.gone, 'shot to pieces');
  }
});

test('dash mods and variants are predicted: the browser keeps step with the server', () => {
  for (const [module, mods, body, y] of [['dash', ['secondCharge', 'groundRecharge', 'afterimage'], 'walker', 18.8], ['ramDash', ['secondCharge'], 'hover', 0], ['blinkDash', ['groundRecharge'], 'hover', 0]]) {
    const { server, client, sm, cm } = predictionPair(fit(body, 'sword', 'none', module, { dash: mods }), 0, y);
    for (let i = 0; i < 200; i++) {
      sm.input = cm.input = { buttons: (i % 23 < 2 ? BTN.ABILITY : 0) | (i % 50 < 25 ? BTN.RIGHT : BTN.LEFT | BTN.UP) | (i % 70 === 3 ? BTN.JUMP : 0), aimX: 1, aimY: 0 };
      server.step(); client.step();
      assert.ok(maxErr(sm, cm) < 0.02, `${module} ${mods}: tick ${i}`);
      assert.deepEqual(cm.getVars(), sm.getVars(), `${module} ${mods}: tick ${i}`);
    }
  }
});

// ---- shield -------------------------------------------------------------------------------------------------

// A gun at the origin firing along +x at a shielded dummy at (x, y). Returns damage to the dummy, what its battery
// paid for deflections (the field's hold drain is switched off to measure them), and the events.
function shoot(module, mods = [], { weapon = 'gun', x = 8, y = 0, n = 1, ticks = 40, aim = [1, 0], dummyAim = null } = {}) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', weapon), 0, 0);
  const d = dummyAt(sim, x, y, fit('hover', 'none', 'none', module === 'none' ? [] : module, { shield: mods }));
  d.regen = 0;
  for (const m of d.modules) if ('hold' in m) m.hold = 0;
  if (dummyAim) { d.input = { buttons: 0, aimX: dummyAim[0], aimY: dummyAim[1] }; drive(sim, mech, 0, 40, aim); }
  const events = drive(sim, mech, (i) => (i < n ? BTN.FIRE1 : 0), ticks, aim);
  return { sim, mech, d, events, dmg: total(hitsOn(events)), spent: d.maxEnergy - d.energy, self: total(hitsOn(events, 1)) };
}
function shielded(module = 'shield', mods = [], { x = 0, y = 0, map = range, weapon = 'none' } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, fit('hover', weapon, 'none', module, { shield: mods }), x, y);
  mech.regen = 0;
  mech.modules[0].hold = 0;   // deflections only: the hold drain has its own test
  return { sim, mech, shield: mech.modules[0] };
}

test('shield family: the plain field keeps its numbers and state; mods are offered to every field', () => {
  const S = PARTS.shield.meta;
  assert.deepEqual([S.radius, S.price, S.family, PARTS.shieldHard.meta.radius, PARTS.shieldHard.meta.price], [1.6, 1.2, 'shield', 2, 0.8]);
  assert.deepEqual(S.mods.map((m) => [m.id, m.cost]), [['capacitive', 2], ['burst', 1], ['spiked', 1]]);
  for (const id of ['shieldHard', 'shieldFortress', 'shieldMirror', 'shieldRiot']) assert.deepEqual(PARTS[id].meta.mods, S.mods, id);
  // Field Burst is parked: only Capacitive and Spiked are on offer, and a build drops it.
  assert.deepEqual(CATALOG.modules.find((m) => m.id === 'shield').mods.map((m) => m.id), ['capacitive', 'spiked']);
  assert.deepEqual(lo('hover', 'none', 'none', 'shield', { shield: ['burst', 'spiked'] }).mods.shield, ['spiked']);
  assert.deepEqual(['shieldFortress', 'shieldMirror', 'shieldRiot'].map((id) => [PARTS[id].meta.parent, PARTS[id].meta.cost]), [['shieldHard', 2], ['shield', 2], ['shield', 2]]);
  const { sim, mech, shield } = shielded();
  assert.equal(shield.v.length, 4);
  // Overclock and the key, without Field Burst: the usual toggle.
  drive(sim, mech, BTN.SHIELD | BTN.OVERCLOCK, 1);
  assert.equal(shield.v[0], 1);
  // A collapse: 1.5 s, as before.
  mech.energy = 2;
  assert.ok(sim.damage(mech.core, 50, 2, 'kinetic') > 45);
  assert.equal(shield.cooldown(), 1);
});

test('a field pays for a round by what it carries: the sniper rounds hurt by weight and speed, so they come dear', () => {
  const dmgPerEnergy = (weapon) => shoot('none', [], { weapon }).dmg / shoot('shield', [], { weapon }).spent;
  const gun = dmgPerEnergy('gun'), sniper = dmgPerEnergy('sniper');
  assert.ok(sniper < gun * 1.8, `sniper ${sniper.toFixed(2)} damage per energy against a bullet's ${gun.toFixed(2)}`);
  const s = shoot('shield', [], { weapon: 'sniper' });
  assert.ok(s.dmg === 0 && s.spent > 35, `a sniper round is turned, for ${s.spent.toFixed(1)}`);
  // An anti-materiel round is more than the field can turn in one go: it pays the most it can and the round
  // comes on through, slowed.
  const a = shoot('shield', [], { weapon: 'amr' }), bare = shoot('none', [], { weapon: 'amr' });
  assert.ok(a.spent > 45 && a.dmg > 30 && a.dmg < bare.dmg * 0.6, `AMR: field paid ${a.spent.toFixed(1)}, ${a.dmg.toFixed(1)} of ${bare.dmg.toFixed(1)} got through`);
});

test('Fortress Field: a 3.2 m bubble that turns rounds aimed at anything inside it, for more per deflection', () => {
  const F = PARTS.shieldFortress.meta;
  assert.deepEqual([F.radius, F.price], [3.2, 1.3]);
  const hard = shoot('shieldHard'), fort = shoot('shieldFortress');
  assert.equal(fort.dmg, 0);
  const hit = fort.events.find((e) => e.t === 'shieldHit' && e.pid === 2);
  assert.ok(hit && Math.abs(hit.x - (8 - 3.2)) < 0.4, `turned at x = ${hit?.x.toFixed(2)}`);
  assert.ok(fort.spent > hard.spent * 1.4, `fortress paid ${fort.spent.toFixed(1)}, hardened ${hard.spent.toFixed(1)}`);
  // A third mech sheltering 2.4 m beside it is covered too; beside a hardened field it is not.
  const shelter = (module) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('hover', 'gun'), 0, 0);
    dummyAt(sim, 8, 0, lo('hover', 'none', 'none', module));
    sim.step();   // the field comes up into clear space first: it will not rise round someone already inside
    dummyAt(sim, 8, -2.4, DUMMY, 3);
    const a = Math.atan2(-2.4, 8);
    const events = drive(sim, mech, (i) => (i < 30 ? BTN.FIRE1 : 0), 60, [Math.cos(a), Math.sin(a)]);
    return total(hitsOn(events, 3));
  };
  const open = shelter('shieldHard'), covered = shelter('shieldFortress');
  assert.ok(open > 10 && covered === 0, `the neighbour took ${open.toFixed(1)} beside a hardened field, ${covered.toFixed(1)} inside the fortress`);
});

test('a field will not come up while anything is inside it, and rises once it is clear', () => {
  const sim = new Sim({ map: range });
  const d = dummyAt(sim, 8, 0, lo('hover', 'none', 'none', 'shieldFortress'));
  const other = dummyAt(sim, 8, -2.4, DUMMY, 3);
  const field = d.modules.find((m) => m.meta.family === 'shield');
  for (let i = 0; i < 5; i++) sim.step();
  assert.equal(field.up(), false, 'a mech inside: stays down');
  other.destroy();
  sim.step();
  assert.equal(field.up(), true, 'clear: up');
});

test('Mirror Field: rounds go back at whoever fired them; beams stop on it for half price', () => {
  const plain = shoot('shield', [], { n: 3 }), mirror = shoot('shieldMirror', [], { n: 3 });
  assert.equal(mirror.dmg, 0);
  assert.equal(plain.self, 0, 'a plain field throws rounds outwards; the shooter is untouched');
  assert.ok(mirror.self > 5, `the shooter took ${mirror.self.toFixed(1)} of its own rounds`);
  assert.ok(hitsOn(mirror.events, 1).every((e) => e.by === 2), 'credited to the mirror');
  // Energy weapons: half the field's price per point.
  const { sim, mech } = shielded('shieldMirror');
  drive(sim, mech, 0, 5);
  // (the kinetic hit first: an energy hit stuns the field)
  const e0 = mech.energy;
  sim.damage(mech.core, 10, 2, 'kinetic', 1, 0);
  assert.ok(Math.abs(e0 - mech.energy - 12) < 1e-9, 'everything else at the usual price');
  const e1 = mech.energy;
  assert.equal(sim.damage(mech.core, 20, 2, 'energy', 1, 0), 0);
  assert.ok(Math.abs(e1 - mech.energy - 20 * 1.2 * 0.5) < 1e-9, `paid ${(e1 - mech.energy).toFixed(2)}`);
  // A beam on it costs half what it costs a plain field.
  const beamed = (module) => shoot(module, [], { weapon: 'beam', y: 1.2, n: 30, ticks: 30 }).spent;
  const bp = beamed('shield'), bm = beamed('shieldMirror');
  assert.ok(bm > 1 && Math.abs(bm / bp - 0.5) < 0.1, `beam: ${bp.toFixed(1)} plain, ${bm.toFixed(1)} mirror`);
});

test('Riot Plate: only the arc facing the cursor deflects, for a fraction of the price', () => {
  assert.equal(PARTS.shieldRiot.meta.price, 0.45);
  const plain = shoot('shield');
  const front = shoot('shieldRiot', [], { dummyAim: [-1, 0] }), back = shoot('shieldRiot', [], { dummyAim: [1, 0] });
  assert.equal(front.dmg, 0, 'facing the gun: turned');
  assert.ok(front.spent > 0.5 && front.spent < plain.spent * 0.5, `riot paid ${front.spent.toFixed(1)}, a plain field ${plain.spent.toFixed(1)}`);
  assert.ok(back.dmg > 5 && back.spent === 0, `facing away: ${back.dmg.toFixed(1)} got through`);
  // The plate faces the cursor; beams stop on it only in its arc.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'beam'), 0, 0);
  const d = dummyAt(sim, 8, 1.2, lo('hover', 'none', 'none', 'shieldRiot'));
  d.input = { buttons: 0, aimX: -1, aimY: 0 };
  drive(sim, mech, 0, 40);
  const field = d.modules[0];
  assert.ok(Math.abs(Math.cos(field.plate.body.getAngle()) + 1) < 0.02, 'turned to the cursor');
  assert.ok(beamHit(sim, mech, 0, { range: 30 })?.shield);
  d.input = { buttons: 0, aimX: 0, aimY: 1 };
  drive(sim, mech, 0, 40);
  assert.ok(!beamHit(sim, mech, 0, { range: 30 })?.shield, 'turned away: the beam reaches the hull');
  // Blasts at the core and hits from behind come through absorb; from in front they are turned.
  const c = d.core.body.getPosition();
  d.energy = d.maxEnergy;
  assert.equal(d.absorb(10, 'energy', c.x, c.y + 1.6), 0);
  assert.equal(d.absorb(10, 'energy', c.x, c.y - 1.6), 10);
  // Predicted: the plate turns the same in the browser.
  const { server, client, sm, cm } = predictionPair(lo('hover', 'none', 'none', 'shieldRiot'), 0, 0);
  for (let i = 0; i < 120; i++) {
    const a = i / 20;
    sm.input = cm.input = { buttons: i === 50 ? BTN.SHIELD : 0, aimX: Math.cos(a), aimY: Math.sin(a) };
    server.step(); client.step();
    assert.ok(maxErr(sm, cm) < 0.02);
    assert.deepEqual(cm.getVars(), sm.getVars());
  }
});

test('Capacitive Field: part of each deflection comes back to the battery half a second later', () => {
  for (const module of ['shield', 'shieldHard', 'shieldRiot']) {
    const aim = module === 'shieldRiot' ? [-1, 0] : null;
    const plain = shoot(module, [], { dummyAim: aim }), cap = shoot(module, ['capacitive'], { dummyAim: aim });
    assert.equal(cap.dmg, 0);
    assert.ok(Math.abs(cap.spent - plain.spent * 0.6) < 0.05 * plain.spent + 0.01, `${module}: ${plain.spent.toFixed(2)} -> ${cap.spent.toFixed(2)}`);
  }
  // A moment later, not at once.
  const { sim, mech } = shielded('shield', ['capacitive']);
  drive(sim, mech, 0, 5);
  sim.damage(mech.core, 10, 2, 'kinetic');
  drive(sim, mech, 0, 1);
  const paid = mech.maxEnergy - mech.energy;
  assert.ok(Math.abs(paid - 12) < 1e-9);
  drive(sim, mech, 0, sec(0.5));
  assert.ok(Math.abs(mech.maxEnergy - mech.energy - 12 * 0.6) < 1e-9, `net ${(mech.maxEnergy - mech.energy).toFixed(2)}`);
});

test('Field Burst: overclock + the shield key throws everything near away, then the field is down for 4 s', () => {
  const { sim, mech, shield } = shielded('shield', ['burst']);
  const other = dummyAt(sim, 3, 0);
  const crate = sim.spawn('crate', { x: -2.5, y: 0 });
  const round = sim.spawn('bullet', { x: 4.5, y: -1, vx: -60, vy: 0, owner: 2, group: other.group });
  drive(sim, mech, 0, 1);
  assert.equal(shield.active(), true);
  const e0 = mech.energy;
  const ev = drive(sim, mech, BTN.SHIELD | BTN.OVERCLOCK, 1);
  assert.ok(ev.some((e) => e.t === 'pulse'));
  assert.equal(shield.active(), false);
  assert.ok(Math.abs(e0 - mech.energy - 15) < 1e-6);
  drive(sim, mech, 0, 5);
  assert.ok(other.core.body.getLinearVelocity().x > 5, `the mech was thrown at ${other.core.body.getLinearVelocity().x.toFixed(1)} m/s`);
  assert.ok(crate.gone || crate.body.getLinearVelocity().x < -5, 'the crate too');
  assert.ok(round.gone || (round.body.getLinearVelocity().x > 0 && round.owner === 1), 'the round turned round and is ours');
  assert.equal(mech.hp, mech.maxHp);
  // Down for 4 s whatever the battery or the key say, with the HUD bar draining over that time.
  assert.ok(shield.cooldown() > 0.95 && shield.cooldown() <= 1);
  drive(sim, mech, (i) => (i % 30 === 0 ? BTN.SHIELD : 0), sec(3.8));
  assert.equal(shield.active(), false);
  drive(sim, mech, 0, sec(0.3));
  assert.equal(shield.active(), true);
  // Without overclock the key toggles as ever; with the field down there is nothing to dump.
  drive(sim, mech, BTN.SHIELD, 1);
  assert.equal(shield.v[0], 1);
  // Predicted.
  const { server, client, sm, cm } = predictionPair(fit('hover', 'none', 'none', 'shield', { shield: ['burst'] }), 0, 0);
  for (let i = 0; i < 300; i++) {
    sm.input = cm.input = { buttons: i % 40 === 5 ? BTN.SHIELD | BTN.OVERCLOCK : 0, aimX: 1, aimY: 0 };
    server.step(); client.step();
    assert.deepEqual(cm.getVars(), sm.getVars(), `tick ${i}`);
  }
});

test('Spiked Field: deflected props and rounds leave faster', () => {
  const crateBack = (mods) => {
    const { sim, mech } = shielded('shield', mods);
    const crate = sim.spawn('crate', { x: 6, y: 0, vx: -14, vy: 0 });
    let vmax = -99;
    for (let i = 0; i < 40; i++) { drive(sim, mech, 0, 1); vmax = Math.max(vmax, crate.body.getLinearVelocity().x); }
    return vmax;
  };
  const a = crateBack([]), b = crateBack(['spiked']);
  assert.ok(b > a + 2.5, `the crate left at ${a.toFixed(1)} -> ${b.toFixed(1)} m/s`);
  const roundBack = (mods) => {
    const r = shoot('shield', mods, { ticks: 8 });
    return Math.max(...[...r.sim.ents.values()].filter((e) => e.kind.cat === 'proj' && !e.gone).map((e) => -e.body.getLinearVelocity().x));
  };
  const ra = roundBack([]), rb = roundBack(['spiked']);
  assert.ok(rb > ra * 1.3, `rounds came back at ${ra.toFixed(0)} -> ${rb.toFixed(0)} m/s`);
});
