// The ballistic tree's mods (meta.mods on every gun) and its odd leaves: Akimbo, Dragon's Breath, the Buzzsaw
// Launcher and Railgun. Each is measured in the sim against the plain gun, and the plain gun is checked unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, OFFERS, normalizeLoadout, modsIn, loadoutCost } from '../shared/parts/index.js';
import { BTN, FLAG, GRAVITY, sec } from '../shared/constants.js';
import { KINDS } from '../shared/kinds.js';
import { BELT_SPIN, EMBER_CATCH_R, SAW_DMG, FLAME_DMG, flameRadius, ignite, FIRE_BURN, BURN_TAIL, BURN_STACK, windOf, WIND, WIND_FROM, WIND_FULL } from '../shared/parts/weapons/guns.js';
import { CHARGE, CHARGE_COST } from '../shared/parts/weapons/railgun.js';

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A range with a wall at x = 12, 8 m high.
const walled = { ...range, id: 'walled', solids: [...range.solids, R(12, 12, 13, 20)] };
// A mech's loadout, with mods on its first weapon; the budget is lifted so nothing is trimmed. The mods are fitted
// after normalizing, so the parked ones (no longer offered, still in the part's code) stay on.
const lo = (body, weapon = 'none', mods = [], material = 'steel', modules = []) => {
  const l = normalizeLoadout({ body, material, modules, weapons: [weapon, 'none'] }, 99);
  l.mods = { ...l.mods, weapon0: mods };
  return l;
};
const DUMMY = lo('hover');

const rounds = (sim) => [...sim.ents.values()].filter((e) => e.kind.cat === 'proj' && !e.gone);

// A hover with one weapon at (0, y) of a range. It floats, so nothing moves it but the weapon.
function armed(weapon, mods = [], { map = range, y = 0, x = 0, body = 'hover' } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, lo(body, weapon, mods), x, y);
  sim.spawned.length = 0;
  return { sim, mech, gun: mech.parts.find((p) => p.slot === 'weapon') };
}
// A hover that floats where it is put and cannot die.
function dummyAt(sim, x, y = 0, loadout = DUMMY) {
  const d = new Mech(sim, 2, loadout, x, y);
  d.hp = 1e9;
  return d;
}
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
const shots = (events) => events.filter((e) => e.t === 'shot');
function centreOfMass(mech) {
  let vx = 0, vy = 0, m = 0;
  for (const e of mech.ents) { const v = e.body.getLinearVelocity(), em = e.body.getMass(); vx += v.x * em; vy += v.y * em; m += em; }
  return { vx: vx / m, vy: vy / m };
}
// One shot at a dummy `dist` m away; what landed on it.
function oneShot(weapon, mods = [], { dist = 8, target = DUMMY, ticks = 30, aim } = {}) {
  const { sim, mech } = armed(weapon, mods);
  const d = dummyAt(sim, dist, 0, target);
  const events = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), ticks, aim);
  return { events, hits: hitsOn(events), d, sim, mech };
}
// Fire for `ticks` with the trigger held; shot ticks, reload count.
function burst(weapon, mods, ticks) {
  const { sim, mech, gun } = armed(weapon, mods);
  // (Held in place: the recoil of twenty seconds of fire would otherwise carry it out of the range.)
  const events = [];
  for (let i = 0; i < ticks; i++) {
    events.push(...drive(sim, mech, BTN.FIRE1, 1));
    for (const e of mech.ents) { e.body.setLinearVelocity({ x: 0, y: 0 }); e.body.setAngularVelocity(0); }
  }
  return { at: shots(events).map((e) => e.tick), reloads: events.filter((e) => e.t === 'reload').length, gun, events };
}

// ---- the list ----------------------------------------------------------------------------------------------------

test('gun mods: every gun offers the ones the table gives it; a build fits any number and pays for each', () => {
  const ids = OFFERS.gun;
  const all = ['extMag', 'fastReload', 'beltFed', 'apRounds', 'incendiary', 'ricochet', 'explosiveTips', 'recoilBooster', 'suppressor'];
  for (const P of Object.values(PARTS).filter((p) => p.meta.class === 'ballistic')) {
    const listed = CATALOG.weapons.find((w) => w.id === P.meta.id).mods.map((m) => m.id);
    assert.deepEqual(listed, OFFERS[P.meta.id].filter((id) => P.meta.mods.some((m) => m.id === id)), `${P.meta.id}: the offered ones, in the table's order`);
    for (const m of P.meta.mods) assert.ok(m.name && m.desc && (m.cost === 1 || m.cost === 2), `${P.meta.id}: ${m.id} costs ${m.cost}`);
  }
  for (const id of ['shotgun', 'sawedOff', 'ultraShotgun', 'ultraUltraShotgun']) assert.ok(!PARTS[id].meta.mods.some((m) => m.id === 'explosiveTips'), id);
  for (const id of ['cannon', 'amr', 'railgun', 'howitzer']) assert.ok(!PARTS[id].meta.mods.some((m) => m.id === 'extMag'), id);
  // A build keeps the offered ones and pays a point for each; the parked ones are stripped.
  const l = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['gun', 'none'], mods: { weapon0: all } }, 99);
  assert.deepEqual(l.mods.weapon0, ids);
  assert.deepEqual(modsIn(l, 'weapon0').map((m) => m.id), ids);
  const plain = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['gun', 'none'] }, 99);
  assert.equal(loadoutCost(l), loadoutCost(plain) + ids.length);
});

// ---- the plain gun is unchanged ------------------------------------------------------------------------------------

