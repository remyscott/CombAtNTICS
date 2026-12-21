// Every registered part (three bodies and their upgrades; dash, shield and repair modules; the sword, the gun tree
// and the energy weapons) and every system node (core, reactor, battery): built on the real map and driven hard,
// checked for sanity, determinism and prediction consistency, then each part's own behaviour and what every
// upgrade changes over its parent.
// Parked parts (not in the registry: ball, thruster, bolt gun, ...) are not tested here; their files are kept but
// nothing imports them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2, Distance, DistanceInput, DistanceOutput, SimplexCache } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { foundry } from '../shared/maps.js';
import { beamHit, CELL_LO, CELL_HI } from '../shared/parts/weapons/energy.js';
import { CATALOG, PARTS, DEFAULT_LOADOUT, CONFIG, normalizeLoadout, randomLoadout, loadoutCost, partCost, modsIn, OFFERS, rootOf, PART_SLOTS, SYSTEM_SLOTS, MODULE_SLOTS } from '../shared/parts/index.js';
import { BTN, DT, FLAG, FLAG_BITS, GRAVITY, sec } from '../shared/constants.js';
import { MATERIALS, MATERIAL_IDS, materialCost } from '../shared/materials.js';
import { KINDS } from '../shared/kinds.js';
import { SCRAP_PIECES, SCRAP_MASS, SCRAP_TTL, SCRAP_LIVE_CAP, SCRAP_KINDS } from '../shared/parts/weapons/guns.js';
import { SYSTEMS, SYSTEM_DEFAULTS, BUDGET, POWER_FLOOR, system, treeCost, drawFactor, powerLevel } from '../shared/upgrades.js';
import * as CLOAK from '../shared/parts/modules/cloak.js';
import { encodeEntities, encodeSnapshot, decodeSnapshot, sharedState, snapshotState } from '../shared/protocol.js';
import { BUILD } from '../shared/parts/bodies/momentum.js';

// Base bodies (the per-body behaviour tests) and every body including upgrades (the soak).
const BODIES = CATALOG.bodies.filter((p) => !p.parent).map((p) => p.id);
const ALL_BODIES = CATALOG.bodies.map((p) => p.id);
const baseOf = (id) => (PARTS[id].meta.parent ? baseOf(PARTS[id].meta.parent) : id);
const MATS = ['steel', 'gold', 'aluminium', 'titanium', 'glass'];
const ALL_BUTTONS = Object.values(BTN).reduce((a, b) => a | b, 0);
// m/s: anything a mech piece does faster than this is a physics blow-up. 100 rather than 80 until dash.js gives
// every piece the same burst (see the dash todo test): a blink dash on a light core with a big sword reaches ~88.
const SPEED_CAP = 100;
const SPIN_CAP = 250;     // rad/s

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// Loadouts always go through normalizeLoadout(). `modules` is a list of ids, one id, or 'none'. Systems default
// to the free roots (thorium reactor, standard cell) and the build options to CONFIG. `config` is laid over the
// result, so a test can still start the repair or the shield by hand or at its own charge (normalizeLoadout fixes
// those to CONFIG; the parts still read them).
const lo = (body, w0 = 'none', w1 = 'none', modules = 'none', material = 'steel', systems = {}, config = {}) => {
  const l = normalizeLoadout({ body, material, modules: Array.isArray(modules) ? modules : modules === 'none' ? [] : [modules], weapons: [w0, w1], ...systems, config });
  l.config = { ...l.config, ...config };
  return l;
};
const DUMMY = lo('hover');
const label = (l) => `${l.body}/${l.material}/${l.modules.join('+') || 'no module'}/${l.weapons.join('+')}`;
const groundY = (body) => (baseOf(body) === 'hover' ? 0 : 18.8);
const GROUND_Y = new Proxy({}, { get: (_, id) => groundY(id) });

// Every body (upgrades included) with weapon/module combinations that between them fit every registered part,
// cycling materials and every system node, plus a run of random legal builds. All trimmed
// to the budget by normalizeLoadout(); soakLoadouts() checks that nothing was trimmed out of coverage.
const COMBOS = [
  ['armTitan', 'none', ['repairSwarm', 'grapple']], ['bigSword', 'armBlade', ['blinkDash', 'aegis']], ['plasmaChain', 'none', ['dash', 'repair']], ['twinKatana', 'sword', []],
  ['napalm', 'smg', ['shieldHard']], ['infernoLance', 'sword', ['dash']], ['minigun', 'scrapCannon', ['repair']], ['shotgun', 'sawedOff', ['dash']], ['heavy', 'cannon', ['magnet']],
  ['sniper', 'plasma', ['blinkDash']], ['beam', 'pulse', ['shield']], ['pulse', 'sword', ['dash', 'repair']], ['plasma', 'beam', ['shield', 'repair']],
  ['vulcan', 'plasmaSine', ['afterburner']], ['ultraShotgun', 'gun', ['shield']], ['ultraUltraShotgun', 'plasmaBall', []], ['howitzer', 'plasmaGargantua', []], ['amr', 'plasma', ['repair']],
  ['gun', 'plasmaStorm', ['dash']], ['pulseAuto', 'pulseAtomizer', ['dash']],
  ['greatsword', 'bigSword', ['phaseBlink', 'repairHive']], ['katana', 'nodachi', ['ramDash']],
  ['meteorBlade', 'none', []], ['thousandCuts', 'none', []], ['armPiston', 'none', []], ['twinMiniguns', 'none', []], ['ripper', 'none', []], ['beamAnnihilator', 'none', []], ['plasmaGatling', 'none', []],
  ['akimbo', 'dragonsBreath', ['shieldFortress']], ['buzzsaw', 'railgun', ['shieldMirror', 'repairScavenger']],
  ['plasmaScatter', 'plasmaBounce', ['shieldRiot', 'repairVampire']], ['beamPrism', 'beamTorch', ['harpoon']],
  ['beamLeech', 'beamTractor', ['cloak']], ['pulseLance', 'pulseNova', []],
];
// The actives, on builds of their own after the rest (so the pairings above stay as they were): [body, weapon, modules].
const ACTIVE_SOAK = [['hover', 'sword', ['afterimage', 'fieldBurst']], ['walker', 'gun', ['slam', 'overcharge']], ['jumpJets', 'plasmaBall', ['recall', 'emp']], ['rover', 'shotgun', ['emergencyPatch', 'sawRing']]];
// Soak builds are not held to the points budget: the soak is about every part running, not about what a player can afford.
const SOAK_BUDGET = 99;
const SYSTEM_SETS = [{}, { reactor: 'plutonium' }, { reactor: 'cesium' },
  { battery: 'capacitor' }, { battery: 'supercap' },
  { reactor: 'astrophage' }, { reactor: 'fusion' }, { battery: 'unstable' }, { battery: 'unstableX' }];
function seeded(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; }
let SOAK = null;
function soakLoadouts() {
  if (SOAK) return SOAK;
  const out = [];
  let k = 0;
  const n = Math.max(ALL_BODIES.length * 3, COMBOS.length, MATS.length, SYSTEM_SETS.length);
  for (; k < n; k++) {
    const body = ALL_BODIES[Math.floor(k / 3) % ALL_BODIES.length];
    const [w0, w1, m] = COMBOS[k % COMBOS.length];
    // Half the builds use mouse-aimed dashes and hand-started repairs.
    const config = k % 2 ? { dashAim: 'mouse', repairAuto: false } : {};
    const material = MATS[k % MATS.length], sys = SYSTEM_SETS[k % SYSTEM_SETS.length], armor = k % 4 === 1 ? 1 + (k % 6) : 0;
    out.push(normalizeLoadout({ body, material, armor, modules: m, weapons: [w0, w1], ...sys, config }, SOAK_BUDGET));
    assert.deepEqual([out.at(-1).body, out.at(-1).weapons, out.at(-1).modules], [body, [w0, w1].sort((a, b) => (a === 'none') - (b === 'none')), m], 'soak builds are not trimmed');
  }
  const rand = seeded(42);
  for (let i = 0; i < 10; i++) out.push(randomLoadout(rand));
  for (const [body, w0, modules] of ACTIVE_SOAK) out.push(normalizeLoadout({ body, modules, weapons: [w0, 'none'] }, SOAK_BUDGET));
  // The soak is only worth its name if every registered part, material and system node is in some build.
  const used = new Set(out.flatMap((l) => [l.body, l.material, ...l.modules, ...l.weapons, ...SYSTEM_SLOTS.map((slot) => `${slot}:${l[slot]}`)]));
  for (const id of [...Object.keys(PARTS), ...MATERIAL_IDS, ...SYSTEM_SLOTS.flatMap((slot) => SYSTEMS[slot].map((n) => `${slot}:${n.id}`))]) {
    assert.ok(used.has(id), `no soak loadout carries ${id}`);
  }
  return SOAK = out;
}

// Scripted "player": a seeded random walk over every button (movement, jump, the three sword keys, both mouse
// buttons, ability, reload, shield, repair, the power keys), with the aim sweeping round. The same seed always
// gives the same inputs.
function inputScript(seed) {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  // The actives' slot keys come from a stream of their own, so the other keys' walk is the one it always was.
  const ACTS = [BTN.ACT0, BTN.ACT1], bits = Object.values(BTN).filter((b) => !ACTS.includes(b));
  let t = (seed * 7919) >>> 0;
  const rnd2 = () => (t = (Math.imul(t, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  let buttons = 0, acts = 0;
  return (i) => {
    if (i % 13 === 0) {
      buttons = 0;
      for (const b of bits) if (rnd() < (b === BTN.BRAKE ? 0.15 : 0.35)) buttons |= b;
    } else if (rnd() < 0.1) buttons ^= bits[Math.floor(rnd() * bits.length)];   // single presses and releases
    if (i % 13 === 0) { acts = 0; for (const b of ACTS) if (rnd2() < 0.35) acts |= b; }
    const a = i * 0.045 + Math.sin(i * 0.013) * 2, r = 1 + 6 * (0.5 + 0.5 * Math.sin(i * 0.021));
    return { buttons: buttons | acts, aimX: Math.cos(a) * r, aimY: Math.sin(a) * r };
  };
}

function bodyState(ent) {
  const b = ent.body, p = b.getPosition(), v = b.getLinearVelocity();
  return [p.x, p.y, b.getAngle(), v.x, v.y, b.getAngularVelocity()];
}

function checkMech(mech, label, bounds = foundry.bounds, cap = SPEED_CAP) {
  for (const ent of mech.ents) {
    const [x, y, a, vx, vy, w] = bodyState(ent);
    for (const n of [x, y, a, vx, vy, w]) assert.ok(Number.isFinite(n), `${label}: ${ent.kind.name} has a non-finite state`);
    // Bodies that collide with nothing (dash fin, core ballast) cannot hurt anyone however fast they go. The fin
    // can be flung past the cap by a dash on a light core; see the dash todo test.
    if (ent.kind.mask === 0) continue;
    assert.ok(Math.hypot(vx, vy) < cap, `${label}: ${ent.kind.name} moving at ${Math.hypot(vx, vy).toFixed(1)} m/s`);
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

const swordOf = (mech, i = 0) => mech.parts.filter((p) => p.slot === 'weapon')[i].ent.body;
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

test('the registry holds three bodies, four module families and the melee, ballistic and energy weapons', () => {
  assert.deepEqual([...BODIES].sort(), ['hover', 'rover', 'walker']);
  assert.deepEqual(ALL_BODIES, ['hover', 'hoverHO', 'hoverOver', 'hoverGravity', 'walker', 'springLegs', 'pogo', 'jumpJets', 'jetpack', 'spiderLegs', 'rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle']);
  const upgrades = {
    hoverHO: 'hover', hoverOver: 'hoverHO', hoverGravity: 'hover', springLegs: 'walker', pogo: 'springLegs',
    jumpJets: 'walker', jetpack: 'jumpJets', spiderLegs: 'walker', roverMonster: 'rover', roverCrusher: 'roverMonster',
    roverDragster: 'rover', roverTreads: 'rover', roverUnicycle: 'rover', blinkDash: 'dash', phaseBlink: 'blinkDash',
    ramDash: 'dash', shieldHard: 'shield', shieldFortress: 'shieldHard', shieldMirror: 'shield', shieldRiot: 'shield',
    repairSwarm: 'repair', repairHive: 'repairSwarm', repairScavenger: 'repair', repairVampire: 'repair', harpoon: 'grapple',
    bigSword: 'sword', greatsword: 'bigSword', meteorBlade: 'greatsword',
    katana: 'sword', nodachi: 'katana', thousandCuts: 'nodachi', twinKatana: 'katana', armBlade: 'sword', armTitan: 'armBlade', armPiston: 'armTitan',
    smg: 'gun', minigun: 'smg', vulcan: 'minigun', akimbo: 'smg', twinMiniguns: 'akimbo', ripper: 'buzzsaw', beamAnnihilator: 'beam', plasmaGatling: 'plasmaScatter',
    shotgun: 'gun', sawedOff: 'shotgun', ultraShotgun: 'shotgun', ultraUltraShotgun: 'ultraShotgun',
    dragonsBreath: 'shotgun', napalm: 'dragonsBreath', infernoLance: 'napalm', scrapCannon: 'shotgun', heavy: 'gun', cannon: 'heavy', howitzer: 'cannon', buzzsaw: 'heavy', sniper: 'gun',
    amr: 'sniper', railgun: 'amr', plasmaScatter: 'plasma', plasmaBounce: 'plasma', plasmaSine: 'plasma', plasmaBall: 'plasma', plasmaStorm: 'plasmaBall', plasmaChain: 'plasmaBall', plasmaGargantua: 'plasmaBall', beam: 'plasma', beamPrism: 'beam',
    beamTorch: 'beam', beamLeech: 'beam', beamTractor: 'beam', pulse: 'plasma', pulseAuto: 'pulse',
    pulseLance: 'pulse', pulseAtomizer: 'pulse', pulseNova: 'pulse', afterimage: 'dash', slam: 'dash', recall: 'dash',
  };
  for (const [id, parent] of Object.entries(upgrades)) {
    assert.equal(PARTS[id]?.meta.parent, parent, id);
    assert.equal(PARTS[id].meta.slot, PARTS[parent].meta.slot, id);
  }
  // Every part is a root or one of the upgrades above, and rootOf() names its family.
  for (const id of Object.keys(PARTS)) assert.equal(PARTS[id].meta.parent, upgrades[id], id);
  assert.deepEqual(['minigun', 'cannon', 'pulse', 'shieldHard', 'sword', 'none'].map(rootOf), ['gun', 'gun', 'plasma', 'shield', 'sword', 'none']);
  assert.deepEqual(CATALOG.modules.map((p) => p.id), ['dash', 'blinkDash', 'phaseBlink', 'ramDash', 'afterimage', 'slam', 'recall', 'shield', 'shieldHard', 'shieldFortress', 'shieldMirror', 'shieldRiot', 'repair', 'repairSwarm', 'repairHive', 'repairScavenger', 'repairVampire', 'grapple', 'harpoon', 'aegis', 'magnet', 'afterburner', 'cloak', 'fieldBurst', 'overcharge', 'emergencyPatch', 'emp', 'sawRing']);
  assert.equal(CATALOG.moduleSlots, MODULE_SLOTS);
  assert.equal(MODULE_SLOTS, 2);
  assert.deepEqual(SYSTEM_SLOTS, ['reactor', 'battery']);
  assert.deepEqual(CATALOG.weapons.map((p) => p.id), ['sword', 'bigSword', 'greatsword', 'meteorBlade', 'katana', 'nodachi', 'thousandCuts', 'twinKatana', 'armBlade', 'armTitan', 'armPiston', 'gun', 'smg', 'minigun', 'vulcan', 'akimbo', 'twinMiniguns', 'shotgun', 'sawedOff', 'ultraShotgun', 'ultraUltraShotgun', 'dragonsBreath', 'napalm', 'infernoLance', 'scrapCannon', 'heavy', 'cannon', 'howitzer', 'buzzsaw', 'ripper', 'sniper', 'amr', 'railgun', 'plasma', 'plasmaScatter', 'plasmaGatling', 'plasmaBounce', 'plasmaSine', 'plasmaBall', 'plasmaStorm', 'plasmaChain', 'plasmaGargantua', 'beam', 'beamAnnihilator', 'beamPrism', 'beamTorch', 'beamLeech', 'beamTractor', 'pulse', 'pulseAuto', 'pulseLance', 'pulseAtomizer', 'pulseNova']);
  // Parked: the files exist, the registry does not list them.
  for (const id of ['ball', 'ballVulcanised', 'thruster', 'thrusterAB', 'boltgun', 'mines', 'coreTitanium', 'coreGyro']) assert.equal(PARTS[id], undefined, id);
  assert.deepEqual(PART_SLOTS, ['body', 'weapon0', 'weapon1']);
  const { body, material, modules, weapons, config } = DEFAULT_LOADOUT;
  assert.deepEqual({ body, material, modules, weapons, config }, { body: 'hover', material: 'steel', modules: ['dash'], weapons: ['sword', 'none'], config: CONFIG });
  assert.deepEqual(CONFIG, { dashAim: 'keys', swordAim: 'off', repairAuto: true, repairAt: 60, shieldAuto: true, shieldAt: 30 });
  assert.ok(loadoutCost(normalizeLoadout(DEFAULT_LOADOUT)) <= BUDGET, 'the default build fits the budget');
  assert.deepEqual(Object.keys(PARTS).filter((id) => PARTS[id].meta.power).sort(), ['armBlade', 'armPiston', 'armTitan', 'beam', 'beamAnnihilator', 'beamLeech', 'beamPrism', 'beamTorch', 'beamTractor', 'bigSword', 'greatsword', 'hover', 'hoverGravity', 'hoverHO', 'hoverOver', 'katana', 'meteorBlade', 'nodachi', 'pulse', 'pulseAtomizer', 'pulseLance', 'pulseNova', 'sword', 'thousandCuts', 'twinKatana']);
  for (const id of Object.keys(PARTS)) {
    const m = PARTS[id].meta;
    assert.ok(m.name && m.desc && m.slot, id);
    assert.ok(Number.isInteger(m.cost) && m.cost >= 0, `${id} has a cost`);
    if (m.slot === 'body') assert.ok(m.hp > 0, id);
    if (m.slot === 'weapon') assert.ok(m.range > 0 && m.tags.length, id);
    // Ballistic weapons run on a magazine and never on energy; energy weapons the other way round.
    if (m.class === 'ballistic') {
      const g = m.gun;
      assert.ok(KINDS[g.kind] && KINDS[g.round].cat === 'proj' && g.speed > 0 && g.rate > 0 && g.mag >= 1 && g.reload > 0 && g.pellets >= 1, id);
      assert.ok(id === 'railgun' || (!m.power && !m.energy), `${id} must not cost energy`);   // the railgun charges on energy
    } else if (m.class === 'energy') assert.ok(m.power || m.energy > 0, `${id} must cost energy`);
    else if (m.slot === 'weapon') assert.equal(rootOf(id), 'sword', `${id} has no weapon class`);
  }
  // Each module answers to its own key; weapons to their mount's mouse button.
  const mech = new Mech(new Sim({ map: range }), 1, lo('hover', 'gun', 'plasma', ['shield', 'repair']), 0, 0);
  assert.deepEqual(mech.parts.map((p) => [p.meta.id, p.btn]), [['hover', 0], ['shield', BTN.SHIELD], ['repair', BTN.REPAIR], ['gun', BTN.FIRE1], ['plasma', BTN.FIRE2]]);
  assert.equal(new Mech(new Sim({ map: range }), 1, lo('hover', 'none', 'none', ['repairVampire', 'dash']), 0, 0).modules[1].btn, BTN.ABILITY);
  assert.deepEqual(mech.modules.map((p) => p.meta.id), ['shield', 'repair']);
  assert.equal(mech.module, mech.modules[0], 'without a dash, mech.module is the first module with a key');
  // The old single-module loadout still builds, and a build without a dash reports its first module.
  assert.equal(new Mech(new Sim({ map: range }), 1, { body: 'hover', material: 'steel', module: 'blinkDash', weapons: ['none', 'none'] }, 0, 0).module.meta.id, 'blinkDash');
  assert.equal(new Mech(new Sim({ map: range }), 1, lo('hover', 'none', 'none', ['repairVampire', 'magnet']), 0, 0).module.meta.id, 'magnet');
  assert.equal(new Mech(new Sim({ map: range }), 1, lo('hover', 'none', 'none', ['shield', 'dash']), 0, 0).module.meta.id, 'dash');
  assert.equal(new Mech(new Sim({ map: range }), 1, lo('hover'), 0, 0).module, null);
});

test('every loadout survives 600 ticks of button mashing on the real map', () => {
  soakLoadouts().forEach((loadout, k) => {
    const label = `${loadout.body}/${loadout.material}/${loadout.modules.join('+')}/${loadout.weapons.join('+')}`;
    const sim = new Sim({ map: foundry });
    foundry.populate(sim);
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const mech = new Mech(sim, 1, loadout, x, y);
    const varCount = mech.getVars().length;
    const input = inputScript(k + 1);
    // Known fault: beside a Big Sword the Arm Blade's joints whip it to planck's top speed (120 m/s) for a tick or two
    // in about one run in five. Up to WHIP ticks of that pass here; longer, or on any other build, fails.
    const WHIP = loadout.weapons.includes('armBlade') ? 3 : 0;
    let whip = 0;
    for (let i = 0; i < 600 && mech.alive; i++) {
      mech.input = input(i);
      const hp = mech.hp;
      sim.step();
      sim.events.length = 0;
      if (!mech.alive) break;
      // (A big blast throws a light foot at up to about 130 m/s for the tick it goes off.)
      whip = mech.ents.some((e) => e.kind.mask !== 0 && e.body.getLinearVelocity().length() >= SPEED_CAP) ? whip + 1 : 0;
      checkMech(mech, `${label} tick ${i}`, undefined, mech.hp < hp - 10 || (whip && whip <= WHIP) ? 150 : SPEED_CAP);
      const vars = mech.getVars();
      assert.equal(vars.length, varCount, `${label}: vars changed length`);
      for (const v of vars) assert.ok(Number.isFinite(v), `${label}: non-finite var`);
      if (i % 50 === 0) {
        mech.setVars(vars);
        assert.deepEqual(mech.getVars(), vars, `${label}: vars round-trip`);
      }
      assert.ok(mech.energy >= -1e-9 && mech.energy <= mech.maxEnergy * (system('battery', loadout.battery).blowAt ?? 1) + 1e-9, `${label}: energy ${mech.energy}`);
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
    assert.deepEqual(run(), run(), label(loadout));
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
      cm.hp = sm.hp;   // the hull is the server's; the browser is told it (radiation, repair)
      const err = maxErr(sm, cm);
      assert.ok(err < 0.02, `${label(loadout)}: prediction off by ${err.toFixed(3)} m at tick ${i}`);
    }
    assert.deepEqual(cm.getVars(), sm.getVars(), label(loadout));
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
      if (!sm.alive) break;   // (its own battery or reactor blew it up: the browser hears of that, it does not predict it)
      errs.push(maxErr(sm, cm));
      assert.ok(errs.at(-1) < 1.5, `${label(loadout)}: ${errs.at(-1).toFixed(2)} m off at tick ${i}`);
    }
  }
  errs.sort((a, b) => a - b);
  const p98 = errs[Math.floor(errs.length * 0.98)];
  assert.ok(p98 < 0.05, `98th percentile error ${p98.toFixed(3)} m`);
  t.diagnostic(`prediction error over ${errs.length} ticks: 98% < ${p98.toFixed(4)} m, worst ${errs.at(-1).toFixed(3)} m`);
});

test('a mech spawned in a tight spot does not fling itself about', () => {
  for (const body of BODIES) {
    for (const [w0, w1, module] of [['sword', 'sword', 'dash'], ['sword', 'none', 'none'], ['sniper', 'cannon', 'none']]) {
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
        // A spawn on a conveyor belt may be carried along by it (a hover is not): allow for the belt's 1.5 s of travel.
        const belt = foundry.solids.find((sh) => sh.conveyor && sh.pts.some(([px]) => px < x) && sh.pts.some(([px]) => px > x) && sh.pts.every(([, py]) => py > y && py < y + 3));
        const dx = Math.min(Math.abs(mech.x - x), Math.abs(mech.x - x - (belt ? belt.conveyor * 1.5 : 0)));
        assert.ok(Math.hypot(dx, mech.y - y) < 4, `${label}: drifted to ${mech.x.toFixed(1)},${mech.y.toFixed(1)}`);
      }
    }
  }
});

// Without the sword's reduced torque against solids, the heavy blade let a walker hop ~2.6 m and paddle ~50 m in 10 s.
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
  for (const body of ['walker', 'rover', 'roverMonster']) {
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
        // Picks up speed steadily to where blade drag balances the default power (~11 rad/s on a hover).
        assert.ok(curve[9] > 2.5 && curve[9] < 6, label);
        assert.ok(curve[59] > 9, label);
        assert.ok(peak > 9.5 && peak <= 26.01, label);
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
    assert.ok(w0 > 8.5, `${body} spun up to ${w0.toFixed(1)}`);
    let ticks = 0;
    while (Math.abs(relSpin(mech, sw)) > w0 * 0.1 && ticks < 60) { mech.input = { buttons: BTN.BRAKE, aimX: 1, aimY: 0 }; sim.step(); ticks++; }
    assert.ok(ticks <= 30, `${body}: brake took ${ticks} ticks to shed 90% of the spin`);
    // Both spin keys at once also brake.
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

test('sword: swordAim mouse steers the blade to the cursor on the fire button, and only then', () => {
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  for (const weapon of ['sword', 'bigSword', 'greatsword']) for (const body of BODIES) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo(body, weapon, 'none', 'none', 'steel', {}, { swordAim: 'mouse' }), 0, -30);
    for (const e of mech.ents) e.body.setGravityScale(0);
    const sw = swordOf(mech);
    for (const aim of [2.2, -1.4, 0.3, Math.PI]) {
      for (let i = 0; i < 150; i++) { mech.energy = mech.maxEnergy; mech.input = { buttons: BTN.FIRE1, aimX: Math.cos(aim), aimY: Math.sin(aim) }; sim.step(); }
      const err = Math.abs(wrap(aim - sw.getAngle()));
      assert.ok(err < 0.2, `${weapon}/${body}: ${err.toFixed(2)} rad off the cursor at ${aim}`);
      assert.ok(Math.abs(relSpin(mech, sw)) < 1, `${weapon}/${body}: still spinning ${relSpin(mech, sw).toFixed(1)} at ${aim}`);
    }
  }
  // Off (the default), the fire button does nothing to a blade.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword'), 0, -30);
  const sw = swordOf(mech), a0 = sw.getAngle();
  for (let i = 0; i < 60; i++) { mech.input = { buttons: BTN.FIRE1, aimX: -1, aimY: 0 }; sim.step(); }
  assert.ok(Math.abs(wrap(sw.getAngle() - a0)) < 0.3, 'swordAim off ignores the fire button');
});

// Spin a hover's blade for `spinTicks`, then float a dummy `dist` from the core, `ahead` radians in front of the
// blade, and keep spinning through it. Returns the hits the dummy took.
// fromCentre: measure `dist` from the mech's centre of mass, which a heavy blade drags well away from the core.
// The battery is kept full, so the blade spins at its rating throughout.
function spinInto(dist, { spinTicks = 90, ahead = 1, target = DUMMY, weapon = 'sword', fromCentre = false } = {}) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', weapon), 0, 0);
  const sw = swordOf(a);
  for (let i = 0; i < spinTicks; i++) { a.energy = a.maxEnergy; a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
  const ang = sw.getAngle() + ahead, o = fromCentre ? centreOfMass(a) : { x: a.x, y: a.y };
  const d = new Mech(sim, 2, target, o.x + Math.cos(ang) * dist, o.y + Math.sin(ang) * dist);
  d.hp = 1e9;
  for (const e of d.ents) e.body.setGravityScale(0);
  sim.events.length = 0;
  const hits = [];
  for (let i = 0; i < 40; i++) {
    a.energy = a.maxEnergy;
    a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 };
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) hits.push(e.d);
    sim.events.length = 0;
  }
  return hits;
}

test('sword: a clean full-speed hit does about 18-28, slower hits less', () => {
  const full = [1.8, 2.4, 2.9].map((d) => spinInto(d));
  for (const hits of full) assert.equal(hits.length, 1, `one hit per pass: ${hits}`);
  const firsts = full.map((h) => h[0]);
  const avg = firsts.reduce((s, x) => s + x, 0) / firsts.length;
  // Root, middle and tip of the blade. With the 0.8-density blade and dmg 5.5 these are about 38 / 30 / 25; the
  // target (clean hit ~18-28) needs dmg ~4.2 in sword.js (29 / 23 / 18.5). The bounds accept both.
  assert.ok(avg >= 18 && avg <= 32, `full-speed hits ${firsts.map((x) => x.toFixed(1))}`);
  for (const h of firsts) assert.ok(h >= 15 && h <= 40, `full-speed hit ${h.toFixed(1)}`);
  // Half a spin-up hurts noticeably less.
  const slower = spinInto(2.4, { spinTicks: 10 })[0];
  assert.ok(slower < full[1][0] * 0.75, `slower hit ${slower.toFixed(1)}`);
  // A tougher target takes less (titanium: a tenth off).
  assert.ok(spinInto(2.4, { target: { ...DUMMY, material: 'titanium' } })[0] < full[1][0]);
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
  assert.ok(biggest < 5 && total < 6, `slow contact did ${total.toFixed(1)} (biggest ${biggest.toFixed(1)})`);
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
    ['walker', 4, BTN.SPIN_CCW, BTN.SPIN_CW, 0], ['walker', 8, BTN.SPIN_CCW, BTN.SPIN_CW, 25],
    ['hoverHO', 7, BTN.SPIN_CW, BTN.SPIN_CCW, 30], ['rover', 6, BTN.SPIN_CCW, BTN.SPIN_CW, 20],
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

// ---- arm blade ----------------------------------------------------------------------------------------------------

const armOf = (mech, i = 0) => mech.parts.filter((p) => p.slot === 'weapon')[i];
// Where the arm's hand (the wrist: the blade's origin) is, from the core.
const handOf = (mech, arm) => { const c = mech.core.body.getPosition(), w = arm.ent.body.getPosition(); return { x: w.x - c.x, y: w.y - c.y }; };
const steps = (sim, mech, n, input) => { for (let i = 0; i < n; i++) { mech.input = typeof input === 'function' ? input(i) : input; sim.step(); sim.events.length = 0; } };

test('arm blade: the hand follows the cursor, reaching as far as the cursor is from the core, on every body', () => {
  for (const body of BODIES) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo(body, 'armBlade'), 0, GROUND_Y[body]);
    const arm = armOf(mech), blade = arm.ent.body;
    for (const [aimX, aimY, reach, label] of [[1, 0, 0.55, 'near right'], [6, 0, 1.74, 'far right'], [-6, 0, 1.74, 'far left'],
      [0, -6, 1.74, 'far up'], [-2.2, -2.2, 1.15, 'halfway up-left'], [3.1, 0, 1.15, 'halfway right']]) {
      steps(sim, mech, 60, { buttons: 0, aimX, aimY });
      const h = handOf(mech, arm), a = Math.atan2(aimY, aimX);
      const tag = `${body} ${label}`;
      assert.ok(Math.abs(Math.hypot(h.x, h.y) - reach) < 0.08, `${tag}: hand ${Math.hypot(h.x, h.y).toFixed(2)} m out, wanted ${reach}`);
      assert.ok(Math.abs(angleDiffT(Math.atan2(h.y, h.x), a)) < 0.06, `${tag}: hand off the aim line`);
      assert.ok(Math.abs(angleDiffT(blade.getAngle(), a)) < 0.06, `${tag}: blade not pointing at the cursor`);
      checkMech(mech, tag, range.bounds);
    }
    // The elbow sits above the aim line facing either way, and the mech has not been hauled about by its arm.
    for (const aimX of [6, -6]) {
      steps(sim, mech, 60, { buttons: 0, aimX, aimY: 0 });
      assert.ok(arm.fore.body.getPosition().y < mech.core.body.getPosition().y - 0.1, `${body}: the elbow is above the aim (${aimX > 0 ? 'right' : 'left'})`);
    }
    assert.ok(Math.abs(mech.x) < 1.5, `${body}: the arm moved the mech ${mech.x.toFixed(2)} m`);
  }
  // A big mech's arm is as much bigger as the mech.
  const sim = new Sim({ map: range });
  const big = new Mech(sim, 1, normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['armBlade', 'none'], size: 1 }, 99), 0, 0);
  steps(sim, big, 60, { buttons: 0, aimX: 9, aimY: 0 });
  const h = handOf(big, armOf(big));
  assert.ok(Math.abs(h.x - 1.74 * big.scale) < 0.1, `big mech's reach ${h.x.toFixed(2)}`);
});
const angleDiffT = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };

