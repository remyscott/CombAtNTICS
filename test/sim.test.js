// The simulation core: damage rules, kill credit, loadouts and the wire format.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { foundry } from '../shared/maps.js';
import { normalizeLoadout, randomLoadout, DEFAULT_LOADOUT, CATALOG, PARTS } from '../shared/parts/index.js';
import { MATERIALS } from '../shared/materials.js';
import { BUDGET } from '../shared/upgrades.js';
import { loadoutCost } from '../shared/parts/index.js';
import { encodeEntities, encodeEverything, encodeSnapshot, decodeSnapshot, sharedState, snapshotState, encodeInput, decodeInput } from '../shared/protocol.js';
import { BTN, FLAG } from '../shared/constants.js';
import { Game } from '../src/game/game.js';

const open = { id: 'open', solids: [{ t: 'poly', pts: [[-50, 20], [50, 20], [50, 22], [-50, 22]] }], bounds: { x0: -50, y0: -50, x1: 50, y1: 22, killY: 40 } };
const bare = { body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] };

test('loadouts are always made legal', () => {
  const def = normalizeLoadout(null);
  assert.deepEqual([def.body, def.material, def.modules, def.weapons], [DEFAULT_LOADOUT.body, DEFAULT_LOADOUT.material, DEFAULT_LOADOUT.modules, DEFAULT_LOADOUT.weapons]);
  assert.deepEqual(def.config, DEFAULT_LOADOUT.config);
  assert.equal(def.module, undefined, 'the old single-module field is gone from a normalized loadout');
  assert.deepEqual([def.reactor, def.battery], [DEFAULT_LOADOUT.reactor, DEFAULT_LOADOUT.battery]);
  assert.equal(def.power, undefined, 'a normalized loadout has no power settings');
  const l = normalizeLoadout({ body: 'sword', material: 'cheese', module: 'none', weapons: ['none', 'sword', 'x'], config: { dashAim: 'elbow', repairAt: 900, repairAuto: 0 } });
  assert.equal(l.body, DEFAULT_LOADOUT.body);
  assert.equal(l.material, 'steel');
  assert.deepEqual(l.modules, [], "the old `module: 'none'` means no modules");
  assert.deepEqual(l.weapons, ['sword', 'none']);
  assert.deepEqual(l.config, { dashAim: 'keys', swordAim: 'off', repairAuto: true, repairAt: 60, shieldAuto: true, shieldAt: 30 }, 'when repair and shield start is fixed');
  assert.equal(normalizeLoadout({ config: { dashAim: 'mouse' } }).config.dashAim, 'mouse', 'dashAim is still the player\'s');
  assert.equal(normalizeLoadout({ config: { swordAim: 'mouse' } }).config.swordAim, 'mouse', 'so is swordAim');
  // Parked parts (no longer in the registry) fall back like any unknown id.
  const parked = normalizeLoadout({ body: 'thruster', modules: ['dash', 'mines'], weapons: ['boltgun', 'gun'] });
  assert.deepEqual([parked.body, parked.modules, parked.weapons], [DEFAULT_LOADOUT.body, ['dash'], [DEFAULT_LOADOUT.weapons[0], 'gun']]);
  for (let i = 0; i < 200; i++) {
    const r = randomLoadout();
    assert.deepEqual(normalizeLoadout(r), r);
    assert.ok(PARTS[r.body] && MATERIALS[r.material]);
  }
  // Over budget gets trimmed from the top; old power settings are dropped.
  const greedy = normalizeLoadout({ ...DEFAULT_LOADOUT, body: 'hoverHO', modules: ['blinkDash', 'coreTungsten'], weapons: ['bigSword'], reactor: 'cesium', battery: 'supercap', power: { body: { cruise: 999 }, weapon0: { cruise: -5, over: 20 } } });
  assert.ok(loadoutCost(greedy) <= BUDGET, `cost ${loadoutCost(greedy)}`);
  assert.equal(loadoutCost(normalizeLoadout({ ...DEFAULT_LOADOUT, weapons: ['bigSword'], reactor: 'plutonium' })), 1 + 3 + 3);
  assert.equal(greedy.power, undefined);
  for (const list of Object.values(CATALOG).filter(Array.isArray)) for (const item of list) assert.ok((item.id || item.id === 0) && item.name && item.desc, JSON.stringify(item));
});

