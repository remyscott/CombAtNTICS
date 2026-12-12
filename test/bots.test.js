// Bot AI (src/game/bots.js): a headless 6-bot match, plus per-body navigation to a dummy on a raised platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { BotBrain, botName } from '../src/game/bots.js';
import { PARTS, normalizeLoadout, loadoutCost, BUDGET } from '../shared/parts/index.js';

const IDLE = { buttons: 0, aimX: 1, aimY: 0 };

// Deterministic Math.random for the duration of fn (game.js uses it for spawn points and crate drops).
function withSeed(seed, fn) {
  const real = Math.random;
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try { return fn(); } finally { Math.random = real; }
}

// Collects console.warn output from the bots (think() never throws; it logs once and idles instead).
function captureWarnings(fn) {
  const real = console.warn, seen = [];
  console.warn = (...args) => { seen.push(args.map(String).join(' ')); };
  try { fn(); } finally { console.warn = real; }
  return seen;
}

test('botName picks unused names', () => {
  const taken = new Set();
  for (let i = 0; i < 20; i++) { const n = botName(taken); assert.ok(!taken.has(n)); taken.add(n); }
});

test('bots choose legal builds from several archetypes', () => {
  const game = new Game({ bots: 0 });
  const seen = new Set(), parts = new Set();
  for (let i = 0; i < 200; i++) {
    const p = game._newPlayer({ name: `B${i}`, bot: true });
    const brain = new BotBrain(game, p, { seed: i + 1 });
    const lo = brain.chooseLoadout();
    seen.add(brain.archetype);
    for (const id of [lo.body, ...lo.weapons, ...lo.modules]) parts.add(id);
    assert.ok(PARTS[lo.body] && lo.weapons[0] !== 'none', `${brain.archetype} is not a fighting build: ${JSON.stringify(lo)}`);
    assert.ok(loadoutCost(lo) <= BUDGET, `${brain.archetype} over budget: ${JSON.stringify(lo)}`);
    assert.deepEqual(normalizeLoadout(lo), lo, `${brain.archetype} build is not already legal`);
  }
  assert.ok(seen.size >= 8, `only ${[...seen]} archetypes`);
  // Blades, ballistic and energy guns, all three body families and every module family get used.
  for (const id of ['sword', 'bigSword', 'gun', 'smg', 'minigun', 'shotgun', 'heavy', 'cannon', 'sniper', 'plasma', 'beam', 'pulse',
    'hover', 'walker', 'jumpJets', 'rover', 'dash', 'shield', 'repair']) assert.ok(parts.has(id), `no build uses ${id}`);
});

test('six bots fight a lively, fair 3-minute match', () => {
  const SECONDS = 180;
  const result = withSeed(4242, () => {
    const game = new Game({ bots: 6 });
    game.runEmpty = true;
    const sim = game.sim, killY = game.map.bounds.y1;
    const kills = [];
    const emit = sim.emit.bind(sim);
    sim.emit = (ev) => { if (ev.t === 'kill') kills.push(ev); emit(ev); };
    let thinkMs = 0, thinks = 0, badAim = 0, stepMs = 0;
    const step = sim.step.bind(sim);
    sim.step = () => { const t0 = performance.now(); step(); stepMs += performance.now() - t0; };
    const wrapped = new WeakSet();
    const warnings = captureWarnings(() => {
      for (let i = 0; i < SECONDS * 60; i++) {
        for (const p of game.players.values()) {
          if (!p.brain || wrapped.has(p.brain)) continue;
          wrapped.add(p.brain);
          const brain = p.brain, think = brain.think.bind(brain);
          brain.think = () => {
            const t0 = performance.now();
            const out = think();
            thinkMs += performance.now() - t0; thinks++;
            if (!Number.isFinite(out.aimX) || !Number.isFinite(out.aimY)) badAim++;
            return out;
          };
        }
        game.tick();
      }
    });
    const bots = [...game.players.values()].filter((p) => p.bot);
    return { kills, warnings, thinkMs, thinks, badAim, bots, killY, stepMs };
  });
  const { kills, warnings, thinkMs, thinks, badAim, bots, killY, stepMs } = result;
  // Cesium radiation kills nobody's victim by design; it is a cost of the build, not a bot mistake.
  const rads = kills.filter((k) => k.cause === 'rads');
  const uncredited = kills.filter((k) => !k.by && k.cause !== 'rads');
  const pit = uncredited.filter((k) => k.y > killY);
  const avgUs = (thinkMs / thinks) * 1000;
  const fired = {}, modules = {};
  for (const p of bots) {
    for (const [k, v] of Object.entries(p.brain.stats.fired)) fired[k] = (fired[k] || 0) + v;
    for (const [k, v] of Object.entries(p.brain.stats.modules)) modules[k] = (modules[k] || 0) + v;
  }
  console.log(`  match: ${kills.length} kills (${(kills.length / (SECONDS / 60)).toFixed(1)}/min), ${uncredited.length} uncredited (${pit.length} in the furnace), ${rads.length} radiation, think ${avgUs.toFixed(1)} us avg, all thinking = ${(100 * thinkMs / stepMs).toFixed(0)}% of physics time`);
  console.log(`  weapon presses ${JSON.stringify(fired)} module uses ${JSON.stringify(modules)}`);
  for (const p of bots) {
    const s = p.brain.stats;
    console.log(`  ${p.name.padEnd(9)} ${p.kills}k/${p.deaths}d  moved ${s.dist.toFixed(0)} m  stuck ${(s.stuckTicks / 60).toFixed(0)} s  jumps ${s.jumps}`);
  }

  assert.equal(warnings.filter((w) => w.includes('bots:')).length, 0, `bot warnings: ${warnings.join('\n')}`);
  assert.equal(badAim, 0, 'aim must always be finite');
  assert.equal(bots.length, 6);
  assert.ok(kills.length >= 6, `expected a lively match, got ${kills.length} kills`);
  assert.ok(uncredited.length <= Math.max(3, kills.length * 0.3), `too many uncredited deaths: ${uncredited.length}/${kills.length}`);
  assert.ok(pit.length <= Math.max(2, kills.length * 0.15), `too many furnace deaths: ${pit.length}/${kills.length}`);
  for (const p of bots) assert.ok(p.brain.stats.dist > 150, `${p.name} barely moved (${p.brain.stats.dist.toFixed(0)} m)`);
  // Guns are fired (trigger pulls: bursts and single shots) and shield generators switched on.
  assert.ok((fired.auto || 0) > 100, `guns were hardly fired: ${JSON.stringify(fired)}`);
  assert.ok((modules.shield || 0) > 0, `no shield was ever raised: ${JSON.stringify(modules)}`);
  // The sword is spun (and sometimes braked), and dashes get used.
  assert.ok((fired.spinTicks || 0) > 1000, `blades were hardly spun: ${JSON.stringify(fired)}`);
  assert.ok((fired.brakeTicks || 0) > 0, 'blades were never braked');
  assert.ok((modules.dash || 0) > 10, `dash hardly used: ${JSON.stringify(modules)}`);
  // Budget: < 0.05 ms a think on a server whose whole tick is ~0.4 ms with 6 bots. Timing is judged against the
  // physics step measured in the same run, so a busy machine (parallel test files) does not make it flaky.
  assert.ok(thinkMs < stepMs * 0.75, `bots think for ${(100 * thinkMs / stepMs).toFixed(0)}% of the physics time`);
  assert.ok(avgUs < 150, `think() far too slow: ${avgUs.toFixed(1)} us average`);
});

