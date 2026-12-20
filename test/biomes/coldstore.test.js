// The Cold Store (shared/biomes/coldstore.js, coldstore.parts.js): its glacier and bays turn up and come out the same in
// any order, its hazards hurt and are credited to whoever caused them, and each of its things does its job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStrip, N, AIR, ROCK, DECK, STEEL, LIQUID, HALL_SLOT, pass } from '../../shared/drift.js';
import { CELL } from '../../shared/cavern.js';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { TICK_RATE } from '../../shared/constants.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { glacierOf, slideRow, lakeRow, GLACIER } from '../../shared/biomes/coldstore.js';
import { ICICLE_SHAKE, ICICLE_REGROW, JET_PERIOD, JET_LEN, RUPTURE_SECONDS, FOG_R, RAIL_RESTOCK, THIN_HOLDS, THIN_REFREEZE } from '../../shared/biomes/coldstore.parts.js';
import { h3 } from '../../shared/biomes/cells.js';

const FLOOR = 20;
const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const simOf = (solids = null) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: 40, killY: 60 }, solids: solids || [rect(-60, FLOOR, 60, FLOOR + 2)] } });
const walker = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] };
const stand = (sim, pid, x, y = FLOOR - 2, body = 'walker') => { const m = new Mech(sim, pid, { ...walker, body }, x, y); m.invuln = 0; return m; };
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const of = (sim, name) => [...sim.ents.values()].filter((e) => !e.gone && e.kind.name === name);
const said = (sim, k) => sim.events.filter((e) => e.t === 'biome' && e.b === 'coldstore' && e.k === k);
const strip = (seed = 4242, height = 4) => makeStrip(seed, { height, only: 'coldstore', footing: false });
// the little of the biomes' kit that the glacier asks for
const kitOf = (s) => ({ N, floorAt: s.floorAt, h: (a, b, c) => h3(a, b, s.seed + 1000 + c), event: (name, i, span, make) => make(i) });

// ---- the ground ----
test('a glacier comes down every seven squares: a smooth slope of one in two with a clear gallery over it and ice over that', () => {
  const s = strip(), kit = kitOf(s);
  let long = 0, slope = 0, floored = 0, gallery = 0, roofed = 0;
  for (let i = 1; i < 20; i++) {
    const g = glacierOf(kit, i * GLACIER);
    assert.ok(Math.min(g.x, g.x - g.dir * 58) >= i * GLACIER * N && Math.max(g.x, g.x - g.dir * 58) < (i + 1) * GLACIER * N, 'it keeps to its squares');
    if (g.run >= 28) long++;
    for (let d = 0; d < g.run; d++) {
      const x = g.x - g.dir * d, y = slideRow(g, x), hl = s.hall(Math.floor(Math.floor(x / N) / HALL_SLOT));
      if (x >= hl.x0 - 1 && x <= hl.x1 && y >= hl.top - 18) continue;
      slope++;
      if (s.cell(x, y) === ROCK) floored++;
      if ([1, 2, 3, 4, 5].every((j) => pass(s.cell(x, y - j)))) gallery++;
      if (s.cell(x, y - 8) === ROCK) roofed++;
    }
  }
  assert.ok(long >= 14, `${long} of 19 glaciers run two squares or more`);
  assert.ok(floored / slope > 0.85, `${floored} of ${slope} columns of slide have their floor`);
  assert.ok(gallery / slope > 0.9, `${gallery} of ${slope} are clear`);
  assert.ok(roofed / slope > 0.6, `${roofed} of ${slope} have the ice over them`);
});

test('the bays are racked and lined, and every deep lake has its thin ice', () => {
  const s = strip();
  let deck = 0, panel = 0, lakes = 0, skinned = 0;
  for (let k = 0; k < 60; k++) for (const m of s.column(k)) { if (m === DECK) deck++; if (m === STEEL) panel++; }
  assert.ok(deck / 60 > 10 && panel / 60 > 25, `${deck / 60} of racking and ${panel / 60} of panel a square`);
  for (let i = 0; i < 20; i++) {
    const h = s.hall(i), row = lakeRow(h, s.H);
    if (row === h.fy) continue;
    lakes++;
    let n = 0;
    for (let k = Math.floor(h.x0 / N); k <= Math.floor((h.x1 - 1) / N); k++) for (const f of s.features(k)) if (f.type === 'coldstoreThin') {
      n++;
      for (let j = 0; j < 3; j++) { const x = Math.round(f.box[0] / CELL) + j; assert.equal(s.cell(x, row), LIQUID); assert.equal(s.cell(x, row - 1), AIR); }
    }
    if (n >= 2) skinned++;
  }
  assert.ok(lakes >= 5 && skinned / lakes > 0.8, `${skinned} of ${lakes} deep lakes`);
});

test('the ground and what stands on it are the same in any order', () => {
  const a = strip(77, 5), b = strip(77, 5), ks = [3, 4, 11, 18, 19, 26, 40];
  for (const k of ks) { a.column(k); a.features(k); }
  for (const k of [...ks].reverse()) {
    assert.deepEqual(b.column(k), a.column(k), `square ${k}`);
    assert.equal(JSON.stringify(b.features(k)), JSON.stringify(a.features(k)), `what stands in square ${k}`);
  }
});

