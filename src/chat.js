// The global chat: one room for everyone signed in (accounts and guests), polled over HTTP (src/app.js).
//   GET  /api/chat?after=<id>   { messages, latestId }: the newest KEEP messages, or only those after <id>
//                       Also online: { count, playing, people: [{ sid, name, guest, lobby: { id, name } | null }] }:
//                       who is on the site now (polled the chat in the last ONLINE_MS, or flying in an arena), people in
//                       arenas first. A message is said in every arena too (chat.onPost -> Lobbies.sayGlobal, src/app.js).
//   POST /api/chat/clear              admins only: wipe the chat (chat.clear). What is left is one 'clear' line, which
//                       tells every Chat page to empty its log and is said in every arena (Lobbies.sayGlobal).
//   POST /api/chat { text, builds }   a message. A line "// build <name>" carries that build of the author's: the
//                       client sends the plan with it (builds: { "<line>": { name, plan } }), cleaned here by
//                       shared/builds.js, so the card shows the build as it was when posted.
// Kept in SQLite (migrations/010-chat.sql) when given a db, else in memory (the tests).
import express from 'express';
import { cleanBuilds, cleanName } from '../shared/builds.js';

export const CHAT_MAX_LEN = 500;
export const CHAT_KEEP = 200;
export const ONLINE_MS = 20000;   // the Chat and Play pages poll every 3 s; a pilot gone this long has left
const ONLINE_LIST = 60;
const BUILD_LINE = /^\/\/\s*build\s+(.+)$/i;
const MAX_REFS = 4;

export function buildLine(line) {
  const m = BUILD_LINE.exec(String(line).trim());
  return m ? m[1].trim() : null;
}

function cleanRefs(text, raw) {
  const refs = {};
  if (!raw || typeof raw !== 'object') return refs;
  const lines = text.split('\n');
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (!Number.isInteger(i) || !lines[i] || buildLine(lines[i]) == null || n >= MAX_REFS) continue;
    const doc = cleanBuilds({ v: 2, active: 0, builds: [{ name: v?.name, levels: v?.plan?.levels }] });
    const b = doc?.builds?.[0];
    if (!b || !Object.keys(b.levels).length) continue;
    refs[i] = { name: cleanName(v?.name), plan: { levels: b.levels } };
    n++;
  }
  return refs;
}

function memoryStore() {
  const rows = [];
  let id = 0;
  return {
    add(m) { const row = { id: ++id, ...m }; rows.push(row); if (rows.length > CHAT_KEEP * 2) rows.splice(0, rows.length - CHAT_KEEP); return row; },
    since(after) { return rows.filter((r) => r.id > after).slice(-CHAT_KEEP); },
    dropBefore(id) { const i = rows.findIndex((r) => r.id >= id); rows.splice(0, i < 0 ? rows.length : i); },
  };
}

function sqlStore(db) {
  const insert = db.prepare('INSERT INTO chat_messages (created_at, sid, name, role, body, refs) VALUES (?, ?, ?, ?, ?, ?)');
  const since = db.prepare('SELECT * FROM (SELECT * FROM chat_messages WHERE id > ? ORDER BY id DESC LIMIT ?) ORDER BY id');
  const drop = db.prepare('DELETE FROM chat_messages WHERE id < ?');
  const row = (r) => ({ id: r.id, at: r.created_at, sid: r.sid, name: r.name, role: r.role, text: r.body, builds: r.refs ? JSON.parse(r.refs) : {} });
  return {
    add(m) {
      const info = insert.run(m.at, m.sid, m.name, m.role, m.text, Object.keys(m.builds).length ? JSON.stringify(m.builds) : null);
      return { id: Number(info.lastInsertRowid), ...m };
    },
    since(after) { return since.all(after, CHAT_KEEP).map(row); },
    dropBefore(id) { drop.run(id); },
  };
}

