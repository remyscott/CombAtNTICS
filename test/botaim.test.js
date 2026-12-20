// How the bots aim (src/game/bots.js, _steer and _hold): they notice a target, swing over to it, follow it and hold the
// aim there before they shoot, so a person can see it coming. Watched from outside: the barrel, the keys and the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { BotBrain } from '../src/game/bots.js';
import { PARTS, normalizeLoadout } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';

const turn = (a, b) => { const d = (a - b) % (Math.PI * 2); return Math.abs(d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d); };

// One bot with one gun and an unkillable dummy `gap` metres off in the open, `seconds` of it. drive(t, shots): the dummy's
// buttons on that tick. Returns the ticks of the shots, and for every tick how far the barrel points from the dummy
// (metres across at its distance), whether the steady key is down, and how fast the aim turns; until() ends it early.
function duel({ weapon, seed = 3, gap = 14, seconds = 8, drive = () => 0, hp = 1e9, until = () => false }) {
  const prev = process.env.BOTSYNC, random = Math.random;
  process.env.BOTSYNC = '1';   // calibrate at spawn so the run is deterministic
  let a = seed * 77;
  Math.random = () => { a = (a * 16807 + 11) % 2147483647; return a / 2147483647; };
  try {
    const game = new Game({ bots: 0 });
    game.runEmpty = true;
    game.botTarget = 2;      // both players below count as bots, so the game adds or removes none
    const run = { shots: [], off: [], steady: [], rate: [], died: 0 };
    let t = 0;
    const join = (name, loadout, x, y, brain) => {
      const p = game._newPlayer({ name, bot: true, role: 'bot' });
      p.brain = brain(p);
      p.respawnAt = 0;
      p.mech = new Mech(game.sim, p.pid, loadout, x, y);
      p.mech.hp = p.mech.maxHp = 1e9;
      return p;
    };
    const dummy = join('Dummy', normalizeLoadout({ body: 'hover', material: 'tungsten', modules: ['dash'], weapons: ['none', 'none'] }, 99), 60, 62,
      () => ({ think: () => ({ buttons: drive(t, run.shots), aimX: 1, aimY: 0 }) }));
    dummy.mech.hp = dummy.mech.maxHp = hp;
    const bot = join('Bot', normalizeLoadout({ body: 'hover', modules: ['dash'], weapons: [weapon, 'none'], reactor: 'plutonium', battery: 'capacitor' }, 99), 60 - gap, 60,
      (p) => new BotBrain(game, p, { seed }));
    const gun = bot.mech.parts.find((p) => p.slot === 'weapon'), target = dummy.mech;
    const emit = game.sim.emit.bind(game.sim);
    game.sim.emit = (ev) => {
      if ((ev.t === 'shot' || ev.t === 'beamOn') && ev.pid === bot.pid) run.shots.push(t);
      if (ev.t === 'kill' && ev.pid === dummy.pid) run.died ||= t;
      emit(ev);
    };
    for (let last = null; t < seconds * 60 && !run.died && !until(run); t++) {
      game.tick();
      const dx = target.x - bot.mech.x, dy = target.y - bot.mech.y;
      run.off.push(turn(gun.ent.body.getAngle(), Math.atan2(dy, dx)) * Math.hypot(dx, dy));
      run.steady.push((bot.mech.input.buttons & BTN.BRAKE) !== 0);
      const aim = Math.atan2(bot.mech.input.aimY, bot.mech.input.aimX);
      if (last !== null) run.rate.push(turn(aim, last));
      last = aim;
    }
    return run;
  } finally {
    Math.random = random;
    if (prev === undefined) delete process.env.BOTSYNC; else process.env.BOTSYNC = prev;
  }
}

const SEEDS = [1, 2, 3, 4, 5, 6];
// Ticks in a row, up to and with tick t, for which f holds.
const streak = (list, t, f) => { let n = 0; while (t - n >= 0 && f(list[t - n])) n++; return n; };

test('a bot holds its aim on a target before the first shot, longer with the guns that take most of a hull', () => {
  const mean = {};
  for (const [weapon, least] of [['smg', 8], ['gun', 9], ['cannon', 30], ['amr', 30]]) {
    let sum = 0, n = 0;
    for (const seed of SEEDS) {
      const r = duel({ weapon, seed, until: (x) => x.shots.length > 0 });
      if (!r.shots.length) continue;   // (it lost sight of the dummy: nothing to judge)
      const t = r.shots[0], held = streak(r.off, t - 1, (m) => m < 3.5);
      assert.ok(held >= least, `${weapon}, seed ${seed}: fired on tick ${t} with the aim on the target for ${held}`);
      assert.ok(t >= 30, `${weapon}, seed ${seed}: fired ${t} ticks after first sight`);
      sum += t; n++;
    }
    assert.ok(n >= 4, `${weapon}: only ${n} of ${SEEDS.length} bots fired`);
    mean[weapon] = sum / n;
  }
  console.log(`  first shot after ${Object.entries(mean).map(([k, v]) => `${k} ${(v / 60).toFixed(2)} s`).join(', ')}`);
  assert.ok(mean.cannon > mean.smg + 12 && mean.amr > mean.smg + 12, JSON.stringify(mean));
});

