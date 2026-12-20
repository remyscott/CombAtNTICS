// The Geode (shared/biomes/geode.js, geode.parts.js): its great geodes, beams and spikes turn up and are placed where
// they say, and each of its things does what it looks like it does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { makeStrip, pass, N, HALL_SLOT, AIR, ROCK } from '../../shared/drift.js';
import { CELL } from '../../shared/cavern.js';
import { KINDS } from '../../shared/kinds.js';
import { TICK_RATE } from '../../shared/constants.js';
import { SING, BURST_R, REGROW, SPIKE } from '../../shared/biomes/geode.parts.js';
import { SPIKES } from '../../shared/biomes/geode.js';

const FLOOR = 20;
const rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = (solids = []) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2), ...solids] } });
const build = (body) => ({ body, material: 'steel', modules: [], weapons: ['none', 'none'] });
const run = (sim, s, each) => { for (let i = 0; i < s * TICK_RATE; i++) { each?.(i); sim.step(); } };
const all = (sim, name) => [...sim.ents.values()].filter((e) => !e.gone && e.kind.name === name);
const pos = (e) => e.body.getPosition();
const round = (sim, x, y, vx, vy, owner = 9) => sim.spawn('bullet', { x, y, vx, vy, angle: Math.atan2(vy, vx), owner });
const UP = -Math.PI / 2;
// a mech thrown down from h metres over the point of a spike on the floor; returns what the first hurt cost it
function dropOn(kind, body, vy, shover = 0) {
  const sim = simOf(), sp = sim.spawn(kind, { x: 0, y: FLOOR, angle: UP }), tip = FLOOR - Math.max(...sp.kind.shapes.map((s) => Math.max(...s.pts.map((p) => p[0]))));
  const m = new Mech(sim, 1, build(body), sp.kind.shapes.flatMap((s) => s.pts).reduce((a, b) => (b[0] > a[0] ? b : a))[1], tip - 3);
  for (const e of m.ents) e.body.setLinearVelocity({ x: 0, y: vy });
  if (shover) { m.lastHitBy = shover; m.lastHitTick = 0; }
  let cost = 0;
  run(sim, 1.2, () => { if (!cost && m.hp < m.maxHp) cost = m.maxHp - m.hp; });
  return { sim, m, sp, cost };
}

// ---- the ground ------------------------------------------------------------------------------------------------

test('every hall is a great round void, and its ways in are few', () => {
  for (const height of [3, 4, 6]) {
    const s = makeStrip(77, { height, only: 'geode', footing: false });
    for (let i = 1; i < 12; i++) {
      const g = s.hall(i);
      // the middle of it, at four heights, is open the width an ellipse is, but for what is built in it
      let clear = 0, n = 0;
      for (let y = g.top + 3; y < g.fy - 3; y++) { const w = ((g.x1 - g.x0) / 2 - 3) * Math.sqrt(1 - ((g.fy - y) / (g.fy - g.top)) ** 2); for (let x = Math.ceil(g.mid - w); x <= g.mid + w; x++) { n++; if (pass(s.cell(x, y))) clear++; } }
      assert.ok(clear / n > 0.85, `hall ${i} at height ${height}: ${(clear / n).toFixed(2)} of the void is open`);
      s.forget(i * HALL_SLOT - 4);
    }
  }
});

test('most great geodes have crystal beams, whole, in clear air, over the road', () => {
  for (const height of [3, 4, 5, 6]) {
    const s = makeStrip(77, { height, only: 'geode' }), halls = new Set();
    for (let k = 0; k < 20 * HALL_SLOT; k++) {
      for (const f of s.features(k)) if (f.type === 'geodeBeam') {
        halls.add(Math.floor(k / HALL_SLOT));
        for (const [x, y] of f.at) {
          const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
          assert.equal(Math.floor(x / CELL / N), k, 'a piece belongs to the square its middle is in');
          assert.ok(cy < s.floorAt(cx) - 6, 'a beam in the road');
          assert.ok([AIR, ROCK].includes(s.cell(cx, cy)));
        }
      }
      if (k % 16 === 0) s.forget(k - 8);
    }
    assert.ok(halls.size >= 11, `height ${height}: ${halls.size} of 20 great geodes have beams`);
  }
});

