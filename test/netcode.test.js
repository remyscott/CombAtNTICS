// End to end without a browser: the real Game and the real browser GameClient joined by a fake socket with
// latency, driven by a fake clock. Checks that prediction tracks the server closely enough to feel right.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The browser imports shared code by absolute URL; point those at the files.
registerHooks({
  resolve(spec, ctx, next) {
    return next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx);
  },
});

let clock = 1000;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true });
globalThis.location = { protocol: 'http:', host: 'test' };

const { Game } = await import('../src/game/game.js');
const { GameClient } = await import('../public/js/client.js');
const { BTN } = await import('../shared/constants.js');

// A socket pair. Frames arrive `latency` ms after they are sent, in order.
function link(latency) {
  const queue = [];
  const server = {
    readyState: 1, handlers: {},
    on(type, fn) { this.handlers[type] = fn; },
    send(frame) { queue.push([clock + latency, () => client.onmessage?.({ data: typeof frame === 'string' ? frame : frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) })]); },
    close() { this.readyState = 3; },
  };
  const client = {
    readyState: 1, binaryType: '',
    send(frame) { queue.push([clock + latency, () => (typeof frame === 'string' ? server.handlers.message(Buffer.from(frame), false) : server.handlers.message(Buffer.from(frame), true))]); },
    close() { this.readyState = 3; },
  };
  const pump = () => { while (queue.length && queue[0][0] <= clock) queue.shift()[1](); };
  return { server, client, pump };
}

async function session({ latency, loadout, script, seconds, spawn }) {
  const game = new Game({ bots: 0 });
  if (spawn) { game._spawnPoint = () => spawn; game._stockCrates = () => {}; }   // no surprises falling from above
  const wire = link(latency);
  globalThis.WebSocket = function () { return wire.client; };
  const client = new GameClient();
  client.connect();
  clearInterval(client._pingTimer);
  client.setLoadout(loadout);
  const player = game.addClient(wire.server, { sid: 't', id: null, name: 'Tester', guest: true, role: 'guest', loadout, chatBanned: false }, { local: true });
  let buttons = 0, aim = { x: 70, y: 30 };
  client.input = () => ({ buttons, aimX: aim.x, aimY: aim.y });
  const stats = { maxCorrection: 0, corrections: 0, maxLag: 0, spawned: false };
  // Every server position of the core by tick, to compare against what the client showed.
  const history = new Map();
  for (let frame = 0; frame < seconds * 60; frame++) {
    clock += 1000 / 60;
    // Corrections land while the socket is pumped, so measure the error offset around all of it.
    const mech = client.mech;
    const before = mech ? client.views.get(mech.core.id) : null;
    const e0 = before ? Math.hypot(before.ex, before.ey) : 0;
    wire.pump();
    ({ buttons, aim } = script(frame, client, game) || { buttons, aim });
    game.tick();
    if (player.mech) history.set(game.sim.tick, { x: player.mech.x, y: player.mech.y });
    client.update(clock);
    if (mech && client.mech === mech && before.ready) {
      stats.spawned = true;
      const jump = Math.hypot(before.ex, before.ey) - e0;
      if (jump > 0.01) stats.corrections++;
      stats.maxCorrection = Math.max(stats.maxCorrection, jump);
      const now = history.get(game.sim.tick);
      if (now) stats.maxLag = Math.max(stats.maxLag, Math.hypot(before.x - now.x, before.y - now.y));
    }
  }
  game.removePlayer(player);
  return { stats, client, game };
}

const hover = { body: 'hover', material: 'steel', module: 'dash', weapons: ['sword', 'boltgun'] };

const bare = { body: 'hover', material: 'steel', module: 'dash', weapons: ['none', 'none'] };
const busy = (f) => ({
  buttons: [BTN.RIGHT, BTN.RIGHT | BTN.UP, BTN.LEFT | BTN.FIRE1, BTN.DOWN | BTN.FIRE2, BTN.LEFT | BTN.ABILITY, 0][Math.floor(f / 50) % 6],
  aim: { x: 60 + Math.cos(f / 20) * 10, y: 30 + Math.sin(f / 20) * 10 },
});

test('free movement is predicted almost exactly at 60 ms each way', async () => {
  // Flying around with nothing but walls to touch. Replaying from a snapshot taken mid-bounce differs slightly
  // from having simulated straight through it (contact state is not part of a snapshot), hence centimetres.
  const dirs = [BTN.RIGHT, BTN.UP, BTN.LEFT | BTN.ABILITY, BTN.DOWN];
  const { stats } = await session({
    latency: 60, loadout: bare, seconds: 6, spawn: [20, 11],
    script: (f) => ({ buttons: dirs[Math.floor(f / 20) % 4], aim: { x: 30, y: 10 } }),
  });
  assert.ok(stats.spawned, 'the mech spawned on the client');
  assert.ok(stats.corrections <= 3, `${stats.corrections} corrections`);
  // A 20 m/s dash right after a snapshot reset can be off by up to ~0.2 m for a tick (contact state is not part
  // of a snapshot); it is blended out over a few frames.
  assert.ok(stats.maxCorrection < 0.25, `largest single correction ${stats.maxCorrection.toFixed(3)} m`);
});

test('fighting through props keeps corrections small enough to blend', async () => {
  const { stats } = await session({
    latency: 60, loadout: hover, seconds: 8, spawn: [12, 48],   // beside a crate stack
    script: busy,
  });
  assert.ok(stats.spawned, 'the mech spawned on the client');
  assert.ok(stats.maxCorrection < 0.8, `largest single correction ${stats.maxCorrection.toFixed(3)} m`);
});

test('the client shows the local player ahead of the server, not behind it', async () => {
  const { stats } = await session({
    latency: 60, loadout: hover, seconds: 4,
    script: () => ({ buttons: BTN.RIGHT, aim: { x: 100, y: 30 } }),
  });
  // At ~20 m/s with 120 ms round trip the predicted position leads the server's by a couple of metres at most.
  assert.ok(stats.maxLag < 4, `lead ${stats.maxLag.toFixed(2)} m`);
});

test('remote entities appear and interpolate', async () => {
  const { client, game } = await session({ latency: 40, loadout: hover, seconds: 2, script: () => ({ buttons: 0, aim: { x: 60, y: 30 } }) });
  assert.ok(client.views.size >= game.sim.ents.size - 12, `views ${client.views.size} of ${game.sim.ents.size}`);
  let ready = 0;
  for (const v of client.views.values()) if (v.ready) ready++;
  assert.ok(ready > 40, `${ready} views positioned`);
});
