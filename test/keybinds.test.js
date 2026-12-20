// The browser's keybinding store: defaults, conflicts, persistence.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx) });
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
} });

const { keybinds } = await import('../public/js/keybinds.js');
const { BTN } = await import('../shared/constants.js');

test('defaults drive the right buttons', () => {
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP | BTN.JUMP, 'W moves up and jumps');
  assert.equal(keybinds.bitsFor('Space'), BTN.BRAKE, 'Space steadies: sword brake, or slow aim');
  assert.equal(keybinds.bitsFor('Mouse0'), BTN.FIRE1);
  assert.equal(keybinds.bitsFor('Mouse2'), BTN.FIRE2);
  assert.equal(keybinds.bitsFor('KeyE'), BTN.SPIN_CW);
  assert.equal(keybinds.bitsFor('ShiftRight'), 0, 'an action key does nothing until a mech with a module is flown');
  assert.equal(keybinds.bitsFor('KeyQ'), 0, 'Q is Action 4 now, not the sword');
  assert.equal(keybinds.uiActionFor('KeyN'), 'cycleActions');
  assert.equal(keybinds.bitsFor('KeyZ'), BTN.SPIN_CCW, 'the sword\'s second counter-clockwise key moved from Q to Z');
  assert.equal(keybinds.bitsFor('KeyF'), 0, 'F is Action 2 now, not a steady key');
  assert.equal(keybinds.bitsFor('KeyJ'), 0);
  assert.equal(keybinds.uiActionFor('Tab'), 'scoreboard');
  assert.equal(keybinds.hint('spinCw'), '→ / E');
});

test('a code can drive several actions at once; interface actions keep a key to themselves', () => {
  let changes = 0;
  const off = keybinds.on(() => changes++);
  assert.ok(keybinds.set('brake', 0, 'KeyW'));
  assert.equal(keybinds.bitsFor('KeyW'), BTN.BRAKE | BTN.UP | BTN.JUMP, 'W still moves and jumps');
  assert.equal(keybinds.get('up')[0], 'KeyW');
  assert.deepEqual(keybinds.sharedWith('brake', 'KeyW').map((a) => a.id).sort(), ['jump', 'up']);
  // The same key in a second slot of one action is the same binding, moved.
  assert.ok(keybinds.set('brake', 1, 'KeyW'));
  assert.deepEqual(keybinds.get('brake').filter((c) => c === 'KeyW').length, 1);
  // Chat takes a key whole, and a key given to an action stops opening chat.
  assert.ok(keybinds.set('chat', 0, 'KeyW'));
  assert.equal(keybinds.bitsFor('KeyW'), 0);
  assert.equal(keybinds.uiActionFor('KeyW'), 'chat');
  assert.ok(keybinds.set('up', 0, 'KeyW'));
  assert.equal(keybinds.uiActionFor('KeyW'), null);
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP);
  assert.ok(!keybinds.set('up', 0, 'Escape'), 'Esc is reserved');
  assert.ok(changes >= 1);
  off();
});

test('bindings saved before guns had fire keys hand the mouse buttons over', async () => {
  store.set('combantics.keybinds', JSON.stringify({ spinCw: ['ArrowRight', 'KeyE', 'Mouse0'], spinCcw: ['ArrowLeft', 'KeyQ', 'Mouse2'] }));
  const fresh = await import('../public/js/keybinds.js?old');
  assert.equal(fresh.keybinds.bitsFor('Mouse0'), BTN.FIRE1);
  // (Q was the sword's then; the action keys took it and the sword's counter-clockwise turn went to Z.)
  assert.equal(fresh.keybinds.bitsFor('KeyZ'), BTN.SPIN_CCW);
  assert.deepEqual(fresh.keybinds.get('action4'), ['KeyQ', null, null]);
  // Saved when Space jumped and never changed: Space becomes steady and W jumps. A jump key the player chose stays.
  store.set('combantics.keybinds', JSON.stringify({ fire1: ['Mouse0'], jump: ['Space', null, null], brake: ['ArrowDown', 'KeyF', null] }));
  const moved = (await import('../public/js/keybinds.js?space')).keybinds;
  assert.deepEqual([moved.bitsFor('Space'), moved.bitsFor('KeyW')], [BTN.BRAKE, BTN.UP | BTN.JUMP]);
  assert.deepEqual(moved.get('brake'), ['ArrowDown', null, 'Space'], 'F left the steady key for Action 2');
  store.set('combantics.keybinds', JSON.stringify({ fire1: ['Mouse0'], jump: ['KeyJ', null, null] }));
  const kept = (await import('../public/js/keybinds.js?kept')).keybinds;
  assert.deepEqual([kept.bitsFor('KeyJ'), kept.bitsFor('KeyW')], [BTN.JUMP, BTN.UP]);
  store.delete('combantics.keybinds');
});

