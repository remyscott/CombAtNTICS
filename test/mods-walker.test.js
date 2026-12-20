// The Platformer's newer variants (Pogo, Jetpack, Spider Legs) and its mods (Wall Claws, Stomp, Mag Boots, Glide
// Fins, Slide, Kick-Off Boost): each measured doing what its description says, the plain walker unchanged
// without them, and the lot deterministic and predicted like every other part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { foundry } from '../shared/maps.js';
import { PARTS, CATALOG, normalizeLoadout, loadoutCost } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// A flat test range: floor at y = 20.
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A 3 m wide shaft, 40 m tall.
const shaft = { id: 'shaft', solids: [R(-20, 20, 20, 24), R(-6, -20, -1.5, 20), R(1.5, -20, 6, 20)], bounds: { x0: -20, y0: -40, x1: 20, y1: 24, killY: 40 } };
// A low roof: its underside at y = 14.5, 5.5 m over the floor.
const roof = { id: 'roof', solids: [R(-40, 20, 40, 24), R(-30, 12, 30, 14.5)], bounds: { x0: -40, y0: -40, x1: 40, y1: 24, killY: 40 } };
// A 6 m step up: its face at x = 2, its top at y = 14.
const ledge = { id: 'ledge', solids: [R(-40, 20, 40, 24), R(2, 14, 40, 20)], bounds: { x0: -40, y0: -40, x1: 40, y1: 24, killY: 40 } };

// Mods are fitted after normalizing, so parked ones (not on offer in a game) still run here.
const build = (body, mods = [], extra = {}) => {
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons: ['none', 'none'], ...extra });
  if (mods.length) l.mods = { ...l.mods, body: [...mods] };
  return l;
};

// A walker driven by a script: buttons(i) for each tick, after a second to settle. Returns what the run did.
function run(body, mods, buttons, ticks, { map = range, x = 0, y = 18.8, energy = null, before = null, each = null, kit = {} } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, build(body, mods, kit), x, y);
  for (let i = 0; i < 60; i++) sim.step();
  mech.regen = 0;
  if (energy !== null) mech.energy = energy;
  if (before) before(sim, mech);
  const e0 = mech.energy, y0 = mech.y, x0 = mech.x;
  let top = y0, vmax = 0, fall = 0, jumps = 0, kicks = 0;
  const tops = [];   // the height of each apex
  let rising = false;
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: buttons(i, mech), aimX: 1, aimY: 0 };
    sim.step();
    const v = mech.core.body.getLinearVelocity();
    top = Math.min(top, mech.y);
    vmax = Math.max(vmax, Math.abs(v.x));
    fall = Math.max(fall, v.y);
    if (v.y < -1) rising = true;
    else if (rising && v.y >= 0) { rising = false; tops.push(y0 - mech.y); }
    for (const e of sim.events) if (e.t === 'jump') { jumps++; if (e.k === 2) kicks++; }
    if (each) each(sim, mech, i);
    sim.events.length = 0;
  }
  return { sim, mech, h: y0 - top, vmax, fall, jumps, kicks, tops, dx: mech.x - x0, dy: y0 - mech.y, spent: e0 - mech.energy };
}

