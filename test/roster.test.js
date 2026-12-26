// The bot roster (src/game/game.js, src/game/bots.js): a fixed list of distinct bots taking turns in the arena, each
// the same bot (name, personality, build) every time it comes back; the builds a roster fields; and a railgun bot
// that really fires.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { BotBrain, rosterName, rosterSlot, rosterSeed } from '../src/game/bots.js';
import { PARTS, normalizeLoadout, loadoutCost, rootOf } from '../shared/parts/index.js';
import { normalizeEntry, Lobbies } from '../src/game/lobbies.js';
import { botRoster } from '../src/game/lobby-config.js';

const IDLE = { buttons: 0, aimX: 1, aimY: 0 };
const bots = (game) => [...game.players.values()].filter((p) => p.bot);
// Fill the arena: _balanceBots adds a bot on ticks that are a multiple of 30 (the sim is at tick 0 here).
const fill = (game) => { for (let i = 0; i < 80; i++) game._balanceBots(); };
// The bot's run is over: its last life lost (game.js _onKill does this, then _endRun).
function endRun(game, p, score = 20) {
  if (p.mech) { p.mech.destroy(); game.sim.mechs.delete(p.pid); }
  p.mech = null;
  p.level = game.maxPoints;
  p.score = score;
  game._endRun(p);
}

test('roster names are fixed and distinct, with numbered units past the list, and a seed from the name', () => {
  const names = Array.from({ length: 60 }, (_, i) => rosterName(i));
  assert.equal(new Set(names).size, 60);
  assert.equal(names[0], 'Rivet');
  assert.ok(names.slice(0, 48).every((n) => !n.startsWith('Unit-')), 'at least 48 named bots');
  assert.equal(names[48], 'Unit-001');
  names.forEach((n, i) => assert.equal(rosterSlot(n), i));
  assert.equal(rosterSlot('Somebody'), -1);
  assert.equal(rosterSeed('Rivet'), rosterSeed('Rivet'));
  assert.notEqual(rosterSeed('Rivet'), rosterSeed('Gasket'));
});

test('the arena keeps its bot count while the whole roster takes turns as runs end', () => {
  const msgs = [];
  const game = new Game({ bots: 4, roster: 10 });
  game.system = (t) => msgs.push(t);
  fill(game);
  assert.equal(bots(game).length, 4);
  assert.deepEqual(bots(game).map((p) => p.name), ['Rivet', 'Gasket', 'Sprocket', 'Flange'], 'the first of the roster first');
  const seen = new Set(bots(game).map((p) => p.name));
  for (let i = 0; i < 12; i++) {
    const p = bots(game)[i % 4];
    endRun(game, p);
    game._balanceBots();
    const now = bots(game);
    assert.equal(now.length, 4, 'one out, one in');
    assert.equal(new Set(now.map((q) => q.name)).size, 4, 'no name twice');
    assert.ok(!now.includes(p), `${p.name} went to the bench`);
    for (const q of now) seen.add(q.name);
  }
  assert.equal(seen.size, 10, `every roster bot got a turn: ${[...seen]}`);
  assert.deepEqual(msgs, [], 'bots going to and from the bench are not said in chat');
  // The bench is first in, first out: the bot out longest comes in next.
  const next = game.bench[0], leaving = bots(game)[0];
  endRun(game, leaving);
  game._balanceBots();
  assert.ok(bots(game).some((q) => q.name === next), `${next} came in`);
  assert.equal(game.bench[game.bench.length - 1], leaving.name, 'and the one leaving went to the back');
});

test('no rotation when the roster is the arena; /bots past the roster calls up more', () => {
  const game = new Game({ bots: 3 });
  assert.equal(game.roster, 3);
  fill(game);
  const p = bots(game)[0];
  endRun(game, p);
  game._balanceBots();
  assert.ok(game.players.has(p.pid), 'stays: nobody on the bench');
  assert.ok(!p.retire);
  // More bots wanted at once than the roster has: the next slots.
  game.botTarget = 5;
  fill(game);
  assert.deepEqual(bots(game).map((q) => q.name).sort(), ['Flange', 'Gasket', 'Piston', 'Rivet', 'Sprocket'].sort());
  // Fewer: the extras go to the bench, and come back first.
  game.botTarget = 3;
  fill(game);
  assert.equal(bots(game).length, 3);
  assert.equal(game.bench.length, 2);
});