test('bindings persist and reset', async () => {
  keybinds.set('jump', 1, 'Mouse1');
  assert.match(store.get('combantics.keybinds'), /Mouse1/);
  keybinds.reset();
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP | BTN.JUMP);
  assert.equal(keybinds.bitsFor('Mouse1'), 0);
  assert.equal(store.has('combantics.keybinds'), true);
});

// ---- the action keys ----------------------------------------------------------------------------------------

const { PARTS } = await import('../shared/parts/index.js');
const metas = (...ids) => ids.map((id) => PARTS[id].meta);
// Every code bound anywhere, and the actions on it: no code may be on two actions unless the defaults put it there
// (W moves up and jumps).
function clashes(kb) {
  const on = new Map();
  for (const a of kb.actions) for (const c of kb.get(a.id)) if (c) on.set(c, [...(on.get(c) || []), a.id]);
  return [...on].filter(([c, ids]) => ids.length > 1 && c !== 'KeyW');
}

test('bindings from before the action keys: the module keys give way to Shift, F, V, Q and N, nothing doubled', async () => {
  // Version 2 as it came: one key per module family, Q a sword key, F a third steady key.
  const v2 = {
    up: ['KeyW', null, null], left: ['KeyA', null, null], down: ['KeyS', null, null], right: ['KeyD', null, null], jump: ['KeyW', null, null],
    dash: ['ShiftLeft', 'ShiftRight', null], shield: ['KeyC', null, null], repair: ['KeyV', null, null], reload: ['KeyR', null, null],
    grapple: ['KeyG', null, null], brace: ['KeyT', null, null], magnet: ['KeyB', null, null], burn: ['KeyH', null, null],
    fire1: ['Mouse0', null, null], fire2: ['Mouse2', null, null], spinCw: ['ArrowRight', 'KeyE', null], spinCcw: ['ArrowLeft', 'KeyQ', null],
    brake: ['Space', 'ArrowDown', 'KeyF'], overclock: ['KeyX', null, null], chat: ['Enter', null, null], scoreboard: ['Tab', null, null], _v: 2,
  };
  store.set('combantics.keybinds', JSON.stringify(v2));
  const kb = (await import('../public/js/keybinds.js?v2')).keybinds;
  assert.deepEqual(['action1', 'action2', 'action3', 'action4', 'cycleActions'].map((id) => kb.get(id).filter(Boolean)),
    [['ShiftLeft', 'ShiftRight'], ['KeyF'], ['KeyV'], ['KeyQ'], ['KeyN']]);
  assert.deepEqual(kb.get('spinCcw'), ['ArrowLeft', 'KeyZ', null]);
  assert.deepEqual(kb.get('brake'), ['Space', 'ArrowDown', null]);
  assert.deepEqual(clashes(kb), []);
  assert.equal(kb.bitsFor('KeyC'), 0, 'the old shield key drives nothing');

  // A player who had put F on jump, N on chat and the dash on a mouse button: they keep those, and Action 2 takes
  // the first of their old module keys still free (the mouse button); the cycle key is left unbound.
  store.set('combantics.keybinds', JSON.stringify({ ...v2, jump: ['KeyF', null, null], chat: ['KeyN', null, null], dash: ['Mouse3', null, null] }));
  const own = (await import('../public/js/keybinds.js?own')).keybinds;
  assert.deepEqual(own.get('jump'), ['KeyF', null, null]);
  assert.deepEqual(own.get('chat'), ['KeyN', null, null]);
  assert.deepEqual(own.get('action1').filter(Boolean), ['ShiftLeft', 'ShiftRight']);
  assert.deepEqual(own.get('action2').filter(Boolean), ['Mouse3']);
  assert.deepEqual(own.get('cycleActions').filter(Boolean), []);
  for (const id of ['action1', 'action2', 'action3', 'action4']) assert.ok(own.get(id).some(Boolean), `${id} has a key`);
  assert.deepEqual(clashes(own), []);
  // Saved by this version: read as it is, not migrated again.
  own.set('action3', 0, 'KeyG');
  const again = (await import('../public/js/keybinds.js?again')).keybinds;
  assert.deepEqual(again.get('action3').filter(Boolean), ['KeyG']);
  assert.deepEqual(again.get('jump'), ['KeyF', null, null]);
  store.delete('combantics.keybinds');
});