test('walker family: three new variants on the right parents, and seven mods every variant takes, four on offer', () => {
  for (const [id, parent, name] of [['pogo', 'springLegs', 'Pogo'], ['jetpack', 'jumpJets', 'Jetpack'], ['spiderLegs', 'walker', 'Spider Monkey']]) {
    const m = PARTS[id].meta;
    assert.deepEqual([m.parent, m.slot, m.cost, m.name], [parent, 'body', 2, name]);
    assert.ok(CATALOG.bodies.some((b) => b.id === id));
  }
  assert.equal(PARTS.pogo.meta.boost.jump, PARTS.springLegs.meta.boost.jump, 'the pogo keeps the spring leg');
  assert.equal(PARTS.jetpack.meta.airJumps, 1, 'the jetpack keeps the air jump');
  const ids = PARTS.walker.meta.mods.map((m) => m.id);
  assert.deepEqual(ids, ['wallClaws', 'stomp', 'magBoots', 'glideFins', 'slide', 'kickBoost', 'momentum']);
  // (Stiff Spring is the Spring Leg's and the Pogo's alone, Lean Jets the Jetpack's: test/mods-bodies.test.js.)
  assert.deepEqual(PARTS.jumpJets.meta.mods, PARTS.walker.meta.mods);
  for (const id of ['springLegs', 'pogo']) assert.deepEqual(PARTS[id].meta.mods.map((m) => m.id), [...ids, 'stiffSpring'], id);
  assert.deepEqual(PARTS.jetpack.meta.mods.map((m) => m.id), [...ids, 'leanJets']);
  assert.deepEqual(PARTS.spiderLegs.meta.mods.map((m) => m.id), ids.filter((id) => id !== 'wallClaws'), 'spider legs hold on to walls anyway');
  const offered = ['wallClaws', 'magBoots', 'glideFins', 'momentum'];
  for (const id of ['walker', 'jumpJets']) assert.deepEqual(CATALOG.bodies.find((b) => b.id === id).mods.map((m) => m.id), offered, id);
  for (const id of ['springLegs', 'pogo']) assert.deepEqual(CATALOG.bodies.find((b) => b.id === id).mods.map((m) => m.id), ['wallClaws', 'magBoots', 'glideFins', 'stiffSpring', 'momentum'], id);
  assert.deepEqual(CATALOG.bodies.find((b) => b.id === 'jetpack').mods.map((m) => m.id), ['wallClaws', 'magBoots', 'leanJets', 'momentum']);
  assert.deepEqual(CATALOG.bodies.find((b) => b.id === 'spiderLegs').mods.map((m) => m.id), ['magBoots', 'glideFins', 'momentum']);
  // A build asking for all seven keeps only the four on offer.
  const norm = (body, mods) => normalizeLoadout({ body, material: 'steel', modules: [], weapons: ['none', 'none'], mods: { body: mods } });
  const all = norm('walker', ids);
  assert.deepEqual(all.mods.body, offered);
  assert.equal(loadoutCost(all), 4);
  assert.deepEqual(norm('spiderLegs', ['wallClaws', 'magBoots']).mods.body, ['magBoots']);
});

test('walker: a plain build is untouched; mods that do not jump leave the jump alone', () => {
  const sim = new Sim({ map: range });
  assert.equal(new Mech(sim, 1, build('walker'), 0, 18.8).body.v.length, 17, 'the extra state, the stride and the carry, always');
  const hop = (body, mods) => run(body, mods, (i) => (i < 40 ? BTN.JUMP : 0), 130);
  const plain = hop('walker', []);
  assert.ok(plain.h > 4.5 && plain.h < 8, `plain jump ${plain.h.toFixed(2)} m`);   // bare: no weapon, no module
  for (const mods of [['slide'], ['stomp'], ['magBoots'], ['glideFins'], ['kickBoost'], ['wallClaws']]) {
    assert.ok(Math.abs(hop('walker', mods).h - plain.h) < 1e-6, `${mods}: the same jump`);
  }
  // The new variants do not change their parents' jumps: one press, let go.
  assert.ok(Math.abs(hop('pogo', []).h - hop('springLegs', []).h) < 1e-6, 'pogo jumps like a spring leg');
  assert.ok(Math.abs(hop('jetpack', []).h - hop('jumpJets', []).h) < 1e-6, 'jetpack jumps like jump jets');
  // Spider Legs stands on its legs, not the foot, so its jump differs a little.
  const sj = hop('spiderLegs', []).h;
  assert.ok(Math.abs(sj - plain.h) < plain.h * 0.12, `spider legs jump about like a walker: ${sj.toFixed(2)} m against ${plain.h.toFixed(2)}`);
  const runV = (body, mods) => run(body, mods, () => BTN.RIGHT, 120).vmax;
  assert.ok(Math.abs(runV('walker', ['magBoots', 'slide', 'stomp']) - runV('walker', [])) < 1e-6, 'and run the same');
});

