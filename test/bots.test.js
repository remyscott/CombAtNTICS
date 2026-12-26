// Bot AI (src/game/bots.js): a headless 6-bot match, per-body navigation to a dummy on a raised platform, and how bots
// keep clear of each other (separation in flight and on foot, spreading over the targets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { BotBrain, botName, rollProfile } from '../src/game/bots.js';
import { PARTS, normalizeLoadout, loadoutCost, BUDGET } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';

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

test('a bot that keeps ending poor runs switches to a build no other bot is trying', () => {
  const game = new Game({ bots: 0 });
  const msgs = [];
  game.system = (text) => msgs.push(text);
  const bots = [];
  for (let i = 0; i < 4; i++) {
    const p = game._newPlayer({ name: `B${i}`, bot: true });
    p.brain = new BotBrain(game, p, { seed: 11 + i });
    game._spawn(p);
    bots.push(p);
  }
  const [low, ...rest] = bots;
  // The others finished good runs; the low one has kills to show, but far fewer per level.
  for (const p of rest) p.lastRunRate = 1;
  const before = low.brain.archetype, taken = new Set(rest.map((p) => p.brain.archetype));
  // One poor run, even two, is bad luck: the build stays. The third in a row changes it.
  for (let i = 0; i < 2; i++) {
    low.score = 2;   // 2 over 14 levels: 0.14 a level, far under the field's 1
    game._endRun(low);
    assert.equal(low.brain.archetype, before, `changed after ${i + 1} poor run(s)`);
  }
  low.score = 2;
  game._endRun(low);
  const now = low.brain.archetype;
  assert.notEqual(now, before);
  assert.ok(!taken.has(now), `${now} is already some other bot's build`);
  assert.ok(!msgs.some((m) => m.includes(low.name)), 'a bot changing build is not said in chat');
  // The next life is grown from the new archetype, and the one after that keeps it.
  game._spawn(low);
  assert.equal(low.brain.archetype, now);
  low.points = 9; game._spawn(low);
  assert.equal(low.brain.archetype, now);

  // A run in line with the field keeps the build.
  const mid = rest[0], kept = mid.brain.archetype;
  mid.score = 10;
  game._endRun(mid);
  assert.equal(mid.brain.archetype, kept);
});

test('a bot with nowhere to go keeps its build after a poor run', () => {
  const game = new Game({ bots: 0 });
  const p = game._newPlayer({ name: 'B', bot: true });
  p.brain = new BotBrain(game, p, { seed: 3 });
  p.brain.chooseLoadout();
  const all = new Set(p.brain._archetypes(Math.random).map((x) => x[0]));
  for (let i = 0; i < 3; i++) assert.equal(p.brain.runOver(0, 1, all), null);
  // Judged per level against the lobby's average: three runs each under it, together well under it.
  p.brain.runRates = [];
  assert.equal(p.brain.runOver(0.5, 1, new Set()), null);
  assert.equal(p.brain.runOver(0.5, 1, new Set()), null);
  assert.equal(p.brain.runOver(1.2, 1, new Set()), null, 'a good run breaks the streak');
  p.brain.runRates = [];
  for (let i = 0; i < 2; i++) p.brain.runOver(0.9, 1, new Set());
  assert.equal(p.brain.runOver(0.9, 1, new Set()), null, 'just under average is not failing');
  // No average yet: judged against the floor.
  p.brain.runRates = [];
  p.brain.runOver(0, null, new Set()); p.brain.runOver(0, null, new Set());
  assert.ok(p.brain.runOver(0, null, new Set()));
});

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
  // Free flight: from the left-hand floor up the whole arena to the crown, 50 m above, round the decks and the road.
  { body: 'hover', from: [66, 70], to: [100, 20.4], seconds: 25 },
  // Single jumps (no air jump): up the hill's first ramp, onto the low decks and along their slopes to the ledge
  // by the centre, and a last 4.5 m jump onto the top deck over the spinner.
  { body: 'walker', from: [66, 70], to: [104, 43.9], seconds: 40 },
  // Wheels, no steering in the air: up the three ramps of the hill to the wall terrace, 18 m above the floor.
  { body: 'rover', from: [66, 70], to: [4, 52.4], seconds: 30 },
  // ...and from there one running hop onto the foot of the road and up its first ramp.
  { body: 'rover', from: [66, 70], to: [33, 40.9], seconds: 45 },
];