test('each of its things turns up', () => {
  const s = strip(), n = {};
  for (let k = 0; k < 60; k++) for (const f of s.features(k)) n[f.type] = (n[f.type] || 0) + 1;
  for (const [type, least] of Object.entries({ coldstoreIcicle: 35, coldstoreJet: 12, coldstoreRail: 6, coldstoreThin: 10, coldstoreGlaze: 20, coldstoreFlask: 15 })) assert.ok(n[type] >= least, `${n[type]} of ${type} in 60 squares`);
});

// ---- icicles ----
const icicle = (sim, x = 0) => spawnFeature(sim, { type: 'coldstoreIcicle', x, y: 8, drop: 12, size: 1 });

test('an icicle shakes before it drops on who is under it, hurts, and grows back', () => {
  const sim = simOf();
  icicle(sim);
  run(sim, 1);
  assert.equal(of(sim, 'coldstoreIcicle').length, 1);
  const m = stand(sim, 1, 0), hp = m.hp;
  run(sim, ICICLE_SHAKE * 0.8);
  assert.equal(said(sim, 'creak').length, 1, 'it is heard first');
  assert.equal(of(sim, 'coldstoreIcicleFall').length, 0, 'and has not let go yet');
  run(sim, 1.5);
  const lost = hp - m.hp;
  assert.ok(lost >= 25 && lost <= 42, `it cost ${lost}`);
  assert.equal(said(sim, 'smash').length, 1);
  m.destroy();
  run(sim, ICICLE_REGROW + 0.5);
  assert.ok(of(sim, 'coldstoreIcicle')[0]?.scale < 0.7, 'another is out, half grown');
  run(sim, ICICLE_REGROW + 0.5);
  assert.equal(of(sim, 'coldstoreIcicle')[0]?.scale, 1);
});

test('an icicle nobody is under hangs; one shot down is the shooter\'s; one walked into pricks', () => {
  const sim = simOf();
  icicle(sim);
  run(sim, 1);
  const m = stand(sim, 1, 3);
  run(sim, 3);
  assert.equal(said(sim, 'creak').length, 0);
  m.destroy();
  const under = stand(sim, 2, 0.4);
  stand(sim, 7, -20);
  sim.damage(of(sim, 'coldstoreIcicle')[0], 99, 7);
  run(sim, 1.5);
  assert.ok(under.hp < under.maxHp - 20);
  assert.equal(under.lastHitBy, 7);
  // thrown up against one that hangs
  const sim2 = simOf();
  icicle(sim2);
  const up = stand(sim2, 1, 0, 14);
  let pricked = 0;
  run(sim2, 0.5, () => { for (const e of up.ents) e.body.setLinearVelocity({ x: 0, y: -14 }); pricked = Math.max(pricked, up.maxHp - up.hp); });
  assert.ok(pricked >= 7 && pricked <= 14, `${pricked}`);
});

// ---- the jet ----
test('a jet spits, then blows: it hurts and slows who is in front of it, and lets them be between', () => {
  const sim = simOf();
  spawnFeature(sim, { type: 'coldstoreJet', x: 0, y: FLOOR - 1.5, dir: 1, phase: JET_PERIOD - 0.1 });
  const m = stand(sim, 1, 4), away = stand(sim, 2, JET_LEN + 5), behind = stand(sim, 3, -3);
  let before = null, after = null;
  run(sim, JET_PERIOD, () => { if (said(sim, 'hiss').length && before === null && said(sim, 'jet').length) before = m.hp; });
  after = m.hp;
  assert.equal(before, m.maxHp, 'nothing until it blows');
  assert.ok(m.maxHp - after >= 15 && m.maxHp - after <= 35, `a whole blow costs ${m.maxHp - after}`);
  assert.equal(away.hp, away.maxHp); assert.equal(behind.hp, behind.maxHp);
  // who was shoved into it and dies there is the shover's
  const sim2 = simOf();
  spawnFeature(sim2, { type: 'coldstoreJet', x: 0, y: FLOOR - 1.5, dir: 1, phase: 0 });
  const v = stand(sim2, 1, 4);
  stand(sim2, 5, -20);
  sim2.damage(v.core, 1, 5);
  v.hp = 5;
  run(sim2, JET_PERIOD);
  assert.ok(!v.alive);
  assert.equal(sim2.events.find((e) => e.t === 'kill').by, 5);
});

test('a jet slows what runs through it', () => {
  const pass = (jet) => {
    const sim = simOf();
    if (jet) { const [e] = spawnFeature(sim, { type: 'coldstoreJet', x: 0, y: FLOOR - 1.5, dir: 1, phase: 0 }); sim.damage(e, 99, 0); }
    const m = stand(sim, 1, 1.5);
    for (const e of m.ents) e.body.setLinearVelocity({ x: 14, y: 0 });
    run(sim, 0.3);
    return m.x;
  };
  assert.ok(pass(true) < pass(false) - 0.5, `${pass(true)} against ${pass(false)}`);
});

