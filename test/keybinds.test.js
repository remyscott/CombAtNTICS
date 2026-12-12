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
  assert.equal(keybinds.bitsFor('ShiftRight'), BTN.ABILITY);
  assert.equal(keybinds.bitsFor('KeyZ'), 0);
  assert.equal(keybinds.uiActionFor('Tab'), 'scoreboard');
  assert.equal(keybinds.hint('spinCw'), '→ / E');
});

test('a code does one thing: binding it elsewhere takes it off the old action', () => {
  let changes = 0;
  const off = keybinds.on(() => changes++);
  assert.ok(keybinds.set('brake', 0, 'KeyW'));
  assert.equal(keybinds.bitsFor('KeyW'), BTN.BRAKE);
  assert.equal(keybinds.get('up')[0], null);
  assert.ok(!keybinds.set('up', 0, 'Escape'), 'Esc is reserved');
  assert.ok(changes >= 1);
  off();
});

test('bindings saved before guns had fire keys hand the mouse buttons over', async () => {
  store.set('combantics.keybinds', JSON.stringify({ spinCw: ['ArrowRight', 'KeyE', 'Mouse0'], spinCcw: ['ArrowLeft', 'KeyQ', 'Mouse2'] }));
  const fresh = await import('../public/js/keybinds.js?old');
  assert.equal(fresh.keybinds.bitsFor('Mouse0'), BTN.FIRE1);
  assert.equal(fresh.keybinds.bitsFor('KeyQ'), BTN.SPIN_CCW);
  // Saved when Space jumped and never changed: Space becomes steady and W jumps. A jump key the player chose stays.
  store.set('combantics.keybinds', JSON.stringify({ fire1: ['Mouse0'], jump: ['Space', null, null], brake: ['ArrowDown', 'KeyF', null] }));
  const moved = (await import('../public/js/keybinds.js?space')).keybinds;
  assert.deepEqual([moved.bitsFor('Space'), moved.bitsFor('KeyW'), moved.bitsFor('KeyF')], [BTN.BRAKE, BTN.UP | BTN.JUMP, BTN.BRAKE]);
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
