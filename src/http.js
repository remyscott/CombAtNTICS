// The /api routes for accounts and guests: JSON in and out, the session cookie, and per-IP rate limits.
import express from 'express';
import { SALT, ITERATIONS, BYTES } from './passwords.js';
import { SESSION_COOKIE, ACCOUNT_TTL_MS, GUEST_TTL_MS, tokenFromRequest } from './accounts.js';

const MINUTE = 60 * 1000, HOUR = 60 * MINUTE;

const httpError = (status, message) => Object.assign(new Error(message), { status });

// Fixed-window counters per key. check() refuses a key that is over its limit; hit() counts one event; release() takes
// one back.
export function rateLimiter(limit, windowMs) {
  const hits = new Map();
  const live = (key, now) => {
    const h = hits.get(key);
    return h && h.resetAt > now ? h : null;
  };
  return {
    check(key, now = Date.now()) {
      const h = live(key, now);
      if (h && h.count >= limit) {
        throw httpError(429, `Too many attempts. Try again in ${Math.ceil((h.resetAt - now) / MINUTE)} minute(s).`);
      }
    },
    hit(key, now = Date.now()) {
      if (hits.size > 10000) for (const [k, h] of hits) if (h.resetAt <= now) hits.delete(k);
      const h = live(key, now);
      if (h) h.count++;
      else hits.set(key, { count: 1, resetAt: now + windowMs });
    },
    release(key, now = Date.now()) {
      const h = live(key, now);
      if (h && h.count > 0) h.count--;
    },
  };
}

// req.ip follows the app's 'trust proxy' setting, so behind a proxy that setting decides whose address is limited.
const clientIp = (req) => req.ip ?? req.socket?.remoteAddress ?? 'unknown';

const isHttps = (req) => req.secure || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';

