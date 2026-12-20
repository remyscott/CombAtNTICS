// One-way decks (shared/sim/decks.js): every body lands on them however it comes down, and drops through exactly one
// for each press of down; and how solid they look to you (public/js/render/deckfade.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS } from '../shared/parts/index.js';
import { BTN, CAT } from '../shared/constants.js';
import { deckRuns, DROP_HOLD, NO_DECK } from '../shared/sim/decks.js';
import { createDeckFade } from '../public/js/render/deckfade.js';

const FLOOR = 40, DECK = { oneWay: true };
const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const simOf = (solids, authoritative = true) => new Sim({ authoritative, map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 80 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2), ...solids] } });
const lo = (body, weapons = ['none', 'none'], modules = []) => ({ body, material: 'steel', modules, weapons });
const BODIES = Object.values(PARTS).filter((P) => P.meta?.slot === 'body').map((P) => P.meta.id);
const STAND = BODIES.filter((b) => !PARTS[b].meta.passesDecks), FLOAT = BODIES.filter((b) => PARTS[b].meta.passesDecks);
const run = (sim, mech, n, buttons = 0, each = null) => { for (let i = 0; i < n; i++) { mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: 1, aimY: 0 }; sim.step(); each?.(i); } };
// The whole mech set down somewhere, moving.
const put = (mech, x, y, vx = 0, vy = 0) => {
  const dx = x - mech.x, dy = y - mech.y;
  for (const { body } of mech.ents) { const p = body.getPosition(); body.setTransform({ x: p.x + dx, y: p.y + dy }, body.getAngle()); body.setLinearVelocity({ x: vx, y: vy }); }
};
const TIERS = [14, 18.5, 23];
const tiers = () => TIERS.map((y) => rect(-8, y, 8, y + 1, DECK));
// How many of the three tiers it is under.
const under = (mech) => TIERS.filter((y) => mech.y > y).length;

test('every body that stands lands on a deck at any speed, wherever in the tick it meets it', () => {
  assert.ok(STAND.length > 8 && FLOAT.length === 3);
  for (const body of STAND) for (const v of [5, 15, 25, 34, 42]) for (let phase = 0; phase < 6; phase++) {
    const sim = simOf([rect(-8, 14, 8, 15, DECK)]), mech = new Mech(sim, 1, lo(body), 0, 5);
    put(mech, 0, 9 + phase * 0.12, 0, v);
    let low = -Infinity;
    run(sim, mech, 60, 0, () => { low = Math.max(low, mech.y); });
    assert.ok(low < 14, `${body} at ${v} m/s fell through, to ${low}`);
  }
});

test('a press of down drops through one deck, however short, and the next one catches', () => {
  for (const body of STAND) for (const ticks of [1, 4, 9, 14]) {
    const sim = simOf(tiers()), mech = new Mech(sim, 1, lo(body), 0, 11.5);
    run(sim, mech, 120);
    assert.equal(under(mech), 0, `${body} stands on the top deck`);
    run(sim, mech, ticks, BTN.DOWN);
    run(sim, mech, 120);
    assert.equal(under(mech), 1, `${body}, down held ${ticks} ticks`);
    assert.equal(mech.dropTop, NO_DECK);
  }
});

test('down held goes on through deck after deck, stopping on each; a dive lands on one', () => {
  for (const body of ['walker', 'rover', 'spiderLegs']) {
    const sim = simOf(tiers()), mech = new Mech(sim, 1, lo(body), 0, 11.5);
    run(sim, mech, 120);
    run(sim, mech, 400, BTN.DOWN);
    assert.equal(under(mech), 3, `${body} reached the floor`);
  }
  const sim = simOf(tiers()), mech = new Mech(sim, 1, lo('walker'), 0, 4);
  let still = 0;
  run(sim, mech, 240, (i) => (still ? 0 : BTN.DOWN), () => { if (mech.y > 12.5 && Math.abs(mech.core.body.getLinearVelocity().y) < 1) still = 1; });
  assert.equal(under(mech), 0, 'a walker that fast-fell onto the deck stands on it');
  assert.ok(DROP_HOLD >= 8);
});

test('a deck\'s end and a ramp up to it treat a rover as rock would', () => {
  const ends = (extra) => [7, 7.3].map((x) => { const sim = simOf([rect(-8, 14, 8, 15, extra)]), m = new Mech(sim, 1, lo('rover'), 0, 11.5); put(m, x, 12, 0, 6); run(sim, m, 90); return m.y < 14; });
  assert.deepEqual(ends(DECK), ends({}));
  assert.deepEqual(ends(DECK), [true, true]);
  for (const body of ['rover', 'walker']) {
    const sim = simOf([{ t: 'poly', pts: [[-12, 20], [0, 14], [0, 20]] }, rect(-30, 20, 0, 21), rect(0, 14, 12, 15, DECK)]), m = new Mech(sim, 1, lo(body), -16, 17.5);
    run(sim, m, 60);
    let low = -Infinity;
    run(sim, m, 200, BTN.RIGHT, () => { if (m.x > 1 && m.x < 11) low = Math.max(low, m.y); });
    assert.ok(low > 0 && low < 14, `${body} drove up onto the deck (${low})`);
  }
});

