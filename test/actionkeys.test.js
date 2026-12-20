// The action keys (shared/actionkeys.js): which module sits on which key, how the cycle key turns that, what is
// stored of it; and in the sim, that a build's modules answer their action keys and not the keys they used to have.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { ACTION_KEYS, ROTATION_MAX, ROTATIONS_MAX, moduleBit, keyedModules, assignActions, nextRotation, cleanRotations } from '../shared/actionkeys.js';
import { PARTS, MODULE_SLOTS, normalizeLoadout } from '../shared/parts/index.js';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { BTN } from '../shared/constants.js';

const metas = (...ids) => ids.map((id) => (id ? PARTS[id].meta : null));
const slots = (a) => a.actions.map((m) => (m ? m.index : null));

test('modules take the action keys in slot order; passive ones are skipped', () => {
  assert.equal(ACTION_KEYS, 4);
  assert.deepEqual(keyedModules(metas('dash', 'shield')), [{ index: 0, bit: BTN.ABILITY }, { index: 1, bit: BTN.SHIELD }]);
  // Vampire Nanites have no key; the module after them is still the first to take one.
  assert.deepEqual(keyedModules(metas('repairVampire', 'magnet')), [{ index: 1, bit: BTN.MAGNET }]);
  assert.deepEqual(keyedModules([null, undefined, PARTS.aegis.meta]), [{ index: 2, bit: BTN.BRACE }]);
  assert.deepEqual(keyedModules([]), []);
  // Fewer modules than keys: the rest of the pool is empty.
  assert.deepEqual(slots(assignActions(metas('afterburner', 'repair'))), [0, 1, null, null]);
  assert.deepEqual([...assignActions(metas('afterburner', 'repair')).byModule], [[0, 0], [1, 1]]);
  assert.deepEqual(slots(assignActions(metas('repairVampire'))), [null, null, null, null]);
  // Every module root reads its own family's bit (a dash names none: ABILITY), so no two in one build can share one.
  // The actives (meta.btn 'SLOT') read the bit of the slot they are in instead, ACT0 or ACT1, which nothing else reads.
  const keyed = Object.values(PARTS).filter((P) => P.meta.slot === 'module' && !P.meta.parent && !P.meta.passive);
  const roots = keyed.filter((P) => P.meta.btn !== 'SLOT').map((P) => moduleBit(P.meta));
  assert.equal(new Set(roots).size, roots.length);
  for (const P of keyed.filter((P) => P.meta.btn === 'SLOT')) {
    assert.deepEqual([moduleBit(P.meta, 0), moduleBit(P.meta, 1)], [BTN.ACT0, BTN.ACT1]);
    assert.ok(!roots.includes(BTN.ACT0) && !roots.includes(BTN.ACT1));
  }
  assert.ok(MODULE_SLOTS <= ACTION_KEYS, 'a build never has more keyed modules than keys');
});

test('more keyed modules than keys: the ones whose turn lands past the pool get none', () => {
  const six = metas('dash', 'shield', 'repair', 'grapple', 'aegis', 'magnet');
  const a = assignActions(six);
  assert.deepEqual(slots(a), [0, 1, 2, 3]);
  assert.equal(a.byModule.has(4), false);
  // Turned by two: modules 4 and 5 come round to Actions 1 and 2; 2 and 3 go past the pool.
  assert.deepEqual(slots(assignActions(six, 2)), [4, 5, 0, 1]);
  assert.deepEqual(slots(assignActions(six, 1, 2)), [5, 0], 'a smaller pool');
});

test('the cycle key: module 1 to Action 2 and so on, wrapping', () => {
  const three = metas('dash', 'shield', 'magnet');
  assert.deepEqual(slots(assignActions(three, 0)), [0, 1, 2, null]);
  assert.deepEqual(slots(assignActions(three, 1)), [2, 0, 1, null], 'module 1 on Action 2, module 3 wraps to Action 1');
  assert.deepEqual(slots(assignActions(three, 2)), [1, 2, 0, null]);
  assert.deepEqual(slots(assignActions(three, 3)), slots(assignActions(three, 0)), 'a full turn is the start');
  assert.deepEqual(slots(assignActions(three, -1)), slots(assignActions(three, 2)));
  assert.deepEqual([0, 1, 2].map((r) => nextRotation(r, 3)), [1, 2, 0]);
  assert.deepEqual([nextRotation(0, 2), nextRotation(1, 2)], [1, 0], 'two modules swap');
  assert.deepEqual([nextRotation(0, 1), nextRotation(5, 0), nextRotation(5, 2)], [0, 0, 0]);
  // A rotation stored for a build that now has fewer keyed modules still lands somewhere sensible.
  assert.deepEqual(slots(assignActions(metas('dash', 'shield'), 5)), [1, 0, null, null]);
});