export function createChat(db = null, { now = Date.now } = {}) {
  const store = db ? sqlStore(db) : memoryStore();
  const recent = new Map();   // sid -> times of the last messages, for the rate limit
  const seen = new Map();     // sid -> { name, guest, at }: who has the chat open (online)
  const listeners = [];
  return {
    onPost(fn) { listeners.push(fn); },
    // A pilot polling the chat (the Play and Chat pages): on the site.
    touch(user) {
      const t = now();
      seen.set(user.sid, { name: user.name, guest: !!user.guest, at: t });
      if (seen.size > 2000) for (const [k, v] of seen) if (t - v.at > ONLINE_MS) seen.delete(k);
    },
    // Who is on the site: everyone seen lately, and everyone in an arena (where: Map sid -> { id, name, pilot, guest }).
    online(where = new Map()) {
      const t = now(), people = new Map();
      for (const [sid, w] of where) people.set(sid, { sid, name: w.pilot, guest: w.guest, lobby: { id: w.id, name: w.name } });
      for (const [sid, v] of seen) if (t - v.at < ONLINE_MS && !people.has(sid)) people.set(sid, { sid, name: v.name, guest: v.guest, lobby: null });
      const list = [...people.values()].sort((a, b) => (!!b.lobby - !!a.lobby) || (a.guest - b.guest) || a.name.localeCompare(b.name));
      return { count: people.size, playing: where.size, people: list.slice(0, ONLINE_LIST) };
    },
    post(user, { text, builds } = {}) {
      const body = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, CHAT_MAX_LEN);
      if (!body) throw Object.assign(new Error('Write a message first.'), { status: 400 });
      const t = now();
      const times = (recent.get(user.sid) || []).filter((x) => t - x < 30000);
      if (times.length >= 8 || (times.length && t - times[times.length - 1] < 700)) throw Object.assign(new Error('Slow down a little.'), { status: 429 });
      times.push(t);
      recent.set(user.sid, times);
      if (recent.size > 5000) for (const [k, v] of recent) if (!v.length || t - v[v.length - 1] > 30000) recent.delete(k);
      const m = store.add({ at: t, sid: user.sid, name: user.name, role: user.guest ? 'guest' : user.role || 'player', text: body, builds: cleanRefs(body, builds) });
      for (const fn of listeners) { try { fn(m); } catch { /* a listener never stops the post */ } }
      return m;
    },
    // An admin wiping the chat: everything goes but one line saying so, role 'clear'. Ids only ever grow (the line
    // is added before the rest is dropped), so a page polling "after <id>" sees the line and empties its log.
    clear(user) {
      const m = store.add({ at: now(), sid: user.sid, name: user.name, role: 'clear', text: `Chat was cleared by ${user.name}.`, builds: {} });
      store.dropBefore(m.id);
      for (const fn of listeners) { try { fn(m); } catch { /* a listener never stops the clear */ } }
      return m;
    },
    since: (after) => store.since(Math.max(0, Math.floor(Number(after)) || 0)),
  };
}

// where(): Map sid -> { id, name, pilot, guest, muted } of the people in arenas (Lobbies.whereabouts), for `online`.
export function chatRouter(accounts, chat, { where = () => new Map() } = {}) {
  const router = express.Router();
  router.use(express.json({ limit: '64kb' }));
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    req.user = accounts.sessionFromRequest(req);
    if (!req.user) return res.status(401).json({ error: 'Sign in or play as a guest first.' });
    next();
  });
  const view = (m) => ({ id: m.id, at: m.at, sid: m.sid, name: m.name, role: m.role, text: m.text, builds: m.builds });
  router.get('/', (req, res) => {
    const messages = chat.since(req.query.after).map(view);
    chat.touch(req.user);
    res.json({ messages, latestId: messages.at(-1)?.id ?? (Number(req.query.after) || 0), me: req.user.sid, online: chat.online(where()) });
  });
  router.post('/clear', (req, res) => {
    if (req.user.role !== 'admin' || req.user.guest) return res.status(403).json({ error: 'Only admins can clear the chat.' });
    res.json({ message: view(chat.clear(req.user)) });
  });
  router.post('/', (req, res) => {
    // Muted is muted here too: the account, or the pilot by an admin in the arena they are in (/mute).
    if (req.user.chatBanned || where().get(req.user.sid)?.muted) return res.status(403).json({ error: 'You are muted.' });
    try { res.json({ message: view(chat.post(req.user, req.body || {})) }); } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });
  return router;
}