test('a bot never takes a person\'s name, and makes way when a person with its name joins', () => {
  const game = new Game({ bots: 3, roster: 6 });
  // Someone called "gasket" is here first.
  game._newPlayer({ name: 'gasket', bot: false, user: { sid: 's1' } });
  fill(game);
  assert.ok(!bots(game).some((p) => p.name.toLowerCase() === 'gasket'));
  for (let i = 0; i < 8; i++) { endRun(game, bots(game)[0]); game._balanceBots(); }
  assert.ok(!bots(game).some((p) => p.name.toLowerCase() === 'gasket'), 'not on rotation either');
  // A person joining under a bot's name: the bot leaves (another fills in).
  const sock = { readyState: 1, send() {}, on() {}, close() {} };
  const rivet = bots(game).find((p) => p.name === 'Rivet') || bots(game)[0];
  game.addClient(sock, { sid: 's2', name: rivet.name, guest: true, role: 'player' });
  assert.ok(!game.players.has(rivet.pid), `${rivet.name} made way`);
  fill(game);
  const names = [...game.players.values()].map((p) => p.name.toLowerCase());
  assert.equal(new Set(names).size, names.length, `no two players share a name: ${names}`);
});

test('a returning bot is the same bot: personality, archetype and build (and a build it switched to)', () => {
  const game = new Game({ bots: 2, roster: 3 });
  fill(game);
  const first = new Map();
  const note = (p) => ({ aggression: p.brain.basePers?.aggression ?? p.brain.pers.aggression, build: JSON.stringify(p.brain.buildFor(15)), archetype: p.brain.archetype, seed: p.brain._buildSeed });
  for (const p of bots(game)) first.set(p.name, note(p));
  // A good run: no change of build. Rivet leaves, Sprocket comes in; then Gasket's run ends and Rivet is back.
  const rivet = bots(game).find((p) => p.name === 'Rivet');
  endRun(game, rivet, 30); game._balanceBots();
  endRun(game, bots(game).find((p) => p.name === 'Gasket'), 30); game._balanceBots();
  const back = bots(game).find((p) => p.name === 'Rivet');
  assert.ok(back && back !== rivet, 'Rivet is back, as a new player');
  assert.deepEqual(note(back), first.get('Rivet'));
  assert.equal(back.brain.slot, 0);
  // Its record with the build came back with it (the good run). Two more poor runs behind it, a third switches the
  // build: the bot keeps the new one across the bench.
  assert.equal(back.brain.runRates?.length, 1);
  back.brain.runRates = [0, 0];
  endRun(game, back, 0);
  const switched = back.brain.archetype, seed = back.brain._buildSeed;
  assert.notEqual(switched, first.get('Rivet').archetype);
  game._balanceBots();
  assert.ok(!game.players.has(back.pid));
  for (let i = 0; i < 4 && !bots(game).some((p) => p.name === 'Rivet'); i++) { endRun(game, bots(game)[0], 30); game._balanceBots(); }
  const again = bots(game).find((p) => p.name === 'Rivet');
  assert.ok(again, 'Rivet came back');
  again.brain.buildFor(15);
  assert.equal(again.brain.archetype, switched);
  assert.equal(again.brain._buildSeed, seed);
});

test('a run ending on rotation is a finished run, never a run left early', () => {
  const ranked = [];
  const accounts = { rankOf: () => null, recordRanked: (r) => ranked.push(r), recordRun() {}, bestRuns: () => [] };
  const game = new Game({ accounts, bots: 2, roster: 4 });
  game.broadcast = () => {};
  fill(game);
  const p = bots(game)[0];
  endRun(game, p, 10);
  game._balanceBots();
  assert.ok(!game.players.has(p.pid));
  assert.equal(ranked.length, 1, 'one ranked run');
  assert.equal(ranked[0].kind, undefined, 'a finished run, not an abandoned one');
  assert.equal(ranked[0].name, p.name);
});