test('stored rotations: names to small integers, the default left out, bounded', () => {
  assert.deepEqual(cleanRotations({ A: 1, B: 0, C: 2.5, D: -1, E: ROTATION_MAX + 1, F: '1', '': 1, G: ROTATION_MAX }), { A: 1, G: ROTATION_MAX });
  assert.deepEqual(cleanRotations(null), {});
  assert.deepEqual(cleanRotations([1, 2]), {});
  assert.deepEqual(cleanRotations({ ['x'.repeat(65)]: 1 }), {});
  const many = Object.fromEntries(Array.from({ length: ROTATIONS_MAX + 5 }, (_, i) => [`Build ${i}`, 1]));
  const kept = cleanRotations(many);
  assert.equal(Object.keys(kept).length, ROTATIONS_MAX);
  assert.ok(!('Build 0' in kept) && `Build ${ROTATIONS_MAX + 4}` in kept, 'the newest are kept');
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), kept, 'plain JSON');
});

// ---- in the sim -------------------------------------------------------------------------------------------------

// The browser's keybinds, under node (as test/keybinds.test.js loads them).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx) });
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
} });
const { keybinds } = await import('../public/js/keybinds.js?sim');

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// Keys held -> the buttons the browser sends (input.js does exactly this with keybinds.bitsFor).
const press = (...codes) => codes.reduce((b, c) => b | keybinds.bitsFor(c), 0);
function drive(sim, mech, codes, ticks) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: press(...(typeof codes === 'function' ? codes(i) : codes)), aimX: 0, aimY: -1 };
    sim.step();
    for (const e of sim.events) events.push(e);
    sim.events.length = 0;
  }
  return events;
}
const count = (events, t) => events.filter((e) => e.t === t).length;

test('a build with two keyed modules: each answers its action key, not its old family key, and N swaps them', () => {
  const loadout = normalizeLoadout({ body: 'hover', material: 'steel', modules: ['magnet', 'afterburner'], weapons: ['none', 'none'] }, 99);
  const fresh = () => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, loadout, 0, 0);
    for (const e of mech.ents) e.body.setGravityScale(0);
    keybinds.fit(mech.modules.map((p) => p.meta), 'Puller');
    return { sim, mech, magnet: mech.modules[0], booster: mech.modules[1] };
  };
  store.delete('combantics.moduleKeys');

  // Action 1 (Shift) is the electromagnet, Action 2 (F) the rocket booster.
  let { sim, mech, magnet, booster } = fresh();
  let ev = drive(sim, mech, ['ShiftLeft'], 10);
  assert.ok(count(ev, 'magnet') > 0 && count(ev, 'burn') === 0, 'Shift pulls');
  ev = drive(sim, mech, ['KeyF'], 10);
  assert.ok(count(ev, 'burn') > 0 && count(ev, 'magnet') === 0, 'F burns');
  assert.ok(booster.active() && !magnet.active());
  // B and H were the electromagnet's and the booster's own keys: they do nothing now.
  ({ sim, mech, magnet, booster } = fresh());
  ev = drive(sim, mech, ['KeyB', 'KeyH'], 20);
  assert.equal(count(ev, 'magnet') + count(ev, 'burn'), 0);
  assert.equal(Math.hypot(mech.core.body.getLinearVelocity().x, mech.core.body.getLinearVelocity().y) < 0.5, true, 'not thrusting');

  // N: they swap keys, and a fresh mech of the same build starts swapped.
  keybinds.cycle();
  ({ sim, mech, magnet, booster } = fresh());
  ev = drive(sim, mech, ['ShiftLeft'], 10);
  assert.ok(count(ev, 'burn') > 0 && count(ev, 'magnet') === 0, 'Shift burns after the swap');
  ev = drive(sim, mech, ['KeyF'], 10);
  assert.ok(count(ev, 'magnet') > 0 && count(ev, 'burn') === 0, 'F pulls after the swap');
  keybinds.cycle();
  keybinds.fit([]);
});

test('the toggled modules too: the shield generator on Action 2 is switched on and off from F', () => {
  const loadout = normalizeLoadout({ body: 'hover', material: 'steel', modules: ['dash', 'shield'], weapons: ['none', 'none'] }, 99);
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, loadout, 0, 18);
  keybinds.fit(mech.modules.map((p) => p.meta), 'Wall');
  assert.deepEqual([keybinds.moduleAction(0), keybinds.moduleAction(1)], ['action1', 'action2']);
  const field = mech.modules[1];   // v[0]: switched on by hand
  drive(sim, mech, [], 30);
  assert.equal(field.v[0], 0);
  drive(sim, mech, (i) => (i === 0 ? ['KeyF'] : []), 20);
  assert.equal(field.v[0], 1, 'F switched it on');
  drive(sim, mech, (i) => (i === 0 ? ['KeyC'] : []), 20);
  assert.equal(field.v[0], 1, 'C (its old key) left it alone');
  drive(sim, mech, (i) => (i === 0 ? ['ShiftLeft'] : []), 20);
  assert.equal(field.v[0], 1, 'Shift is the dash\'s');
  drive(sim, mech, (i) => (i === 0 ? ['KeyF'] : []), 20);
  assert.equal(field.v[0], 0, 'F switched it off');
  keybinds.fit([]);
});
