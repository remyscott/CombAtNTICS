// Accounts, guests and sessions: registering and signing in with a password proof (src/passwords.js), guest sessions,
// session tokens (stored only as SHA-256 hashes, expiring after a sliding idle time), and what the game keeps per
// account: stats, builds, role.
//
// users.loadout holds the pilot's builds (shared/builds.js): a version 2 document of named builds with a loadout per
// level, validated and normalized on the way in (saveBuilds). Rows from before builds hold one loadout, which reads as
// a one-build document. A session's user carries both: `builds` (the document, or null) and `loadout` (what the
// active build flies at the start level, for the game's first spawn; a pre-builds value as it was stored).
import crypto from 'node:crypto';
import { isProof, hashProof, verifyProof } from './passwords.js';
import { cleanBuilds, validateBuilds, isBuildsDoc, playLoadout, BuildsError, LEVEL_MAX } from '../shared/builds.js';
import { normalizeLoadout, PARTS } from '../shared/parts/index.js';
import { START_POINTS } from '../shared/upgrades.js';
import { createWeaponStats } from './weapon-stats.js';
import { REWARDS, SLOTS, ITEMS, MASTERY, unlocked, ownedItems, packLeft, cleanEquipped, cleanMastery, xpForRun, lookOf } from '../shared/cosmetics.js';

export const SESSION_COOKIE = 'cmb_session';
const DAY = 24 * 3600 * 1000;
export const ACCOUNT_TTL_MS = 30 * DAY, GUEST_TTL_MS = DAY;
// Expiry slides forward on use, but is written at most this often so that reading a session is rarely a write.
const TOUCH_MS = 15 * 60 * 1000;
const LOADOUT_MAX_BYTES = 2048;
const RUN_LEVELS_MAX_BYTES = 24 * 1024;   // a run's whole build: a loadout for each level of it
const ROLES = ['player', 'admin'];
// The owner: the account(s) that run the server, by username (ADMIN_USERNAMES, comma-separated; miracleos when unset).
// An owner is always an admin, whatever the role column says, and alone may set up lobbies (src/app.js).
const ownerNames = () => new Set(String(process.env.ADMIN_USERNAMES ?? 'miracleos').split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter(Boolean));
export const isOwnerName = (username) => !!username && ownerNames().has(String(username).toLowerCase());
// The best-runs board keeps this many runs per player, so no one fills it alone.
export const RUNS_PER_PLAYER = 2;
// Ranked runs kept per player for their profile.
export const HISTORY_PER_PLAYER = 20;

const NAME = /^[A-Za-z0-9_-]{3,16}$/;
const NAME_RULES = 'Usernames are 3 to 16 characters: letters, digits, _ and -.';
const TAKEN = 'That name is taken. Pick another.';
const STALE_PAGE = 'Combantics has been updated. Reload the page and try again.';
const RESERVED = new Set(['admin', 'administrator', 'mod', 'moderator', 'system', 'server', 'console', 'combantics',
  'everyone', 'all', 'anonymous', 'null', 'undefined', 'you', 'me']);
// Registered names may not start with "guest" either, so no account can pass for a guest and default guest names
// (Guest-1234) never collide with an account.
const reservedForAccounts = (name) => RESERVED.has(name.toLowerCase()) || name.toLowerCase().startsWith('guest');

const ZERO_STATS = Object.freeze({ kills: 0, deaths: 0, playSeconds: 0, bestStreak: 0 });

export class AccountError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const TOKEN = /^[0-9a-f]{64}$/;

export function validateUsername(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new AccountError(400, NAME_RULES);
  if (reservedForAccounts(name)) throw new AccountError(409, TAKEN);
  return name;
}

// A guest's requested name reduced to the username alphabet, or null when too little of it survives.
function cleanGuestName(name) {
  if (typeof name !== 'string') return null;
  const clean = name.normalize('NFKC').trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
  return clean.length >= 3 ? clean : null;
}
const fourDigits = () => String(crypto.randomInt(10000)).padStart(4, '0');

export function parseCookies(header) {
  const cookies = {};
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    if (!(key in cookies)) cookies[key] = part.slice(eq + 1).trim();
  }
  return cookies;
}
// Works on a bare http.IncomingMessage (the WebSocket upgrade request) as well as an express request.
export const tokenFromRequest = (req) => parseCookies(req.headers?.cookie)[SESSION_COOKIE] ?? null;