test('gun mods: without any, a gun fires its plain rounds exactly as before', () => {
  const { sim, mech, gun } = armed('gun');
  assert.deepEqual(gun.gun, PARTS.gun.meta.gun);
  const events = drive(sim, mech, BTN.FIRE1, 1);
  const [r] = rounds(sim);
  assert.equal(r.kind.name, 'bullet');
  assert.deepEqual(r.data, {});
  assert.equal(r.body.getFixtureList().getRestitution(), KINDS.bullet.restitution);
  assert.deepEqual(Object.keys(shots(events)[0]).sort(), ['late', 'own', 'pid', 't', 'tick', 'w', 'x', 'y']);
});

// ---- magazine mods ---------------------------------------------------------------------------------------------------

test('Extended Magazine: half as many rounds again', () => {
  for (const [id, n] of [['gun', 12], ['smg', 45], ['shotgun', 6], ['sniper', 6]]) {
    const { gun } = armed(id, ['extMag']);
    assert.equal(gun.ammo().max, n, id);
    const b = burst(id, ['extMag'], n * sec(PARTS[id].meta.gun.rate) + 5);
    assert.equal(b.at.length, n, `${id}: ${b.at.length} shots before the reload`);
    assert.equal(b.reloads, 1);
  }
  assert.equal(armed('gun').gun.ammo().max, 8);
});

test('Fast Reload: two thirds of the time', () => {
  for (const id of ['gun', 'smg', 'shotgun', 'heavy', 'sniper', 'cannon']) {
    const time = (mods) => {
      const { sim, mech } = armed(id, mods);
      const ev = drive(sim, mech, BTN.FIRE1, 600);
      const a = ev.find((e) => e.t === 'reload').tick, b = ev.find((e) => e.t === 'reloaded').tick;
      return b - a;
    };
    const plain = time([]), fast = time(['fastReload']);
    assert.equal(plain, sec(PARTS[id].meta.gun.reload), id);
    assert.ok(Math.abs(fast - plain * 2 / 3) <= 1, `${id}: ${fast} ticks against ${plain}`);
  }
});

test('Belt Feed: never reloads, spins up after a pause, and keeps up a little more fire than a magazine', () => {
  for (const id of ['gun', 'smg', 'shotgun', 'heavy', 'sniper', 'cannon']) {
    const g = PARTS[id].meta.gun, T = 1200;
    const plain = burst(id, [], T), belt = burst(id, ['beltFed'], T);
    assert.ok(plain.reloads > 0, id);
    assert.equal(belt.reloads, 0, `${id}: a belt never reloads`);
    assert.ok(belt.at.every((t, i, a) => i === 0 || t - a[i - 1] === a[1] - a[0]), `${id}: an even stream`);
    assert.equal(belt.at[0], BELT_SPIN, `${id}: first round after the spin-up`);
    assert.equal(plain.at[0], 1);
    const gain = belt.at.length / plain.at.length;
    assert.ok(gain > 1.1 && gain < 1.4, `${id}: ${belt.at.length} rounds in 20 s against ${plain.at.length} (x${gain.toFixed(2)})`);
    assert.ok(belt.gun.ammo().n === g.mag && belt.gun.ammo().reload === 0, `${id}: the belt shows full`);
  }
  // A pause spins it down: a short one costs a little spin-up, a long one all of it.
  const { sim, mech } = armed('smg', ['beltFed']);
  drive(sim, mech, BTN.FIRE1, 60);
  drive(sim, mech, 0, 4);
  const short = shots(drive(sim, mech, BTN.FIRE1, 12))[0].tick - sim.tick + 12;
  drive(sim, mech, 0, 60);
  const long = shots(drive(sim, mech, BTN.FIRE1, 40))[0].tick - sim.tick + 40;
  assert.ok(short <= 6 && long === BELT_SPIN, `after a short pause it fired on tick ${short}, after a long one on tick ${long}`);
});

// ---- ammunition mods -------------------------------------------------------------------------------------------------

test('AP Rounds: armour stops half as much; steel is no different; a deflector field pays more', () => {
  const titanium = lo('hover', 'none', [], 'titanium');
  for (const id of ['gun', 'heavy', 'sniper']) {
    const steel = total(oneShot(id).hits), steelAP = total(oneShot(id, ['apRounds']).hits);
    assert.ok(Math.abs(steelAP - steel) < 0.01 * steel, `${id} into steel: ${steelAP.toFixed(1)} vs ${steel.toFixed(1)}`);
    const w = total(oneShot(id, [], { target: titanium }).hits), wAP = total(oneShot(id, ['apRounds'], { target: titanium }).hits);
    // Titanium takes 0.9 of kinetic damage; through it, an AP round lands 0.95.
    assert.ok(Math.abs(wAP / w - 0.95 / 0.9) < 0.02, `${id} into titanium: ${wAP.toFixed(1)} vs ${w.toFixed(1)}`);
    assert.ok(wAP > w, `${id}: AP goes further into titanium`);
  }
  // A shielded target: the field turns both rounds, the AP one for 60% more energy.
  const cost = (mods) => {
    const { sim, mech } = armed('gun', mods);
    const d = dummyAt(sim, 8, 0, lo('hover', 'none', [], 'steel', ['shield']));
    d.regen = 0; d.modules[0].hold = 0;
    const e0 = d.energy;
    const hits = hitsOn(drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 30));
    return { paid: e0 - d.energy, hits: total(hits) };
  };
  const plain = cost([]), ap = cost(['apRounds']);
  assert.ok(plain.paid > 1 && plain.hits === 0 && ap.hits === 0, JSON.stringify({ plain, ap }));
  assert.ok(Math.abs(ap.paid / plain.paid - 1.6) < 0.05, `the field paid ${ap.paid.toFixed(2)} for an AP round, ${plain.paid.toFixed(2)} for a plain one`);
});