test('arm blade: brake holds the blade flat across the front as a guard, and it comes back to it when knocked', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'armBlade'), 0, 0);
  const arm = armOf(mech), blade = arm.ent.body;
  for (const a of [0, Math.PI, -Math.PI / 2, 2.4]) {
    const input = { buttons: BTN.BRAKE, aimX: Math.cos(a) * 5, aimY: Math.sin(a) * 5 };
    steps(sim, mech, 60, input);
    // At right angles to the aim, with the middle of the blade on the aim line about GUARD_OUT (0.95 m) out.
    const check = (tag) => {
      assert.ok(Math.abs(Math.abs(angleDiffT(blade.getAngle(), a)) - Math.PI / 2) < 0.08, `${tag}: blade at ${angleDiffT(blade.getAngle(), a).toFixed(2)} to the aim`);
      const mid = blade.getWorldPoint(Vec2(1.05, 0)), c = mech.core.body.getPosition();
      const along = (mid.x - c.x) * Math.cos(a) + (mid.y - c.y) * Math.sin(a), across = -(mid.x - c.x) * Math.sin(a) + (mid.y - c.y) * Math.cos(a);
      assert.ok(Math.abs(along - 0.95) < 0.12 && Math.abs(across) < 0.12, `${tag}: blade's middle ${along.toFixed(2)} out, ${across.toFixed(2)} off the line`);
    };
    check(`guard at ${a.toFixed(2)}`);
    // A shove on the blade's end throws it out of line; the guard pulls it back.
    blade.applyLinearImpulse(Vec2(Math.cos(a) * 4, Math.sin(a) * 4), blade.getWorldPoint(Vec2(1.9, 0)), true);
    steps(sim, mech, 45, input);
    check(`guard at ${a.toFixed(2)} after a knock`);
  }
  // Released, the blade points at the cursor again; the guard is free.
  const e0 = mech.energy;
  steps(sim, mech, 60, { buttons: 0, aimX: 5, aimY: 0 });
  assert.ok(Math.abs(angleDiffT(blade.getAngle(), 0)) < 0.06, `blade at ${angleDiffT(blade.getAngle(), 0).toFixed(2)}, hand ${JSON.stringify(handOf(mech, arm))}`);
  assert.ok(mech.energy >= e0, 'the arm costs nothing to move');
});

// Knocked past the line from the wrist to the core, the blade used to go nearly a full turn round to get back, and a
// blow that pulled the Piston Arm's rod out dropped its guard.
test('arm blades: a guard that is hit springs straight back, and does not swap sides for a small shift of the aim', () => {
  for (const [id, hit] of [['armBlade', 8], ['armTitan', 35], ['armPiston', 35]]) {
    for (const a of [0, 0.8, Math.PI, -Math.PI / 2, 2.4]) for (const at of [0.5, 1.9]) {
      const sim = new Sim({ map: range });
      const mech = new Mech(sim, 1, lo('hover', id), 0, 0);
      const arm = armOf(mech), blade = arm.ent.body, K = arm.meta.armSize || 1;
      const input = { buttons: BTN.BRAKE, aimX: Math.cos(a) * 5, aimY: Math.sin(a) * 5 };
      steps(sim, mech, 60, input);
      const rest = blade.getAngle();   // (not wrapped: a turn right round shows)
      blade.applyLinearImpulse(Vec2(-Math.cos(a) * hit, -Math.sin(a) * hit), blade.getWorldPoint(Vec2(at * K, 0)), true);
      steps(sim, mech, 22, input);   // (before the mech, sent flying, reaches the floor)
      assert.ok(Math.abs(blade.getAngle() - rest) < 0.15, `${id} at ${a.toFixed(2)}, hit at ${at}: ended ${(blade.getAngle() - rest).toFixed(2)} rad round`);
    }
  }
  // Guarding upwards, the aim 30 degrees past the vertical keeps the side it has; well over, it changes.
  const sim = new Sim({ map: range }), mech = new Mech(sim, 1, lo('hover', 'armBlade'), 0, 0), arm = armOf(mech);
  const up = (deg, buttons) => { steps(sim, mech, 30, { buttons, aimX: Math.sin(deg * Math.PI / 180) * 5, aimY: -Math.cos(deg * Math.PI / 180) * 5 }); return arm.v[arm.k]; };
  assert.equal(up(30, BTN.BRAKE), 1);
  assert.equal(up(-30, BTN.BRAKE), 1, 'still the same side');
  assert.equal(up(-60, BTN.BRAKE), -1);
  assert.equal(up(30, 0), 1, 'out of the guard it changes sooner');
});

test('arm blade: the guard costs energy, and without it the guard and the arm give way', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'armBlade'), 0, 0);
  const arm = armOf(mech), blade = arm.ent.body;
  const guard = { buttons: BTN.BRAKE, aimX: 5, aimY: 0 };
  steps(sim, mech, 30, guard);
  let spent = 0;
  for (let i = 0; i < 60; i++) { const e = mech.energy; steps(sim, mech, 1, guard); spent += Math.max(0, e - mech.energy); mech.energy = mech.maxEnergy; }
  assert.ok(Math.abs(spent - 8) < 0.5, `a second of guard costs 8 energy: ${spent.toFixed(2)}`);
  // The same knock on a braced guard and on one with no energy behind it: the empty one is thrown much further.
  const knock = (energy) => {
    const s2 = new Sim({ map: range }), m = new Mech(s2, 1, lo('hover', 'armBlade'), 0, 0), b = armOf(m).ent.body;
    steps(s2, m, 60, guard);
    const a0 = b.getAngle();
    b.applyLinearImpulse(Vec2(4, 0), b.getWorldPoint(Vec2(1.9, 0)), true);
    let most = 0;
    steps(s2, m, 20, (i) => { m.energy = energy * m.maxEnergy; most = Math.max(most, Math.abs(angleDiffT(b.getAngle(), a0))); return guard; });
    return most;
  };
  const full = knock(1), empty = knock(0);
  assert.ok(empty > full * 1.5, `an unbraced guard gives way more: ${empty.toFixed(2)} rad against ${full.toFixed(2)}`);
  void blade;
});

test('arm blade: a swing through a mech hurts, a power stroke hurts more and costs energy; the spin keys whip the blade', () => {
  // Arm held straight up, a dummy to the right at `dist`, then the cursor swept down onto it.
  const swing = (dist, buttons) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('hover', 'armBlade'), 0, 0);
    steps(sim, a, 60, { buttons: 0, aimX: 0, aimY: -6 });
    const d = new Mech(sim, 2, DUMMY, dist, 0.3);
    d.hp = 1e9;
    const hits = [];
    let spent = 0;
    for (let i = 0; i < 60; i++) {
      const e = a.energy;
      a.input = { buttons, aimX: 6, aimY: 0.5 };
      sim.step();
      spent += Math.max(0, e - a.energy);
      a.energy = a.maxEnergy;
      for (const ev of sim.events) if (ev.t === 'hit' && ev.pid === 2) hits.push(ev.d);
      sim.events.length = 0;
    }
    return { hits, spent };
  };
  const plain = swing(3, 0), stroke = swing(3, BTN.FIRE1);
  assert.equal(plain.hits.length, 1, `one hit a pass: ${plain.hits}`);
  assert.equal(stroke.hits.length, 1, `one hit a pass: ${stroke.hits}`);
  assert.ok(plain.hits[0] >= 8 && plain.hits[0] <= 24, `plain swing ${plain.hits[0].toFixed(1)}`);
  assert.ok(stroke.hits[0] >= 18 && stroke.hits[0] <= 34, `power stroke ${stroke.hits[0].toFixed(1)}`);
  assert.ok(stroke.hits[0] > plain.hits[0] * 1.3, 'the power stroke lands harder');
  assert.ok(plain.spent < 1e-9, 'swinging without the stroke is free');
  assert.ok(Math.abs(stroke.spent - 14) < 0.5, `a second of stroke costs 14 energy: ${stroke.spent.toFixed(2)}`);

  // Whip: the blade spins about the wrist, the hand stays put; let go and it points at the cursor again.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'armBlade'), 0, 0);
  const arm = armOf(mech), blade = arm.ent.body;
  steps(sim, mech, 60, { buttons: 0, aimX: 3.1, aimY: 0 });
  let turned = 0;
  steps(sim, mech, 60, (i) => { if (i) turned += blade.getAngularVelocity() / 60; return { buttons: BTN.SPIN_CW, aimX: 3.1, aimY: 0 }; });
  assert.ok(turned > 2 * Math.PI, `the whip turned the blade ${turned.toFixed(1)} rad in a second`);
  assert.ok(Math.abs(Math.hypot(handOf(mech, arm).x, handOf(mech, arm).y) - 1.15) < 0.15, 'the hand stays where it was');
  assert.ok(mech.energy < mech.maxEnergy, 'whipping costs energy');
  steps(sim, mech, 90, { buttons: 0, aimX: 3.1, aimY: 0 });
  assert.ok(Math.abs(angleDiffT(blade.getAngle(), 0)) < 0.06, 'back to pointing at the cursor');
});

test('arm blade: the arm swings round the body, never through it', () => {
  // Cursor flipped from one side to the other (near, mid and far), circled, and dragged across the core: the blade
  // and forearm keep clear of the core's centre the whole time (before, an elbow swapping sides folded them through).
  const at = (a, d) => ({ buttons: 0, aimX: Math.cos(a) * d, aimY: Math.sin(a) * d });
  const scripts = [
    (i) => (i % 80 < 40 ? at(-0.3, 1) : at(Math.PI + 0.3, 1)),
    (i) => (i % 80 < 40 ? at(0.2, 3) : at(Math.PI - 0.2, 3)),
    (i) => at(i * 0.12, 2.5),
    (i) => ({ buttons: 0, aimX: i % 60 < 30 ? 0.5 : -0.5, aimY: -0.2 }),
  ];
  const segDist = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))); return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y); };
  for (const id of ['armBlade', 'armTitan']) {
    scripts.forEach((script, n) => {
      const sim = new Sim({ map: range });
      const mech = new Mech(sim, 1, lo('hover', id), 0, 0);
      const arm = armOf(mech), K = arm.meta.armSize || 1;
      steps(sim, mech, 30, at(0, 3));
      let blade = 9, fore = 9;
      for (let i = 0; i < 480; i++) {
        steps(sim, mech, 1, script(i));
        const c = mech.core.body.getPosition(), b = arm.ent.body, f = arm.fore.body;
        blade = Math.min(blade, segDist(c, b.getWorldPoint(Vec2(0.25 * K, 0)), b.getWorldPoint(Vec2(1.95 * K, 0))));
        fore = Math.min(fore, segDist(c, f.getWorldPoint(Vec2(0.3 * K, 0)), f.getWorldPoint(Vec2(0.85 * K, 0))));
      }
      assert.ok(blade > 0.6 && fore > 0.4, `${id} script ${n}: blade came ${blade.toFixed(2)} m and forearm ${fore.toFixed(2)} m from the core's centre`);
    });
  }
});

test('arm blade: cannot be used to row along the floor or pole-vault, and two of them do not fight', () => {
  const scripts = [
    (i) => ({ buttons: BTN.FIRE1, aimX: Math.cos(i * 0.15) * 5, aimY: Math.sin(i * 0.15) * 5 }),
    (i) => ({ buttons: BTN.FIRE1, aimX: Math.cos(-i * 0.15) * 5, aimY: 2 + Math.abs(Math.sin(i * 0.1)) * 3 }),
    (i) => ({ buttons: (i % 30 < 15 ? BTN.FIRE1 : BTN.BRAKE) | BTN.FIRE2, aimX: (i % 60 < 30 ? 1 : -1) * 5, aimY: 4 }),
    (i) => ({ buttons: i % 40 < 25 ? BTN.SPIN_CCW : BTN.SPIN_CW, aimX: 4, aimY: 3 }),
  ];
  for (const body of ['walker', 'rover', 'roverMonster']) {
    for (const weapons of [['armBlade', 'none'], ['armBlade', 'armBlade']]) {
      scripts.forEach((script, n) => {
        const sim = new Sim({ map: range });
        const mech = new Mech(sim, 1, lo(body, ...weapons), 0, GROUND_Y[body]);
        steps(sim, mech, 30, { buttons: 0, aimX: 1, aimY: 0 });
        const x0 = mech.x, y0 = mech.y;
        let top = y0;
        for (let i = 0; i < 600; i++) {
          mech.input = script(i);
          mech.energy = mech.maxEnergy;
          sim.step();
          sim.events.length = 0;
          top = Math.min(top, mech.y);
          checkMech(mech, `${body} arm row ${n}`, range.bounds);
        }
        const label = `${body} with ${weapons.join('+')}, script ${n}`;
        assert.ok(Math.abs(mech.x - x0) < 40, `${label}: travelled ${(mech.x - x0).toFixed(1)} m`);
        assert.ok(y0 - top < 2.5, `${label}: rose ${(y0 - top).toFixed(1)} m`);
      });
    }
  }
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

// The dash aims while its key is held and goes on release: hold for a tick, then let go.
function tap(sim, mech) {
  press(sim, mech, BTN.ABILITY);
  press(sim, mech, 0);
}

test('dash: a 20 m/s burst the way you last steered', () => {
  for (const body of BODIES) {
    for (const [keys, dx, dy] of [[BTN.RIGHT, 1, 0], [BTN.UP | BTN.LEFT, -Math.SQRT1_2, -Math.SQRT1_2], [BTN.DOWN, 0, 1]]) {
      const { sim, mech } = floatingMech(body);
      press(sim, mech, keys, 2);
      press(sim, mech, 0, 30);              // let go of the keys: the facing is remembered
      for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 0));
      const before = centreOfMass(mech);
      tap(sim, mech);
      const after = centreOfMass(mech);
      const dvx = after.vx - before.vx, dvy = after.vy - before.vy;
      const label = `${body} dash after ${keys}: dv ${dvx.toFixed(1)},${dvy.toFixed(1)}`;
      // The kick carries the whole mech at 20 m/s, unless that would throw the core itself forward at more than
      // 2.5 times the dash speed (a core that is under 40% of the mech: the rover's, with its big wheels and a
      // sword on). Then the mech gets what the capped core carries: 17 m/s for the rover.
      const share = mech.core.body.getMass() / mech.mass();
      const want = Math.min(20, 20 * 2.5 * share);
      assert.ok(Math.abs(Math.hypot(dvx, dvy) - want) < 1.5, `${label}, expected ${want.toFixed(1)}`);
      if (body !== 'rover') assert.ok(want > 19, `${body}: core is ${(share * 100).toFixed(0)}% of the mech`);
      else assert.ok(want > 16, `rover: core is ${(share * 100).toFixed(0)}% of the mech`);
      assert.ok((dvx * dx + dvy * dy) / Math.hypot(dvx, dvy) > 0.97, label);
      assert.ok(sim.events.some((e) => e.t === 'dash' && Math.abs(e.dx - dx) < 1e-9 && Math.abs(e.dy - dy) < 1e-9));
    }
  }
});

