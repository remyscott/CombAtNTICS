// A lobby: one arena, everyone in it. Owns the authoritative Sim, the players (people and bots), scoring,
// respawns, and what gets sent to whom each tick. The server runs one per lobby (src/game/lobbies.js); each is
// on its own.
//
// Progression: a player has points to build with (startPoints, START_POINTS unless the lobby says otherwise), which is also their mech's level.
// Dying is one more point and a trip back to the hangar (a person stays out until they drop in again). A kill
// adds the victim's level divided by the killer's to the killer's score, which is only a measure of how the run went: it
// buys nothing. Dying in a level MAX_POINTS mech ends the run: the score is announced and the player starts over.
//
// Rank (shared/rank.js): every finished run moves the player's rating towards that run's score per level, scaled by
// how the rest of the lobby is rated next to them. People and bots alike; accounts and bots keep theirs between
// matches (src/accounts.js), a guest's lasts as long as they stay. A person who leaves mid-run pays for it
// (_rankLeave): a flat penalty early in the run, the run worked out early on the lives played later in it.
//
// Bots: a roster of distinct bots (bots.js rosterName: a fixed name each, and from the name a fixed personality and
// build), of whom botTarget less the people present are in the arena at once. The rest wait on the bench. A bot whose
// run ends gives its place to the one that has been out longest (_endRun, _balanceBots); a bot taken out for any other
// reason goes to the back of the bench.
//
// Sandbox (sandbox: true): a lobby to try builds in. Nothing counts (no rating, XP, stats or best runs), people cannot
// hurt each other, each pilot flies whatever level they pick in the hangar (the 'loadout' message's level), a death
// costs nothing and drops them straight back in, and training dummies (dummies.js) stand around taking hits.
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import { MAPS, DEFAULT_MAP } from '../../shared/maps.js';
import { driftSquares, scourEdge, populateSquare, LIVE, SCOUR_SECONDS, SCOUR_MOUTH } from '../../shared/driftmap.js';
import { TRAIL, PLAY } from '../../shared/drift.js';
import { KIND_LIST } from '../../shared/kinds.js';
import { PARTS, normalizeLoadout, randomLoadout, DEFAULT_LOADOUT, START_POINTS, MAX_POINTS } from '../../shared/parts/index.js';
import { encodeEntities, encodeEverything, encodeSnapshot, sharedState, decodeInput, entRec } from '../../shared/protocol.js';
import { TICK_RATE, SNAPSHOT_EVERY, RESPAWN_SECONDS, SPAWN_PROTECTION_SECONDS, sec } from '../../shared/constants.js';
import { BotBrain, rosterName, rosterSlot, rosterSeed, prepareBotMap, forgetBotMap } from './bots.js';
import { runCommand } from './commands.js';
import { GLOBAL_STREAK } from '../../shared/streaks.js';
import { rankOf, rankedRun, abandonedRun, runSize, RATING_PER_POINT, LEAVE_FREE } from '../../shared/rank.js';
import { lookOf, xpForRun, emotesOf, EMOTES, MASTERY, masteryTier, masteryWorn } from '../../shared/cosmetics.js';
import { dummyAt, MAX_DUMMIES } from './dummies.js';
import { WeaponTally } from '../weapon-stats.js';

const PAR_RUNS = 40, PAR_MIN_RUNS = 10;   // finished runs the lobby's par is averaged over; fewer than the minimum and par is 1
const TICK_MS = 1000 / TICK_RATE;
const SCOUR_TICKS = sec(0.25), SCOUR_SHARE = 0.25 / SCOUR_SECONDS;   // the Scour bites four times a second
const SCOUR_BITE = 1.4;   // m a loose thing is into the cutters when they break it
const MAX_QUEUED_INPUTS = 8;
// Inputs that wait their turn are control lag. The fewest left waiting over SLACK_TICKS were never needed against jitter:
// one past SLACK_KEEP is passed over each time, or what a hiccup left queued would stay for the rest of the run.
const SLACK_TICKS = sec(2), SLACK_KEEP = 1;
const MAX_BOTS = 64;
const COLORS = [0x4fc3ff, 0xff6b5a, 0x7dff8a, 0xffd24a, 0xc58bff, 0xff8ad1, 0x5affe0, 0xffa64a, 0x9fb4ff, 0xd4ff5a, 0xff5a9a, 0x6affb0];
const IDLE_INPUT = { buttons: 0, aimX: 1, aimY: 0 };
const HANGAR_SECONDS = 1.5;      // a person's wreck is watched this long before the hangar opens
const SANDBOX_RESPAWN_SECONDS = 1.5;   // a pilot's wreck in the sandbox, before they drop back in
const DUMMY_RESPAWN_SECONDS = 3;
const round2 = (n) => Math.round(n * 100) / 100;
const RUNS_SHOWN = 10;           // rows on the best-runs board
// Numbers in broadcast JSON go out to the millimetre (or milliradian): a full double is 18 characters.
const trim = (_k, v) => (typeof v === 'number' && v % 1 ? Math.round(v * 1000) / 1000 : v);
const some = (list) => (list.length ? list.slice() : undefined);
// A life's tally, from its drop to its wreck: what the between-lives debrief and the run report are made of.
// victims: the pilots killed in it, and mastered: the mastery tier it has earned so far (shared/cosmetics.js MASTERY).
const newLife = (level, tick) => ({ level, kills: 0, score: 0, dealt: 0, taken: 0, start: tick, victims: new Set(), mastered: 0 });