test('a valve shot off blows on and on for the shooter, then freezes shut', () => {
  const sim = simOf(), [jet] = spawnFeature(sim, { type: 'coldstoreJet', x: 0, y: FLOOR - 1.5, dir: -1, phase: 2 });
  const m = stand(sim, 1, -4);
  stand(sim, 6, 30);
  sim.damage(jet, 99, 6);
  run(sim, 2);
  assert.ok(m.maxHp - m.hp >= 25);
  assert.equal(m.lastHitBy, 6);
  assert.equal(of(sim, 'coldstoreJet').length, 0);
  run(sim, RUPTURE_SECONDS - 1.5);
  assert.equal(of(sim, 'coldstoreJet').length, 1);
});

// ---- the flask ----
test('a flask bursts into fog that freezes, for whoever broke it', () => {
  const sim = simOf(), [flask] = spawnFeature(sim, { type: 'coldstoreFlask', x: 0, y: FLOOR });
  const m = stand(sim, 1, 2), far = stand(sim, 2, FOG_R + 4);
  stand(sim, 9, -25);
  sim.damage(flask, 99, 9);
  run(sim, 5);
  const lost = m.maxHp - m.hp;
  assert.ok(lost >= 16 && lost <= 32, `${lost}`);
  assert.equal(m.lastHitBy, 9);
  assert.equal(far.hp, far.maxHp);
  assert.equal(of(sim, 'coldstoreFog').length, 0);
});

// ---- the rail ----
const railAt = { type: 'coldstoreRail', x: 0, y: 8, phase: 0 };
test('the bales swing as the line jerks, stay on their hooks, and shove what is among them', () => {
  const sim = simOf([rect(-60, 14, 60, 16)]);
  spawnFeature(sim, railAt);
  assert.equal(of(sim, 'coldstoreBale').length, 2);
  let wide = 0, reach = 0;
  run(sim, 12, () => {
    for (const t of of(sim, 'coldstoreTrolley')) {
      const p = t.body.getPosition(), q = t.data.load.body.getPosition();
      wide = Math.max(wide, Math.abs(q.x - p.x)); reach = Math.max(reach, Math.hypot(q.x - p.x, q.y - p.y));
    }
  });
  assert.ok(wide > 0.6, `they swing ${wide.toFixed(2)} m`);
  assert.ok(reach < 3.25, `and hang on (${reach.toFixed(2)})`);
  const m = stand(sim, 1, -0.2, 12.5, 'rover'), x0 = m.x;
  let far = 0;
  run(sim, 10, () => { far = Math.max(far, Math.abs(m.x - x0)); });
  assert.ok(far > 0.8, `a mech among them is moved ${far.toFixed(2)} m`);
});

test('a trolley shot off the rail drops its bale on who is under it, on the shooter\'s account, and is hung again', () => {
  const sim = simOf();
  spawnFeature(sim, railAt);
  run(sim, 0.2);
  const t = of(sim, 'coldstoreTrolley')[0], m = stand(sim, 1, t.body.getPosition().x);
  stand(sim, 4, 30);
  sim.damage(t, 99, 4);
  run(sim, 2);
  const lost = m.maxHp - m.hp;
  assert.ok(lost >= 28 && lost <= 50, `it cost ${lost}`);
  assert.equal(m.lastHitBy, 4);
  m.destroy();
  run(sim, RAIL_RESTOCK);
  assert.equal(of(sim, 'coldstoreTrolley').length, 2);
});

// ---- the ice ----
test('thin ice cracks under a mech, lets it through, and freezes over again', () => {
  const sim = simOf([rect(-60, FLOOR + 6, 60, FLOOR + 8), rect(-60, FLOOR, -2.25, FLOOR + 2), rect(2.25, FLOOR, 60, FLOOR + 2)]);
  spawnFeature(sim, { type: 'coldstoreThin', x: 0, y: FLOOR });
  const m = stand(sim, 1, 0, FLOOR - 1.6);
  run(sim, THIN_HOLDS * 0.6);
  assert.ok(m.y < FLOOR, 'it holds at first');
  assert.ok(said(sim, 'crack').length >= 1, 'and cracks');
  run(sim, 2);
  assert.ok(m.y > FLOOR + 1, 'then lets go');
  m.destroy();
  run(sim, THIN_REFREEZE);
  assert.equal(of(sim, 'coldstoreThin').length, 1);
});

test('the glaze is a slide: a mech that stops on it is carried down', () => {
  for (const dir of [1, -1]) for (const body of ['walker', 'rover']) {
    const sim = simOf([{ t: 'poly', pts: dir > 0 ? [[-12, 8], [12, 20], [-12, 20]] : [[12, 8], [12, 20], [-12, 20]] }, rect(-60, FLOOR, 60, FLOOR + 2)]);
    spawnFeature(sim, { type: 'coldstoreGlaze', x: 0, y: 14, dir, len: 7 });
    const m = stand(sim, 1, -3 * dir, 10.5, body);
    run(sim, 2);
    assert.ok((m.x + 3 * dir) * dir > 5, `a ${body} went ${((m.x + 3 * dir) * dir).toFixed(1)} m down`);
  }
});
