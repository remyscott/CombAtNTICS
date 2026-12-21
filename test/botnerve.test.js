// How bots break when badly hurt (src/game/bots.js, _nerve): the panicky spray, the coward runs, the berserker charges.
// One bot with one gun against a dummy in the open, kept at a tenth of its hull and "hit" every second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { BotBrain } from '../src/game/bots.js';
import { normalizeLoadout } from '../shared/parts/index.js';

function duel({ weapon = 'smg', seed = 3, gap = 14, seconds = 6, hurt = false, pers = {}, body = 'hover' }) {
  const prev = process.env.BOTSYNC, random = Math.random;
  process.env.BOTSYNC = '1';
  let a = seed * 77;
  Math.random = () => { a = (a * 16807 + 11) % 2147483647; return a / 2147483647; };
  try {
    const game = new Game({ bots: 0 });
    game.runEmpty = true;
    game.botTarget = 2;
    const join = (name, loadout, x, y, brain) => {
      const p = game._newPlayer({ name, bot: true, role: 'bot' });
      p.brain = brain(p);
      p.respawnAt = 0;
      p.mech = new Mech(game.sim, p.pid, loadout, x, y);
      p.mech.hp = p.mech.maxHp = 1e9;
      return p;
    };
    const dummy = join('Dummy', normalizeLoadout({ body: 'hover', material: 'tungsten', modules: ['dash'], weapons: ['none', 'none'] }, 99), 60, 62,
      () => ({ think: () => ({ buttons: 0, aimX: 1, aimY: 0 }) }));
    let brain;
    const bot = join('Bot', normalizeLoadout({ body, modules: ['dash'], weapons: [weapon, 'none'], reactor: 'plutonium', battery: 'capacitor' }, 99), 60 - gap, 60,
      (p) => { brain = new BotBrain(game, p, { seed }); Object.assign(brain.pers, pers); return brain; });
    const run = { shots: 0, first: -1, gaps: [], nerve: null };
    const emit = game.sim.emit.bind(game.sim);
    let t = 0;
    game.sim.emit = (ev) => { if ((ev.t === 'shot' || ev.t === 'beamOn') && ev.pid === bot.pid) { run.shots++; if (run.first < 0) run.first = t; } emit(ev); };
    for (; t < seconds * 60; t++) {
      if (hurt) { bot.mech.hp = bot.mech.maxHp * 0.1; if (t % 60 === 0) bot.mech.lastHitTick = game.sim.tick; }
      game.tick();
      run.gaps.push(Math.hypot(dummy.mech.x - bot.mech.x, dummy.mech.y - bot.mech.y));
    }
    run.nerve = brain.nerve;
    return run;
  } finally {
    Math.random = random;
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

// Eight, with modest margins: over 24 seeds a panic is about 1.45 times the shots, and a berserker ends 1.2 m closer
// than a steady bot (3.3 m against 4.6). Four seeds swing by more than that.
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

test('a hurt bot that panics fires sooner and much more, without waiting to line up', () => {
  const pers = { aggression: 0, caution: 0, patience: 0.6 };   // neither brave nor a runner: it panics
  const calm = SEEDS.map((seed) => duel({ seed, pers }));
  const scared = SEEDS.map((seed) => duel({ seed, pers, hurt: true }));
  for (const r of scared) assert.equal(r.nerve, 'panic');
  for (const r of calm) assert.equal(r.nerve, null);
  const n0 = calm.reduce((s, r) => s + r.shots, 0), n1 = scared.reduce((s, r) => s + r.shots, 0);
  console.log(`  shots: calm ${n0}, panicking ${n1}`);
  assert.ok(n1 > n0 * 1.2, `calm ${n0}, panicking ${n1}`);
});

test('a hurt coward runs from the target, and a hurt berserker charges it', () => {
  // (The way a bot breaks is a roll weighted by its personality: judge the ones that broke the way it leans.)
  const end = (r) => r.gaps[r.gaps.length - 1];
  const mean = (list) => list.reduce((s, r) => s + end(r), 0) / list.length;
  const of = (pers, nerve) => { const list = SEEDS.map((seed) => duel({ seed, hurt: true, pers })).filter((r) => r.nerve === nerve); assert.ok(list.length >= SEEDS.length / 2, `${nerve}: ${list.length}`); return list; };
  const base = mean(SEEDS.map((seed) => duel({ seed, pers: { aggression: 0.3, caution: 0.5 } })));
  const ran = mean(of({ aggression: 0, caution: 1, patience: 1 }, 'rout'));
  const went = mean(of({ aggression: 1, caution: 0, patience: 1 }, 'berserk'));
  console.log(`  metres from the target after 6 s: steady ${base.toFixed(1)}, routed ${ran.toFixed(1)}, berserk ${went.toFixed(1)}`);
  assert.ok(ran > base + 6, `steady ${base}, routed ${ran}`);
  assert.ok(went < base - 0.3, `steady ${base}, berserk ${went}`);
});