test('pogo: holding jump it rebounds off every landing, higher than its jump; it stomps what it lands on', () => {
  // A usual build: a sword and a dash.
  const kit = { weapons: ['sword', 'none'], modules: ['dash'] };
  const held = run('pogo', [], () => BTN.JUMP, 360, { kit });
  const spring = run('springLegs', [], () => BTN.JUMP, 360, { kit });
  const dive = run('pogo', [], (i, m) => BTN.JUMP | (m.core.body.getLinearVelocity().y > 0 ? BTN.DOWN : 0), 360, { kit });
  console.log(`pogo tops ${held.tops.map((t) => t.toFixed(2)).join(', ')}; diving ${dive.tops.map((t) => t.toFixed(2)).join(', ')}; spring leg jump ${spring.h.toFixed(2)} m`);
  assert.equal(spring.jumps, 1, 'a spring leg holding jump jumps once');
  assert.ok(held.jumps >= 4, `${held.jumps} take-offs in 6 s`);
  for (const t of held.tops.slice(1, 4)) assert.ok(t > spring.h * 1.05 && t < spring.h * 1.5, `rebound to ${t.toFixed(2)} m against a jump of ${spring.h.toFixed(2)}`);
  const mean = (a) => a.reduce((s, t) => s + t, 0) / a.length;
  assert.ok(mean(held.tops.slice(1)) > spring.h * 1.12, `rebounds average ${mean(held.tops.slice(1)).toFixed(2)} m`);
  for (const t of dive.tops.slice(1, 4)) assert.ok(t > spring.h * 1.35 && t < spring.h * 2, `a dive rebounds to ${t.toFixed(2)} m`);
  assert.ok(Math.abs(held.spent - 2 * held.jumps) < 1e-6,`each rebound is a jump's 2 energy (${held.spent.toFixed(1)})`);
  // Let go and it lands and stays down.
  const once = run('pogo', [], (i) => (i < 40 ? BTN.JUMP : 0), 200);
  assert.equal(once.jumps, 1);
  assert.ok(once.dy < 0.1, 'it stopped on the floor');

  // Dropped from 9 m onto a parked walker: the pogo hurts it, the spring leg barely.
  const drop = (body) => {
    const sim = new Sim({ map: range });
    const victim = new Mech(sim, 2, build('walker'), 0, 18.8);
    for (let i = 0; i < 30; i++) sim.step();
    const mech = new Mech(sim, 1, build(body), 0, 8);
    for (let i = 0; i < 90; i++) { mech.input = { buttons: 0, aimX: 1, aimY: 0 }; sim.step(); }
    return victim.maxHp - victim.hp;
  };
  const pogo = drop('pogo'), legs = drop('springLegs');
  console.log(`9 m drop onto a walker: pogo ${pogo.toFixed(1)} damage, spring leg ${legs.toFixed(1)}`);
  assert.ok(pogo > 8 && pogo > legs + 8, `pogo ${pogo.toFixed(1)}, spring leg ${legs.toFixed(1)}`);
});

test('jetpack: holding jump after the jump hovers and climbs on energy, and drops with the pool empty', () => {
  const hold = (body, energy) => run(body, [], () => BTN.JUMP, 240, { energy });
  const jet = hold('jetpack', 100), jets = hold('jumpJets', 100), dry = hold('jetpack', 0);
  console.log(`jetpack holding jump 4 s: ${jet.dy.toFixed(1)} m up at the end, top ${jet.h.toFixed(1)}, spent ${jet.spent.toFixed(1)}; jump jets ${jets.dy.toFixed(1)}; dry ${dry.dy.toFixed(1)}`);
  assert.ok(jet.dy > 6, `still ${jet.dy.toFixed(1)} m up after 4 s`);
  assert.ok(jets.dy < 0.1 && dry.dy < 0.1, 'without the jetpack, or with no energy, it is back on the floor');
  // About 20 energy a second while hovering (it took off after the jump's 2).
  assert.ok(jet.spent > 2 + 20 * 3 && jet.spent < 2 + 20 * 4 + 1e-6, `spent ${jet.spent.toFixed(1)}`);
  // The climb is slow: never faster than the jump itself.
  const climb = run('jetpack', [], () => BTN.JUMP, 240, { energy: 100, each: (s, m, i) => { if (i > 60) assert.ok(m.core.body.getLinearVelocity().y > -3.5); } });
  assert.ok(climb.dy > 0);
  // The pool runs out mid-air: it falls and lands.
  const out = run('jetpack', [], () => BTN.JUMP, 300, { energy: 30 });
  assert.ok(out.dy < 0.1 && out.h > 4, `ran dry after rising ${out.h.toFixed(1)} m and landed`);
});

