// The lobby registry: every arena the server runs, behind an id. One Game per lobby, each with its own sim, players,
// bots, snapshots and commands; nothing passes between them but the best-runs board (it is one board for the whole
// server) and "one body per account" (joining a lobby takes the account out of any other).
//
// There is always the default lobby ('main', from lobby-config.js mainLobby(), shaped by BOTS, BOT_ROSTER and CAPACITY). Events
// (lobby-config.js EVENTS) are lobbies with a window: listed as upcoming before it opens, given a Game while it is
// open, closed (everyone in it sent back to the lobby page) when it shuts. refresh() moves them along; start() runs
// it every few seconds.
//
//   new Lobbies({ accounts, main, events, enable, now, GameClass })
//     main       the default lobby's entry (default mainLobby())
//     events     event entries (default: LOBBY_CONFIG's file, or EVENTS from lobby-config.js)
//     enable     ids to switch on whatever their `enabled` says ('all' for every one; default: the EVENTS env var)
//   lobbies.default / get(id) / games()       the default Lobby, one by id, every open Game
//   lobbies.join(ws, user, { lobby, local })  a socket into a lobby (the default one when lobby is absent). Refused
//                                             (closed, upcoming, full): the socket gets { t: 'kicked', reason } and
//                                             is closed, and null comes back. Otherwise the Game's player.
//   lobbies.dropUser(sid, reason)             an account that is gone leaves whichever lobby it is in
//   lobbies.summary()                         what GET /api/lobbies answers (see summarize below)
//   lobbies.whereabouts()                     Map sid -> { id, name (the lobby's), pilot, guest, muted }: every person in an arena
//   lobbies.sayGlobal(message)                a global chat message (src/chat.js), said in every arena; a 'clear'
//                                             one (an admin wiped the chat) empties every arena's console
//   lobbies.chat                              the global chat (set by src/app.js): '/all' and the HUD's All channel post to it
//   lobbies.start() / shutdown()
import fs from 'node:fs';
import { Game } from './game.js';
import { MAPS, DEFAULT_MAP } from '../../shared/maps.js';
import { HEIGHTS as DRIFT_HEIGHTS, SPEEDS as DRIFT_SPEEDS, BIOMES } from '../../shared/drift.js';
import { START_POINTS, MAX_POINTS } from '../../shared/parts/index.js';
import { RANKS, tierId, LEAVE_FREE } from '../../shared/rank.js';
import { mainLobby, EVENTS, LOBBIES, botRoster } from './lobby-config.js';
import { BotPool } from './botpool.js';
import { MAX_DUMMIES, DUMMY_LINEUP } from './dummies.js';

const REFRESH_MS = 5000;
const IDLE_BENCH_MS = 15000;   // a lobby nobody has been in this long sends its bots to play elsewhere
const MAX_CAPACITY = 64, MAX_LOBBY_BOTS = 64;
export const MAX_BOT_ROSTER = 128;   // how many bot accounts the admin may have (src/game/botpool.js)
const DEFAULT_CAPACITY = 16;
const LEADERS = 3;
const ID_RULE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEK = 7 * 86400000, HOUR = 3600000;
const round2 = (n) => Math.round(n * 100) / 100;

const time = (v) => (v == null || v === '' ? null : typeof v === 'number' ? v : Date.parse(v));

// The event's window around `now`: { startsAt, endsAt } (ms, either may be null: open-ended), the next one if it has
// not opened yet, or null once it is over for good.
export function eventWindow(event, now = Date.now()) {
  const weekly = event?.schedule?.weekly;
  if (weekly) {
    const day = typeof weekly.day === 'string' ? DAY_NAMES.indexOf(weekly.day.slice(0, 3).toLowerCase()) : Number(weekly.day);
    const length = Math.max(0.25, Number(weekly.hours) || 2) * HOUR;
    const d = new Date(now);
    // This week's opening (Sunday-based, UTC), then step back or on a week to the window that is open or next.
    let start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay() + (day >= 0 ? day : 6), Number(weekly.hour) || 0, Number(weekly.minute) || 0);
    if (start > now) start -= WEEK;
    if (start + length <= now) start += WEEK;
    return { startsAt: start, endsAt: start + length };
  }
  const startsAt = time(event?.startsAt), endsAt = time(event?.endsAt);
  if (endsAt != null && endsAt <= now) return null;
  return { startsAt, endsAt };
}