test('spikes grow out of rock into clear air, with a way past each, in every size and on every side', () => {
  const s = makeStrip(77, { height: 4, only: 'geode' }), sizes = { teeth: 0, fang: 0, spear: 0 }, faces = { floor: 0, ceiling: 0, wall: 0 }, kinds = {};
  for (let k = 0; k < 80; k++) {
    for (const f of s.features(k)) {
      kinds[f.type] = (kinds[f.type] || 0) + 1;
      if (f.type !== 'geodeSpikes') continue;
      assert.ok(f.danger && f.of.length >= 1);
      for (const [size, x, y, a] of f.of) {
        sizes[size]++;
        faces[Math.sin(a) < -0.7 ? 'floor' : Math.sin(a) > 0.7 ? 'ceiling' : 'wall']++;
        const at = (d) => s.cell(Math.floor((x + Math.cos(a) * d) / CELL), Math.floor((y + Math.sin(a) * d) / CELL));
        assert.notEqual(at(0), ROCK);
        // two cells and more from its point to whatever is across from it
        for (let d = 0; d <= SPIKES[size].out + 2 * CELL; d += CELL / 2) assert.ok(pass(at(d)), `a ${size} points into something ${d} m off`);
        const tip = [x + Math.cos(a) * (SPIKES[size].out - 0.75), y + Math.sin(a) * (SPIKES[size].out - 0.75)];
        assert.ok(tip[0] > f.danger[0] - 0.5 && tip[0] < f.danger[2] + 0.5 && tip[1] > f.danger[1] - 0.5 && tip[1] < f.danger[3] + 0.5, 'its point is in what it calls dangerous');
      }
    }
    if (k % 16 === 0) s.forget(k - 8);
  }
  for (const [k, n] of Object.entries({ ...sizes, ...faces })) assert.ok(n >= 40, `${n} of ${k}`);
  for (const k of ['geodeSinger', 'geodeMirror']) assert.ok(kinds[k] >= 8, `${kinds[k]} of ${k}`);
});

test('what stands in a square is the same in any order', () => {
  const a = makeStrip(5, { height: 4, only: 'geode' }), b = makeStrip(5, { height: 4, only: 'geode' }), ks = [3, 40, 12, 7, 25, 6, 13];
  const got = new Map(ks.map((k) => [k, JSON.stringify(a.features(k))]));
  for (const k of [...ks].sort((p, q) => q - p)) assert.equal(JSON.stringify(b.features(k)), got.get(k), `square ${k}`);
});

test('there is bare rock to fight on: spikes take a small share of the walls, and less of the floors', () => {
  for (const height of [3, 4, 6]) {
    const s = makeStrip(77, { height, only: 'geode' }), n = { floor: [0, 0], side: [0, 0] };
    for (let k = 0; k < 60; k++) {
      const boxes = s.features(k).filter((f) => f.danger).map((f) => f.danger.map((v) => v / CELL));
      for (let x = k * N + 1; x < (k + 1) * N - 1; x++) for (let y = 2; y < s.H - 2; y++) {
        if (s.cell(x, y) !== AIR) continue;
        const under = !pass(s.cell(x, y + 1)), by = under || !pass(s.cell(x, y - 1)) || !pass(s.cell(x - 1, y)) || !pass(s.cell(x + 1, y));
        if (!by) continue;
        const c = n[under ? 'floor' : 'side'];
        c[0]++;
        if (boxes.some(([a, b, p, q]) => x + 0.5 > a && x + 0.5 < p && y + 0.5 > b && y + 0.5 < q)) c[1]++;
      }
    }
    assert.ok(n.side[1] / n.side[0] < 0.35 && n.side[1] / n.side[0] > 0.08, `height ${height}: ${(n.side[1] / n.side[0]).toFixed(2)} of the walls and roofs`);
    assert.ok(n.floor[1] / n.floor[0] < 0.2, `height ${height}: ${(n.floor[1] / n.floor[0]).toFixed(2)} of the floors`);
  }
});

