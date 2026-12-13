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
//   lobbies.start() / shutdown()
import fs from 'node:fs';
import { Game } from './game.js';
import { MAPS, DEFAULT_MAP } from '../../shared/maps.js';
import { START_POINTS, MAX_POINTS } from '../../shared/parts/index.js';
import { mainLobby, EVENTS } from './lobby-config.js';

const REFRESH_MS = 5000;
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
  if (!MAPS[map]) throw new Error(`Lobby "${e.id}": no map "${map}" in shared/maps.js.`);
  const startPoints = Math.round(Number(e.startPoints ?? START_POINTS));
  const maxPoints = Math.round(Number(e.maxPoints ?? MAX_POINTS));
  if (!(startPoints >= 1 && maxPoints >= startPoints)) throw new Error(`Lobby "${e.id}": needs 1 <= startPoints <= maxPoints.`);
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Math.round(Number(v))) : d);
  const bots = num(e.bots, 7);
  const out = {
    id: e.id, name: e.name || MAPS[map].name, map, blurb: e.blurb || '',
    bots, roster: Math.max(bots, num(e.roster, bots)), capacity: Math.max(1, num(e.capacity, DEFAULT_CAPACITY)),
    startPoints, maxPoints, ranked: e.ranked !== false, enabled: e.enabled, event: null,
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
export function rulesLine({ startPoints, maxPoints, ranked }) {
  const lives = maxPoints - startPoints + 1;
  return `Start at ${startPoints} pts, +1 a death up to ${maxPoints} · ${lives} ${lives === 1 ? 'life' : 'lives'} a run · ${ranked ? 'ranked' : 'unranked'}`;
}

export class Lobbies {
  constructor({ accounts = null, main = mainLobby(), events = configuredEvents(), enable = enabledFromEnv(), now = Date.now, GameClass = Game } = {}) {
    this.accounts = accounts;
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
    for (const e of events) if (e.enabled === true || all || enable.includes(e.id)) add(e, true);
    this.refresh();
  }

  get default() { return this.list[0]; }
  get(id) { return id == null || id === '' ? this.default : this.list.find((l) => l.def.id === id) || null; }
  games() { return this.list.filter((l) => l.game).map((l) => l.game); }

  // Open the events whose window has come, close the ones whose window has gone.
  refresh() {
    const now = this.now();
    for (const l of this.list) {
      if (!l.def.event) { if (!l.game) this._open(l); l.state = 'open'; continue; }
      l.window = eventWindow(l.def.event, now);
      const live = !!l.window && (l.window.startsAt == null || l.window.startsAt <= now) && (l.window.endsAt == null || now < l.window.endsAt);
      if (live && !l.game) this._open(l);
      else if (!live && l.game) this._close(l, 'The event is over. Thanks for playing!');
      l.state = live ? 'live' : l.window ? 'upcoming' : 'ended';
    }
  }

  _open(l) {
    const d = l.def;
    const game = new this.GameClass({
      accounts: this.accounts, mapId: d.map, bots: d.bots, roster: d.roster, id: d.id, name: d.name,
      startPoints: d.startPoints, maxPoints: d.maxPoints, ranked: d.ranked,
    });
    // One best-runs board for the server: a run finished in one lobby updates the board in all of them.
    game.onRuns = (runs) => { for (const g of this.games()) if (g !== game) g.broadcast({ t: 'runs', runs }); };
    l.game = game;
    if (this._running) game.start();
  }

  // Everyone out (no rating lost for a lobby closing on them), and the arena stopped.
  _close(l, reason) {
    const game = l.game;
    l.game = null;
    for (const p of [...game.players.values()]) {
      if (!p.bot) p.inRun = false;
      game.removePlayer(p, p.bot ? null : reason);
    }
    game.shutdown();
  }

  // Why a socket may not join `l` now (a string), or null.
  _refusal(l, user) {
    if (!l || l.state === 'ended' || l.state === 'closed') return 'That lobby is closed.';
    if (l.state === 'upcoming') return `${l.def.event.title} has not started yet.`;
    if (!l.game) return 'That lobby is closed.';
    let people = 0;
    for (const p of l.game.players.values()) if (!p.bot && p.user?.sid !== user.sid) people++;
    if (people >= l.def.capacity) return `${l.def.name} is full (${l.def.capacity} pilots). Try again in a moment.`;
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
    // One body per account across every lobby: joining here takes it out of any other (the game takes it out of
    // its own, as it always has).
    for (const g of this.games()) {
      if (g === l.game) continue;
      for (const old of [...g.players.values()]) if (!old.bot && old.user?.sid === user.sid) g.removePlayer(old, 'Signed in to another lobby.');
    }
    return l.game.addClient(ws, user, { local });
  }

  dropUser(sid, reason) { for (const g of this.games()) g.dropUser(sid, reason); }

  // GET /api/lobbies: { now, default, lobbies: [Summary] }, the default lobby first, then events by when they open.
  //   Summary = { id, name, default, state ('open' | 'live' | 'upcoming' | 'full'), blurb,
  //               map: { id, name, width, height, spawns, crates, features[] },
  //               rules: { start, max, lives, ranked, line }, players, bots, botFill, capacity,
  //               leaders: [{ name, bot, score, kills, level }] (best score first, at most 3; only who has scored),
  //               event: null | { title, blurb, modifiers[], startsAt, endsAt (ms or null) } }
  summary() {
    this.refresh();
    const lobbies = this.list.filter((l) => l.state !== 'ended' && l.state !== 'closed').map((l) => summarize(l, l === this.default));
    const [first, ...rest] = lobbies;
    rest.sort((a, b) => (b.state === 'live') - (a.state === 'live') || (a.event?.startsAt ?? 0) - (b.event?.startsAt ?? 0));
    return { now: this.now(), default: this.default.def.id, lobbies: first ? [first, ...rest] : [] };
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
    for (const g of this.games()) g.shutdown();
  }
}

function summarize(l, isDefault) {
  const d = l.def, g = l.game;
  let players = 0, bots = 0;
  const leaders = [];
  if (g) {
    for (const p of g.players.values()) {
      if (p.bot) bots++; else players++;
      if (p.score > 0) leaders.push({ name: p.name, bot: p.bot, score: round2(p.score), kills: p.kills, level: p.level });
    }
    leaders.sort((a, b) => b.score - a.score || b.kills - a.kills);
    leaders.length = Math.min(leaders.length, LEADERS);
  }
  const state = l.game && players >= d.capacity ? 'full' : l.state;
  return {
    id: d.id, name: d.name, default: isDefault, state, blurb: d.blurb,
    map: mapFacts(d.map),
    rules: { start: d.startPoints, max: d.maxPoints, lives: d.maxPoints - d.startPoints + 1, ranked: d.ranked, line: rulesLine(d) },
    players, bots, botFill: g ? g.botTarget : d.bots, capacity: d.capacity, leaders,
    event: d.event ? { title: d.event.title, blurb: d.event.blurb, modifiers: d.event.modifiers, startsAt: l.window?.startsAt ?? null, endsAt: l.window?.endsAt ?? null } : null,
  };
}