test('Incendiary Rounds: a third of each hit lands as energy, then the hull burns', () => {
  const plain = oneShot('heavy', [], { ticks: 160 }), inc = oneShot('heavy', ['incendiary'], { ticks: 160 });
  const direct = plain.hits[0].d;
  const at = inc.hits[0].tick, first = inc.hits.filter((h) => h.tick === at), later = inc.hits.filter((h) => h.tick > at);
  assert.deepEqual(first.map((h) => h.k).sort(), ['energy', 'kinetic']);
  const energy = first.find((h) => h.k === 'energy').d, kinetic = first.find((h) => h.k === 'kinetic').d;
  assert.ok(Math.abs(energy / (energy + kinetic) - 0.35) < 0.01, `${energy.toFixed(1)} of ${(energy + kinetic).toFixed(1)} as energy`);
  assert.ok(Math.abs(energy + kinetic - direct) < direct * 0.05, `the hit itself: ${(energy + kinetic).toFixed(1)} against ${direct.toFixed(1)}`);
  // The burn: energy, in pulses, two fifths of the hit, dying down.
  assert.ok(later.length >= 5 && later.every((h) => h.k === 'energy' && h.by === 1), `${later.length} burn pulses`);
  const span = (later.at(-1).tick - at) / 60, burn = total(later);
  assert.ok(span > 0.8 && span < 2.5, `burned for ${span.toFixed(2)} s`);
  assert.ok(Math.abs(burn / (energy + kinetic) - FIRE_BURN) < 0.02, `burned for ${burn.toFixed(1)}`);
  assert.equal(plain.hits.length, 1);
  // The burn marker rides on the target and goes when it is done.
  const marks = [...inc.sim.ents.values()].filter((e) => e.kind.name === 'burn');
  assert.equal(marks.length, 0, 'the burn is gone');
  // Gold (energy 0.7, kinetic 1.15) shrugs some of the heat off: the incendiary round gains less on it than on steel.
  const gold = lo('hover', 'none', [], 'gold');
  const a = total(oneShot('heavy', [], { target: gold, ticks: 160 }).hits), b = total(oneShot('heavy', ['incendiary'], { target: gold, ticks: 160 }).hits);
  const onSteel = total(inc.hits) / total(plain.hits);
  assert.ok(b / a < onSteel * 0.9, `into gold: ${b.toFixed(1)} against ${a.toFixed(1)}; on steel ${onSteel.toFixed(2)} times`);
});

test('Ricochet Rounds: a round bounces off the arena once, still fast, then is spent as usual', () => {
  const bounce = (mods) => {
    const { sim, mech } = armed('gun', mods, { y: 16 });
    drive(sim, mech, 0, 40, [1, 1]);
    drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 1, [1, 1]);
    const [r] = rounds(sim);
    const v0 = r.body.getLinearVelocity().length();
    let off = -1, speed = 0, at = null;
    for (let i = 0; i < 40; i++) {
      const vy = r.body.getLinearVelocity().y;
      drive(sim, mech, 0, 1, [1, 1]);
      if (off < 0 && vy > 0 && r.body.getLinearVelocity().y < 0) { off = i; speed = r.body.getLinearVelocity().length(); }
      if (off >= 0 && i === off + 6) at = { x: r.body.getPosition().x, y: r.body.getPosition().y };
    }
    return { r, v0, speed, at };
  };
  const plain = bounce([]), ric = bounce(['ricochet']);
  assert.ok(plain.speed < plain.v0 * 0.45, `plain: off the floor at ${plain.speed.toFixed(1)}`);
  assert.ok(ric.speed > ric.v0 * 0.65 && ric.speed > plain.speed * 1.5, `ricochet: off the floor at ${ric.speed.toFixed(1)} of ${ric.v0.toFixed(1)}`);
  assert.equal(ric.r.data.bounce, 0, 'one bounce used');
  // The ricochet hurts: a target placed where it goes after the bounce takes a real hit.
  const { sim, mech } = armed('gun', ['ricochet'], { y: 16 });
  drive(sim, mech, 0, 40, [1, 1]);
  dummyAt(sim, ric.at.x, ric.at.y);
  const hits = hitsOn(drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 40, [1, 1]));
  assert.ok(total(hits) > 5, `the ricochet did ${total(hits).toFixed(1)} at ${ric.at.x.toFixed(1)}, ${ric.at.y.toFixed(1)}`);
});

test('Explosive Tips: a small burst where it lands, for less direct damage; it reaches round a corner', () => {
  const plain = oneShot('heavy'), tip = oneShot('heavy', ['explosiveTips']);
  const kin = total(tip.hits.filter((h) => h.k === 'kinetic')), blast = total(tip.hits.filter((h) => h.k === 'blast'));
  assert.ok(Math.abs(kin / total(plain.hits) - 0.6) < 0.05, `direct ${kin.toFixed(1)} against ${total(plain.hits).toFixed(1)}`);
  assert.ok(blast > 2, `blast ${blast.toFixed(1)}`);
  assert.equal(tip.events.filter((e) => e.t === 'boom').length, 1);
  assert.equal(plain.events.filter((e) => e.t === 'boom').length, 0);
  // A cannon shell straight down into the floor beside a target: the burst still reaches it.
  const miss = (mods) => {
    const { sim, mech } = armed('cannon', mods, { y: 16 });
    drive(sim, mech, 0, 60, [0, 4]);
    dummyAt(sim, 1.7, 19.1);
    return hitsOn(drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 60, [0, 4]));
  };
  const a = miss([]), b = miss(['explosiveTips']);
  assert.ok(a.length === 0 && total(b) > 4 && b.every((h) => h.k === 'blast'), `a shell into the floor beside it: ${total(b).toFixed(1)} with tips, ${total(a).toFixed(1)} without`);
});

