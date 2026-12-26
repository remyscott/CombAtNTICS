// The browser side of accounts: turns a password into the proof the server expects (PBKDF2 via WebCrypto, with the
// settings from /api/auth-config) and wraps the /api account routes. The session itself is an httpOnly cookie.
const API = '/api';
// The host answers these while a deploy restarts the server (sw.js shows /updating.html for pages in that time).
const UPDATING = new Set([502, 503, 504]);
// Routes whose 401 is a wrong password, not a session the server no longer knows.
const PASSWORD_CHECKS = new Set(['/login', '/register', '/password', '/account/delete']);

const REQUEST_MS = 20000;   // a request not answered in this long is given up (a page waiting on one would wait for ever)
const UNREACHED = 'Could not reach the server. Check your connection and try again.';

let unauthorized = null;
// fn(): called on a 401 from a call that rides the session. main.js asks /api/me whether the session really is gone.
export function onUnauthorized(fn) { unauthorized = fn; }

async function request(method, path, payload) {
  const res = await fetch(`${API}${path}`, {
    method,
    signal: AbortSignal.timeout?.(REQUEST_MS),
    credentials: 'same-origin',
    headers: payload === undefined ? {} : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }).catch(() => { throw new Error(UNREACHED); });   // (the browser's own words are "Failed to fetch")
  let data = null;
  try { data = await res.json(); } catch { /* not JSON: the status below explains it */ }
  if (res.status === 401 && !PASSWORD_CHECKS.has(path)) unauthorized?.();
  if (!res.ok) {
    const text = data?.error || (UPDATING.has(res.status) ? 'An update is deploying. Try again in a minute.' : `The server answered ${res.status}. Try again.`);
    throw Object.assign(new Error(text), { status: res.status });
  }
  if (!data) throw new Error(UNREACHED);   // (cut off part way)
  return data;
}

let config = null;
export function getAuthConfig() {
  config ??= request('GET', '/auth-config').catch((e) => { config = null; throw e; });
  return config;
}

// The server never sees the password, only this, so its length is checked here.
export async function passwordProof(password) {
  if (typeof password !== 'string' || password.length < 6 || password.length > 200) {
    throw new Error('Passwords are 6 to 200 characters.');
  }
  if (!globalThis.crypto?.subtle) throw new Error('Open Combantics over https (or localhost) to sign in.');
  const { salt, iterations, bytes } = await getAuthConfig();
  const encode = (text) => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encode(salt), iterations }, key, bytes * 8);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const pageQuery = (limit, offset) => {
  const q = new URLSearchParams();
  if (limit) q.set('limit', String(limit));
  if (offset) q.set('offset', String(offset));
  const s = q.toString();
  return s ? `?${s}` : '';
};

export const api = {
  register: async (username, password) => request('POST', '/register', { username, proof: await passwordProof(password) }),
  login: async (username, password) => request('POST', '/login', { username, proof: await passwordProof(password) }),
  guest: (name) => request('POST', '/guest', name ? { name } : {}),
  logout: () => request('POST', '/logout'),
  me: () => request('GET', '/me'),
  // The whole builds document (shared/builds.js) -> { ok, saved, builds (as the server kept it) }.
  saveBuilds: (builds) => request('PUT', '/builds', { builds }),
  // The boards a page at a time: limit rows (the server's default 10, at most 500) from offset.
  runs: (limit, offset) => request('GET', `/runs${pageQuery(limit, offset)}`),
  ranks: (limit, offset) => request('GET', `/ranks${pageQuery(limit, offset)}`),
  // The top pilots with their best run's whole build to copy (best.plan): GET /api/builds/top.
  topBuilds: (limit, offset) => request('GET', `/builds/top${pageQuery(limit, offset)}`),
  profile: (name, bot = false) => request('GET', `/profile/${encodeURIComponent(name)}${bot ? '?bot=1' : ''}`),
  changePassword: async (current, next) => request('POST', '/password', { current: await passwordProof(current), next: await passwordProof(next) }),
  signOutOthers: () => request('POST', '/sessions/revoke'),
  deleteAccount: async (password) => request('POST', '/account/delete', { proof: await passwordProof(password) }),
  cosmetics: () => request('GET', '/cosmetics'),
  claimReward: (reward) => request('POST', '/cosmetics/claim', { reward }),
  equip: (slot, item) => request('PUT', '/cosmetics/equip', { slot, item }),
  wearMastery: (weapon, tier) => request('PUT', '/cosmetics/mastery', { weapon, tier }),
  // The global chat (src/chat.js): messages after an id, and a message with the builds its "// build" lines carry.
  chat: (after) => request('GET', `/chat${after ? `?after=${encodeURIComponent(after)}` : ''}`),
  sendChat: (text, builds) => request('POST', '/chat', { text, builds }),
  clearChat: () => request('POST', '/chat/clear'),   // admins only
  leaderboard: (limit) => request('GET', `/leaderboard${limit ? `?limit=${encodeURIComponent(limit)}` : ''}`),
};