test('spider monkey: scramble up walls and along ceilings, grip, throw, and let go when out of energy', () => {
  // In the shaft: jump at the right wall and hold W.
  const up = (body, energy = 100) => run(body, [], (i) => (i < 10 ? BTN.JUMP | BTN.RIGHT : BTN.UP), 180, { map: shaft, energy });
  const spider = up('spiderLegs'), walker = up('walker'), dry = up('spiderLegs', 0);
  console.log(`shaft, W held 3 s: spider ${spider.dy.toFixed(1)} m up (spent ${spider.spent.toFixed(1)}), walker ${walker.dy.toFixed(1)}, dry spider ${dry.dy.toFixed(1)}`);
  assert.ok(spider.dy > 12, `climbed ${spider.dy.toFixed(1)} m`);
  assert.ok(walker.dy < 0.1 && dry.dy < 0.1, 'a walker, or a spider with no energy, is back on the floor');
  assert.ok(spider.spent > 2 && spider.spent < 2 + 2 * 3 + 0.5, `spent ${spider.spent.toFixed(2)} (throw + 2/s)`);
  // Letting go of the keys, the hands grip: it stays where it is. S scrambles down.
  const hang = run('spiderLegs', [], (i) => (i < 10 ? BTN.JUMP | BTN.RIGHT : i < 40 ? BTN.UP : 0), 160, { map: shaft });
  assert.ok(hang.dy > 4, `grips ${hang.dy.toFixed(1)} m up`);
  const down = run('spiderLegs', [], (i) => (i < 10 ? BTN.JUMP | BTN.RIGHT : i < 40 ? BTN.UP : BTN.DOWN), 200, { map: shaft });
  assert.ok(down.dy < 0.1, 'and S takes it back down');
  // Jump throws it off the wall.
  const kick = run('spiderLegs', [], (i) => (i < 10 ? BTN.JUMP | BTN.RIGHT : i < 40 ? BTN.UP : i < 44 ? BTN.JUMP : 0), 60, { map: shaft });
  assert.ok(kick.kicks >= 1, 'jump throws it off the wall');
  // W (up and jump at once, by default) tapped on a wall throws it up the shaft, faster than scrambling.
  const W = BTN.UP | BTN.JUMP;
  const both = run('spiderLegs', [], (i) => (i < 10 ? W | BTN.RIGHT : i % 12 < 4 ? W : 0), 120, { map: shaft });
  console.log(`W tapped up the shaft: ${both.dy.toFixed(1)} m, ${both.kicks} throws`);
  assert.ok(both.kicks >= 3 && both.dy > 12, `W throws: ${both.dy.toFixed(1)} m, ${both.kicks} throws`);
  const away = run('spiderLegs', [], (i) => (i < 10 ? W | BTN.RIGHT : i < 40 ? BTN.UP : i < 44 ? W | BTN.LEFT : 0), 60, { map: shaft });
  assert.ok(away.kicks >= 1, 'away and W throws it off');

  // Under the roof: jump holding W and the hands take it; D scrambles it along.
  let onRoof = 0;
  const ceil = run('spiderLegs', [], (i) => (i < 30 ? W : i < 150 ? BTN.RIGHT : 0), 150, { map: roof, each: (s, m, i) => { if (i > 50 && m.y < 15.8) onRoof++; } });
  console.log(`roof: ${ceil.dx.toFixed(1)} m along it, ${onRoof} of 100 ticks under it, spent ${ceil.spent.toFixed(1)}`);
  assert.ok(onRoof > 95 && ceil.dx > 8, `${onRoof} ticks on the roof, ${ceil.dx.toFixed(1)} m along`);
  assert.ok(ceil.dy > 3, `still up there: ${ceil.dy.toFixed(2)} m`);
  // Jump throws it down off the roof (never up into it); S lets go too.
  const off = run('spiderLegs', [], (i) => (i < 30 ? W : i > 60 && i < 64 ? W : 0), 150, { map: roof });
  const drop = run('spiderLegs', [], (i) => (i < 30 ? W : i > 60 ? BTN.DOWN : 0), 150, { map: roof });
  assert.ok(off.kicks >= 1 && off.dy < 0.1 && drop.dy < 0.1, 'jump or S: back on the floor');
  // A plain jump (no other key) under the roof does not stick; nor does a walker.
  assert.ok(run('spiderLegs', [], (i) => (i < 30 ? BTN.JUMP : 0), 150, { map: roof }).dy < 0.1, 'a plain jump comes back down');
  assert.ok(run('walker', [], (i) => (i < 30 ? BTN.JUMP : BTN.RIGHT), 150, { map: roof }).dy < 0.1);

  // Reach: a wall a metre clear of its side is in reach of the arms. Walk up beside it, jump holding W, and it
  // climbs and grips there; a walker comes back down.
  const gap = { id: 'gap', solids: [R(-40, 20, 40, 24), R(1.5, -20, 6, 20)], bounds: { x0: -40, y0: -40, x1: 40, y1: 24, killY: 40 } };
  const beside = (i) => (i < 22 ? BTN.RIGHT : i > 40 && i < 60 ? W : 0);   // (it runs faster: fewer ticks to the same place)
  const reach = run('spiderLegs', [], beside, 160, { map: gap, x: -4 });
  assert.ok(reach.dy > 2, `grips ${reach.dy.toFixed(1)} m up`);
  assert.ok(run('walker', [], beside, 160, { map: gap, x: -4 }).dy < 0.1);
  // Hanging well off a ceiling: up to the roof, S down a way, let go of the keys, and it hangs there, metres under it.
  let under = 0;
  const low = run('spiderLegs', [], (i) => (i < 30 ? W : i < 40 ? BTN.DOWN : 0), 200, { map: roof, each: (s, m) => { under = m.y - 14.5; } });
  console.log(`hanging ${under.toFixed(2)} m under the roof`);
  assert.ok(under > 1.8 && low.dy > 1.5, `${under.toFixed(2)} m under the roof, ${low.dy.toFixed(1)} m up`);
  // Background holds: a scaffold pole (decor, no body) in the open. Jump beside it holding W and it climbs it; a broad
  // back plate is not a hold.
  const pole = { id: 'pole', solids: [R(-40, 20, 40, 24)], decor: [R(1, 0, 1.2, 20)], bounds: { x0: -40, y0: -40, x1: 40, y1: 24, killY: 40 } };
  const plate = { ...pole, id: 'plate', decor: [R(-6, 0, 6, 20)] };
  const climbPole = (map) => run('spiderLegs', [], (i) => (i < 60 ? W : 0), 160, { map });
  const onPole = climbPole(pole), onPlate = climbPole(plate);
  console.log(`background pole: ${onPole.dy.toFixed(1)} m up; broad plate: ${onPlate.dy.toFixed(1)}`);
  assert.ok(onPole.dy > 3, `climbed the pole ${onPole.dy.toFixed(1)} m`);
  assert.ok(onPlate.dy < 0.1, 'a broad back plate is no hold');
  // Walking into a wall from the floor goes up it.
  const climb = run('spiderLegs', [], () => BTN.RIGHT, 120, { map: gap, x: -4 });
  assert.ok(climb.dy > 5, `walked up the wall ${climb.dy.toFixed(1)} m`);

  // No foot: it stands on its arms, its torso a little over a metre up.
  const stand = run('spiderLegs', [], () => 0, 60);
  assert.deepEqual(stand.mech.ents.map((e) => e.kind.name), ['walkerCore']);
  assert.ok(Math.abs(20 - stand.mech.y - 1.15) < 0.05, `stands ${(20 - stand.mech.y).toFixed(2)} m up`);

  // The step: run at its face, jump, hold D and W: up the face and over the top.
  const mantle = run('spiderLegs', [], (i) => BTN.RIGHT | (i < 10 ? BTN.JUMP : BTN.UP), 200, { map: ledge, x: -3 });
  console.log(`ledge: spider ends at ${mantle.mech.x.toFixed(1)}, ${mantle.mech.y.toFixed(1)}`);
  assert.ok(mantle.mech.y < 13.5 && mantle.mech.x > 3, `ended at ${mantle.mech.x.toFixed(1)}, ${mantle.mech.y.toFixed(1)}`);
});