test('Recoil Booster: three times the kick, the same damage', () => {
  for (const id of ['gun', 'shotgun', 'sawedOff', 'cannon']) {
    const kick = (mods) => {
      const { sim, mech } = armed(id, mods);
      drive(sim, mech, 0, 1);
      const v0 = centreOfMass(mech).vx;
      drive(sim, mech, BTN.FIRE1, 1);
      return centreOfMass(mech).vx - v0;
    };
    const plain = kick([]), boosted = kick(['recoilBooster']);
    assert.ok(Math.abs(boosted / plain - 3) < 0.1, `${id}: ${boosted.toFixed(2)} m/s against ${plain.toFixed(2)}`);
  }
  const a = total(oneShot('heavy').hits), b = total(oneShot('heavy', ['recoilBooster']).hits);
  assert.ok(Math.abs(a - b) < a * 0.15, `damage ${b.toFixed(1)} against ${a.toFixed(1)}`);
  // A sawed-off pointed at the floor throws a walker into the air.
  const jump = (mods) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('walker', 'sawedOff', mods), 0, 18.8);
    drive(sim, mech, 0, 60, [0, 4]);
    const y0 = mech.y;
    drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 1, [0, 4]);
    let top = y0;
    for (let i = 0; i < 60; i++) { drive(sim, mech, 0, 1, [0, 4]); top = Math.min(top, mech.y); }
    return y0 - top;
  };
  const lift = jump([]), boostedLift = jump(['recoilBooster']);
  assert.ok(boostedLift > 1 && boostedLift > lift * 3, `a sawed-off into the floor lifts it ${boostedLift.toFixed(2)} m (${lift.toFixed(2)} m without)`);
});

test('Suppressor: the shot is marked quiet, rounds have no tracer, and leave a little slower', () => {
  const plain = armed('sniper'), quiet = armed('sniper', ['suppressor']);
  const ep = drive(plain.sim, plain.mech, BTN.FIRE1, 1), eq = drive(quiet.sim, quiet.mech, BTN.FIRE1, 1);
  assert.equal(shots(ep)[0].quiet, undefined);
  assert.equal(shots(eq)[0].quiet, 1);
  const [rp] = rounds(plain.sim), [rq] = rounds(quiet.sim);
  assert.ok(KINDS[rp.kind.name].tracer && !rq.kind.tracer && !rq.kind.glow, rq.kind.name);
  assert.equal(rq.kind.name, 'sniperRoundQuiet');
  const sp = rp.body.getLinearVelocity().length(), sq = rq.body.getLinearVelocity().length();
  assert.ok(Math.abs(sq / sp - 0.92) < 0.01, `${sq.toFixed(1)} against ${sp.toFixed(1)} m/s`);
  // It hurts as a round does (a little less for the speed).
  const a = total(oneShot('sniper').hits), b = total(oneShot('sniper', ['suppressor']).hits);
  assert.ok(b > a * 0.8 && b < a, `${b.toFixed(1)} against ${a.toFixed(1)}`);
});

test('gun mods: the server and the shooter\'s prediction agree with every mod fitted', () => {
  const builds = [['smg', ['beltFed', 'recoilBooster', 'suppressor', 'incendiary', 'ricochet']], ['gun', ['extMag', 'fastReload', 'apRounds', 'explosiveTips']],
    ['akimbo', ['extMag']], ['dragonsBreath', ['beltFed']], ['buzzsaw', ['fastReload', 'suppressor']], ['railgun', ['fastReload', 'recoilBooster']]];
  for (const [id, mods] of builds) {
    const l = lo('hover', id, mods);
    const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
    const sm = new Mech(server, 1, l, 0, 0), cm = new Mech(client, 1, l, 0, 0, sm.ids);
    let fired = 0;
    for (let i = 0; i < 400; i++) {
      const b = (i % 90 < 60 ? BTN.FIRE1 : 0) | (i % 130 === 70 ? BTN.RELOAD : 0) | (i % 50 < 10 ? BTN.LEFT : 0);
      sm.input = cm.input = { buttons: b, aimX: Math.cos(i * 0.02) * 9, aimY: Math.sin(i * 0.02) * 9 };
      server.step(); client.step();
      fired += shots(server.events).length;
      assert.deepEqual(client.events.filter((e) => e.own).map((e) => e.t), server.events.filter((e) => e.own && e.pid === 1).map((e) => e.t), `${id} tick ${i}`);
      server.events.length = client.events.length = 0;
      assert.deepEqual(cm.getVars(), sm.getVars(), `${id}: vars differ at tick ${i}`);
      assert.equal(client.ents.size, cm.ents.length, `${id}: the prediction spawned something`);
    }
    assert.ok(fired >= 2, `${id}: fired ${fired} times`);
  }
});

// ---- leaves ------------------------------------------------------------------------------------------------------------

