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
import { encodeEntities, encodeSnapshot, decodeSnapshot, encodeInput, decodeInput } from '../shared/protocol.js';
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
  assert.deepEqual(l.config, { dashAim: 'keys', repairAuto: true, repairAt: 60, shieldAuto: true, shieldAt: 30 }, 'when repair and shield start is fixed');
  assert.equal(normalizeLoadout({ config: { dashAim: 'mouse' } }).config.dashAim, 'mouse', 'dashAim is still the player\'s');
  // Parked parts (no longer in the registry) fall back like any unknown id.
  const parked = normalizeLoadout({ body: 'thruster', modules: ['dash', 'grapple'], weapons: ['boltgun', 'gun'] });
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
  const snap = decodeSnapshot(encodeSnapshot(1234, 99, mech, encodeEntities([...sim.ents.values()], [mech])).buffer);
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
  const two = decodeSnapshot(encodeSnapshot(1235, 0, null, encodeEntities([], [mech, shielded])).buffer);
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
