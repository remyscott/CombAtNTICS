// The lobbies: the Play page of the site shell (ui/shell.js). A compact row per running arena: its map as a small
// silhouette, its name (and the rating it asks for, on that rank's card), its numbers each in a pill, a Join key into
// the hangar for it, and an arrow that opens who is in it on their rank cards (and, for the owner, its settings:
// ui/lobbyadmin.js). Each fact is said once: the key itself says Full, Locked or Not open yet.
//
//   createLobby({ fetchLobbies, onQueue, onLobbies, getUser }) -> { el, setActive(on), refresh(), active, data }
//     el              the content of the Play page (main.js hands it to shell.addPage)
//     fetchLobbies()  Promise of GET /api/lobbies (src/game/lobbies.js summary: { now, default, lobbies })
//     onQueue(lobby)  the Join key of a lobby: its summary
//     getUser()       the signed-in user (its rating opens rated lobbies; `owner` shows the lobby settings)
//     onLobbies(data) every fresh list (main.js points the warm-up at the default lobby's map)
//     setActive(on)   main.js: true while the Play page is showing
// The list is fetched when it becomes active and every POLL_MS while it is and the tab is visible, never otherwise.
// Styles: css/lobby.css.
import { h } from './dom.js';
import { sound } from '../sound.js';
import { contextMenu, copyText } from './contextmenu.js';
import { rankChip } from './rankbadge.js';
import { createAdmin } from './lobbyadmin.js';

const POLL_MS = 5000;
const SLOW_POLL_MS = 15000;   // after a failed fetch
const ANSWER_MS = 15000;      // a fetch not answered in this long has failed (or the list would never be asked for again)
const THUMB_W = 480;          // the silhouette is painted once per map at this many pixels across, then scaled

// ---- map silhouettes ------------------------------------------------------------------------------------------

let mapsModule = null;
const loadMaps = () => (mapsModule ??= import('/shared/maps.js').catch((e) => { mapsModule = null; throw e; }));
const thumbs = new Map();   // map id -> offscreen canvas