test('Akimbo: two SMGs in turn: twice the rate, a wider spray, the stick gone twice as fast', () => {
  const smg = burst('smg', [], 60), ak = burst('akimbo', [], 60);
  const rate = (b) => (b.at.length - 1) / ((b.at.at(-1) - b.at[0]) / 60);
  assert.ok(Math.abs(rate(ak) / rate(smg) - 2) < 0.1, `${rate(ak).toFixed(1)} rounds a second against ${rate(smg).toFixed(1)}`);
  const gaps = ak.at.slice(1, 8).map((t, i) => t - ak.at[i]);
  assert.deepEqual([...new Set(gaps)].sort(), [2, 3], `gaps ${gaps}`);
  // Fifty rounds: empty in two seconds (the SMG empties its thirty in two and a half).
  const full = burst('akimbo', [], 200);
  const reload = full.events.find((e) => e.t === 'reload').tick;
  assert.ok(reload > 115 && reload < 130, `empty after ${reload} ticks`);
  assert.equal(full.at.filter((t) => t < reload).length, 50);
  // The barrels alternate sides of the aim line; the spray is wider.
  const { sim, mech } = armed('akimbo');
  drive(sim, mech, 0, 30);
  const spread = (id) => {
    const s = armed(id); drive(s.sim, s.mech, BTN.FIRE1, 60);
    const angs = rounds(s.sim).filter((r) => !r.data.spent).map((r) => Math.atan2(r.body.getLinearVelocity().y, r.body.getLinearVelocity().x));
    return Math.max(...angs) - Math.min(...angs);
  };
  assert.ok(PARTS.akimbo.meta.gun.jitter > PARTS.smg.meta.gun.jitter * 1.3);
  assert.ok(spread('akimbo') > spread('smg') * 1.08, `spray ${spread('akimbo').toFixed(3)} against ${spread('smg').toFixed(3)} rad`);
  const muzzles = shots(drive(sim, mech, BTN.FIRE1, 6)).map((e) => e.y);
  assert.ok(Math.abs(muzzles[0] - muzzles[1]) > 0.2, `muzzles at ${muzzles.map((y) => y.toFixed(2))}`);
});

test('Dragon\'s Breath: short-range burning pellets: all heat, then a burn', () => {
  const near = oneShot('dragonsBreath', [], { dist: 3, ticks: 160 }), far = oneShot('dragonsBreath', [], { dist: 12, ticks: 160 });
  const at = near.hits[0].tick, direct = near.hits.filter((h) => h.tick <= at + 2), later = near.hits.filter((h) => h.tick > at + 2);
  assert.ok(near.hits.every((h) => h.k === 'energy'), 'all of it energy');
  assert.ok(total(direct) > 20, `${direct.length} pellets for ${total(direct).toFixed(1)} at 3 m`);
  // The burn: half of what landed, more for every ember that caught round it, and up to twice that for pellets
  // landing on a fire.
  assert.ok(total(later) / total(direct) > 0.5 && total(later) / total(direct) < 2, `burned for ${total(later).toFixed(1)} after ${total(direct).toFixed(1)}`);
  assert.ok(total(far.hits) < total(near.hits) / 10, `at 12 m: ${total(far.hits).toFixed(1)}, a sliver of what it does at 3 m`);
  // A shotgun's pellets still carry there.
  assert.ok(total(oneShot('shotgun', [], { dist: 12 }).hits) > 0);
  // Gold hulls (energy x0.7) shrug some of it off. Compared pellet for pellet: the heavier hull is shoved differently, so
  // a different number land at once.
  const gold = lo('hover', 'none', [], 'gold');
  const mean = (hs) => total(hs) / hs.length;
  const goldHits = oneShot('dragonsBreath', [], { dist: 3, target: gold, ticks: 160 }).hits, goldAt = goldHits[0].tick;
  const goldDirect = goldHits.filter((h) => h.tick <= goldAt + 2);
  assert.ok(mean(goldDirect) < mean(direct) * 0.85, `gold ${mean(goldDirect).toFixed(1)} a pellet against steel ${mean(direct).toFixed(1)}`);
});

test('Dragon\'s Breath: where an ember lands the fire catches, setting a mech nearby burning that it never touched', () => {
  const { sim, mech } = armed('dragonsBreath', [], { x: -20 });
  // Clear of the pellet's path, within reach of where it strikes the floor.
  const d = dummyAt(sim, 1.5, 18.5);
  sim.spawn('emberPellet', { x: 0, y: 19.2, angle: Math.PI / 2, vx: 0, vy: 30, owner: 1, data: { fire: 1, burn: 0.5 } });
  const hits = hitsOn(drive(sim, mech, 0, 150));
  assert.ok(hits.length > 0 && hits.every((h) => h.k === 'energy'), `${hits.length} burn ticks`);
  assert.ok(d.lastHitBy === 1, 'credited to the shooter');
  // Out of reach: nothing.
  const far = armed('dragonsBreath', [], { x: -20 });
  dummyAt(far.sim, EMBER_CATCH_R + 1.5, 18.5);
  far.sim.spawn('emberPellet', { x: 0, y: 19.2, angle: Math.PI / 2, vx: 0, vy: 30, owner: 1, data: { fire: 1, burn: 0.5 } });
  assert.equal(hitsOn(drive(far.sim, far.mech, 0, 150)).length, 0);
});

const puffsIn = (sim) => rounds(sim).filter((e) => e.kind.name === 'flamePuff');
const burnOn = (sim) => [...sim.ents.values()].find((e) => e.kind.name === 'burn' && !e.gone);

test('Flamethrower: a straight jet of fire that sears what it washes over and leaves it burning', () => {
  const { sim, mech } = armed('napalm');
  const d = dummyAt(sim, 5, 0);
  const events = drive(sim, mech, (i) => (i < 30 ? BTN.FIRE1 : 0), 260);
  assert.ok(shots(events).length >= 9 && shots(events).length <= 11, `${shots(events).length} puffs in half a second`);
  const hits = hitsOn(events);
  assert.ok(hits.length > 0 && hits.every((h) => h.k === 'energy'), 'all of it heat');
  assert.ok(hits.filter((h) => h.d === FLAME_DMG).length <= shots(events).length, 'each puff sears it once');
  assert.ok(hits.filter((h) => h.d === FLAME_DMG).length >= 8, 'nearly every puff lands');
  assert.ok(hits.some((h) => h.tick > 30 + 120), 'still burning two seconds after');
  assert.equal(d.lastHitBy, 1);
  // It flies flat, and billows: wider at the end of its life than at the nozzle.
  const s = armed('napalm');
  drive(s.sim, s.mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 30);
  const p = puffsIn(s.sim)[0].body.getPosition();
  assert.ok(p.x > 8 && Math.abs(p.y) < 1, `at ${p.x.toFixed(1)}, ${p.y.toFixed(1)} after half a second`);
  assert.ok(flameRadius(1) > flameRadius(0) * 3);
  // All burnt out soon after the trigger lets go.
  drive(s.sim, s.mech, 0, 30);
  assert.equal(puffsIn(s.sim).length, 0);
});

