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

async function session({ latency, loadout, script, seconds, spawn, hold, options = {} }) {
  const game = new Game({ bots: 0, ...options });
  if (typeof spawn === 'function') spawn = spawn(game);
  if (spawn) { game._spawnPoint = () => spawn; game._stockCrates = () => {}; }   // no surprises falling from above
  const wire = link(latency);
  // Every JSON frame the server sends, for checks on the wire format.
  const sent = [], rawSend = wire.server.send;
  wire.server.send = function (frame) { if (typeof frame === 'string') sent.push(JSON.parse(frame)); return rawSend.call(this, frame); };
  globalThis.WebSocket = function () { return wire.client; };
  const client = new GameClient();
  client.connect();
  clearInterval(client._pingTimer);
  client.setLoadout(loadout);
  const player = game.addClient(wire.server, { sid: 't', id: null, name: 'Tester', guest: true, role: 'guest', loadout, chatBanned: false }, { local: true });
  player.points = 15;   // a pilot at the top level: the build the browser is about to send is taken whole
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
    if (!hold?.(frame)) wire.pump();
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
  return { stats, client, game, sent };
}

// A blade on its own keys and a gun on the second mouse button (its rounds are server-only entities).
const hover = { body: 'hover', material: 'steel', modules: ['dash'], weapons: ['sword', 'gun'] };