// A lone bot with a fixed loadout and a motionless dummy on a raised platform: it must get within reach.
// Each body gets a destination its physics can actually reach on The Foundry (see the per-body notes).
function navRun({ body, material = 'steel', modules = [], weapon = 'sword', from, to, seconds, seed = 7 }) {
  const prev = process.env.BOTSYNC;
  process.env.BOTSYNC = '1';   // calibrate at spawn so the run is deterministic
  try {
    return withSeed(seed * 101, () => {
      const game = new Game({ bots: 0 });
      game.runEmpty = true;
      game.botTarget = 2;      // both players below count as bots, so the game adds or removes none
      const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
      dummy.brain = { think: () => IDLE };
      dummy.respawnAt = 0;
      dummy.mech = new Mech(game.sim, dummy.pid, { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, to[0], to[1]);
      const bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
      bot.brain = new BotBrain(game, bot, { seed });
      bot.respawnAt = 0;
      bot.mech = new Mech(game.sim, bot.pid, { body, material, modules, weapons: [weapon, 'none'] }, from[0], from[1]);
      for (let t = 0; t < seconds * 60; t++) {
        game.tick();
        if (!bot.mech) return { died: true, t };
        if (dummy.mech && Math.hypot(dummy.mech.x - bot.mech.x, dummy.mech.y - bot.mech.y) < 4.5) return { reached: true, t };
      }
      return { reached: false, t: seconds * 60 };
    });
  } finally {
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

const NAV = [
  // Free flight: from the left-hand floor up the whole arena to the crown, 53 m above, round the tiers.
  { body: 'hover', from: [39, 70], to: [100, 16.9], seconds: 25 },
  // Single jumps (no air jump): floor -> mesa -> six 4.5 m tiers, zigzagging between the inner towers and
  // kicking off tier edges where a running jump comes up short -> the top deck over the spinner.
  { body: 'walker', from: [39, 70], to: [104, 43.9], seconds: 35 },
  // Wheels, no steering in the air: up the kicker ramp, a running hop onto the wall tier (63.5), and another
  // onto the tier above it (59). The dummy is 13 m above the floor and 14 m along from the first tier.
  // TODO: bots planned this route around the rover's jet hop, which is gone (nitro took its place). They do not
  // yet know how to take the tiers with one hop, nitro or Hydraulics, so a bot rover stays on the floor.
  { body: 'rover', from: [39, 70], to: [36, 57], seconds: 30, todo: 'bot rovers cannot climb the towers without the jet hop' },
];

for (const c of NAV) {
  test(`navigation: ${c.body} reaches a dummy on a raised platform`, { todo: c.todo }, () => {
    const r = navRun(c);
    assert.ok(!r.died, `${c.body} died after ${(r.t / 60).toFixed(1)} s`);
    assert.ok(r.reached, `${c.body} did not get within reach of (${c.to}) in ${c.seconds} s`);
    console.log(`  ${c.body}: reached in ${(r.t / 60).toFixed(1)} s`);
  });
}
