// Blasts and cover: the map stops an explosion, a blade in its way soaks most of it, and the 'boom' event says how
// far it reaches each way so the browser can draw it stopping there (Sim.explode, blastCover, blastReach).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// A floor, and a wall standing from x 2 to 3 up to y -6.
const map = { id: 'cover', solids: [R(-40, 20, 40, 24), R(2, -6, 3, 20)], bounds: { x0: -40, y0: -40, x1: 40, y1: 24, killY: 40 } };
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });

function dummy(sim, pid, x, y, loadout = DUMMY) {
  const m = new Mech(sim, pid, loadout, x, y);
  m.hp = 1e9;
  return m;
}
const dealt = (sim, pid) => sim.events.filter((e) => e.t === 'hit' && e.pid === pid).reduce((s, e) => s + e.d, 0);

test('a wall stops a blast: the mech behind it takes nothing, the one in the open does', () => {
  const sim = new Sim({ map, authoritative: true });
  const open = dummy(sim, 2, -2, 0), hidden = dummy(sim, 3, 4.5, 0);
  sim.events.length = 0;
  sim.explode(0, 0, 6, 100, 5, 1);
  assert.ok(dealt(sim, 2) > 20, `open: ${dealt(sim, 2)}`);
  assert.equal(dealt(sim, 3), 0, 'behind the wall');
  assert.equal(sim.blastCover(0, 0, hidden.core, null), 0);
  assert.equal(sim.blastCover(0, 0, open.core, null), 1);
  // A blast along a line is stopped the same way.
  sim.events.length = 0;
  sim.explodeLine(-1, 0, 1, 0, 5, 100, 5, 1);
  assert.ok(dealt(sim, 2) > 0 && dealt(sim, 3) === 0, 'line blast');
});

test('a blade between the blast and the mech soaks most of it', () => {
  const sim = new Sim({ map: { ...map, solids: [map.solids[0]] }, authoritative: true });
  const swords = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['sword', 'none'] });
  const m = dummy(sim, 2, 0, 0, swords);
  const blade = m.ents.find((e) => e.kind.cleave);
  assert.ok(blade, 'the sword has a blade');
  const c = m.core.body.getWorldCenter(), b = blade.body.getWorldCenter();
  const dx = b.x - c.x, dy = b.y - c.y, d = Math.hypot(dx, dy);
  const bx = c.x + (dx / d) * (d + 1.5), by = c.y + (dy / d) * (d + 1.5);   // past the blade, looking back at the core
  const cover = sim.blastCover(bx, by, m.core, null);
  assert.ok(cover > 0 && cover < 0.8, `blade cover ${cover}`);
  // From the other side the blade is not in the way.
  assert.equal(sim.blastCover(c.x - (dx / d) * 3, c.y - (dy / d) * 3, m.core, null), 1);
  // The blast's own mech's blades are no cover for anyone.
  assert.equal(sim.blastCover(bx, by, m.core, m), 1);
});

test('the boom event carries the reach each way when something is in the way, and none in the open', () => {
  const sim = new Sim({ map, authoritative: true });
  sim.events.length = 0;
  sim.explode(0, 0, 4, 10, 1, 1);
  const w = sim.events.find((e) => e.t === 'boom').w;
  assert.ok(Array.isArray(w) && w.length === 16);
  assert.ok(w[0] <= 5, `towards the wall (+x, 2 m of 4): ${w[0]}`);
  assert.equal(w[8], 10, 'away from it, open');
  sim.events.length = 0;
  sim.explode(-20, 0, 4, 10, 1, 1);
  assert.equal(sim.events.find((e) => e.t === 'boom').w, undefined);
});