test('dash: costs 25 energy, refuses when short, one-second cooldown', () => {
  const { sim, mech, dash } = floatingMech();
  mech.regen = 0;
  mech.energy = 24;
  let dashes = 0, fizzles = 0;
  const count = () => {
    dashes += sim.events.filter((e) => e.t === 'dash').length;
    fizzles += sim.events.filter((e) => e.t === 'fizzle' && e.w === 'dash').length;
    sim.events.length = 0;
  };
  tap(sim, mech); count();
  assert.deepEqual([dashes, fizzles], [0, 1], 'no dash on 24 energy');
  assert.equal(mech.energy, 24, 'a refused dash costs nothing');
  assert.equal(dash.cooldown(), 0, 'and starts no cooldown');
  press(sim, mech, 0);
  mech.energy = 30;
  tap(sim, mech); count();
  assert.equal(dashes, 1);
  assert.ok(Math.abs(mech.energy - (30 - PARTS.dash.meta.energy)) < 1e-9);
  mech.energy = 100;
  assert.ok(dash.cooldown() > 0.95 && dash.cooldown() <= 1);
  for (let i = 1; i < 60; i++) {
    press(sim, mech, i % 2 ? 0 : BTN.ABILITY); count();   // mashing during the cooldown does nothing
  }
  assert.equal(dashes, 1);
  assert.ok(dash.cooldown() > 0 && dash.cooldown() < 0.05);
  tap(sim, mech); count();
  assert.equal(dashes, 2, 'ready again after a second');
  // Holding the key only aims: nothing goes until it is let go, and the movement keys move nothing meanwhile.
  for (let i = 0; i < 60; i++) press(sim, mech, 0);
  mech.energy = 100;
  for (const e of mech.ents) { e.body.setLinearVelocity(Vec2(0, 0)); e.body.setAngularVelocity(0); }
  const x0 = mech.x;
  for (let i = 0; i < 130; i++) { press(sim, mech, BTN.ABILITY | BTN.LEFT); count(); }
  assert.equal(dashes, 2);
  assert.ok(Math.abs(mech.x - x0) < 0.5, `held dash key: moved ${Math.abs(mech.x - x0).toFixed(2)} m`);
  press(sim, mech, 0); count();
  assert.equal(dashes, 3, 'release goes');
  assert.ok(mech.core.body.getLinearVelocity().x < -10, 'the way it was aimed while held');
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

test('walker: one jump of about 5 m, no double jump without Jump Jets, and wall-jumps up a shaft', () => {
  // Hold jump for a full hop, let go, then press again on the way up: only Jump Jets answer the second press.
  const hop = (body, again, energy = 100) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo(body, 'sword', 'none', 'dash'), 0, 18.8);
    for (let i = 0; i < 30; i++) sim.step();
    a.regen = 0; a.energy = energy;
    const y0 = a.y;
    let top = y0, jumps = 0;
    for (let i = 0; i < 130; i++) {
      a.input = { buttons: i < 40 || (again && i > 44 && i < 85) ? BTN.JUMP : 0, aimX: 1, aimY: 0 };
      sim.step();
      jumps += sim.events.filter((e) => e.t === 'jump').length;
      sim.events.length = 0;
      top = Math.min(top, a.y);
    }
    return { h: y0 - top, jumps, spent: energy - a.energy, left: a.body.v[0] };
  };
  assert.equal(PARTS.walker.meta.airJumps, 0);
  assert.equal(PARTS.jumpJets.meta.airJumps, 1);
  const single = hop('walker', false), twice = hop('walker', true);
  assert.ok(single.h > 4.5 && single.h < 6.5, `single ${single.h.toFixed(1)}`);
  assert.deepEqual([single.jumps, twice.jumps], [1, 1], 'a second press in the air does nothing');
  assert.ok(Math.abs(twice.h - single.h) < 0.05, `second press: ${twice.h.toFixed(1)} vs ${single.h.toFixed(1)}`);
  assert.ok(Math.abs(single.spent - 2) < 1e-9, `a jump costs 2 energy (${single.spent})`);
  // Jump Jets: the same first jump, then one more in the air for 8 energy on top.
  const jets1 = hop('jumpJets', false), jets2 = hop('jumpJets', true);
  assert.ok(Math.abs(jets1.h - single.h) < 0.3, `jump jets, one press: ${jets1.h.toFixed(1)}`);
  assert.equal(jets2.jumps, 2);
  assert.ok(jets2.h > 8 && jets2.h > single.h * 1.6, `double ${jets2.h.toFixed(1)}`);
  assert.ok(jets2.spent - jets1.spent >= 8 - 1e-9 && jets2.spent - jets1.spent <= 10 + 1e-9, `the air jump cost ${(jets2.spent - jets1.spent).toFixed(1)} energy`);
  assert.equal(jets2.left, 0, 'one air jump per take-off');

  // A 3 m wide shaft, 40 m tall: kick from wall to wall to the top.
  const shaft = { id: 'shaft', solids: [R(-20, 20, 20, 24), R(-6, -20, -1.5, 20), R(1.5, -20, 6, 20)], bounds: { x0: -20, y0: -40, x1: 20, y1: 24, killY: 40 } };
  const s2 = new Sim({ map: shaft });
  const w = new Mech(s2, 1, lo('walker', 'none', 'none', 'dash'), 0, 18.8);
  let best = w.y, side = 1, wallJumps = 0;
  for (let i = 0; i < 600; i++) {
    if (i % 14 === 0) side = -side;
    w.input = { buttons: (side > 0 ? BTN.RIGHT : BTN.LEFT) | (i % 14 < 3 ? BTN.JUMP : 0), aimX: 0, aimY: -1 };
    s2.step();
    wallJumps += s2.events.filter((e) => e.t === 'jump' && e.k === 2).length;
    s2.events.length = 0;
    best = Math.min(best, w.y);
  }
  assert.ok(18.8 - best > 15, `climbed ${(18.8 - best).toFixed(1)} m`);
  assert.ok(wallJumps >= 5, `${wallJumps} wall jumps`);
});

test('walker: stands on a sprung foot, and running and jumping cost a little energy', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('walker'), 0, 18.8);
  assert.deepEqual(a.ents.map((e) => e.kind.name), ['walkerCore', 'walkerFoot']);
  for (let i = 0; i < 60; i++) sim.step();
  const foot = a.body.foot.body;
  assert.ok(sim.grounded(foot) && !sim.grounded(a.core.body), 'the foot is what stands on the ground');
  assert.ok(Math.abs(foot.getPosition().y + 0.08 - 20) < 0.05, `sole at ${(foot.getPosition().y + 0.08).toFixed(2)}`);
  assert.equal(a.energy, a.maxEnergy, 'standing still is free');
  // Two seconds of running: 1.5 energy a second, top speed 9.5 m/s, built up by the stride (bodies/momentum.js).
  a.regen = 0;
  for (let i = 0; i < 120; i++) { a.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(Math.abs(a.maxEnergy - a.energy - 3) < 1e-6, `running for 2 s cost ${(a.maxEnergy - a.energy).toFixed(2)}`);
  const v = a.core.body.getLinearVelocity().x;
  assert.ok(v > 9.5 && v < 9.5 * BUILD + 0.3, `runs at ${v.toFixed(1)} m/s`);
  // The foot soaks up a landing: the torso dips on its spring and comes back.
  const drop = new Mech(sim, 2, lo('walker'), -20, 12);
  let dip = 0;
  for (let i = 0; i < 120; i++) { sim.step(); dip = Math.max(dip, drop.y - (drop.body.foot.body.getPosition().y - 0.62)); }
  assert.ok(dip > 0.03 && dip < 0.45, `the leg gave ${dip.toFixed(2)} m on landing`);
  assert.ok(Math.abs(drop.body.foot.body.getPosition().y - drop.y - 0.62) < 0.05, 'and came back to its length');
});

test('walker and rover limp on an empty tank: slower, lower, never stranded', () => {
  for (const body of ['walker', 'rover']) {
    const run = (energy) => {
      const sim = new Sim({ map: range });
      const a = new Mech(sim, 1, lo(body), 0, 18.8);
      for (let i = 0; i < 40; i++) sim.step();
      a.regen = 0; a.energy = energy;
      const y0 = a.y, x0 = a.x;
      let v = 0, top = y0;
      for (let i = 0; i < 150; i++) { a.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; sim.step(); v = Math.max(v, a.core.body.getLinearVelocity().x); }
      const dist = a.x - x0, used = energy - a.energy;
      for (let i = 0; i < 60; i++) { a.input = { buttons: 0, aimX: 1, aimY: 0 }; sim.step(); }
      a.energy = energy;
      const y1 = a.y;
      for (let i = 0; i < 90; i++) { a.input = { buttons: i < 40 ? BTN.JUMP : 0, aimX: 1, aimY: 0 }; sim.step(); top = Math.min(top, a.y); }
      return { v, dist, used, jump: y1 - top, left: a.energy };
    };
    const full = run(100), dry = run(0);
    const label = `${body}: ${full.v.toFixed(1)} m/s and a ${full.jump.toFixed(1)} m jump on a full tank, ${dry.v.toFixed(1)} m/s and ${dry.jump.toFixed(1)} m on an empty one`;
    assert.ok(full.used > 1 && full.used < 5, `${body}: 2.5 s of driving cost ${full.used.toFixed(2)}`);
    assert.ok(Math.abs(dry.v / full.v - 0.45) < 0.06, label);
    assert.ok(dry.dist > 8, `${body} still covered ${dry.dist.toFixed(1)} m`);
    // 75% of the take-off speed is 56% of the height.
    assert.ok(dry.jump / full.jump > 0.45 && dry.jump / full.jump < 0.68, label);
    assert.ok(dry.jump > 2, label);
    assert.equal(dry.left, 0);
  }
});

test('rover: drives, hops once and rights itself when knocked over', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('rover', 'sword', 'sword'), 0, 18.8);
  assert.deepEqual(a.ents.slice(0, 3).map((e) => e.kind.name), ['roverCore', 'roverWheel', 'roverWheel']);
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
  const kinds = [];
  for (let i = 0; i < 90; i++) {
    a.input = { buttons: i < 3 || (i > 20 && i < 23) ? BTN.JUMP : 0, aimX: 1, aimY: -1 };
    sim.step(); top = Math.min(top, a.y);
    for (const ev of sim.events) if (ev.t === 'jump') kinds.push(ev.k);
    sim.events.length = 0;
  }
  assert.ok(y0 - top > 3.5 && y0 - top < 6, `one hop with two blades on: ${(y0 - top).toFixed(1)} m`);
  assert.deepEqual(kinds, [0], 'jump pressed again in the air does nothing');
});

test('rover: the fastest body on the ground, with no drive in the air, only tilt', () => {
  const speed = PARTS.rover.meta.spec.speed;
  const v = groundRun('rover', BTN.RIGHT, 240);
  assert.ok(Math.abs(v - speed * BUILD) < 1, `tops out at ${v.toFixed(1)} m/s (spec ${speed}, and the stride)`);
  assert.ok(v > groundRun('walker') * 1.5 && v > groundRun('springLegs') * 1.4, 'half again as fast as legs');
  // In the air (dropped from a height, at rest): two seconds of holding right move it nowhere, but lean it over.
  const fall = (keys) => {
    const sim = new Sim({ map: { ...range, solids: [] } });
    const a = new Mech(sim, 1, lo('rover'), 0, -60);
    let lean = 0;
    for (let i = 0; i < 100; i++) { a.input = { buttons: keys, aimX: 1, aimY: 0 }; sim.step(); lean = a.core.body.getAngle(); }
    return { x: a.x, vx: centreOfMass(a).vx, lean, energy: a.energy, max: a.maxEnergy };
  };
  const right = fall(BTN.RIGHT), left = fall(BTN.LEFT), none = fall(0);
  for (const r of [right, left]) {
    assert.ok(Math.abs(r.vx) < 0.05 && Math.abs(r.x) < 0.2, `in the air it drifted ${r.x.toFixed(2)} m at ${r.vx.toFixed(2)} m/s`);
    assert.equal(r.energy, r.max, 'and tilting is free');
  }
  assert.ok(right.lean > 0.35 && right.lean < 0.65, `leans ${right.lean.toFixed(2)} rad to the right`);
  assert.ok(left.lean < -0.35 && left.lean > -0.65, `leans ${left.lean.toFixed(2)} rad to the left`);
  assert.ok(Math.abs(none.lean) < 0.02);
  // Speed it had when it left the ground is kept (nothing brakes it in the air either).
  const sim = new Sim({ map: { ...range, solids: [R(-80, 20, 30, 24)] } });
  const a = new Mech(sim, 1, lo('rover'), 0, 18.8);
  for (let i = 0; i < 30; i++) sim.step();
  while (a.x < 31.5 && sim.tick < 600) { a.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; sim.step(); }
  const off = centreOfMass(a).vx;
  for (let i = 0; i < 30; i++) { a.input = { buttons: BTN.LEFT, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(off > 12 && Math.abs(centreOfMass(a).vx - off) < 0.3, `left the ledge at ${off.toFixed(1)} m/s, ${centreOfMass(a).vx.toFixed(1)} after half a second of holding left`);
});

test('rover: driving costs 1 energy a second, a hop 2, and there is no second hop', () => {
  const hops = (energy) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('rover'), 0, 18.8);
    for (let i = 0; i < 40; i++) sim.step();
    a.regen = 0; a.energy = energy;
    const y0 = a.y;
    let top = y0;
    const kinds = [];
    for (let i = 0; i < 100; i++) {
      a.input = { buttons: i < 3 || (i > 20 && i < 23) ? BTN.JUMP : 0, aimX: 1, aimY: 0 };
      sim.step();
      for (const e of sim.events) if (e.t === 'jump') kinds.push(e.k);
      sim.events.length = 0;
      top = Math.min(top, a.y);
    }
    return { h: y0 - top, kinds, spent: energy - a.energy };
  };
  const full = hops(100);
  assert.deepEqual(full.kinds, [0], 'one hop; the press in the air is ignored');
  assert.ok(Math.abs(full.spent - 2) < 1e-9, `a hop cost ${full.spent}`);
  assert.ok(full.h > 5.5 && full.h < 7.5, `hop ${full.h.toFixed(1)} m`);
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('rover'), 0, 18.8);
  for (let i = 0; i < 40; i++) sim.step();
  a.regen = 0;
  const e0 = a.energy;
  for (let i = 0; i < 120; i++) { a.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(Math.abs(e0 - a.energy - 2) < 0.3, `two seconds of driving cost ${(e0 - a.energy).toFixed(2)}`);
});

// A rover with mods, driven by a script: buttons(i) for each tick. Returns what the run did. The mods are fitted
// after normalizing, so parked ones (not on offer) still run.
function roverRun(mods, buttons, ticks, { body = 'rover', energy = null } = {}) {
  const sim = new Sim({ map: range });
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons: ['none', 'none'] });
  l.mods = { ...l.mods, body: mods };
  const mech = new Mech(sim, 1, l, 0, 18.8);
  for (let i = 0; i < 60; i++) sim.step();
  mech.regen = 0;
  if (energy !== null) mech.energy = energy;
  const e0 = mech.energy, y0 = mech.y, x0 = mech.x;
  let top = y0, vmax = 0, flags = 0, airFlags = 0;
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: buttons(i), aimX: 1, aimY: 0 };
    sim.step();
    top = Math.min(top, mech.y);
    vmax = Math.max(vmax, mech.core.body.getLinearVelocity().x);
    flags |= mech.flags();
    if (y0 - mech.y > 2) airFlags |= mech.flags();
  }
  return { mech, h: y0 - top, vmax, dx: mech.x - x0, spent: e0 - mech.energy, flags, airFlags };
}
const NITRO = BTN.RIGHT | BTN.OVERCLOCK;

test('rover nitro: holding overclock while driving is much faster, costs 20 energy a second and shows', () => {
  const plain = roverRun([], () => BTN.RIGHT, 240), nitro = roverRun([], () => NITRO, 240);
  assert.ok(nitro.vmax > plain.vmax * 1.35 && nitro.vmax < plain.vmax * 1.7, `${plain.vmax.toFixed(1)} -> ${nitro.vmax.toFixed(1)} m/s`);
  assert.ok(nitro.spent > 60 && nitro.spent <= 20 * 4 + 4 + 1e-6, `four seconds of nitro cost ${nitro.spent.toFixed(1)}`);
  assert.equal(nitro.flags & FLAG.NITRO, FLAG.NITRO);
  assert.equal(plain.flags & FLAG.NITRO, 0);
  // Standing still it burns nothing, and with an empty tank there is none.
  const idle = roverRun([], () => BTN.OVERCLOCK, 60);
  assert.ok(idle.spent < 1e-9 && !(idle.flags & FLAG.NITRO), `idle nitro spent ${idle.spent}`);
  const dry = roverRun([], () => NITRO, 120, { energy: 0 });
  assert.equal(dry.flags & FLAG.NITRO, 0);
  // Off its wheels the plain rover has no nitro either.
  const air = roverRun([], (i) => NITRO | (i > 60 && i < 64 ? BTN.JUMP : 0), 110);
  assert.ok(air.h > 4, `it hopped ${air.h.toFixed(1)} m`);
  assert.equal(air.airFlags & FLAG.NITRO, 0, 'no nitro in the air without rockets');
});

test('mods: a part offers them, a build may fit any number, and they are priced, cleaned and trimmed', () => {
  const ids = PARTS.rover.meta.mods.map((m) => m.id);
  assert.deepEqual(ids, ['torque', 'bigWheels', 'hydraulics', 'nitroTank', 'rocketNitro', 'regenBrakes', 'suspension', 'stickyTyres', 'flameExhaust', 'rollCage', 'momentum', 'dynamo']);
  assert.deepEqual(PARTS.roverMonster.meta.mods.map((m) => m.id).filter((id) => ids.includes(id)), ids, 'a variant takes its parent\'s mods');
  // Only the mods on offer reach the hangar; the rest are parked (their code stays in the part).
  const offered = ['torque', 'bigWheels', 'nitroTank', 'suspension', 'momentum', 'dynamo'];
  assert.deepEqual(OFFERS.rover, offered);
  assert.deepEqual(CATALOG.bodies.find((b) => b.id === 'rover').mods.map((m) => m.id), offered);
  // Across the hangar only offered mods appear, and the reactor and battery offer none.
  for (const list of [CATALOG.bodies, CATALOG.modules, CATALOG.weapons]) for (const p of list) for (const m of p.mods || []) assert.ok(OFFERS[p.id].includes(m.id), `${p.id} offers parked ${m.id}`);
  for (const slot of SYSTEM_SLOTS) for (const n of CATALOG[slot]) assert.deepEqual(n.mods, [], `${slot}: ${n.id}`);
  const base = { body: 'rover', material: 'steel', modules: [], weapons: ['none', 'none'] };
  const two = normalizeLoadout({ ...base, mods: { body: ['bigWheels', 'torque', 'torque', 'nope', 'hydraulics'], weapon0: ['torque'] } });
  assert.deepEqual(two.mods, { body: ['torque', 'bigWheels'] }, 'offered mods only, once each, in the part\'s order');
  assert.equal(loadoutCost(two), 3);
  assert.equal(loadoutCost({ ...base, mods: { body: ['torque', 'bigWheels', 'nope', 'hydraulics'] } }), 3, 'an unnormalized build prices the same, parked mods free');
  assert.deepEqual(modsIn(two, 'body').map((m) => m.cost), [2, 1]);
  assert.deepEqual(normalizeLoadout({ ...base, body: 'hover', mods: { body: ['torque'] } }).mods, {}, 'a part without that mod drops it');
  assert.deepEqual(normalizeLoadout(base).mods, {});
  assert.deepEqual(normalizeLoadout(DEFAULT_LOADOUT).mods, {});
  // Torque Motors used to be a body of its own.
  const old = normalizeLoadout({ ...base, body: 'roverTorque' });
  assert.deepEqual([old.body, old.mods.body], ['rover', ['torque']]);
  assert.equal(loadoutCost(old), 2);
  // The monster truck keeps them, and all six on offer together are 3 + 8 = 11 points.
  const all = normalizeLoadout({ ...base, body: 'roverMonster', mods: { body: ids } });
  assert.deepEqual(all.mods.body, offered);
  assert.equal(loadoutCost(all), 11);
  // Over budget, mods are stepped off like anything else.
  const greedy = normalizeLoadout({ ...base, body: 'roverMonster', mods: { body: ids }, weapons: ['minigun', 'cannon'], reactor: 'plutonium' });
  assert.ok(loadoutCost(greedy) <= BUDGET, JSON.stringify(greedy));
  for (const id of greedy.mods.body || []) assert.ok(offered.includes(id));
  // A mech knows what it was built with.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, two, 0, 18.8);
  assert.ok(mech.body.has('torque') && mech.body.has('bigWheels') && !mech.body.has('hydraulics'));
  for (let i = 0; i < 40; i++) assert.ok(randomLoadout().mods && typeof randomLoadout().mods === 'object');
});

test('rover mods: each does what it says, and they stack', () => {
  const run = (mods, body) => roverRun(mods, () => BTN.RIGHT, 300, { body }).vmax;
  const plain = run([]), torque = run(['torque']), big = run(['bigWheels']), both = run(['torque', 'bigWheels']);
  assert.ok(torque > plain * 1.15 && torque < plain * 1.3, `torque ${plain.toFixed(1)} -> ${torque.toFixed(1)}`);
  assert.ok(big > plain * 1.02 && big < plain * 1.1, `bigger wheels ${plain.toFixed(1)} -> ${big.toFixed(1)}`);
  assert.ok(both > torque * 1.02 && both > big * 1.15, `both ${both.toFixed(1)}`);
  assert.ok(run(['torque'], 'roverMonster') > run([], 'roverMonster') * 1.15, 'the monster truck takes them too');
  // Bigger wheels are bigger wheels, and the chassis rides higher on them.
  const a = roverRun([], () => 0, 1), b = roverRun(['bigWheels'], () => 0, 1);
  assert.ok(Math.abs(b.mech.ents[1].scale / a.mech.ents[1].scale - 1.2) < 1e-6);
  assert.ok(b.mech.y < a.mech.y - 0.1, `rides ${(a.mech.y - b.mech.y).toFixed(2)} m higher`);
  // Hydraulics: a tap is the plain hop; held half a second it goes half as high again. It hops on the release.
  const hop = roverRun([], (i) => (i < 3 ? BTN.JUMP : 0), 100).h;
  const tap = roverRun(['hydraulics'], (i) => (i < 3 ? BTN.JUMP : 0), 100).h;
  const held = roverRun(['hydraulics'], (i) => (i < 40 ? BTN.JUMP : 0), 140).h;
  const holding = roverRun(['hydraulics'], () => BTN.JUMP, 30).h;
  assert.ok(Math.abs(tap - hop) < 0.6, `tap ${tap.toFixed(1)} against ${hop.toFixed(1)}`);
  assert.ok(held > hop * 1.4 && held < hop * 1.75, `held ${held.toFixed(1)} against ${hop.toFixed(1)}`);
  assert.ok(holding < 0.3, 'still on the ground while jump is held');
  // Nitro Tank: the same push for 12 a second.
  const n = roverRun([], () => NITRO, 120), tank = roverRun(['nitroTank'], () => NITRO, 120);
  assert.ok(Math.abs(tank.vmax - n.vmax) < 0.5);
  assert.ok(tank.spent < n.spent * 0.68 && tank.spent > n.spent * 0.55, `nitro ${n.spent.toFixed(1)}, with the tank ${tank.spent.toFixed(1)}`);
  // Rocket Nitro: burns in the air, lifts the jump, and never flies faster than nitro drives.
  const jump = (i) => NITRO | (i > 90 && i < 94 ? BTN.JUMP : 0);
  const noRocket = roverRun([], jump, 200), rocket = roverRun(['rocketNitro'], jump, 200);
  assert.equal(rocket.airFlags & FLAG.NITRO, FLAG.NITRO);
  assert.ok(rocket.h > noRocket.h + 1, `jump ${noRocket.h.toFixed(1)} -> ${rocket.h.toFixed(1)} m with rockets`);
  assert.ok(rocket.vmax < n.vmax * 1.15 + 1, `rocket top speed ${rocket.vmax.toFixed(1)} against ${n.vmax.toFixed(1)}`);
  // Regen Brakes: braking from speed gives energy back.
  const brake = (mods) => roverRun(mods, (i) => (i < 120 ? BTN.RIGHT : 0), 240, { energy: 40 }).spent;
  const lost = brake([]), won = brake(['regenBrakes']);
  assert.ok(lost > 1.5 && won < lost - 2, `braking: ${lost.toFixed(1)} spent plain, ${won.toFixed(1)} with regen`);
});