test('snapshots coded against the one before decode to what a full one would, for old hands and late joiners', () => {
  const sim = new Sim({ map: open });
  const mech = new Mech(sim, 3, DEFAULT_LOADOUT, 4, 5);
  const crate = sim.spawn('crate', { x: -7.25, y: 3.5, angle: 3.1, vx: 2, vy: -3, w: 9 });
  const server = sharedState(), early = snapshotState();
  let own = null, late = null, lateOwn = null, bytes = 0;
  const near = (e) => [e.id, ...[e.x, e.y, e.a, e.vx, e.vy, e.w].map((v) => Math.round(v * 1e4))];
  const flat = (s) => JSON.stringify([s.tick, s.ack, s.hp, s.vars, s.own.map(near), s.ents.map((e) => [e.id, e.x, e.y, e.a, e.vx, e.vy, e.w])]);
  for (let i = 1; i <= 120; i++) {
    mech.input = { buttons: i % 40 < 20 ? BTN.RIGHT : BTN.LEFT | BTN.JUMP, aimX: Math.cos(i / 9), aimY: Math.sin(i / 9) };
    sim.step();
    if (i === 40) mech.hp -= 7;
    // Someone connects part-way through: they are told everything once, then get the same bytes as everyone.
    if (i === 60) { late = snapshotState(); decodeSnapshot(encodeSnapshot(i, 0, null, encodeEverything([...sim.ents.values()], [mech], server)).frame.buffer, late); }
    const moving = [...sim.ents.values()].filter((e) => i < 80 || e !== crate);   // (the crate "falls asleep" at 80)
    const section = encodeEntities(moving, [mech], server);
    const sent = encodeSnapshot(i, i - 1, mech, section, own);
    own = sent.own; bytes += sent.frame.length;
    const got = decodeSnapshot(sent.frame.buffer, early);
    // What a snapshot with nothing before it says of the same moment.
    const want = decodeSnapshot(encodeSnapshot(i, i - 1, mech, encodeEntities(moving, [mech], sharedState())).frame.buffer, snapshotState());
    assert.equal(flat(got), flat(want), `tick ${i}`);
    // My own mech, to a twentieth of a millimetre.
    mech.ents.forEach((e, k) => { const p = e.body.getPosition(), o = got.own[k]; assert.ok(o.id === e.id && Math.abs(o.x - p.x) < 1e-4 && Math.abs(o.y - p.y) < 1e-4 && Math.abs(o.a - e.body.getAngle()) < 1e-4 && Math.abs(o.w - e.body.getAngularVelocity()) < 1e-3, `own piece ${k}, tick ${i}`); });
    if (late) {
      const mine = encodeSnapshot(i, i - 1, mech, section, lateOwn);
      lateOwn = mine.own;
      assert.equal(flat(decodeSnapshot(mine.frame.buffer, late)), flat(want), `late joiner, tick ${i}`);
    }
  }
  const status = early.mechs.get(3);
  assert.ok(status[0] < 255 && status[0] > 200, 'the hull the others see dropped with the hit');
  // (The fixed-width format this replaced: 23 bytes, 4 a var, 26 a piece of my mech, 14 a moving thing.)
  const was = 23 + 4 * mech.getVars().length + 26 * mech.ents.length + 14 * sim.ents.size;
  assert.ok(bytes / 120 < was / 2, `${(bytes / 120).toFixed(0)} bytes a snapshot, ${was} before`);
});