test('wall claws: lean into a wall and it hangs there instead of sliding down', () => {
  const hang = (mods) => run('walker', mods, (i) => BTN.RIGHT | (i < 12 ? BTN.JUMP : 0), 240, { map: shaft });
  const claws = hang(['wallClaws']), plain = hang([]);
  console.log(`hanging on the wall for 4 s: claws ${claws.dy.toFixed(2)} m up, plain ${plain.dy.toFixed(2)}`);
  assert.ok(claws.dy > 3, `claws still ${claws.dy.toFixed(1)} m up`);
  assert.ok(plain.dy < 0.1, 'without them it slides down');
  // S lets go.
  assert.ok(run('walker', ['wallClaws'], (i) => BTN.RIGHT | (i < 12 ? BTN.JUMP : i > 60 ? BTN.DOWN : 0), 200, { map: shaft }).dy < 0.1);
  // It still kicks off: up the shaft as before.
  const climb = run('walker', ['wallClaws'], (i) => ((Math.floor(i / 14) % 2 ? BTN.LEFT : BTN.RIGHT) | (i % 14 < 3 ? BTN.JUMP : 0)), 600, { map: shaft });
  assert.ok(climb.h > 15, `wall-kicked ${climb.h.toFixed(1)} m up`);
});

test('stomp: S in the air dives hard, and the landing throws and hurts what is near', () => {
  const dive = (mods, victimX = 1.8) => {
    let victim;
    const r = run('walker', mods, (i) => (i < 30 ? BTN.JUMP : i < 120 ? BTN.DOWN : 0), 150, {
      before: (sim) => { victim = new Mech(sim, 2, build('walker'), victimX, 18.8); },
    });
    return { ...r, dmg: victim.maxHp - victim.hp, moved: Math.abs(victim.x - victimX) };
  };
  const stomp = dive(['stomp']), plain = dive([]), far = dive(['stomp'], 12);
  console.log(`dive: fall ${plain.fall.toFixed(1)} -> ${stomp.fall.toFixed(1)} m/s; neighbour took ${stomp.dmg.toFixed(1)} damage and moved ${stomp.moved.toFixed(1)} m (plain ${plain.dmg.toFixed(1)}, ${plain.moved.toFixed(1)} m)`);
  assert.ok(stomp.fall > plain.fall + 4, `dives at ${stomp.fall.toFixed(1)} against ${plain.fall.toFixed(1)} m/s`);
  assert.ok(stomp.dmg > 5 && plain.dmg === 0, `neighbour took ${stomp.dmg.toFixed(1)}`);
  assert.ok(stomp.moved > 0.5 && stomp.moved > plain.moved + 0.5, `neighbour thrown ${stomp.moved.toFixed(1)} m`);
  assert.ok(far.dmg === 0, 'out of reach, nothing');
  assert.ok(stomp.mech.hp === stomp.mech.maxHp, 'its own shockwave leaves it alone');
  // A plain fall from a jump, no S: no shockwave.
  let v2;
  run('walker', ['stomp'], (i) => (i < 30 ? BTN.JUMP : 0), 150, { before: (sim) => { v2 = new Mech(sim, 2, build('walker'), 1.8, 18.8); } });
  assert.equal(v2.maxHp - v2.hp, 0);
});

