// Actives (shared/parts/modules/actives.js, dashactives.js): no energy, only a cooldown. Each one measured in the sim:
// the key does it, the cooldown holds it back, the battery is never touched, what it does happens, and the browser's
// prediction keeps step with the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout, loadoutCost, offersOf } from '../shared/parts/index.js';
import { BTN, FLAG, sec } from '../shared/constants.js';
import { moduleBit, keyedModules } from '../shared/actionkeys.js';
import { encodeSnapshot, decodeSnapshot } from '../shared/protocol.js';
import {
  QUICK, BURST_COOLDOWN, BURST_R, OVER_COOLDOWN, OVER_TIME, OVER_K, PATCH_COOLDOWN, PATCH, EMP_COOLDOWN, EMP_R, JAM_TIME,
  SAW_COOLDOWN, SAW_TIME, SAWS, SAW_ORBIT,
} from '../shared/parts/modules/actives.js';
import { AFTER_COOLDOWN, SLAM_COOLDOWN, SLAM_R, RECALL_COOLDOWN, RECALL_BACK } from '../shared/parts/modules/dashactives.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (body, w0 = 'none', w1 = 'none', modules = [], mods = {}) =>
  normalizeLoadout({ body, material: 'steel', modules: Array.isArray(modules) ? modules : [modules], weapons: [w0, w1], mods }, 99);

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
const count = (events, t) => events.filter((e) => e.t === t).length;
const hitsOn = (events, pid) => events.filter((e) => e.t === 'hit' && e.pid === pid).reduce((s, e) => s + e.d, 0);
function dummyAt(sim, x, y = 0, loadout = lo('hover'), pid = 2) {
  const d = new Mech(sim, pid, loadout, x, y);
  d.hp = d.maxHp = 1e6;
  return d;
}
// A mech with one active on a weightless hover (or the body given), its key bit, and the part.
function rig(module, mods = [], { body = 'hover', x = 0, y = 0, weapon = 'none', slot = 0 } = {}) {
  const sim = new Sim({ map: range });
  const modules = slot ? ['grapple', module] : [module];
  const family = PARTS[module].meta.family;
  const mech = new Mech(sim, 1, lo(body, weapon, 'none', modules, { [family]: mods }), x, y);
  const part = mech.modules[slot];
  return { sim, mech, part, bit: part.btn };
}
// Press the key for a tick and let it go.
const press = (sim, mech, bit) => [...drive(sim, mech, bit, 1), ...drive(sim, mech, 0, 1)];

const ACTIVES = ['afterimage', 'slam', 'recall', 'fieldBurst', 'overcharge', 'emergencyPatch', 'emp', 'sawRing'];

test('actives: offered in the hangar with a price, two mods each (one a Quick Cycle), and true numbers in the text', () => {
  for (const id of ACTIVES) {
    const meta = PARTS[id].meta, entry = CATALOG.modules.find((m) => m.id === id);
    assert.ok(entry, `${id} in the catalog`);
    assert.ok(meta.active && meta.cooldown > 0, `${id} is an active`);
    assert.ok(entry.total >= 2 && entry.total <= 3, `${id} costs 2-3 points (${entry.total})`);
    const mods = offersOf(meta).map((m) => m.id);
    assert.equal(mods.length, 2, id);
    assert.equal(mods[0], 'quickCycle', id);
    assert.ok(meta.desc.includes(`${meta.cooldown} s cooldown`), `${id} says its cooldown`);
    assert.ok(/No energy/.test(meta.desc), `${id} says it costs no energy`);
    const quick = offersOf(meta)[0];
    assert.ok(quick.desc.includes(`${+(meta.cooldown * QUICK).toFixed(1)} s`), `${id}: ${quick.desc}`);
  }
  // The dash slot's are the Dash's family: one of them or a dash, never both.
  for (const id of ['afterimage', 'slam', 'recall']) {
    assert.equal(PARTS[id].meta.family, 'dash');
    assert.deepEqual(lo('hover', 'sword', 'none', ['dash', id]).modules, ['dash']);
  }
  // The module slot's are families of their own: any two together, in either slot.
  const l = lo('hover', 'sword', 'none', ['emp', 'sawRing'], { emp: ['longJam'], sawRing: ['quickCycle'] });
  assert.deepEqual(l.modules, ['emp', 'sawRing']);
  assert.deepEqual(l.mods, { emp: ['longJam'], sawRing: ['quickCycle'] });
  assert.ok(loadoutCost(l) > loadoutCost(lo('hover', 'sword', 'none', ['emp', 'sawRing'])));
});