test('Flamethrower: the jet is wide, goes through one mech to the next, stops at walls and burns crates', () => {
  // Two in line, the second hit as the first; one off to the side of the line, inside the flame's width there.
  const { sim, mech } = armed('napalm');
  const hit = new Set();
  const a = dummyAt(sim, 4, 0), b = new Mech(sim, 3, lo('hover', 'none'), 7.5, 1.6);
  for (const e of drive(sim, mech, BTN.FIRE1, 60)) if (e.t === 'hit') hit.add(e.pid);
  assert.ok(hit.has(a.pid) && hit.has(b.pid), [...hit].join());
  assert.ok(!hit.has(1), 'never its own mech');
  // The wall at x = 12: nothing on its far side burns.
  const w = armed('napalm', [], { map: walled, y: 15, x: 8 });
  dummyAt(w.sim, 14.5, 15);
  assert.equal(hitsOn(drive(w.sim, w.mech, BTN.FIRE1, 60)).length, 0, 'through a wall');
  const c = armed('napalm');
  const crate = c.sim.spawn('crate', { x: 4, y: 0 });
  drive(c.sim, c.mech, BTN.FIRE1, 20);
  assert.ok(crate.gone || crate.hp < crate.maxHp, 'the crate burns');
});

test('Burning: a bigger fire burns harder and longer, dies down, and fuel on a fire counts for more', () => {
  const burnt = (amounts, ticks = 600) => {
    const { sim, mech } = armed('gun', [], { x: -20 });
    const d = dummyAt(sim, 0, 0);
    for (const a of amounts) ignite(sim, d, a, 1);
    const hits = hitsOn(drive(sim, mech, 0, ticks));
    assert.equal(burnOn(sim), undefined, 'out in the end');
    return { total: total(hits), secs: hits.at(-1).tick / 60, hits: hits.map((h) => h.d) };
  };
  const small = burnt([10]), big = burnt([60]);
  assert.ok(Math.abs(small.total - 10) < 0.01 && Math.abs(big.total - 60) < 0.01, 'all of it is paid out');
  assert.ok(small.secs > 1 && small.secs < 1.8, `10 burns for ${small.secs.toFixed(2)} s`);
  assert.ok(big.secs > small.secs * 2, `60 burns for ${big.secs.toFixed(2)} s`);
  assert.ok(big.hits[0] > small.hits[0] * 2, 'and harder');
  for (let i = 1; i < big.hits.length; i++) assert.ok(big.hits[i] < big.hits[i - 1], 'each pulse weaker than the last');
  // The steady part: near the end a pulse still does about BURN_TAIL / 6.
  assert.ok(big.hits.at(-2) > BURN_TAIL / 6, `${big.hits.at(-2).toFixed(2)} a pulse at the end`);
  const fed = burnt([10, 10, 10, 10, 10, 10]);
  assert.ok(fed.total > big.total * 1.2 && fed.total < big.total * (1 + BURN_STACK), `six tens burn for ${fed.total.toFixed(1)}`);
});

test('Burning: moving fast blows the fire out, the faster the sooner', () => {
  const burnAt = (speed) => {
    const { sim, mech } = armed('gun', [], { x: -20 });
    const d = dummyAt(sim, speed ? -70 : 0, 0);
    ignite(sim, d, 60, 1);
    const hits = [];
    for (let i = 0; i < 420; i++) {
      // Held at its speed, up and down the range.
      for (const e of d.ents) { e.body.setPosition({ x: e.body.getPosition().x, y: 0 }); e.body.setLinearVelocity({ x: (Math.floor(i / 120) % 2 ? -1 : 1) * speed, y: 0 }); }
      hits.push(...hitsOn(drive(sim, mech, 0, 1)));
    }
    assert.equal(burnOn(sim), undefined, 'out');
    return { dmg: total(hits), secs: hits.at(-1).tick / 60 };
  };
  const still = burnAt(0), slow = burnAt(WIND_FROM - 1), run = burnAt(10), nitro = burnAt(18), flat = burnAt(WIND_FULL);
  const all = { still, slow, run, nitro, flat }, said = JSON.stringify(all);
  assert.ok(Math.abs(still.dmg - 60) < 0.1 && Math.abs(slow.dmg - 60) < 0.1, `all of it at a stroll: ${said}`);
  assert.ok(run.dmg < 55 && run.dmg > 40, `a run helps a little: ${said}`);
  assert.ok(nitro.dmg < run.dmg * 0.8 && flat.dmg < nitro.dmg, `speed helps more: ${said}`);
  assert.ok(flat.dmg < 30 && flat.dmg > 12 && flat.secs < still.secs * 0.6, `flat out takes under half, sooner: ${said}`);
  assert.ok(windOf(0) === 0 && windOf(WIND_FROM) === 0 && windOf(500) === WIND);
});

