// The Dry Wash (shared/biomes/drywash.js, drywash.parts.js): its canyons, dry falls and hoodoos are there and the same in
// any order, and each of its things does what it looks like it does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import '../../shared/props.js';
import { BTN, TICK_RATE } from '../../shared/constants.js';
import { makeStrip, N, AIR, STEEL, SCAFFOLD, pass } from '../../shared/drift.js';
import { CELL } from '../../shared/cavern.js';
import { PIT_D, PIT_W, FALLS_MIN } from '../../shared/biomes/drywash.js';
import { makers, SAND_DEEP, SLIP, FUSE, BOULDER_DMG, CHARGE_DMG } from '../../shared/biomes/drywash.parts.js';

const FLOOR = 20, rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = (solids = [rect(-60, FLOOR, 60, FLOOR + 4)]) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: 40, killY: 60 }, solids } });
const walker = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] }, rover = { ...walker, body: 'rover' };
const run = (sim, secs, each = null) => { for (let i = 0; i < Math.round(secs * TICK_RATE); i++) { each?.(i); sim.step(); } };
const hold = (mech, buttons) => { mech.input = { buttons, aimX: 1, aimY: 0 }; };
const put = (sim, type, f = {}) => makers[type](sim, { type, x: 0, y: FLOOR, ...f });
const mechAt = (sim, pid, body, x, y = FLOOR - 1.5) => { const m = new Mech(sim, pid, body, x, y); m.invuln = 0; return m; };
const shove = (m, vx, vy = 0) => { for (const e of m.ents) e.body.setLinearVelocity({ x: vx, y: vy }); };
const alive = (sim, name) => [...sim.ents.values()].filter((e) => !e.gone && e.kind.name === name);

// ---- the ground ----
test('the canyons, falls and hoodoos are the same whatever order they are asked for in', () => {
  const s = makeStrip(77, { height: 5, only: 'drywash' }), kept = new Map();
  for (let k = 0; k < 60; k++) if (k % 7 === 3) kept.set(k, [Uint8Array.from(s.column(k)), JSON.stringify(s.features(k))]);
  for (const [k, [c, f]] of [...kept].reverse()) {
    const own = makeStrip(77, { height: 5, only: 'drywash' });
    assert.equal(JSON.stringify(own.features(k)), f, `square ${k}'s things`);
    assert.deepEqual(Uint8Array.from(own.column(k)), c, `square ${k}`);
  }
});

test('the landforms turn up: canyons tall and walled in level beds, dry falls in a third of the slots or more, hoodoos in most halls', () => {
  for (const height of [3, 4, 6]) {
    const s = makeStrip(4242, { height, only: 'drywash', footing: false }), squares = 240;
    let tall = 0, halls = 0, hoodoos = 0, rooms = 0, timber = 0;
    for (let k = 0; k < squares; k++) {
      const c = s.column(k);
      let best = 0;
      for (let x = 0; x < N; x++) { let run = 0; for (let y = 0; y < s.H; y++) { run = pass(c[y * N + x]) ? run + 1 : 0; best = Math.max(best, run); } }
      if (best >= 16) tall++;
      for (const m of c) if (m === STEEL || m === SCAFFOLD) timber++;
    }
    for (let i = 0; i < squares / 6; i++) {
      const g = s.hall(i), a = i * 6 * N;
      halls++;
      if (Math.max(g.x0 - a, a + 6 * N - g.x1) >= FALLS_MIN) rooms++;
      // a neck two cells wide with a wider cap on it, over the bridge
      let found = false;
      for (let x = g.x0 + 3; x < g.x1 - 4 && !found; x++) for (let y = 4; y < s.floorAt(x) - 8 && !found; y++) found = [0, 1, 2].every((j) => !pass(s.cell(x, y + j)) && !pass(s.cell(x + 1, y + j)) && pass(s.cell(x - 1, y + j)) && pass(s.cell(x + 2, y + j))) && (!pass(s.cell(x - 1, y - 1)) || !pass(s.cell(x + 2, y - 1)));
      if (found) hoodoos++;
    }
    assert.ok(tall / squares > 0.5, `height ${height}: ${tall} of ${squares} squares have a shaft of air 24 m tall`);
    assert.ok(rooms / halls > 0.33, `height ${height}: falls in ${rooms} of ${halls}`);
    assert.ok(hoodoos / halls > 0.6, `height ${height}: hoodoos in ${hoodoos} of ${halls}`);
    assert.ok(timber / squares > 1, `height ${height}: ${timber} cells of mine timber`);
  }
});

