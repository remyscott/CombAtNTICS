// The katana family (katana, nodachi, twinKatana): a symmetric hitbox under a mirrored look, the edge's facing,
// and the three techniques on the fire key (Iaido, Whirlwind, Flash Cut), measured in the sim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout, rootOf } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';
import { KINDS } from '../shared/kinds.js';
import '../shared/props.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (weapon, mods = []) => ({ ...normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [weapon, 'none'] }, 99), mods: { weapon0: mods } });
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });
const weaponOf = (mech) => mech.parts.find((p) => p.slot === 'weapon');
const log = (...a) => console.log('   ', ...a);

// A katana on a hover at the origin with its blade braked pointing along +x, and floating dummies at the given
// polar positions (metres, radians) around it, held in place. Returns a stepper that records hits on the dummies.
function arena(weapon, targets = [], mods = []) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo(weapon, mods), 0, 0);
  for (const e of a.ents) e.body.setGravityScale(0);
  const k = weaponOf(a), blade = k.ent.body;
  blade.setTransform(a.core.body.getPosition(), 0);
  const dummies = targets.map(([d, ang], i) => {
    const m = new Mech(sim, 2 + i, DUMMY, Math.cos(ang) * d, Math.sin(ang) * d);
    m.hp = 1e9;
    for (const e of m.ents) e.body.setGravityScale(0);
    return m;
  });
  const hits = [];
  const step = (buttons = 0, n = 1, aim = [1, 0]) => {
    for (let i = 0; i < n; i++) {
      a.energy = a.maxEnergy;
      a.input = { buttons, aimX: aim[0], aimY: aim[1] };
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid !== 1) hits.push({ pid: e.pid, d: e.d, tick: sim.tick });
      sim.events.length = 0;
    }
  };
  // Put the dummies (and the katana's mech, which the blows push about) back where they started, still.
  const homes = [a, ...dummies].map((m) => m.ents.map((e) => [e.body, e.body.getPosition().clone(), e.body.getAngle()]));
  const reset = () => { for (const list of homes) for (const [b, p, ang] of list) { b.setTransform(p, ang); b.setLinearVelocity(Vec2(0, 0)); b.setAngularVelocity(0); } };
  const dealt = (pid) => hits.filter((h) => h.pid === pid).reduce((s, h) => s + h.d, 0);
  return { sim, a, k, blade, dummies, step, hits, dealt, reset };
}
const tap = (w) => { w.step(BTN.FIRE1, 2); w.step(0, 1); };
const SWEEP = 18;   // ticks: a katana's Iaido is round and done within this

test('katana: hangs off the sword tree with its two upgrades, and the twin is always double', () => {
  const tree = { katana: ['sword', 2], nodachi: ['katana', 2], twinKatana: ['katana', 2] };
  for (const [id, [parent, cost]] of Object.entries(tree)) {
    const m = PARTS[id].meta;
    assert.deepEqual([m.parent, m.cost, m.slot, rootOf(id)], [parent, cost, 'weapon', 'sword'], id);
    assert.ok(m.name && m.desc && m.range > 0 && m.tags.includes('melee') && m.iaido && m.strike && m.whirl, id);
    assert.ok(CATALOG.weapons.some((w) => w.id === id), id);
  }
  assert.ok(!PARTS.twinKatana.meta.mods.some((m) => m.id === 'doubleBlade'));
  const { k } = arena('twinKatana');
  assert.equal(k.ent.kind.name, 'twinKatana2');
});

