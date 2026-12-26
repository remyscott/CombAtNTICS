// Bots getting about (src/game/bots.js): fliers through passages barely wider than they are, nobody standing under a
// lift on its way down, and nobody pushing at the same spot for ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { MAPS } from '../shared/maps.js';
import { BotBrain, _internals } from '../src/game/bots.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';

const IDLE = { buttons: 0, aimX: 1, aimY: 0 };

const R = (x0, y0, x1, y1, o = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], finish: {}, ...o });
let mapN = 0;
// A room 60 m by 46 with a floor at 40, and whatever else is asked for.
const room = (solids = [], populate = () => {}) => ({
  id: `__botnav${++mapN}`, name: 'room', bounds: { x0: 0, y0: 0, x1: 60, y1: 46, killY: 58 }, decor: [], lamps: [], crateDrops: [], crateTarget: 0, ambient: [],
  spawns: [[10, 38]], liquids: [], populate,
  solids: [R(-4, 40, 64, 46), R(-4, -4, 0, 46), R(60, -4, 64, 46), R(-4, -4, 64, 0), ...solids],
});

// One bot and a dummy that does nothing, on `map`, for `seconds`: each(t, bot, dummy) after every tick.
function run(map, loadout, from, to, seconds, each) {
  const prev = process.env.BOTSYNC, random = Math.random;
  process.env.BOTSYNC = '1';
  let a = 4321;
  Math.random = () => { a = (a * 16807 + 11) % 2147483647; return a / 2147483647; };
  MAPS[map.id] = map;
  try {
    const game = new Game({ mapId: map.id, bots: 0 });
    game.runEmpty = true; game.botTarget = 2;
    const join = (name, lo, [x, y], brain) => {
      const p = game._newPlayer({ name, bot: true, role: 'bot' });
      p.brain = brain(p); p.respawnAt = 0;
      p.mech = new Mech(game.sim, p.pid, normalizeLoadout(lo, 99), x, y);
      return p;
    };
    const dummy = join('Dummy', { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, to, () => ({ think: () => IDLE }));
    dummy.mech.hp = dummy.mech.maxHp = 1e9;
    const bot = join('Bot', loadout, from, (p) => new BotBrain(game, p, { seed: 7 }));
    for (let t = 0; t < seconds * 60; t++) { game.tick(); if (each(t, bot, dummy, game) === false) break; }
    return bot;
  } finally {
    Math.random = random; delete MAPS[map.id];
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

test('a flier finds a way between any two spawns of the caverns, and it fits all along it', () => {
  for (const mapId of ['burrow', 'warrens', 'rootworks']) {
    const game = new Game({ mapId, bots: 0 }), info = _internals.mapInfo(game), S = game.map.spawns;
    for (let i = 0; i < S.length; i++) {
      const [ax, ay] = S[i], [bx, by] = S[(i + 1) % S.length], path = info.flyPath(ax, ay, bx, by);
      assert.ok(path.length, `${mapId} ${i}: no way`);
      const [ex, ey] = path[path.length - 1];
      assert.ok(Math.hypot(ex - bx, ey - by) < 3, `${mapId} ${i}: the way ends ${Math.hypot(ex - bx, ey - by).toFixed(1)} m short`);
      for (let k = 1; k < path.length; k++) assert.ok(info.segClear(...path[k - 1], ...path[k], 0.6), `${mapId} ${i}: leg ${k} clips the rock`);
    }
  }
});

test('with no way to the target a flier is given the way to the nearest it can get', () => {
  const game = { map: room([R(28, -4, 30, 46)]), sim: { ents: new Map() } }, info = _internals.mapInfo(game);
  const path = info.flyPath(5, 5, 55, 20), [x, y] = path[path.length - 1];
  assert.ok(x > 24 && x < 28 && Math.abs(y - 20) < 3, `${x}, ${y}`);
});

test('a hover flies through a gap 3 m wide to get at its target', () => {
  // (Off the flight grid's cells on purpose: no cell in the gap has its middle clear.)
  let closest = Infinity;
  run(room([R(29, 0, 32, 20.25), R(29, 23.25, 32, 40)]), { body: 'hover', modules: ['dash'], weapons: ['sword', 'none'], battery: 'capacitor' }, [10, 30], [50, 38], 25, (t, bot, dummy) => {
    closest = Math.min(closest, Math.hypot(bot.mech.x - dummy.mech.x, bot.mech.y - dummy.mech.y));
    return closest > 5;
  });
  assert.ok(closest < 5, `never nearer than ${closest.toFixed(1)} m`);
});

test('nobody stands under a lift that comes down to the floor', () => {
  // A lift from the floor at 40 up to a ledge at 22 with the target on it, and the bot starting right under it.
  const lift = (sim) => sim.spawn('platform', { x: 30, y: 30.7, data: { x: 30, y: 30.7, dx: 0, dy: 9, period: 8 } });
  for (const body of ['walker', 'jumpJets', 'hover']) {
    let hurt = 0;
    const bot = run(room([R(34, 22, 60, 24)], lift), { body, modules: [], weapons: ['gun', 'none'] }, [30.5, 38.5], [50, 20.5], 20, (t, b) => { hurt = b.mech ? b.mech.maxHp - b.mech.hp : Infinity; });
    assert.ok(bot.mech && hurt < 5, `${body}: squashed for ${hurt.toFixed(0)}`);
  }
});

test('a bot that gets nowhere tries other ways off the spot, then goes after someone else', () => {
  // Shut in a cell with the target outside it.
  const cell = [R(8, 28, 9, 40), R(13, 28, 14, 40), R(8, 27, 14, 28)];
  for (const body of ['walker', 'hover']) {
    const ways = new Set();
    const bot = run(room(cell), { body, modules: [], weapons: ['cannon', 'none'] }, [11, 38], [50, 38], 14, (t, b) => { ways.add(b.mech.input.buttons & (BTN.LEFT | BTN.RIGHT)); });
    assert.ok(ways.has(BTN.LEFT) && ways.has(BTN.RIGHT), `${body}: only ever pushed one way`);
    assert.ok(bot.brain.stats.unstick > 0, `${body}: never gave it up`);
  }
});
