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
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP);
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
  store.delete('combantics.keybinds');
});

test('bindings persist and reset', async () => {
  keybinds.set('jump', 1, 'Mouse1');
  assert.match(store.get('combantics.keybinds'), /Mouse1/);
  keybinds.reset();
  assert.equal(keybinds.bitsFor('KeyW'), BTN.UP);
  assert.equal(keybinds.bitsFor('Mouse1'), 0);
  assert.equal(store.has('combantics.keybinds'), true);
});