const bare = { body: 'hover', material: 'steel', modules: ['dash'], weapons: ['none', 'none'] };
const busy = (f) => ({
  buttons: [BTN.RIGHT | BTN.SPIN_CW, BTN.RIGHT | BTN.UP | BTN.SPIN_CW, BTN.LEFT | BTN.FIRE1, BTN.DOWN | BTN.FIRE2, BTN.LEFT | BTN.ABILITY, BTN.RELOAD][Math.floor(f / 50) % 6],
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
    latency: 60, loadout: hover, seconds: 8, spawn: [16, 70],   // on the floor beside the crate stack at x 10..13.2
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

test('a backlog of snapshots costs one replay, not one each (no death spiral after a hitch)', async () => {
  // The socket is held for half a second (a stalled tab, a GC pause), then everything it held arrives at once.
  const HELD = [200, 230];
  let steps = 0, worst = 0, snapsInBurst = 0, counting = false, hooked = false;
  await session({
    latency: 60, loadout: bare, seconds: 5, spawn: [20, 11],
    hold: (f) => f >= HELD[0] && f < HELD[1],
    script: (f, client) => {
      if (!hooked && client.sim) {
        hooked = true;
        const step = client.sim.step.bind(client.sim), snap = client._onSnapshot.bind(client);
        client.sim.step = (...a) => { steps++; return step(...a); };
        client._onSnapshot = (s) => { if (counting) snapsInBurst++; return snap(s); };
      }
      // Each frame's sim steps are what the frame before cost (pump, then update): measure the frame after.
      if (f > 60) worst = Math.max(worst, steps);
      steps = 0;
      counting = f === HELD[1] - 1;
    },
  });
  assert.ok(snapsInBurst >= 5, `${snapsInBurst} snapshots arrived together`);
  // One replay of the unacked inputs (at most MAX_PENDING) plus at most 6 catch-up ticks, never one per snapshot.
  assert.ok(worst <= 90 + 6, `${worst} sim steps in one frame`);
});

test('a long replay is spread over frames instead of stalling one (REPLAY_BUDGET_MS)', async () => {
  // As above, but every client sim step now costs 1 ms of the frame's clock, so the budget is felt.
  const HELD = [200, 230];
  let steps = 0, worst = 0, cost = 0, hooked = false, spread = 0, behindLate = 0;
  const now = performance.now;
  performance.now = () => clock + cost;
  try {
    const { stats } = await session({
      latency: 60, loadout: bare, seconds: 5, spawn: [20, 11],
      hold: (f) => f >= HELD[0] && f < HELD[1],
      script: (f, c) => {
        if (!hooked && c.sim) {
          hooked = true;
          const step = c.sim.step.bind(c.sim);
          c.sim.step = (...a) => { steps++; cost += 1; return step(...a); };
        }
        if (f > 60) worst = Math.max(worst, steps);
        if (f > HELD[1] && c._replay && c._replay.i > 0) spread++;   // a replay left unfinished for the next frame
        // A second after the burst the local sim is up to date again: the newest inputs have been stepped.
        if (f > HELD[1] + 60) behindLate = Math.max(behindLate, c._seq - c._stepped);
        steps = 0; cost = 0;
      },
    });
    assert.ok(stats.spawned, 'the mech spawned on the client');
    // At most 10 ms of replay (one input past it), or catch-up ticks within SIM_BUDGET_MS: never the whole backlog
    // (some 35 inputs here) at once.
    assert.ok(worst <= 13, `${worst} sim steps in one frame`);
    assert.ok(spread > 0, 'the backlog was replayed over more than one frame');
    assert.ok(behindLate <= 3, `the local sim caught up afterwards (${behindLate} inputs behind at worst)`);
  } finally { performance.now = now; }
});

test('a dead player with the menu open is not respawned until they close it', async () => {
  const game = new Game({ bots: 0 });
  const wire = link(0);
  const player = game.addClient(wire.server, { sid: 'h', id: null, name: 'Holder', guest: true, role: 'guest', loadout: bare, chatBanned: false }, { local: true });
  const run = (n) => { for (let i = 0; i < n; i++) { clock += 1000 / 60; game.tick(); wire.pump(); } };
  run(60);
  assert.ok(player.mech, 'spawned');
  wire.server.handlers.message(Buffer.from(JSON.stringify({ t: 'hold', on: true })), false);
  player.mech.invuln = 0;   // past spawn protection
  game.sim.damage(player.mech.core, player.mech.hp + 1, 0);
  run(60 * 6);
  assert.ok(!player.mech, 'still out after six seconds');   // (never assert.equal on a mech: the failure message walks the whole world)
  wire.server.handlers.message(Buffer.from(JSON.stringify({ t: 'hold', on: false })), false);
  run(5);
  assert.ok(player.mech, 'back in as soon as the menu closes');
  game.removePlayer(player);
});

test('on the Drift a tap of down drops through one deck after another, as predicted at 60 ms each way', async () => {
  let rungs = null;
  const at = [], feet = (m) => Math.max(...m.drop.hull.map((h) => h.ent.body.getPosition().y));
  const { stats, client } = await session({
    latency: 60, seconds: 7, loadout: { ...bare, body: 'walker' }, options: { mapId: 'drift', startedAt: null },   // (the seed's own strip, every run: on some a thing stands on the ladder)
    // the top of a ladder of three decks with nothing but air between them
    spawn: (game) => {
      const runs = game.sim.decks.runs, mid = (game.map.bounds.x0 + game.map.bounds.x1) / 2;
      const next = (r) => runs.find((q) => q.top === r.top + 4.5 && q.x0 <= r.x0 + 1 && q.x1 >= r.x1 - 1);
      const clear = (r) => { const x = (r.x0 + r.x1) / 2; return !game.sim.raycast(x, r.top - 2.5, x, r.top - 0.1) && !game.sim.raycast(x, r.top + 1.1, x, r.top + 4.4); };
      rungs = runs.map((r) => [r, next(r), next(r) && next(next(r))]).filter((l) => l[2] && clear(l[0]) && clear(l[1])).sort((a, b) => Math.abs(a[0].x0 - mid) - Math.abs(b[0].x0 - mid))[0];
      return [(rungs[0].x0 + rungs[0].x1) / 2, rungs[0].top - 1.4];
    },
    script: (f, c, g) => {
      const m = [...g.players.values()][0].mech;
      if (m && c.mech && [179, 279, 399].includes(f)) at.push([feet(m), feet(c.mech)]);
      return { buttons: f === 180 || f === 280 ? BTN.DOWN : 0, aim: { x: m ? m.x + 5 : 0, y: m ? m.y : 0 } };
    },
  });
  assert.ok(stats.spawned);
  at.forEach(([server, mine], i) => {
    assert.ok(Math.abs(rungs[i].top - server) < 0.3, `after ${i} taps the server has it at ${server}, the deck is at ${rungs[i].top}`);
    assert.ok(Math.abs(server - mine) < 0.05, `and the browser at ${mine}`);
  });
  assert.equal(at.length, 3);
  assert.ok(stats.maxCorrection < 0.25, `largest single correction ${stats.maxCorrection.toFixed(3)} m`);
  assert.ok(client.mech);
});

test('remote entities appear and interpolate', async () => {
  // Firing the gun the whole time, so rounds (server-only entities) come and go and their hits make events.
  const { client, game, sent } = await session({ latency: 40, loadout: hover, seconds: 2, spawn: [16, 70], script: () => ({ buttons: BTN.FIRE2, aim: { x: -3, y: 0.5 } }) });
  // Entity and event batches say which server tick they belong to (the browser lines rounds up with their hits).
  const batches = sent.filter((m) => m.t === 'tick');
  assert.ok(batches.some((m) => m.add) && batches.some((m) => m.ev));
  for (const m of batches) assert.ok(Number.isInteger(m.tick) && m.tick > 0 && m.tick <= game.sim.tick, 'a batch without a tick');
  for (let i = 1; i < batches.length; i++) assert.ok(batches[i].tick > batches[i - 1].tick, 'one batch a tick, in order');
  const kinds = sent.find((m) => m.t === 'welcome').kinds;
  const rounds = batches.flatMap((m) => m.add || []).filter((rec) => kinds[rec[1]] === 'bullet');
  assert.ok(rounds.length >= 3, `${rounds.length} rounds were announced`);
  const late = batches.flatMap((m) => m.ev || []).filter((e) => e.late);
  assert.ok(late.length > 0, 'what the rounds hit is marked late');
  assert.ok(client.views.size >= game.sim.ents.size - 12, `views ${client.views.size} of ${game.sim.ents.size}`);
  let ready = 0;
  for (const v of client.views.values()) if (v.ready) ready++;
  assert.ok(ready > 40, `${ready} views positioned`);
});

test('moving platforms are drawn on the same timeline as my own mech', async () => {
  // My mech is drawn from snapshots INTERP_TICKS in the past; a platform it rides must be drawn at that same
  // moment, or the mech is seen to float off it or sink into it.
  const platforms = new Map();   // server tick -> [{ id, x, y }]
  let worst = 0, samples = 0, drawnAt = null;
  await session({
    latency: 60, loadout: bare, seconds: 4, spawn: [16, 70],
    script: (f, client, game) => {
      const list = [];
      for (const e of game.sim.ents.values()) if (e.kind.name === 'platform') { const p = e.body.getPosition(); list.push({ id: e.id, x: p.x, y: p.y }); }
      platforms.set(game.sim.tick, list);
      // The views now are what the last update drew, at the render tick it used.
      const rt = drawnAt;
      drawnAt = client._tickOffset == null ? null : (clock / 1000) * 60 + client._tickOffset - 6;
      if (f < 60 || rt == null) return;
      const a = platforms.get(Math.floor(rt)), b = platforms.get(Math.floor(rt) + 1);
      if (!a || !b) return;
      const k = rt - Math.floor(rt);
      for (let i = 0; i < a.length; i++) {
        const view = client.views.get(a[i].id);
        if (!view?.ready) continue;
        const x = a[i].x + (b[i].x - a[i].x) * k, y = a[i].y + (b[i].y - a[i].y) * k;
        worst = Math.max(worst, Math.hypot(view.x - x, view.y - y));
        samples++;
      }
    },
  });
  assert.ok(samples > 100, `${samples} samples`);
  assert.ok(worst < 0.05, `platform drawn ${worst.toFixed(3)} m from where it was when my mech is drawn`);
});

test('a round that kills marks the kill, and the mech it removes, late', async () => {
  const { Sim } = await import('../shared/sim/sim.js');
  const { Mech } = await import('../shared/sim/mech.js');
  const { MAPS, DEFAULT_MAP } = await import('../shared/maps.js');
  const { normalizeLoadout } = await import('../shared/parts/index.js');
  const sim = new Sim({ map: MAPS[DEFAULT_MAP] });
  const victim = new Mech(sim, 1, normalizeLoadout(bare), 20, 11);
  const ids = victim.ids;
  victim.hp = 1;
  sim.spawn('bullet', { x: 17, y: 11, vx: 60, owner: 2 });
  for (let i = 0; i < 30 && victim.alive; i++) sim.step();
  const kill = sim.events.find((e) => e.t === 'kill');
  assert.ok(kill, 'the round killed it');
  assert.ok(kill.late, 'the kill waits for the round to be seen to land');
  for (const id of ids) assert.ok(sim.lateGone.includes(id), `piece ${id} is held until then`);
  assert.ok(sim.goneBy.some(([id, pid]) => id === ids[0] && pid === 2), 'and the killer is named');
});

test('my own death is shown when the past I am drawn in reaches it, not when the message arrives', async () => {
  let killTick = null, coreId = null, deathRt = null, goneRt = null, sawCoreAfterArrival = false;
  await session({
    latency: 40, loadout: bare, seconds: 4, spawn: [20, 11],
    script: (f, client, game) => {
      const player = [...game.players.values()][0];
      if (f === 0) client.on('death', () => { deathRt = client._rt(); });
      if (f === 150 && player.mech) { coreId = player.mech.core.id; game.sim.killMech(player.mech, 0, 'command'); killTick = game.sim.tick + 1; }
      if (killTick != null && goneRt == null) {
        const rt = client._rt();
        if (!client.views.has(coreId)) goneRt = rt;
        else if (rt > killTick - 4) sawCoreAfterArrival = true;   // the message is in (40 ms), the past is not there yet
      }
    },
  });
  assert.ok(killTick != null && deathRt != null && goneRt != null, 'it died and the client saw it');
  assert.ok(sawCoreAfterArrival, 'the mech stays on screen after the removal arrives');
  assert.ok(deathRt >= killTick && deathRt < killTick + 2, `death shown ${(deathRt - killTick).toFixed(2)} ticks from when it happened`);
  assert.ok(goneRt >= killTick, `mech removed ${(goneRt - killTick).toFixed(2)} ticks from when it died`);
});

test('another mech is drawn at the same server moment as mine, so melee is seen as it is judged', async () => {
  // Both mechs moving fast and changing direction. What the server has between the two cores at a tick must be what
  // the browser draws between them: one drawn in the past and the other run ahead would be metres apart.
  const rel = new Map();   // server tick -> other core minus mine
  let other = null, worst = 0, samples = 0, drawnAt = null, ids = null;
  await session({
    latency: 60, loadout: bare, seconds: 6, spawn: [20, 11],
    script: (f, client, game) => {
      if (f === 0) {
        game._spawnPoint = () => [34, 11];
        other = game.addClient(link(0).server, { sid: 'o', id: null, name: 'Other', guest: true, role: 'guest', loadout: bare, chatBanned: false }, { local: true });
      }
      const mine = client.me && game.sim.mechs.get(client.me.pid);
      if (other?.mech && mine) {
        other.mech.core.body.setLinearVelocity({ x: Math.sin(f / 25) > 0 ? 12 : -12, y: 0 });
        const a = mine.core.body.getPosition(), b = other.mech.core.body.getPosition();
        rel.set(game.sim.tick, { x: b.x - a.x, y: b.y - a.y });
        ids = [mine.core.id, other.mech.core.id];
      }
      const rt = drawnAt;
      drawnAt = client._tickOffset == null ? null : (clock / 1000) * 60 + client._tickOffset - 6;
      if (f > 120 && rt != null && ids) {
        const p = rel.get(Math.floor(rt)), q = rel.get(Math.floor(rt) + 1), va = client.views.get(ids[0]), vb = client.views.get(ids[1]);
        if (p && q && va?.ready && vb?.ready) {
          const k = rt - Math.floor(rt), x = p.x + (q.x - p.x) * k, y = p.y + (q.y - p.y) * k;
          worst = Math.max(worst, Math.hypot(vb.x - va.x - x, vb.y - va.y - y));
          samples++;
        }
      }
      return { buttons: Math.sin(f / 40) > 0 ? BTN.RIGHT : BTN.LEFT, aim: { x: 30, y: 10 } };
    },
  });
  assert.ok(samples > 100, `${samples} samples`);
  assert.ok(worst < 0.3, `the other mech was drawn ${worst.toFixed(2)} m from where the server had it against mine`);
});

test('my hull bar, my own mech and another pilot\'s have the hull of their level', async () => {
  let seen = null, other = null;
  await session({
    latency: 60, loadout: { ...bare, modules: [] }, seconds: 2,
    script(frame, client, game) {
      if (frame === 0) {
        const ws = { readyState: 1, on() {}, send() {}, close() {} };
        other = game.addClient(ws, { sid: 'o', id: null, name: 'Other', guest: true, role: 'guest', loadout: bare, chatBanned: false }, { local: true });
        other.points = 8;
      }
      if (client.mech && other.mech && client.remote.get(other.pid)) {
        const mine = game.sim.mechs.get(client.me.pid), theirs = client.remote.get(other.pid);
        seen = { maxHp: client.hud.maxHp, hp: client.hud.hp, mech: client.mech.maxHp, server: mine.maxHp, theirs: theirs.maxHp, known: client.mechs.get(other.pid).maxHp, theirServer: other.mech.maxHp };
      }
      return { buttons: 0, aim: { x: 60, y: 30 } };
    },
  });
  assert.deepEqual(seen, { maxHp: 204, hp: 204, mech: 204, server: 204, theirs: 148, known: 148, theirServer: 148 });
});

test('on the Drift a blast digs the browser\'s ground as it does the server\'s, and a browser that joins later gets it too', async () => {
  const { TRAIL, PLAY, N, ROCK, pass } = await import('../shared/drift.js');
  const { CELL } = await import('../shared/cavern.js');
  const pts = (map) => JSON.stringify(map.solids.map((s) => s.pts));
  // a level stretch of road with rock four deep under it, in the play area
  const floorAt = (map, from) => {
    const st = map.drift.strip, ok = (c) => { const f = st.floorAt(c); return [0, 1, 2, 3].every((d) => st.cell(c, f + d) === ROCK) && pass(st.cell(c, f - 1)); };
    let x = (map.drift.k0 + TRAIL + from) * N;
    while (![x - 2, x - 1, x, x + 1, x + 2].every(ok)) x++;
    assert.ok(x < (map.drift.k0 + TRAIL + PLAY) * N - 2, 'no floor to dig in the play area');
    return [(x + 0.5) * CELL, st.floorAt(x) * CELL];
  };
  let late = null, digs = 0, was = null;
  const { client, game } = await session({
    latency: 60, loadout: bare, seconds: 4, options: { mapId: 'drift', startedAt: null },   // (the seed's own strip, every run)
    script: (f, c, g) => {
      if (f === 0) c.on('dig', () => { digs++; assert.equal(pts(c.map), pts(g.map), 'the map was not up to date when the event fired'); });
      if (f === 60) { was = pts(g.map); const [x, y] = floorAt(g.map, 3); g.sim.explode(x, y, 4.6, 50, 16); }
      if (f === 120) {
        const wire = link(60);
        globalThis.WebSocket = function () { return wire.client; };
        const lc = new GameClient();
        lc.connect();
        clearInterval(lc._pingTimer);
        late = { wire, client: lc, player: g.addClient(wire.server, { sid: 'l', id: null, name: 'Late', guest: true, role: 'guest', loadout: bare, chatBanned: false }, { local: true }) };
      }
      if (f === 150) { const [x, y] = floorAt(g.map, 5); g.sim.explode(x, y, 6, 130, 14); g.sim.explode(x + 2, y + 1, 3, 40, 8); }
      late?.wire.pump();
      return { buttons: 0, aim: { x: 0, y: 0 } };
    },
  });
  assert.notEqual(pts(game.map), was, 'nothing was dug');
  assert.equal(digs, 2, `${digs} dig messages`);
  assert.equal(pts(client.map), pts(game.map), 'the browser\'s ground is not the server\'s');
  assert.equal(pts(late.client.map), pts(game.map), 'the late joiner\'s ground is not the server\'s');
  // and the browser's sim stands on exactly that ground
  const fixtures = new Set();
  for (let f = client.sim.ground.getFixtureList(); f; f = f.getNext()) if (f !== client.sim._gate && f !== client.sim._hull) fixtures.add(f.getUserData());
  assert.equal(fixtures.size, client.map.solids.length);
  for (const s of client.map.solids) assert.ok(fixtures.has(s), 'a piece of the browser\'s ground has no fixture');
  game.removePlayer(late.player);
});

test('what a stall held back does not set the drawn world\'s clock back', async () => {
  // Nothing arrives for 0.7 s, then all of it at once: every snapshot in it is late, and none of them says the clock was wrong.
  const HELD = [200, 242];
  let last = null, back = 0, seen = 0;
  await session({
    latency: 60, loadout: bare, seconds: 6, spawn: [20, 11],
    hold: (f) => f >= HELD[0] && f < HELD[1],
    script: (f, client) => {
      const rt = client._tickOffset == null ? null : client._rt();
      if (f > 120 && last != null) { back = Math.max(back, last - rt); seen++; }
      last = rt;
    },
  });
  assert.ok(seen > 200);
  assert.ok(back <= 0, `the drawn past went back ${back.toFixed(1)} ticks`);
});

test('a server that really lost time is followed again within a second', async () => {
  // The machine it runs on slept: its ticks go on from where they were, 0.8 s late for good.
  let skip = 0, lead = null;
  await session({
    latency: 60, loadout: bare, seconds: 6, spawn: [20, 11],
    script: (f, client, game) => {
      if (f === 0) { const tick = game.tick.bind(game); game.tick = () => { if (skip > 0) skip--; else tick(); }; }
      if (f === 180) skip = 48;
      if (f === 180 + 48 + 60) lead = client._rt() - game.sim.tick;
      return { buttons: 0, aim: { x: 30, y: 10 } };
    },
  });
  // (60 ms on the way and 100 ms of interpolation: some ten ticks behind)
  assert.ok(lead < -8 && lead > -13, `drawn ${lead.toFixed(1)} ticks from the server`);
});

test('a hidden tab lets go of the keys on the server, and keeps nothing of the fight it does not draw', async () => {
  let hidden = false, buttons = null, most = 0, x0 = null, x1 = null, rounds = 0, sounds = 0;
  const { client } = await session({
    latency: 40, loadout: hover, seconds: 34, spawn: [30, 11],
    script: (f, c, game) => {
      const player = [...game.players.values()][0];
      if (f === 0) {
        c.on('fx', () => { if (hidden) sounds++; });
        const add = c._addEnts.bind(c);
        c._addEnts = (recs) => { if (hidden) rounds += recs.length; return add(recs); };
      }
      if (f === 119) {   // the tab is hidden with a key down: no more frames (scene.js: rest, as it hides)
        hidden = true; c.rest();
        const update = c.update;
        c.update = () => {};
        c.back = () => { hidden = false; c.update = update; };
      }
      if (hidden && f > 130) {
        buttons = player.input.buttons;
        if (f % 6 === 0) game.sim.spawn('bullet', { x: 60, y: 30, vx: 60, owner: 99 });   // somebody else's fight goes on
        most = Math.max(most, c.views.size - game.sim.ents.size);
      }
      if (f === 1980) c.back();
      return { buttons: BTN.RIGHT, aim: { x: 70, y: 30 } };
    },
  });
  assert.equal(buttons, 0, 'nothing is held on the server');
  assert.ok(rounds > 250, `${rounds} rounds came and went`);
  assert.ok(most < 60, `${most} more views than there are things`);
  assert.equal(sounds, 0, 'nothing is heard of it');
  assert.ok(client._later.length < 60 && client.mech, 'and it goes on when the tab is back');
});

test('a dropped socket stops my own mech and everyone\'s beams, and a reconnect starts clean', async () => {
  const { client } = await session({ latency: 40, loadout: hover, seconds: 2, spawn: [16, 70], script: () => ({ buttons: BTN.FIRE2, aim: { x: 30, y: 60 } }) });
  let closed = 0, heard = 0;
  client.on('close', () => closed++);
  for (const m of client.mechs.values()) m.flags = 1;
  client._respawnAt = 1e6;   // (as a death late in the old server's life left it)
  client.ws.onclose();
  assert.equal(closed, 1);
  client.on('fxNow', () => heard++);
  const seq = client._seq;
  for (let i = 0; i < 60; i++) { clock += 1000 / 60; client.update(clock); }
  assert.equal(heard, 0, 'the gun does not go on firing by itself');
  assert.equal(client._seq, seq);
  for (const m of client.mechs.values()) assert.equal(m.flags, 0, 'a beam left on');
  client.connect(); clearInterval(client._pingTimer);
  assert.equal(client._respawnAt, 0, 'no wait counted in the old server\'s ticks');
});

test('a player who has left is forgotten once the past is done with them', async () => {
  let pid = null, during = false, after = null;
  await session({
    latency: 40, loadout: bare, seconds: 4, spawn: [20, 11],
    script: (f, client, game) => {
      if (f === 30) pid = game.addClient(link(0).server, { sid: 'o', id: null, name: 'Other', guest: true, role: 'guest', loadout: bare, chatBanned: false }, { local: true }).pid;
      if (f === 120) { during = client.mechs.has(pid); game.removePlayer(game.players.get(pid)); }
      if (f === 200) after = client.mechs.has(pid);
      return { buttons: 0, aim: { x: 30, y: 10 } };
    },
  });
  assert.ok(during, 'the client knew their mech');
  assert.equal(after, false);
});

test('what is far out of reach is not stepped in the browser, and is where the server has it on coming near', async () => {
  let ent = null, far = null, near = null, others = 0, asleep = false;
  await session({
    latency: 40, loadout: bare, seconds: 5, spawn: [120, 11],
    script: (f, client, game) => {
      const player = [...game.players.values()][0];
      if (f === 90) ent = [...game.sim.ents.values()].find((e) => { const p = e.body.getPosition(); return e.kind.name === 'crate' && !e.body.isAwake() && p.x < 35; });
      const view = ent && client.views.get(ent.id);
      if (f === 120) {
        far = view.ent.body.isActive();
        for (const v of client.views.values()) if (v.ent && !v.own && v.ready && !v.ent.body.isStatic() && Math.hypot(v.x - client.focus.x, v.y - client.focus.y) < 50 && !v.ent.body.isActive()) others++;
      }
      if (f === 200) asleep = !ent.body.isAwake();
      // Asleep by now, so in no snapshot: it has to be stood up from the last word on it.
      if (f === 200) { const by = ent.body.getPosition().x + 8 - player.mech.x; player.mech.ents.forEach((e) => { const p = e.body.getPosition(); e.body.setTransform({ x: p.x + by, y: p.y }, e.body.getAngle()); }); }
      if (f === 290) { const a = view.ent.body.getPosition(), b = ent.body.getPosition(); near = { on: view.ent.body.isActive(), off: Math.hypot(a.x - b.x, a.y - b.y) }; }
      return { buttons: 0, aim: { x: 30, y: 10 } };
    },
  });
  assert.equal(far, false, 'stepped while nowhere near');
  assert.ok(asleep, 'the crate was at rest');
  assert.equal(others, 0, `${others} things in reach were left out`);
  assert.ok(near.on && near.off < 0.2, `back, but ${near.off.toFixed(2)} m from where the server has it`);
});
