// Accounts, guests and sessions: registering and signing in with a password proof (src/passwords.js), guest sessions,
// session tokens (stored only as SHA-256 hashes, expiring after a sliding idle time), and what the game keeps per
// account: stats, loadout, role.
import crypto from 'node:crypto';
import { isProof, hashProof, verifyProof } from './passwords.js';

export const SESSION_COOKIE = 'cmb_session';
const DAY = 24 * 3600 * 1000;
export const ACCOUNT_TTL_MS = 30 * DAY, GUEST_TTL_MS = DAY;
// Expiry slides forward on use, but is written at most this often so that reading a session is rarely a write.
const TOUCH_MS = 15 * 60 * 1000;
const LOADOUT_MAX_BYTES = 2048;
const ROLES = ['player', 'admin'];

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
const count = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

export function createAccounts(db, { now = Date.now } = {}) {
  const q = {
    userByName: db.prepare('SELECT id, pw_hash, pw_salt FROM users WHERE username = ?'),
    nameExists: db.prepare('SELECT 1 FROM users WHERE username = ?'),
    insertUser: db.prepare(`INSERT INTO users (username, display_name, pw_hash, pw_salt, created_at, last_seen)
      VALUES (?, ?, ?, ?, ?, ?)`),
    insertSession: db.prepare(`INSERT INTO sessions (token_hash, user_id, guest_name, created_at, last_used, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)`),
    session: db.prepare(`SELECT s.token_hash, s.user_id, s.guest_name, s.last_used,
        u.display_name, u.role, u.kills, u.deaths, u.play_seconds, u.best_streak, u.loadout, u.chat_banned
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`),
    touchSession: db.prepare('UPDATE sessions SET last_used = ?, expires_at = ? WHERE token_hash = ?'),
    touchUser: db.prepare('UPDATE users SET last_seen = ? WHERE id = ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    prune: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    saveLoadout: db.prepare('UPDATE users SET loadout = ? WHERE id = ?'),
    recordStats: db.prepare(`UPDATE users SET kills = kills + ?, deaths = deaths + ?, play_seconds = play_seconds + ?,
      best_streak = MAX(best_streak, ?) WHERE id = ?`),
    leaderboard: db.prepare(`SELECT display_name, kills, deaths, play_seconds, best_streak FROM users
      WHERE kills > 0 ORDER BY kills DESC, id LIMIT ?`),
    setRole: db.prepare('UPDATE users SET role = ? WHERE username = ?'),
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
        stats: { ...ZERO_STATS }, loadout: null, chatBanned: false };
    }
    return {
      id: row.user_id, sid: `u:${row.user_id}`, name: row.display_name, guest: false, role: row.role,
      stats: { kills: row.kills, deaths: row.deaths, playSeconds: row.play_seconds, bestStreak: row.best_streak },
      loadout: parseLoadout(row.loadout), chatBanned: !!row.chat_banned,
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
    if (!row || !right) throw new AccountError(401, 'Wrong username or password.');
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

  function saveLoadout(userId, loadout) {
    if (userId == null) return false;
    if (loadout === null || typeof loadout !== 'object') throw new AccountError(400, 'A loadout must be an object.');
    const text = JSON.stringify(loadout);
    if (Buffer.byteLength(text) > LOADOUT_MAX_BYTES) throw new AccountError(400, 'That loadout is too large to save.');
    return q.saveLoadout.run(text, userId).changes > 0;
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

  function setRole(username, role) {
    if (!ROLES.includes(role)) throw new AccountError(400, `Roles are ${ROLES.join(' and ')}.`);
    return q.setRole.run(role, username).changes > 0;
  }

  return {
    register, login, createGuest, createSession, sessionFromToken, logout,
    sessionFromRequest: (req) => sessionFromToken(tokenFromRequest(req)),
    saveLoadout, recordStats, leaderboard, setRole,
    prune: () => q.prune.run(now()).changes,
  };
}