test('katana: the hitbox is symmetric about the blade, and the curved look is drawn mirrored', () => {
  for (const name of ['katana', 'nodachi', 'katana2', 'nodachi2', 'twinKatana', 'twinKatana2']) {
    const kind = KINDS[name];
    for (const s of kind.shapes) {
      const pts = s.pts.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`).sort();
      const mirrored = s.pts.map(([x, y]) => `${x.toFixed(4)},${(-y || 0).toFixed(4)}`).sort();
      assert.deepEqual(mirrored, pts, `${name}: a shape is not symmetric`);
    }
    assert.ok(kind.look?.length && kind.mirrorLook, name);
    // The look is not symmetric (a curve with one edge), and stays inside the hitbox's span.
    const ys = kind.look.flatMap((s) => s.pts.map(([, y]) => y)), h = Math.max(...kind.shapes.flatMap((sh) => sh.pts.map(([, y]) => Math.abs(y))));
    const pts = kind.look.flatMap((s) => s.pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`)).sort();
    const mirrored = kind.look.flatMap((s) => s.pts.map(([x, y]) => `${x.toFixed(3)},${(-y || 0).toFixed(3)}`)).sort();
    assert.notDeepEqual(mirrored, pts, `${name}: the look should be curved, one-edged`);
    assert.ok(Math.max(...ys.map(Math.abs)) <= h + 1e-9, `${name}: the look reaches outside the hitbox`);
  }
});

test('katana: the edge faces the way the blade turns, and keeps facing that way when braked', () => {
  const w = arena('katana');
  assert.equal(w.k.facing(), 1);
  w.step(BTN.SPIN_CCW, 40);
  assert.equal(w.k.facing(), -1);
  w.step(BTN.BRAKE, 30);
  assert.equal(w.k.facing(), -1);
  w.step(BTN.SPIN_CW, 40);
  assert.equal(w.k.facing(), 1);
});

test('iaido: a tap cuts everything in reach within the sweep, with the blade standing still, then cools down', () => {
  const w = arena('katana', [[3, 2.2], [3.5, -1.2], [6, 0.4]]);
  w.step(BTN.BRAKE, 20);
  assert.ok(Math.abs(w.blade.getAngularVelocity()) < 0.5, 'standing still');
  tap(w);
  w.step(0, SWEEP);
  const [n, s, far] = [2, 3, 4].map(w.dealt);
  log(`iaido: ${n.toFixed(1)} and ${s.toFixed(1)} to the dummies in reach, ${far.toFixed(1)} to the one at 6 m`);
  assert.ok(n >= 19 && s >= 19, 'both in reach take the cut');
    assert.equal(far, 0, 'out of reach');
  // On cooldown: a second tap does nothing, after it the next does.
  w.hits.length = 0;
  w.reset();
  tap(w); w.step(0, 3);
  assert.equal(w.dealt(2), 0);
  w.step(0, sec(3));
  w.reset();
  tap(w); w.step(0, SWEEP);
  assert.ok(w.dealt(2) >= 19);
});

test('iaido: the blade itself goes once round, fast, as a ghost, and strikes each thing as the edge passes it', () => {
  // Clockwise from +x: the dummy at 1 rad is met early in the turn, the one at 5 rad late.
  const w = arena('katana', [[3, 1], [3, 5]]);
  w.step(BTN.BRAKE, 20);
  w.hits.length = 0;
  const t0 = w.sim.tick;
  tap(w);
  let turned = 0, prev = w.blade.getAngle(), ghost = 0;
  for (let i = 0; i < SWEEP; i++) {
    w.step(0, 1);
    turned += w.blade.getAngle() - prev; prev = w.blade.getAngle();
    if (w.blade.getFixtureList().isSensor()) ghost++;
  }
  const at = (pid) => w.hits.find((h) => h.pid === pid && Math.abs(h.d - 20) < 0.5)?.tick - t0;
  log(`blade turned ${turned.toFixed(2)} rad in ${SWEEP} ticks; struck at tick ${at(2)} (1 rad) and ${at(3)} (5 rad)`);
  assert.ok(turned > Math.PI * 2 - 0.3 && turned < Math.PI * 2 + 1.2, 'one turn');
  assert.ok(at(3) - at(2) >= 6, 'the far side of the turn is struck later');
  assert.ok(ghost >= 14, 'a ghost while it cuts');
  assert.ok(!w.blade.getFixtureList().isSensor(), 'solid again after');
  assert.ok(Math.abs(w.dealt(2) - 20) < 0.5 && Math.abs(w.dealt(3) - 20) < 0.5, 'only the cut itself hurts');
});