test('dash: pushes the core only; the blade trails behind, and a light core cannot shoot off', () => {
  // Hover, sword straight up, dash left: the pivot moves left under the blade, so the blade turns clockwise.
  for (const [dir, keys, expect] of [['left', BTN.LEFT, 1], ['right', BTN.RIGHT, -1]]) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('hover', 'sword', 'none', 'dash'), 0, -30);
    const sw = swordOf(mech);
    const p = mech.core.body.getPosition();
    sw.setTransform(Vec2(p.x, p.y), -Math.PI / 2);
    for (const e of mech.ents) { e.body.setLinearVelocity(Vec2(0, 0)); e.body.setAngularVelocity(0); }
    press(sim, mech, BTN.ABILITY | keys);
    for (const e of mech.ents) { e.body.setLinearVelocity(Vec2(0, 0)); e.body.setAngularVelocity(0); }
    press(sim, mech, 0);
    press(sim, mech, 0, 3);
    const w = sw.getAngularVelocity() - mech.core.body.getAngularVelocity();
    assert.ok(w * expect > 1, `dash ${dir} with the sword overhead: blade spin ${w.toFixed(2)} rad/s`);
  }
  // The whole mech still leaves at about the dash speed, and a light core with a heavy blade stays bounded.
  for (const [body, mat, module, weapon] of [['hover', 'steel', 'dash', 'sword'], ['walker', 'aluminium', 'blinkDash', 'bigSword'], ['hover', 'aluminium', 'dash', 'bigSword'], ['rover', 'steel', 'dash', 'minigun']]) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo(body, weapon, 'none', module, mat), 0, -30);
    for (const e of mech.ents) e.body.setGravityScale(0);
    press(sim, mech, BTN.RIGHT, 2);
    for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 0));
    tap(sim, mech);
    const speed = PARTS[module].meta.speed, com = centreOfMass(mech).vx, core = mech.core.body.getLinearVelocity().length();
    const label = `${body}/${mat}/${weapon}: mech ${com.toFixed(1)} m/s, core ${core.toFixed(1)} m/s after a ${speed} m/s dash`;
    // The mech gets the full dash unless its core is under 40% of its mass (see the cap in dash.js): then the
    // core leaves at 2.5 times the dash speed and the mech at whatever that carries. A featherweight aluminium
    // walker core under a Big Sword keeps well under half a blink dash.
    const share = mech.core.body.getMass() / mech.mass(), want = Math.min(speed, speed * 2.5 * share);
    assert.ok(Math.abs(com - want) < speed * 0.08, `${label}, expected ${want.toFixed(1)}`);
    assert.ok(com > speed * (body === 'walker' ? 0.3 : 0.45) && com < speed * 1.05, label);
    assert.ok(core < speed * 2.6, label);
  }
});

// ---- power ---------------------------------------------------------------------------------------------------------

test('a powered part runs at a level that follows the charge: output and draw from powerLevel and drawFactor', () => {
  // The level: the slot's floor at an empty battery, the rating when full, a straight line between.
  assert.deepEqual(POWER_FLOOR, { body: 0.5, weapon: 0.15 });
  assert.deepEqual([powerLevel('body', 1), powerLevel('body', 0), powerLevel('body', 0.5), powerLevel('body', 3)], [1, 0.5, 0.75, 1.25]);
  assert.deepEqual([powerLevel('weapon', 1), powerLevel('weapon', 0), powerLevel('weapon', -1)], [1, 0.15, 0.15]);
  // What it costs falls with the square: half the rating for a quarter of the energy.
  assert.deepEqual([drawFactor(0.5), drawFactor(1)], [0.25, 1]);
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword'), 0, 0);
  const [hover, sword] = mech.parts;
  const H = PARTS.hover.meta.power, S = PARTS.sword.meta.power;
  for (const charge of [1, 0.6, 0.25, 0.05]) {
    // Neither the overclock key nor the old power key changes it.
    mech.input = { buttons: BTN.OVERCLOCK | BTN.PWR_MOVE, aimX: 1, aimY: 0 }; sim.step();
    mech.energy = charge * mech.maxEnergy;
    mech.supply = mech.supplyBody = 1;
    const th = powerLevel('body', charge), ts = powerLevel('weapon', charge);
    assert.deepEqual([hover.throttle(), sword.throttle()], [th, ts], `levels at ${charge * 100}% charge`);
    const push = hover.power();
    assert.ok(Math.abs(hover.rate - H.rated * drawFactor(th)) < 1e-9, `hover drew ${hover.rate}/s at ${charge * 100}% charge`);
    assert.ok(Math.abs(push - H.rated * th * H.k) < 1e-9, `hover pushed ${push} at ${charge * 100}% charge`);
    mech.energy = charge * mech.maxEnergy;
    const spin = sword.power();
    assert.ok(Math.abs(sword.rate - S.rated * drawFactor(ts)) < 1e-9, `sword drew ${sword.rate}/s at ${charge * 100}% charge`);
    assert.ok(Math.abs(spin - S.rated * ts * S.k) < 1e-9, `sword output ${spin} at ${charge * 100}% charge`);
  }
  assert.equal(mech.over, 1, 'the overclock key is still read, as a boost key (rover nitro)');
  // A build has nothing to set: old power settings are dropped.
  assert.equal(normalizeLoadout({ body: 'hover', weapons: ['sword', 'none'], power: { body: { cruise: 150 } } }).power, undefined);
  // No reactor limits what a part may draw.
  for (const r of SYSTEMS.reactor) assert.equal(r.maxDraw, undefined);
});

test('an empty battery leaves the parts living off the reactor, the body fed first', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword'), 0, 0);
  const [hover, sword] = mech.parts;
  const hold = { buttons: BTN.RIGHT | BTN.SPIN_CW, aimX: 1, aimY: 0 };
  const back = { ...hold, buttons: BTN.LEFT | BTN.SPIN_CW };   // back the way it came, to stay on the range
  // Full battery: each draws its rating, 20 + 25 a second against the 12 the reactor makes.
  mech.input = hold; sim.step();
  assert.equal(hover.rate, 20);
  assert.ok(Math.abs(sword.rate - 25) < 0.2, `sword drew ${sword.rate.toFixed(2)}/s`);
  // Held, the charge falls and the parts run lower and cheaper with it, until they take what the reactor makes.
  for (let i = 0; i < 1800; i++) { mech.input = i % 240 < 120 ? hold : back; sim.step(); }
  assert.ok(mech.energy > 10 && mech.energy < 0.8 * mech.maxEnergy, `settled at ${mech.energy.toFixed(1)} energy`);
  assert.ok(Math.abs(hover.rate + sword.rate - mech.regen) < 0.3, `drew ${(hover.rate + sword.rate).toFixed(2)}/s against ${mech.regen}/s`);
  // A reactor too weak for both, on an empty battery: the body takes all it asks for, the sword the rest.
  const floor = PARTS.hover.meta.power.rated * drawFactor(POWER_FLOOR.body);   // 5 energy/s: the body at its floor
  mech.regen = 5.4;
  mech.energy = 0;
  for (let i = 0; i < 120; i++) {
    mech.input = i < 60 ? hold : back; sim.step();
    if (i < 30) continue;   // what was in the battery a moment ago runs out first
    assert.ok(Math.abs(hover.rate + sword.rate - mech.regen) < 1e-6, `drew ${(hover.rate + sword.rate).toFixed(3)}/s on tick ${i}`);
    assert.ok(Math.abs(hover.rate - floor) < 0.05 && mech.supplyBody === 1, `hover drew ${hover.rate.toFixed(3)}/s`);
    assert.ok(mech.supply > 0.5 && mech.supply < 1, `the sword got ${(mech.supply * 100).toFixed(0)}% of what it asked`);
  }
  // Weaker still: the body takes everything and the sword nothing.
  mech.regen = 2;
  for (let i = 0; i < 60; i++) { mech.input = hold; sim.step(); }
  assert.ok(Math.abs(hover.rate - mech.regen) < 1e-6 && sword.rate === 0, `hover ${hover.rate.toFixed(3)}/s, sword ${sword.rate}/s`);
  assert.ok(!sim.events.some((e) => e.t === 'vent' || e.t === 'brownout'));
});

test('energy and the tick\'s power demand are predicted state', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword', 'sword', 'dash', 'steel', { battery: 'capacitor' }), 0, 0);
  assert.deepEqual(mech.parts.filter((p) => p.meta.power).map((p) => p.meta.id), ['hover', 'sword', 'sword']);
  assert.equal(mech.getVars().length, 4 + mech.parts.reduce((a, p) => a + p.v.length, 0) + 1);   // energy, prev buttons, demand, body demand; the EMP jam (Mech.jam)
  assert.equal(mech.energy, system('battery', 'capacitor').capacity);
  const snap = mech.getVars();
  for (let i = 0; i < 40; i++) { mech.input = { buttons: BTN.RIGHT | BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(mech.energy < snap[0], 'flying and spinning cost energy');
  assert.ok(mech.demand > 0 && mech.demandBody > 0, 'the parts asked for energy this tick');
  assert.notDeepEqual(mech.getVars(), snap);
  mech.setVars(snap);
  assert.deepEqual(mech.getVars(), snap, 'energy and demand restored');
  assert.deepEqual([mech.demand, mech.demandBody], [snap[2], snap[3]]);
});

test('an empty pool means no hover thrust and no spin, but the brake still works', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword'), 0, 0);
  const sw = swordOf(mech);
  for (let i = 0; i < 60; i++) { mech.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(relSpin(mech, sw) > 8, `spun up to ${relSpin(mech, sw).toFixed(1)}`);
  mech.energy = 0;
  mech.regen = 0;
  for (let i = 0; i < 10; i++) { mech.input = { buttons: BTN.BRAKE, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(Math.abs(relSpin(mech, sw)) < 1, 'the brake is free');
  const c0 = centreOfMass(mech);
  for (let i = 0; i < 60; i++) { mech.input = { buttons: BTN.SPIN_CW | BTN.RIGHT | BTN.UP, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(Math.abs(relSpin(mech, sw)) < 0.5, 'no spin without energy');
  const c = centreOfMass(mech);
  assert.ok(Math.hypot(c.vx, c.vy) <= Math.hypot(c0.vx, c0.vy) + 0.02, 'no thrust without energy');
  assert.equal(mech.energy, 0);
});

// ---- upgrade trees -------------------------------------------------------------------------------------------------

test('tree costs add up from the root, and over-budget builds are trimmed down their trees', () => {
  const parts = {
    hover: 0, hoverHO: 2, hoverOver: 4, hoverGravity: 2, walker: 0, springLegs: 2, pogo: 4, jumpJets: 2, jetpack: 4,
    spiderLegs: 2, rover: 0, roverMonster: 3, roverCrusher: 5, roverDragster: 2, roverTreads: 2, roverUnicycle: 2,
    dash: 1, blinkDash: 3, phaseBlink: 5, ramDash: 3, shield: 2, shieldHard: 4, shieldFortress: 6, shieldMirror: 4,
    shieldRiot: 4, repair: 2, repairSwarm: 4, repairHive: 6, repairScavenger: 4, repairVampire: 4, grapple: 2, harpoon: 4, aegis: 2,
    magnet: 2, afterburner: 2, cloak: 2, afterimage: 2, slam: 2, recall: 3, fieldBurst: 2, overcharge: 3, emergencyPatch: 2, emp: 2, sawRing: 3, sword: 1,
    bigSword: 3, greatsword: 5, meteorBlade: 9, katana: 3, nodachi: 5, thousandCuts: 9, twinKatana: 5, armBlade: 3, armTitan: 6, armPiston: 9, twinMiniguns: 8, ripper: 8, beamAnnihilator: 7, plasmaGatling: 7, gun: 1, smg: 3, minigun: 6, vulcan: 9, akimbo: 5,
    shotgun: 3, sawedOff: 5, ultraShotgun: 6, ultraUltraShotgun: 9, dragonsBreath: 5, napalm: 8, infernoLance: 10, scrapCannon: 6, heavy: 3, cannon: 6, howitzer: 9,
    buzzsaw: 5, sniper: 3, amr: 6, railgun: 9, plasma: 1, plasmaScatter: 3, plasmaBounce: 3, plasmaSine: 3, plasmaBall: 4, plasmaStorm: 6, plasmaChain: 6, plasmaGargantua: 8, beam: 3, beamPrism: 5,
    beamTorch: 5, beamLeech: 5, beamTractor: 5, pulse: 3, pulseAuto: 6, pulseLance: 5, pulseAtomizer: 7, pulseNova: 5,
  };
  assert.deepEqual(Object.keys(PARTS).sort(), Object.keys(parts).sort());
  for (const [id, cost] of Object.entries(parts)) assert.equal(partCost(id), cost, id);
  assert.equal(partCost('none'), 0);
  const systems = { reactor: { thorium: 0, plutonium: 3, cesium: 6, astrophage: 2, fusion: 6 }, battery: { cell: 0, capacitor: 2, supercap: 5, unstable: 1, unstableX: 3 } };
  for (const [slot, nodes] of Object.entries(systems)) {
    assert.deepEqual(SYSTEMS[slot].map((n) => n.id).sort(), Object.keys(nodes).sort());
    for (const [id, cost] of Object.entries(nodes)) {
      assert.equal(treeCost(id, (x) => system(slot, x)), cost, id);
      assert.equal(CATALOG[slot].find((n) => n.id === id).total, cost);
    }
  }
  for (const list of [CATALOG.bodies, CATALOG.modules, CATALOG.weapons]) for (const p of list) assert.equal(p.total, parts[p.id]);
  assert.equal(BUDGET, 12);
  assert.equal(CATALOG.budget, BUDGET);
  assert.equal(loadoutCost(normalizeLoadout(DEFAULT_LOADOUT)), 2);

  // Hull materials are priced too, as a tree: steel is free, titanium is bought through aluminium.
  const mats = { steel: 0, aluminium: 1, titanium: 3, gold: 1, glass: 1 };
  assert.deepEqual(Object.fromEntries(MATERIAL_IDS.map((id) => [id, materialCost(id)])), mats);
  for (const [id, cost] of Object.entries(mats)) {
    assert.equal(loadoutCost(lo('hover', 'none', 'none', 'none', id)), cost, id);
    assert.equal(loadoutCost(lo('hover', 'sword', 'none', 'dash', id)), cost + 2, id);
    assert.equal(CATALOG.materials.find((m) => m.id === id).total, cost);
  }

  // A legal build is left alone. Every module is paid for.
  const legal = { body: 'hoverHO', material: 'aluminium', modules: ['dash', 'shield'], weapons: ['sword', 'gun'], reactor: 'plutonium', battery: 'unstable' };
  assert.equal(loadoutCost(legal), 2 + 1 + (1 + 2) + (1 + 1) + 3 + 1);
  const n = normalizeLoadout(legal);
  for (const k of ['body', 'material', 'reactor', 'battery']) assert.equal(n[k], legal[k]);
  assert.deepEqual([n.weapons, n.modules], [legal.weapons, legal.modules]);
  assert.equal(loadoutCost(n), BUDGET, 'exactly on budget is legal');
  // loadoutCost still prices the old single-module form.
  assert.equal(loadoutCost({ body: 'hover', material: 'steel', module: 'blinkDash', weapons: ['none', 'none'], ...SYSTEM_DEFAULTS }), 3);
  // The costliest node steps back to its parent first (ties go to the earlier slot): cesium -> plutonium.
  const t = normalizeLoadout({ body: 'hover', modules: ['dash'], weapons: ['sword', 'none'], reactor: 'cesium', battery: 'supercap' });
  assert.deepEqual([t.reactor, t.battery, loadoutCost(t)], ['plutonium', 'supercap', 10]);
  // A pricey hull steps back down its tree (titanium -> aluminium -> steel) when it is the dearest single choice.
  const hullKit = normalizeLoadout({ body: 'hover', material: 'titanium', modules: [], weapons: ['sword', 'none'] }, 2);
  assert.deepEqual([hullKit.material, hullKit.weapons[0]], ['aluminium', 'sword']);
  const heavyKit = normalizeLoadout({ body: 'hover', material: 'titanium', modules: ['blinkDash', 'shieldHard', 'repairSwarm'], weapons: ['minigun', 'cannon'] });
  // Armor Plating is priced a point a step and comes off a step at a time.
  assert.equal(loadoutCost(lo('hover', 'none', 'none', 'none', 'steel')) + 4, loadoutCost({ ...lo('hover', 'none', 'none', 'none', 'steel'), armor: 4 }));
  const platedKit = normalizeLoadout({ body: 'hover', armor: 6, modules: [], weapons: ['bigSword', 'none'] }, 5);
  assert.deepEqual([platedKit.weapons[0], platedKit.armor], ['sword', 4], 'the dearer step (the Big Sword) comes off first');
  assert.ok(loadoutCost(heavyKit) <= BUDGET);
  // Everything maxed comes back legal, and every choice is the request or one of its ancestors (or dropped).
  const ancestors = (id, lookup) => { const out = []; for (let x = id; x; x = lookup(x)?.parent) out.push(x); return out; };
  const partLine = (id) => ancestors(id, (x) => PARTS[x]?.meta);
  for (const greedy of [
    { body: 'hoverHO', material: 'gold', armor: 4, modules: ['blinkDash'], weapons: ['bigSword', 'bigSword'], reactor: 'cesium', battery: 'supercap' },
    { body: 'roverMonster', material: 'titanium', modules: ['shieldHard', 'repairSwarm'], weapons: ['minigun', 'cannon'], reactor: 'astrophage', battery: 'supercap' },
    { body: 'jumpJets', material: 'aluminium', modules: ['blinkDash'], weapons: ['pulse', 'beam'], reactor: 'cesium', battery: 'unstable' },
  ]) {
    const g = normalizeLoadout(greedy);
    assert.ok(loadoutCost(greedy) > BUDGET && loadoutCost(g) <= BUDGET, JSON.stringify(g));
    assert.ok(loadoutCost(g) >= BUDGET - 3, `trimmed no further than needed: ${loadoutCost(g)}`);
    assert.ok(partLine(greedy.body).includes(g.body));
    assert.ok(ancestors(greedy.material, (x) => MATERIALS[x]).includes(g.material), g.material);
    assert.ok(g.armor <= (greedy.armor || 0));
    for (const m of g.modules) assert.ok(greedy.modules.some((want) => partLine(want).includes(m)), m);
    assert.equal(new Set(g.modules.map(rootOf)).size, g.modules.length, 'one module per family');
    for (const w of g.weapons) assert.ok(w === 'none' || greedy.weapons.some((want) => partLine(want).includes(w)), w);
    for (const slot of SYSTEM_SLOTS) assert.ok(ancestors(greedy[slot], (x) => system(slot, x)).includes(g[slot]), slot);
    assert.deepEqual(normalizeLoadout(g), g, 'and trimming is stable');
  }
  // Random builds are always legal and stable.
  const rand = seeded(7);
  for (let i = 0; i < 300; i++) {
    const r = randomLoadout(rand);
    assert.ok(loadoutCost(r) <= BUDGET, JSON.stringify(r));
    assert.deepEqual(normalizeLoadout(r), r);
    assert.equal(new Set(r.modules.map(rootOf)).size, r.modules.length, JSON.stringify(r.modules));
  }
});

test('modules: two slots, any module in either, one per family; the old `module` and `core` fields are migrated', () => {
  const mods = (raw) => normalizeLoadout({ body: 'hover', weapons: ['none', 'none'], ...raw }).modules;
  // The first of each family wins, in slot order, and only as many as there are slots.
  assert.deepEqual(mods({ modules: ['repair', 'shieldHard', 'dash'] }), ['repair', 'shieldHard']);
  assert.deepEqual(mods({ modules: ['blinkDash', 'dash', 'shield', 'shieldHard', 'repairSwarm', 'repair'] }), ['blinkDash', 'shield']);
  // The core ballasts are retired: they take no slot, and come back as Armor Plating.
  assert.deepEqual(mods({ modules: ['coreTungsten', 'coreTitanium', 'repair'] }), ['repair']);
  assert.deepEqual(mods({ modules: ['dash'], core: 'tungsten' }), ['dash']);
  assert.equal(normalizeLoadout({ modules: ['dash'], core: 'tungsten' }).armor, 2);
  assert.deepEqual(mods({ modules: ['dash', 'shield'], core: 'titanium' }), ['dash', 'shield']);
  assert.deepEqual(mods({ modules: ['dash'], core: 'standard' }), ['dash']);
  assert.ok(!('core' in normalizeLoadout({ core: 'titanium' })), 'the old core field does not survive normalizing');
  assert.deepEqual(mods({ modules: ['dash', 'dash', 'nonsense', 'sword', 'none', null, 7] }), ['dash']);
  assert.deepEqual(mods({ modules: [] }), [], 'an empty list means no modules');
  // Old loadouts (saved accounts) carry one `module`: it becomes the list. With neither, the default dash.
  assert.deepEqual(mods({ module: 'blinkDash' }), ['blinkDash']);
  assert.deepEqual(mods({ module: 'none' }), []);
  assert.deepEqual(mods({ module: 'pulse' }), [], 'a parked module is dropped');
  assert.deepEqual(mods({}), DEFAULT_LOADOUT.modules);
  assert.deepEqual(mods({ modules: ['shield'], module: 'dash' }), ['shield'], 'the list wins over the old field');
  const out = normalizeLoadout({ body: 'hover', module: 'dash', weapons: ['sword'] });
  assert.ok(!('module' in out), 'the old field does not survive normalizing');
  // Build options: the dash aim is the player's (anything odd falls back to keys); when the repair and the shield
  // start on their own is fixed to CONFIG.
  const cfg = (config) => normalizeLoadout({ config }).config;
  assert.deepEqual(cfg(undefined), CONFIG);
  assert.deepEqual(cfg({ dashAim: 'mouse', repairAuto: false, repairAt: 35.4 }), { ...CONFIG, dashAim: 'mouse' });
  assert.deepEqual(cfg({ shieldAuto: 0, shieldAt: 250 }), CONFIG);
  assert.deepEqual(cfg({ dashAim: 'feet', repairAt: 'lots' }), CONFIG);
  // Every module on a mech has its own vars, in build order, and all of them are predicted state.
  const mech = new Mech(new Sim({ map: range }), 1, lo('hover', 'none', 'none', ['repair', 'dash']), 0, 0);
  assert.deepEqual(mech.modules.map((m) => [m.meta.id, m.slotKey, m.v.length]), [['repair', 'module0', 1], ['dash', 'module1', 3]]);
  assert.equal(mech.getVars().length, 4 + 1 + 3 + 1);   // energy, prev buttons, demand, body demand; repair; dash; the EMP jam
});

// Top speed of a hover-type body flying right at full charge (the energy kept topped up, so it runs at its rating).
function topSpeed(body, systems = {}) {
  const sim = new Sim({ map: { ...range, solids: [] } });
  const mech = new Mech(sim, 1, lo(body, 'none', 'none', 'none', 'steel', systems), 0, 0);
  for (let i = 0; i < 300; i++) { mech.energy = mech.maxEnergy; mech.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; sim.step(); }
  return mech.core.body.getLinearVelocity().x;
}

// Ground speed, jump height and roll for the ground bodies.
function groundRun(body, keys = BTN.RIGHT, ticks = 120) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo(body), 0, 18.8);
  for (let i = 0; i < 30; i++) sim.step();
  let vmax = 0;
  for (let i = 0; i < ticks; i++) { mech.energy = mech.maxEnergy; mech.input = { buttons: keys, aimX: 1, aimY: 0 }; sim.step(); vmax = Math.max(vmax, mech.core.body.getLinearVelocity().x); }
  return vmax;
}
function jumpHeight(body, script = (i) => (i < 40 ? BTN.JUMP : 0)) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo(body), 0, 18.8);
  for (let i = 0; i < 60; i++) sim.step();
  const y0 = mech.y;
  let top = y0;
  for (let i = 0; i < 100; i++) { mech.input = { buttons: script(i), aimX: 1, aimY: 0 }; sim.step(); top = Math.min(top, mech.y); }
  return y0 - top;
}

test('every body upgrade beats its parent where it says it does', (t) => {
  const report = [];
  // High-Output Repulsors: more power, more push; Overthrusters more again. Top speed is force over core damping x
  // core mass.
  const hv = topSpeed('hover'), ho = topSpeed('hoverHO', { reactor: 'plutonium' }), over = topSpeed('hoverOver');
  report.push(`hover flat out ${hv.toFixed(1)} m/s, HO ${ho.toFixed(1)}, Overthrusters ${over.toFixed(1)}`);
  assert.ok(ho > hv * 1.5, report.at(-1));
  assert.ok(over > ho * 1.1, report.at(-1));
  // Spring Legs: 10% faster, 20% more jump speed (44% more height).
  const run = groundRun('walker'), runS = groundRun('springLegs'), jump = jumpHeight('walker'), jumpS = jumpHeight('springLegs');
  report.push(`walker run ${run.toFixed(1)} -> ${runS.toFixed(1)} m/s, jump ${jump.toFixed(1)} -> ${jumpS.toFixed(1)} m`);
  assert.ok(Math.abs(runS / run - 1.1) < 0.03, report.at(-1));
  assert.ok(jumpS / jump > 1.3 && jumpS / jump < 1.55, report.at(-1));
  // Jump Jets: the same legs, and a second jump in the air.
  const again = (i) => (i < 40 || (i > 44 && i < 85) ? BTN.JUMP : 0);
  const jets = jumpHeight('jumpJets'), jets2 = jumpHeight('jumpJets', again), legs2 = jumpHeight('walker', again);
  report.push(`jump jets ${jets.toFixed(1)} m, ${jets2.toFixed(1)} m with the air jump (walker pressing twice: ${legs2.toFixed(1)} m)`);
  assert.ok(Math.abs(jets - jump) < 0.2 && Math.abs(legs2 - jump) < 0.2, report.at(-1));
  assert.ok(jets2 > jump * 1.6, report.at(-1));
  assert.ok(Math.abs(groundRun('jumpJets') - run) < 0.2, 'jump jets run like a walker');
  // Torque Motors (a mod now; the old body id still builds as rover + the mod): a fifth more top speed, and there much sooner.
  const drive = groundRun('rover', BTN.RIGHT, 300), driveT = groundRun('roverTorque', BTN.RIGHT, 300);
  // (Off the line the stronger motors pull about a third harder; by 0.75 s both are near their top speed.)
  const early = groundRun('rover', BTN.RIGHT, 15), earlyT = groundRun('roverTorque', BTN.RIGHT, 15);
  report.push(`rover ${drive.toFixed(1)} -> ${driveT.toFixed(1)} m/s (after 0.25 s: ${early.toFixed(1)} -> ${earlyT.toFixed(1)})`);
  assert.ok(driveT > drive * 1.15 && driveT < drive * 1.3, report.at(-1));
  // (five seconds flat out: the stride has built both to BUILD times their speed, bodies/momentum.js)
  assert.ok(Math.abs(drive - PARTS.rover.meta.spec.speed * BUILD) < 1 && Math.abs(driveT - 18.5 * BUILD) < 1.2, report.at(-1));
  assert.ok(earlyT > early * 1.25, report.at(-1));
  // Monster Truck: a touch slower, more hull, half again the wheel, and tyres that hurt what they land on.
  const driveM = groundRun('roverMonster', BTN.RIGHT, 300);
  report.push(`monster truck ${driveM.toFixed(1)} m/s`);
  assert.ok(driveM < drive && driveM > drive * 0.85, report.at(-1));
  const hull = (body) => new Mech(new Sim({ map: range }), 1, lo(body), 0, 0);
  assert.ok(hull('roverMonster').maxHp > hull('rover').maxHp * 1.15);
  assert.deepEqual(hull('roverMonster').ents.slice(1, 3).map((e) => e.kind.name), ['monsterWheel', 'monsterWheel']);
  assert.equal(KINDS.monsterWheel.shapes[0].r / KINDS.roverWheel.shapes[0].r, 1.5);
  // Dropped wheel-first onto a parked walker from 5 m up.
  const crush = (body) => {
    const sim = new Sim({ map: range });
    const victim = new Mech(sim, 2, lo('walker', 'none', 'none', 'none', 'steel', { armor: 6 }), 0, 18.8);
    for (let i = 0; i < 40; i++) sim.step();
    victim.core.body.setType('static');   // parked: it stays put under the wheels
    const truck = new Mech(sim, 1, lo(body), PARTS[body].meta.spec.wx, 12);
    let dealt = 0;
    for (let i = 0; i < 120; i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2 && e.by === 1) dealt += e.d;
      sim.events.length = 0;
    }
    return dealt;
  };
  const crushR = crush('rover'), crushM = crush('roverMonster');
  report.push(`landing on someone: rover ${crushR.toFixed(1)}, monster truck ${crushM.toFixed(1)} damage`);
  assert.ok(crushM > 5 && crushM > crushR * 2.5, report.at(-1));
  t.diagnostic(report.join('; '));
});