test('the bots are one server-wide set of BOT_ROSTER accounts, not a lobby setting', () => {
  assert.equal(normalizeEntry({ id: 'x', bots: 5, roster: 20 }).roster, undefined);
  const prev = process.env.BOT_ROSTER;
  try {
    delete process.env.BOT_ROSTER;
    assert.equal(botRoster(), 24);
    process.env.BOT_ROSTER = '40';
    assert.equal(botRoster(), 40);
    const lobbies = new Lobbies({ main: { id: 'main', bots: 0 }, lobbies: [], events: [] });
    assert.equal(lobbies.pool.bench.length, 40);
    lobbies.shutdown();
  } finally {
    if (prev === undefined) delete process.env.BOT_ROSTER; else process.env.BOT_ROSTER = prev;
  }
  assert.equal(new Game({ bots: 7, roster: 30 }).bench.length, 30);
  assert.equal(new Game({ bots: 7, roster: 2 }).roster, 7);
});

// ---- builds ----------------------------------------------------------------------------------------------------

const rosterBrains = (n) => {
  const game = new Game({ bots: 0 });
  return Array.from({ length: n }, (_, i) => {
    const name = rosterName(i), p = game._newPlayer({ name, bot: true });
    return new BotBrain(game, p, { seed: rosterSeed(name), slot: rosterSlot(name) });
  });
};
const blade = (id) => id !== 'none' && (PARTS[id].meta.tags || []).includes('melee');

test('a 24-bot roster fields twin miniguns, a Colossus hover with a blade, a railgun, a greatsword and a katana', () => {
  const brains = rosterBrains(24);
  const builds = brains.map((b) => ({ lo: b.buildFor(15), arch: b.archetype }));
  const has = (f, what) => assert.ok(builds.some(({ lo }) => f(lo)), `no ${what}: ${builds.map(({ arch, lo }) => `${arch} ${lo.weapons}`).join('; ')}`);
  has((lo) => lo.weapons[0] === 'minigun' && lo.weapons[1] === 'minigun', 'dual minigun build');
  has((lo) => lo.size >= 2 && rootOf(lo.body) === 'hover' && lo.weapons.some(blade), 'Colossus hover with a blade');
  has((lo) => lo.weapons.includes('railgun'), 'railgun');
  has((lo) => lo.weapons.includes('greatsword'), 'greatsword');
  has((lo) => lo.weapons.some((w) => ['katana', 'nodachi', 'twinKatana'].includes(w)), 'katana');
  const archs = new Set(builds.map((b) => b.arch));
  assert.ok(archs.size >= 17, `only ${archs.size} archetypes in the roster: ${[...archs]}`);
  for (const { lo } of builds) assert.ok(loadoutCost(lo) <= 15);
});

test('every archetype builds a legal fighting loadout at 2, 8 and 15 points', () => {
  const game = new Game({ bots: 0 });
  const p = game._newPlayer({ name: 'X', bot: true });
  const names = new BotBrain(game, p, { seed: 1 })._archetypes(Math.random).map((x) => x[0]);
  for (const name of ['twinMinigun', 'colossus', 'railgunner', 'reaver', 'samurai']) assert.ok(names.includes(name), name);
  for (const name of names) {
    for (let seed = 1; seed <= 8; seed++) {
      const brain = new BotBrain(game, p, { seed });
      brain._archPick = name;
      for (const pts of [2, 8, 15]) {
        let s = seed * 7919 + pts;
        const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
        const lo = brain.chooseLoadout(rand, pts);
        assert.equal(brain.archetype, name);
        assert.ok(loadoutCost(lo) <= pts, `${name} at ${pts}: ${loadoutCost(lo)} points ${JSON.stringify(lo)}`);
        assert.deepEqual(normalizeLoadout(lo, pts), lo, `${name} at ${pts} is not already legal`);
        assert.ok(lo.weapons[0] !== 'none', `${name} at ${pts} has no weapon`);
      }
    }
  }
  // Short of points the builds degrade sensibly: twin miniguns start as one small gun, the Colossus frame grows in.
  const of = (name, pts) => { const b = new BotBrain(game, p, { seed: 3 }); b._archPick = name; return b.chooseLoadout(Math.random, pts); };
  assert.deepEqual(of('twinMinigun', 2).weapons, ['gun', 'none']);
  assert.deepEqual(of('twinMinigun', 15).weapons, ['minigun', 'minigun']);
  assert.equal(of('colossus', 2).size, 0);
  assert.equal(of('colossus', 6).size, 2);
  assert.equal(of('colossus', 4).size, 1);
  assert.ok(['sniper', 'amr', 'gun'].includes(of('railgunner', 6).weapons[0]));
});