// A Drift lobby's strip seed: its own seed mixed with the second it started (null: the seed as it is), kept under 1e9.
export function driftSeed(seed, startedAt) {
  if (startedAt == null) return seed;
  let h = Math.imul(Math.floor(startedAt / 1000) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (seed + ((h ^ (h >>> 16)) >>> 0)) % 1e9;
}

const EMOTE_GAP = 1500;   // ms between one player's emotes

export class Game {
  // id / name: the lobby this arena is (src/game/lobbies.js; one 'main' lobby unless events add more). startPoints /
  // maxPoints: the run's progression (default shared/upgrades.js). ranked: false keeps its runs off the rating and
  // the best-runs board (an event with odd rules). bots: how many bots are in the arena at once (counting the people
  // present); roster: how many distinct bots take turns there (never fewer than bots; default bots, no rotation).
  // minRating: the rank floor (shared/rank.js) a pilot needs to fly here, 0 for none; bots are held to it too.
  constructor({ accounts = null, mapId = DEFAULT_MAP, bots = 7, roster = bots, id = 'main', name = null, startPoints = START_POINTS, maxPoints = MAX_POINTS, ranked = true, minRating = 0, leaveFree = LEAVE_FREE, sandbox = false, dummies = 0, drift = null, startedAt = Date.now() } = {}) {
    this.accounts = accounts;
    this.id = id;
    if (!MAPS[mapId]) throw new Error(`No map "${mapId}".`);
    // (a map that changes is this lobby's own; DRIFT_SPEED hurries the Drift along and DRIFT_ONLY makes it all one biome, for trying it out)
    // The strip is the lobby's seed mixed with the second it started (startedAt, ms; null: the seed alone), so a lobby
    // that is set up again, or a server that restarts, travels new ground instead of the stretch it began on last time.
    const seed = MAPS[mapId].drift ? driftSeed(drift?.seed ?? MAPS[mapId].drift.seed, startedAt) : undefined;
    this.map = MAPS[mapId].instance ? MAPS[mapId].instance({ ...drift, ...(seed != null && { seed }), ...(process.env.DRIFT_ONLY && { only: process.env.DRIFT_ONLY }), speed: Math.max(0, Number(process.env.DRIFT_SPEED) || drift?.speed || 1) }) : MAPS[mapId];
    this.name = name || this.map.name;
    this.startPoints = startPoints;
    this.maxPoints = Math.max(startPoints, maxPoints);
    this.sandbox = !!sandbox;
    this.ranked = ranked && !this.sandbox;
    this.dummyTarget = this.sandbox ? Math.max(0, Math.min(MAX_DUMMIES, Math.round(Number(dummies) || 0))) : 0;
    this.leaveFree = Math.max(0, Math.round(Number(leaveFree) || 0));   // lives to play before leaving is free of the flat penalty
    this.minRating = Math.max(0, Number(minRating) || 0);
    this.pool = null;           // a BotPool shared with the other lobbies (botpool.js), or null: this arena's own bench
    this.onRuns = null;         // (runs) => {}: the best-runs board changed (the registry tells the other lobbies)
    this.sim = new Sim({ map: this.map });
    if (this.map.drift) {
      this.sim.gateOf = () => this.map.drift.gate(this.sim.tick);   // the sector wall stays in the way until it has risen clear
      this.sim.hullOf = () => this.map.drift.hull(this.sim.tick);   // and the Scour's hull shoves on from behind
      this.sim.digOf = (X, Y, R, S) => this.map.drift.dig(X, Y, R, S);   // and its rock can be dug (blasts: Sim.dig)
    }
    this.sim.onKill = (mech, killerPid) => this._onKill(mech, killerPid);
    // The sandbox: a pilot's weapons hurt dummies and themselves, never another pilot.
    if (this.sandbox) this.sim.canHurt = (by, pid) => !!this.players.get(pid)?.dummy || !this.players.has(by);
    this.map.populate(this.sim);
    this.sim.spawned.length = 0;
    this.players = new Map();   // pid -> player
    this.botTarget = bots;      // population the bots fill up to
    if (bots > 0 && !this.sandbox) prepareBotMap(this);
    this.roster = Math.max(bots, Math.round(Number(roster) || 0));
    this.bench = Array.from({ length: this.roster }, (_, i) => rosterName(i));   // roster bots out of the arena, out longest first
    this._rosterNext = this.roster;   // the next slot to call up if more bots are wanted at once than the roster has
    this._botMemory = new Map();      // name -> what a benched roster bot keeps: a build it switched to, its rating
    this._nextPid = 1;
    this._out = [];             // JSON messages to broadcast at the end of this tick, in order
    this._born = [];            // mechs spawned since the last flush, for its 'tick' message
    this._playersDirty = false;
    this._timer = null;
    this._awake = new WeakSet();
    this._net = sharedState();  // what the snapshots so far have said (each one is coded against the last)
    this._sent = new Map();     // pid -> the Player record everyone has (the list is sent as changes to it)
    this._tallied = 0;          // sim.events already counted into the lives' damage tallies this tick
    this._weapons = new WeaponTally();   // per-weapon telemetry since the last flush (_saveWeapons; src/weapon-stats.js)
    // The loop's own timing since the last pong that asked for it (a client recording its performance, perfrec.js):
    // ticks run, their total and worst ms, ticks over budget, catch-up ticks, and the latest the timer woke.
    this._tickStats = { n: 0, sum: 0, max: 0, over: 0, catchup: 0, late: 0 };
  }

  // ---- loop ----------------------------------------------------------------------------------------------

  start() {
    if (this._timer) return;
    let next = performance.now();
    const loop = () => {
      const now = performance.now();
      if (now - next > 250) next = now;           // fell far behind (debugger, sleep): do not try to catch up
      const st = this._tickStats;
      st.late = Math.max(st.late, now - next);    // how late the timer woke the loop
      let n = 0;
      while (now >= next && n++ < 4) {
        const t0 = performance.now();
        this.tick();
        const ms = performance.now() - t0;
        st.n++; st.sum += ms; st.max = Math.max(st.max, ms);
        if (ms > TICK_MS) st.over++;
        if (n > 1) st.catchup++;                  // ticks run back to back to catch up: their snapshots bunch
        next += TICK_MS;
      }
      this._timer = setTimeout(loop, Math.max(0, next - performance.now() - 1));
    };
    loop();
  }

  stop() { clearTimeout(this._timer); this._timer = null; }

  get humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
  // Bots wanted here at once now, and whether this arena is running and short of one (the pool asks).
  get botsWanted() { return this.sandbox ? 0 : Math.max(0, Math.min(MAX_BOTS, this.botTarget - this.humans)); }
  wantsBot() {
    if (this.humans === 0 && !this.runEmpty) return false;
    let bots = 0;
    for (const p of this.players.values()) if (p.bot && !p.dummy) bots++;
    return bots < this.botsWanted;
  }
  get runLives() { return this.maxPoints - this.startPoints + 1; }   // lives in a run, one at each level

  tick() {
    // Nobody watching: the arena waits.
    if (this.humans === 0 && !this.runEmpty) return;
    const sim = this.sim, tick = sim.tick + 1;
    this._balanceBots();
    if (this.sandbox) this._balanceDummies();
    for (const p of this.players.values()) {
      // A player with the menu open while dead is not dropped back in until they close it.
      if (!p.mech && p.respawnAt && tick >= p.respawnAt && !p.hold) this._spawn(p);
      if (p.bot) { if (p.mech) p.mech.input = p.dummy ? IDLE_INPUT : p.brain.think(); continue; }
      // Inputs are consumed one per tick even while dead, so `ack` always means "everything up to here is done
      // with" and the browser's replay window lines up the moment it respawns.
      if (p.inputs.length) { p.input = p.inputs.shift(); p.ack = p.input.seq; }
      p.slack = Math.min(p.slack ?? Infinity, p.inputs.length);
      const spare = tick % SLACK_TICKS === 0 && p.slack > SLACK_KEEP;
      if (tick % SLACK_TICKS === 0) p.slack = Infinity;
      if (p.inputs.length > 3 || spare) {   // drain a backlog one extra per tick (a key first down in the one passed over still counts)
        const struck = p.input.buttons & ~(p.mech ? p.mech.prev : 0);
        p.input = p.inputs.shift(); p.ack = p.input.seq;
        if (struck) p.input = { ...p.input, buttons: p.input.buttons | struck };
      }
      if (p.mech) p.mech.input = p.input;
    }
    sim.step();
    if (sim.dug?.length) this._dug();
    if (this.map.drift) this._drift();
    this._stockCrates();
    this._flush();
    if (sim.tick % TICK_RATE === 0) this._aliveSecond();
    if (sim.tick % (TICK_RATE * 60) === 0) { this._saveStats(); this._saveWeapons(); }
  }

  _flush() {
    const sim = this.sim;
    // Everything that happened this tick, in the order the browser must take it: entities, then the mechs made of
    // them, then events. at: where rounds were at their first impact / removal (the browser draws them to that
    // point). late / by: removals a browser holds until the past it draws reaches this tick (see Sim.lateGone,
    // goneBy); late is 1 when it is all of del. A mech gone again already (its pilot swapped builds and left between two
    // ticks) is not told of: its pieces are not in add, and a browser would build it and never be told to take it away.
    this._tally();
    this._tallied = 0;
    const late = sim.lateGone, del = sim.despawned;
    const msg = {
      t: 'tick', tick: sim.tick, add: some(sim.spawned.filter((e) => !e.gone).map(entRec)), del: some(del), at: some(sim.marks),
      late: late.length && late.length === del.length && late.every((id, i) => id === del[i]) ? 1 : some(late), by: some(sim.goneBy),
      mech: some(this._born.filter((b) => sim.mechs.get(b.pid)?.core.id === b.ids[0])), ev: some(sim.events),
    };
    if (msg.add || msg.del || msg.at || msg.mech || msg.ev) this._out.unshift(msg);
    sim.spawned.length = 0; sim.despawned.length = 0; sim.marks.length = 0; sim.lateGone.length = 0; sim.goneBy.length = 0;
    sim.events.length = 0; this._born.length = 0;
    if (this._playersDirty) { const msg = this._playerChanges(); if (msg) this._out.push(msg); this._playersDirty = false; }
    const frames = this._out.map((m) => JSON.stringify(m, trim));
    this._out.length = 0;
    let section = null;
    if (sim.tick % SNAPSHOT_EVERY === 0) {
      // Send what moved, plus one last state for anything that just fell asleep.
      const moving = [];
      for (const ent of sim.ents.values()) {
        const awake = ent.body.isAwake() && !ent.body.isStatic();
        // Props hung on the map's own joints (chains, carts) only ever swing, and are drawn between snapshots:
        // half of them go in each snapshot. Never the first or the last word on one, though.
        const skip = awake && !ent.dirty && ent.kind.interp && ent.kind.predict !== false && this._net.ents.has(ent) && ((ent.id + sim.tick / SNAPSHOT_EVERY) & 1);
        if (!skip && (awake || ent.dirty || this._awake.has(ent))) moving.push(ent);
        if (awake) this._awake.add(ent); else this._awake.delete(ent);
        ent.dirty = false;
      }
      section = encodeEntities(moving, [...sim.mechs.values()].filter((m) => m.alive), this._net, sim.tick);
    }
    if (!frames.length && !section) return;
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      // Corked: everything this tick has for a player leaves in one packet, not one per message.
      const socket = p.ws._socket;
      socket?.cork();
      for (const f of frames) send(p.ws, f);
      if (section) {
        const snap = encodeSnapshot(sim.tick, p.ack, p.mech, section, p.own);
        p.own = snap.own;
        send(p.ws, snap.frame);
      }
      socket?.uncork();
    }
  }

  // Damage between mechs this tick into the dealt / taken of the lives involved. Runs before a kill is scored (the
  // blow that killed counts) and before the events go out; _tallied keeps it from counting an event twice.
  _tally() {
    const ev = this.sim.events;
    for (; this._tallied < ev.length; this._tallied++) {
      const e = ev[this._tallied];
      if (e.t !== 'hit' || !e.pid || !(e.d > 0)) continue;
      const victim = this.players.get(e.pid);
      if (victim?.life) victim.life.taken += e.d;
      if (e.by && e.by !== e.pid) {
        const by = this.players.get(e.by);
        if (by?.life) by.life.dealt += e.d;
        if (this._telemetry(by)) this._weapons.hit(by.loadout, by.level, by.bot, e.d);
      }
    }
  }

  // ---- players -------------------------------------------------------------------------------------------

  _newPlayer(fields) {
    const pid = this._nextPid++;
    const p = {
      pid, name: 'Player', color: COLORS[(pid - 1) % COLORS.length], bot: false, guest: true, role: 'player',
      user: null, ws: null, brain: null, mech: null, loadout: DEFAULT_LOADOUT, nextLoadout: null,
      points: this.startPoints, level: this.startPoints, score: 0, runs: 0,
      kills: 0, deaths: 0, streak: 0, bestStreak: 0, ping: 0, respawnAt: this.sim.tick + sec(0.5),
      inputs: [], input: IDLE_INPUT, ack: 0, joinedAt: Date.now(), saved: { kills: 0, deaths: 0, at: Date.now() },
      lastChat: 0, own: null, rating: null, rankRuns: 0, life: null, lives: [], runStart: 0, runLevels: {},
      paint: null, care: null, tag: null, badge: null, wear: null, emotes: [], lastEmote: 0, mastery: {}, skins: null, ...fields,
    };
    // Bots are ranked under their name, so Rivet is still Rivet after a restart.
    const kept = p.bot ? this.accounts?.rankOf({ name: p.name, bot: true }) : p.user?.rank;
    if (kept) { p.rating = kept.rating; p.rankRuns = kept.runs; }
    this.players.set(pid, p);
    this._playersDirty = true;
    return p;
  }

  // user: the session object from accounts.sessionFromRequest. local: true for connections from this machine.
  addClient(ws, user, { local = false } = {}) {
    // One body per account: a second tab takes over from the first.
    for (const old of this.players.values()) if (!old.bot && old.user.sid === user.sid) this.removePlayer(old, 'Signed in from another window.');
    // A bot going by this person's name makes way (another from the bench takes its place).
    for (const b of [...this.players.values()]) if (b.bot && b.rostered && b.name.toLowerCase() === String(user.name).toLowerCase()) this.removePlayer(b);
    // What the account wears (shared/cosmetics.js): its colour is the reactor light; none, and the arena picks one.
    // Emotes are owned, not worn: every one the account has claimed is on its picker.
    const look = lookOf(user.equipped);
    const owned = user.id != null ? this.accounts?.cosmeticsOf?.(user.id)?.owned : null;
    // The mastery skins it has earned, and the tier of each it wears on that weapon.
    const mastery = user.id != null && !user.guest ? this.accounts?.masteryOf?.(user.id) ?? {} : {};
    const p = this._newPlayer({
      name: user.name, guest: user.guest, role: user.role, user, ws, local,
      paint: look.paint, care: look.care, tag: look.tag, badge: look.badge, wear: look.wear, emotes: owned ? emotesOf(owned) : [],
      mastery, skins: masteryWorn(mastery),
      ...(look.color != null ? { color: look.color } : {}),
      loadout: normalizeLoadout(user.loadout || DEFAULT_LOADOUT, this.startPoints),
    });
    ws.on('message', (data, isBinary) => {
      if (p.ws !== ws) return;   // (taken out: what it sent before it heard so still comes in)
      try { isBinary ? this._onInput(p, data) : this._onMessage(p, JSON.parse(data.toString())); }
      catch (err) { console.warn(`bad message from ${p.name}:`, err.message); }
    });
    ws.on('close', () => { if (p.ws === ws) this.removePlayer(p); });
    ws.on('error', () => {});
    const sim = this.sim, dug = this.map.drift?.digState();   // (all that has been dug in the Drift's window, if any)
    send(ws, JSON.stringify({
      t: 'welcome', pid: p.pid, tick: sim.tick, map: this.map.id, ...(this.map.drift && { drift: { k0: this.map.drift.k0, speed: this.map.drift.speed, seed: this.map.drift.seed, height: this.map.drift.height, ...(this.map.drift.only != null && { only: this.map.drift.only }) } }), ...(dug?.sq.length && { dig: dug }), lobby: this.id, rules: { start: this.startPoints, max: this.maxPoints, ...(this.sandbox && { sandbox: true }) }, kinds: KIND_LIST.map((k) => k.name),
      players: this._playerList(), ents: [...sim.ents.values()].filter((e) => !e.gone).map(entRec),
      mechs: [...sim.mechs.values()].map((m) => ({ pid: m.pid, loadout: m.loadout, ids: m.ids, hp: m.hp, maxHp: m.maxHp })),
      runs: this.accounts?.bestRuns(RUNS_SHOWN),
    }));
    // Everything is "new" to this client, including bodies that are asleep.
    send(ws, encodeSnapshot(sim.tick, 0, null, encodeEverything([...sim.ents.values()].filter((e) => !e.gone), [...sim.mechs.values()].filter((m) => m.alive), this._net)).frame);
    if (!p.bot) this.system(`${p.name} joined.`);   // (bots come and go off the bench all the time: not worth a line)
    return p;
  }

  removePlayer(p, reason = null) {
    if (!this.players.delete(p.pid)) return;
    if (p.mech) p.mech.destroy();
    p.mech = null;
    if (!p.bot && p.inRun && !this.sandbox) this._awardXp(p, false);   // a run left part way: its kills and score still count
    this._rankLeave(p);
    this._savePlayer(p);
    if (p.rostered) this._toBench(p);
    if (p.ws) {
      const ws = p.ws; p.ws = null;
      if (reason) send(ws, JSON.stringify({ t: 'kicked', reason }));
      try { ws.close(); } catch {}
    }
    if (!p.bot) this.system(`${p.name} left.`);
    this._playersDirty = true;
  }

  _balanceBots() {
    // A bot whose run is over (and is down) gives its place to the one that has been on the bench longest.
    for (const p of [...this.players.values()]) {
      if (!p.retire) continue;
      p.retire = false;
      if (p.mech || p.inRun) continue;   // (back in already)
      const moving = this._mustMove(p);
      if (!moving && !this._benchName()) continue;   // (nobody left to come in)
      this.removePlayer(p);
      // Said nowhere: the chat is for people, and the bench turns over every few minutes.
      this._addBot();
    }
    const bots = [...this.players.values()].filter((p) => p.bot && !p.dummy);
    const want = this.botsWanted;
    if (bots.length < want && this.sim.tick % 30 === 0) this._addBot();
    else if (bots.length > want) this.removePlayer(bots[bots.length - 1]);
  }

  // The sandbox's dummies, as many as dummyTarget: made once someone is here, kept while the arena runs.
  _balanceDummies() {
    const dummies = [...this.players.values()].filter((p) => p.dummy);
    for (let i = dummies.length; i < this.dummyTarget; i++) {
      const d = dummyAt(i);
      this._newPlayer({ name: d.name, bot: true, dummy: true, guest: false, role: 'bot', loadout: d.loadout, points: d.level, level: d.level, color: 0x9aa3ad });
    }
    for (let i = dummies.length - 1; i >= this.dummyTarget; i--) this.removePlayer(dummies[i]);
  }

  // The first name on the bench nobody here is using (people's names are never taken), or null.
  _benchName() {
    const used = new Set([...this.players.values()].map((q) => q.name.toLowerCase()));
    if (this.pool) return this.pool.nameFor(this, used);
    return this.bench.find((n) => !used.has(n.toLowerCase())) ?? null;
  }

  // A roster bot into the arena: the one out longest, or with the bench empty the next slot of the roster. Its seed
  // comes from its name, so it plays and builds as it always has; a build it switched to is given back.
  _addBot() {
    let name = this.pool ? this.pool.take(this, new Set([...this.players.values()].map((q) => q.name.toLowerCase()))) : this._benchName();
    if (this.pool) { if (!name) return null; }   // (a ranked lobby, and nobody rated for it waiting)
    else if (name) this.bench.splice(this.bench.indexOf(name), 1);
    else {
      const used = new Set([...this.players.values()].map((q) => q.name.toLowerCase()));
      do name = rosterName(this._rosterNext++); while (used.has(name.toLowerCase()));
    }
    const p = this._newPlayer({ name, bot: true, guest: false, role: 'bot', rostered: true });
    p.brain = new BotBrain(this, p, { seed: rosterSeed(name), slot: rosterSlot(name) });
    const mem = (this.pool?.memory ?? this._botMemory).get(name);
    if (mem) {
      if (mem.archPick) { p.brain._archPick = mem.archPick; p.brain._buildSeed = mem.buildSeed; }
      if (mem.runRates) p.brain.runRates = [...mem.runRates];   // its record with this build goes where it goes
      if (p.rating == null && mem.rating != null) { p.rating = mem.rating; p.rankRuns = mem.rankRuns; }
    }
    return p;
  }

  // A roster bot out of the arena, to the back of the bench, with what it keeps for next time.
  _toBench(p) {
    const b = p.brain;
    const mem = { archPick: b?._archPick ?? null, buildSeed: b?._buildSeed, rating: p.rating, rankRuns: p.rankRuns, runRates: b?.runRates ? [...b.runRates] : null };
    if (this.pool) { this.pool.release(p.name, mem); return; }
    this._botMemory.set(p.name, mem);
    if (!this.bench.includes(p.name)) this.bench.push(p.name);
  }

  // A bot at the end of its run that belongs elsewhere: true when its rating has fallen under this lobby's floor, or
  // the higher lobby that wants it (each bot queues for the highest lobby it can). Otherwise null.
  _mustMove(p) {
    if (!p.bot || !p.rostered) return null;
    if (this.pool && !this.pool.has(p.name)) return 'gone';   // (the admin made the bots fewer)
    if (this.minRating && !(p.rating != null && p.rating >= this.minRating)) return true;
    return this.pool?.betterHome(this, p.rating) ?? null;
  }

  // Every roster bot out to the bench (a pooled lobby nobody is in: its bots go and play where people are).
  benchBots() {
    for (const p of [...this.players.values()]) if (p.bot && p.rostered) this.removePlayer(p);
  }

  _spawn(p) {
    if (p.nextLoadout) { p.loadout = p.nextLoadout; p.nextLoadout = null; }
    // A bot grows one build: the same idea every life, with whatever its points buy of it.
    if (p.bot && !p.dummy) {
      if (p.botPoints !== p.points) { p.botPoints = p.points; p.botLoadout = normalizeLoadout(p.brain?.buildFor?.(p.points) ?? randomLoadout(Math.random, p.points), p.points); }
      p.loadout = p.botLoadout;
    }
    const [x, y] = this._spawnPoint();
    p.respawnAt = 0;
    p.hold = false;
    p.inRun = true;       // the run is on from its first drop until it ends
    p.level = p.points;
    if (!p.lives.length && !p.runStart) { p.runStart = Date.now(); p.runLevels = {}; }
    (p.runLevels ||= {})[p.level] = p.loadout;   // the run's build, level by level (kept with the run: _recordRun)
    p.life = newLife(p.level, this.sim.tick);
    p.mech = new Mech(this.sim, p.pid, p.loadout, x, y, null, p.level);
    p.mech.invuln = sec(SPAWN_PROTECTION_SECONDS);
    this._born.push({ pid: p.pid, loadout: p.loadout, ids: p.mech.ids, x, y, hp: p.mech.hp, maxHp: p.mech.maxHp });
    this._playersDirty = true;
  }

  // The spawn point farthest from every living mech.
  _spawnPoint() {
    let best = this.map.spawns[0], bestD = -1;
    for (const s of this.map.spawns) {
      let d = 1e9;
      for (const m of this.sim.mechs.values()) d = Math.min(d, Math.hypot(m.x - s[0], m.y - s[1]));
      d += Math.random() * 6;
      if (d > bestD) { bestD = d; best = s; }
    }
    return best;
  }

  _onKill(mech, killerPid) {
    const victim = this.players.get(mech.pid);
    if (!victim) return;
    this._tally();
    victim.mech = null;
    victim.deaths++;
    if (this._telemetry(victim)) this._weapons.death(victim.loadout, victim.level, victim.bot);
    const ended = victim.streak;
    victim.streak = 0;
    victim.respawnAt = this.sim.tick + sec(victim.dummy ? DUMMY_RESPAWN_SECONDS : victim.bot ? RESPAWN_SECONDS : this.sandbox ? SANDBOX_RESPAWN_SECONDS : HANGAR_SECONDS);
    // Back to the hangar: a person stays out until they drop in again (the browser lifts the hold). Not in the
    // sandbox, where a death costs nothing and the pilot goes straight back in.
    if (!victim.bot && !this.sandbox) victim.hold = true;
    victim.swap = false;
    const level = victim.level;
    const killer = this.players.get(killerPid);
    // The kill counts for the killer before either life is written down, so a trade shows on both.
    if (killer && killer !== victim) {
      killer.score += level / Math.max(1, killer.level);
      killer.kills++;
      if (this._telemetry(killer)) this._weapons.kill(killer.loadout, killer.level, killer.bot);
      killer.streak++;
      killer.bestStreak = Math.max(killer.bestStreak, killer.streak);
      if (killer.life) { killer.life.kills++; killer.life.score += level / Math.max(1, killer.level); killer.life.victims.add(victim.pid); }
      this._mastery(killer);
    }
    const kev = this.sim.events.findLast((e) => e.t === 'kill' && e.pid === mech.pid);
    const life = this._closeLife(victim, killer && killer !== victim ? killer : null, kev?.cause);
    const run = { ...this._runSoFar(victim), log: victim.lives.slice(-this.runLives) };
    if (this.sandbox) { /* the level flown is the pilot's pick: a death neither moves it nor ends a run */ }
    else if (level >= this.maxPoints) this._endRun(victim);
    else victim.points = Math.min(this.maxPoints, victim.points + 1);
    if (victim.ws) send(victim.ws, JSON.stringify({ t: 'respawn', at: victim.respawnAt, points: victim.points, life, run }));
    // A streak worth calling out (one everyone heard) gets its end said too, when a person was in it. (The streak
    // itself is not said in chat: the announcer calls it and the banner shows it.)
    if (ended >= GLOBAL_STREAK && !this.sandbox && (!victim.bot || (killer && !killer.bot))) {
      this.system(killer && killer !== victim ? `${killer.name} ended ${victim.name}'s ${ended}x streak.` : `${victim.name}'s ${ended}x streak ended.`);
    }
    if (killer && killer !== victim) {
      // (Scored above: worth the victim's level over the killer's, so punching up pays and farming starters does not.)
      // The browser calls the streak (announcer.js): it rides on this kill's event, not yet sent this tick.
      if (kev) kev.n = killer.streak;
    }
    this._playersDirty = true;
  }

  // Kill-streak mastery (shared/cosmetics.js): this life's kills, in a ranked lobby and against enough different
  // pilots, earn the next tier of a skin for each weapon the killer is carrying. A tier that is the account's best
  // with that weapon is kept and put on at once: the weapon changes in the killer's hands.
  _mastery(p) {
    const life = p.life;
    if (!this.ranked || !life || p.bot || p.guest || p.user?.id == null || !this.accounts?.earnMastery) return;
    const tier = masteryTier(life.kills, life.victims.size, true);
    if (tier <= life.mastered) return;
    life.mastered = tier;
    for (const id of new Set(p.loadout.weapons)) {
      if (id === 'none' || !this._db('mastery', () => this.accounts.earnMastery(p.user.id, id, tier))) continue;
      p.mastery = { ...p.mastery, [id]: { tier, worn: tier } };
      const m = MASTERY[tier - 1];
      this.system(`${p.name}'s ${PARTS[id]?.meta.name ?? id} is ${m.name}: ${m.kills} kills in one life.`);
    }
    p.skins = masteryWorn(p.mastery);
    this._playersDirty = true;
  }

  // The life that just ended, written into the run's log: { n (1 = the run's first), level, kills, score, dealt,
  // taken, seconds, by: { name, level, color } | null, cause }.
  _closeLife(p, killer, cause) {
    const l = p.life || newLife(p.level, this.sim.tick);
    p.life = null;
    const rec = {
      n: Math.max(1, Math.min(this.runLives, p.level - this.startPoints + 1)), level: p.level, kills: l.kills, score: round2(l.score),
      dealt: Math.round(l.dealt), taken: Math.round(l.taken), seconds: Math.round((this.sim.tick - l.start) / TICK_RATE),
      by: killer ? { name: killer.name, level: killer.level, color: killer.color } : null, cause: cause || null,
    };
    p.lives.push(rec);
    if (p.lives.length > this.runLives * 2) p.lives.shift();   // admins can hand out levels; the log stays bounded
    return rec;
  }

  // Where the run stands: { lives (in a run), score, kills, deaths, bestStreak, seconds, rating, pace }. pace: what
  // the run is worth to the rating so far (score per life played x RATING_PER_POINT, before the lobby factor).
  _runSoFar(p) {
    const played = Math.max(1, p.lives.length);
    return {
      lives: this.runLives, score: round2(p.score), kills: p.kills, deaths: p.deaths, bestStreak: p.bestStreak,
      seconds: p.runStart ? Math.round((Date.now() - p.runStart) / 1000) : 0,
      rating: p.rating == null ? null : Math.round(p.rating), pace: Math.round(p.score / played * RATING_PER_POINT),
    };
  }

  // The last life of a run is over: say how it went, and start the player again from nothing.
  _endRun(p) {
    if (!p.bot) this.system(`${p.name} finished a run with a score of ${round2(p.score)} (${p.kills} ${p.kills === 1 ? 'kill' : 'kills'}).`);
    const rank = this._rankRun(p);
    const run = this._runSoFar(p);
    if (p.ws) send(p.ws, JSON.stringify({
      t: 'over', score: round2(p.score), kills: p.kills, deaths: p.deaths, bestStreak: p.bestStreak, rank,
      seconds: run.seconds, lives: p.lives.slice(-this.runLives), levels: this.runLives, place: this.ranked ? this._placeOf(p) : null,
      xp: p.bot ? null : this._awardXp(p, true),
    }));
    this._savePlayer(p);
    this._recordRun(p);
    // Score per level of the run (one life at each level from the first to the last), kept to judge the next by.
    const rate = p.score / this.runLives;
    if (p.bot && p.brain?.runOver) {
      const others = [...this.players.values()].filter((q) => q !== p);
      // The lobby's average score per level: its last finished runs once there are enough (_parRuns, each a score over
      // this lobby's lives), else the others' last runs here, else none yet.
      const field = others.map((q) => q.lastRunRate).filter((r) => r != null);
      const pool = this._parRuns?.length >= PAR_MIN_RUNS ? this._parRuns : field;
      const avg = pool.length ? pool.reduce((a, b) => a + b, 0) / pool.length : null;
      const taken = new Set(others.map((q) => q.bot && q.brain?.archetype).filter(Boolean));
      const next = p.brain.runOver(rate, avg, taken);
      if (next) p.botPoints = null;
    }
    p.lastRunRate = rate;
    p.runs++;
    p.inRun = false;
    p.points = this.startPoints;
    p.score = 0; p.kills = 0; p.deaths = 0; p.streak = 0; p.bestStreak = 0;
    p.lives = []; p.runStart = 0; p.runLevels = {};
    p.saved = { kills: 0, deaths: 0, at: Date.now() };
    p.loadout = normalizeLoadout(p.nextLoadout || p.loadout, this.startPoints);
    p.nextLoadout = null;
    // A roster bot with someone waiting on the bench makes way for them before its next drop (_balanceBots). The run
    // is over, so this is no leaving mid-run (and bots never pay for that anyway: _rankLeave).
    if (p.bot && p.rostered && (this._benchName() || this._mustMove(p))) p.retire = true;
  }

  _playerList() {
    return [...this.players.values()].map((p) => ({
      pid: p.pid, name: p.name, color: p.color, bot: p.bot, dummy: !!p.dummy, guest: p.guest, role: p.role,
      kills: p.kills, deaths: p.deaths, streak: p.streak, bestStreak: p.bestStreak, alive: !!p.mech, loadout: p.loadout,
      points: p.points, level: p.level, score: round2(p.score), rank: p.rating == null ? null : Math.round(p.rating),
      paint: p.paint, care: p.care, tag: p.tag, badge: p.badge, wear: p.wear, skins: p.skins,
    }));
  }

  // The player list as changes to what everyone already has: { t: 'players', up: [{ pid, ...fields that changed }], del: [pid] }.
  _playerChanges() {
    const up = [], del = [], sent = this._sent;
    for (const rec of this._playerList()) {
      rec.loadout = JSON.stringify(rec.loadout);
      const old = sent.get(rec.pid), d = { pid: rec.pid };
      let n = 0;
      for (const k in rec) if (!old || old[k] !== rec[k]) { d[k] = k === 'loadout' ? JSON.parse(rec[k]) : rec[k]; n++; }
      if (n) up.push(d);
      sent.set(rec.pid, rec);
    }
    for (const pid of sent.keys()) if (!this.players.has(pid)) { del.push(pid); sent.delete(pid); }
    return up.length || del.length ? { t: 'players', up: some(up), del: some(del) } : null;
  }

  // Ground the step dug away (Sim.dig: blasts, so far). The sim has its new fixtures already; every browser is told in
  // one message, four whole numbers a dig, and does the same digs. It goes before this tick's own message and before
  // any step of the window, as the server took them: a dig taken after a step could reach the square that step built.
  _dug() {
    this.broadcast({ t: 'dig', tick: this.sim.tick, d: this.sim.dug });
    this.sim.dug = [];
  }

  // The Drift (shared/driftmap.js): the arena creeps along its strip. When it has gone a whole square the window
  // steps on: the ground is rebuilt a square further along (the browsers do the same when they are told), what stands
  // in the new square is put there, and whatever was left in the square that went is gone with it. Behind the arena
  // the Scour follows at the drift's own pace: its cutters wear down any mech they have passed and break up whatever
  // else they reach, and its hull, SCOUR_MOUTH behind them, stops everything (Sim.hullOf).
  _drift() {
    const sim = this.sim, d = this.map.drift;
    if (Math.floor(driftSquares(this.map, sim.tick)) > d.k0) {
      const was = this.map.navId;
      d.stand(d.k0 + 1);
      sim.setSolids(this.map.solids);
      populateSquare(sim, d.strip, d.k0 + LIVE - 1);
      const x0 = this.map.bounds.x0;
      for (const ent of sim.ents.values()) {
        if (ent.gone || ent.body.getPosition().x >= x0) continue;
        if (ent.mech) { if (ent.kind.vital) sim.killMech(ent.mech, 0, 'scour'); } else sim.despawn(ent);
      }
      forgetBotMap(was);
      this.broadcast({ t: 'drift', k0: d.k0, open: d.k0 + TRAIL + PLAY - 1 });
    }
    if (sim.tick % SCOUR_TICKS === 0) {
      const edge = scourEdge(this.map, sim.tick), hull = edge - SCOUR_MOUTH;
      for (const m of sim.mechs.values()) {
        if (!m.alive || m.x >= edge) continue;
        if (m.x < hull) { sim.killMech(m, 0, 'scour'); continue; }   // (squeezed in under the hull)
        // (no shield or armour holds the Scour off: whatever part of a bite one stops is taken all the same)
        const bite = m.maxHp * SCOUR_SHARE, left = m.hp - bite;
        if (left <= 0) sim.killMech(m, 0, 'scour'); else { sim.damage(m.core, bite, 0, 'scour'); if (m.alive && m.hp > left) m.hp = left; }
      }
      // Everything else goes to the cutters once they are well over it: what can break breaks (a barrel goes off), the
      // rest is gone. What already lies under the hull was never seen to go.
      for (const ent of [...sim.ents.values()]) {
        if (ent.gone || ent.mech || ent.kind.fx) continue;
        const x = ent.body.getPosition().x, proj = ent.kind.cat === 'proj';
        if (x >= (proj ? hull - 0.5 : edge - SCOUR_BITE)) continue;
        if (!proj && x >= hull && ent.hp != null) { ent.hp = Math.min(ent.hp, 1); sim.damage(ent, 1); }
        if (!ent.gone) sim.despawn(ent);
      }
    }
  }

  _stockCrates() {
    if (this.sim.tick % sec(2.5) !== 0) return;
    let crates = 0;
    for (const ent of this.sim.ents.values()) if (ent.kind.name === 'crate' || ent.kind.name === 'barrel') crates++;
    if (crates >= this.map.crateTarget) return;
    const [x, y] = this.map.crateDrops[Math.floor(Math.random() * this.map.crateDrops.length)];
    this.sim.spawn(Math.random() < 0.2 ? 'barrel' : 'crate', { x: x + Math.random() * 2 - 1, y, w: Math.random() * 4 - 2 });
  }

  // ---- messages ------------------------------------------------------------------------------------------

  _onInput(p, data) {
    const input = decodeInput(data);
    if (!input) return;
    // Full (a burst after a stall): the newest takes the last one's place, with what was down in it, so no tap is lost.
    if (p.inputs.length >= MAX_QUEUED_INPUTS) input.buttons |= p.inputs.pop().buttons;
    p.inputs.push(input);
  }

  _onMessage(p, msg) {
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === 'ping') {
      // The client reports its last round trip; the pong carries everyone's, for the scoreboard.
      const rtt = Math.round(Number(msg.rtt));
      if (rtt > 0) p.ping = Math.min(rtt, 9999);
      const pings = [];
      for (const q of this.players.values()) if (q.ping > 0 && !q.bot) pings.push([q.pid, q.ping]);
      const pong = { t: 'pong', c: msg.c, tick: this.sim.tick, pings };
      if (msg.perf) {
        const st = this._tickStats;
        pong.srv = { n: st.n, mean: st.n ? Math.round((st.sum / st.n) * 100) / 100 : 0, max: Math.round(st.max * 10) / 10, over: st.over, catchup: st.catchup, late: Math.round(st.late * 10) / 10 };
        this._tickStats = { n: 0, sum: 0, max: 0, over: 0, catchup: 0, late: 0 };
      }
      send(p.ws, JSON.stringify(pong));
    }
    else if (msg.t === 'loadout') {
      if (this.sandbox) return this._sandboxLoadout(p, msg);
      p.nextLoadout = normalizeLoadout(msg.loadout, p.points);
      if (p.user.id != null && this.accounts) this.accounts.saveLoadout(p.user.id, p.nextLoadout);
      // In the hangar before the first spawn, or dead: take it right away.
      if (!p.mech) { p.loadout = p.nextLoadout; this._playersDirty = true; }
    } else if (msg.t === 'hold') {
      p.hold = !!msg.on;
      if (!p.hold && p.swap) this._swap(p);   // the sandbox: the menu closed on a changed build
    }
    else if (msg.t === 'chat') this._onChat(p, msg.text, msg.to === 'all');
    else if (msg.t === 'emote') this._onEmote(p, msg.id);
  }

  // The sandbox: the pilot flies the level they ask for (any of the lobby's), and a new build goes on at once:
  // dead or not in yet, it is the one dropped in with; flying, it swaps in when the menu closes (the hold lifts).
  // Nothing is saved to the account: what is tried here is not what the pilot flies elsewhere.
  _sandboxLoadout(p, msg) {
    const asked = Math.round(Number(msg.level));
    p.points = Number.isFinite(asked) ? Math.max(this.startPoints, Math.min(this.maxPoints, asked)) : this.maxPoints;
    p.nextLoadout = normalizeLoadout(msg.loadout, p.points);
    this._playersDirty = true;
    if (!p.mech) { p.loadout = p.nextLoadout; p.level = p.points; return; }
    if (JSON.stringify(p.nextLoadout) === JSON.stringify(p.loadout) && p.level === p.points) { p.nextLoadout = null; p.swap = false; return; }
    p.swap = true;
    if (!p.hold) this._swap(p);
  }
  // The flying mech scrapped quietly (no wreck, no kill) and the new build dropped in at a spawn point.
  _swap(p) {
    p.swap = false;
    if (!p.mech) return;
    p.mech.destroy();
    p.mech = null;
    p.life = null;
    this._spawn(p);
  }

  // An emote the player owns, over their mech for everyone, at most one every EMOTE_GAP ms; only while they have one.
  _onEmote(p, id) {
    const now = Date.now();
    if (typeof id !== 'string' || !Object.hasOwn(EMOTES, id) || !p.emotes.includes(id) || !p.mech || now - p.lastEmote < EMOTE_GAP) return;
    p.lastEmote = now;
    this.broadcast({ t: 'emote', pid: p.pid, id });
  }

  // all: said to everyone on the site (the global chat, src/chat.js), not just this arena; it comes back to every
  // arena as a 'global' line (Lobbies.sayGlobal).
  _onChat(p, raw, all = false) {
    if (typeof raw !== 'string') return;
    const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    const now = Date.now();
    if (!text || now - p.lastChat < 600) return;
    p.lastChat = now;
    if (text.startsWith('/')) return this._command(p, text.slice(1).split(/\s+/));
    if (p.user.chatBanned) return this.tell(p, 'You are muted.');
    if (all) return this.sayAll(p, text);
    this.broadcast({ t: 'chat', from: p.name, pid: p.pid, text, role: p.role });
  }
  sayAll(p, text) {
    const chat = this.globalChat?.();
    if (!chat || p.bot) return this.tell(p, 'The global chat is not available here.', 'error');
    try { chat.post(p.user, { text }); } catch (err) { this.tell(p, err.message, 'error'); }
  }

  // The commands themselves live in commands.js.
  _command(p, parts) { runCommand(this, p, parts); }

  broadcast(msg) {
    const frame = JSON.stringify(msg);
    for (const p of this.players.values()) if (p.ws) send(p.ws, frame);
  }
  // Every console here emptied (the HUD's 'clear' frame), then one system line saying why.
  clearChat(text) { this.broadcast({ t: 'chat', role: 'clear', from: '', text: '' }); this.system(text); }
  system(text) { this.broadcast({ t: 'chat', from: '', text, role: 'system' }); }
  tell(p, text, role = 'system') { if (p.ws) send(p.ws, JSON.stringify({ t: 'chat', from: '', text, role })); }

  // ---- persistence ---------------------------------------------------------------------------------------

  // Lives and runs end inside a tick, and nothing catches what a tick throws: a write the database will not take (locked,
  // disk full) is said in the log and lost, not the server with every arena in it. Returns what `fn` does, or null.
  _db(what, fn) {
    try { return fn(); } catch (err) { console.error(`${what} not saved:`, err.message); return null; }
  }

  _savePlayer(p) {
    if (p.bot || this.sandbox || !this.accounts || p.user.id == null) return;
    const now = Date.now();
    this._db('stats', () => {
      this.accounts.recordStats(p.user.id, {
        kills: p.kills - p.saved.kills, deaths: p.deaths - p.saved.deaths,
        seconds: Math.round((now - p.saved.at) / 1000), streak: p.bestStreak,
      });
      p.saved = { kills: p.kills, deaths: p.deaths, at: now };   // (not saved: they go with the next lot)
    });
  }
  // Account XP for a run (shared/cosmetics.js xpForRun). finished: played to the end. -> { gained, parts, before,
  // after, runs, kept } (kept: false for a guest, whose XP goes nowhere: before and after are 0).
  _awardXp(p, finished) {
    const run = { kills: p.kills, score: p.score, finished };
    const got = p.user?.id != null && this.accounts?.awardRun ? this._db('xp', () => this.accounts.awardRun(p.user.id, run)) : null;
    if (got) { p.user.xp = got.after; return { ...got, kept: true }; }
    const { total, parts } = xpForRun(run);
    return { gained: total, parts, before: 0, after: 0, runs: 0, kept: false };
  }

  // A complete run of this lobby: one life at every level from the start to the last, in order. Only these go on the
  // best-runs board.
  _completeRun(p) {
    return p.lives.length === this.runLives && p.lives.every((l, i) => l.level === this.startPoints + i);
  }
  // A complete run onto the best-runs board (ranked by points per life; each player keeps their top two there), and
  // the new board out to everyone.
  _recordRun(p) {
    if (!this.accounts || !this.ranked || !this._completeRun(p)) return;
    const runs = this._db('run', () => {
      this.accounts.recordRun({ userId: p.bot ? null : p.user?.id ?? null, name: p.name, score: p.score, lives: this.runLives, kills: p.kills, bot: p.bot, loadout: p.loadout, levels: p.runLevels });
      return this.accounts.bestRuns(RUNS_SHOWN);
    });
    if (!runs) return;
    this.broadcast({ t: 'runs', runs });
    this.onRuns?.(runs);
  }
  // Where this run would sit on the best-runs board (by points per life) as it stood before the run went onto it
  // (1 = top), or null: also for a run that is not complete, which does not go on.
  _placeOf(p) {
    const board = this._db('place on the board', () => this.accounts?.bestRuns?.(RUNS_SHOWN));
    if (!board || !(p.score > 0) || !this._completeRun(p)) return null;
    const perLife = Math.round(p.score / this.runLives * 100) / 100;
    const i = board.findIndex((r) => perLife > r.perLife);
    return i >= 0 ? i + 1 : board.length < RUNS_SHOWN ? board.length + 1 : null;
  }
  // The run just finished moves the player's rating (shared/rank.js). Returns { before, after, target, factor, par,
  // runs, size (the share of a classic run's step this lobby's run length moves) }.
  // The lobby's par: the score per level its finished runs have averaged lately (people and bots), which a run is
  // read against (shared/rank.js), so that "an average run" means average for this lobby and a closed lobby's
  // ratings cannot all drift the same way. 1 until enough runs have finished here to say.
  _par() {
    const n = this._parRuns?.length || 0;
    if (n < PAR_MIN_RUNS) return 1;
    return Math.max(0.5, Math.min(2, this._parRuns.reduce((a, b) => a + b, 0) / n));
  }
  _rankRun(p) {
    if (!this.ranked) return null;
    const par = this._par();
    (this._parRuns ||= []).push(p.score / this.runLives);
    if (this._parRuns.length > PAR_RUNS) this._parRuns.shift();
    // The lobby the run was played in: everyone else who has a rating.
    const lobby = [];
    for (const q of this.players.values()) if (q !== p && q.rating != null) lobby.push(q.rating);
    const r = rankedRun({ rating: p.rating, runs: p.rankRuns, score: p.score, levels: this.runLives, lobby, par });
    const was = p.rating == null ? null : rankOf(p.rating), now = rankOf(r.after);
    p.rating = r.after;
    p.rankRuns++;
    if (!p.bot && p.user) p.user.rank = { rating: r.after, peak: Math.max(r.after, p.user.rank?.peak ?? 0), runs: p.rankRuns };
    this._db('rank', () => this.accounts?.recordRanked({
      userId: p.bot ? null : p.user?.id ?? null, name: p.name, bot: p.bot, score: p.score, kills: p.kills, before: r.before, after: r.after,
    }));
    if (p.bot) { /* bots' ranks move all day: the leaderboard shows them, the chat does not */ }
    else if (!was) this.system(`${p.name} is ranked ${now.name}.`);
    else if (now.major > was.major) this.system(`${p.name} was promoted to ${now.base}.`);
    else if (now.major < was.major) this.system(`${p.name} dropped to ${now.base}.`);
    this._playersDirty = true;
    return { before: r.before, after: r.after, target: r.target, factor: r.factor, par: Math.round(par * 100) / 100, runs: p.rankRuns, size: Math.round(runSize(this.runLives) * 100) / 100 };
  }
  // A person leaving with a run under way (shared/rank.js abandonedRun). Bots are only ever removed by the server.
  _rankLeave(p) {
    if (p.bot || !p.inRun || !p.user) return;
    p.inRun = false;
    if (!this.ranked) return;
    const lobby = [];
    for (const q of this.players.values()) if (q !== p && q.rating != null) lobby.push(q.rating);
    // Nobody else here, people or bots (the last bot made the cut no longer and left): nothing to pay for leaving.
    const alone = [...this.players.values()].every((q) => q === p);
    const r = abandonedRun({ rating: p.rating, runs: p.rankRuns, score: p.score, life: p.points - this.startPoints + 1, levels: this.runLives, lobby, par: this._par(), free: this.leaveFree, alone });
    if (!r) return;
    p.rating = r.after;
    if (r.kind === 'early') p.rankRuns++;
    this._db('rank', () => this.accounts?.recordRanked({ userId: p.user.id ?? null, name: p.name, score: p.score, kills: p.kills, before: r.before, after: r.after, kind: r.kind }));
  }
  // An account that no longer exists (deleted from the profile page) leaves the arena.
  dropUser(sid, reason = 'That account was deleted.') {
    for (const p of [...this.players.values()]) if (!p.bot && p.user?.sid === sid) { p.user = { ...p.user, id: null }; p.inRun = false; this.removePlayer(p, reason); }
  }
  _saveStats() { for (const p of this.players.values()) this._savePlayer(p); }
  // Per-weapon telemetry (src/weapon-stats.js): who counts (not the sandbox, not its dummies), a second alive for each
  // mech flying, and the tally onto the stored totals (every minute and at shutdown).
  _telemetry(p) { return !!p && !this.sandbox && !p.dummy; }
  _aliveSecond() { for (const p of this.players.values()) if (p.mech?.alive && this._telemetry(p)) this._weapons.alive(p.loadout, p.level, p.bot, 1); }
  _saveWeapons() {
    const rows = this._weapons.take();
    if (rows.length && this.accounts?.addWeaponStats) this._db('weapon stats', () => this.accounts.addWeaponStats(rows));
  }
  shutdown() { this.stop(); this._saveStats(); this._saveWeapons(); }
}

function send(ws, frame) {
  if (ws.readyState === 1) ws.send(frame);
}