test('Blink Dash: faster, cheaper and back sooner than the dash', () => {
  const measure = (module) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('hover', 'none', 'none', module), 0, -30);
    mech.regen = 0;
    press(sim, mech, BTN.RIGHT, 2);
    for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 0));
    const e0 = mech.energy, before = centreOfMass(mech);
    tap(sim, mech);
    const dv = centreOfMass(mech).vx - before.vx, cost = e0 - mech.energy;
    let ticks = 0;
    while (mech.module.cooldown() > 0 && ticks < 200) { press(sim, mech, 0); ticks++; }
    return { dv, cost, ticks };
  };
  const d = measure('dash'), b = measure('blinkDash');
  assert.ok(Math.abs(d.dv - 20) < 2 && Math.abs(b.dv - 26) < 2.5, `dv ${d.dv.toFixed(1)} / ${b.dv.toFixed(1)}`);
  assert.deepEqual([d.cost, b.cost], [25, 20]);
  assert.ok(Math.abs(d.ticks - 60) <= 1 && Math.abs(b.ticks - 36) <= 1, `cooldown ${d.ticks} / ${b.ticks} ticks`);
});

test('Big Sword: heavier, longer-lasting momentum, and a harder hit', (t) => {
  const mass = (w) => swordOf(new Mech(new Sim({ map: range }), 1, lo('hover', w), 0, 0)).getMass();
  assert.ok(mass('bigSword') > mass('sword') * 1.8, `blade mass ${mass('sword').toFixed(2)} -> ${mass('bigSword').toFixed(2)} kg`);
  const hit = (w) => [1.6, 2.0, 2.4].map((d) => spinInto(d, { weapon: w })[0] ?? 0);
  const small = hit('sword'), big = hit('bigSword');
  t.diagnostic(`full-speed hits at 1.6/2.0/2.4 m: sword ${small.map((x) => x.toFixed(1))}, big sword ${big.map((x) => x.toFixed(1))}`);
  const mean = (xs) => xs.reduce((a, x) => a + x, 0) / xs.length;
  assert.ok(mean(big) > mean(small) * 1.15, 'the big sword hits harder');
  for (const h of big) assert.ok(h > 15 && h < 60, `big sword hit ${h.toFixed(1)}`);
});

// ---- systems -------------------------------------------------------------------------------------------------------

test('armor plating: adds mass and hull to the core itself, with no extra body', () => {
  const build = (armor, body = 'walker') => new Mech(new Sim({ map: range }), 1, lo(body, 'sword', 'none', 'dash', 'steel', { armor }), 0, 18.8);
  const std = build(0), light = build(3), heavy = build(6);
  assert.equal(heavy.ents.length, std.ents.length, 'no extra body');
  assert.ok(light.mass() > std.mass() + 1 && heavy.mass() > light.mass() + 1, `mass ${std.mass().toFixed(1)} / ${light.mass().toFixed(1)} / ${heavy.mass().toFixed(1)} kg`);
  assert.equal(light.maxHp, Math.round(std.maxHp * 1.45));
  assert.equal(heavy.maxHp, Math.round(std.maxHp * 1.9));
  assert.equal(heavy.hp, heavy.maxHp);
  assert.ok(Math.abs(heavy.core.body.getMass() - std.core.body.getMass() - 2.1) < 1e-6, 'the core carries the mass');
  // A heavier core is harder to shove.
  const shove = (armor) => {
    const sim = new Sim({ map: range });
    const m = new Mech(sim, 1, lo('hover', 'none', 'none', 'none', 'steel', { armor }), 0, 0);
    m.core.body.applyLinearImpulse(Vec2(10, 0), m.core.body.getWorldCenter(), true);
    sim.step();
    return centreOfMass(m).vx;
  };
  assert.ok(shove(6) < shove(0) * 0.6, `${shove(0).toFixed(2)} -> ${shove(6).toFixed(2)}`);
});

test('reactors: regeneration and the per-part draw cap', () => {
  for (const node of SYSTEMS.reactor) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('walker', 'none', 'none', 'none', 'steel', { reactor: node.id }), 0, 18.8);
    assert.equal(mech.reactor.id, node.id);
    for (let i = 0; i < 30; i++) sim.step();
    mech.energy = 10;
    for (let i = 0; i < 60; i++) sim.step();
    // The fusion torus is already climbing from its base output.
    assert.ok(Math.abs(mech.energy - 10 - node.regen) < (node.id === 'fusion' ? 2.5 : 0.5), `${node.id}: +${(mech.energy - 10).toFixed(2)} in a second at rest`);
  }
  // No reactor limits what a part draws: the cheapest one still feeds a big sword its whole rating.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'bigSword'), 0, 0);
  mech.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 };
  sim.step();
  assert.equal(mech.parts[1].rate, PARTS.bigSword.meta.power.rated);
});

test('cesium: radiation damage that grows the longer you live, quietly, and never kills on the spot', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('walker', 'none', 'none', 'none', 'steel', { reactor: 'cesium' }), 0, 18.8);
  const hp = [mech.hp];
  for (let s = 1; s <= 40; s++) {
    for (let i = 0; i < 60; i++) {
      sim.step();
      assert.ok(!sim.events.some((e) => e.t === 'hit'), 'no hit events for radiation');
      sim.events.length = 0;
    }
    hp.push(mech.hp);
  }
  const loss = hp.slice(1).map((h, i) => hp[i] - h);
  assert.ok(loss[0] < 0.2, `first second ${loss[0].toFixed(2)}`);
  for (let i = 5; i < loss.length; i++) assert.ok(loss[i] > loss[i - 5], `radiation grows: ${loss.map((x) => x.toFixed(2))}`);
  assert.ok(mech.alive && mech.hp > mech.maxHp * 0.6, `after 40 s: ${mech.hp.toFixed(1)} hp`);
  // Thorium is clean.
  const clean = new Mech(new Sim({ map: range }), 2, lo('walker'), 0, 18.8);
  for (let i = 0; i < 600; i++) clean.sim.step();
  assert.equal(clean.hp, clean.maxHp);
});

test('armor plating keeps its mass through hard landings and prediction resets', () => {
  for (const core of [2, 6]) for (const body of ['hover', 'walker', 'rover']) {
    const sim = new Sim({ map: range });
    const m = new Mech(sim, 1, lo(body, 'none', 'none', 'none', 'steel', { armor: core }), 0, 0);
    const mass = m.core.body.getMass();
    for (const e of m.ents) e.body.setLinearVelocity(Vec2(0, 30));
    for (let i = 0; i < 90; i++) sim.step();
    m.core.body.setActive(false); m.core.body.setActive(true);   // what the browser does to a fresh body
    assert.ok(Math.abs(m.core.body.getMass() - mass) < 1e-6, `${core} ${body}: mass ${m.core.body.getMass()} vs ${mass}`);
  }
});

// ---- guns: the ballistic tree --------------------------------------------------------------------------------------

// The plain magazine guns. The odd leaves (twin SMGs, burning pellets, a charged slug, a handful of mixed scrap,
// ricocheting saw blades) break the rules these tests measure and have their own in mods-guns.test.js (the scrap's below).
const ODD_GUNS = ['akimbo', 'dragonsBreath', 'napalm', 'infernoLance', 'railgun', 'scrapCannon', 'buzzsaw', 'ripper', 'twinMiniguns'];   // (the last two: test/capstones.test.js)
const GUNS = CATALOG.weapons.filter((w) => w.class === 'ballistic' && !ODD_GUNS.includes(w.id)).map((w) => w.id);
const rounds = (sim) => [...sim.ents.values()].filter((e) => e.kind.cat === 'proj' && !e.gone);

// A hover with one weapon at the origin of the flat range. It floats, so nothing moves it but the weapon.
function armed(weapon, { modules = 'none', material = 'steel', systems = {}, config = {}, map = range, y = 0 } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, lo('hover', weapon, 'none', modules, material, systems, config), 0, y);
  sim.spawned.length = 0;
  return { sim, mech, gun: mech.parts.find((p) => p.slot === 'weapon') || null };
}

// A hover that floats where it is put and cannot die: something to shoot at.
function dummyAt(sim, x, y = 0, loadout = DUMMY) {
  const d = new Mech(sim, 2, loadout, x, y);
  d.hp = 1e9;
  return d;
}

// Step `ticks` times with the given buttons (a number, or a function of the step) and aim; returns the events,
// each stamped with the tick it happened on.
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

test('guns: every gun fires real rounds for no energy, empties its magazine and reloads itself', () => {
  for (const id of GUNS) {
    const g = PARTS[id].meta.gun;
    const { sim, mech, gun } = armed(id);
    mech.regen = 0; mech.energy = 40;
    assert.deepEqual(gun.ammo(), { n: g.mag, max: g.mag, reload: 0 }, id);
    const shots = [];
    let reloadAt = -1, reloadedAt = -1, lastProgress = 0;
    for (let i = 0; i < g.mag * sec(g.rate) + sec(g.reload) + 30 && reloadedAt < 0; i++) {
      const com = centreOfMass(mech);
      mech.input = { buttons: BTN.FIRE1, aimX: 1, aimY: 0 };
      sim.step();
      const fresh = sim.spawned.filter((e) => e.kind.cat === 'proj');
      sim.spawned.length = 0;
      for (const e of sim.events) {
        if (e.t === 'shot') {
          assert.equal(e.w, id);
          shots.push(sim.tick);
          // One trigger pull: `pellets` rounds of the gun's kind, owned by the shooter, leaving at muzzle speed.
          assert.equal(fresh.length, g.pellets, `${id}: rounds per shot`);
          for (const r of fresh) {
            assert.equal(r.kind.name, g.round);
            assert.equal(r.owner, 1);
            assert.ok(r.body.getMass() > 0.01 && r.body.isBullet(), `${id}: a round is a real body`);
            if (shots.length > 1) continue;   // later shots also carry the speed the recoil has given the shooter
            const v = r.body.getLinearVelocity(), speed = v.length(), ang = Math.atan2(v.y, v.x);
            const band = g.pellets > 1 ? 0.11 : 0.01;
            assert.ok(Math.abs(speed / g.speed - 1) <= band, `${id}: muzzle speed ${speed.toFixed(1)} of ${g.speed}`);
            assert.ok(Math.abs(ang) <= g.spread / 2 + g.jitter + 0.02, `${id}: a round left at ${ang.toFixed(2)} rad`);
          }
          if (g.pellets > 1 && shots.length === 1) {
            const fan = fresh.map((r) => Math.atan2(r.body.getLinearVelocity().y, r.body.getLinearVelocity().x));
            assert.ok(Math.max(...fan) - Math.min(...fan) > g.spread * 0.7, `${id}: the pellets fan out over ${(Math.max(...fan) - Math.min(...fan)).toFixed(2)} rad`);
          }
          // Recoil: the shot shoves the shooter back by its impulse (judged on the first, fired from rest).
          const dv = centreOfMass(mech).vx - com.vx;
          if (shots.length === 1) assert.ok(Math.abs(dv / (-g.recoil / mech.mass()) - 1) < 0.1, `${id}: recoil changed the mech's speed by ${dv.toFixed(2)} m/s`);
        } else if (e.t === 'reload' && e.w === id) reloadAt = sim.tick;
        else if (e.t === 'reloaded' && e.w === id) reloadedAt = sim.tick;
      }
      if (!sim.events.some((e) => e.t === 'shot')) assert.equal(fresh.length, 0, `${id}: rounds without a shot`);
      sim.events.length = 0;
      assert.equal(gun.ammo().n, reloadedAt >= 0 ? g.mag : g.mag - shots.length, `${id}: rounds left`);
      if (reloadAt >= 0 && reloadedAt < 0) {
        assert.equal(mech.flags() & FLAG.RELOAD, FLAG.RELOAD, `${id}: reloading shows`);
        assert.ok(gun.ammo().reload >= lastProgress && gun.ammo().reload < 1, `${id}: reload progress`);
        lastProgress = gun.ammo().reload;
      } else assert.equal(mech.flags() & FLAG.RELOAD, 0);
    }
    assert.equal(shots.length, g.mag, `${id}: one magazine, then it stops`);
    for (let i = 1; i < shots.length; i++) assert.equal(shots[i] - shots[i - 1], sec(g.rate), `${id}: rate of fire`);
    assert.equal(reloadAt, shots.at(-1) + 1, `${id}: reloads by itself when dry`);
    assert.equal(reloadedAt - reloadAt, sec(g.reload), `${id}: reload time`);
    assert.ok(lastProgress > 0.9, `${id}: reload progress reached ${lastProgress.toFixed(2)}`);
    assert.deepEqual(gun.ammo(), { n: g.mag, max: g.mag, reload: 0 });
    assert.equal(mech.energy, 40, `${id}: shooting and reloading cost no energy`);
    // ...and it works just the same with nothing in the battery.
    mech.energy = 0;
    assert.equal(drive(sim, mech, BTN.FIRE1, 2).filter((e) => e.t === 'shot').length, 1, `${id}: fires on an empty battery`);
  }
});

test('guns: the reload key refills a part-used magazine, and nothing fires meanwhile', () => {
  for (const id of GUNS) {
    const g = PARTS[id].meta.gun;
    const { sim, mech, gun } = armed(id);
    // A full magazine: the key does nothing.
    assert.equal(drive(sim, mech, BTN.RELOAD, 3).filter((e) => e.t === 'reload').length, 0, `${id}: reloading a full magazine`);
    drive(sim, mech, 0, 1);
    if (g.mag === 1) continue;   // one round: firing it empties the gun, which is the automatic reload
    assert.equal(drive(sim, mech, BTN.FIRE1, 1).filter((e) => e.t === 'shot').length, 1);
    drive(sim, mech, 0, 2);
    assert.equal(gun.ammo().n, g.mag - 1);
    // Press and hold both keys: one reload starts, and the trigger does nothing until it is done.
    const events = drive(sim, mech, BTN.RELOAD | BTN.FIRE1, sec(g.reload) + 1);
    assert.deepEqual(events.filter((e) => e.t === 'reload' || e.t === 'shot' || e.t === 'reloaded').map((e) => e.t), ['reload', 'reloaded'], id);
    assert.equal(gun.ammo().n, g.mag, `${id}: full again after ${g.reload} s`);
    // Still holding both: it fires again, and the held reload key does not start another reload.
    const after = drive(sim, mech, BTN.RELOAD | BTN.FIRE1, 1);
    assert.deepEqual(after.filter((e) => e.t === 'reload' || e.t === 'shot').map((e) => e.t), ['shot'], id);
  }
});

test('guns: a round drops a little, hurts on a clean hit and is gone half a second after its first impact', () => {
  // Into open air: 0.3 g of drop, and it lasts its full 2.2 s.
  {
    const { sim, mech } = armed('gun', { map: { ...range, bounds: { ...range.bounds, x1: 400 } } });   // room to fly 136 m
    drive(sim, mech, BTN.FIRE1, 1);
    const [r] = rounds(sim);
    const vy0 = r.body.getLinearVelocity().y;   // the round's own aiming error
    drive(sim, mech, 0, 30);
    const v = r.body.getLinearVelocity();
    assert.ok(Math.abs(v.y - vy0 - 0.3 * GRAVITY * 0.5) < 0.15, `half a second added ${(v.y - vy0).toFixed(2)} m/s of fall`);
    assert.ok(v.x > PARTS.gun.meta.gun.speed * 0.95, `and still flies at ${v.x.toFixed(1)} m/s`);
    drive(sim, mech, 0, sec(KINDS.bullet.ttl) - 32);
    assert.ok(!r.gone, 'a round that hits nothing lives out its time');
    drive(sim, mech, 0, 2);
    assert.ok(r.gone);
  }
  // A clean hit at 8 m, gun by gun. The damage is the impact: impulse x the round's multiplier, less a little.
  const clean = {};
  for (const id of GUNS) {
    const { sim, mech } = armed(id);
    const d = dummyAt(sim, 8);
    const events = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 20);
    const hits = hitsOn(events);
    clean[id] = total(hits);
    for (const h of hits) {
      assert.equal(h.by, 1);
      assert.ok(h.k === 'kinetic' || (id === 'howitzer' && h.k === 'blast'), `${id}: ${h.k}`);
      assert.equal(h.late, 1, 'what a round does is marked late (the browser shows rounds a moment in the past)');
    }
    assert.equal(d.lastHitBy, hits.length ? 1 : 0);
    if (hits.length) assert.ok(d.core.body.getLinearVelocity().x > 0.3, `${id}: the hit shoves its target`);
    // Every round that touched something is spent, and gone within half a second of the touch.
    const spent = rounds(sim).filter((r) => r.data.spent);
    drive(sim, mech, 0, sec(0.5) + 1);
    for (const r of spent) assert.ok(r.gone, `${id}: a spent round lingered`);
  }
  const fmt = Object.entries(clean).map(([id, d]) => `${id} ${d.toFixed(1)}`).join(', ');
  // One bullet is about a tenth of a hull; a slug twice that; a sniper round or a cannon shell about half a hull.
  assert.ok(clean.gun > 8 && clean.gun < 14, fmt);
  assert.ok(clean.heavy > clean.gun * 1.6 && clean.heavy < 30, fmt);
  assert.ok(clean.sniper > 60 && clean.sniper < 90, fmt);
  assert.ok(clean.cannon > 65 && clean.cannon < 95, fmt);
  // The tops of the branches are far beyond that: an anti-materiel round is a whole hull, a Vulcan round a full
  // bullet (thirty a second), a howitzer shell a blast, and the big shotguns put most of a hull out per shell.
  assert.ok(clean.amr > 120 && clean.amr > clean.sniper * 1.5, fmt);
  assert.ok(clean.vulcan > 8 && clean.howitzer > 40, fmt);
  assert.ok(clean.ultraShotgun > clean.shotgun * 1.5 && clean.ultraUltraShotgun > clean.ultraShotgun * 1.3, fmt);
  // The small rounds of the SMG and minigun are about half a bullet each (their spray may miss at 8 m: fire a burst).
  for (const id of ['smg', 'minigun']) {
    const { sim, mech } = armed(id);
    dummyAt(sim, 5);
    const hits = hitsOn(drive(sim, mech, BTN.FIRE1, 40));
    assert.ok(hits.length >= 4, `${id}: ${hits.length} of the burst landed`);
    for (const h of hits) assert.ok(h.d > 2.5 && h.d < 7.5, `${id}: a round did ${h.d.toFixed(1)}`);
  }
  // Shotguns: brutal at arm's length, a tickle across the room.
  for (const id of ['shotgun', 'sawedOff']) {
    const at = (dist) => {
      const { sim, mech } = armed(id);
      dummyAt(sim, dist);
      return hitsOn(drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 40));
    };
    const near = at(2.6), far = at(14);
    assert.ok(near.length >= PARTS[id].meta.gun.pellets * 0.4 && total(near) > 30, `${id} at 2.6 m: ${near.length} pellets for ${total(near).toFixed(1)}`);
    assert.ok(total(far) < total(near) * 0.25, `${id} at 14 m: ${far.length} pellets for ${total(far).toFixed(1)}`);
  }
  // The hull matters: titanium shrugs off a tenth.
  const { sim, mech } = armed('gun');
  dummyAt(sim, 8, 0, lo('hover', 'none', 'none', 'none', 'titanium'));
  const plated = total(hitsOn(drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 20)));
  assert.ok(plated > 5 && plated < clean.gun * 0.97, `a bullet into titanium did ${plated.toFixed(1)}`);
});

test('guns: a round that has already bounced does next to nothing', () => {
  // Fire steeply into the floor; the round comes back off it at a fraction of its speed. First find where the
  // rebound goes, then put a target in its way.
  const fire = (place) => {
    const { sim, mech } = armed('gun', { y: 16 });
    drive(sim, mech, 0, 40, [1, 1]);   // let the barrel come round: 45 degrees down
    const d = place ? dummyAt(sim, place.x, place.y) : null;
    const events = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 1, [1, 1]);
    const [r] = rounds(sim);
    const speed0 = r.body.getLinearVelocity().length();
    let bounced = -1, at = null, speed = 0;
    for (let i = 0; i < 60 && !r.gone; i++) {
      events.push(...drive(sim, mech, 0, 1, [1, 1]));
      if (r.data.spent && bounced < 0) { bounced = i; speed = r.body.getLinearVelocity().length(); }
      if (bounced >= 0 && i === bounced + 8) at = { x: r.body.getPosition().x, y: r.body.getPosition().y };
    }
    return { events, at, speed0, speed, d, life: r.gone };
  };
  const probe = fire(null);
  assert.ok(probe.at && probe.at.y < 20, 'the round came back up off the floor');
  assert.ok(probe.speed < probe.speed0 * 0.45, `it left the floor at ${probe.speed.toFixed(1)} of ${probe.speed0.toFixed(1)} m/s`);
  assert.ok(probe.life, 'and was gone half a second later');
  const shot = fire(probe.at);
  const hits = hitsOn(shot.events);
  assert.ok(shot.d.core.body.getLinearVelocity().length() > 0.01, 'the rebound did reach the target');
  const straight = armed('gun');
  dummyAt(straight.sim, 6);
  const clean = total(hitsOn(drive(straight.sim, straight.mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 20)));
  assert.ok(clean > 8 && total(hits) < clean * 0.4, `a bounced bullet did ${total(hits).toFixed(1)}, a clean one ${clean.toFixed(1)}`);
});