// An entry from the config, checked and with its defaults filled in. Throws on a mistake (a bad config should stop
// the server starting, not half-work).
export function normalizeEntry(e, { isEvent = false } = {}) {
  if (!e || typeof e !== 'object') throw new Error('A lobby entry must be an object.');
  if (!ID_RULE.test(String(e.id ?? ''))) throw new Error(`Lobby id "${e.id}" must be 1-32 of a-z, 0-9, _ and -.`);
  const map = e.map ?? DEFAULT_MAP;
  if (!Object.hasOwn(MAPS, map)) throw new Error(`Lobby "${e.id}": no map "${map}" in shared/maps.js.`);
  const startPoints = Math.round(Number(e.startPoints ?? START_POINTS));
  const maxPoints = Math.round(Number(e.maxPoints ?? MAX_POINTS));
  if (!(startPoints >= 1 && maxPoints >= startPoints)) throw new Error(`Lobby "${e.id}": needs 1 <= startPoints <= maxPoints.`);
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Math.round(Number(v))) : d);
  const sandbox = e.sandbox === true;
  const bots = sandbox ? 0 : Math.min(MAX_LOBBY_BOTS, num(e.bots, 7));
  const asked = e.minRank == null || e.minRank === '' || e.minRank === 'none' ? null : String(e.minRank);
  const minRank = asked ? tierId(asked) ?? asked : null;   // (an id of the old ladder reads as its rank on this one)
  const floor = minRank ? RANKS.find((r) => r.tier === minRank) : null;
  if (minRank && !floor) throw new Error(`Lobby "${e.id}": no rank "${minRank}" (one of ${RANKS.map((r) => r.tier).join(', ')}).`);
  const out = {
    id: e.id, name: String(e.name || MAPS[map].name).slice(0, 40), map, blurb: String(e.blurb || '').slice(0, 160),
    bots, capacity: Math.min(MAX_CAPACITY, Math.max(1, num(e.capacity, DEFAULT_CAPACITY))),
    startPoints, maxPoints, ranked: e.ranked !== false && !sandbox, enabled: e.enabled, event: null,
    sandbox, dummies: sandbox ? Math.min(MAX_DUMMIES, num(e.dummies, DUMMY_LINEUP.length)) : 0,
    // Lives to play before leaving mid-run costs no flat penalty (shared/rank.js), at most the run's lives.
    leaveFree: Math.min(maxPoints - startPoints + 1, num(e.leaveFree, Math.min(LEAVE_FREE, maxPoints - startPoints))),
    minRank: floor ? floor.tier : null, minRating: floor ? floor.min : 0,
    // A lobby on a map that drifts chooses how tall its world is, how fast it moves and which strip it travels (shared/drift.js).
    drift: MAPS[map].drift ? {
      ...(BIOMES.some((b) => b.id === e.drift?.only) && { only: e.drift.only }),   // (all of it one biome)
      height: DRIFT_HEIGHTS.includes(Number(e.drift?.height)) ? Number(e.drift.height) : MAPS[map].drift.height,
      speed: Number(e.drift?.speed) > 0 ? round2(Math.min(DRIFT_SPEEDS.max, Math.max(DRIFT_SPEEDS.min, Number(e.drift.speed)))) : 1,
      seed: Number.isFinite(Number(e.drift?.seed)) && e.drift?.seed != null && e.drift.seed !== '' ? Math.abs(Math.round(Number(e.drift.seed))) % 1e9 : MAPS[map].drift.seed,
    } : null,
  };
  if (isEvent || e.event) {
    const ev = e.event || {};
    if (ev.schedule?.weekly == null && ev.startsAt != null && Number.isNaN(time(ev.startsAt))) throw new Error(`Event "${e.id}": startsAt is not a time.`);
    if (ev.endsAt != null && Number.isNaN(time(ev.endsAt))) throw new Error(`Event "${e.id}": endsAt is not a time.`);
    out.event = {
      title: ev.title || out.name, blurb: ev.blurb || out.blurb,
      modifiers: Array.isArray(ev.modifiers) ? ev.modifiers.map(String).slice(0, 6) : [],
      startsAt: ev.startsAt ?? null, endsAt: ev.endsAt ?? null, schedule: ev.schedule ?? null,
    };
  }
  return out;
}

// An entry as it is kept (lobby-store.js) and shown to the admin: the def without what is worked out from it.
export function entryOf(def) {
  const { enabled: _e, minRating: _m, ...entry } = def;
  return entry;
}