test('Buzzsaw Launcher: a saw blade cuts for its damage, and banks off a wall onto a mech behind the shooter', () => {
  const direct = oneShot('buzzsaw', [], { dist: 8 }).hits;
  assert.ok(direct.length >= 1 && direct[0].d === SAW_DMG && direct[0].k === 'kinetic', `${direct.map((h) => h.d)}`);
  // The wall at x = 12 throws it back the way it came, falling: under its own mech, up off the floor and onto the dummy behind.
  const { sim, mech } = armed('buzzsaw', [], { map: walled, y: 15 });
  dummyAt(sim, -4, 18.4);
  const hits = hitsOn(drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 120));
  assert.ok(hits.length >= 1, 'banked onto the dummy');
});

test('Buzzsaw Launcher: after a cut the blade turns for the nearest other enemy; a blade held up turns it away as a bounce', () => {
  // Two dummies: one in the line of fire, one 6 m above it, out of the line. The first cut sends the blade on to the second.
  const { sim, mech, gun } = armed('buzzsaw');
  dummyAt(sim, 8, 0); new Mech(sim, 3, DUMMY, 8, -6).hp = 1e9;
  const events = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 90);
  assert.ok(hitsOn(events, 2).length >= 1 && hitsOn(events, 3).length >= 1, `cut ${hitsOn(events, 2).length} then ${hitsOn(events, 3).length}`);
  // A blade held up: the saw glances off, still flying, one bounce counted.
  const r = armed('buzzsaw'), blade = dummyAt(r.sim, 8, 0, lo('hover', 'sword'));
  const saw = r.gun.launch({ x: 0, y: 0, angle: 0, vx: 30, vy: 0 });
  saw.kind.hit(r.sim, saw, blade.parts.find((p) => p.slot === 'weapon').ent || blade.ents.find((e) => !e.kind.vital), { x: 7, y: 0 });
  assert.ok(!saw.gone && saw.data.bounces === 1, `deflected: gone ${saw.gone}, bounces ${saw.data.bounces}`);
  assert.ok(gun && mech);
});

test('Buzzsaw Launcher: a blade falls at full gravity, and the sights know it', () => {
  const { sim, mech, gun } = armed('buzzsaw', [], { y: -30 });
  const saw = gun.launch({ x: 0, y: -40, angle: 0, vx: 34, vy: 0 });
  drive(sim, mech, 0, 30);
  const v = saw.body.getLinearVelocity();
  assert.ok(Math.abs(v.y - GRAVITY * 0.5) < 0.5 && Math.abs(v.x - 34) < 0.1, `half a second on: ${v.x}, ${v.y}`);
  assert.equal(gun.flight().gravity, GRAVITY);
});

test('Railgun: charges on energy, then four slugs that go through the first thing they hit', () => {
  const { sim, mech, gun } = armed('railgun');
  mech.regen = 0;
  const e0 = mech.energy;
  const events = drive(sim, mech, BTN.FIRE1, CHARGE + 2);
  const shot = shots(events);
  assert.equal(shot.length, 1);
  assert.equal(shot[0].tick, CHARGE, `fired on tick ${shot[0].tick}`);
  assert.ok(Math.abs(e0 - mech.energy - CHARGE_COST) < 0.01, `the charge took ${(e0 - mech.energy).toFixed(1)}`);
  assert.ok(events.some((e) => e.t === 'charge'));
  assert.equal(rounds(sim).length, 4, 'four slugs a shot');
  // Down the barrel in a narrow fan: spaced along the barrel, each within a degree and a half of its axis, and not
  // all on the same line.
  const xs = rounds(sim).map((e) => e.body.getPosition().x).sort((a, b) => a - b);
  const angs = rounds(sim).map((e) => { const v = e.body.getLinearVelocity(); return Math.atan2(v.y, v.x); });
  for (const e of rounds(sim)) { const v = e.body.getLinearVelocity(); assert.ok(Math.abs(Math.atan2(v.y, v.x)) < 0.026 && v.x > 100, 'close to the axis ' + v.x + ' ' + v.y); assert.ok(Math.abs(e.body.getPosition().y - rounds(sim)[0].body.getPosition().y) < 0.3); }
  assert.ok(Math.max(...angs) - Math.min(...angs) > 0.015, `a fan of ${(Math.max(...angs) - Math.min(...angs)).toFixed(4)} rad`);
  for (let i = 1; i < 4; i++) assert.ok(xs[i] - xs[i - 1] > 0.6, `slugs ${xs[i] - xs[i - 1]} m apart`);
  const [r] = rounds(sim);
  assert.ok(r.body.getLinearVelocity().length() > 119, 'very fast');
  assert.ok(r.body.getMass() > 0.1, 'and heavy');
  // While charging the CHARGE flag is up; letting go throws the charge away.
  const s2 = armed('railgun');
  drive(s2.sim, s2.mech, BTN.FIRE1, Math.round(CHARGE * 0.4));
  assert.ok(s2.mech.flags() & FLAG.CHARGE);
  assert.ok(s2.gun.charge() > 0.3 && s2.gun.charge() < 0.5);
  const let_go = drive(s2.sim, s2.mech, 0, 30);
  assert.equal(shots(let_go).length, 0);
  assert.equal(s2.gun.charge(), 0);
  // An empty battery stalls it.
  const s3 = armed('railgun');
  s3.mech.regen = 0; s3.mech.energy = 0;
  assert.equal(shots(drive(s3.sim, s3.mech, BTN.FIRE1, 120)).length, 0);
  // Through one mech and into a second behind it, four slugs hurting the first three and a half to five times as hard as one anti-materiel round (the shove on the target is held back until the last slug lands, so none lands on a target the one before has moved).
  const t = armed('railgun');
  const d1 = new Mech(t.sim, 2, DUMMY, 8, 0), d2 = new Mech(t.sim, 3, DUMMY, 16, 0);
  d1.hp = d2.hp = 1e9;
  const ev = drive(t.sim, t.mech, (i) => (i < CHARGE ? BTN.FIRE1 : 0), CHARGE + 33);
  const first = total(hitsOn(ev, 2)), second = total(hitsOn(ev, 3));
  const amr = total(oneShot('amr').hits);
  assert.ok(first > amr * 3.5 && first < amr * 5.5, `first ${first.toFixed(1)}, an AMR round ${amr.toFixed(1)}`);
  assert.ok(second > first * 0.5, `second ${second.toFixed(1)}`);
  // An AMR round stops in the first.
  const u = armed('amr');
  const u1 = new Mech(u.sim, 2, DUMMY, 8, 0), u2 = new Mech(u.sim, 3, DUMMY, 16, 0);
  u1.hp = u2.hp = 1e9;
  const uev = drive(u.sim, u.mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 60);
  assert.ok(total(hitsOn(uev, 3)) < second * 0.3, `an AMR round did ${total(hitsOn(uev, 3)).toFixed(1)} to the second`);
});