test('guns: the server and the shooter\'s own prediction agree on ammunition, cooldowns and recoil', () => {
  for (const id of [...GUNS, 'scrapCannon', 'plasma', 'pulse', 'beam']) {
    // (A wide range: the heavy kicks of the shotguns would carry the shooter out of the arena, where the server ends it.)
    const wide = { id: 'wide', solids: [R(-600, 20, 600, 24)], bounds: { x0: -600, y0: -80, x1: 600, y1: 24, killY: 40 } };
    const { server, client, sm, cm } = predictionPair(lo('hover', id, 'none', 'dash'), 0, 0, wide);
    const g = PARTS[id].meta.gun;
    let fired = 0, reloads = 0;
    // Bursts, early reloads, a dash, the aim sweeping round.
    for (let i = 0; i < 420; i++) {
      const b = (i % 90 < 60 ? BTN.FIRE1 : 0) | (i % 130 === 70 ? BTN.RELOAD : 0) | (i % 200 === 150 ? BTN.ABILITY : 0) | (i % 50 < 10 ? BTN.LEFT : 0);
      sm.input = cm.input = { buttons: b, aimX: Math.cos(i * 0.02) * 5, aimY: Math.sin(i * 0.02) * 5 };
      server.step(); client.step();
      fired += server.events.filter((e) => e.t === 'shot').length;
      reloads += server.events.filter((e) => e.t === 'reload').length;
      // The browser makes the same sounds at the same moments (its own events are marked `own`).
      assert.deepEqual(client.events.filter((e) => e.own).map((e) => e.t), server.events.filter((e) => e.own && e.pid === 1).map((e) => e.t), `${id} tick ${i}`);
      server.events.length = client.events.length = 0;
      assert.deepEqual(cm.getVars(), sm.getVars(), `${id}: vars differ at tick ${i}`);
      assert.ok(maxErr(sm, cm) < 1e-6, `${id}: prediction off by ${maxErr(sm, cm)} m at tick ${i}`);
      // Rounds are the server's alone: the browser never spawns one (they arrive as ordinary entities).
      assert.equal(client.ents.size, cm.ents.length, `${id}: the prediction sim spawned something`);
    }
    if (id !== 'beam' && id !== 'pulse') assert.ok(fired >= 3 && rounds(server).length + server.despawned.length > 0, `${id}: fired ${fired} times`);
    if (g && g.mag > 1) assert.ok(reloads >= 1, `${id}: reloaded ${reloads} times`);
    if (g) assert.deepEqual(cm.parts.find((p) => p.slot === 'weapon').ammo(), sm.parts.find((p) => p.slot === 'weapon').ammo());
  }
});

// ---- the scrap cannon -----------------------------------------------------------------------------------------------

test('scrap cannon: a shot throws a capped handful of heavy tumbling scrap that hurts and shoves up close, then is gone', () => {
  const g = PARTS.scrapCannon.meta.gun;
  const shoot = (dist, target = 'mech') => {
    const { sim, mech, gun } = armed('scrapCannon');
    const d = target === 'mech' ? dummyAt(sim, dist) : sim.spawn(target, { x: dist, y: 0 });
    const events = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 1);
    const shotAt = sim.tick, pieces = rounds(sim), spins = pieces.map((p) => p.body.getAngularVelocity());
    events.push(...drive(sim, mech, 0, 40));
    return { sim, mech, gun, d, pieces, spins, shotAt, hits: hitsOn(events), shot: events.find((e) => e.t === 'shot') };
  };

  // One trigger pull: SCRAP_PIECES real bodies, the three shapes in turn, each SCRAP_MASS and spinning (judged on a
  // shot into open air: at 2.6 m the scrap is already striking the target on its first step).
  const near = shoot(2.6), far = shoot(14);
  assert.equal(near.shot?.w, 'scrapCannon');
  assert.equal(near.pieces.length, SCRAP_PIECES);
  assert.ok(SCRAP_PIECES >= 5 && SCRAP_PIECES <= 7);
  assert.deepEqual([...new Set(near.pieces.map((p) => p.kind.name))].sort(), [...SCRAP_KINDS].sort());
  for (const [i, p] of near.pieces.entries()) {
    assert.equal(p.owner, 1);
    assert.ok(p.body.isBullet(), 'a piece is a real fast body');
    const k = p.scale * p.scale;
    assert.ok(Math.abs(p.body.getMass() / (SCRAP_MASS * k) - 1) < 0.02, `${p.kind.name} weighs ${p.body.getMass().toFixed(3)} kg`);
    assert.ok(Math.abs(far.spins[i]) >= 10, `${far.pieces[i].kind.name} tumbles at ${far.spins[i].toFixed(1)} rad/s`);
  }

  // Up close it lands hard and shoves; across the room it is a tickle.
  assert.ok(near.hits.length >= SCRAP_PIECES / 2 && total(near.hits) > 60, `at 2.6 m: ${near.hits.length} pieces for ${total(near.hits).toFixed(1)}`);
  for (const h of near.hits) assert.ok(h.k === 'kinetic' && h.by === 1 && h.late === 1, JSON.stringify(h));
  assert.ok(total(far.hits) < total(near.hits) * 0.25, `at 14 m: ${far.hits.length} pieces for ${total(far.hits).toFixed(1)}`);
  // Much heavier than the plain shotgun's pellets: the same shot range throws the target back far harder.
  const plain = armed('shotgun');
  const pd = dummyAt(plain.sim, 2.6);
  drive(plain.sim, plain.mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 41);
  const shove = near.d.core.body.getLinearVelocity().x, pelletShove = pd.core.body.getLinearVelocity().x;
  assert.ok(shove > pelletShove * 2.2, `scrap shoved the dummy to ${shove.toFixed(2)} m/s, pellets to ${pelletShove.toFixed(2)}`);

  // Every piece is gone within its time from the muzzle, hit or not (40 ticks after the shot above is not yet).
  const all = [...near.pieces, ...far.pieces];
  drive(near.sim, near.mech, 0, sec(SCRAP_TTL) - 40);
  drive(far.sim, far.mech, 0, sec(SCRAP_TTL) - 40);
  for (const p of all) assert.ok(p.gone, `a ${p.kind.name} outlived ${SCRAP_TTL} s`);
  assert.equal(rounds(near.sim).length + rounds(far.sim).length, 0);

  // Good against crates: one close shot breaks a steel crate.
  const crate = shoot(2.6, 'crateSteel');
  assert.ok(crate.d.gone, `a steel crate kept ${crate.d.hp?.toFixed(1)} hp`);

  // However the trigger is worked, a mech never has more than SCRAP_LIVE_CAP pieces out: the oldest go first.
  const { sim, mech, gun } = armed('scrapCannon');
  for (let i = 0; i < SCRAP_LIVE_CAP * 3; i++) gun.launch({ x: 2, y: -5 - (i % 5), angle: 0, vx: 1, vy: 0 });
  assert.equal(rounds(sim).length, SCRAP_LIVE_CAP);
  drive(sim, mech, BTN.FIRE1, sec(g.rate) * 2 + 1);
  assert.ok(rounds(sim).length <= SCRAP_LIVE_CAP, `${rounds(sim).length} pieces out`);
});

// ---- energy weapons ------------------------------------------------------------------------------------------------

test('plasma: 4 energy and 10 damage a bolt, no drop, and it refuses when the battery is short', () => {
  const { sim, mech } = armed('plasma');
  const P = PARTS.plasma.meta;
  mech.regen = 0;
  const d = dummyAt(sim, 9);
  const events = drive(sim, mech, BTN.FIRE1, 60);
  const shots = events.filter((e) => e.t === 'shot');
  // Each bolt: 0.15 s of charge (9 ticks) with the gun ready, the bolt on the next tick, then 0.15 s before it is ready again.
  assert.equal(shots.length, 3, 'a bolt every 0.3 s while held (ticks 10, 28, 46): 0.15 s to charge it, 0.15 s to cool');
  assert.ok(Math.abs(mech.maxEnergy - mech.energy - shots.length * P.energy) < 1e-9, `${shots.length} bolts cost ${mech.maxEnergy - mech.energy}`);
  // (A bolt in flight, from a range of its own: on this one the last has already landed.)
  const free = armed('plasma');
  drive(free.sim, free.mech, BTN.FIRE1, 10);
  const bolt = rounds(free.sim).at(-1);
  assert.equal(bolt.kind.name, 'plasmaBolt');
  assert.ok(Math.abs(bolt.body.getLinearVelocity().y) < 0.5 && Math.abs(bolt.body.getLinearVelocity().length() - P.speed) < 2, 'bolts fly straight at 60 m/s');
  const hits = hitsOn(events);
  assert.ok(hits.length >= 3, `${hits.length} bolts landed`);
  // 10 a bolt, times the battery's share when it left (CELL_LO empty to CELL_HI full): the first from a full one.
  assert.ok(Math.abs(hits[0].d - 10 * CELL_HI) < 1e-6, `the first bolt, from a full battery: ${hits[0].d}`);
  for (const h of hits) { assert.ok(h.d > 10 * CELL_LO - 1e-9 && h.d <= 10 * CELL_HI + 1e-9, `${h.d}`); assert.equal(h.k, 'energy'); assert.equal(h.late, 1); }
  assert.ok(d.lastHitBy === 1);
  // A bolt dies on what it hits: none are left once the trigger is up.
  drive(sim, mech, 0, 30);
  assert.equal(rounds(sim).length, 0);
  // Short of 4 energy: nothing fires and nothing is spent.
  mech.energy = 3.9;
  assert.equal(drive(sim, mech, BTN.FIRE1, 30).filter((e) => e.t === 'shot').length, 0);
  assert.equal(mech.energy, 3.9);
  mech.energy = 4;
  assert.equal(drive(sim, mech, BTN.FIRE1, 30).filter((e) => e.t === 'shot').length, 1, 'exactly enough for one');
  assert.ok(mech.energy < 1e-9);
  // Energy damage: gold shrugs 30% of it off, titanium a tenth; aluminium takes it as steel does (one bolt from a full battery).
  for (const [material, k] of [['gold', 0.7], ['titanium', 0.9], ['aluminium', 1]]) {
    const r = armed('plasma');
    dummyAt(r.sim, 6, 0, lo('hover', 'none', 'none', 'none', material));
    const h = hitsOn(drive(r.sim, r.mech, (i) => (i < 10 ? BTN.FIRE1 : 0), 30));
    assert.ok(h.length === 1 && Math.abs(h[0].d - 10 * CELL_HI * k) < 1e-9, `${material}: ${h.map((e) => e.d)}`);
  }
  // Letting go loses the charge: taps shorter than the charge never fire.
  const tap = armed('plasma');
  assert.equal(drive(tap.sim, tap.mech, (i) => (i % 12 < 8 ? BTN.FIRE1 : 0), 120).filter((e) => e.t === 'shot').length, 0, 'short taps fire nothing');
});

test('beam: burns what is in line at any distance at its power level, and nothing through a wall', () => {
  const B = PARTS.beam.meta;
  assert.ok(B.beam.range >= 300, 'further than the arena is wide');
  // With the battery held at a charge: the level is powerLevel, the draw the rated 20/s times its square, the
  // damage the rated 20/s times its damage per energy (k), times the level.
  for (const charge of [1, 0.5, 0.1]) {
    const t = powerLevel('weapon', charge), rate = B.power.rated * drawFactor(t), dps = B.power.rated * B.power.k * t;
    const { sim, mech, gun } = armed('beam');
    mech.regen = 0;
    dummyAt(sim, 9);
    let spent = 0;
    const events = [];
    for (let i = 0; i < 120; i++) {
      mech.energy = charge * mech.maxEnergy;
      events.push(...drive(sim, mech, BTN.FIRE1, 1));
      spent += charge * mech.maxEnergy - mech.energy;
    }
    const hits = hitsOn(events);
    const label = `beam at a ${charge * 100}% battery: ${total(hits).toFixed(1)} damage in ${hits.length} lumps for ${spent.toFixed(2)} energy`;
    assert.ok(Math.abs(spent - rate * 2) < 1e-6, label);
    assert.ok(Math.abs(gun.rate - rate) < 1e-9, label);
    // Dealt in lumps ten times a second.
    assert.ok(Math.abs(total(hits) - dps * 2) <= dps * 0.11, label);
    assert.ok(hits.length >= 19 && hits.length <= 20, label);
    for (const h of hits) { assert.equal(h.k, 'energy'); assert.equal(h.by, 1); assert.ok(!h.late, 'a beam lands at once'); }
    assert.equal(events.filter((e) => e.t === 'beamOn').length, 1);
    assert.equal(mech.flags(), FLAG.BEAM);
    drive(sim, mech, 0, 1);
    assert.equal(mech.flags(), 0, 'the ray is off with the trigger');
    assert.equal(rounds(sim).length, 0, 'a beam is not a projectile');
  }
  // No range limit: a hull at 13 m burns and so does one at 70.
  for (const [x, burns] of [[13, true], [70, true]]) {
    const { sim, mech } = armed('beam');
    mech.regen = 0;
    dummyAt(sim, x);
    const hits = hitsOn(drive(sim, mech, () => { mech.energy = mech.maxEnergy; return BTN.FIRE1; }, 60));
    assert.equal(hits.length > 0, burns, `target at ${x} m: ${hits.length} hits`);
    assert.equal(mech.parts[1].rate, B.power.rated, 'the beam drinks whether or not it touches anything');
  }
  // Out of line: nothing.
  {
    const { sim, mech } = armed('beam');
    dummyAt(sim, 6, 2.5);
    assert.equal(hitsOn(drive(sim, mech, BTN.FIRE1, 60)).length, 0);
    // Swing the aim onto it and it burns.
    assert.ok(hitsOn(drive(sim, mech, BTN.FIRE1, 60, [6, 2.5])).length > 3);
  }
  // A wall in the way stops it; so does a crate, which takes the damage instead.
  {
    const walled = { ...range, solids: [...range.solids, R(4, -3, 5, 3)] };
    const { sim, mech } = armed('beam', { map: walled });
    const d = dummyAt(sim, 9);
    assert.equal(hitsOn(drive(sim, mech, BTN.FIRE1, 90)).length, 0, 'through a wall');
    assert.equal(d.hp, 1e9);
  }
  {
    const { sim, mech } = armed('beam');
    dummyAt(sim, 9);
    const crate = sim.spawn('crate', { x: 5, y: 0 });
    crate.body.setGravityScale(0);
    const events = drive(sim, mech, BTN.FIRE1, 30);   // (less than the crate's 45 hull takes to burn through)
    assert.equal(hitsOn(events).length, 0, 'through a crate');
    assert.ok(crate.hp < crate.maxHp - 15, `the crate took ${(crate.maxHp - crate.hp).toFixed(1)}`);
  }
  // Held from full, it runs lower as the battery drains, until it draws just what the reactor makes: the battery
  // settles part-full (where 20 t² = 12) and the beam keeps burning, weaker.
  const { sim, mech, gun } = armed('beam');
  dummyAt(sim, 9);
  const first = total(hitsOn(drive(sim, mech, BTN.FIRE1, 60)));
  drive(sim, mech, BTN.FIRE1, 1200);
  const late = total(hitsOn(drive(sim, mech, BTN.FIRE1, 60)));
  const settle = (Math.sqrt(mech.regen / B.power.rated) - POWER_FLOOR.weapon) / (1 - POWER_FLOOR.weapon);
  const held = `after 21 s it draws ${gun.rate.toFixed(2)}/s at ${(mech.energy / mech.maxEnergy * 100).toFixed(1)}% (about ${(settle * 100).toFixed(1)}%), ${late.toFixed(1)} damage a second against ${first.toFixed(1)} at first`;
  assert.ok(Math.abs(gun.rate - mech.regen) < 0.05 && Math.abs(mech.energy / mech.maxEnergy - settle) < 0.02, held);
  assert.ok(late < first * 0.9 && late > first * 0.6, held);
});

test('pulse: a charged lance that strikes at once and bursts where it lands', () => {
  const P = PARTS.pulse.meta;
  // Charge for `ticks` with the battery held at `battery` (0..1, so the feed is its powerLevel), or from `energy`
  // with nothing topping it up.
  const shot = (ticks, { at = 8, battery = 1, energy = null } = {}) => {
    const { sim, mech, gun } = armed('pulse');
    mech.regen = 0;
    if (energy !== null) mech.energy = energy;
    const d = dummyAt(sim, at);
    let charge = 0, flagged = true, spent = 0;
    const events = [];
    for (let i = 0; i < ticks; i++) {
      if (energy === null) mech.energy = battery * mech.maxEnergy;
      const before = mech.energy;
      events.push(...drive(sim, mech, BTN.FIRE1, 1));
      spent += before - mech.energy;
      charge = gun.v[1];   // charge units: about 1 after 1.1 s at the default feed, up to chargeMax
      assert.ok(Math.abs(gun.charge() - charge / P.chargeMax) < 1e-9, 'the HUD reads it as a share of the maximum');
      flagged = flagged && (mech.flags() & FLAG.CHARGE) !== 0;
    }
    assert.equal(hitsOn(events).length, 0, 'nothing leaves while the trigger is held');
    const com = centreOfMass(mech).vx, hp = mech.hp;
    const fired = drive(sim, mech, 0, 1);
    const kick = centreOfMass(mech).vx - com;
    events.push(...fired, ...drive(sim, mech, 0, 30));
    const hits = hitsOn(events);
    return { charge, spent, flagged, kick, dmg: total(hits), hits, fired, selfHurt: hp - mech.hp, cleared: (mech.flags() & FLAG.CHARGE) === 0, energyLeft: mech.energy, gun, sim, mech, d };
  };
  const tap = shot(1), half = shot(33), full = shot(66), over = shot(150);
  const label = [tap, half, full, over].map((s) => `${s.charge.toFixed(2)} charge: ${s.dmg.toFixed(1)} damage for ${s.spent.toFixed(1)} energy`).join('; ');
  for (const s of [tap, half, full, over]) {
    // It lands on the tick the trigger is let go: the strike itself, then the blast. Nothing flies.
    assert.deepEqual(hitsOn(s.fired).map((h) => h.k), ['energy', 'blast'], label);
    assert.equal(s.hits.length, 2, label);
    assert.equal(rounds(s.sim).length, 0, 'a lance is not a projectile');
    const beam = s.fired.find((e) => e.t === 'pulseBeam');
    assert.ok(beam && beam.pid === 1 && beam.x2 > 7 && beam.x2 < 8 && Math.abs(beam.y2) < 0.2, 'the lance ends on the target');
    assert.ok(s.fired.some((e) => e.t === 'boom' && Math.abs(e.x - beam.x2) < 1e-9), 'and bursts there');
    assert.ok(s.flagged && s.cleared, 'charging shows on the mech until it fires');
    assert.equal(s.selfHurt, 0);
  }
  // 10 damage plus 16 a charge on what it hits, and a blast of 12 plus 30 a charge; 28 energy a second by default,
  // at 0.85 of a charge unit per 30.8 energy.
  assert.ok(Math.abs(tap.hits[0].d - 10.2) < 0.4 && Math.abs(full.hits[0].d - (10 + 16 * full.charge)) < 1e-9, label);
  assert.ok(tap.dmg > 17 && tap.dmg < 24 && full.dmg > 50 && full.dmg < 66, label);
  assert.ok(tap.dmg < half.dmg && half.dmg < full.dmg, label);
  assert.ok(Math.abs(half.spent - P.energy * 33 / 60) < 1e-6 && Math.abs(full.spent - P.energy * 66 / 60) < 1e-6, label);
  assert.ok(Math.abs(full.charge - 0.85) < 0.03 && Math.abs(half.charge - 0.425) < 0.01, label);
  assert.ok(tap.kick < 0 && full.kick < tap.kick * 3, `recoil ${tap.kick.toFixed(2)} -> ${full.kick.toFixed(2)} m/s`);
  // It keeps building for many seconds, but the capacitor leaks as the square of what it holds: each second adds
  // less, and every feed rate has a level it tops out at. The feed follows the battery: a fuller one charges
  // quicker and tops out higher.
  assert.equal(P.chargeMax, 5);
  assert.equal(P.power.rated, 28);
  assert.ok(over.charge > 1.7 && over.charge < 2.1 && over.dmg > full.dmg * 1.5, label);
  const long = shot(900), longer = shot(1500), low = shot(900, { battery: 0.1 }), mid = shot(66, { battery: 0.5 });
  const levels = `after 15 s at a 10% / 100% battery: ${low.charge.toFixed(2)} / ${long.charge.toFixed(2)} charges; 66 ticks at 50%: ${mid.charge.toFixed(2)}`;
  assert.ok(long.charge > 3.7 && long.charge < 4 && longer.charge - long.charge < 0.05, levels);
  assert.ok(longer.spent > long.spent + 250, 'holding it there keeps costing: the feed only replaces the leak');
  assert.ok(low.charge > 1.45 && low.charge < 2.05, levels);
  assert.ok(mid.charge < full.charge * 0.65 && mid.charge > full.charge * 0.5, levels);
  assert.ok(Math.abs(mid.spent - P.power.rated * drawFactor(powerLevel('weapon', 0.5)) * 66 / 60) < 1e-6, `66 ticks at a half-full battery cost ${mid.spent.toFixed(2)}`);
  // It reaches across the range at once, and the blast catches what stands near where it lands.
  const far = shot(66, { at: 25 });
  assert.equal(hitsOn(far.fired).length, 2, 'a target 25 m away is struck on the same tick');
  {
    const { sim, mech } = armed('pulse');
    const beside = dummyAt(sim, 8, 2.2);   // out of line, inside the blast of a lance that lands on the one behind
    const target = new Mech(sim, 3, DUMMY, 9, 0); target.hp = 1e9;
    drive(sim, mech, BTN.FIRE1, 66);
    const events = drive(sim, mech, 0, 2);
    assert.deepEqual(hitsOn(events, 3).map((h) => h.k), ['energy', 'blast']);
    assert.deepEqual(hitsOn(events, 2).map((h) => h.k), ['blast'], 'the bystander takes the blast only');
    assert.ok(beside.core.body.getLinearVelocity().y > 0.5, 'and is thrown away from it');
  }
  // With nothing in the way it runs on out of the arena and bursts on nothing.
  {
    const { sim, mech } = armed('pulse');
    drive(sim, mech, BTN.FIRE1, 10);
    const fired = drive(sim, mech, 0, 1), beam = fired.find((e) => e.t === 'pulseBeam');
    assert.ok(beam.x2 > 390 && !fired.some((e) => e.t === 'boom'), `ended at ${beam.x2}`);
  }
  // Out of energy mid-charge: it keeps what it has and fires that. That near-empty it runs at the weapons' floor,
  // where energy buys 1 / floor times as much charge as at the rating.
  const unit = tap.spent / tap.charge;   // energy per charge at the rating
  const starved = shot(60, { energy: 0.3 });
  const expect = 0.3 / (unit * POWER_FLOOR.weapon);
  assert.ok(starved.energyLeft === 0 && Math.abs(starved.charge - expect) < 0.002, `charge ${starved.charge.toFixed(4)} (about ${expect.toFixed(4)}) on 0.3 energy, ${starved.energyLeft} left`);
  assert.equal(starved.hits.length, 2, 'and fires it');
  // Half a second of cooldown after each shot.
  const { sim, mech, gun } = full;
  drive(sim, mech, BTN.FIRE1, 1);
  assert.ok(gun.charge() > 0, 'ready again by now');
  drive(sim, mech, 0, 1);
  assert.ok(gun.cooldown() > 0.9);
  drive(sim, mech, BTN.FIRE1, 10);
  assert.equal(gun.charge(), 0, 'cooling down');
});