test('actives read the key of the slot they are in, so two in one build never share one', () => {
  const a = PARTS.emp.meta, b = PARTS.sawRing.meta;
  assert.equal(moduleBit(a, 0), BTN.ACT0);
  assert.equal(moduleBit(a, 1), BTN.ACT1);
  assert.deepEqual(keyedModules([a, b]).map((k) => k.bit), [BTN.ACT0, BTN.ACT1]);
  assert.deepEqual(keyedModules([PARTS.dash.meta, a]).map((k) => k.bit), [BTN.ABILITY, BTN.ACT1]);
  assert.ok(BTN.ACT1 <= 2 ** 23, 'held exactly in a float32 snapshot var');
  const { mech } = rig('emp', [], { slot: 1 });
  assert.equal(mech.modules[1].btn, BTN.ACT1);
  // Pressing the other slot's key does nothing to it.
  const { sim, mech: m2, part } = rig('fieldBurst');
  drive(sim, m2, BTN.ACT1, 2);
  assert.equal(part.v[0], 0);
});

// Each: the key fires it once and starts the cooldown, holding the key does not fire it again, it fires again only
// once the cooldown is up, and the battery never moves (regen off).
test('actives: cooldown only, never energy', () => {
  for (const id of ACTIVES) {
    const body = id === 'slam' ? 'walker' : 'hover';
    const { sim, mech, part, bit } = rig(id, [], { body, y: id === 'slam' ? 10 : 0 });
    mech.regen = 0;
    if (id === 'emergencyPatch') mech.hp = 10;
    drive(sim, mech, id === 'recall' ? BTN.RIGHT : 0, sec(2.5));   // somewhere to go back to for Recall; settle
    const e0 = mech.energy;
    press(sim, mech, bit);
    const cd = sec(PARTS[id].meta.cooldown);
    assert.ok(part.cooldown() > 0.9, `${id} cooling after the press (${part.cooldown()})`);
    assert.ok(Math.abs(part.cooldownLeft() - PARTS[id].meta.cooldown) < 0.2, `${id}: ${part.cooldownLeft()} s left`);
    drive(sim, mech, bit, cd - 20);   // held: nothing more
    assert.ok(part.cooldown() > 0 && part.cooldown() < 0.2, `${id} still cooling (${part.cooldown()})`);
    drive(sim, mech, 0, 25);
    assert.equal(part.cooldown(), 0, `${id} ready again after ${PARTS[id].meta.cooldown} s`);
    assert.ok(Math.abs(mech.energy - e0) < 1e-6, `${id} spent no energy (${e0} -> ${mech.energy})`);
  }
});

test('Quick Cycle: every active is back in 70% of the time', () => {
  for (const id of ACTIVES) {
    const { sim, mech, part, bit } = rig(id, ['quickCycle'], { body: id === 'slam' ? 'walker' : 'hover', y: id === 'slam' ? 10 : 0 });
    if (id === 'emergencyPatch') mech.hp = 10;
    drive(sim, mech, id === 'recall' ? BTN.RIGHT : 0, sec(2.5));
    press(sim, mech, bit);
    assert.ok(Math.abs(part.cooldownLeft() - PARTS[id].meta.cooldown * QUICK) < 0.2, `${id}: ${part.cooldownLeft()}`);
  }
});

test('Field Burst: throws mechs and props away, turns enemy rounds back as its own', () => {
  const { sim, mech, bit } = rig('fieldBurst');
  const d = dummyAt(sim, 3, 0);
  const crate = sim.spawn('crate', { x: -3, y: 0 });
  crate.body.setGravityScale(0);
  // A round on its way in.
  const shooter = new Mech(sim, 3, lo('hover', 'gun'), 12, -1);
  drive(sim, shooter, 0, 2);
  const round = sim.spawn('bullet', { x: 4, y: -1, angle: Math.PI, vx: -60, vy: 0, owner: 3, group: shooter.group });
  const ev = press(sim, mech, bit);
  assert.equal(count(ev, 'fieldBurst'), 1);
  assert.ok(d.core.body.getLinearVelocity().x > 8, `the mech thrown away (${d.core.body.getLinearVelocity().x})`);
  assert.ok(crate.body.getLinearVelocity().x < -8, 'the crate thrown away');
  assert.ok(hitsOn(ev, 2) > 0, 'a little blast damage');
  if (!round.gone) {
    assert.ok(round.body.getLinearVelocity().x > 0, 'the round turned back outwards');
    assert.equal(round.owner, 1, 'and it is ours');
  }
  // Out of reach: untouched.
  const { sim: s2, mech: m2, bit: b2 } = rig('fieldBurst');
  const far = dummyAt(s2, BURST_R + 2, 0);
  press(s2, m2, b2);
  assert.ok(Math.abs(far.core.body.getLinearVelocity().x) < 1);
});