test('the wait before a shot goes by what the gun does, and by the bot', () => {
  const game = new Game({ bots: 0 });
  const need = (weapon, reflex, patience) => {
    const p = game._newPlayer({ name: `${weapon}${reflex}${patience}`, bot: true });
    const b = p.brain = new BotBrain(game, p, { seed: 1 });
    b.skill.reflex = reflex; b.pers.patience = patience;
    p.mech = new Mech(game.sim, p.pid, { body: 'hover', material: 'steel', modules: [], weapons: [weapon, 'none'] }, 50, 50);
    b._onSpawn(p.mech);
    const n = b.weapons[0].need / 60;
    return n;
  };
  const guns = Object.values(PARTS).filter((P) => P.meta.slot === 'weapon' && ['ballistic', 'energy'].includes(P.meta.class)).map((P) => P.meta.id);
  for (const id of guns) {
    const n = need(id, 1, 0);
    assert.ok(n >= 0.1, `${id}: ${n} s for the quickest bot`);
    assert.ok(need(id, 0, 1) > n, `${id}: no slower in slow hands`);
  }
  const mid = (id) => need(id, 0.5, 0.5);
  for (const id of ['smg', 'minigun', 'gun', 'plasma']) assert.ok(mid(id) <= 0.35, `${id}: ${mid(id)} s`);
  for (const id of ['shotgun', 'heavy', 'buzzsaw']) assert.ok(mid(id) > 0.25 && mid(id) <= 0.6, `${id}: ${mid(id)} s`);
  for (const id of ['sniper', 'amr', 'cannon', 'howitzer', 'ultraShotgun']) assert.ok(mid(id) >= 0.55 && mid(id) <= 1, `${id}: ${mid(id)} s`);
});

test('the laser is on for the whole of the hold before a scoped shot', () => {
  let shots = 0;
  for (const weapon of ['sniper', 'amr', 'cannon', 'railgun']) for (const seed of SEEDS.slice(0, 4)) {
    // (Moving: the hold is broken and made again.)
    const r = duel({ weapon, seed, seconds: 10, drive: (t) => (Math.floor(t / 70) % 2 ? BTN.LEFT : BTN.RIGHT) });
    for (const t of r.shots) {
      const lit = streak(r.steady, t, (x) => x);
      assert.ok(lit >= 24, `${weapon}, seed ${seed}: shot on tick ${t} with the laser on for ${lit}`);
      shots++;
    }
  }
  assert.ok(shots >= 20, `only ${shots} shots`);
});

test('a scope that goes up stays up long enough to be seen', () => {
  let spells = 0, lit = 0, all = 0;
  for (const weapon of ['sniper', 'heavy', 'cannon', 'howitzer']) for (const seed of SEEDS.slice(0, 3)) {
    const r = duel({ weapon, seed, seconds: 10, drive: (t) => (Math.floor(t / 40) % 2 ? BTN.LEFT : BTN.RIGHT) | (t % 150 < 20 ? BTN.UP : 0) });
    for (let t = 0, n = 0; t < r.steady.length; t++) {
      all++;
      if (r.steady[t]) { n++; lit++; continue; }
      if (n) { spells++; assert.ok(n >= 24, `${weapon}, seed ${seed}: the laser blinked on for ${n} ticks, off on tick ${t}`); }
      n = 0;
    }
  }
  console.log(`  laser on for ${Math.round(100 * lit / all)}% of a duel, ${spells} times let go`);
  assert.ok(lit / all > 0.4, `${(lit / all).toFixed(2)} of the time`);
});

test('a dash by the target puts the shot off', () => {
  let still = 0, dashed = 0, n = 0;
  for (const weapon of ['sniper', 'cannon']) for (const seed of SEEDS) {
    const opt = { weapon, seed, seconds: 10, until: (x) => x.shots.length > 0 };
    const a = duel(opt).shots[0];
    if (!a) continue;
    // Up and away half a second before the shot would have gone: in the middle of the hold.
    const b = duel({ ...opt, drive: (t) => (t >= a - 32 && t < a ? BTN.UP | (t < a - 28 ? BTN.ABILITY : 0) : 0) }).shots[0] ?? 600;
    assert.ok(b > a - 32, 'the same run up to the dash');
    still += a; dashed += b; n++;
  }
  console.log(`  first shot: ${(still / n / 60).toFixed(2)} s at a target standing still, ${(dashed / n / 60).toFixed(2)} s at one that dashes (${n} bots)`);
  assert.ok(n >= 8, `only ${n} bots fired`);
  assert.ok(dashed / n > still / n + 15, `${(dashed / n).toFixed(0)} against ${(still / n).toFixed(0)} ticks`);
});

test('the aim is swung over with an ease, not snapped round', () => {
  for (const seed of SEEDS) {
    // (The first few ticks, before there is a target, it is only putting the gun away.)
    const rate = duel({ weapon: 'gun', seed, seconds: 3 }).rate.slice(6), peak = Math.max(...rate);
    assert.ok(peak > 0.02 && peak < 0.4, `seed ${seed}: ${(peak * 60).toFixed(1)} rad/s`);
    const jerk = Math.max(...rate.slice(1).map((x, i) => Math.abs(x - rate[i])));
    assert.ok(jerk < Math.max(0.06, peak * 0.6), `seed ${seed}: the pace jumps by ${jerk.toFixed(2)} rad/tick (peak ${peak.toFixed(2)})`);
  }
});

test('bots still kill someone standing in the open', () => {
  const took = [];
  for (const weapon of ['gun', 'minigun', 'shotgun', 'cannon', 'sniper', 'plasma']) for (const seed of SEEDS.slice(0, 3)) {
    const r = duel({ weapon, seed, hp: 130, gap: 10, seconds: 30 });
    took.push(r.died ? r.died / 60 : 30);
  }
  took.sort((x, y) => x - y);
  const mid = took[took.length >> 1];
  console.log(`  130 hull gone in ${mid.toFixed(1)} s at the median, ${took.filter((x) => x < 30).length} of ${took.length} within 30 s`);
  assert.ok(mid < 10, `${mid.toFixed(1)} s at the median`);
  assert.ok(took.filter((x) => x < 30).length >= took.length * 0.85);
});