// The events to declare: a LOBBY_CONFIG file's (each enabled unless it says otherwise), or lobby-config.js's.
function configuredEvents() {
  const file = process.env.LOBBY_CONFIG;
  if (!file) return EVENTS;
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  return (Array.isArray(json) ? json : json.events || []).map((e) => ({ enabled: true, ...e }));
}
const enabledFromEnv = () => String(process.env.EVENTS || '').split(',').map((s) => s.trim()).filter(Boolean);

// A few facts about a map for its card, worked out once from its geometry.
const MAP_FACTS = new Map();
export function mapFacts(id) {
  if (MAP_FACTS.has(id)) return MAP_FACTS.get(id);
  const m = MAPS[id], b = m.bounds;
  const features = [];
  if (m.solids.some((s) => s.conveyor)) features.push('conveyor belts');
  if (m.solids.some((s) => (s.dmg || 0) > 0)) features.push('spikes');
  const facts = {
    id, name: m.name, width: Math.round(b.x1 - b.x0), height: Math.round(b.y1 - b.y0),
    spawns: m.spawns.length, crates: m.crateTarget ?? 0, features,
  };
  MAP_FACTS.set(id, facts);
  return facts;
}

// The run's rules in a line, for a card.
export function rulesLine({ startPoints, maxPoints, ranked, sandbox }) {
  if (sandbox) return `Sandbox · fly any level from ${startPoints} to ${maxPoints} · training dummies · nothing counts`;
  const lives = maxPoints - startPoints + 1;
  return `Start at ${startPoints} pts, +1 a death up to ${maxPoints} · ${lives} ${lives === 1 ? 'life' : 'lives'} a run · ${ranked ? 'ranked' : 'unranked'}`;
}

export class Lobbies {
  //   lobbies     standing lobbies besides the default, always open (default: LOBBIES from lobby-config.js)
  //   store       lobby-store.js, for the admin's changes (null: they last until a restart)
  //   bots        how many bot accounts there are: one fixed set every lobby draws on. Default: what the admin set
  //               (store setting botRoster), else BOT_ROSTER (botRoster()) but never fewer than the default lobby fills to
  constructor({ accounts = null, main = mainLobby(), events = configuredEvents(), lobbies = LOBBIES, enable = enabledFromEnv(), now = Date.now, GameClass = Game, store = null, bots = null } = {}) {
    this.accounts = accounts;
    this.store = store;
    this.now = now;
    this.GameClass = GameClass;
    this.list = [];            // Lobby: { def, game | null, window | null, state }, the default first
    this._timer = null;
    this._running = false;
    const all = enable.includes('all');
    const seen = new Set();
    const add = (entry, isEvent) => {
      const def = normalizeEntry(entry, { isEvent });
      if (seen.has(def.id)) throw new Error(`Two lobbies are called "${def.id}".`);
      seen.add(def.id);
      this.list.push({ def, game: null, window: null, state: 'closed' });
    };
    add(main, false);
    for (const e of lobbies) if (e.enabled !== false) add(e, false);
    for (const e of events) if (e.enabled === true || all || enable.includes(e.id)) add(e, true);
    // The admin's changes over the config: a stored entry replaces the lobby of its id, adds one, or removes one.
    for (const e of store?.all() ?? []) {
      try {
        const i = this.list.findIndex((l) => l.def.id === e.id);
        if (e.removed) { if (i > 0) this.list.splice(i, 1); continue; }
        const def = normalizeEntry(e, { isEvent: !!e.event });
        if (i >= 0) this.list[i].def = def; else this.list.push({ def, game: null, window: null, state: 'closed' });
      } catch (err) { console.warn(`lobbies: ignoring the stored lobby "${e.id}":`, err.message); }
    }
    // One pool of bots for every lobby, so no bot is in two arenas, and each queues for the highest lobby it can.
    const stored = store?.setting?.('botRoster');
    const size = bots ?? (Number.isInteger(stored) ? stored : Math.max(botRoster(), this.default.def.bots));
    this.pool = new BotPool({ accounts, size: Math.min(MAX_BOT_ROSTER, size) });
    this.refresh();
  }

  get default() { return this.list[0]; }
  get(id) { return id == null || id === '' ? this.default : this.list.find((l) => l.def.id === id) || null; }
  games() { return this.list.filter((l) => l.game).map((l) => l.game); }