// ---- the spikes ------------------------------------------------------------------------------------------------

test('a spike is spawned on the face of the rock, pointing out of it', () => {
  const sim = simOf([rect(-5, 0, 5, 3)]);
  const [floor, roof] = spawnFeature(sim, { type: 'geodeSpikes', of: [['fang', 20, FLOOR - 0.75, UP], ['spear', 0, 3.75, -UP]] });
  assert.ok(Math.abs(pos(floor).y - FLOOR) < 0.05 && Math.abs(floor.body.getAngle() - UP) < 0.05);
  assert.ok(Math.abs(pos(roof).y - 3) < 0.05 && Math.abs(roof.body.getAngle() + UP) < 0.05);
});

test('every size hurts a mech that comes down on its point, more the harder it comes, and throws it off', () => {
  for (const kind of Object.keys(SPIKE)) for (const body of ['walker', 'rover', 'roverTreads', 'springLegs']) {
    const soft = dropOn(kind, body, 0), hard = dropOn(kind, body, 22);
    assert.ok(soft.cost >= SPIKE[kind].dmg * 0.9, `${kind} under a ${body}, dropped: ${soft.cost}`);
    assert.ok(hard.cost >= soft.cost - 0.01 && hard.cost <= SPIKE[kind].most + 0.01, `${kind} under a ${body}, thrown down: ${hard.cost} against ${soft.cost}`);
  }
});

test('the flank of a spike is only crystal', () => {
  const sim = simOf(), sp = sim.spawn('geodeSpear', { x: 0, y: FLOOR, angle: UP }), m = new Mech(sim, 1, build('hover'), 3, FLOOR - 1);
  for (const e of m.ents) e.body.setLinearVelocity({ x: -5, y: 0 });
  run(sim, 0.6);
  assert.equal(m.hp, m.maxHp);
  assert.ok(!sp.gone);
});

test('whoever shoved a mech onto a spike gets the kill', () => {
  const sim = simOf(), kills = [];
  sim.onKill = (m, by) => kills.push(by);
  sim.spawn('geodeFang', { x: 0, y: FLOOR, angle: UP });
  const m = new Mech(sim, 1, build('hover'), 0, FLOOR - 6);
  m.hp = 5; m.lastHitBy = 7; m.lastHitTick = 0;
  for (const e of m.ents) e.body.setLinearVelocity({ x: 0, y: 15 });
  run(sim, 1);
  assert.deepEqual(kills, [7]);
});

test('shot off, a spike is loose: it falls point down, hurts what it lands on for whoever shot it, and is gone in time', () => {
  const sim = simOf([rect(-5, 0, 5, 3)]), sp = sim.spawn('geodeSpear', { x: 0, y: 3, angle: -UP }), m = new Mech(sim, 1, build('walker'), 0, FLOOR - 1.5);
  run(sim, 0.5);
  sim.damage(sp, 500, 4);
  assert.ok(sp.gone);
  const loose = [...all(sim, 'geodeShaft'), ...all(sim, 'geodeShard')];
  assert.equal(loose.length, 3);
  const n = sim.events.length;
  run(sim, 2);
  const hit = sim.events.slice(n).find((e) => e.t === 'hit' && e.pid === 1);
  assert.ok(hit && hit.by === 4, 'hurt by the one who shot it down');
  assert.ok(m.maxHp - m.hp >= 10 && m.maxHp - m.hp <= 60, `for ${m.maxHp - m.hp}`);
  run(sim, 40);
  assert.equal(all(sim, 'geodeShaft').length + all(sim, 'geodeShard').length, 0);
});

test('a boulder thrown into a spike breaks it', () => {
  const sim = simOf(), sp = sim.spawn('geodeFang', { x: 0, y: FLOOR, angle: UP });
  sim.spawn('boulder', { x: 0, y: FLOOR - 6, vy: 18 });
  run(sim, 1);
  assert.ok(sp.gone);
});

// ---- the singer, the mirror, the beam ---------------------------------------------------------------------------