for (const c of NAV) {
  test(`navigation: ${c.body} reaches a dummy at (${c.to})`, { todo: c.todo }, () => {
    const r = navRun(c);
    assert.ok(!r.died, `${c.body} died after ${(r.t / 60).toFixed(1)} s`);
    assert.ok(r.reached, `${c.body} did not get within reach of (${c.to}) in ${c.seconds} s`);
    console.log(`  ${c.body}: reached in ${(r.t / 60).toFixed(1)} s`);
  });
}

// ---- spacing --------------------------------------------------------------------------------------------------

// Hover bots (invulnerable to each other, so the dummy is the only target any of them will pick) chasing one hover
// dummy in the open air over the left-hand floor; spacing 0 turns the separation off.
function packRun(spacing, { n = 6, weapon = 'sword', seconds = 16, seed = 5 } = {}) {
  const prev = process.env.BOTSYNC;
  process.env.BOTSYNC = '1';
  try {
    return withSeed(seed * 31, () => {
      const game = new Game({ bots: 0 });
      game.runEmpty = true;
      game.botTarget = n + 1;
      const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
      dummy.brain = { think: () => IDLE };
      dummy.respawnAt = 0;
      dummy.mech = new Mech(game.sim, dummy.pid, { body: 'hover', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, 60, 62);
      dummy.mech.hp = dummy.mech.maxHp = 1e9;
      const bots = [];
      for (let i = 0; i < n; i++) {
        const p = game._newPlayer({ name: `B${i}`, bot: true, role: 'bot' });
        p.brain = new BotBrain(game, p, { seed: seed + i, spacing });
        p.respawnAt = 0;
        p.mech = new Mech(game.sim, p.pid, normalizeLoadout({ body: 'hover', modules: ['dash'], weapons: [weapon, 'none'] }, 99), 40 + i * 2.5, 60);
        p.mech.invuln = 1e9;
        bots.push(p);
      }
      let sum = 0, samples = 0, close = 0;
      for (let t = 0; t < seconds * 60; t++) {
        game.tick();
        if (t < seconds * 30 || t % 10) continue;   // the second half, six times a second
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          const a = bots[i].mech, b = bots[j].mech;
          if (!a || !b) continue;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          sum += d; samples++; if (d < 3) close++;
        }
      }
      return { mean: sum / samples, close: close / samples };
    });
  } finally {
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

test('bots after the same target keep clear of each other instead of piling up', () => {
  // (Four packs: one bot of a single pack off on a chase of its own moves the mean by more than the spacing does.)
  const pool = (spacing) => { const r = [5, 12, 19, 26].map((seed) => packRun(spacing, { seed })), avg = (k) => r.reduce((sum, x) => sum + x[k], 0) / r.length; return { mean: avg('mean'), close: avg('close') }; };
  const off = pool(0), on = pool(1);
  console.log(`  six blades on one dummy, four times: mean spacing ${off.mean.toFixed(1)} m -> ${on.mean.toFixed(1)} m, pairs within 3 m ${(off.close * 100).toFixed(0)}% -> ${(on.close * 100).toFixed(0)}%`);
  assert.ok(on.mean > off.mean, `mean spacing ${on.mean.toFixed(2)} m with separation, ${off.mean.toFixed(2)} m without`);
  assert.ok(on.close < off.close * 0.7, `pairs within 3 m: ${(on.close * 100).toFixed(0)}% with separation, ${(off.close * 100).toFixed(0)}% without`);
});

test('the separation pushes away from a neighbour, never from the target', () => {
  const game = new Game({ bots: 0 });
  const make = (name, x, y, body = 'hover') => {
    const p = game._newPlayer({ name, bot: true, role: 'bot' });
    p.mech = new Mech(game.sim, p.pid, { body, material: 'steel', modules: [], weapons: ['none', 'none'] }, x, y);
    return p;
  };
  for (const body of ['hover', 'walker']) {
    const bot = make(`Bot-${body}`, 40, body === 'hover' ? 60 : 70, body);
    bot.brain = new BotBrain(game, bot, { seed: 1 });
    bot.brain.think();
    const y = bot.mech.y;
    const target = make('Target', 38, y), other = make('Other', 42, y);
    bot.brain.target = target.mech;
    const s = bot.brain._separation();
    assert.ok(s.x < -0.2, `${body}: pushed ${s.x.toFixed(2)} away from the neighbour on its right`);
    // The neighbour gone: the target alone, as close, pushes nothing.
    other.mech.destroy(); game.sim.mechs.delete(other.pid);
    const t = bot.brain._separation();
    assert.equal(t.x, 0); assert.equal(t.y, 0);
    // The same mech as the target's neighbour does push once it is not the target.
    bot.brain.target = null;
    assert.ok(bot.brain._separation().x > 0.2, `${body}: pushed away from a non-target on its left`);
    // Spacing 0 turns it off.
    bot.brain.spacing = 0;
    assert.equal(bot.brain._separation().x, 0);
    for (const p of [bot, target]) { p.mech.destroy(); game.sim.mechs.delete(p.pid); }
  }
});

test('bots spread over the targets: a mech other bots are after counts against it', () => {
  const game = new Game({ bots: 0 });
  const mk = (name, x) => {
    const p = game._newPlayer({ name, bot: true, role: 'bot' });
    p.mech = new Mech(game.sim, p.pid, { body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] }, x, 60);
    p.brain = new BotBrain(game, p, { seed: p.pid });
    return p;
  };
  // B is nearer A than E is; C and D (spawn-protected, so nobody's pick) are after B.
  const a = mk('A', 40), b = mk('B', 49), c = mk('C', 30), d = mk('D', 25), e = mk('E', 55);
  c.mech.invuln = d.mech.invuln = 1e9;
  a.brain.think();
  const pick = () => { a.brain.target = null; a.brain._chooseTarget(); return a.brain.target?.pid; };
  assert.equal(pick(), b.pid, 'nobody else after anyone: the nearer one');
  c.brain.target = b.mech; d.brain.target = b.mech;
  assert.equal(pick(), e.pid, 'two others after B: E instead');
  // Already on B, the hysteresis keeps it there against one other bot.
  d.brain.target = null;
  a.brain.target = b.mech; a.brain._chooseTarget();
  assert.equal(a.brain.target?.pid, b.pid, 'kept B');
});

// Skills are rolled around the difficulty one by one (a crack shot may still misjudge a lead), and personality
// spreads over its whole range whatever the difficulty.
test('bots differ: skills scatter round the difficulty, each on its own, and personalities vary', () => {
  let a = 1;
  const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
  const profs = Array.from({ length: 200 }, () => rollProfile(r, 0.5));
  const range = (f) => { const v = profs.map(f); return [Math.min(...v), Math.max(...v)]; };
  for (const k of ['precision', 'lead', 'blade']) {
    const [lo, hi] = range((p) => p.skill[k]);
    assert.ok(lo < 0.25 && hi > 0.75, `${k} barely varies: ${lo.toFixed(2)}..${hi.toFixed(2)}`);
  }
  for (const k of ['focus', 'vengeance', 'caution', 'patience']) {
    const [lo, hi] = range((p) => p.pers[k]);
    assert.ok(lo < 0.15 && hi > 0.85, `${k} barely varies`);
  }
  // Aim and lead are separate skills: plenty of good shots lead badly and the other way round.
  assert.ok(profs.filter((p) => p.skill.precision > 0.6 && p.skill.lead < 0.4).length >= 5);
  assert.ok(profs.filter((p) => p.skill.lead > 0.6 && p.skill.precision < 0.4).length >= 5);
  // Harder bots are better on average.
  const mean = (d, k) => Array.from({ length: 200 }, () => rollProfile(r, d).skill[k]).reduce((t, x) => t + x, 0) / 200;
  assert.ok(mean(0.9, 'lead') > mean(0.2, 'lead') + 0.4);
});

test('a perfect reader of velocity leads exactly; a poor one is off, and its spread is wider', () => {
  const game = new Game({ bots: 0 });
  const p = game._newPlayer({ name: 'B', bot: true });
  const good = new BotBrain(game, p, { seed: 1, difficulty: 1 }), bad = new BotBrain(game, p, { seed: 1, difficulty: 0 });
  good.skill.lead = 1; good.leadBias = 0; good.leadDrift = 0;
  assert.deepEqual(good._leadGain(123), [1, 1]);
  const off = [];
  for (let t = 0; t < 3000; t += 7) off.push(...bad._leadGain(t).map((g) => Math.abs(g - 1)));
  assert.ok(Math.max(...off) > 0.3, 'a poor lead should be well off at times');
  assert.ok(bad.spreadM > good.spreadM * 3);
  // Close up the wobble is capped at a third of the distance on each axis: 3 m off, never more than 1 m (x, y).
  for (let t = 0; t < 600; t += 13) for (const v of bad._spread(t, 3)) assert.ok(Math.abs(v) <= 1 + 1e-9);
});

// Lobbies may run to level 20: a bot grows its build with the points past what its archetype wants.
test('bots spend their points all the way to level 20', () => {
  const game = new Game({ bots: 0 });
  for (let i = 0; i < 30; i++) {
    const p = game._newPlayer({ name: `L${i}`, bot: true });
    const b = new BotBrain(game, p, { seed: 500 + i });
    for (const L of [15, 18, 20]) {
      const lo = b.buildFor(L);
      assert.deepEqual(normalizeLoadout(lo, L), lo, `${b.archetype} at ${L} is not legal`);
      assert.ok(L - loadoutCost(lo) <= 2, `${b.archetype} leaves ${L - loadoutCost(lo)} of ${L} points unspent`);
    }
  }
});

// ---- charge awareness -----------------------------------------------------------------------------------------

// A railgunner that never misses its aim holds the trigger on a bot (both unkillable): the bot reads the charge on
// the barrel pointed at it and gets off the line before the slugs go. Damage taken, with the dodge and without.
function railRun(seed, dodge) {
  const prev = process.env.BOTSYNC, real = BotBrain.prototype._scanCharges;
  process.env.BOTSYNC = '1';
  if (!dodge) BotBrain.prototype._scanCharges = function () { this.dodge = null; };
  try {
    return withSeed(seed * 77, () => {
      const game = new Game({ bots: 0 });
      game.runEmpty = true;
      game.botTarget = 2;
      let bot = null;
      const sh = game._newPlayer({ name: 'Shooter', bot: true, role: 'bot' });
      sh.brain = { think: () => (bot.mech && sh.mech ? { buttons: BTN.FIRE1, aimX: bot.mech.x - sh.mech.x, aimY: bot.mech.y - sh.mech.y } : IDLE) };
      sh.respawnAt = 0;
      sh.mech = new Mech(game.sim, sh.pid, normalizeLoadout({ body: 'walker', material: 'tungsten', weapons: ['railgun', 'none'], reactor: 'plutonium', battery: 'capacitor' }, 99), 60, 66);
      sh.mech.hp = sh.mech.maxHp = 1e9;
      bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
      bot.brain = new BotBrain(game, bot, { seed, difficulty: 0.7 });
      bot.respawnAt = 0;
      bot.mech = new Mech(game.sim, bot.pid, normalizeLoadout({ body: 'hover', modules: ['dash'], weapons: ['gun', 'none'] }, 99), 40, 62);
      bot.mech.hp = bot.mech.maxHp = 1e9;
      let dmg = 0, last = bot.mech.hp;
      for (let t = 0; t < 30 * 60 && bot.mech; t++) {
        game.tick();
        if (bot.mech.hp < last) dmg += last - bot.mech.hp;
        last = bot.mech.hp;
      }
      return { dmg, dodges: bot.brain.stats.dodges || 0 };
    });
  } finally {
    BotBrain.prototype._scanCharges = real;
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

test('bots see a railgun charging at them and dodge the shot', () => {
  let off = 0, on = 0, dodges = 0;
  for (const seed of [1, 2]) { off += railRun(seed, false).dmg; const r = railRun(seed, true); on += r.dmg; dodges += r.dodges; }
  console.log(`  railgun damage taken: ${Math.round(off)} standing in it -> ${Math.round(on)} dodging (${dodges} charges dodged)`);
  assert.ok(dodges > 0, 'never noticed the charge');
  assert.ok(on < off * 0.75, `dodging took ${Math.round(on)} against ${Math.round(off)} without`);
});

// The cloak (shared/parts/modules/cloak.js): a bot does not see a cloaked mech beyond BOT_SIGHT metres once it has
// been out of sight for BOT_MEMORY, loses one it was after, and sees it again close up or when a hit shows it.
test('bots do not see a cloaked mech at range unless it was revealed recently', async () => {
  const { BTN } = await import('../shared/constants.js');
  const { BOT_SIGHT, BOT_MEMORY, ARM_SECONDS, FLICKER_SECONDS } = await import('../shared/parts/modules/cloak.js');
  const game = new Game({ bots: 0 });
  const mk = (name, x, modules = []) => {
    const p = game._newPlayer({ name, bot: true, role: 'bot' });
    p.mech = new Mech(game.sim, p.pid, { body: 'hover', material: 'steel', modules, weapons: ['none', 'none'] }, x, 60);
    p.brain = new BotBrain(game, p, { seed: p.pid });
    return p;
  };
  const a = mk('A', 40), b = mk('B', 50, ['cloak']);
  const step = (n, buttons = 0) => { for (let i = 0; i < n; i++) { b.mech.input = { buttons: i === 0 ? buttons : 0, aimX: 1, aimY: 0 }; game.sim.step(); game.sim.events.length = 0; } };
  a.brain.think();
  const pick = () => { a.brain.target = null; a.brain._chooseTarget(); return a.brain.target?.pid; };
  const put = (x) => { for (const e of b.mech.ents) { const p = e.body.getPosition(); e.body.setTransform({ x: p.x - b.mech.x + x, y: p.y }, e.body.getAngle()); } };
  assert.equal(pick(), b.pid, 'B in plain view');
  step(Math.round((ARM_SECONDS + 0.1) * 60), BTN.CLOAK);
  assert.equal(b.mech.cloak.cloaked(), true);
  assert.equal(pick(), b.pid, 'just vanished: still remembered');
  a.brain.target = b.mech;
  step(Math.round(BOT_MEMORY * 60) + 2);
  assert.equal(pick(), undefined, 'cloaked 10 m off and forgotten: nobody to fight');
  // Already after it: think() drops it at once.
  a.brain.target = b.mech;
  a.brain.think();
  assert.notEqual(a.brain.target, b.mech, 'a target that cloaked out of sight is let go');
  // Close up it shows.
  put(40 + BOT_SIGHT * 0.75);
  assert.equal(pick(), b.pid, `within ${BOT_SIGHT} m it is seen`);
  put(50);
  assert.equal(pick(), undefined);
  // A hit shows it, and it is remembered for a moment after the flicker.
  game.sim.damage(b.mech.core, 2, a.pid, 'kinetic');
  step(1);
  assert.equal(pick(), b.pid, 'flickering after a hit');
  step(Math.round(FLICKER_SECONDS * 60));
  assert.equal(b.mech.cloak.cloaked(), true);
  assert.equal(pick(), b.pid, 'still remembered just after');
  step(Math.round(BOT_MEMORY * 60) + 2);
  assert.equal(pick(), undefined, 'and lost again');
});