function parseLoadout(text) {
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return null; }
}
// users.loadout read both ways: { builds (a document or null), loadout (one loadout or null) }.
function readStoredBuilds(text) {
  const value = parseLoadout(text);
  if (value == null) return { builds: null, loadout: null };
  const builds = cleanBuilds(value);
  return { builds, loadout: isBuildsDoc(value) ? (builds ? playLoadout(builds, START_POINTS) : null) : value };
}
// A run's build as stored: a loadout object (or its JSON) as JSON text of at most LOADOUT_MAX_BYTES; anything else
// (missing, not an object, too large, circular) is kept as no build rather than refusing the run.
function runBuild(loadout) {
  if (loadout == null) return null;
  try {
    const text = typeof loadout === 'string' ? loadout : JSON.stringify(loadout);
    if (typeof text !== 'string' || Buffer.byteLength(text) > LOADOUT_MAX_BYTES) return null;
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? text : null;
  } catch { return null; }
}
const count = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
// A run's whole build as stored: { level: loadout } as JSON text of at most RUN_LEVELS_MAX_BYTES, or null.
const round2 = (n) => Math.round(n * 100) / 100;
function runLevels(levels) {
  if (!levels || typeof levels !== 'object' || Array.isArray(levels) || !Object.keys(levels).length) return null;
  try {
    const text = JSON.stringify(levels);
    return Buffer.byteLength(text) > RUN_LEVELS_MAX_BYTES ? null : text;
  } catch { return null; }
}
// A run's build to copy, { levels } (shared/builds.js, cleaned at each level), or null. A run from before the whole
// build was kept has only its final loadout: that stands at the lowest level it fits whole (at least the start level).
function runPlan(levelsText, loadoutText) {
  const levels = parseLoadout(levelsText);
  if (levels && typeof levels === 'object') {
    const doc = cleanBuilds({ v: 2, builds: [{ name: 'Run', levels }] });
    if (doc && Object.keys(doc.builds[0].levels).length) return { levels: doc.builds[0].levels };
  }
  const last = parseLoadout(loadoutText);
  if (!last || typeof last !== 'object') return null;
  const whole = JSON.stringify(normalizeLoadout(last, LEVEL_MAX));
  let level = START_POINTS;
  while (level < LEVEL_MAX && JSON.stringify(normalizeLoadout(last, level)) !== whole) level++;
  return { levels: { [level]: normalizeLoadout(last, level) } };
}

// List paging for the boards: at most LIST_MAX rows a call, from `offset` on.
export const LIST_MAX = 500;
const listLimit = (limit, fallback = 10) => Math.min(LIST_MAX, Math.max(1, Math.floor(Number(limit)) || fallback));
const listOffset = (offset) => Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(Number(offset)) || 0));   // (SQLite takes no more)