test('mag boots: on the ground, blasts and rams move it far less', () => {
  const blast = (mods) => {
    let x0;
    const r = run('walker', mods, () => 0, 60, {
      before: (sim, mech) => { x0 = mech.x; mech.invuln = 1e9; sim.explode(mech.x - 2, mech.y + 0.5, 4.5, 0, 14); },
    });
    return { dx: Math.abs(r.mech.x - x0), h: r.h };
  };
  const mag = blast(['magBoots']), plain = blast([]);
  console.log(`a blast 2 m away: thrown ${plain.dx.toFixed(2)} m (${plain.h.toFixed(2)} up) plain, ${mag.dx.toFixed(2)} m (${mag.h.toFixed(2)} up) with mag boots`);
  assert.ok(plain.dx > 1, `plain thrown ${plain.dx.toFixed(2)} m`);
  assert.ok(mag.dx < plain.dx * 0.4 && mag.h < plain.h * 0.5, `mag boots ${mag.dx.toFixed(2)} m`);
  // A heavy round in the torso: a 6 N·s shove sideways and up.
  const shot = (mods) => {
    let x0;
    const r = run('walker', mods, () => 0, 60, { before: (sim, mech) => { x0 = mech.x; mech.core.body.applyLinearImpulse(Vec2(6, -3), mech.core.body.getWorldCenter(), true); } });
    return Math.abs(r.mech.x - x0);
  };
  const sm = shot(['magBoots']), sp = shot([]);
  console.log(`shot in the torso: pushed ${sp.toFixed(2)} m plain, ${sm.toFixed(2)} m with mag boots`);
  assert.ok(sm < sp * 0.4, `shot: ${sp.toFixed(2)} -> ${sm.toFixed(2)} m`);
  // In the air it is thrown as usual.
  const air = (mods) => {
    let x0;
    const r = run('walker', mods, (i) => (i < 3 ? BTN.JUMP : 0), 40, { each: (sim, mech, i) => { if (i === 10) { x0 = mech.x; sim.explode(mech.x - 2, mech.y, 4.5, 0, 14); } } });
    return Math.abs(r.mech.x - x0);
  };
  assert.ok(Math.abs(air(['magBoots']) - air([])) < 1e-6, 'off the ground the boots do nothing');
  // Its own running and jumping are as before.
  const own = run('walker', ['magBoots'], (i) => BTN.RIGHT | (i === 100 ? BTN.JUMP : 0), 200);
  const mine = run('walker', [], (i) => BTN.RIGHT | (i === 100 ? BTN.JUMP : 0), 200);
  assert.ok(Math.abs(own.dx - mine.dx) < 0.05 && Math.abs(own.h - mine.h) < 0.05, `ran ${own.dx.toFixed(2)} / ${mine.dx.toFixed(2)}, jumped ${own.h.toFixed(2)} / ${mine.h.toFixed(2)}`);
});