test('input and snapshot survive the wire', () => {
  const input = decodeInput(new Uint8Array(encodeInput(77, 0b110010001, -3.21, 12.5)));
  assert.deepEqual(input, { seq: 77, buttons: 0b110010001, aimX: -3.21, aimY: 12.5 });
  // Buttons are a u32: every bit survives, including the ones past the old u16 (reload, shield, repair).
  const all = Object.values(BTN).reduce((a, b) => a | b, 0);
  assert.ok(all > 0xffff);
  const frame = new Uint8Array(encodeInput(4e9, all, 1, -1));
  assert.equal(frame.byteLength, 13);
  assert.deepEqual(decodeInput(frame), { seq: 4e9, buttons: all, aimX: 1, aimY: -1 });
  assert.equal(decodeInput(frame.subarray(0, 11)), null, 'an old 11-byte input frame is rejected');
  const sim = new Sim({ map: open });
  const mech = new Mech(sim, 3, DEFAULT_LOADOUT, 4, 5);
  sim.spawn('crate', { x: -7.25, y: 3.5, angle: 1, vx: 2, vy: -3, w: 0.5 });
  const snap = decodeSnapshot(encodeSnapshot(1234, 99, mech, encodeEntities([...sim.ents.values()], [mech], sharedState())).frame.buffer, snapshotState());
  assert.equal(snap.tick, 1234);
  assert.equal(snap.ack, 99);
  assert.equal(snap.hp, mech.hp);
  assert.equal(snap.own.length, mech.ents.length);
  assert.equal(snap.vars.length, mech.getVars().length);
  assert.deepEqual(snap.mechs, [{ pid: 3, hp: 1, energy: 1, flags: 0, aim: 0 }]);
  // The flags byte carries Mech.flags(), and the aim byte where the mech points its weapons (here: straight down).
  const shielded = new Mech(sim, 4, normalizeLoadout({ body: 'hover', modules: ['shield'], weapons: ['none', 'none'] }), -4, 5);
  shielded.input = { buttons: 0, aimX: 0, aimY: 3 };
  sim.step();
  shielded.hp = shielded.maxHp / 2;
  const two = decodeSnapshot(encodeSnapshot(1235, 0, null, encodeEntities([], [mech, shielded], sharedState())).frame.buffer, snapshotState());
  assert.deepEqual(two.mechs.map((m) => [m.pid, m.flags]), [[3, 0], [4, FLAG.SHIELD]]);
  assert.ok(Math.abs(two.mechs[1].aim - Math.PI / 2) < 0.02, 'aim angle to within a 256th of a turn');
  assert.ok(Math.abs(two.mechs[1].hp - 0.5) < 0.01);
  assert.deepEqual([two.own.length, two.vars.length, two.ents.length], [0, 0, 0], 'a spectator snapshot has no own mech');
  const crate = snap.ents.at(-1);
  assert.deepEqual([crate.x, crate.y, crate.vx, crate.vy, crate.w], [-7.25, 3.5, 2, -3, 0.5]);
  assert.ok(Math.abs(crate.a - 1) < 1e-3);
});

test('damage respects spawn protection, materials and kill credit', () => {
  const sim = new Sim({ map: open });
  const a = new Mech(sim, 1, bare, 0, 0), b = new Mech(sim, 2, { ...bare, material: 'tungsten' }, 10, 0);
  const kills = [];
  sim.onKill = (mech, by) => kills.push([mech.pid, by]);
  b.invuln = 5;
  assert.equal(sim.damage(b.core, 10, 1), 0, 'protected');
  b.invuln = 0;
  assert.equal(sim.damage(b.core, 10, 1, 'kinetic'), 10 * MATERIALS.tungsten.taken.kinetic);
  // An unattributed death soon after being hit still goes to the last attacker.
  sim.damage(b.core, 1e6, 0, 'blast');
  assert.deepEqual(kills, [[2, 1]]);
  assert.ok(!sim.mechs.has(2) && b.core.gone);
  // Hurting yourself never counts as a kill for you.
  sim.damage(a.core, 1e6, 1);
  assert.deepEqual(kills[1], [1, 0]);
});

test('a prop thrown by a mech carries that mech\'s credit; barrels explode', () => {
  const sim = new Sim({ map: open });
  const victim = new Mech(sim, 2, bare, 0, 0);
  const barrel = sim.spawn('barrel', { x: 1.5, y: 0 });
  barrel.body.setGravityScale(0);
  barrel.owner = 7; barrel.ownerTick = sim.tick;
  const hp = victim.hp;
  sim.damage(barrel, 1000, 0);
  assert.ok(barrel.gone);
  assert.ok(victim.hp < hp, 'the blast reached the mech');
  assert.equal(victim.lastHitBy, 7);
  assert.ok(sim.events.some((e) => e.t === 'boom') && sim.events.some((e) => e.t === 'break'));
});

test('falling out of the arena kills', () => {
  const sim = new Sim({ map: { ...open, solids: [] } });
  const m = new Mech(sim, 1, { ...bare, body: 'hover' }, 0, 0);
  m.core.body.setGravityScale(1);
  let dead = false;
  sim.onKill = () => { dead = true; };
  for (let i = 0; i < 300 && !dead; i++) sim.step();
  assert.ok(dead);
});