// ---- the railgun in a bot's hands -------------------------------------------------------------------------------

test('a railgun bot holds the trigger through the charge and fires at a target in the open', () => {
  const prev = process.env.BOTSYNC;
  process.env.BOTSYNC = '1';
  try {
    const game = new Game({ bots: 0 });
    game.runEmpty = true;
    game.botTarget = 2;
    const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
    dummy.brain = { think: () => IDLE };
    dummy.respawnAt = 0;
    dummy.mech = new Mech(game.sim, dummy.pid, { body: 'hover', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, 60, 62);
    dummy.mech.hp = dummy.mech.maxHp = 1e9;
    const bot = game._newPlayer({ name: 'Rail', bot: true, role: 'bot' });
    bot.brain = new BotBrain(game, bot, { seed: 3 });
    bot.respawnAt = 0;
    bot.mech = new Mech(game.sim, bot.pid, normalizeLoadout({ body: 'hover', modules: ['dash'], weapons: ['railgun', 'none'], battery: 'capacitor' }, 99), 40, 60);
    const shots = [], hits = [];
    const emit = game.sim.emit.bind(game.sim);
    game.sim.emit = (ev) => {
      if (ev.t === 'shot' && ev.pid === bot.pid && ev.w === 'railgun') shots.push(game.sim.tick);
      if (ev.t === 'hit' && ev.pid === dummy.pid && ev.by === bot.pid) hits.push(ev.d);
      emit(ev);
    };
    for (let t = 0; t < 4 * 60 && !hits.length; t++) game.tick();
    assert.ok(shots.length >= 1, `no railgun volley in 4 s (presses: ${JSON.stringify(bot.brain.stats.fired)})`);
    assert.ok(hits.length >= 1, `and it hit (volleys on ticks ${shots})`);
  } finally {
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
});

test('a connection that has been taken over or kicked is no longer heard, though its last frames still come in', () => {
  const g = new Game({ bots: 0 }), on = {}, seen = [];
  const sock = (keep) => ({ readyState: 1, on(t, fn) { if (keep) on[t] = fn; }, send(f) { if (!keep && typeof f === 'string') seen.push(JSON.parse(f)); }, close() { this.readyState = 2; } });
  const user = (sid) => ({ sid, id: null, name: sid, guest: true, role: 'player', loadout: null, chatBanned: false });
  g.addClient(sock(false), user('Ada'));
  const bob = g.addClient(sock(true), user('Bob'));
  g.removePlayer(bob, 'Kicked.');
  on.message(Buffer.from(JSON.stringify({ t: 'chat', text: 'still here' })), false);
  assert.ok(!seen.some((m) => m.t === 'chat' && m.text === 'still here'));
  g.shutdown();
});

test('a database that will not take a write costs that write, not the arena', () => {
  let down = false, saved = 0;
  const fail = () => { if (down) throw new Error('database is locked'); };
  const accounts = {
    rankOf: () => null, bestRuns: () => { fail(); return []; }, recordRun: fail, recordRanked: fail, earnMastery: () => { fail(); return false; },
    awardRun: () => { fail(); return null; }, recordStats: (_id, s) => { fail(); saved += s.kills; },
  };
  const g = new Game({ bots: 0, accounts, startPoints: 2, maxPoints: 2 }), sent = [];
  const ws = { readyState: 1, on() {}, send(f) { if (typeof f === 'string') sent.push(JSON.parse(f)); }, close() {} };
  const p = g.addClient(ws, { sid: 'a', id: 7, name: 'Ada', guest: false, role: 'player', loadout: null, chatBanned: false });
  const flying = () => { p.hold = false; for (let i = 0; i < 200 && !p.mech; i++) g.tick(); assert.ok(p.mech); };
  const logged = console.error;
  console.error = () => {};
  try {
    flying();
    down = true;
    p.kills = 3;
    g._saveStats();
    down = false;
    g._saveStats();
    assert.equal(saved, 3, 'what was not saved is saved the next time');
    down = true;
    g.sim.killMech(p.mech, 0, 'command');   // the last life of the run: the run is written down
    assert.ok(sent.some((m) => m.t === 'over'), 'the pilot still gets the report');
    assert.equal(p.kills, 0, 'and starts over');
    flying();
    g.removePlayer(p);
  } finally { console.error = logged; }
  g.shutdown();
});