  // Open the events whose window has come, close the ones whose window has gone.
  refresh() {
    const now = this.now();
    for (const l of this.list) {
      this._idle(l, now);
      if (!l.def.event) { if (!l.game) this._open(l); l.state = 'open'; continue; }
      l.window = eventWindow(l.def.event, now);
      const live = !!l.window && (l.window.startsAt == null || l.window.startsAt <= now) && (l.window.endsAt == null || now < l.window.endsAt);
      if (live && !l.game) this._open(l);
      else if (!live && l.game) this._close(l, 'The event is over. Thanks for playing!');
      l.state = live ? 'live' : l.window ? 'upcoming' : 'ended';
    }
  }

  // A lobby nobody has been in for a while sends its bots to the bench, for the lobbies people are playing in.
  _idle(l, now) {
    const g = l.game;
    if (!g || g.runEmpty || g.humans > 0) { l.idleSince = null; return; }
    l.idleSince ??= now;
    if (now - l.idleSince >= IDLE_BENCH_MS) g.benchBots?.();
  }

  _open(l) {
    const d = l.def;
    const game = new this.GameClass({
      accounts: this.accounts, mapId: d.map, bots: d.bots, id: d.id, name: d.name,
      startPoints: d.startPoints, maxPoints: d.maxPoints, ranked: d.ranked, minRating: d.minRating, leaveFree: d.leaveFree,
      sandbox: d.sandbox, dummies: d.dummies, drift: d.drift,
    });
    if (!d.sandbox) this.pool?.add(game);   // (no bots in the sandbox: only its dummies)
    // One best-runs board for the server: a run finished in one lobby updates the board in all of them.
    game.onRuns = (runs) => { for (const g of this.games()) if (g !== game) g.broadcast({ t: 'runs', runs }); };
    game.globalChat = () => this.chat ?? null;   // '/all' and the HUD's All channel (Game._onChat)
    l.game = game;
    if (this._running) game.start();
  }

  // Runs the server cuts short (a lobby closing, a restart) end here: their kills and score still earn XP, as in any
  // run left part way, and no rating is lost.
  _cutRuns(game) {
    for (const p of game.players.values()) {
      if (p.bot || !p.inRun) continue;
      p.inRun = false;
      if (!game.sandbox) game._awardXp?.(p, false);
    }
  }

  // Everyone out, and the arena stopped.
  _close(l, reason) {
    const game = l.game;
    l.game = null;
    this._cutRuns(game);
    for (const p of [...game.players.values()]) game.removePlayer(p, p.bot ? null : reason);
    this.pool?.remove(game);
    game.shutdown();
  }

  // Why a socket may not join `l` now (a string), or null.
  _refusal(l, user) {
    if (!l || l.state === 'ended' || l.state === 'closed') return 'That lobby is closed.';
    if (l.state === 'upcoming') return `${l.def.event.title} has not started yet.`;
    if (!l.game) return 'That lobby is closed.';
    // The rank floor. Admins may look in on any lobby.
    if (l.def.minRating && user.role !== 'admin') {
      const floor = RANKS.find((r) => r.tier === l.def.minRank);
      if (user.guest) return `${l.def.name} is for ${floor.name} players and up. Sign in and earn the rank first.`;
      const rating = user.rank?.rating;
      if (!(rating >= l.def.minRating)) return `${l.def.name} is for ${floor.name} players and up${rating == null ? ': finish a ranked run first' : ''}.`;
    }
    let people = 0;
    for (const p of l.game.players.values()) if (!p.bot && p.user?.sid !== user.sid) people++;
    if (people >= l.def.capacity) return `${l.def.name} is full (${l.def.capacity} players). Try again in a moment.`;
    return null;
  }