test('iaido: the blade is left carrying real spin, the nodachi less', () => {
  const spin = (weapon) => { const w = arena(weapon); tap(w); w.step(0, 4 + (w.k.meta.iaido.draw || 0) + w.k.sweepTicks(Math.PI * 2, w.k.meta.iaido.sweep)); return Math.abs(w.blade.getAngularVelocity()); };
  const [k, n] = [spin('katana'), spin('nodachi')];
  log(`spin after the cut: katana ${k.toFixed(1)} rad/s, nodachi ${n.toFixed(1)} rad/s`);
  assert.ok(k > 5 && n > 4 && n < k);   // meta.iaido.follow: katana 7, nodachi 6 rad/s, a little less by the fourth tick
});

test('iaido: the map hides what is behind it', () => {
  const sim = new Sim({ map: { ...range, solids: [...range.solids, R(1.4, -3, 1.8, 3)] } });
  const a = new Mech(sim, 1, lo('katana'), 0, 0), d = new Mech(sim, 2, DUMMY, 3, 0);
  for (const e of [...a.ents, ...d.ents]) e.body.setGravityScale(0);
  d.hp = 1e9;
  let dealt = 0;
  for (const b of [BTN.FIRE1, BTN.FIRE1, 0, 0, 0]) {
    a.input = { buttons: b, aimX: 1, aimY: 0 };
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) dealt += e.d;
    sim.events.length = 0;
  }
  assert.equal(dealt, 0);
});

test('iaido: the nodachi draws for a moment and reaches further; the twin cuts twice', () => {
  const n = arena('nodachi', [[5, 1]]);
  tap(n);
  assert.equal(n.dealt(2), 0, 'still drawing');
  n.step(0, sec(0.2) + SWEEP + 4);
  log(`nodachi at 5 m: ${n.dealt(2).toFixed(1)}`);
  assert.ok(n.dealt(2) >= 27);
  const t = arena('twinKatana', [[3, 1]]);
  tap(t);
  t.step(0, 4);
  // The first cut's shove throws the dummy out of reach: put it back for the second cut. Only the cuts themselves
  // (13 each) are counted, not the blade's own blows afterwards.
  t.reset();
  t.step(0, sec(0.4));
  const cuts = t.hits.filter((h) => h.pid === 2 && Math.abs(h.d - 13) < 0.5);
  log(`twin: ${cuts.map((h) => h.d.toFixed(1)).join(' + ')}`);
  assert.equal(cuts.length, 2);
  assert.ok(cuts[1].tick - cuts[0].tick >= sec(0.1));
});

test('whirlwind: holding fire spins the blade up and hauls the mech at the cursor; letting go locks it a moment', () => {
  const run = (buttons) => { const w = arena('katana'); w.step(buttons, 60, [1, 0]); return w; };
  const still = run(BTN.SPIN_CW), whirl = run(BTN.FIRE1);
  // (How far it got, not its speed at one instant: the core swings about the blade it is whirling.)
  const vs = still.a.core.body.getPosition().x, vw = whirl.a.core.body.getPosition().x;
  log(`after 1 s: spinning only ${vs.toFixed(1)} m, whirling ${vw.toFixed(1)} m; blade ${whirl.blade.getAngularVelocity().toFixed(1)} rad/s`);
  assert.ok(vw > 5 && vw > vs + 3, 'hauled along');
  const kick = arena('katana'); kick.step(BTN.FIRE1, 14);
  assert.ok(Math.abs(kick.blade.getAngularVelocity()) > 10, 'the blade is turning fast from the first moment');
  assert.ok(whirl.k.whirling());
  whirl.step(0, 1);
  whirl.step(BTN.SPIN_CW, 5);
  assert.ok(Math.abs(whirl.blade.getAngularVelocity() - whirl.a.core.body.getAngularVelocity()) < 3, 'held braked while it recovers');
  assert.ok(!whirl.k.iaidoReady());
  whirl.step(0, sec(0.15));
  assert.ok(whirl.k.iaidoReady());
});