test('action keys drive the modules of the mech flown, in slot order; the cycle key turns them, per build', async () => {
  store.delete('combantics.moduleKeys');
  const kb = (await import('../public/js/keybinds.js?fit')).keybinds;
  let changes = 0;
  const off = kb.on(() => changes++);
  kb.fit(metas('shield', 'dash'), 'Brawler');
  assert.ok(changes >= 1, 'listeners hear of it (input, HUD, hangar)');
  assert.deepEqual([kb.bitsFor('ShiftLeft'), kb.bitsFor('KeyF'), kb.bitsFor('KeyV'), kb.bitsFor('KeyQ')], [BTN.SHIELD, BTN.ABILITY, 0, 0]);
  assert.deepEqual([kb.moduleAction(0), kb.moduleAction(1)], ['action1', 'action2']);
  assert.equal(kb.bitsFor('KeyC'), 0, 'not the shield\'s old key');
  // N: each module to the next key, wrapping (two modules: they swap), kept for this build only.
  assert.deepEqual(kb.cycle().actions.map((m) => m && m.index), [1, 0, null, null]);
  assert.deepEqual([kb.bitsFor('ShiftLeft'), kb.bitsFor('KeyF')], [BTN.ABILITY, BTN.SHIELD]);
  assert.deepEqual(JSON.parse(store.get('combantics.moduleKeys')), { v: 1, rot: { Brawler: 1 } });
  kb.fit(metas('shield', 'dash'), 'Sniper');
  assert.equal(kb.bitsFor('ShiftLeft'), BTN.SHIELD, 'another build keeps its own order');
  kb.fit(metas('shield', 'dash'), 'Brawler');
  assert.equal(kb.bitsFor('ShiftLeft'), BTN.ABILITY, 'and this one is remembered');
  assert.deepEqual(kb.assign(metas('shield', 'dash'), 'Brawler'), ['action2', 'action1'], 'what the hangar lists');
  kb.cycle();
  assert.deepEqual(JSON.parse(store.get('combantics.moduleKeys')).rot, {}, 'back to the start is not stored');
  // A passive module takes no key: the magnet behind the Vampire Nanites is on Action 1; one keyed module does not cycle.
  kb.fit(metas('repairVampire', 'magnet'), 'Tank');
  assert.deepEqual([kb.moduleAction(0), kb.moduleAction(1), kb.bitsFor('ShiftLeft'), kb.bitsFor('KeyF')], [null, 'action1', BTN.MAGNET, 0]);
  assert.equal(kb.cycle(), null);
  // Rebinding an action key moves the module with it.
  kb.set('action1', 0, 'KeyM');
  assert.equal(kb.bitsFor('KeyM'), BTN.MAGNET);
  // The cycle key is an interface key: binding it takes the key off a module.
  kb.set('cycleActions', 0, 'KeyM');
  assert.deepEqual([kb.bitsFor('KeyM'), kb.uiActionFor('KeyM')], [0, 'cycleActions']);
  kb.fit([]);
  assert.equal(kb.bitsFor('ShiftLeft'), 0, 'no mech: the action keys drive nothing');
  off();
  kb.reset();
});

test('control options: the sword answers the fire button unless switched off; reset brings it back', async () => {
  assert.equal(keybinds.option('swordMouse'), true, 'on by default');
  let changes = 0;
  const off = keybinds.on(() => changes++);
  keybinds.setOption('swordMouse', false);
  assert.equal(keybinds.option('swordMouse'), false);
  assert.equal(changes, 1);
  const fresh = await import('../public/js/keybinds.js?opts');
  assert.equal(fresh.keybinds.option('swordMouse'), false, 'remembered');
  keybinds.reset();
  assert.equal(keybinds.option('swordMouse'), true);
  off();
});

test('the Spider Monkey jumps with Shift by default, W is up alone, and its modules start at Action 2', () => {
  keybinds.reset();
  const dash = { id: 'dash', slot: 'module', btn: 'ABILITY' };
  keybinds.fit([dash], null, 'spiderLegs');
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP, 'W only moves up');
  assert.equal(keybinds.bitsFor('ShiftLeft'), BTN.JUMP, 'Shift jumps');
  assert.equal(keybinds.bitsFor('Space'), BTN.BRAKE, 'Space still steadies');
  assert.equal(keybinds.moduleAction(0), 'action2', 'the dash moves to Action 2');
  assert.equal(keybinds.bitsFor('KeyF'), BTN.ABILITY);
  assert.deepEqual(keybinds.assign([dash], null, 'spiderLegs'), ['action2']);
  assert.deepEqual(keybinds.get('jump', 'walker'), ['KeyW', null, null], 'other bodies keep W');
  // Another body: back to W, and the dash on Shift.
  keybinds.fit([dash], null, 'walker');
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP | BTN.JUMP);
  assert.equal(keybinds.moduleAction(0), 'action1');
  // A jump key the player chose wins, on the spider too, and the modules keep Action 1.
  keybinds.set('jump', 0, 'KeyJ');
  keybinds.fit([dash], null, 'spiderLegs');
  assert.equal(keybinds.bitsFor('KeyJ'), BTN.JUMP);
  assert.equal(keybinds.bitsFor('ShiftLeft'), BTN.ABILITY);
  assert.equal(keybinds.moduleAction(0), 'action1');
  keybinds.reset(); keybinds.fit([]);
});