  join(ws, user, { lobby = null, local = false } = {}) {
    this.refresh();
    const l = this.get(lobby);
    const no = this._refusal(l, user);
    if (no) {
      try { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'kicked', reason: no })); ws.close(); } catch {}
      return null;
    }
    // One body per account across every lobby: joining here takes it out of any other, and out of this one.
    let left = false;
    for (const g of this.games()) {
      for (const old of [...g.players.values()]) {
        if (old.bot || old.user?.sid !== user.sid) continue;
        g.removePlayer(old, g === l.game ? 'Signed in from another window.' : 'Signed in to another lobby.');
        left = true;
      }
    }
    // The session was read before that: a run left just now has moved the rating since.
    if (left && user.id != null) user.rank = this.accounts?.rankOf?.({ userId: user.id }) ?? user.rank;
    return l.game.addClient(ws, user, { local });
  }

  dropUser(sid, reason) { for (const g of this.games()) g.dropUser(sid, reason); }

  // Where the people are, for the chat's presence (src/chat.js): sid -> the lobby each is playing in.
  whereabouts() {
    const out = new Map();
    for (const g of this.games()) {
      for (const p of g.players.values()) if (!p.bot && p.user?.sid) out.set(p.user.sid, { id: g.id, name: g.name, pilot: p.name, guest: !!p.user.guest, muted: !!p.user.chatBanned });
    }
    return out;
  }
  // The global chat, heard in the arenas too (the HUD console shows it as role 'global', with where its author is).
  sayGlobal(m) {
    // The chat was wiped (chat.clear): every console empties, then says who did it.
    if (m.role === 'clear') { for (const g of this.games()) g.clearChat(m.text); return; }
    const where = this.whereabouts().get(m.sid);
    const frame = { t: 'chat', role: 'global', from: m.name, sid: m.sid, text: m.text, lobby: where ? { id: where.id, name: where.name } : null };
    for (const g of this.games()) g.broadcast(frame);
  }

  // GET /api/lobbies: { now, default, lobbies: [Summary] }, the default lobby first, then events by when they open.
  //   Summary = { id, name, default, state ('open' | 'live' | 'upcoming' | 'full'), blurb,
  //               map: { id, name, width, height, spawns, crates, features[] },
  //               rules: { start, max, lives, ranked, line }, players, bots, botFill, capacity,
  //               leaders: [{ name, bot, score, kills, level }] (best score first, at most 3; only who has scored),
//               who: [{ name, bot, rating, score, kills, level }] (everyone in it: people first, best score first),
//               minRank: null | { tier, name, min } (the rating a player needs to join),
  //               event: null | { title, blurb, modifiers[], startsAt, endsAt (ms or null) } }
  summary() {
    this.refresh();
    const lobbies = this.list.filter((l) => l.state !== 'ended' && l.state !== 'closed').map((l) => summarize(l, l === this.default, this.pool));
    const [first, ...rest] = lobbies;
    rest.sort((a, b) => (b.state === 'live') - (a.state === 'live') || (a.event?.startsAt ?? 0) - (b.event?.startsAt ?? 0));
    return { now: this.now(), default: this.default.def.id, lobbies: first ? [first, ...rest] : [] };
  }

  // ---- the admin's controls (src/app.js /api/admin/lobbies) --------------------------------------------------

  // Every lobby as the admin edits it: { id, default, state, people, entry }.
  adminList() {
    this.refresh();
    return this.list.map((l) => ({ id: l.def.id, default: l === this.default, state: l.state, people: l.game ? l.game.humans : 0, entry: entryOf(l.def) }));
  }

  // How many bot accounts there are, server-wide; the admin changes it live and it is kept (store setting botRoster).
  get botRoster() { return this.pool.size; }
  setBotRoster(n) {
    const v = Number(n);
    if (!Number.isInteger(v) || v < 0 || v > MAX_BOT_ROSTER) throw new Error(`The number of bots must be a whole number from 0 to ${MAX_BOT_ROSTER}.`);
    this.pool.resize(v);
    this.store?.saveSetting?.('botRoster', v);
    return v;
  }

  // A new lobby. Throws (with a message for the admin) on a bad entry or a taken id.
  create(entry) {
    const def = normalizeEntry({ ...entry, enabled: true }, { isEvent: !!entry?.event });
    if (this.list.some((l) => l.def.id === def.id)) throw new Error(`There is already a lobby called "${def.id}".`);
    const l = { def, game: null, window: null, state: 'closed' };
    this.list.push(l);
    this.store?.save(entryOf(def));
    this.refresh();
    return entryOf(def);
  }

  // Changes to a lobby. Its size, bots, rank floor, name and blurb change in place; anything that changes the arena
  // itself (map, the run's points, ranked) restarts it, and whoever is in it goes back to the lobby page.
  configure(id, patch) {
    const l = this.list.find((x) => x.def.id === id);
    if (!l) throw new Error(`No lobby "${id}".`);
    const { id: _ignored, ...changes } = patch || {};
    const def = normalizeEntry({ ...entryOf(l.def), ...changes, id, enabled: true }, { isEvent: !!l.def.event || !!changes.event });
    const restart = ['map', 'startPoints', 'maxPoints', 'ranked', 'sandbox'].some((k) => def[k] !== l.def[k]) || JSON.stringify(def.drift) !== JSON.stringify(l.def.drift);
    l.def = def;
    if (l.game) {
      if (restart) { this._close(l, `${def.name} is being set up again. Join it from the lobby page.`); }
      else {
        const g = l.game;
        g.name = def.name; g.botTarget = def.bots; g.minRating = def.minRating; g.leaveFree = def.leaveFree; g.dummyTarget = def.dummies;
        // Pilots under a new rank floor are not thrown out mid-run: the floor holds them at the door from now on.
      }
    }
    this.store?.save(entryOf(def));
    this.refresh();
    return entryOf(def);
  }

  // A lobby gone (never the default one); whoever is in it goes back to the lobby page.
  remove(id) {
    const i = this.list.findIndex((x) => x.def.id === id);
    if (i < 0) throw new Error(`No lobby "${id}".`);
    if (i === 0) throw new Error('The default lobby cannot be removed. Change it instead.');
    const l = this.list[i];
    if (l.game) this._close(l, `${l.def.name} has been closed.`);
    this.list.splice(i, 1);
    this.store?.save({ id, removed: true });
  }

  start() {
    this._running = true;
    for (const g of this.games()) g.start();
    clearInterval(this._timer);
    this._timer = setInterval(() => this.refresh(), REFRESH_MS);
    this._timer.unref?.();
  }

  shutdown() {
    this._running = false;
    clearInterval(this._timer);
    // One arena that cannot save is no reason for the others to lose theirs.
    for (const g of this.games()) { try { this._cutRuns(g); g.shutdown(); } catch (err) { console.error(`lobby "${g.id}" did not save:`, err); } }
  }
}