// The map's solids in the page's colours: concrete and steel in the control grey, belts cold, spikes red, spawn
// points as light ticks; the bottom of the well behind. Clipped to the arena and a little of what is under its floor.
function paintMap(map) {
  const css = getComputedStyle(document.documentElement);
  const c = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const b = map.bounds, x0 = b.x0, x1 = b.x1, y0 = b.y0, y1 = Math.min(b.killY ?? b.y1 + 6, b.y1 + (b.y1 - b.y0) * 0.09);
  const scale = THUMB_W / (x1 - x0);
  const off = document.createElement('canvas');
  off.width = THUMB_W; off.height = Math.max(1, Math.round((y1 - y0) * scale));
  const g = off.getContext('2d');
  g.fillStyle = c('--well', '#000');
  g.fillRect(0, 0, off.width, off.height);
  g.save();
  g.scale(scale, scale);
  g.translate(-x0, -y0);
  const metal = (s) => s.finish?.metal;
  const fill = (s) => (s.dmg ? c('--bad', '#f8665e') : s.conveyor ? c('--cold-lo', '#1d5f78')
    : metal(s) === 'wood' ? '#4a4034' : metal(s) === 'painted' ? c('--rule-hi', '#3a434f') : c('--s4', '#242a33'));
  for (const s of map.solids || []) {
    g.fillStyle = fill(s);
    g.beginPath();
    if (s.t === 'circle') g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    else if (s.pts?.length) s.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    else continue;
    g.closePath();
    g.fill();
  }
  // Lit top edges: a hairline along every upward-facing side, so decks read as decks at this size.
  g.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  g.lineWidth = 1 / scale;
  for (const s of map.solids || []) {
    if (!s.pts?.length) continue;
    for (let i = 0; i < s.pts.length; i++) {
      const [ax, ay] = s.pts[i], [bx, by] = s.pts[(i + 1) % s.pts.length];
      if (bx > ax && Math.abs(by - ay) < (bx - ax) * 1.2) { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
    }
  }
  g.fillStyle = c('--tx2', '#b2bcc6');
  for (const [x, y] of map.spawns || []) g.fillRect(x - 0.6, y - 0.6, 1.2, 1.2);
  g.restore();
  return off;
}

async function drawThumb(canvas, mapId) {
  let off = thumbs.get(mapId);
  if (!off) {
    const { MAPS } = await loadMaps();
    if (!MAPS[mapId]) return;
    off = paintMap(MAPS[mapId]);
    thumbs.set(mapId, off);
  }
  canvas.width = off.width; canvas.height = off.height;
  canvas.getContext('2d').drawImage(off, 0, 0);
}

// ---- the page --------------------------------------------------------------------------------------------------

const canQueue = (l) => l.state !== 'upcoming' && l.state !== 'full';
// Whether this player's rating opens a lobby with a rank floor (admins may look in on any).
const rated = (l, user) => !l.minRank || user?.role === 'admin' || (user?.rank?.rating ?? -1) >= l.minRank.min;
const canJoin = (l, user) => canQueue(l) && rated(l, user);

// A number in its own pill, then what it counts: "[3/16] players".
const stat = (cls = '') => {
  const num = h(`b.lb-num${cls ? `.${cls}` : ''}`), unit = h('span.lb-unit');
  const el = h('span.lb-stat', num, unit);
  return { el, set(n, u) { num.textContent = n; unit.textContent = u; } };
};

export function createLobby({ fetchLobbies, onQueue, onLobbies, getUser = () => null }) {
  let data = null;            // the last list
  let on = false;             // the page is showing
  let pollTimer = 0, inflight = false, focusOnData = false;
  const cards = new Map();    // lobby id -> row record
  const open = new Set();     // ids of the rows whose details are showing
  const queue = (l) => { if (!l || !canJoin(l, getUser())) return; sound.play('click'); onQueue?.(l); };

  const lobbiesEl = h('div.lb-list');
  const status = h('p.lb-status', { role: 'status' }, 'Finding lobbies…');
  const admin = createAdmin({ onChange: () => refresh() });
  // The one rule newcomers miss, where they pick a lobby (each row has its own lives and levels).
  const rule = h('p.lb-rule', h('b', 'Every run ends.'), ' You get one life at each level, and each death gives you one more point to build with. Die at the top level and that run is over for good: your points and score start over.');
  const el = h('div.lb', rule, lobbiesEl, status, admin.el);

  // ---- a row per lobby, kept between polls (so focus, the drawn map and an open editor stay put) ----
  function makeCard(id) {
    const name = h('h2.lb-name');
    const gate = h('span.lb-gate');
    const thumb = h('canvas.lb-thumb', { 'aria-hidden': 'true' });
    const people = stat(), bots = stat('lb-num-quiet'), lives = stat('lb-num-quiet'), levels = stat('lb-num-quiet');
    const offRating = h('span.lb-tag', 'Rating off');
    const sandboxTag = h('span.lb-tag.lb-tag-sandbox', { title: 'Try any build at any level. Nothing here counts toward your rating, XP or stats.' }, 'Sandbox');
    const stats = h('div.lb-stats', people.el, bots.el, lives.el, levels.el, sandboxTag, offRating);
    const go = h('button.btn.btn-hot.lb-go', { type: 'button', onclick: () => queue(rec.l) }, 'Join');
    const detailsId = `lb-more-${id}`;
    const more = h('button.btn.btn-quiet.lb-more', { type: 'button', 'aria-expanded': 'false', 'aria-controls': detailsId, onclick: () => toggle() },
      h('span.lb-chev', { 'aria-hidden': 'true' }));
    const blurb = h('p.lb-blurb');
    const whoList = h('ul.lb-who');
    const editSlot = h('div.lb-edit-slot');
    const details = h('div.lb-details', { id: detailsId, hidden: true }, blurb, whoList, editSlot);
    const rowEl = h('article.lb-row',
      h('div.lb-main',
        h('div.lb-thumb-well', thumb),
        h('div.lb-info', h('div.lb-head', name, gate), stats),
        h('div.lb-keys', go, more)),
      details);
    const rec = { el: rowEl, l: null, mapId: null, go, update };
    function toggle(force) {
      const show = force ?? details.hidden;
      details.hidden = !show;
      more.setAttribute('aria-expanded', String(show));
      rowEl.classList.toggle('is-open', show);
      if (show) open.add(id); else open.delete(id);
      nameMore();
      if (show) fill();
    }
    const nameMore = () => more.setAttribute('aria-label', `${details.hidden ? 'Show' : 'Hide'} who is in ${rec.l.name}`);
    contextMenu(rowEl, () => rec.l && [
      { label: canJoin(rec.l, getUser()) ? `Join ${rec.l.name}` : `${rec.l.name}: ${go.textContent}`, disabled: !canJoin(rec.l, getUser()), run: () => queue(rec.l) },
      { label: details.hidden ? 'Show who is in it' : 'Hide details', run: () => toggle() },
      { label: 'Copy lobby name', run: () => copyText(rec.l.name) },
      'sep',
      { label: 'Refresh the list', run: () => { sound.play('click'); refresh(); } },
    ]);
    // The details: the blurb, everyone in the lobby on their rank card, and for the admin the lobby's settings.
    function fill() {
      const l = rec.l;
      blurb.textContent = l.blurb || '';
      blurb.hidden = !l.blurb;
      const who = l.who || [];
      whoList.replaceChildren(...(who.length ? who.map((p) => h('li.lb-who-row',
        rankChip(p.name, p.rating, { cls: 'lb-who-card' }),
        p.dummy ? h('span.lb-tag', 'Dummy') : p.bot ? h('span.lb-tag', 'Bot') : null,
        h('span.lb-who-lv', { title: 'Level' }, h('b.lb-num.lb-num-quiet', String(p.level)), h('span.lb-unit', 'lv')),
        h('span.lb-who-k', { title: 'Kills this run' }, h('b.lb-num.lb-num-quiet', String(p.kills ?? 0)), h('span.lb-unit', p.kills === 1 ? 'kill' : 'kills'))))
        : [h('li.lb-who-none', l.state === 'upcoming' ? 'Not open yet' : 'Nobody in it right now')]));
      const user = getUser();
      if (user?.owner) admin.mount(editSlot, l.id); else editSlot.replaceChildren();
    }
    function update(next) {
      rec.l = next;
      const user = getUser();
      rowEl.dataset.state = next.state;
      name.textContent = next.name;
      gate.replaceChildren(...(next.minRank ? [rankChip(`${next.minRank.name}+`, next.minRank.min, { cls: 'lb-gate-card', crest: true })] : []));
      gate.hidden = !next.minRank;
      if (rec.mapId !== next.map.id) { rec.mapId = next.map.id; drawThumb(thumb, next.map.id).catch((e) => { rec.mapId = null; console.warn('lobby: could not draw the map', e); }); }   // (the next list tries again)
      const shown = next.state !== 'upcoming';
      // People only once someone is in it: an empty lobby leads with its bots instead of a bare "0/16".
      people.set(`${next.players}/${next.capacity}`, next.players === 1 ? 'player' : 'players'); people.el.hidden = !shown || !next.players;
      people.el.classList.toggle('is-full', next.state === 'full');
      // Bots: who is flying now, or (benched while the lobby is empty) how many would come back to fly with you: the
      // server counts only bots rated for the lobby (botsReady), so a high floor with few such bots says so.
      if (next.sandbox) {
        // A sandbox has no bots, only its training dummies, which never fight back.
        bots.set(String(next.dummies ?? 0), next.dummies === 1 ? 'dummy' : 'dummies');
        bots.el.hidden = !next.dummies;
        bots.el.title = 'Training dummies stand still and never fight back';
      } else {
        const botsNow = next.players ? next.bots : (next.botsReady ?? Math.max(next.bots, (next.botFill ?? 0) - 1));
        bots.set(String(botsNow), next.players ? (botsNow === 1 ? 'bot' : 'bots') : (botsNow === 1 ? 'bot ready' : 'bots ready'));
        bots.el.hidden = !shown || !botsNow;
        bots.el.title = botsNow ? 'Bots keep the arena busy: they fill in for missing players and step aside as people join' : '';
      }
      const r = next.rules || {};
      lives.set(String(r.lives ?? ''), r.lives === 1 ? 'life' : 'lives'); lives.el.hidden = r.lives == null;
      levels.set(`${r.start}–${r.max}`, 'levels'); levels.el.hidden = r.start == null;
      levels.el.title = r.sandbox ? 'Fly any of these levels: pick one in the hangar' : r.leaveFree != null ? (r.leaveFree ? `Leaving before ${r.leaveFree} ${r.leaveFree === 1 ? 'level is' : 'levels are'} played costs rating` : 'Leave whenever you like: no penalty') : '';
      sandboxTag.hidden = !next.sandbox;
      offRating.hidden = r.ranked !== false || !!next.sandbox;
      const locked = canQueue(next) && !rated(next, user);
      go.disabled = !canJoin(next, user);
      go.textContent = next.state === 'full' ? 'Full' : next.state === 'upcoming' ? 'Not open yet' : locked ? 'Locked' : 'Join';
      go.title = locked ? `For ${next.minRank.name} players and up` : '';
      go.setAttribute('aria-label', canJoin(next, user) ? `Join ${next.name}` : `${next.name}: ${go.textContent}`);
      nameMore();
      if (open.has(id) && details.hidden) toggle(true);
      else if (!details.hidden) fill();
    }
    return rec;
  }

  function render() {
    const list = data?.lobbies || [];
    const seen = new Set();
    list.forEach((l) => {
      seen.add(l.id);
      let rec = cards.get(l.id);
      if (!rec) { rec = makeCard(l.id); cards.set(l.id, rec); }
      rec.update(l);
    });
    for (const [id, rec] of cards) if (!seen.has(id)) { rec.el.remove(); cards.delete(id); }
    // In the list's order, the default lobby first; move only what moved, so a focused key keeps its focus.
    list.forEach((l, i) => { const row = cards.get(l.id).el; if (lobbiesEl.children[i] !== row) lobbiesEl.insertBefore(row, lobbiesEl.children[i] || null); });
    if (!list.length) say('No lobby is running right now. This list checks again every few seconds.');
    admin.setOwner(!!getUser()?.owner);
    if (focusOnData) { focusOnData = false; focusFirst(); }
  }

  function say(text, bad = false) {
    status.textContent = text || '';
    status.classList.toggle('is-bad', bad);
  }

  // The default lobby's Queue key, when nothing else has the focus (the page just opened by itself, not from the nav).
  function focusFirst() {
    const first = cards.get(data?.default)?.go;
    if (!first || first.disabled || !first.offsetParent) return false;
    if (document.activeElement && document.activeElement !== document.body) return false;
    first.focus({ preventScroll: true });
    return true;
  }

  // ---- polling: only while the page shows and the tab is visible ----
  const active = () => on && document.visibilityState === 'visible';
  async function refresh() {
    if (inflight) return;
    inflight = true;
    clearTimeout(pollTimer);
    let wait = POLL_MS, late = 0;
    try {
      const next = await Promise.race([fetchLobbies(), new Promise((_, fail) => { late = setTimeout(() => fail(new Error('no answer')), ANSWER_MS); })]);
      if (!next || !Array.isArray(next.lobbies)) throw new Error('bad list');
      data = next;
      say('');
      render();
      onLobbies?.(data);
    } catch {
      wait = SLOW_POLL_MS;
      say(data ? 'Lost touch with the server: these numbers may be out of date. Retrying…' : 'Could not reach the server. Retrying…', true);
    } finally {
      inflight = false;
      clearTimeout(late);
      clearTimeout(pollTimer);
      pollTimer = active() ? setTimeout(refresh, wait) : 0;
    }
  }
  function stopTimers() { clearTimeout(pollTimer); pollTimer = 0; }
  document.addEventListener('visibilitychange', () => { if (active()) refresh(); else stopTimers(); });

  return {
    el,
    setActive(next) {
      next = !!next;
      if (next === on) { if (on && data) focusFirst(); return; }
      on = next;
      if (!on) { stopTimers(); return; }
      if (data) render();
      focusOnData = !(data && focusFirst());
      if (active()) refresh();
    },
    refresh,
    get active() { return on; },
    get data() { return data; },
  };
}