test('Overcharge: +40% to everything dealt for 3 s, shown by a flag, then back to normal', () => {
  const sword = (over) => {
    const { sim, mech, part, bit } = rig('overcharge', [], { weapon: 'gun' });
    const d = dummyAt(sim, 5, 0);
    if (over) press(sim, mech, bit);
    assert.equal(mech.dealtK, over ? OVER_K : 1);
    assert.equal(!!(mech.flags() & FLAG.OVERCHARGE), !!over);
    const ev = drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 30);
    return { dmg: hitsOn(ev, 2), sim, mech, part };
  };
  const plain = sword(false).dmg, over = sword(true);
  assert.ok(plain > 0);
  assert.ok(Math.abs(over.dmg / plain - OVER_K) < 0.02, `${plain} -> ${over.dmg}`);
  drive(over.sim, over.mech, 0, sec(OVER_TIME));
  assert.equal(over.mech.dealtK, 1, 'over after 3 s');
  assert.equal(over.mech.flags() & FLAG.OVERCHARGE, 0);
});

test('Emergency Patch: a quarter of the hull back at once; nothing (and no cooldown) at full hull', () => {
  const { sim, mech, part, bit } = rig('emergencyPatch');
  let ev = press(sim, mech, bit);
  assert.equal(part.v[0], 0, 'full hull: not used');
  assert.equal(count(ev, 'patch'), 0);
  mech.hp = mech.maxHp * 0.3;
  ev = press(sim, mech, bit);
  assert.ok(Math.abs(mech.hp - mech.maxHp * (0.3 + PATCH)) < 0.01, `${mech.hp}`);
  assert.equal(count(ev, 'patch'), 1);
  assert.ok(part.v[0] > 0);
  // Never past full.
  const { sim: s2, mech: m2, bit: b2 } = rig('emergencyPatch', ['deepPatch']);
  m2.hp = m2.maxHp - 5;
  press(s2, m2, b2);
  assert.equal(m2.hp, m2.maxHp);
});

test('EMP: jams enemies in reach and in sight: field down, cloak dropped, no charge, no battery charge', () => {
  const { sim, mech, bit } = rig('emp');
  const shielded = dummyAt(sim, 4, 0, lo('hover', 'plasmaBall', 'none', ['shield']), 2);
  const cloaked = dummyAt(sim, -4, 0, lo('hover', 'none', 'none', ['cloak']), 3);
  const far = dummyAt(sim, EMP_R + 3, 0, lo('hover', 'none', 'none', ['shield']), 4);
  drive(sim, mech, 0, 30);
  // Cloak up, a ball charging, field up.
  cloaked.input = { buttons: BTN.CLOAK, aimX: 1, aimY: 0 };
  shielded.input = { buttons: BTN.FIRE1, aimX: -1, aimY: 0 };
  sim.step(); cloaked.input = { buttons: 0, aimX: 1, aimY: 0 };
  drive(sim, mech, 0, 30);
  const field = shielded.modules[0], cloak = cloaked.modules[0], ball = shielded.parts.find((p) => p.slot === 'weapon');
  assert.ok(field.up(), 'the field is up');
  assert.ok(cloak.active(), 'the cloak is up');
  assert.ok(ball.charge() > 0, 'the ball is charging');
  const ev = press(sim, mech, bit);
  assert.equal(count(ev, 'emp'), 1);
  assert.equal(count(ev, 'jammed'), 2, 'the two in reach');
  assert.ok(shielded.jam > 0 && cloaked.jam > 0 && !far.jam);
  assert.ok(!field.up(), 'the field drops');
  assert.ok(!cloak.active(), 'the cloak drops');
  assert.equal(ball.charge(), 0, 'the charge is gone');
  assert.ok(shielded.flags() & FLAG.JAM);
  // While jammed: no charge builds (the trigger held), the battery does not charge, the cloak will not come up.
  shielded.energy = 10;
  cloaked.input = { buttons: BTN.CLOAK, aimX: 1, aimY: 0 };
  drive(sim, mech, 0, 20);
  assert.equal(ball.charge(), 0, 'holding the trigger charges nothing');
  assert.ok(shielded.energy <= 10, `no battery charge (${shielded.energy})`);
  assert.ok(!cloak.active());
  // Over after JAM_TIME: all back.
  drive(sim, mech, 0, sec(JAM_TIME) - 20);
  assert.equal(shielded.jam, 0);
  shielded.input = { buttons: 0, aimX: -1, aimY: 0 };
  const e1 = shielded.energy;
  drive(sim, mech, 0, 10);
  assert.ok(shielded.energy > e1, 'the battery charging again');
  shielded.input = { buttons: BTN.FIRE1, aimX: -1, aimY: 0 };
  drive(sim, mech, 0, 10);
  assert.ok(ball.charge() > 0, 'charging the ball again');
  // A wall in between: not jammed.
  const sim2 = new Sim({ map: { ...range, solids: [...range.solids, R(2, -10, 2.6, 10)] } });
  const m2 = new Mech(sim2, 1, lo('hover', 'none', 'none', ['emp']), 0, 0);
  const behind = dummyAt(sim2, 5, 0);
  press(sim2, m2, m2.modules[0].btn);
  assert.equal(behind.jam, 0, 'behind the wall');
});