test('a singer rings for SING seconds after a shot, bursts, snaps the spikes round it, and grows again', () => {
  const sim = simOf(), s = sim.spawn('geodeSinger', { x: 0, y: FLOOR }), near = sim.spawn('geodeFang', { x: 5, y: FLOOR, angle: UP }), far = sim.spawn('geodeFang', { x: 20, y: FLOOR, angle: UP });
  const m = new Mech(sim, 1, build('walker'), -4, FLOOR - 1.5);
  run(sim, 1);
  assert.equal(m.hp, m.maxHp, 'harmless until it is struck');
  round(sim, -14, FLOOR - 2.4, 60, 0, 4);
  let rang = 0, went = 0;
  run(sim, SING + 1, () => { if (!rang && sim.events.some((e) => e.t === 'biome' && e.k === 'ring')) rang = sim.tick; if (!went && s.gone) went = sim.tick; });
  assert.ok(rang && Math.abs((went - rang) / TICK_RATE - SING) < 0.1, `${(went - rang) / TICK_RATE} s of warning`);
  assert.ok(near.gone && !far.gone);
  const cost = m.maxHp - m.hp;
  assert.ok(cost >= 8 && cost <= 45, `it cost a mech beside it ${cost}`);
  assert.ok(sim.events.filter((e) => e.t === 'hit' && e.pid === 1).every((e) => e.by === 4), 'to whoever set it off');
  assert.equal(all(sim, 'geodeStump').length, 1);
  for (const e of m.ents) e.body.setTransform({ x: -40, y: FLOOR - 2 }, 0);
  run(sim, REGROW + 1);
  assert.equal(all(sim, 'geodeSinger').length, 1);
});

test('one singer sets off another', () => {
  const sim = simOf(), a = sim.spawn('geodeSinger', { x: 0, y: FLOOR }), b = sim.spawn('geodeSinger', { x: BURST_R - 2, y: FLOOR });
  sim.damage(a, 10, 3);
  run(sim, SING + 0.5);
  assert.ok(a.gone && !b.gone);
  run(sim, SING);
  assert.ok(b.gone);
});

test('a round glances off a mirror and still hurts', () => {
  const sim = simOf(), mirror = sim.spawn('geodeMirror', { x: 0, y: FLOOR }), r = round(sim, -8, FLOOR - 1.5, 70, 0);
  run(sim, 0.2);
  const v = r.body.getLinearVelocity();
  assert.ok(Math.hypot(v.x, v.y) > 45 && v.x < 0 && v.y < -20, `it leaves at ${v.x.toFixed(0)}, ${v.y.toFixed(0)}`);
  assert.ok(!mirror.gone);
});

test('a beam holds a mech up; shot through, the piece falls and crushes what is under it', () => {
  const sim = simOf(), [beam] = spawnFeature(sim, { type: 'geodeBeam', a: 0.2, len: 1, at: [[0, 8]] }), up = new Mech(sim, 1, build('walker'), 0, 5);
  run(sim, 1);
  assert.ok(up.y < 8, 'it stands on the beam');
  for (const e of up.ents) e.body.setTransform({ x: 40, y: 10 }, 0);
  const under = new Mech(sim, 2, build('walker'), 0, FLOOR - 1.5);
  run(sim, 0.5);
  sim.damage(beam, 999, 1);
  run(sim, 2);
  const cost = under.maxHp - under.hp;
  assert.ok(cost >= 15 && cost <= 60, `${cost}`);
  assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid === 2 && e.by === 1));
});

test('nothing of the Geode runs in the browser\'s sim, and every kind has a look', () => {
  for (const [name, k] of Object.entries(KINDS)) if (name.startsWith('geode')) assert.ok(k.look?.length >= 2, name);
  const sim = new Sim({ map: { bounds: { x0: -60, y0: -80, x1: 60, y1: 60, killY: 90 }, solids: [] }, authoritative: false });
  const s = sim.spawn('geodeSinger', { x: 0, y: 0 });
  run(sim, 0.5);
  assert.ok(!s.gone);
});
