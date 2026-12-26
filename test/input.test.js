// Keys to button bits (public/js/input.js): a tap too quick for the frame rate, and one passed over in a backlog on the
// server (Game.tick), are still presses.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BTN } from '../shared/constants.js';

// The browser's own modules import '/shared/...', as the server serves it.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx) });

test('a key struck and let go between two ticks is down for one of them', async () => {
  const heard = {}, on = { addEventListener: (type, fn) => { (heard[type] ||= []).push(fn); }, removeEventListener() {} };
  const was = { window: globalThis.window, document: globalThis.document, w: globalThis.innerWidth, h: globalThis.innerHeight };
  globalThis.window = on; globalThis.document = { ...on, activeElement: null, hidden: false }; globalThis.innerWidth = 800; globalThis.innerHeight = 600;
  try {
    const { captureInput } = await import('../public/js/input.js');
    const key = (type, code) => { for (const fn of heard[type]) fn({ code, preventDefault() {} }); };
    const input = captureInput(on);
    key('keydown', 'KeyS'); key('keyup', 'KeyS');
    assert.equal(input.buttons & BTN.DOWN, 0, 'it is up now');
    assert.deepEqual([input.take() & BTN.DOWN, input.take() & BTN.DOWN], [BTN.DOWN, 0], 'but the tap is seen, once');
    key('keydown', 'KeyS');
    assert.deepEqual([input.take() & BTN.DOWN, input.take() & BTN.DOWN], [BTN.DOWN, BTN.DOWN], 'held, it stays down');
    key('keydown', 'KeyS');   // (the keyboard's own repeat)
    key('keyup', 'KeyS');
    assert.equal(input.take() & BTN.DOWN, 0, 'and let go it is up at once');
    key('keydown', 'KeyS'); for (const fn of heard.blur) fn();
    assert.equal(input.take(), 0, 'nothing is left over when the window loses focus');
  } finally { globalThis.window = was.window; globalThis.document = was.document; globalThis.innerWidth = was.w; globalThis.innerHeight = was.h; }
});

test('a key let go in the chat box, or while Command is down, does not stay held', async () => {
  // Listeners with how they were added: the chat box stops its keys on the way back up, so only a capturing one hears them.
  const heard = [], on = { addEventListener: (type, fn, opts) => { heard.push({ type, fn, capture: opts === true || !!opts?.capture }); }, removeEventListener() {} };
  const was = { window: globalThis.window, document: globalThis.document, w: globalThis.innerWidth, h: globalThis.innerHeight };
  const page = { ...on, activeElement: null, hidden: false };
  globalThis.window = on; globalThis.document = page; globalThis.innerWidth = 800; globalThis.innerHeight = 600;
  try {
    const { captureInput } = await import('../public/js/input.js');
    const fire = (type, e, stopped = false) => { for (const l of heard) if (l.type === type && (l.capture || !stopped)) l.fn({ preventDefault() {}, ...e }); };
    const input = captureInput(on);
    fire('keydown', { code: 'KeyD' });
    assert.equal(input.take() & BTN.RIGHT, BTN.RIGHT);
    page.activeElement = { tagName: 'INPUT' };   // Enter: the chat box has the focus
    fire('keyup', { code: 'KeyD' }, true);
    assert.equal(input.take(), 0, 'let go while typing');
    page.activeElement = null;
    fire('keydown', { code: 'KeyD' });
    fire('keyup', { code: 'MetaLeft', key: 'Meta' });
    input.take();
    assert.equal(input.take(), 0, 'macOS never says a key was let go while Command was down');
  } finally { globalThis.window = was.window; globalThis.document = was.document; globalThis.innerWidth = was.w; globalThis.innerHeight = was.h; }
});

test('the server draining a backlog keeps the presses of the inputs it passes over', async () => {
  const { Game } = await import('../src/game/game.js');
  const mech = { prev: 0 }, seen = [];
  const p = { pid: 1, bot: false, mech, inputs: [0, BTN.DOWN, 0, 0, 0, 0, 0].map((buttons, i) => ({ seq: i + 1, buttons, aimX: 1, aimY: 0 })), input: null };
  const game = Object.assign(Object.create(Game.prototype), {
    runEmpty: true, map: {}, players: new Map([[1, p]]), _balanceBots() {}, _stockCrates() {}, _flush() {}, _saveStats() {},
    sim: { tick: 1, step() { seen.push(mech.input.buttons); mech.prev = mech.input.buttons; } },
  });
  for (let i = 0; i < 4; i++) game.tick();
  assert.equal(seen.filter((b) => b & BTN.DOWN).length, 1);
  // ...and when the press itself is the one passed over
  p.inputs = [BTN.DOWN, 0, 0, 0, 0].map((buttons, i) => ({ seq: i + 9, buttons, aimX: 1, aimY: 0 })); seen.length = 0; mech.prev = 0;
  game.tick(); game.tick();
  assert.deepEqual(seen.map((b) => b & BTN.DOWN), [BTN.DOWN, 0]);
});

test('a hiccup does not leave the controls lagging: inputs still queued two seconds on are passed over, down to one', async () => {
  const { Game } = await import('../src/game/game.js');
  const mech = { prev: 0 }, p = { pid: 1, bot: false, mech, inputs: [], input: null };
  const game = Object.assign(Object.create(Game.prototype), {
    runEmpty: true, map: {}, players: new Map([[1, p]]), _balanceBots() {}, _stockCrates() {}, _flush() {}, _saveStats() {}, _saveWeapons() {}, _aliveSecond() {},
    sim: { tick: 0, step() { this.tick++; } },
  });
  let seq = 0;
  const send = () => p.inputs.push({ seq: ++seq, buttons: 0, aimX: 1, aimY: 0 });
  for (let i = 0; i < 3; i++) send();
  for (let i = 0; i < 480; i++) { send(); game.tick(); }
  assert.equal(p.inputs.length, 1);
  // One that jitter needs (the queue runs dry now and then) is left alone.
  p.inputs = []; const ack = p.ack; seq = ack;
  for (let i = 0; i < 480; i++) { if (i % 4 === 0) for (let k = 0; k < 4; k++) send(); const was = p.ack; game.tick(); assert.equal(p.ack, was + 1); }
});

test('a tap in a burst past the full queue still reaches the mech', async () => {
  const { Game } = await import('../src/game/game.js');
  const { encodeInput } = await import('../shared/protocol.js');
  const p = { inputs: [] };
  for (let i = 1; i <= 20; i++) Game.prototype._onInput(p, Buffer.from(encodeInput(i, i === 14 ? BTN.DOWN : 0, 1, 0)));
  assert.equal(p.inputs.length, 8);
  assert.equal(p.inputs.at(-1).seq, 20);
  assert.ok(p.inputs.some((x) => x.buttons & BTN.DOWN));
});