test('Saw Ring: blades swing out and orbit, cut what they touch, then fold back; a blade parries them', () => {
  const { sim, mech, part, bit } = rig('sawRing');
  assert.equal(part.saws.length, SAWS);
  const d = dummyAt(sim, SAW_ORBIT + 0.3, 0);
  d.core.body.setGravityScale(0);
  const dist = () => part.saws.map((s) => Math.hypot(s.body.getPosition().x - mech.x, s.body.getPosition().y - mech.y));
  assert.ok(Math.max(...dist()) < 0.7, 'folded on the hub');
  const ev = [...press(sim, mech, bit), ...drive(sim, mech, 0, 30)];
  assert.equal(count(ev, 'sawRing'), 1);
  for (const r of dist()) assert.ok(Math.abs(r - SAW_ORBIT) < 0.05, `on the orbit (${r})`);
  assert.ok(hitsOn(ev, 2) > 0, 'cut');
  const ev2 = drive(sim, mech, 0, sec(SAW_TIME));
  assert.ok(Math.max(...dist()) < 0.7, 'folded again');
  assert.ok(!part.spinning());
  assert.equal(count(ev2.filter((e) => e.tick > sim.tick - 10), 'sawCut'), 0, 'no cuts once folded');
  // The cuts on one thing come at most four a second.
  const cuts = [...ev, ...ev2].filter((e) => e.t === 'sawCut').map((e) => e.tick);
  for (let i = 1; i < cuts.length; i++) assert.ok(cuts[i] - cuts[i - 1] >= sec(0.25), `${cuts}`);
  // Fourth Blade.
  assert.equal(rig('sawRing', ['fourthBlade']).part.saws.length, SAWS + 1);
});

test('Afterimage: a free dash on an 8 s cooldown that leaves a decoy the bots can find', () => {
  const { sim, mech, part } = rig('afterimage');
  mech.regen = 0;
  drive(sim, mech, 0, 10);
  const x0 = mech.x, e0 = mech.energy;
  drive(sim, mech, BTN.ABILITY | BTN.RIGHT, 1); drive(sim, mech, 0, 1);
  assert.ok(mech.core.body.getLinearVelocity().x > 15, 'dashed');
  assert.equal(mech.energy, e0);
  const decoy = mech.decoy;
  assert.ok(decoy && !decoy.gone && decoy.kind.name.endsWith('Echo'), 'a decoy');
  assert.ok(Math.abs(decoy.body.getPosition().x - x0) < 0.5);
  assert.ok(Math.abs(part.cooldownLeft() - AFTER_COOLDOWN) < 0.1);
  // It soaks one hit.
  assert.ok(sim.damage(decoy, 30, 2, 'kinetic') > 0);
  drive(sim, mech, 0, 1);
  assert.ok(decoy.gone);
});

test('Slam: a dive that lands hard, throws and hurts what is near, by how fast it came down', () => {
  const land = (y0) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('walker', 'none', 'none', ['slam']), 0, y0);
    const d = dummyAt(sim, 2.2, 18.8, lo('walker'));
    drive(sim, mech, 0, 5);
    const ev = [...drive(sim, mech, BTN.ABILITY, 1), ...drive(sim, mech, 0, 90)];
    return { ev, d, mech, dmg: hitsOn(ev, 2), self: hitsOn(ev, 1) };
  };
  const high = land(8), low = land(18.8);
  assert.equal(count(high.ev, 'slam'), 1, 'landed');
  assert.ok(high.dmg > low.dmg * 1.5, `from high it hurts more (${low.dmg} -> ${high.dmg})`);
  assert.ok(low.dmg > 0, 'a ground pound still hurts');
  const s = high.ev.find((e) => e.t === 'slam');
  assert.ok(s.s > 26, `came down fast (${s.s} m/s)`);
  // Out of reach: no harm.
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('walker', 'none', 'none', ['slam']), 0, 8);
  const far = dummyAt(sim, SLAM_R + 3, 18.8, lo('walker'));
  const ev = [...drive(sim, mech, BTN.ABILITY, 1), ...drive(sim, mech, 0, 90)];
  assert.equal(hitsOn(ev, 2), 0);
  void far;
});