test('glide fins: holding jump on the way down glides, for nothing', () => {
  // Dropped from 60 m up (the run starts a second into the fall).
  const fall = (mods) => run('walker', mods, () => BTN.JUMP, 150, { y: -40 });
  const glide = fall(['glideFins']), plain = fall([]);
  console.log(`falling holding jump: top speed ${plain.fall.toFixed(1)} plain, ${glide.fall.toFixed(1)} gliding`);
  assert.ok(glide.fall < plain.fall - 5 && plain.fall > 30,`falls at ${glide.fall.toFixed(1)} against ${plain.fall.toFixed(1)} m/s`);
  let slow = 0;
  run('walker', ['glideFins'], () => BTN.JUMP, 150, { y: -40, each: (s, m, i) => { if (i === 60) slow = m.core.body.getLinearVelocity().y; } });
  assert.ok(Math.abs(slow - 3) < 0.5, `a second later it glides at ${slow.toFixed(2)} m/s`);
  assert.ok(glide.spent < 1e-9);
  // Without jump held it drops as usual.
  assert.ok(run('walker', ['glideFins'], () => 0, 150, { y: -40 }).fall > 30);
  // Its own jump is not cut: the rise is the jump's.
  const hop = run('walker', ['glideFins'], () => BTN.JUMP, 120), hop0 = run('walker', [], () => BTN.JUMP, 120);
  assert.ok(Math.abs(hop.h - hop0.h) < 1e-6);
});

test('slide: S while running is a fast skid for half a second, with a cooldown', () => {
  const press = (i) => BTN.RIGHT | (i === 60 ? BTN.DOWN : 0);
  const s = run('walker', ['slide'], press, 120), p = run('walker', [], press, 120);
  console.log(`slide: top speed ${p.vmax.toFixed(1)} -> ${s.vmax.toFixed(1)} m/s, ${p.dx.toFixed(1)} -> ${s.dx.toFixed(1)} m in 2 s, spent ${s.spent.toFixed(2)} vs ${p.spent.toFixed(2)}`);
  assert.ok(s.vmax > 15 && s.vmax < 17, `skids at ${s.vmax.toFixed(1)} m/s`);
  assert.ok(s.dx > p.dx + 2, `${s.dx.toFixed(1)} against ${p.dx.toFixed(1)} m`);
  assert.ok(Math.abs(s.spent - p.spent - 3) < 0.01, 'a slide costs 3 energy');
  // Half a second later it is back to a run.
  let late = 0;
  run('walker', ['slide'], press, 120, { each: (sim, m, i) => { if (i === 100) late = m.core.body.getLinearVelocity().x; } });
  // (it keeps the skid's speed, bleeding it: bodies/momentum.js)
  assert.ok(late < 15.5 && late > 10, `carried at ${late.toFixed(1)} m/s`);
  // Standing still, S does nothing; and two presses close together make one slide.
  assert.ok(run('walker', ['slide'], (i) => (i === 10 ? BTN.DOWN : 0), 60).vmax < 0.5);
  const twice = run('walker', ['slide'], (i) => BTN.RIGHT | (i === 60 || i === 95 ? BTN.DOWN : 0), 140);
  assert.ok(Math.abs(twice.spent - s.spent - (140 - 120) * 1.5 / 60) < 0.02, 'the second press inside the cooldown is not a slide');
});