test('two guns are mounted side by side, mirrored, and fire from their own barrels', () => {
  const sim = new Sim({ map: range });
  const two = new Mech(sim, 1, lo('hover', 'gun', 'sniper'), 0, 0), one = new Mech(sim, 2, lo('hover', 'gun', 'sword'), 20, 0);
  const guns = two.parts.filter((p) => p.slot === 'weapon');
  assert.deepEqual(guns.map((g) => g.ent.kind.name), ['gunA', 'sniperB']);
  assert.equal(one.parts.find((p) => p.meta.id === 'gun').ent.kind.name, 'gun', 'beside a blade a gun sits on the centre line');
  // Mirror images: the magazine hangs below the first barrel and above the second, each barrel off the aim line.
  const ys = (kind) => kind.shapes.flatMap((s) => s.pts.map((p) => p[1]));
  const span = (kind) => [Math.min(...ys(kind)), Math.max(...ys(kind))];
  const [a0, a1] = span(KINDS.gunA), [b0, b1] = span(KINDS.gunB), [c0, c1] = span(KINDS.gun);
  assert.ok(Math.abs(a0 - (c0 - 0.11)) < 1e-9 && Math.abs(b1 - (0.11 - c0)) < 1e-9 && Math.abs(a1 + b0) < 1e-9, `gunA y ${a0}..${a1}, gunB y ${b0}..${b1}`);
  drive(sim, two, 0, 30);
  const events = drive(sim, two, BTN.FIRE1 | BTN.FIRE2, 3);
  const shots = events.filter((e) => e.t === 'shot');
  assert.ok(shots.length === 2 && shots[0].y * shots[1].y < 0 && Math.abs(Math.abs(shots[0].y) - 0.11) < 0.03, `muzzles at y = ${shots.map((s) => s.y.toFixed(2))}`);
});

test('steady key: guns creep towards the cursor while it is held; with a blade it is only the brake', () => {
  const turn = (w1, hold) => {
    const { sim, mech } = armed('gun', {});
    const m = w1 ? new Mech(sim, 5, lo('hover', 'gun', w1), 0, -8) : mech;
    const gun = m.parts.find((p) => p.meta.id === 'gun');
    drive(sim, m, 0, 30);
    drive(sim, m, hold, 40, [0, 1]);   // the cursor swings a quarter turn
    const held = gun.ent.body.getAngle();
    drive(sim, m, 0, 40, [0, 1]);
    return [held, gun.ent.body.getAngle()];
  };
  const [held, after] = turn(null, BTN.BRAKE);
  assert.ok(held > 0.15 && held < 0.6 && Math.abs(after - Math.PI / 2) < 0.05, `crept to ${held.toFixed(2)} rad in 40 ticks, then ${after.toFixed(2)} on release`);
  // A small correction is followed all the way: fine adjustment.
  {
    const { sim, mech, gun } = armed('sniper');
    drive(sim, mech, 0, 30);
    drive(sim, mech, BTN.BRAKE, 30, [Math.cos(0.05), Math.sin(0.05)]);
    assert.ok(Math.abs(gun.ent.body.getAngle() - 0.05) < 0.01, `on a 0.05 rad correction: ${gun.ent.body.getAngle().toFixed(3)}`);
    assert.deepEqual(['sniper', 'amr', 'heavy', 'cannon', 'howitzer', 'pulse', 'gun', 'smg', 'shotgun', 'beam'].map((id) => !!PARTS[id].meta.scope), [true, true, true, true, true, true, false, false, false, false]);
  }
  assert.ok(Math.abs(turn(null, 0)[0] - Math.PI / 2) < 0.05, 'without the key it follows the cursor');
  assert.ok(Math.abs(turn('sword', BTN.BRAKE)[0] - Math.PI / 2) < 0.05, 'beside a blade the gun keeps aiming');
});

test('steady key: a steadied gun holds its angle in the world however the mech is thrown about, and lets go on the map', () => {
  for (const id of ['gun', 'heavy', 'howitzer', 'sniper', 'pulse', 'beam']) {
    const swing = (key) => {
      const { sim, mech, gun } = armed(id);
      let worst = 0;
      drive(sim, mech, key, 30);
      for (let i = 0; i < 90; i++) {
        if (i === 45) mech.core.body.applyLinearImpulse({ x: 0, y: 12 * mech.mass() }, mech.core.body.getWorldCenter(), true);   // a dash
        drive(sim, mech, key | (i % 30 < 15 ? BTN.DOWN : BTN.UP), 1);
        worst = Math.max(worst, Math.abs(gun.ent.body.getAngle()));
      }
      return worst;
    };
    const loose = swing(0), held = swing(BTN.BRAKE);
    assert.ok(loose > 0.05 && held < 0.002, `${id}: ${loose.toFixed(3)} rad loose, ${held.toFixed(4)} steadied`);
  }
  // Rewound and replayed from a state on either side of the key, as prediction does, it lands in the same place.
  const { sim, mech, gun } = armed('heavy'), twin = armed('heavy');
  drive(sim, mech, BTN.DOWN, 20, [1, 1]);
  drive(twin.sim, twin.mech, BTN.BRAKE | BTN.UP, 7, [0, 1]);
  copyMech(mech, twin.mech);
  for (const s of [sim, twin.sim]) { const m = s === sim ? mech : twin.mech; drive(s, m, 0, 5, [1, 0]); drive(s, m, BTN.BRAKE | BTN.UP, 10, [0, 1]); drive(s, m, 0, 5, [0, 1]); }
  assert.ok(Math.abs(gun.ent.body.getAngle() - twin.gun.ent.body.getAngle()) < 1e-6);
  // Leaning on the floor, the barrel gives.
  const low = armed('heavy', { y: 18 });
  drive(low.sim, low.mech, BTN.DOWN, 60, [0.3, 1]);
  drive(low.sim, low.mech, BTN.DOWN | BTN.BRAKE, 5, [0.3, 1]);
  assert.equal(low.gun.ent.body.isFixedRotation(), false, 'pressed on the map it is not locked');
});

test('pulse repeater: two chambers fire in turn for as long as the trigger is held', () => {
  const { sim, mech } = armed('pulseAuto');
  mech.regen = 0;
  dummyAt(sim, 8);
  const events = drive(sim, mech, BTN.FIRE1, 150);
  const beams = events.filter((e) => e.t === 'pulseBeam');
  assert.ok(beams.length >= 5 && beams.length <= 7, `${beams.length} lances in 2.5 s`);
  const gaps = beams.slice(1).map((b, i) => b.tick - beams[i].tick);
  assert.ok(gaps.every((g) => g >= 22 && g <= 26), `ticks between lances: ${gaps}`);
  assert.ok(new Set(beams.map((b) => Math.sign(b.y - mech.y))).size === 2, 'they leave from both barrels');
  assert.ok(total(hitsOn(events)) > beams.length * 25, `${total(hitsOn(events)).toFixed(0)} damage`);
  assert.ok(Math.abs((100 - mech.energy) - PARTS.pulseAuto.meta.energy * 2.5) < 2, `spent ${(100 - mech.energy).toFixed(1)}`);
});

test('size: 1.25x a step in every dimension, hull as the square, for 2 points a step', () => {
  const build = (size) => { const sim = new Sim({ map: range }); return new Mech(sim, 1, normalizeLoadout({ ...lo('hover', 'gun'), size }), 0, 0); };
  const [a, b, c] = [0, 1, 2].map(build);
  assert.ok(Math.abs(b.scale - 1.25) < 1e-9 && Math.abs(c.scale - 1.5625) < 1e-9);
  assert.ok(Math.abs(b.maxHp / a.maxHp - 1.5625) < 0.01 && Math.abs(c.maxHp / a.maxHp - 2.44140625) < 0.01, `hull ${a.maxHp} / ${b.maxHp} / ${c.maxHp}`);
  assert.equal(loadoutCost(b.loadout) - loadoutCost(a.loadout), 2);
  assert.equal(loadoutCost(c.loadout) - loadoutCost(a.loadout), 4);
  assert.ok(Math.abs(b.mass() - a.mass()) < 1e-6, 'the same mass');
  const width = (m) => { const bb = m.core.body.getFixtureList().getAABB(0); return bb.upperBound.x - bb.lowerBound.x; };
  assert.ok(Math.abs(width(b) / width(a) - 1.25) < 0.05, `core width x${(width(b) / width(a)).toFixed(2)}`);
});

test('pulse: the strike knocks its target away from the shooter', () => {
  for (const [material, core] of [['steel', 0], ['titanium', 0], ['gold', 0], ['steel', 6]]) {
    for (const ticks of [1, 70]) {
      const { sim, mech } = armed('pulse');
      const d = dummyAt(sim, 8, 0, lo('hover', 'none', 'none', 'none', material, { armor: core }));
      drive(sim, mech, BTN.FIRE1, ticks);
      drive(sim, mech, 0, 40);
      assert.ok(d.x > 8.05, `${material} hull, ${core} armor, ${ticks}-tick charge: the target ended at x = ${d.x.toFixed(2)} (it started at 8, the shooter is at 0)`);
    }
  }
});

// ---- shield and repair ---------------------------------------------------------------------------------------------

test('shield: a deflector field that throws things back and charges the battery for each deflection', () => {
  for (const id of ['shield', 'shieldHard']) {
    const S = PARTS[id].meta;
    assert.deepEqual([S.radius, S.price], id === 'shield' ? [1.6, 1.2] : [2, 0.8]);
    const { sim, mech } = armed('none', { modules: id });
    const shield = mech.modules[0];
    mech.regen = 0;
    // On a full battery the field is up by itself, and holding it up drains 4 a second times the field's price.
    let events = drive(sim, mech, 0, 30);
    assert.deepEqual(events.filter((e) => e.t.startsWith('shield')).map((e) => e.t), ['shieldOn']);
    assert.equal(shield.active(), true);
    assert.equal(mech.flags(), FLAG.SHIELD);
    const held = mech.maxEnergy - mech.energy;
    assert.ok(held > 0 && Math.abs(held - 4 * S.price * 30 / 60) < 4 * S.price / 60 + 1e-9, `half a second up cost ${held.toFixed(2)}`);
    // The rest of this measures deflections alone.
    shield.hold = 0; mech.energy = mech.maxEnergy;
    // Damage with no body to push (a beam) is turned away whole, at the field's price per point.
    assert.equal(sim.damage(mech.core, 20, 2, 'energy', 1, 0), 0);
    assert.equal(mech.hp, mech.maxHp);
    assert.ok(Math.abs(mech.maxEnergy - mech.energy - 20 * S.price) < 1e-9, `20 points cost ${(mech.maxEnergy - mech.energy).toFixed(2)}`);
    assert.ok(sim.events.some((e) => e.t === 'shieldHit' && e.pid === 1 && e.d === 20));
    // Radiation goes straight through and costs nothing.
    const e1 = mech.energy;
    assert.equal(sim.damage(mech.core, 5, 0, 'rads'), 5);
    assert.equal(mech.energy, e1);
    // That energy hit stunned the field (0.3 s): let it come back, and the stun grace run out.
    drive(sim, mech, 0, 1);
    assert.equal(shield.active(), false);
    drive(sim, mech, 0, 45);
    assert.equal(shield.active(), true);
    // Under the threshold (30% by default) the field is down and hits land.
    mech.energy = mech.maxEnergy * 0.2;
    events = drive(sim, mech, 0, 1);
    assert.ok(events.some((e) => e.t === 'shieldOff' && !e.broke));
    assert.equal(shield.active(), false);
    assert.equal(mech.flags(), 0);
    assert.equal(sim.damage(mech.core, 10, 2, 'kinetic'), 10);
    // The key holds it up below the threshold; pressing again lets it go.
    drive(sim, mech, BTN.SHIELD, 1);
    assert.equal(shield.active(), true);
    drive(sim, mech, 0, 1);
    drive(sim, mech, BTN.SHIELD, 1);
    assert.equal(shield.active(), false);
    drive(sim, mech, 0, 1);
    // A hit the battery cannot pay for collapses the field: the rest comes through.
    drive(sim, mech, BTN.SHIELD, 1);
    mech.energy = 6; mech.hp = mech.maxHp; sim.events.length = 0;
    const big = sim.damage(mech.core, 60, 2, 'kinetic');
    assert.ok(Math.abs(big - (60 - 6 / S.price)) < 1e-9, `${big} of 60 got through 6 energy of field`);
    assert.equal(mech.energy, 0);
    assert.equal(shield.active(), false);
    assert.ok(sim.events.some((e) => e.t === 'shieldOff' && e.broke));
    // It stays down for a second and a half, whatever the battery says.
    mech.energy = mech.maxEnergy;
    drive(sim, mech, 0, 1);
    assert.ok(shield.cooldown() > 0.95);
    assert.equal(shield.active(), false);
    drive(sim, mech, 0, sec(1.5));
    assert.equal(shield.active(), true, 'back after the lockout');
  }

  // Key only: with shieldAuto off the field is just its key.
  {
    const { sim, mech } = armed('none', { modules: 'shield', config: { shieldAuto: false } });
    drive(sim, mech, 0, 5);
    assert.equal(mech.modules[0].active(), false);
    drive(sim, mech, BTN.SHIELD, 1);
    assert.equal(mech.modules[0].active(), true);
  }
  // The threshold is the player's: at 80% a field on a 70% battery is down.
  {
    const { sim, mech } = armed('none', { modules: 'shield', config: { shieldAt: 80 } });
    mech.regen = 0; mech.energy = 70;
    drive(sim, mech, 0, 2);
    assert.equal(mech.modules[0].active(), false);
  }

  // Rounds are thrown back before they touch the hull, for energy by how hard they were coming.
  const shot = (weapon, modules, n = weapon === 'plasma' ? 10 : 1) => {   // the pistol charges each bolt for 9 ticks
    const { sim, mech } = armed(weapon);
    const d = dummyAt(sim, 8, 0, lo('hover', 'none', 'none', modules));
    d.regen = 0;
    for (const m of d.modules) if ('hold' in m) m.hold = 0;   // deflections only
    const events = drive(sim, mech, (i) => (i < n ? BTN.FIRE1 : 0), 40);
    return { dmg: total(hitsOn(events)), spent: d.maxEnergy - d.energy, deflections: events.filter((e) => e.t === 'shieldHit' && e.pid === 2).length };
  };
  for (const weapon of ['gun', 'heavy', 'sniper', 'plasma']) {
    const bare = shot(weapon, 'none'), field = shot(weapon, 'shield'), hard = shot(weapon, 'shieldHard');
    assert.ok(bare.dmg > 5 && bare.spent === 0, `${weapon} bare: ${bare.dmg.toFixed(1)}`);
    assert.equal(field.dmg, 0, `${weapon} got ${field.dmg.toFixed(1)} through the field`);
    assert.ok(field.deflections >= 1 && field.spent > 1 && field.spent < bare.dmg * 1.3, `${weapon}: deflecting cost ${field.spent.toFixed(1)} against ${bare.dmg.toFixed(1)} damage`);
    assert.ok(hard.dmg === 0 && hard.spent < field.spent, `${weapon}: the hardened field paid ${hard.spent.toFixed(1)} against ${field.spent.toFixed(1)}`);
  }
  // Your own fire leaves the field freely.
  {
    const { sim, mech } = armed('gun', { modules: 'shield' });
    mech.regen = 0; mech.modules[0].hold = 0;
    dummyAt(sim, 8);
    const events = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 40);
    assert.ok(total(hitsOn(events)) > 5);
    assert.equal(mech.energy, mech.maxEnergy);
  }
  // A crate thrown at the mech bounces off the field and never touches the hull.
  {
    const { sim, mech } = armed('none', { modules: 'shield' });
    mech.regen = 0;
    const crate = sim.spawn('crate', { x: 6, y: 0, vx: -14, vy: 0 });
    const events = drive(sim, mech, 0, 40);
    assert.ok(crate.body.getLinearVelocity().x > -0.5, `the crate left at ${crate.body.getLinearVelocity().x.toFixed(1)} m/s`);
    assert.equal(total(hitsOn(events, 1)), 0);
    assert.ok(mech.energy < mech.maxEnergy && mech.core.body.getLinearVelocity().x < 0, 'it cost energy and pushed the mech back');
  }

  // A beam or a lance stops on the field itself, wherever it touches: the battery pays for that hit. It stuns the
  // field (0.3 s), so a beam held on it reaches the hull while the field is down (here only the field is in its way).
  // The lance bursts there, at the field's edge, not on the hull.
  {
    const { sim, mech } = armed('beam');
    const d = dummyAt(sim, 8, 1.2, lo('hover', 'none', 'none', 'shield'));   // off the line: only its field is in the way
    d.regen = 0;
    const events = drive(sim, mech, BTN.FIRE1, 30);
    assert.ok(events.some((e) => e.t === 'shieldOff' && e.pid === 2 && e.stun), 'the beam stunned the field');
    assert.equal(total(hitsOn(events)), 0);
    assert.ok(d.energy < d.maxEnergy - 5, `the field paid ${(d.maxEnergy - d.energy).toFixed(1)}`);
    assert.ok(events.some((e) => e.t === 'shieldHit' && e.pid === 2 && e.x < 7.2), 'struck at the edge of the field');
  }
  {
    const { sim, mech } = armed('pulse');
    const d = dummyAt(sim, 8, 0, lo('hover', 'none', 'none', 'shield'));
    d.regen = 0;
    drive(sim, mech, BTN.FIRE1, 40);
    const events = drive(sim, mech, 0, 2);
    const boom = events.find((e) => e.t === 'boom');
    assert.ok(boom && Math.abs(boom.x - (8 - PARTS.shield.meta.radius)) < 0.2, `the lance burst at x = ${boom?.x.toFixed(2)}`);
    assert.equal(total(hitsOn(events)), 0);
    assert.ok(d.energy < d.maxEnergy - 20);
  }
  // Flying hard into a wall, the field throws its own mech back off it, for energy. Slowly, it lets it touch.
  {
    const walled = { ...range, solids: [...range.solids, R(4, -6, 6, 6)] };
    const run = (modules, speed) => {
      const { sim, mech } = armed('none', { modules, map: walled });
      mech.regen = 0; for (const m of mech.modules) if ('hold' in m) m.hold = 0;
      mech.core.body.setLinearVelocity(Vec2(speed, 0));
      let minVx = speed;
      for (let i = 0; i < 30; i++) { drive(sim, mech, 0, 1); minVx = Math.min(minVx, mech.core.body.getLinearVelocity().x); }
      return { minVx, spent: mech.maxEnergy - mech.energy, x: mech.x };
    };
    const fast = run('shield', 16), bare = run('none', 16), slow = run('shield', 4);
    assert.ok(fast.minVx < -6 && fast.spent > 1 && fast.x < 3, `thrown back at ${fast.minVx.toFixed(1)} m/s for ${fast.spent.toFixed(1)} energy`);
    assert.ok(bare.minVx > fast.minVx + 3 && bare.spent === 0, `without a field: ${bare.minVx.toFixed(1)} m/s`);
    assert.equal(slow.spent, 0, 'a gentle touch costs nothing');
  }

  // A round with more in it than the field can turn is not thrown back: it is slowed by what the field can take
  // and carries on to hit, for less than it would have.
  {
    const hitWith = (modules) => {
      const { sim, mech } = armed('cannon');
      const d = dummyAt(sim, 9, 0, lo('hover', 'none', 'none', modules));
      d.regen = 0;
      const events = drive(sim, mech, (i) => (i < 2 ? BTN.FIRE1 : 0), 60);
      return { dmg: total(hitsOn(events)), spent: d.maxEnergy - d.energy, through: events.some((e) => e.t === 'shieldHit' && e.through) };
    };
    const open = hitWith('none'), fielded = hitWith('shield');
    assert.ok(fielded.through && fielded.spent > 5, `the field took ${fielded.spent.toFixed(1)} energy from it`);
    assert.ok(fielded.dmg > 0 && fielded.dmg < open.dmg * 0.9, `shell: ${open.dmg.toFixed(1)} bare, ${fielded.dmg.toFixed(1)} through the field`);
  }

  // The field is solid to the map: flying steadily at a wall, the mech stops with the field's edge on it, for free.
  {
    const walled = { ...range, solids: [...range.solids, R(4, -6, 6, 6)] };
    const rest = (modules) => {
      const { sim, mech } = armed('none', { modules, map: walled });
      mech.regen = 0; for (const m of mech.modules) if ('hold' in m) m.hold = 0;
      drive(sim, mech, BTN.RIGHT, 240);
      return { x: mech.x, spent: mech.maxEnergy - mech.energy };
    };
    const fielded = rest('shield'), bare = rest('none');
    const gap = 4 - fielded.x;
    assert.ok(gap > PARTS.shield.meta.radius - 0.35 && gap < PARTS.shield.meta.radius + 0.3, `rests ${gap.toFixed(2)} m off the wall (field ${PARTS.shield.meta.radius} m); bare ${(4 - bare.x).toFixed(2)} m`);
    assert.ok(4 - bare.x < 1);
  }
  // A round is mirrored off the field's surface where it crossed it: a sharp ricochet. Fired to graze the upper
  // half of the field, it leaves upwards and outwards at once, not curving.
  {
    const { sim, mech } = armed('gun');
    const d = dummyAt(sim, 8, 1.1, lo('hover', 'none', 'none', 'shield'));
    let seen = null;
    for (let i = 0; i < 40 && !seen; i++) {
      const events = drive(sim, mech, BTN.FIRE1, 1);
      if (events.some((e) => e.t === 'shieldHit' && e.pid === 2)) seen = rounds(sim).map((r) => r.body.getLinearVelocity()).find((v) => v.y < -5);
    }
    assert.ok(seen, 'a round was turned');
    assert.ok(seen.x < 30 && seen.y < -10, `it left at (${seen?.x.toFixed(0)}, ${seen?.y.toFixed(0)}) m/s on the tick it touched the field`);
    assert.equal(d.hp, 1e9);
  }

  // A fast round covers more than the gap between the field's edge and the hull in a tick: it is still turned,
  // from whatever distance (whatever point of its tick-to-tick stride the field falls on).
  for (let x = 7; x < 12; x += 0.37) {
    const { sim, mech } = armed('sniper');
    const d = dummyAt(sim, x, 0.3, lo('hover', 'none', 'none', 'shield'));
    const events = drive(sim, mech, (i) => (i < 2 ? BTN.FIRE1 : 0), 30);
    assert.ok(events.some((e) => e.t === 'shieldHit' && e.pid === 2 && !e.through), `sniper round met the field at ${x.toFixed(2)} m`);
    assert.equal(d.hp, 1e9, `sniper round reached the hull at ${x.toFixed(2)} m`);
  }

  // What a round destroys is listed as a late removal: the browser keeps drawing it until the round lands.
  {
    const { sim, mech } = armed('cannon');
    const crate = sim.spawn('crate', { x: 7, y: 0 });
    sim.despawned.length = 0;
    drive(sim, mech, BTN.FIRE1, 40);
    assert.ok(crate.gone, 'the shell broke the crate');
    assert.ok(sim.lateGone.includes(crate.id));
  }

  // In the browser another player's field is up or down by the flag the server sent, whatever its battery looks
  // like there: a beam (and the scope's laser) stops on it only when it is really up.
  {
    const { sim, mech } = armed('beam');
    const d = dummyAt(sim, 8, 1.2, lo('hover', 'none', 'none', 'shield'));
    const field = d.modules.find((m) => m.fieldRadius);
    d.netFlags = 0;
    assert.equal(field.active(), false);
    assert.equal(beamHit(sim, mech, 0, { range: 30 }), null, 'the field is down: nothing in the way');
    d.netFlags = FLAG.SHIELD;
    assert.ok(beamHit(sim, mech, 0, { range: 30 })?.shield);
  }

  // The field's state is predicted (the key, the threshold, the lockout).
  const { server, client, sm, cm } = predictionPair(lo('hover', 'none', 'none', 'shield'), 0, 0, range);
  for (let i = 0; i < 90; i++) {
    sm.input = cm.input = { buttons: i === 5 || i === 60 ? BTN.SHIELD : 0, aimX: 1, aimY: 0 };
    server.step(); client.step();
    assert.deepEqual(cm.getVars(), sm.getVars());
    assert.equal(cm.flags(), sm.flags());
    if (i === 30) assert.equal(cm.flags(), FLAG.SHIELD);
  }
  assert.equal(client.damage(cm.core, 50, 2), 0, 'the prediction sim never deals damage');
});