test('Recall: back to where it was 2 s ago, stopped, hull untouched; to a clear place only', () => {
  const { sim, mech, part } = rig('recall');
  drive(sim, mech, 0, 10);
  const x0 = mech.x, y0 = mech.y;
  drive(sim, mech, BTN.RIGHT, sec(RECALL_BACK));
  assert.ok(mech.x - x0 > 3, `went off (${mech.x - x0} m)`);
  mech.hp = 40;
  const ev = [...drive(sim, mech, BTN.ABILITY, 1)];
  const r = ev.find((e) => e.t === 'recall');
  assert.ok(r, 'recalled');
  assert.ok(Math.hypot(mech.x - x0, mech.y - y0) < 1.2, `back where it was (${mech.x - x0}, ${mech.y - y0})`);
  assert.ok(Math.hypot(mech.core.body.getLinearVelocity().x, mech.core.body.getLinearVelocity().y) < 0.5, 'stopped dead');
  assert.equal(mech.hp, 40, 'hull as it was');
  assert.ok(r.p.length >= 4, 'the way back for the browser to draw');
  assert.ok(Math.abs(part.cooldownLeft() - RECALL_COOLDOWN) < 0.1);
  // Somewhere taken since: the nearest clear place after it.
  const s2 = new Sim({ map: range });
  const m2 = new Mech(s2, 1, lo('hover', 'none', 'none', ['recall']), 0, 0);
  drive(s2, m2, 0, 10);
  drive(s2, m2, BTN.RIGHT, sec(RECALL_BACK));
  const block = s2.spawn('crate', { x: 0, y: 0 });
  block.body.setType('static');
  const ev2 = drive(s2, m2, BTN.ABILITY, 1);
  const r2 = ev2.find((e) => e.t === 'recall');
  assert.ok(r2, 'recalled');
  assert.ok(Math.abs(r2.x) > 0.6, `not into the crate (${r2.x})`);
});

test('actives are predicted: the browser keeps step with the server, vars and bodies alike', () => {
  const cases = [['afterimage', 'hover', 0], ['slam', 'walker', 12], ['recall', 'hover', 0], ['fieldBurst', 'hover', 0], ['overcharge', 'hover', 0], ['emergencyPatch', 'hover', 0], ['emp', 'hover', 0], ['sawRing', 'hover', 0]];
  for (const [id, body, y] of cases) {
    const l = lo(body, 'sword', 'none', [id, 'repair']);
    const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
    const sm = new Mech(server, 1, l, 0, y), cm = new Mech(client, 1, l, 0, y, sm.ids);
    assert.equal(cm.getVars().length, sm.getVars().length, id);
    const bit = sm.modules[0].btn;
    for (let i = 0; i < 300; i++) {
      sm.input = cm.input = { buttons: (i % 97 === 5 || i % 97 === 50 ? bit : 0) | (i % 60 < 30 ? BTN.RIGHT : BTN.LEFT | BTN.UP), aimX: 1, aimY: 0 };
      server.step(); client.step();
      cm.hp = sm.hp;   // the hull is the server's (the browser hears it in the snapshot)
      const err = Math.max(...sm.ents.map((e, k) => { const p = e.body.getPosition(), q = cm.ents[k].body.getPosition(); return Math.hypot(p.x - q.x, p.y - q.y); }));
      assert.ok(err < 0.02, `${id}: tick ${i} off by ${err}`);
      assert.deepEqual(cm.getVars(), sm.getVars(), `${id}: tick ${i}`);
    }
  }
});

test('a jam and an active\'s state go round the wire with the mech', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', ['sawRing', 'overcharge']), 0, 0);
  mech.input = { buttons: BTN.ACT0 | BTN.ACT1, aimX: 1, aimY: 0 };
  sim.step();
  mech.jam = 40;
  const vars = mech.getVars();
  const copy = new Mech(new Sim({ map: range, authoritative: false }), 1, mech.loadout, 0, 0, mech.ids);
  copy.setVars(Float32Array.from(vars));
  assert.equal(copy.jam, 40);
  assert.ok(copy.modules[0].spinning() && copy.modules[1].running());
  assert.equal(copy.modules[0].v[0], mech.modules[0].v[0]);
  void encodeSnapshot; void decodeSnapshot; void Vec2;
});
