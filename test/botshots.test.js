// What the bots shoot at (src/game/bots.js): whoever is in front of them before somebody behind a wall, never the rock
// in front of the muzzle, a crate in the way only for so long, and a hook thrown by a pilot with an arm blade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { MAPS } from '../shared/maps.js';
import { BotBrain, rosterName, rosterSeed, _internals } from '../src/game/bots.js';
import { PARTS, normalizeLoadout } from '../shared/parts/index.js';

const IDLE = { buttons: 0, aimX: 1, aimY: 0 };
const R = (x0, y0, x1, y1, o = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], finish: {}, ...o });
let mapN = 0;
// A room 60 m by 46 with a floor at 40, and whatever else is asked for.
const room = (solids = []) => ({
  id: `__botshots${++mapN}`, name: 'room', bounds: { x0: 0, y0: 0, x1: 60, y1: 46, killY: 58 }, decor: [], lamps: [], crateDrops: [], crateTarget: 0, ambient: [],
  spawns: [[10, 38]], liquids: [], populate() {},
  solids: [R(-4, 40, 64, 46), R(-4, -4, 0, 46), R(60, -4, 64, 46), R(-4, -4, 64, 0), ...solids],
});

// One bot and dummies that do nothing (`at`: where each stands), on `map`, for `seconds`: setup(game, bot, dummies)
// before the first tick, each(t, bot, dummies, game) after every one; false ends it.
function run(map, loadout, from, at, seconds, each, setup = () => {}) {
  const prev = process.env.BOTSYNC, random = Math.random;
  process.env.BOTSYNC = '1';
  let a = 4321;
  Math.random = () => { a = (a * 16807 + 11) % 2147483647; return a / 2147483647; };
  MAPS[map.id] = map;
  try {
    const game = new Game({ mapId: map.id, bots: 0 });
    game.runEmpty = true; game.botTarget = 1 + at.length;
    const join = (name, lo, [x, y], brain) => {
      const p = game._newPlayer({ name, bot: true, role: 'bot' });
      p.brain = brain(p); p.respawnAt = 0;
      p.mech = new Mech(game.sim, p.pid, normalizeLoadout(lo, 99), x, y);
      return p;
    };
    const dummies = at.map((spot, i) => {
      const d = join(`Dummy${i}`, { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, spot, () => ({ think: () => IDLE }));
      d.mech.hp = d.mech.maxHp = 1e9;
      return d;
    });
    const bot = join('Bot', loadout, from, (p) => new BotBrain(game, p, { seed: 7 }));
    setup(game, bot, dummies);
    for (let t = 0; t < seconds * 60; t++) { game.tick(); if (each(t, bot, dummies, game) === false) break; }
    return bot;
  } finally {
    Math.random = random; delete MAPS[map.id];
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

test('somebody in front of it comes before a nearer one behind a wall', () => {
  // The one it is after stands 8 m off behind a wall; another walks up 14 m off on its own side.
  let turned = Infinity;
  run(room([R(20, 20, 21, 40)]), { body: 'walker', modules: [], weapons: ['gun', 'none'] }, [15, 38], [[23, 38], [3, 38]], 4,
    (t, bot, [, seen]) => { if (bot.brain.target === seen.mech) { turned = t; return false; } },
    (game, bot, [hidden]) => { bot.brain.target = hidden.mech; });
  assert.ok(turned < 90, `turned to it after ${turned} ticks`);
});

test('no shots at rock: with a lip in front of the muzzle the gun waits, and the pilot goes for a clear line', () => {
  const seen = [];
  run(room([R(40, 0, 41, 36)]), { body: 'walker', modules: [], weapons: ['gun', 'none'] }, [12, 38], [[50, 38]], 1, (t, bot, [d], game) => {
    if (t < 30) return;
    const b = bot.brain, w = b.weapons[0], body = w.part.ent.body, q = body.getPosition();
    w.lookAt = 0; body.setTransform(q, 0);
    seen.push(b._barred(w, 30));                      // level under the wall: nothing in the way
    body.setTransform(q, -Math.PI / 4); w.lookAt = 0;
    seen.push(b._barred(w, 30));                      // up at the wall, 30 m off: not looked at
    body.setTransform(q, Math.PI / 4); w.lookAt = 0;
    seen.push(b._barred(w, 30));                      // at the floor
    w.barredAt = game.sim.tick - 30; w.lookAt = 0; b._barred(w, 30);
    seen.push(b.unmask > game.sim.tick);
    return false;
  });
  assert.deepEqual(seen, [false, false, true, true]);
});

test('a crate in the way is shot at for five seconds at most, and rock not at all', () => {
  const lo = { body: 'walker', modules: [], weapons: ['gun', 'none'] };
  let on = 0, thing;
  run(room([R(20, 20, 21, 40)]), lo, [18, 38], [[40, 38]], 1, (t, bot) => { thing = bot.brain._breakable(1); if (t > 40) return false; });
  assert.equal(thing, null, 'rock');
  // Something far tougher than it can break, held in its way.
  let crate;
  run(room(), lo, [18, 38], [[40, 38]], 9, (t, bot) => {
    const b = bot.brain;
    crate.hp = 1e6;
    if (t > 20 && t < 500) { crate.body.setTransform({ x: bot.mech.x + 1.6, y: bot.mech.y }, 0); b.smash ||= b.sim.tick > b.smashNext ? { until: 0, dir: 1, ent: crate } : null; if (b.smash) { b.smash.until = b.sim.tick + 150; b.smashEnd ||= b.sim.tick + 300; } }
    if (b.smash) on++;
  }, (game) => { crate = game.sim.spawn('crate', { x: 20, y: 39 }); });
  assert.ok(on > 200 && on < 320, `at it for ${on} ticks`);
});

test('a pilot with an arm blade and a grapple gets the hook out', () => {
  const bot = run(room(), { body: 'walker', modules: ['grapple'], weapons: ['armPiston', 'none'], battery: 'capacitor' }, [10, 38], [[30, 38]], 12, (t, b) => !(b.brain.stats.modules?.grapple > 0));
  assert.ok(bot.brain.stats.modules?.grapple > 0, 'never thrown');
});

test('the builds of the roster can get up a tier: no big blade or gun on legs that cannot hop 4.5 m', () => {
  const game = new Game({ mapId: 'crucible', bots: 0 }), bad = [];
  for (let s = 0; s < 28; s++) {
    const p = game._newPlayer({ name: rosterName(s), bot: true, role: 'bot' }), brain = new BotBrain(game, p, { seed: rosterSeed(p.name), slot: s });
    for (const L of [3, 5, 7, 9, 12, 15]) {
      const lo = brain.buildFor(L), meta = PARTS[lo.body].meta;
      if (meta.floats || (meta.tags || []).includes('flying')) continue;
      const mech = new Mech(game.sim, 1000, lo, 30, 20, null, L), cap = _internals.calibrate(mech, true);
      mech.destroy();
      const help = lo.modules.some((m) => /dash/i.test(m)) ? 5.5 : lo.modules.includes('grapple') ? 8 : 0;
      if (!cap.thrust && cap.H + help < 4.4) bad.push(`${brain.archetype} at ${L}: ${lo.body}, ${lo.weapons.join('+')}, ${lo.modules.join('+')} hops ${cap.H.toFixed(1)} m`);
    }
  }
  assert.deepEqual(bad, []);
});