// How many bots would fly with someone joining `l` now: as many as it fills to (less the newcomer), but no more than
// are there already plus those on the bench rated for it (a lobby with a high rank floor may have few to call on).
function botsReady(l, pool, players) {
  const g = l.game, d = l.def;
  const want = Math.max(0, (g ? g.botTarget : d.bots) - players - 1);
  let have = 0;
  if (g) for (const p of g.players.values()) if (p.bot) have++;
  if (!pool) return g ? Math.max(have, want) : want;
  const floor = { minRating: d.minRating };
  for (const n of pool.bench) if (BotPool.fits(floor, pool.rating(n))) have++;
  return Math.min(want, have);
}

function summarize(l, isDefault, pool = null) {
  const d = l.def, g = l.game;
  let players = 0, bots = 0, dummies = 0;
  const leaders = [], who = [];
  if (g) {
    for (const p of g.players.values()) {
      if (p.dummy) { dummies++; continue; }   // (not on the card's list: they are the furniture)
      if (p.bot) bots++; else players++;
      who.push({ name: p.name, bot: p.bot, rating: p.rating == null ? null : Math.round(p.rating), score: round2(p.score), kills: p.kills, level: p.level });
      if (p.score > 0) leaders.push({ name: p.name, bot: p.bot, score: round2(p.score), kills: p.kills, level: p.level });
    }
    leaders.sort((a, b) => b.score - a.score || b.kills - a.kills);
    leaders.length = Math.min(leaders.length, LEADERS);
    who.sort((a, b) => a.bot - b.bot || b.score - a.score || (b.rating ?? -1) - (a.rating ?? -1));
  }
  const state = l.game && players >= d.capacity ? 'full' : l.state;
  return {
    id: d.id, name: d.name, default: isDefault, state, blurb: d.blurb, sandbox: d.sandbox, dummies: g && players ? dummies : d.dummies,
    minRank: d.minRank ? { tier: d.minRank, name: RANKS.find((r) => r.tier === d.minRank).name, min: d.minRating } : null,
    map: mapFacts(d.map),
    rules: { start: d.startPoints, max: d.maxPoints, lives: d.sandbox ? null : d.maxPoints - d.startPoints + 1, ranked: d.ranked, leaveFree: d.sandbox ? 0 : d.leaveFree, sandbox: d.sandbox, line: rulesLine(d) },
    players, bots, botsReady: d.sandbox ? 0 : botsReady(l, pool, players), botFill: g ? g.botTarget : d.bots, capacity: d.capacity, leaders, who,
    event: d.event ? { title: d.event.title, blurb: d.event.blurb, modifiers: d.event.modifiers, startsAt: l.window?.startsAt ?? null, endsAt: l.window?.endsAt ?? null } : null,
  };
}