test('a bot match runs, scores and stays finite', () => {
  const game = new Game({ bots: 6 });
  game.runEmpty = true;
  for (let i = 0; i < 60 * 40; i++) game.tick();
  assert.equal(game.players.size, 6);
  for (const ent of game.sim.ents.values()) {
    const p = ent.body.getPosition();
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${ent.kind.name} position`);
  }
  assert.ok(foundry.spawns.length >= 8);
});

test('a round hurts by its closing speed: the same anywhere on a hull, until it only grazes', () => {
  const shot = (kind, sy, deg, round = 'bullet', speed = 62, angle = 0) => {
    const sim = new Sim({ map: open });
    sim.world.setGravity({ x: 0, y: 0 });
    const t = sim.spawn(kind, { x: 0, y: 0, angle });
    const hp = t.hp, a = deg * Math.PI / 180;
    sim.spawn(round, { x: -3, y: sy, vx: speed * Math.cos(a), vy: speed * Math.sin(a), angle: a });
    for (let i = 0; i < 30; i++) sim.step();
    return hp - t.hp;
  };
  const head = shot('crateSteel', 0, 0);
  assert.ok(head > 10 && head < 13, `head-on bullet: ${head.toFixed(2)} (the tuning the impulse rule had)`);
  const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.05 * b, `${what}: ${a.toFixed(2)} vs ${b.toFixed(2)}`);
  near(shot('crateSteel', 0, 0, 'bullet', 62, 0.7), head, 'a face turned 40 degrees');
  // The barrel is an octagon: from its middle out to near its rim, every hit lands the same.
  const mid = shot('barrel', 0, 0);
  for (const off of [0.2, 0.35, 0.5]) near(shot('barrel', off, 0), mid, `barrel hit ${off} m off centre`);
  near(shot('crateSteel', 0, 0, 'sniperRound', 120, 0.7), shot('crateSteel', 0, 0, 'sniperRound', 120), 'sniper round, face turned 40 degrees');
  // Along a girder's top face: 30 degrees is a full hit, 12 a glancing one, 6 skips off.
  const graze = (deg) => shot('girder', -0.22 - 3 * Math.tan(deg * Math.PI / 180), deg);
  near(graze(30), head, 'a 30 degree hit');
  const g12 = graze(12);
  assert.ok(g12 > 0 && g12 < head / 2, `a 12 degree hit glances: ${g12.toFixed(2)}`);
  assert.equal(graze(6), 0, 'a 6 degree graze does nothing');
});

test('high-velocity rounds go on through a crate they break, slower by what breaking it took', () => {
  const shot = (round, data, crate = 'crate') => {
    const sim = new Sim({ map: open });
    sim.world.setGravity({ x: 0, y: 0 });
    const c = sim.spawn(crate, { x: 0, y: 0 });
    const r = sim.spawn(round, { x: -3, y: 0, vx: 120, vy: 0, data });
    for (let i = 0; i < 6; i++) sim.step();
    const v = r.gone ? null : r.body.getLinearVelocity();
    return { broke: c.gone, x: r.gone ? null : r.body.getPosition().x, vx: v?.x ?? 0, spent: !!r.data.spent };
  };
  const sniper = shot('sniperRound');
  assert.ok(sniper.broke, 'the sniper round breaks a wooden crate');
  assert.ok(!sniper.spent && sniper.x > 1 && sniper.vx > 20 && sniper.vx < 110, `and goes on through it: ${JSON.stringify(sniper)}`);
  const slug = shot('slug'), ap = shot('slug', { ap: 0.5 });
  assert.ok(slug.broke && slug.vx < 0, `a plain slug breaks the crate and bounces off it: ${JSON.stringify(slug)}`);
  assert.ok(ap.broke && !ap.spent && ap.x > 1, `an armour-piercing slug goes on through: ${JSON.stringify(ap)}`);
  const steel = shot('sniperRound', undefined, 'crateSteel');
  assert.ok(!steel.broke && steel.spent, `a crate it cannot break stops it: ${JSON.stringify(steel)}`);
  const plain = shot('bullet');
  assert.ok(plain.spent, 'an ordinary round is stopped');
});