test('planks end to end are one deck, and coming up through the seam lands on it', () => {
  const planks = [rect(-8, 14, 0, 15, DECK), rect(0, 14, 8, 15, DECK), rect(9, 14, 12, 15, DECK)];
  const { runs, of } = deckRuns(planks);
  assert.deepEqual(runs.map((r) => [r.x0, r.x1]), [[-8, 8], [9, 12]]);
  assert.equal(of.get(planks[0]), of.get(planks[1]));
  for (const body of ['walker', 'rover', 'roverMonster']) {
    const sim = simOf(planks), m = new Mech(sim, 1, lo(body), 0, 17.5);
    put(m, 0, 17.5, 0, -18);
    run(sim, m, 180);
    assert.ok(m.y < 14, `${body} at ${m.y}`);
  }
});

test('on its way through a deck a walker is neither standing nor at a wall', () => {
  const sim = simOf([rect(-8, 14, 8, 15, DECK)]), m = new Mech(sim, 1, lo('walker'), 0, 18);
  put(m, 0, 18, 0, -16);
  let inside = 0;
  run(sim, m, 60, BTN.RIGHT, () => {
    if (m.y < 14.2 || m.y > 15) return;
    inside++;
    const t = m.body.touching(m.core.body);
    assert.ok(!t.ground && !t.left && !t.right);
  });
  assert.ok(inside > 1);
});

test('a body that floats is never held, from above or below, whatever it holds', () => {
  for (const body of FLOAT) for (const buttons of [BTN.DOWN, 0]) {
    const sim = simOf([rect(-8, 14, 8, 15, DECK)]), m = new Mech(sim, 1, lo(body), 0, 12);
    put(m, 0, 12, 0, 10);
    run(sim, m, 60, buttons);
    assert.ok(m.y > 15, `${body} at ${m.y}`);
  }
});

test('a drop is predicted: rewound and replayed part-way through, the browser\'s sim ends where the server\'s does', () => {
  for (const body of ['walker', 'rover', 'spiderLegs']) {
    const server = simOf(tiers()), client = simOf(tiers(), false);
    const sm = new Mech(server, 1, lo(body), 0, 11.5), cm = new Mech(client, 1, lo(body), 0, 11.5, sm.ids);
    const keys = (i) => (i === 100 || (i > 160 && i < 200) ? BTN.DOWN : 0);
    for (let i = 0; i < 320; i++) {
      for (const m of [sm, cm]) m.input = { buttons: keys(i), aimX: 1, aimY: 0 };
      server.step(); client.step();
      // every tenth tick the browser is set to the server's state, as a snapshot does (32-bit vars)
      if (i % 10 === 0) {
        cm.setVars([...Float32Array.from(sm.getVars())]);
        sm.ents.forEach((e, k) => { const b = cm.ents[k].body; b.setTransform(e.body.getPosition(), e.body.getAngle()); b.setLinearVelocity(e.body.getLinearVelocity()); b.setAngularVelocity(e.body.getAngularVelocity()); });
      }
      assert.equal(cm.dropTop, sm.dropTop, `${body}, tick ${i}`);
      assert.ok(Math.abs(cm.y - sm.y) < 0.05, `${body}, tick ${i}: ${cm.y} against ${sm.y}`);
    }
    assert.ok(under(sm) >= 2);
  }
});

test('a deck looks see-through to what it will not hold, more so up close, and thins while a walker goes through', () => {
  const look = (body) => { const sim = simOf(tiers()), m = new Mech(sim, 1, lo(body), 0, 11.5), fade = createDeckFade(); return { sim, m, fade, tick: (n, b) => run(sim, m, n, b, () => fade.update(m, sim.decks.runs, m.x, m.y, 1 / 60)) }; };
  const h = look('hover');
  h.tick(30, 0);
  assert.ok(h.fade.alpha(0, 14) < 0.6 && h.fade.alpha(0, 14) < h.fade.alpha(8, 23), 'nearer is thinner');
  assert.ok(h.fade.alpha(8, 23) < 0.9);
  h.fade.update(null, h.sim.decks.runs, 0, 12, 1);
  assert.ok(h.fade.idle, 'with no mech they are all solid');
  const w = look('walker');
  w.tick(120, 0);
  assert.ok(w.fade.idle && w.fade.alpha(0, 14) === 1, 'solid to a walker standing on it');
  w.tick(8, BTN.DOWN);
  assert.ok(w.fade.alpha(0, 14) < 0.6 && w.fade.alpha(0, 18.5) === 1, 'the one it drops through, and only that one');
  w.tick(90, 0);
  assert.ok(w.fade.idle, 'and solid again after');
});

test('a deck is air to rounds, beams and blasts, and footing to legs and hooks', () => {
  const sim = simOf([rect(-8, 14, 8, 15, DECK)]);
  let deck = null;
  for (let f = sim.ground.getFixtureList(); f; f = f.getNext()) if (f.getUserData()?.oneWay) deck = f;
  assert.equal(deck.getFilterMaskBits() & CAT.PROJ, 0, 'rounds do not collide with it');
  const ray = () => sim.raycast(0, 10, 0, 20, (e) => !!e.isGround);
  assert.equal(ray(), null, 'a shot or a sight line goes through');
  assert.equal(sim._blastRay(0, 10, 0, 20, null, null), 1, 'a blast goes through');
  sim.solidRays = true;
  assert.ok(ray()?.y === 14, 'a leg or a hook finds its top');
  sim.solidRays = false;
});