test('every one of its things turns up, and quicksand lies in a whole pit', () => {
  const s = makeStrip(4242, { height: 4, only: 'drywash' }), n = {};
  for (let k = 0; k < 160; k++) for (const f of s.features(k)) {
    n[f.type] = (n[f.type] || 0) + 1;
    if (f.type !== 'drywashQuicksand') continue;
    const x = Math.round(f.x / CELL) - PIT_W / 2, y = Math.round(f.y / CELL);
    for (let j = 0; j < PIT_D; j++) { assert.ok(!pass(s.cell(x - 1, y + j)) && !pass(s.cell(x + PIT_W, y + j))); for (let i = 0; i < PIT_W; i++) assert.equal(s.cell(x + i, y + j), AIR); }
    for (let i = 0; i < PIT_W; i++) assert.ok(!pass(s.cell(x + i, y + PIT_D)));
  }
  for (const type of Object.keys(makers)) assert.ok(n[type] >= 20, `${n[type]} of ${type} in 160 squares`);
});

// ---- its things ----
test('a saguaro pricks what is shoved into it, throws it off, and credits the shover', () => {
  const sim = simOf(), kills = [];
  sim.onKill = (m, by) => kills.push([m.pid, by]);
  put(sim, 'drywashSaguaro');
  const m = mechAt(sim, 1, rover, -4), full = m.hp;
  run(sim, 0.5);
  assert.equal(m.hp, full, 'nothing from standing near it');
  shove(m, 14);
  run(sim, 0.6);
  const lost = full - m.hp;
  assert.ok(lost >= 8 && lost <= 25, `a brush cost ${lost}`);
  run(sim, 1);
  m.hp = 3; m.lastHitBy = 2; m.lastHitTick = sim.tick;
  shove(m, 14);
  run(sim, 1);
  assert.deepEqual(kills, [[1, 2]]);
});

test('its arms break off and fall, still thorny; cut through, the trunk comes down with them', () => {
  const sim = simOf(), [trunk, arm] = put(sim, 'drywashSaguaro');
  sim.damage(arm, 99, 3);
  run(sim, 1);
  assert.ok(arm.gone && !trunk.gone);
  assert.equal(alive(sim, 'drywashLimbR').length, 1);
  const limb = alive(sim, 'drywashLimbR')[0], m = mechAt(sim, 1, rover, limb.body.getPosition().x + 0.2, FLOOR - 6), full = m.hp;
  run(sim, 1.5);
  assert.ok(m.hp < full, 'landing on a fallen arm hurts');
  sim.damage(trunk, 99, 3);
  run(sim, 2);
  assert.ok(trunk.gone);
  const log = alive(sim, 'drywashLog')[0];
  assert.ok(log && Math.abs(Math.sin(log.body.getAngle())) > 0.7, 'the trunk lies on its side');
});

const pitSim = () => { const sim = simOf([rect(-60, FLOOR, -3, FLOOR + 6), rect(3, FLOOR, 60, FLOOR + 6), rect(-3, FLOOR + 3, 3, FLOOR + 6)]); const [sand, slab] = put(sim, 'drywashQuicksand', { w: 6, d: 3 }); return { sim, sand, slab }; };
test('quicksand draws a body down, hurts only once it is deep, and fills again', () => {
  for (const body of [walker, rover]) {
    const { sim, sand } = pitSim(), m = mechAt(sim, 1, body, 0), full = m.hp;
    let first = null, deepAt = null;
    run(sim, 4, (i) => { if (sand.data.deep > SAND_DEEP && deepAt === null) deepAt = i; if (m.hp < full && first === null) first = i; });
    assert.ok(deepAt > TICK_RATE, `${body.body}: ${deepAt} ticks before it is deep`);
    assert.ok(first >= deepAt, `${body.body}: hurt at ${first}`);
    const lost = full - m.hp;
    assert.ok(lost > 15 && lost < 60, `${body.body}: ${lost} in four seconds`);
    assert.ok(m.y > FLOOR - 0.5, `${body.body} is down in it, at ${m.y}`);
    for (const e of m.ents) e.body.setTransform({ x: e.body.getPosition().x + 12, y: e.body.getPosition().y - 5 }, e.body.getAngle());
    run(sim, 3);
    assert.ok(sand.data.deep < 0.05, 'it has filled again');
  }
});

test('jumping gets out of quicksand, even from the bottom', () => {
  const { sim } = pitSim(), m = mechAt(sim, 1, walker, 0);
  run(sim, 4);
  let top = Infinity;
  run(sim, 2, (i) => { hold(m, BTN.RIGHT | (i % 30 < 15 ? BTN.JUMP | BTN.UP : 0)); top = Math.min(top, m.y); });
  assert.ok(m.x > 3.2 && m.y < FLOOR, `out at ${m.x.toFixed(1)}, ${m.y.toFixed(1)} (rose to ${top.toFixed(1)})`);
});