test('Railgun: kicks the shooter back several times harder than a sniper, and shoves what it hits', () => {
  const back = (w, n) => { const { sim, mech } = armed(w); let peak = 0; for (let i = 0; i < n; i++) { mech.input = { buttons: BTN.FIRE1, aimX: 1, aimY: 0 }; sim.step(); sim.events.length = 0; peak = Math.min(peak, centreOfMass(mech).vx); } return -peak; };
  const rail = back('railgun', CHARGE + 10), sniper = back('sniper', 40);   // (each long enough for one shot)
  assert.ok(rail > sniper * 2.5, `railgun ${rail.toFixed(1)} m/s, sniper ${sniper.toFixed(1)} m/s`);
  const t = armed('railgun'), d = dummyAt(t.sim, 8);
  drive(t.sim, t.mech, (i) => (i < CHARGE ? BTN.FIRE1 : 0), CHARGE + 13);
  assert.ok(centreOfMass(d).vx > 40 && centreOfMass(d).vx < 65, `the target went ${centreOfMass(d).vx.toFixed(1)} m/s`);
});

test('Recoil: the shotguns and the big guns throw the shooter; the Sawed-Off is a movement tool', () => {
  // Speed change of a standard hover from one shot.
  const kick = (w) => {
    const { sim, mech } = armed(w);
    drive(sim, mech, 0, 5);
    const v0 = centreOfMass(mech).vx;
    let dv = 0;
    for (let i = 0; i < 100 && !dv; i++) { const ev = drive(sim, mech, BTN.FIRE1, 1); if (shots(ev).length) dv = centreOfMass(mech).vx - v0; }
    return -dv;
  };
  const gun = kick('gun'), sawed = kick('sawedOff');
  assert.ok(sawed > gun * 6 && sawed > 8, `a Sawed-Off shot throws a hover back ${sawed.toFixed(1)} m/s, a Gun shot ${gun.toFixed(1)}`);
  for (const [id, min] of [['shotgun', 3], ['ultraShotgun', 6], ['ultraUltraShotgun', 9], ['heavy', 2.8], ['cannon', 6], ['howitzer', 6], ['sniper', 2.5], ['amr', 4.5]]) {
    const k = kick(id);
    assert.ok(k > min && k < min * 2.2, `${id}: ${k.toFixed(1)} m/s`);
  }
  assert.ok(kick('smg') < 0.6 && kick('minigun') < 0.6 && kick('vulcan') < 0.6, 'the small automatics stay gentle');
});

test('Railgun: a volley whose last slug misses does not save its shove up for the next volley', () => {
  // The dummy's speed after a whole volley, with `short` volleys at it before that whose last slug never arrives.
  const shoved = (short) => {
    const { sim, mech } = armed('railgun'), target = dummyAt(sim, 9), all = [...mech.ents, ...target.ents], at = all.map((e) => ({ ...e.body.getPosition() }));
    let speed = 0;
    for (let n = 0; n <= short; n++) {
      mech.energy = mech.maxEnergy;
      all.forEach((e, i) => { e.body.setTransform(at[i], 0); e.body.setLinearVelocity({ x: 0, y: 0 }); e.body.setAngularVelocity(0); });
      let fired = false;
      for (let i = 0; i < 400; i++) {
        drive(sim, mech, fired ? 0 : BTN.FIRE1, 1);
        const slugs = rounds(sim);
        if (slugs.length && !fired) { fired = true; i = 380; if (n < short) sim.despawn(slugs.find((s) => s.data.last)); }
      }
      assert.ok(fired, 'the rail fired');
      speed = target.core.body.getLinearVelocity().x;
      drive(sim, mech, 0, sec(2.5));
    }
    return speed;
  };
  const once = shoved(0), after = shoved(3);
  assert.ok(once > 5, `a volley throws it at ${once.toFixed(1)} m/s`);
  assert.ok(Math.abs(after - once) < once * 0.15, `${after.toFixed(1)} m/s after three short volleys, ${once.toFixed(1)} without`);
});

test('a fire goes out with the mech it was on: a new one with the same pilot does not start alight', () => {
  const { sim } = armed('heavy'), old = dummyAt(sim, 9);
  ignite(sim, old, 40, 1);
  drive(sim, sim.mechs.get(1), 0, 5);
  assert.ok(burnOn(sim), 'the old one burns');
  old.destroy();   // (the sandbox swaps a build for another between two ticks: Game._swap)
  const next = dummyAt(sim, 9);
  const events = drive(sim, sim.mechs.get(1), 0, 60);
  assert.equal(hitsOn(events).length, 0, 'nothing burns the new one');
  assert.ok(!burnOn(sim), 'the fire is gone');
  ignite(sim, next, 10, 1);
  assert.ok(burnOn(sim), 'and it can be set alight itself');
});