export function createAccounts(db, { now = Date.now } = {}) {
  const q = {
    userByName: db.prepare('SELECT id, pw_hash, pw_salt FROM users WHERE username = ?'),
    nameExists: db.prepare('SELECT 1 FROM users WHERE username = ?'),
    insertUser: db.prepare(`INSERT INTO users (username, display_name, pw_hash, pw_salt, created_at, last_seen)
      VALUES (?, ?, ?, ?, ?, ?)`),
    insertSession: db.prepare(`INSERT INTO sessions (token_hash, user_id, guest_name, created_at, last_used, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)`),
    session: db.prepare(`SELECT s.token_hash, s.user_id, s.guest_name, s.last_used,
        u.username, u.display_name, u.role, u.kills, u.deaths, u.play_seconds, u.best_streak, u.loadout, u.chat_banned,
        u.created_at AS user_created, u.xp, u.runs_done, u.equipped, r.rating, r.peak, r.runs
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      LEFT JOIN ranks r ON r.player_key = 'u:' || s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`),
    touchSession: db.prepare('UPDATE sessions SET last_used = ?, expires_at = ? WHERE token_hash = ?'),
    touchUser: db.prepare('UPDATE users SET last_seen = ? WHERE id = ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    prune: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    saveLoadout: db.prepare('UPDATE users SET loadout = ? WHERE id = ?'),
    loadoutOf: db.prepare('SELECT loadout FROM users WHERE id = ?'),
    recordStats: db.prepare(`UPDATE users SET kills = kills + ?, deaths = deaths + ?, play_seconds = play_seconds + ?,
      best_streak = MAX(best_streak, ?) WHERE id = ?`),
    leaderboard: db.prepare(`SELECT display_name, kills, deaths, play_seconds, best_streak FROM users
      WHERE kills > 0 ORDER BY kills DESC, id LIMIT ?`),
    setRole: db.prepare('UPDATE users SET role = ? WHERE username = ?'),
    insertRun: db.prepare(`INSERT INTO runs (player_key, name, score, kills, bot, ended_at, loadout, levels, lives, per_life)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    // Runs are ranked by points per life (per_life); runs from before lives were kept have none and come last.
    // Everything but the player's best RUNS_PER_PLAYER runs (ties go to the earlier run).
    pruneRuns: db.prepare(`DELETE FROM runs WHERE player_key = ? AND id NOT IN
      (SELECT id FROM runs WHERE player_key = ? ORDER BY per_life DESC, id LIMIT ${RUNS_PER_PLAYER})`),
    bestRuns: db.prepare(`SELECT name, score, per_life, lives, kills, bot, loadout FROM runs WHERE per_life IS NOT NULL
      ORDER BY per_life DESC, id LIMIT ? OFFSET ?`),
    runCount: db.prepare('SELECT COUNT(*) FROM runs WHERE per_life IS NOT NULL').pluck(),
    runsOf: db.prepare('SELECT score, per_life, lives, kills, ended_at, loadout FROM runs WHERE player_key = ? ORDER BY per_life DESC, id'),
    rank: db.prepare('SELECT name, bot, rating, peak, runs, best_score, total_score FROM ranks WHERE player_key = ?'),
    upsertRank: db.prepare(`INSERT INTO ranks (player_key, name, bot, rating, peak, runs, best_score, total_score, updated_at)
      VALUES (@key, @name, @bot, @rating, @rating, 1, @score, @score, @at)
      ON CONFLICT (player_key) DO UPDATE SET name = @name, rating = @rating, peak = MAX(peak, @rating), runs = runs + 1,
        best_score = MAX(best_score, @score), total_score = total_score + @score, updated_at = @at`),
    insertHistory: db.prepare(`INSERT INTO rank_history (player_key, score, kills, rating_before, rating_after, ended_at, kind)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
    setRating: db.prepare('UPDATE ranks SET rating = ?, updated_at = ? WHERE player_key = ?'),
    pruneHistory: db.prepare(`DELETE FROM rank_history WHERE player_key = ? AND id NOT IN
      (SELECT id FROM rank_history WHERE player_key = ? ORDER BY id DESC LIMIT ${HISTORY_PER_PLAYER})`),
    history: db.prepare(`SELECT score, kills, rating_before, rating_after, ended_at, kind FROM rank_history
      WHERE player_key = ? ORDER BY id DESC LIMIT ?`),
    // The standings, each player with their best kept run (and its build): runs_player serves the inner pick. The user
    // is found by the id in the key; matching 'u:' || u.id instead reads every user for every row.
    rankBoard: db.prepare(`SELECT r.name, r.bot, r.rating, r.runs, u.equipped AS u_equipped,
        b.score AS b_score, b.per_life AS b_per_life, b.lives AS b_lives, b.kills AS b_kills, b.ended_at AS b_at, b.loadout AS b_loadout, b.levels AS b_levels
      FROM ranks r
      LEFT JOIN runs b ON b.id = (SELECT id FROM runs WHERE player_key = r.player_key ORDER BY per_life DESC, id LIMIT 1)
      LEFT JOIN users u ON u.id = CASE WHEN r.player_key LIKE 'u:%' THEN CAST(substr(r.player_key, 3) AS INTEGER) END
      ORDER BY r.rating DESC, r.updated_at LIMIT ? OFFSET ?`),
    rankAbove: db.prepare('SELECT COUNT(*) FROM ranks WHERE rating > ?').pluck(),
    rankCount: db.prepare('SELECT COUNT(*) FROM ranks').pluck(),
    userProfile: db.prepare(`SELECT id, display_name, role, created_at, last_seen, kills, deaths, play_seconds, best_streak
      FROM users WHERE username = ?`),
    userAuth: db.prepare('SELECT pw_hash, pw_salt FROM users WHERE id = ?'),
    setPassword: db.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?'),
    otherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
    deleteRuns: db.prepare('DELETE FROM runs WHERE player_key = ?'),
    deleteRank: db.prepare('DELETE FROM ranks WHERE player_key = ?'),
    deleteHistory: db.prepare('DELETE FROM rank_history WHERE player_key = ?'),
    addXp: db.prepare('UPDATE users SET xp = xp + ?, runs_done = runs_done + ? WHERE id = ?'),
    cosmetics: db.prepare('SELECT xp, runs_done, kills, equipped FROM users WHERE id = ?'),
    claimed: db.prepare('SELECT reward, item FROM user_rewards WHERE user_id = ?'),
    claim: db.prepare('INSERT OR IGNORE INTO user_rewards (user_id, reward, claimed_at, item) VALUES (?, ?, ?, ?)'),
    setEquipped: db.prepare('UPDATE users SET equipped = ? WHERE id = ?'),
    mastery: db.prepare('SELECT weapon, tier, worn FROM user_mastery WHERE user_id = ?'),
    earnMastery: db.prepare(`INSERT INTO user_mastery (user_id, weapon, tier, worn, earned_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user_id, weapon) DO UPDATE SET tier = excluded.tier, worn = excluded.worn, earned_at = excluded.earned_at`),
    wearMastery: db.prepare('UPDATE user_mastery SET worn = ? WHERE user_id = ? AND weapon = ?'),
  };

  function createSession({ userId = null, guestName = null }) {
    const token = crypto.randomBytes(32).toString('hex');
    const t = now();
    q.prune.run(t);
    q.insertSession.run(hashToken(token), userId, guestName, t, t, t + (userId != null ? ACCOUNT_TTL_MS : GUEST_TTL_MS));
    return token;
  }

  function signedIn(token) {
    return { token, user: sessionFromToken(token) };
  }

  function sessionFromToken(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    const t = now();
    const row = q.session.get(hashToken(token), t);
    if (!row) return null;
    const guest = row.user_id == null;
    if (t - row.last_used >= TOUCH_MS) {
      q.touchSession.run(t, t + (guest ? GUEST_TTL_MS : ACCOUNT_TTL_MS), row.token_hash);
      if (!guest) q.touchUser.run(t, row.user_id);
    }
    if (guest) {
      // Keyed by the session, so it is stable for as long as the guest keeps this cookie and reveals nothing of the token.
      return { id: null, sid: `g:${row.token_hash.slice(0, 16)}`, name: row.guest_name, guest: true, role: 'guest',
        stats: { ...ZERO_STATS }, loadout: null, builds: null, chatBanned: false, rank: null, createdAt: null, xp: 0, equipped: {} };
    }
    const kept = readStoredBuilds(row.loadout);
    return {
      id: row.user_id, sid: `u:${row.user_id}`, name: row.display_name, guest: false,
      role: isOwnerName(row.username) ? 'admin' : row.role, owner: isOwnerName(row.username),
      stats: { kills: row.kills, deaths: row.deaths, playSeconds: row.play_seconds, bestStreak: row.best_streak },
      loadout: kept.loadout, builds: kept.builds, chatBanned: !!row.chat_banned,
      rank: row.rating == null ? null : { rating: row.rating, peak: row.peak, runs: row.runs },
      createdAt: row.user_created,
      xp: row.xp ?? 0, equipped: cleanEquipped(parseLoadout(row.equipped)),
    };
  }

  async function register(username, proof) {
    validateUsername(username);
    if (!isProof(proof)) throw new AccountError(400, STALE_PAGE);
    const { salt, hash } = await hashProof(proof);
    let userId;
    try {
      const t = now();
      userId = Number(q.insertUser.run(username, username, hash, salt, t, t).lastInsertRowid);
    } catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new AccountError(409, TAKEN);
      throw e;
    }
    return signedIn(createSession({ userId }));
  }

  async function login(username, proof) {
    if (!isProof(proof)) throw new AccountError(400, STALE_PAGE);
    const row = typeof username === 'string' && username.length <= 64 ? q.userByName.get(username) : undefined;
    // An unknown name costs the same scrypt as a wrong password, so response times do not tell which names exist.
    const right = await verifyProof(proof, row?.pw_salt ?? 'no-such-account', row?.pw_hash ?? '00'.repeat(64));
    // (read again: the password may have been changed, or the account deleted, while this one was being checked)
    if (!row || !right || q.userAuth.get(row.id)?.pw_hash !== row.pw_hash) throw new AccountError(401, 'Wrong username or password.');
    q.touchUser.run(now(), row.id);
    return signedIn(createSession({ userId: row.id }));
  }

  // Guests may not take an account's name (or a reserved one); a clash gets a numbered suffix instead.
  const guestNameFree = (name) => !RESERVED.has(name.toLowerCase()) && !q.nameExists.get(name);
  function createGuest(name) {
    const base = cleanGuestName(name);
    let chosen = base && guestNameFree(base) ? base : null;
    for (let tries = 0; !chosen; tries++) {
      if (tries >= 100) throw new AccountError(503, 'Could not pick a guest name. Try another.');
      const candidate = base ? `${base.slice(0, 11)}-${fourDigits()}` : `Guest-${fourDigits()}`;
      if (guestNameFree(candidate)) chosen = candidate;
    }
    return signedIn(createSession({ guestName: chosen }));
  }

  function logout(token) {
    if (typeof token === 'string' && TOKEN.test(token)) q.deleteSession.run(hashToken(token));
  }

  // One loadout, the way it was kept before builds (PUT /api/loadout, and the game when a pilot changes build in a
  // match). Once the account has a builds document this changes nothing (false): the document is what the hangar
  // saves, level by level, and a single loadout cannot say which build and level it belongs to.
  function saveLoadout(userId, loadout) {
    if (userId == null) return false;
    if (loadout === null || typeof loadout !== 'object') throw new AccountError(400, 'A loadout must be an object.');
    const text = JSON.stringify(loadout);
    if (Buffer.byteLength(text) > LOADOUT_MAX_BYTES) throw new AccountError(400, 'That loadout is too large to save.');
    if (isBuildsDoc(parseLoadout(q.loadoutOf.get(userId)?.loadout))) return false;
    return q.saveLoadout.run(text, userId).changes > 0;
  }

  // The whole builds document (PUT /api/builds): refused when it is not one, or too big; otherwise kept with every
  // loadout normalized at its level. -> the document as kept, or null when there is no such account.
  function saveBuilds(userId, raw) {
    if (userId == null) return null;
    let doc;
    try { doc = validateBuilds(raw); } catch (e) {
      if (e instanceof BuildsError) throw new AccountError(400, e.message);
      throw e;
    }
    return q.saveLoadout.run(JSON.stringify(doc), userId).changes > 0 ? doc : null;
  }

  function recordStats(userId, { kills = 0, deaths = 0, seconds = 0, streak = 0 } = {}) {
    if (userId == null) return;
    q.recordStats.run(count(kills), count(deaths), count(seconds), count(streak), userId);
  }

  function leaderboard(limit = 10) {
    const n = Math.min(100, Math.max(1, Math.floor(Number(limit)) || 10));
    return q.leaderboard.all(n).map((r) => ({
      name: r.display_name, kills: r.kills, deaths: r.deaths, playSeconds: r.play_seconds, bestStreak: r.best_streak,
    }));
  }

  // A complete run, for the best-runs board. key: 'u:<id>' for an account, else 'n:<name>' (guests and bots).
  // lives: the run's lives (one at each level of the lobby); the board ranks by score / lives. No lives, no run.
  // loadout: the build the run ended with (an object or its JSON); kept when it is a loadout-sized object.
  // levels: { level: loadout } for the whole run (Game: p.runLevels), kept for copying (rankBoard's `plan`).
  const recordRun = db.transaction(({ userId = null, name, score, lives, kills = 0, bot = false, loadout = null, levels = null }) => {
    if (typeof name !== 'string' || !name || !Number.isFinite(score) || !Number.isInteger(lives) || lives < 1) return;
    const key = userId != null ? `u:${userId}` : `n:${name}`;
    q.insertRun.run(key, name, round2(score), count(kills), bot ? 1 : 0, now(), runBuild(loadout), runLevels(levels), lives, round2(score / lives));
    q.pruneRuns.run(key, key);
  });

  // The best runs by points per life, best first: [{ name, score, perLife, lives, kills, bot }], and with builds: true
  // each run's `loadout` (or null).
  // The game pushes this board over the socket without builds, so the push stays small.
  function bestRuns(limit = 10, { offset = 0, builds = false } = {}) {
    return q.bestRuns.all(listLimit(limit), listOffset(offset)).map((r) => {
      const run = { name: r.name, score: r.score, perLife: r.per_life, lives: r.lives, kills: r.kills, bot: !!r.bot };
      if (builds) run.loadout = parseLoadout(r.loadout);
      return run;
    });
  }
  const runCount = () => q.runCount.get();

  // ---- rank ----
  // A player's rating: { rating, peak, runs } or null before their first finished run. Guests have none.
  const rankKey = ({ userId = null, name, bot = false }) => (userId != null ? `u:${userId}` : bot && name ? `n:${name}` : null);
  function rankOf(who) {
    const key = rankKey(who);
    const row = key && q.rank.get(key);
    return row ? { rating: row.rating, peak: row.peak, runs: row.runs } : null;
  }

  // A run's new rating (worked out by the game), kept with the run in the player's history.
  // kind: 'run' (finished), 'early' (left late: counted as a run) or 'left' (left early: only the rating moves).
  const recordRanked = db.transaction(({ userId = null, name, bot = false, score, kills = 0, before = null, after, kind = 'run' }) => {
    const key = rankKey({ userId, name, bot });
    if (!key || !Number.isFinite(after) || !Number.isFinite(score)) return false;
    const t = now(), s = Math.round(score * 100) / 100;
    if (kind === 'left') { if (!q.setRating.run(after, t, key).changes) return false; }
    else q.upsertRank.run({ key, name, bot: bot ? 1 : 0, rating: after, score: s, at: t });
    q.insertHistory.run(key, s, count(kills), Number.isFinite(before) ? before : null, after, t, kind === 'left' || kind === 'early' ? kind : 'run');
    q.pruneHistory.run(key, key);
    return true;
  });

  // The standings, highest rating first, a page at a time: [{ place, name, rating, runs, bot, best }], place counting
  // from 1 at the top of the whole board, best the player's best kept run (by points per life) { score, perLife,
  // lives, kills, at, loadout } or null.
  // plans: true adds best.plan, that run's whole build to copy ({ levels }, or null): the Builds page asks for it.
  function rankBoard(limit = 10, { offset = 0, plans = false } = {}) {
    const from = listOffset(offset);
    return q.rankBoard.all(listLimit(limit), from).map((r, i) => {
      const best = r.b_score == null ? null : { score: r.b_score, perLife: r.b_per_life, lives: r.b_lives, kills: r.b_kills, at: r.b_at, loadout: parseLoadout(r.b_loadout) };
      if (best && plans) best.plan = runPlan(r.b_levels, r.b_loadout);
      return { place: from + i + 1, name: r.name, rating: r.rating, runs: r.runs, bot: !!r.bot, ...lookField(r.u_equipped), best };
    });
  }
  const rankCount = () => q.rankCount.get();
  // How a pilot's name is drawn on the board: their account colour and name style, or null for the plain one.
  // (Only when there is one: { look } or nothing.)
  function lookField(raw) {
    if (!raw) return {};
    const look = lookOf(parseLoadout(raw));
    return look.color == null && !look.tag ? {} : { look: { color: look.color, tag: look.tag } };
  }

  // What anyone may see of a player: an account by its username, or (bot: true) a bot by its name.
  function profile(name, { bot = false } = {}) {
    if (typeof name !== 'string' || !name || name.length > 32) return null;
    const u = bot ? null : q.userProfile.get(name);
    if (!bot && !u) return null;
    const key = u ? `u:${u.id}` : `n:${name}`;
    const r = q.rank.get(key);
    if (!u && !r?.bot) return null;
    return {
      name: u ? u.display_name : r.name, bot: !u, role: u ? u.role : 'bot',
      createdAt: u?.created_at ?? null, lastSeen: u?.last_seen ?? null,
      stats: u ? { kills: u.kills, deaths: u.deaths, playSeconds: u.play_seconds, bestStreak: u.best_streak } : null,
      rank: r ? {
        rating: r.rating, peak: r.peak, runs: r.runs, bestScore: r.best_score, totalScore: r.total_score,
        place: q.rankAbove.get(r.rating) + 1, of: q.rankCount.get(),
      } : null,
      recent: q.history.all(key, HISTORY_PER_PLAYER).map((h) => ({
        score: h.score, kills: h.kills, before: h.rating_before, after: h.rating_after, at: h.ended_at, kind: h.kind,
      })),
      best: q.runsOf.all(key).map((x) => ({ score: x.score, perLife: x.per_life, lives: x.lives, kills: x.kills, at: x.ended_at, loadout: parseLoadout(x.loadout) })),
    };
  }

  // ---- managing an account ----
  async function checkPassword(userId, proof) {
    if (!isProof(proof)) throw new AccountError(400, STALE_PAGE);
    const row = userId != null ? q.userAuth.get(userId) : undefined;
    if (!row || !(await verifyProof(proof, row.pw_salt, row.pw_hash)) || q.userAuth.get(userId)?.pw_hash !== row.pw_hash) throw new AccountError(401, 'That is not your current password.');
  }

  // Signs every other browser out; the one that asked (keepToken) stays in.
  async function changePassword(userId, currentProof, newProof, keepToken = null) {
    if (!isProof(newProof)) throw new AccountError(400, STALE_PAGE);
    const { salt, hash } = await hashProof(newProof);
    await checkPassword(userId, currentProof);   // (last, so nothing comes between the check and the change)
    q.setPassword.run(hash, salt, userId);
    q.otherSessions.run(userId, typeof keepToken === 'string' && TOKEN.test(keepToken) ? hashToken(keepToken) : '');
    return true;
  }

  function signOutOthers(userId, keepToken) {
    if (userId == null || typeof keepToken !== 'string' || !TOKEN.test(keepToken)) return 0;
    return q.otherSessions.run(userId, hashToken(keepToken)).changes;
  }

  const purge = db.transaction((userId) => {
    const key = `u:${userId}`;
    q.deleteRuns.run(key); q.deleteRank.run(key); q.deleteHistory.run(key);
    return q.deleteUser.run(userId).changes > 0;   // its sessions go with it (ON DELETE CASCADE)
  });
  // The account, its sessions, its rank and its runs: gone for good.
  async function deleteAccount(userId, proof) {
    await checkPassword(userId, proof);
    return purge(userId);
  }

  // ---- cosmetics (shared/cosmetics.js) ----
  // { xp, runs, kills, claimed: [reward ids], drawn: { pack tier id: the item it drew }, owned: [item ids],
  // equipped: { slot: item id } }, or null (no account).
  function cosmeticsOf(userId) {
    const row = userId != null ? q.cosmetics.get(userId) : undefined;
    if (!row) return null;
    const rows = q.claimed.all(userId), claimed = rows.map((r) => r.reward);
    const drawn = Object.fromEntries(rows.filter((r) => r.item).map((r) => [r.reward, r.item]));
    const owned = ownedItems(claimed, drawn);
    return {
      xp: row.xp, runs: row.runs_done, kills: row.kills, claimed, drawn, owned: [...owned],
      equipped: cleanEquipped(parseLoadout(row.equipped), owned),
      mastery: masteryOf(userId),
    };
  }

  // ---- kill-streak mastery (shared/cosmetics.js MASTERY) ----
  const isWeapon = (id) => Object.hasOwn(PARTS, id) && PARTS[id].meta.slot === 'weapon';
  // { weapon id: { tier (the best earned), worn } } for an account ({} for none).
  function masteryOf(userId) {
    if (userId == null) return {};
    return cleanMastery(Object.fromEntries(q.mastery.all(userId).map((r) => [r.weapon, { tier: r.tier, worn: r.worn }])), isWeapon);
  }
  // A streak earned `tier` with `weapon`: kept if it is the account's best with it, and put on. -> true when it was.
  function earnMastery(userId, weapon, tier) {
    const t = Math.min(MASTERY.length, Math.floor(Number(tier) || 0));
    if (userId == null || !isWeapon(weapon) || t < 1) return false;
    if ((masteryOf(userId)[weapon]?.tier ?? 0) >= t) return false;
    q.earnMastery.run(userId, weapon, t, t, now());
    return true;
  }
  // Wear a tier of a weapon's skin the account has earned (0: none). -> cosmeticsOf.
  function wearMastery(userId, weapon, tier) {
    const state = cosmeticsOf(userId);
    if (!state) throw new AccountError(401, 'Sign in to an account first.');
    const have = typeof weapon === 'string' && Object.hasOwn(state.mastery, weapon) ? state.mastery[weapon] : null;
    if (!have) throw new AccountError(403, 'You have not earned a skin for that weapon yet.');
    const t = Number(tier);
    if (!Number.isInteger(t) || t < 0 || t > have.tier) throw new AccountError(403, 'You have not earned that tier yet.');
    q.wearMastery.run(t, userId, weapon);
    return cosmeticsOf(userId);
  }

  // XP for a run (xpForRun): finished runs also count towards the service record. -> { gained, parts, before, after,
  // runs } or null (no account).
  const awardRun = db.transaction((userId, { kills = 0, score = 0, finished = true } = {}) => {
    const row = userId != null ? q.cosmetics.get(userId) : undefined;
    if (!row) return null;
    const { total, parts } = xpForRun({ kills, score, finished });
    q.addXp.run(total, finished ? 1 : 0, userId);
    return { gained: total, parts, before: row.xp, after: row.xp + total, runs: row.runs_done + (finished ? 1 : 0) };
  });

  // Claim a reward that has been reached. A pack tier draws one item of its pool that the pilot does not own, at
  // random (none left: the claim stands and gives nothing; the track has a tier for each item, so that is a catalogue
  // that shrank). -> { reward, items (what it gave), state (cosmeticsOf) }.
  const claimReward = db.transaction((userId, rewardId) => {
    const reward = typeof rewardId === 'string' && Object.hasOwn(REWARDS, rewardId) ? REWARDS[rewardId] : null;
    if (!reward) throw new AccountError(404, 'No such reward.');
    const state = cosmeticsOf(userId);
    if (!state) throw new AccountError(401, 'Sign in to an account first.');
    if (state.claimed.includes(reward.id)) throw new AccountError(409, 'You have claimed that already.');
    if (!unlocked(reward, state)) throw new AccountError(403, 'You have not reached that reward yet.');
    let items = reward.items, item = null;
    if (reward.pack) {
      const left = packLeft(reward.pack, state.owned);
      item = left.length ? left[crypto.randomInt(left.length)] : null;
      items = item ? [item] : [];
    }
    q.claim.run(userId, reward.id, now(), item);
    return { reward: reward.id, items, state: cosmeticsOf(userId) };
  });

  // Wear an owned item in its slot, or (item null) go back to the default look there. -> cosmeticsOf.
  function equip(userId, slot, itemId) {
    if (!Object.hasOwn(SLOTS, slot) || SLOTS[slot].owned) throw new AccountError(400, 'No such cosmetic slot.');
    const state = cosmeticsOf(userId);
    if (!state) throw new AccountError(401, 'Sign in to an account first.');
    const next = { ...state.equipped };
    if (itemId == null) delete next[slot];
    else {
      if (typeof itemId !== 'string' || !Object.hasOwn(ITEMS, itemId) || ITEMS[itemId].slot !== slot) throw new AccountError(400, 'That item does not go there.');
      if (!state.owned.includes(itemId)) throw new AccountError(403, 'You do not own that yet.');
      next[slot] = itemId;
    }
    q.setEquipped.run(JSON.stringify(next), userId);
    return cosmeticsOf(userId);
  }

  // Deletes an account by name, with no password: for the server's operator (scripts/delete-account.js), never a
  // request. -> true when there was one.
  function removeAccount(username) {
    const row = typeof username === 'string' ? q.userByName.get(username) : undefined;
    if (!row) return false;
    purge(row.id);
    return true;
  }

  function setRole(username, role) {
    if (!ROLES.includes(role)) throw new AccountError(400, `Roles are ${ROLES.join(' and ')}.`);
    return q.setRole.run(role, username).changes > 0;
  }

  return {
    register, login, createGuest, createSession, sessionFromToken, logout,
    sessionFromRequest: (req) => sessionFromToken(tokenFromRequest(req)),
    saveLoadout, saveBuilds, recordStats, leaderboard, recordRun, bestRuns, runCount, setRole,
    rankOf, recordRanked, rankBoard, rankCount, profile, changePassword, signOutOthers, deleteAccount, removeAccount,
    cosmeticsOf, awardRun, claimReward, equip, masteryOf, earnMastery, wearMastery,
    ...createWeaponStats(db),   // addWeaponStats(rows), weaponStats(): per-weapon telemetry (src/weapon-stats.js)
    prune: () => q.prune.run(now()).changes,
  };
}