test('flash cut: brake + fire lands on the first enemy round the edge and strikes it; nothing in reach costs nothing', () => {
  // The blade points along +x. Clockwise (+angle) from it, the dummy at +1 rad comes first; counter-clockwise, the
  // one at -2 rad does.
  for (const [spin, want] of [[BTN.SPIN_CW, 2], [BTN.SPIN_CCW, 3]]) {
    const w = arena('katana', [[8, 1], [7, -2]]);
    w.step(spin, 3);
    w.step(BTN.BRAKE, 20);
    w.blade.setTransform(w.a.core.body.getPosition(), 0);
    const e0 = w.a.energy;
    w.step(BTN.BRAKE | BTN.FIRE1, 1);
    const t = w.dummies[want - 2].core.body.getPosition(), c = w.a.core.body.getPosition();
    const gap = Math.hypot(t.x - c.x, t.y - c.y), tv = w.dummies[want - 2].core.body.getLinearVelocity();
    log(`facing ${w.k.facing()}: landed ${gap.toFixed(2)} m from dummy ${want}, ${w.dealt(want).toFixed(1)} to it, ${w.dealt(5 - want).toFixed(1)} to the other; it flies at ${Math.hypot(tv.x, tv.y).toFixed(1)} m/s`);
    assert.ok(gap < 3, 'landed beside it');
    assert.ok(w.dealt(want) >= 23 && w.dealt(5 - want) === 0);
    assert.ok(Math.hypot(tv.x, tv.y) > 10, 'thrown');
    assert.ok(e0 > w.a.energy - 1e-9);
  }
  const w = arena('katana', [[20, 0]]);
  w.step(BTN.BRAKE, 5);
  const x0 = w.a.x;
  w.a.energy = 50;
  w.a.input = { buttons: BTN.BRAKE | BTN.FIRE1, aimX: 1, aimY: 0 };
  w.sim.step();
  assert.ok(Math.abs(w.a.x - x0) < 0.5 && w.k.strikeReady(), 'out of reach: nothing');
});

test('katana: the browser predicts every technique exactly while the mech is alone', () => {
  for (const weapon of ['katana', 'nodachi', 'twinKatana']) {
    const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
    const s = new Mech(server, 1, lo(weapon), 0, 0), c = new Mech(client, 1, lo(weapon), 0, 0, s.ids);
    const script = [[BTN.SPIN_CCW, 30], [BTN.FIRE1, 2], [0, 10], [BTN.FIRE1, 70], [0, 40], [BTN.BRAKE | BTN.FIRE1, 3], [0, 5], [BTN.FIRE1, 2], [0, 30]];
    for (const [buttons, n] of script) {
      for (let i = 0; i < n; i++) {
        for (const [m, sim] of [[s, server], [c, client]]) { m.input = { buttons, aimX: 1, aimY: -0.3 }; sim.step(); }
      }
    }
    s.ents.forEach((e, k) => {
      const p = e.body.getPosition(), q = c.ents[k].body.getPosition();
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6, `${weapon}: predicted ${k}`);
    });
    assert.deepEqual(c.parts.map((p) => p.v), s.parts.map((p) => p.v), weapon);
  }
});

test('katana: a flash cut moves every piece of the mech together and leaves it whole', () => {
  const w = arena('katana', [[8, 0.5]]);
  w.step(BTN.BRAKE, 10);
  w.step(BTN.BRAKE | BTN.FIRE1, 1);
  w.step(0, 30);
  const c = w.a.core.body.getPosition(), b = w.blade.getPosition();
  assert.ok(Math.hypot(b.x - c.x, b.y - c.y) < 0.05, 'the blade is still on its pin');
  for (const e of w.a.ents) assert.ok(Number.isFinite(e.body.getPosition().x));
});