// a ledge ten metres up, its lip at x = 1.5
const ledge = () => simOf([rect(-60, FLOOR, 60, FLOOR + 4), rect(-20, FLOOR - 10, 1.5, FLOOR - 8)]);
test('a broken slide or balanced rock comes down on whoever is under it, for whoever broke it', () => {
  for (const [type, most] of [['drywashSlide', 45], ['drywashBalanced', BOULDER_DMG * 1.25]]) {
    const sim = ledge(), [heap] = put(sim, type, { y: FLOOR - 10, dir: 1 });
    const under = [2.2, 4.2, 6.2].map((x, i) => mechAt(sim, 10 + i, walker, x)), full = under.map((m) => m.hp);
    run(sim, 0.5);
    assert.deepEqual(under.map((m) => m.hp), full, 'it stands until it is let go');
    sim.events.length = 0;
    sim.damage(heap, 999, 7);
    run(sim, 3);
    const lost = under.map((m, i) => full[i] - m.hp);
    assert.ok(lost.some((d) => d >= 10), `${type}: ${lost}`);
    assert.ok(lost.every((d) => d <= most * 1.5), `${type}: ${lost}`);
    assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid >= 10 && e.by === 7), `${type} is credited`);
  }
});

test('a slide gives way under a mech that climbs on it, after it has creaked', () => {
  const sim = ledge(), [heap] = put(sim, 'drywashSlide', { y: FLOOR - 10, dir: 1 }), m = mechAt(sim, 1, walker, -0.6, FLOOR - 13.4);
  let cracked = null, went = null;
  run(sim, 4, (i) => { for (const e of sim.events) if (e.k === 'crack') cracked ??= i; sim.events.length = 0; if (heap.gone) went ??= i; });
  assert.ok(cracked !== null && went !== null && went - cracked >= SLIP * TICK_RATE * 0.8, `cracked at ${cracked}, went at ${went}`);
  assert.ok(m.alive);
});

test('rock at rest is only rock', () => {
  const sim = simOf(), rock = sim.spawn('drywashBoulder', { x: 0, y: FLOOR - 1.3 }), m = mechAt(sim, 1, walker, -3.5), full = m.hp;
  run(sim, 0.5);
  hold(m, BTN.RIGHT);
  run(sim, 1.5);
  assert.ok(!rock.gone && m.hp === full);
});

test('leaning on the plunger blows the dynamite, after its fuse, to the presser\'s credit; a shot crate goes at once', () => {
  const sim = simOf(), [charge] = put(sim, 'drywashCharge', { x: 8 }), [plunger] = put(sim, 'drywashPlunger', { x: 0 });
  const victim = mechAt(sim, 2, walker, 10.5), full = victim.hp;
  run(sim, 1);
  assert.ok(!charge.gone && !plunger.data.down, 'it waits');
  const presser = mechAt(sim, 1, rover, -2.5);
  run(sim, 0.3);
  let down = null, boom = null;
  hold(presser, BTN.RIGHT);
  sim.events.length = 0;
  run(sim, 3, (i) => { if (plunger.data.down) down ??= i; if (charge.gone) boom ??= i; });
  assert.ok(down !== null && boom - down >= FUSE * TICK_RATE - 2, `pressed at ${down}, went at ${boom}`);
  const lost = full - victim.hp;
  assert.ok(lost > 8 && lost <= CHARGE_DMG, `${lost} to whoever stood by it`);
  assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid === 2 && e.by === 1));
  const other = simOf(), [c] = put(other, 'drywashCharge');
  other.damage(c, 20, 5);
  other.step();
  assert.ok(c.gone && other.events.some((e) => e.t === 'boom' && e.by === 5));
});

test('tumbleweed goes with the wind, hurts nobody, and burns', () => {
  const sim = simOf(), [weed] = put(sim, 'drywashTumbleweed'), m = mechAt(sim, 1, walker, 5), full = m.hp;
  let most = 0;
  run(sim, 8, () => { most = Math.max(most, Math.abs(weed.body.getPosition().x)); });
  assert.ok(most > 2, `it went ${most} m`);
  assert.equal(m.hp, full);
  sim.elem = 'fire'; sim.damage(weed, 6, 1, 'energy'); sim.elem = null;
  run(sim, 3);
  assert.ok(weed.gone, 'burnt away');
});