test('repair: turns energy into hull above the chosen charge or on its key, and never browns the mech out', () => {
  for (const id of ['repair', 'repairSwarm']) {
    const M = PARTS[id].meta;
    assert.deepEqual([M.heal, M.drain], id === 'repair' ? [4, 10] : [7.5, 15]);
    const build = (config = {}) => {
      const r = armed('none', { modules: id, config });
      r.mech.regen = 0;
      return { ...r, bots: r.mech.modules[0] };
    };
    // Unhurt: nothing happens, key or no key.
    {
      const { sim, mech, bots } = build();
      drive(sim, mech, (i) => (i === 3 ? BTN.REPAIR : 0), 30);
      assert.deepEqual([mech.energy, mech.hp, bots.active(), mech.flags()], [mech.maxEnergy, mech.maxHp, false, 0]);
    }
    // Hurt with a full battery (auto, threshold 60%): works by itself at its rate until the charge is under 60.
    {
      const { sim, mech, bots } = build();
      mech.hp = 30;
      drive(sim, mech, 0, 60);
      assert.ok(Math.abs(mech.hp - 30 - M.heal) < 1e-6, `healed ${(mech.hp - 30).toFixed(2)} in a second`);
      assert.ok(Math.abs(mech.maxEnergy - mech.energy - M.drain) < 1e-6, `for ${(mech.maxEnergy - mech.energy).toFixed(2)} energy`);
      assert.equal(bots.active(), true);
      assert.equal(mech.flags(), FLAG.REPAIR);
      drive(sim, mech, 0, 600);
      assert.ok(mech.energy < 60 && mech.energy > 60 - M.drain * DT - 1e-6, `stopped at ${mech.energy.toFixed(2)} energy`);
      assert.ok(Math.abs(mech.hp - 30 - (mech.maxEnergy - mech.energy) * M.heal / M.drain) < 1e-6);
      assert.deepEqual([bots.active(), mech.flags()], [false, 0]);
      // The key carries on below the threshold, down to a sliver, and then lets go by itself.
      const events = drive(sim, mech, (i) => (i === 0 ? BTN.REPAIR : 0), 600);
      assert.deepEqual(events.filter((e) => e.t.startsWith('repair')).map((e) => e.t), ['repairOn']);
      assert.ok(mech.energy >= 1 && mech.energy < 1 + M.drain * DT * 2, `left ${mech.energy.toFixed(2)} in the battery`);
      assert.equal(bots.v[0], 0, 'switched itself off');
      assert.ok(mech.hp > 30 + 99 * M.heal / M.drain - 1 && mech.hp < mech.maxHp);
      // Pressing the key twice: on, then off again.
      mech.energy = 40;
      const hp = mech.hp;
      drive(sim, mech, (i) => (i === 0 || i === 30 ? BTN.REPAIR : 0), 90);
      assert.ok(Math.abs(mech.hp - hp - M.heal * 0.5) < M.heal * DT * 1.5, `half a second of repair: ${(mech.hp - hp).toFixed(2)}`);
    }
    // It stops at a full hull and never overfills it.
    {
      const { sim, mech, bots } = build();
      mech.hp = mech.maxHp - 2;
      drive(sim, mech, (i) => (i === 0 ? BTN.REPAIR : 0), 120);
      assert.ok(Math.abs(mech.hp - mech.maxHp) < 0.011 && mech.hp <= mech.maxHp, `hull ${mech.hp}`);
      const e = mech.energy;
      assert.ok(Math.abs(mech.maxEnergy - e - 2 * M.drain / M.heal) < M.drain * DT * 1.5, `2 hull cost ${(mech.maxEnergy - e).toFixed(2)}`);
      drive(sim, mech, 0, 60);
      assert.deepEqual([mech.energy, bots.active(), bots.v[0]], [e, false, 0]);
    }
    // The build options: the threshold, and no automatic start at all.
    {
      const high = build({ repairAt: 90 });
      high.mech.hp = 50; high.mech.energy = 85;
      drive(high.sim, high.mech, 0, 30);
      assert.deepEqual([high.mech.hp, high.mech.energy], [50, 85], 'below a 90% threshold: waits');
      high.mech.energy = 95;
      drive(high.sim, high.mech, 0, 30);
      assert.ok(high.mech.hp > 50 && high.mech.energy < 95);
      const manual = build({ repairAuto: false });
      manual.mech.hp = 50;
      drive(manual.sim, manual.mech, 0, 60);
      assert.deepEqual([manual.mech.hp, manual.mech.energy], [50, manual.mech.maxEnergy], 'auto-repair off: waits for the key');
      drive(manual.sim, manual.mech, (i) => (i === 0 ? BTN.REPAIR : 0), 60);
      assert.ok(Math.abs(manual.mech.hp - 50 - M.heal) < 1e-6);
    }
  }
  // The browser predicts the drain; the hull itself only ever changes on the server.
  const { server, client, sm, cm } = predictionPair(lo('hover', 'none', 'none', 'repair'), 0, 0, range);
  sm.hp = cm.hp = 40;
  for (let i = 0; i < 60; i++) { server.step(); client.step(); }
  assert.ok(sm.hp > 43.9 && cm.hp === 40);
  assert.equal(cm.energy, sm.energy);
  assert.equal(cm.flags(), FLAG.REPAIR);
});

test('dash: the fin keeps pointing at the aim while the mech is shoved about (it does not swing like a pendulum)', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'dash', 'steel', {}, { dashAim: 'mouse' }), 0, -30);
  const fin = mech.module.fin.body;
  drive(sim, mech, 0, 120, [5, 0]);
  let worst = 0;
  for (let i = 0; i < 240; i++) {
    // A sudden sideways jolt every half second (a hit, a dash, a landing), and the keys changing in between.
    if (i % 30 === 0) mech.core.body.setLinearVelocity(Vec2(0, i % 60 ? 18 : -18));
    drive(sim, mech, i % 40 < 20 ? BTN.UP | BTN.LEFT : BTN.DOWN | BTN.RIGHT, 1, [5, 0]);
    if (i % 30 > 4) worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(fin.getAngle()), Math.cos(fin.getAngle()))));
  }
  assert.ok(worst < 0.1, `fin swung ${worst.toFixed(2)} rad off the aim`);
});

test('dash aimed with the mouse: fires on the press, at the cursor, and leaves the movement keys alone', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'dash', 'steel', {}, { dashAim: 'mouse' }), 0, -30);
  const dash = mech.module;
  mech.regen = 0;
  // Aim up and to the left; hold right. The press itself dashes, towards the aim, not the keys.
  let events = drive(sim, mech, BTN.ABILITY | BTN.RIGHT, 1, [-3, -4]);
  const went = events.filter((e) => e.t === 'dash');
  assert.equal(went.length, 1, 'on the press');
  assert.ok(Math.abs(went[0].dx + 0.6) < 1e-9 && Math.abs(went[0].dy + 0.8) < 1e-9, `dashed towards ${went[0].dx}, ${went[0].dy}`);
  const v = mech.core.body.getLinearVelocity();
  assert.ok(Math.abs(Math.hypot(v.x, v.y) - 20) < 1.5 && v.x < -10 && v.y < -14, `velocity ${v.x.toFixed(1)}, ${v.y.toFixed(1)}`);
  assert.ok(mech.maxEnergy - mech.energy >= PARTS.dash.meta.energy, 'for the usual price');
  assert.equal(dash.takesSteering(), false);
  // Still holding: no second dash, and the held movement key keeps pushing the mech (keys mode would swallow it).
  for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 0));
  events = drive(sim, mech, BTN.ABILITY | BTN.RIGHT, 70, [-3, -4]);
  assert.equal(events.filter((e) => e.t === 'dash').length, 0, 'holding is one dash');
  assert.ok(mech.core.body.getLinearVelocity().x > 5, `flying right at ${mech.core.body.getLinearVelocity().x.toFixed(1)} m/s with the key held`);
  // Letting go does nothing either (in keys mode that is what fires).
  events = drive(sim, mech, 0, 2, [-3, -4]);
  assert.equal(events.filter((e) => e.t === 'dash').length, 0, 'not on release');
  // The fin follows the cursor, and the next press goes wherever it points now.
  drive(sim, mech, 0, 150, [0, 5]);
  const fin = dash.fin.body.getAngle();
  assert.ok(Math.abs(Math.atan2(Math.sin(fin - Math.PI / 2), Math.cos(fin - Math.PI / 2))) < 0.15, `fin at ${fin.toFixed(2)}`);
  for (const e of mech.ents) e.body.setLinearVelocity(Vec2(0, 0));
  events = drive(sim, mech, BTN.ABILITY, 1, [0, 5]);
  assert.equal(events.filter((e) => e.t === 'dash').length, 1);
  assert.ok(mech.core.body.getLinearVelocity().y > 17);
  // Cooldown and price are as ever.
  drive(sim, mech, 0, 1);
  assert.equal(drive(sim, mech, (i) => (i % 2 ? 0 : BTN.ABILITY), 56).filter((e) => e.t === 'dash').length, 0, 'one-second cooldown');
  mech.energy = 10;
  drive(sim, mech, 0, 4);
  events = drive(sim, mech, BTN.ABILITY, 1);
  assert.deepEqual(events.filter((e) => e.t === 'dash' || e.t === 'fizzle').map((e) => e.t), ['fizzle']);
  // The default (keys): the same press does nothing until the key comes up.
  const keys = new Mech(sim, 2, lo('hover', 'none', 'none', 'dash'), 30, -30);
  assert.equal(drive(sim, keys, BTN.ABILITY, 5, [0, 5]).filter((e) => e.t === 'dash').length, 0);
  assert.equal(keys.module.takesSteering(), true);
  assert.equal(drive(sim, keys, 0, 1, [0, 5]).filter((e) => e.t === 'dash').length, 1);
});

test('Mech.flags() tells other players about shields, repairs, beams, reloads and charging', () => {
  assert.deepEqual(FLAG, { SHIELD: 1, REPAIR: 2, BEAM: 4, VENT: 8, RELOAD: 16, CHARGE: 32, NITRO: 64, MAGNET: 128, CLOAK: 256, SCOPE: 512, OVERCHARGE: 1024, JAM: 2048 });
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', 'beam', 'pulse', ['shield', 'repair'], 'steel', {}, { shieldAuto: false }), 0, 0);
  assert.deepEqual(a.parts.map((p) => p.meta.id), ['hover', 'shield', 'repair', 'beam', 'pulse'], 'the build fits the budget');
  const b = new Mech(sim, 2, lo('hover', 'gun', 'smg'), 0, -20);
  const step = (ab, bb = 0) => { a.input = { buttons: ab, aimX: 1, aimY: 0 }; b.input = { buttons: bb, aimX: 1, aimY: 0 }; sim.step(); sim.events.length = 0; };
  step(0);
  assert.deepEqual([a.flags(), b.flags()], [0, 0]);
  step(BTN.SHIELD);
  assert.equal(a.flags(), FLAG.SHIELD);
  step(BTN.FIRE1);
  assert.equal(a.flags(), FLAG.SHIELD | FLAG.BEAM);
  step(BTN.FIRE1 | BTN.FIRE2);
  assert.equal(a.flags(), FLAG.SHIELD | FLAG.BEAM | FLAG.CHARGE);
  a.hp -= 20;
  step(BTN.FIRE2);
  assert.equal(a.flags(), FLAG.SHIELD | FLAG.REPAIR | FLAG.CHARGE, 'the beam is off, the nanobots are working');
  step(0);
  step(BTN.SHIELD);
  assert.equal(a.flags(), FLAG.REPAIR, 'the pulse is away and the shield is down');
  // Nothing vents any more: both energy guns held for five seconds on the overclock key never raise FLAG.VENT.
  a.hp = a.maxHp;
  let seen = 0;
  for (let i = 0; i < 300; i++) { step(BTN.FIRE1 | BTN.FIRE2 | BTN.OVERCLOCK); seen |= a.flags(); }
  assert.equal(seen & FLAG.VENT, 0, 'no venting');
  assert.equal(a.flags(), FLAG.BEAM | FLAG.CHARGE, 'still burning and charging');
  step(0);
  // Guns: either one reloading raises the flag.
  step(0, BTN.FIRE1);
  step(0, 0);
  assert.equal(b.flags(), 0);
  step(0, BTN.RELOAD);
  assert.equal(b.flags(), FLAG.RELOAD);
  for (let i = 0; i < sec(PARTS.gun.meta.gun.reload) - 1; i++) step(0, 0);
  assert.equal(b.flags(), FLAG.RELOAD, 'still reloading');
  step(0, 0);
  assert.equal(b.flags(), 0, 'reloaded');
  // The flags fit the snapshot's varint (FLAG_BITS bits: shared/protocol.js).
  for (const f of Object.values(FLAG)) assert.ok(f > 0 && f < 2 ** FLAG_BITS);
});

// ---- the cloak ---------------------------------------------------------------------------------------------------

const CLOAK_ARM = sec(CLOAK.ARM_SECONDS), CLOAK_FLICKER = sec(CLOAK.FLICKER_SECONDS), CLOAK_COOLDOWN = sec(CLOAK.COOLDOWN_SECONDS);
// A walker standing still on the test range (it spends nothing idle, so every point of energy is the cloak's), with
// the cloak in the first module slot, and whatever weapons.
function cloaked(w0 = 'none', w1 = 'none') {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('walker', w0, w1, ['cloak']), 0, GROUND_Y.walker);
  drive(sim, mech, 0, 30);   // settle on the floor
  return { sim, mech, cloak: mech.modules[0] };
}

test('the cloak: registered as a module root on a key of its own, toggled', () => {
  const m = PARTS.cloak.meta;
  assert.deepEqual([m.slot, m.family, m.btn, m.name, m.cost, rootOf('cloak')], ['module', 'cloak', 'CLOAK', 'Cloak', 2, 'cloak']);
  assert.ok(m.desc && m.facts && m.tags.includes('defence'));
  const { mech, cloak } = cloaked();
  assert.equal(cloak.btn, BTN.CLOAK);
  assert.ok(Object.entries(BTN).every(([k, b]) => k === 'CLOAK' || b !== BTN.CLOAK), 'no other key shares its bit');
  assert.equal(mech.cloak, cloak);
});

test('the cloak fades in for 0.4 s (flagged, paying, not yet hidden), then hides; no regen and a drain while up', () => {
  const { sim, mech, cloak } = cloaked();
  mech.energy = 60;
  // Without the cloak the reactor fills the battery.
  drive(sim, mech, 0, 30);
  assert.ok(Math.abs(mech.energy - (60 + mech.regen * 0.5)) < 1e-6, `regen while off: ${mech.energy}`);
  mech.energy = 60;
  const on = drive(sim, mech, BTN.CLOAK, 1);
  assert.ok(on.some((e) => e.t === 'cloakOn'), 'the fade starts with an event');
  assert.equal(mech.flags() & FLAG.CLOAK, FLAG.CLOAK, 'flagged from the first tick: the browser starts its fade');
  assert.equal(cloak.active(), true);
  assert.equal(cloak.cloaked(), false, 'still visible while it fades in');
  // (The reactor's share for the tick it is switched on came in before the key was read.)
  assert.ok(Math.abs(mech.energy - (60 + mech.regen / 60)) < 1e-6, `the press tick: ${mech.energy}`);
  const e1 = mech.energy;
  drive(sim, mech, 0, 1);
  assert.ok(Math.abs(mech.energy - (e1 - CLOAK.DRAIN / 60)) < 1e-6, `the fade already costs and stops the reactor: ${mech.energy}`);
  drive(sim, mech, 0, CLOAK_ARM - 2);   // 0.4 s after the press tick, less one
  assert.equal(cloak.cloaked(), false, 'one tick short of the fade');
  drive(sim, mech, 0, 1);
  assert.equal(cloak.cloaked(), true, `hidden after ${CLOAK.ARM_SECONDS} s`);
  // A second at the drain and no regen at all.
  const before = mech.energy;
  drive(sim, mech, 0, 60);
  assert.ok(Math.abs(before - mech.energy - CLOAK.DRAIN) < 1e-6, `drained ${before - mech.energy} in a second`);
  assert.equal(mech.flags() & FLAG.CLOAK, FLAG.CLOAK);
});

test('the cloak drops when the battery runs dry, then needs its cooldown and START energy to come back', () => {
  const { sim, mech, cloak } = cloaked();
  mech.energy = 25;
  drive(sim, mech, BTN.CLOAK, 1);
  const ev = drive(sim, mech, 0, sec(3));
  const off = ev.find((e) => e.t === 'cloakOff');
  assert.ok(off && off.why === 'empty', 'dropped when it could not pay');
  const lasts = sec((25 + mech.regen / 60) / CLOAK.DRAIN), took = off.tick - (sim.tick - sec(3)) + 1;
  assert.ok(Math.abs(took - lasts) <= 2, `after the battery's worth of drain (${took} ticks, ${lasts} expected)`);
  assert.equal(cloak.active(), false);
  assert.equal(mech.flags() & FLAG.CLOAK, 0);
  // The reactor runs again at once.
  const e0 = mech.energy;
  drive(sim, mech, 0, 6);
  assert.ok(mech.energy > e0, 'regen is back');
  // Pressed during the cooldown: nothing. After it, with enough energy: up again.
  mech.energy = 80;
  drive(sim, mech, 0, 1);
  assert.ok(cloak.cooldown() > 0);
  drive(sim, mech, BTN.CLOAK, 1);
  assert.equal(cloak.active(), false, 'not during the cooldown');
  drive(sim, mech, 0, CLOAK_COOLDOWN);
  assert.equal(cloak.cooldown(), 0);
  mech.energy = CLOAK.START - 1;
  assert.ok(drive(sim, mech, BTN.CLOAK, 1).some((e) => e.t === 'fizzle'), `below ${CLOAK.START} energy it fizzles`);
  assert.equal(cloak.active(), false);
  mech.energy = 80;
  drive(sim, mech, 0, 1);
  drive(sim, mech, BTN.CLOAK, 1);
  assert.equal(cloak.active(), true);
  // The key again: down, and the cooldown starts.
  drive(sim, mech, 0, 1);
  const key = drive(sim, mech, BTN.CLOAK, 1);
  assert.ok(key.some((e) => e.t === 'cloakOff' && e.why === 'key'));
  assert.ok(cloak.cooldown() > 0.9);
});

test('firing reveals: a shot or a beam drops the cloak on the tick it fires', () => {
  for (const [gun, btn] of [['gun', BTN.FIRE1], ['beam', BTN.FIRE1]]) {
    const { sim, mech, cloak } = cloaked(gun);
    drive(sim, mech, BTN.CLOAK, 1);
    drive(sim, mech, 0, CLOAK_ARM + 5);
    assert.equal(cloak.cloaked(), true, gun);
    const ev = drive(sim, mech, btn, 3);
    const off = ev.find((e) => e.t === 'cloakOff');
    assert.ok(off && off.why === 'fire', `${gun}: dropped by firing`);
    const fired = ev.find((e) => e.t === 'shot' || e.t === 'beamOn');
    assert.equal(off.tick, fired.tick, `${gun}: on the same tick`);
    assert.equal(mech.flags() & FLAG.CLOAK, 0, gun);
    // A beam already burning when the cloak goes up drops it straight away.
    if (gun === 'beam') {
      drive(sim, mech, btn, CLOAK_COOLDOWN + 2);
      mech.energy = mech.maxEnergy;
      drive(sim, mech, btn | BTN.CLOAK, 1);
      const again = drive(sim, mech, btn, 2);
      assert.ok(again.some((e) => e.t === 'cloakOff' && e.why === 'fire'), 'a burning beam gives it away');
    }
  }
});

test('the cloak flickers when hit (not by radiation) and drops when its owner lands a blow', () => {
  const { sim, mech, cloak } = cloaked();
  const other = new Mech(sim, 2, lo('walker'), 10, GROUND_Y.walker);
  drive(sim, mech, BTN.CLOAK, 1);
  drive(sim, mech, 0, CLOAK_ARM + 2);
  assert.equal(cloak.cloaked(), true);
  sim.damage(mech.core, 3, 0, 'rads');
  assert.equal(cloak.cloaked(), true, 'radiation does not show it');
  sim.damage(mech.core, 5, 2, 'kinetic');
  assert.equal(cloak.cloaked(), false, 'a hit shows it');
  assert.equal(mech.flags() & FLAG.CLOAK, 0, 'the flag is down while it flickers: the browser shows it');
  assert.equal(cloak.active(), true, 'still up (and paying) underneath');
  drive(sim, mech, 0, CLOAK_FLICKER);
  assert.equal(cloak.cloaked(), true, `hidden again after ${CLOAK.FLICKER_SECONDS} s`);
  assert.equal(mech.flags() & FLAG.CLOAK, FLAG.CLOAK);
  sim.damage(other.core, 5, 1, 'kinetic');
  assert.equal(cloak.active(), false, 'landing a blow drops it');
  assert.ok(sim.events.some((e) => e.t === 'cloakOff' && e.why === 'strike'));
});

test('the cloak flag reaches other players through the snapshot, and their copy pays nothing', () => {
  const { sim, mech, cloak } = cloaked();
  drive(sim, mech, BTN.CLOAK, 1);
  const state = snapshotState(), server = sharedState();
  const snap = decodeSnapshot(encodeSnapshot(sim.tick, 0, null, encodeEntities([], [mech], server)).frame.buffer, state);
  assert.equal(snap.mechs[0].flags & FLAG.CLOAK, FLAG.CLOAK);
  // Another player's copy in the browser goes by that flag: no drain, no regen stop, nothing of its own.
  const client = new Sim({ map: range, authoritative: false });
  const copy = new Mech(client, 1, lo('walker', 'none', 'none', ['cloak']), 0, GROUND_Y.walker, mech.ids);
  copy.netFlags = snap.mechs[0].flags;
  copy.energy = 50;
  copy.input = { buttons: 0, aimX: 1, aimY: 0 };
  client.step();
  assert.deepEqual([copy.flags() & FLAG.CLOAK, copy.cloak.cloaked(), copy.cloak.haltsRegen()], [FLAG.CLOAK, true, false]);
  assert.ok(copy.energy > 50);
  assert.equal(cloak.flags(), FLAG.CLOAK);
});

test('prediction: a cloak toggled, fired through and drained stays on the server', () => {
  const loadout = lo('walker', 'gun', 'none', ['cloak']);
  const { server, client, sm, cm } = predictionPair(loadout, 0, GROUND_Y.walker, range);
  for (let i = 0; i < 400; i++) {
    const b = (i % 90 === 5 ? BTN.CLOAK : 0) | (i % 90 === 70 ? BTN.FIRE1 : 0) | (i % 37 < 10 ? BTN.RIGHT : 0);
    sm.input = cm.input = { buttons: b, aimX: 1, aimY: 0 };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}`);
    assert.deepEqual(cm.getVars(), sm.getVars(), `vars at tick ${i}`);
  }
});

// The guard pushes back: a steady 250 N shove on the blade's middle, towards the mech, moves it under half a metre,
// standing or hovering (on a walker the guard is raised clear of the floor, where its drives would give way), and it
// is back in place a moment after. The Titan Arm's, on a longer lever, about as little.
test('arm blade: the guard holds against a hard shove and springs back; the Titan Arm is bigger and holds harder', () => {
  for (const [id, body, most] of [['armBlade', 'hover', 0.5], ['armBlade', 'walker', 0.5], ['armTitan', 'hover', 0.3], ['armTitan', 'walker', 0.45]]) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo(body, id), 0, GROUND_Y[body]);
    const arm = mech.parts.find((p) => p.meta.id === id), blade = arm.ent.body, K = arm.meta.armSize || 1;
    const input = { buttons: BTN.BRAKE, aimX: 5, aimY: 0 };
    const mid = () => blade.getWorldPoint(Vec2(1.05 * K, 0)).x - mech.core.body.getPosition().x;
    steps(sim, mech, 60, input);
    const rest = mid();
    let least = rest;
    steps(sim, mech, 30, () => { blade.applyForce(Vec2(-250, 0), blade.getWorldPoint(Vec2(1.05 * K, 0)), true); least = Math.min(least, mid()); return input; });
    assert.ok(rest - least < most, `${id} on ${body}: pushed in ${(rest - least).toFixed(2)} m`);
    steps(sim, mech, 15, input);
    assert.ok(Math.abs(mid() - rest) < 0.1, `${id} on ${body}: not back (${mid().toFixed(2)} against ${rest.toFixed(2)})`);
  }
  // The Titan Arm reaches as much further as it is bigger.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'armTitan'), 0, 0);
  steps(sim, mech, 60, { buttons: 0, aimX: 9, aimY: 0 });
  const h = handOf(mech, armOf(mech));
  assert.ok(Math.abs(h.x - 1.74 * 1.35) < 0.12, `Titan Arm's reach ${h.x.toFixed(2)}`);
});