test('kick-off boost: wall kicks launch harder and further', () => {
  const kick = (mods) => {
    let vx = 0, vy = 0;
    run('walker', mods, (i) => (i < 12 ? BTN.RIGHT | BTN.JUMP : i < 30 ? BTN.RIGHT : i < 33 ? BTN.JUMP : 0), 40, {
      map: shaft,
      each: (sim, m, i) => { if (i === 31) { const v = m.core.body.getLinearVelocity(); vx = v.x; vy = v.y; } },
    });
    return { vx, vy };
  };
  const boost = kick(['kickBoost']), plain = kick([]);
  console.log(`wall kick: ${plain.vx.toFixed(1)}, ${plain.vy.toFixed(1)} -> ${boost.vx.toFixed(1)}, ${boost.vy.toFixed(1)} m/s`);
  assert.ok(plain.vx < -8, `plain kick ${plain.vx.toFixed(1)}`);
  assert.ok(boost.vx < plain.vx * 1.3 && boost.vy < plain.vy * 1.1, 'harder out and up');
});

// Scripted button mashing (seeded).
function inputScript(seed) {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const bits = Object.values(BTN);
  let buttons = 0;
  return (i) => {
    if (i % 13 === 0) { buttons = 0; for (const b of bits) if (rnd() < 0.35) buttons |= b; }
    else if (rnd() < 0.1) buttons ^= bits[Math.floor(rnd() * bits.length)];
    const a = i * 0.045;
    return { buttons, aimX: Math.cos(a) * 4, aimY: Math.sin(a) * 4 };
  };
}

const SOAK = [
  ['pogo', ['stomp', 'magBoots'], 'sword'], ['jetpack', ['glideFins', 'slide'], 'gun'], ['spiderLegs', ['stomp', 'kickBoost'], 'sword'],
  ['walker', ['wallClaws', 'stomp', 'magBoots', 'glideFins', 'slide', 'kickBoost'], 'none'], ['springLegs', ['magBoots', 'slide'], 'bigSword'],
];

test('the new walkers survive button mashing on the real map, deterministically, and are predicted', () => {
  SOAK.forEach(([body, mods, weapon], k) => {
    const lo = build(body, mods, { weapons: [weapon, 'none'], modules: ['dash'] });
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const go = () => {
      const sim = new Sim({ map: foundry });
      foundry.populate(sim);
      const mech = new Mech(sim, 1, lo, x, y);
      const n = mech.getVars().length, input = inputScript(k + 11);
      for (let i = 0; i < 600 && mech.alive; i++) {
        mech.input = input(i);
        sim.step();
        sim.events.length = 0;
        if (!mech.alive) break;
        for (const ent of mech.ents) {
          const p = ent.body.getPosition(), v = ent.body.getLinearVelocity();
          assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Math.hypot(v.x, v.y) < 100, `${body}: ${ent.kind.name} at tick ${i}`);
        }
        const vars = mech.getVars();
        assert.equal(vars.length, n);
        for (const v of vars) assert.ok(Number.isFinite(v), `${body}: non-finite var`);
        assert.ok(mech.energy >= -1e-9 && mech.energy <= mech.maxEnergy + 1e-9);
      }
      return { pos: mech.ents.map((e) => [e.body.getPosition().x, e.body.getPosition().y]), vars: mech.alive ? mech.getVars() : null };
    };
    assert.deepEqual(go(), go(), `${body}: deterministic`);
    // The browser's prediction follows the server.
    const server = new Sim({ map: foundry }), client = new Sim({ map: foundry, authoritative: false });
    const sm = new Mech(server, 1, lo, x, y), cm = new Mech(client, 1, lo, x, y, sm.ids);
    const input = inputScript(7 * k + 3);
    for (let i = 0; i < 120; i++) {
      sm.input = cm.input = input(i);
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      cm.hp = sm.hp;
      let err = 0;
      for (let j = 0; j < sm.ents.length; j++) {
        const p = sm.ents[j].body.getPosition(), q = cm.ents[j].body.getPosition();
        err = Math.max(err, Math.hypot(p.x - q.x, p.y - q.y));
      }
      assert.ok(err < 0.02, `${body}: prediction off by ${err.toFixed(3)} m at tick ${i}`);
    }
    assert.deepEqual(cm.getVars(), sm.getVars(), body);
  });
});
