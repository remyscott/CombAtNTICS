// The mods of one blade or one branch of the melee weapons (longBlade, heavyTip, cleaver, the katanas' and the arms'),
// each measured in the sim with and without it, against the number its text gives. The sword's shared ones (Counterweight,
// Double Blade and so on) are in mods-melee.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, OFFERS, normalizeLoadout } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';
import { KINDS } from '../shared/kinds.js';
import { wreckKindOf } from '../shared/wrecks.js';
import { masteryLook } from '../shared/masterylook.js';
import { masteryFinish } from '../shared/cosmetics.js';
import '../shared/props.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const bounds = { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 };
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds };
// The mods are fitted after normalizing, so any the part defines stays on.
const lo = (weapon, mods = [], { body = 'hover', size = 0 } = {}) => ({ ...normalizeLoadout({ body, material: 'steel', modules: [], weapons: [weapon, 'none'], size }, 99), mods: { weapon0: mods } });
const weaponOf = (mech) => mech.parts.find((p) => p.slot === 'weapon');
const log = (...a) => console.log('   ', ...a);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a.toFixed(3)}, expected ${b} ± ${tol}`);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const descOf = (weapon, mod) => PARTS[weapon].meta.mods.find((m) => m.id === mod).desc;
const still = (mech) => { for (const e of mech.ents) e.body.setGravityScale(0); };
function speedOf(mech) {
  let x = 0, y = 0, m = 0;
  for (const e of mech.ents) { const v = e.body.getLinearVelocity(), k = e.body.getMass(); x += v.x * k; y += v.y * k; m += k; }
  return Math.hypot(x / m, y / m);
}

// A weightless hover with `weapon` at the origin, its blade along +x, and floating dummies at `targets` ([x, y]).
function arena(weapon, mods = [], targets = [], { size = 0, map = range } = {}) {
  const sim = new Sim({ map }), a = new Mech(sim, 1, lo(weapon, mods, { size }), 0, 0), p = weaponOf(a), blade = p.ent.body;
  still(a);
  if (!p.meta.arm) blade.setTransform(a.core.body.getPosition(), 0);
  const add = (x, y, o) => { const m = new Mech(sim, 2 + sim.mechs.size, lo('none', [], o), x, y); m.hp = 1e9; still(m); return m; };
  const ds = targets.map(([x, y]) => add(x, y)), hits = [];
  const step = (buttons = 0, n = 1, aim = [1, 0], full = true) => {
    for (let i = 0; i < n; i++) {
      if (full) a.energy = a.maxEnergy;
      a.input = { buttons, aimX: aim[0], aimY: aim[1] };
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid !== 1) hits.push({ pid: e.pid, d: e.d, tick: sim.tick });
      sim.events.length = 0;
    }
  };
  return { sim, a, p, blade, ds, hits, step, add };
}

test('every mod a melee weapon offers is defined there with that weapon\'s own numbers', () => {
  for (const [id, words] of Object.entries({
    sword: { longBlade: ['20%', '3.5 m'] }, bigSword: { heavyTip: ['50%'] }, greatsword: { heavyTip: ['50%'], cleaver: [] }, meteorBlade: { cleaver: [] },
    katana: { longDraw: ['5 m', 'of 4'], pursuit: ['13 m', 'of 10'] }, nodachi: { fastDraw: ['0.15 s'], pursuit: ['14 m', 'of 11'] }, thousandCuts: { pursuit: ['14 m', 'of 11', 'chain'] },
    twinKatana: { thirdCut: ['three', '13 damage', '28 energy'], cyclone: ['30%', '20 m/s'] },
    armBlade: { longArm: ['0.6 m', '4.3 m', '3.7'], fastServo: ['9 energy', 'of 14'], firmGuard: ['4 energy', 'of 8'] },
    armTitan: { firmGuard: ['6 energy', 'of 12'], heavyFist: ['40%'] }, armPiston: { firmGuard: ['6 energy', 'of 12'] },
  })) {
    for (const mod of OFFERS[id]) assert.ok(PARTS[id].meta.mods.some((m) => m.id === mod), `${id}: ${mod}`);
    for (const [mod, has] of Object.entries(words)) for (const w of has) assert.ok(descOf(id, mod).includes(w), `${id} ${mod}: "${w}" in "${descOf(id, mod)}"`);
    for (const m of PARTS[id].meta.mods) assert.ok(!/—|undefined|NaN/.test(m.desc), `${id} ${m.id}`);
  }
  for (const id of ['katana', 'nodachi', 'thousandCuts', 'twinKatana']) for (const mod of ['serrated', 'energized']) assert.match(descOf(id, mod), /Iaido and Flash Cut do not count/);
});

// ---- swords ------------------------------------------------------------------------------------------------------

test('long blade: 20% longer in the hitbox and the drawing alike, wherever the kind is used, and slower to spin up', () => {
  const len = (kind) => { const xs = kind.shapes.flatMap((s) => s.pts.map(([x]) => x)); return Math.max(...xs) - Math.min(...xs); };
  for (const size of [0, 3]) {
    const plain = arena('sword', [], [], { size }), long = arena('sword', ['longBlade'], [], { size });
    const reach = (w) => { let r = 0; for (let f = w.blade.getFixtureList(); f; f = f.getNext()) for (const v of f.getShape().m_vertices) r = Math.max(r, v.x); return r / w.a.scale; };
    near(reach(plain), 3.05, 1e-6, 'plain fixture'); near(reach(long), 3.5, 1e-6, 'long fixture');
    near(len(long.p.ent.kind) / len(plain.p.ent.kind), 1.2, 1e-9, 'the blade');
    assert.equal(long.p.ent.partId, 'sword', 'still the sword\'s to the mastery skins');
  }
  // No separate look: what is drawn is the shapes the fixtures were made of.
  assert.ok(!KINDS.swordLong.look && KINDS.swordLong.of === 'sword' && KINDS.swordLong2.of === 'sword');
  assert.equal(arena('sword', ['longBlade', 'doubleBlade']).p.ent.kind.name, 'swordLong2');
  for (const name of ['swordLong', 'swordLong2', 'armUpperLong', 'armForeLong']) {
    assert.ok(wreckKindOf(KINDS[name]), `${name} leaves a wreck`);
    for (const tier of [1, 2, 3]) assert.ok(masteryLook(KINDS[name], KINDS[name].shapes, { ...KINDS[name].finish }, masteryFinish(tier, 0x5ccaf0)).length >= KINDS[name].shapes.length);
  }
  const ticks = (mods, w) => { const r = arena('sword', mods); for (let i = 1; i < 300; i++) { r.step(BTN.SPIN_CW); if (r.blade.getAngularVelocity() - r.a.core.body.getAngularVelocity() >= w) return i; } return Infinity; };
  const [a6, b6, a9, b9] = [ticks([], 6), ticks(['longBlade'], 6), ticks([], 9), ticks(['longBlade'], 9)];
  log(`6 rad/s in ${a6} -> ${b6} ticks, 9 rad/s in ${a9} -> ${b9}`);
  for (const k of [b6 / a6, b9 / a9]) near(k, 1.5, 0.2, 'about 50% longer');
});

// A blade let go at 10 rad/s meets a dummy: over distances and angles, the dummy's speed right after the first hit.
function blows(weapon, mods, o = {}) {
  const v = [], d = [];
  for (const dist of [2, 2.6, 3.2]) for (const ahead of [0.7, 0.9, 1.1, 1.3]) {
    const w = arena(weapon, mods), t = w.add(Math.cos(ahead) * dist, Math.sin(ahead) * dist, o);
    w.p.spin(10);
    for (let i = 0; i < 14 && !w.hits.length; i++) w.step(0);
    if (w.hits.length) { v.push(speedOf(t)); d.push(w.hits[0].d); }
  }
  return { v: mean(v), d: mean(d), n: v.length };
}

test('heavy tip: a hit sends the target off 50% faster for the same damage', () => {
  for (const weapon of ['bigSword', 'greatsword']) for (const body of ['hover', 'walker', 'rover']) {
    const plain = blows(weapon, [], { body }), heavy = blows(weapon, ['heavyTip'], { body });
    log(`${weapon} on a ${body}: thrown at ${plain.v.toFixed(1)} -> ${heavy.v.toFixed(1)} m/s (x${(heavy.v / plain.v).toFixed(2)}), damage ${plain.d.toFixed(0)} -> ${heavy.d.toFixed(0)}`);
    assert.ok(plain.n >= 8 && heavy.n === plain.n);
    near(heavy.v / plain.v, 1.5, 0.06, 'shove');
    near(heavy.d, plain.d, 1e-6, 'damage');
  }
});

test('cleaver: a hit leaves the blade spinning as if it had met nothing, and no faster', () => {
  for (const weapon of ['greatsword', 'meteorBlade']) {
    const run = (mods, dist) => { const w = arena(weapon, mods, dist ? [[Math.cos(0.9) * dist, Math.sin(0.9) * dist]] : []); w.p.spin(10); const c = []; for (let i = 0; i < 12; i++) { w.step(0); c.push(w.p.turning(w.blade)); } return { c, w }; };
    const free = run(['cleaver']).c;
    for (const dist of [2.6, 4.2]) {
      const plain = run([], dist), cut = run(['cleaver'], dist);
      log(`${weapon}, target ${dist} m out: after the hit ${plain.c[9].toFixed(1)} rad/s -> ${cut.c[9].toFixed(1)} (free ${free[9].toFixed(1)})`);
      assert.ok(cut.c[9] > free[9] * 0.93, 'as good as free');
      assert.ok(Math.max(...cut.c) <= free[0] + 1e-6, 'never faster than it went in');
      for (let i = 4; i < 12; i++) assert.ok(cut.c[i] <= free[i] + 1.1, `tick ${i}: ${cut.c[i].toFixed(2)} against ${free[i].toFixed(2)} free`);
      assert.ok(speedOf(cut.w.ds[0]) > 10, 'the target was knocked away, not passed through');
    }
    assert.ok(run([], 4.2).c[9] < free[9] * 0.7, 'a plain blade loses its spin out there');
  }
});

test('cleaver: a target held in place, the map and other blades still stop the blade, and it does not go through them', () => {
  // A dummy in a slot it cannot leave downwards; the wielder is held where it is and keeps driving.
  const jam = (mods, spin) => {
    const x = 3.8, w = arena('greatsword', mods, [], { map: { id: 'slot', solids: [R(-80, 20, 80, 24), R(x - 0.35, 1.16, x + 0.35, 3), R(x - 0.9, 0.4, x - 0.7, 3), R(x + 0.7, 0.4, x + 0.9, 3)], bounds } });
    const d = w.add(x, 0.5), b = w.blade;
    b.setTransform(Vec2(0, 0), -1.2); w.p.spin(spin);
    let past = 0, top = 0;
    for (let i = 0; i < 150; i++) {
      w.a.core.body.setTransform(Vec2(0, 0), 0); w.a.core.body.setLinearVelocity(Vec2(0, 0));
      w.step(BTN.SPIN_CW);
      const q = d.core.body.getPosition(), a = b.getAngle();
      if (a > Math.atan2(q.y, q.x) + 0.1) past++;
      if (i > 40) top = Math.max(top, Math.abs(w.p.turning(b)));
    }
    return { past, top };
  };
  for (const spin of [8, 14]) {
    const plain = jam([], spin), cut = jam(['cleaver'], spin);
    log(`held target, going in at ${spin} rad/s: ticks past it ${plain.past} -> ${cut.past}, turning at most ${plain.top.toFixed(1)} -> ${cut.top.toFixed(1)} afterwards`);
    assert.equal(cut.past, 0, 'never past it');
    assert.ok(cut.top <= plain.top + 1.5, 'nor driven round by it');
  }
  // Blade on blade, and a wall.
  const clash = (mods) => { const w = arena('greatsword', mods), e = new Mech(w.sim, 9, lo('greatsword'), 4.6, 0); still(e); weaponOf(e).ent.body.setTransform(e.core.body.getPosition(), Math.PI); w.blade.setTransform(Vec2(0, 0), -0.9); w.p.spin(8); for (let i = 0; i < 14; i++) { e.input = { buttons: BTN.BRAKE, aimX: 1, aimY: 0 }; w.step(0); } return w.p.turning(w.blade); };
  near(clash(['cleaver']), clash([]), 1e-9, 'a clash is a clash');
  const wall = (mods) => { const w = arena('greatsword', mods, [], { map: { id: 'wall', solids: [R(-80, 2.5, 80, 24)], bounds } }); w.p.spin(8); w.step(0, 30); return w.p.turning(w.blade); };
  near(wall(['cleaver']), wall([]), 1e-9, 'so is the floor');
});

// ---- katanas -----------------------------------------------------------------------------------------------------

const cutsAt = (weapon, mods, at, dmg, size = 0) => { const w = arena(weapon, mods, [at], { size }); w.step(BTN.BRAKE, 5); w.step(BTN.FIRE1, 2); const t = w.sim.tick + 1; w.step(0, 70); return w.hits.filter((h) => Math.abs(h.d - dmg) < 0.01).map((h) => h.tick - t); };

test('long draw: an Iaido reaches 5 m instead of 4', () => {
  for (const [size, k] of [[0, 1], [3, 1.953125]]) {
    const hit = (mods, d) => cutsAt('katana', mods, [-d * k, 0], 20, size).length;
    assert.deepEqual([hit([], 3.8), hit([], 4.3), hit([], 4.8)], [1, 0, 0]);
    assert.deepEqual([hit(['longDraw'], 3.8), hit(['longDraw'], 4.8), hit(['longDraw'], 5.3)], [1, 1, 0]);
  }
});

test('pursuit: a Flash Cut reaches 3 m further, every jump of a chain too', () => {
  const flash = (weapon, mods, d) => { const w = arena(weapon, mods, [[d, 0]]); w.step(BTN.BRAKE, 5); w.step(BTN.BRAKE | BTN.FIRE1); return w.hits.length; };
  for (const [weapon, r] of [['katana', 10], ['nodachi', 11], ['thousandCuts', 11]]) {
    assert.deepEqual([flash(weapon, [], r - 0.3), flash(weapon, [], r + 0.3)], [1, 0], weapon);
    assert.deepEqual([flash(weapon, ['pursuit'], r + 2.7), flash(weapon, ['pursuit'], r + 3.3)], [1, 0], weapon);
  }
  const chain = (mods, gap) => { const w = arena('thousandCuts', mods, [1, 2, 3, 4, 5].map((i) => [i * gap, 0])); w.step(BTN.BRAKE, 5); w.step(BTN.BRAKE | BTN.FIRE1); w.step(0, 120); return new Set(w.hits.filter((h) => Math.abs(h.d - 26) < 0.01).map((h) => h.pid)).size; };
  assert.equal(chain([], 13), 0);
  assert.equal(chain(['pursuit'], 13), 4, 'still four at the most');
  assert.equal(chain(['pursuit'], 15.5), 0);
});

test('fast draw: the Nodachi\'s Iaido strikes 0.15 s sooner', () => {
  const [a] = cutsAt('nodachi', [], [3, 1], 28), [b] = cutsAt('nodachi', ['fastDraw'], [3, 1], 28);
  log(`struck ${a} -> ${b} ticks after letting go`);
  assert.equal(a - b, 9);
});

test('third cut: the Twin Katana\'s Iaido lands three cuts of 13 for the same energy, wherever two landed', () => {
  for (const d of [2.2, 3]) {
    const two = cutsAt('twinKatana', [], [0, d], 13), three = cutsAt('twinKatana', ['thirdCut'], [0, d], 13);
    log(`target at ${d} m: cuts at ticks ${two} -> ${three}`);
    assert.equal(two.length, 2); assert.equal(three.length, 3);
    near(three[2] - two[1], 12, 2, '0.2 s longer');
  }
  const cost = (mods) => { const w = arena('twinKatana', mods); w.a.regen = 0; w.step(BTN.FIRE1, 2); w.step(0, 60, [1, 0], false); return w.a.maxEnergy - w.a.energy; };
  near(cost([]), 28, 0.01, 'energy'); near(cost(['thirdCut']), 28, 0.01, 'energy');
});

test('cyclone: the Whirlwind pulls 30% harder, up to the same top speed', () => {
  const run = (mods) => { const w = arena('twinKatana', mods); w.step(BTN.FIRE1, 15); const at = () => w.a.ents.reduce((s, e) => s + e.body.getLinearVelocity().x * e.body.getMass(), 0) / w.a.mass(); const v0 = at(); w.step(BTN.FIRE1, 12); const v1 = at(); w.step(BTN.FIRE1, 60); return { pull: (v1 - v0) * 5, top: at() }; };
  const a = run([]), b = run(['cyclone']);
  log(`pull ${a.pull.toFixed(1)} -> ${b.pull.toFixed(1)} m/s², top ${a.top.toFixed(1)} -> ${b.top.toFixed(1)} m/s`);
  near(b.pull / a.pull, 1.3, 0.04, 'pull');
  near(a.top, 20, 1, 'top speed'); near(b.top, 20, 1, 'top speed');
});

// ---- arms --------------------------------------------------------------------------------------------------------

test('long arm: the blade\'s point reaches 4.3 m instead of 3.7, tucks in as close, and the arm is drawn as long as it is', () => {
  for (const size of [0, 3]) for (const body of ['hover', 'walker']) {
    const tip = (mods, d) => {
      const sim = new Sim({ map: range }), a = new Mech(sim, 1, lo('armBlade', mods, { body, size }), 0, body === 'hover' ? 0 : 18), p = weaponOf(a);
      for (let i = 0; i < 120; i++) { a.energy = a.maxEnergy; a.input = { buttons: 0, aimX: d * a.scale, aimY: -0.1 }; sim.step(); }
      const t = p.ent.body.getWorldPoint(Vec2(1.95 * a.scale, 0)), c = a.core.body.getPosition(), e = p.fore.body.getPosition(), w = p.grip.getPosition(), k = p.fore.kind.shapes[0].pts;
      near(Math.hypot(w.x - e.x, w.y - e.y) / a.scale, Math.max(...k.map(([x]) => x)), 0.02, 'the forearm as drawn ends at the wrist');
      return Math.hypot(t.x - c.x, t.y - c.y) / a.scale;
    };
    near(tip([], 9), 3.69, 0.03, 'plain'); near(tip(['longArm'], 9), 4.29, 0.03, 'long');
    near(tip(['longArm'], 1), tip([], 1), 0.04, 'tucked in');
  }
});

const drained = (weapon, mods, buttons) => { const w = arena(weapon, mods); w.a.regen = 0; w.step(0, 60, [6, 0]); w.a.energy = w.a.maxEnergy; w.step(buttons, 60, [6, 0], false); return w.a.maxEnergy - w.a.energy; };

test('efficient servo: the power stroke costs 9 energy a second instead of 14, and strokes as hard', () => {
  near(drained('armBlade', [], BTN.FIRE1), 14, 0.05, 'plain'); near(drained('armBlade', ['fastServo'], BTN.FIRE1), 9, 0.05, 'servo');
  const swing = (mods) => { const w = arena('armBlade', mods); w.step(0, 60, [9, 0]); w.step(BTN.FIRE1, 12, [0, 9]); return w.blade.getAngle(); };
  near(swing(['fastServo']), swing([]), 1e-9, 'the same stroke');
});

test('firm guard: the guard costs half, and holds as firmly', () => {
  for (const [weapon, cost] of [['armBlade', 8], ['armTitan', 12], ['armPiston', 12]]) {
    near(drained(weapon, [], BTN.BRAKE), cost, 0.05, weapon); near(drained(weapon, ['firmGuard'], BTN.BRAKE), cost / 2, 0.05, weapon);
    const give = (mods) => { const w = arena(weapon, mods); w.step(BTN.BRAKE, 80, [6, 0]); w.blade.applyLinearImpulse(Vec2(-6, 0), w.blade.getWorldCenter()); w.step(BTN.BRAKE, 4, [6, 0]); return w.blade.getWorldCenter().x - w.a.x; };
    near(give(['firmGuard']), give([]), 1e-9, `${weapon} gives way as much`);
  }
});

test('heavy fist: a power stroke\'s hit shoves 40% harder for the same damage; an ordinary swing\'s does not', () => {
  const run = (mods, buttons, body) => {
    const v = [], d = [];
    for (const ang of [0.8, 1.1, 1.4, 1.7]) for (const dist of [3, 3.8, 4.6]) {
      const w = arena('armTitan', mods);
      w.step(0, 80, [9, 0]);
      const t = w.add(w.a.x + Math.cos(ang) * dist, w.a.y + Math.sin(ang) * dist, { body });
      for (let i = 0; i < 60 && !w.hits.length; i++) { const h = Math.min(Math.PI, i * 0.12); w.step(buttons, 1, [9 * Math.cos(h), 9 * Math.sin(h)]); }
      if (w.hits.length) { v.push(speedOf(t)); d.push(w.hits[0].d); }
    }
    return { v: mean(v), d: mean(d), n: v.length };
  };
  for (const body of ['hover', 'walker']) {
    const a = run([], BTN.FIRE1, body), b = run(['heavyFist'], BTN.FIRE1, body);
    log(`stroke on a ${body}: thrown at ${a.v.toFixed(1)} -> ${b.v.toFixed(1)} m/s (x${(b.v / a.v).toFixed(2)})`);
    assert.ok(a.n >= 10 && a.n === b.n);
    near(b.v / a.v, 1.4, 0.06, 'shove'); near(b.d, a.d, 1e-6, 'damage');
  }
  near(run(['heavyFist'], 0, 'hover').v, run([], 0, 'hover').v, 1e-9, 'no stroke, no extra');
});

// ---- prediction --------------------------------------------------------------------------------------------------

function seeded(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; }
const gap = (s, c) => Math.max(...s.ents.map((e, k) => { const p = e.body.getPosition(), q = c.ents[k].body.getPosition(); return Math.hypot(p.x - q.x, p.y - q.y) + Math.abs(e.body.getAngle() - c.ents[k].body.getAngle()); }));

test('prediction: with every mod a weapon offers, the browser\'s sim agrees with the server\'s for 400 ticks of mashing, at both sizes', () => {
  const keys = [BTN.LEFT, BTN.RIGHT, BTN.JUMP, BTN.SPIN_CW, BTN.SPIN_CCW, BTN.BRAKE, BTN.FIRE1, BTN.FIRE1];
  for (const weapon of ['sword', 'bigSword', 'greatsword', 'meteorBlade', 'katana', 'nodachi', 'thousandCuts', 'twinKatana', 'armBlade', 'armTitan', 'armPiston']) {
    for (const body of ['hover', 'walker']) for (const size of [0, 3]) {
      // (A floor wide enough that a walker built up to speed does not run off it and die, which only the server does.)
      const map = { ...range, solids: [R(-300, 20, 300, 24)], bounds: { ...bounds, x0: -300, x1: 300 } };
      const server = new Sim({ map }), client = new Sim({ map, authoritative: false }), l = lo(weapon, OFFERS[weapon], { body, size });
      const s = new Mech(server, 1, l, 0, 14), c = new Mech(client, 1, l, 0, 14, s.ids), rand = seeded(weapon.length * 31 + size);
      let b = 0;
      for (let i = 0; i < 400; i++) {
        if (i % 12 === 0) { b = 0; for (const k of keys) if (rand() < 0.3) b |= k; }
        const input = { buttons: b, aimX: Math.cos(i / 25) * 6, aimY: Math.sin(i / 25) * 6 };
        s.input = input; c.input = input; server.step(); client.step();
      }
      assert.ok(gap(s, c) < 1e-6, `${weapon} on a ${body}, size ${size}: ${gap(s, c)} apart`);
      assert.deepEqual(c.getVars(), s.getVars(), weapon);
    }
  }
});

test('cleaver: the browser predicts the blade through a hit, and a rewind to just before it replays the same', () => {
  const build = (authoritative, ids) => {
    const sim = new Sim({ map: range, authoritative }), a = new Mech(sim, 1, lo('greatsword', ['cleaver']), 0, 0, ids), d = new Mech(sim, 2, lo('none'), 2.6, 3.3);
    still(a); still(d); d.hp = 1e9;
    weaponOf(a).ent.body.setTransform(Vec2(0, 0), 0); weaponOf(a).spin(10);
    return { sim, a, d };
  };
  const step = (w) => { w.a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; w.sim.step(); };
  const s = build(true), c = build(false, s.a.ids);
  const bodies = () => [...c.a.ents, ...c.d.ents].map((e) => e.body);
  const save = () => ({ vars: [...Float32Array.from(c.a.getVars())], at: bodies().map((b) => [b.getPosition().clone(), b.getAngle(), b.getLinearVelocity().clone(), b.getAngularVelocity()]) });
  const load = (st) => { c.a.setVars(st.vars); bodies().forEach((b, i) => { const [p, a, v, w] = st.at[i]; b.setTransform(p, a); b.setLinearVelocity(v); b.setAngularVelocity(w); }); };
  let kept = -1;
  const saved = [];
  for (let i = 0; i < 30; i++) {
    saved.push(save());
    step(s); step(c);
    const p = weaponOf(s.a);
    if (kept < 0 && p.v[p.keep + 1] > 0) kept = i;
    assert.ok(gap(s.a, c.a) < 1e-6, `tick ${i}`);
  }
  assert.ok(kept > 2, 'there was a hit to carry the spin through');
  // Back to two ticks before it, from what a snapshot would bring (vars as 32-bit floats), and through it again.
  load(saved[kept - 2]);
  for (let i = kept - 2; i < 30; i++) step(c);
  log(`replayed through the hit: ${gap(s.a, c.a).toExponential(1)} apart, spin ${weaponOf(s.a).turning(weaponOf(s.a).ent.body).toFixed(2)} and ${weaponOf(c.a).turning(weaponOf(c.a).ent.body).toFixed(2)}`);
  assert.ok(gap(s.a, c.a) < 0.05);
});