function setSessionCookie(req, res, token, guest) {
  const maxAge = Math.floor((guest ? GUEST_TTL_MS : ACCOUNT_TTL_MS) / 1000);
  res.append('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`);
}
function clearSessionCookie(req, res) {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`);
}

const body = (req) => (req.body && typeof req.body === 'object' ? req.body : {});

// What went wrong with an /api request, as JSON.
export function apiErrors(err, _req, res, _next) {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request was not valid JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That request is too large.' });
  // Other body-parser errors (bad charset, encoding) carry a type and a status of their own.
  if (err.type) return res.status(err.status ?? 400).json({ error: 'That request could not be read.' });
  if (Number.isInteger(err.status) && err.status >= 400 && err.status < 600) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Try again.' });
}

// onAccountGone(sid): called after an account is deleted, so the game can drop its player.
export function createApiRouter(accounts, { onAccountGone } = {}) {
  const router = express.Router();
  // Logins count failures only, so a classroom sharing one address is not locked out by people who type correctly.
  const failedLogins = rateLimiter(20, 15 * MINUTE);
  const registrations = rateLimiter(10, HOUR);
  const guests = rateLimiter(30, HOUR);

  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  // The pilot's builds (shared/builds.js): the whole document, so it gets a bigger body than the rest (a loadout for
  // every level of six builds). Ahead of the general parser below, which would refuse it. { builds } -> { ok, saved,
  // builds (as kept: every loadout normalized) }; a guest's is not kept (saved: false).
  router.put('/builds', express.json({ limit: '64kb' }), (req, res) => {
    const user = accounts.sessionFromRequest(req);
    if (!user) throw httpError(401, 'Sign in or play as a guest first.');
    if (user.guest) { res.json({ ok: true, saved: false }); return; }
    const builds = accounts.saveBuilds(user.id, body(req).builds);
    res.json({ ok: true, saved: !!builds, builds });
  });

  router.use(express.json({ limit: '8kb' }));

  // Signing in replaces whatever session the browser held, so the old row does not linger until it expires.
  function signIn(req, res, { token, user }) {
    accounts.logout(tokenFromRequest(req));
    setSessionCookie(req, res, token, user.guest);
    res.json({ user });
  }

  router.get('/auth-config', (_req, res) => res.json({ salt: SALT, iterations: ITERATIONS, bytes: BYTES }));

  router.post('/register', async (req, res) => {
    const ip = clientIp(req);
    registrations.check(ip);
    registrations.hit(ip);   // (counted from the start, as with logins below; taken back if no account came of it)
    const { username, proof } = body(req);
    let result;
    try { result = await accounts.register(username, proof); } catch (e) { registrations.release(ip); throw e; }
    signIn(req, res, result);
  });

  router.post('/login', async (req, res) => {
    const ip = clientIp(req);
    failedLogins.check(ip);
    // Counted as a failure from the start, so guesses sent all at once cannot all pass the check before any is counted;
    // taken back if it turns out not to be a wrong password.
    failedLogins.hit(ip);
    const { username, proof } = body(req);
    let result;
    try {
      result = await accounts.login(username, proof);
    } catch (e) {
      if (e.status !== 401) failedLogins.release(ip);
      throw e;
    }
    failedLogins.release(ip);
    signIn(req, res, result);
  });

  router.post('/guest', (req, res) => {
    const ip = clientIp(req);
    guests.check(ip);
    const result = accounts.createGuest(body(req).name);
    guests.hit(ip);
    signIn(req, res, result);
  });

  router.post('/logout', (req, res) => {
    accounts.logout(tokenFromRequest(req));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    const token = tokenFromRequest(req);
    const user = accounts.sessionFromToken(token);
    // Renewed on each visit, so the cookie lasts as long as the session's sliding expiry does.
    if (user) setSessionCookie(req, res, token, user.guest);
    res.json({ user });
  });

  router.put('/loadout', (req, res) => {
    const user = accounts.sessionFromRequest(req);
    if (!user) throw httpError(401, 'Sign in or play as a guest first.');
    const saved = user.guest ? false : accounts.saveLoadout(user.id, body(req).loadout);
    res.json({ ok: true, saved });
  });

  router.get('/leaderboard', (req, res) => {
    res.json({ leaders: accounts.leaderboard(req.query.limit ?? 10) });
  });

  // The boards, a page at a time: ?limit= (1 to 500, default 10) rows from ?offset= (default 0). `total` is the whole
  // board's length, so a client can page through all of it.
  const page = (req) => ({ limit: req.query.limit ?? 10, offset: Math.max(0, Math.floor(Number(req.query.offset)) || 0) });

  router.get('/runs', (req, res) => {
    const { limit, offset } = page(req);
    res.json({ runs: accounts.bestRuns(limit, { offset, builds: true }), offset, total: accounts.runCount() });
  });

  router.get('/ranks', (req, res) => {
    const { limit, offset } = page(req);
    res.json({ ranks: accounts.rankBoard(limit, { offset }), offset, total: accounts.rankCount() });
  });

  // Per-weapon telemetry (src/weapon-stats.js): { rows: [{ weapon, band, bot, damage, kills, deaths, aliveSecs, dpm, kd }] },
  // running totals by weapon id, level band and bots-or-people. Nothing about who.
  router.get('/weapon-stats', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ rows: accounts.weaponStats?.() ?? [] });
  });

  // The Builds page: the top of the standings, each with their best run's whole build to copy (best.plan). ?offset=
  // picks a place (the leaderboard copies one pilot's build: ?limit=1&offset=place-1).
  router.get('/builds/top', (req, res) => {
    const { limit, offset } = page(req);
    res.json({ ranks: accounts.rankBoard(Math.min(50, Number(limit) || 10), { offset, plans: true }), offset, total: accounts.rankCount() });
  });

  // Anyone's public profile: an account by username, or ?bot=1 a bot by name.
  router.get('/profile/:name', (req, res) => {
    const profile = accounts.profile(req.params.name, { bot: req.query.bot === '1' });
    if (!profile) throw httpError(404, 'No such pilot.');
    res.json({ profile });
  });

  const account = (req) => {
    const user = accounts.sessionFromRequest(req);
    if (!user || user.guest) throw httpError(401, 'Sign in to an account first.');
    return user;
  };
  // Password checks here are rate limited with the logins: a stolen session must not be a way to guess the password.
  async function guarded(req, work) {
    const ip = clientIp(req);
    failedLogins.check(ip);
    failedLogins.hit(ip);
    try {
      const result = await work();
      failedLogins.release(ip);
      return result;
    } catch (e) {
      if (e.status !== 401) failedLogins.release(ip);
      throw e;
    }
  }

  // Cosmetics (shared/cosmetics.js): the pilot's XP, claimed rewards, inventory and what they wear. A guest has none:
  // { cosmetics: null }. Claim: { reward } -> { reward, items, cosmetics }. Equip: { slot, item | null } -> { cosmetics }.
  router.get('/cosmetics', (req, res) => {
    const user = accounts.sessionFromRequest(req);
    if (!user) throw httpError(401, 'Sign in or play as a guest first.');
    res.json({ cosmetics: user.guest ? null : accounts.cosmeticsOf(user.id) });
  });
  router.post('/cosmetics/claim', (req, res) => {
    const user = account(req);
    const { reward, items, state } = accounts.claimReward(user.id, body(req).reward);
    res.json({ reward, items, cosmetics: state });
  });
  router.put('/cosmetics/equip', (req, res) => {
    const user = account(req);
    const { slot, item = null } = body(req);
    res.json({ cosmetics: accounts.equip(user.id, slot, item) });
  });
  // Wear a tier of a weapon's mastery skin that has been earned (0: none): { weapon, tier } -> { cosmetics }.
  router.put('/cosmetics/mastery', (req, res) => {
    const user = account(req);
    const { weapon, tier = 0 } = body(req);
    res.json({ cosmetics: accounts.wearMastery(user.id, weapon, tier) });
  });

  router.post('/password', async (req, res) => {
    const user = account(req);
    const { current, next } = body(req);
    await guarded(req, () => accounts.changePassword(user.id, current, next, tokenFromRequest(req)));
    res.json({ ok: true });
  });

  router.post('/sessions/revoke', (req, res) => {
    const user = account(req);
    res.json({ ok: true, ended: accounts.signOutOthers(user.id, tokenFromRequest(req)) });
  });

  router.post('/account/delete', async (req, res) => {
    const user = account(req);
    await guarded(req, () => accounts.deleteAccount(user.id, body(req).proof));
    onAccountGone?.(user.sid);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.use(apiErrors);

  return router;
}
