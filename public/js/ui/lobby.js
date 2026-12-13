// The lobby page: between the gate and the hangar. Which arenas are running (a card each, the default one first and
// largest: its map as a silhouette, who is in it, who leads, the run's rules, and a Queue key into the hangar for
// it), the events strip (live and upcoming events with countdowns), the boards, and the pilot's account.
//
//   createLobby(root, { getUser, boards, fetchLobbies, onQueue, onLobbies, onProfile, onSettings, onSignOut,
//                       onCreateAccount }) -> { show(), hide(), setUser(user), refresh(), visible, data }
//     boards          an element to embed (ui/boards.js createBoards().el)
//     fetchLobbies()  Promise of GET /api/lobbies (src/game/lobbies.js summary: { now, default, lobbies })
//     onQueue(lobby)  the Queue key of a lobby: its summary
//     onLobbies(data) every fresh list (main.js points the warm-up at the default lobby's map)
// The list is fetched on show and every POLL_MS while the page is shown and the tab is visible, never otherwise.
// Styles: css/lobby.css.
import { h, clear, logo } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankStyle, rankTip } from './rankbadge.js';

const POLL_MS = 5000;
const SLOW_POLL_MS = 15000;   // after a failed fetch
const THUMB_W = 480;          // the silhouette is painted once per map at this many pixels across, then scaled

// "2d 4h", "3h 05m", "4m 09s", "12s".
function countdown(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const two = (n) => String(n).padStart(2, '0');
  if (d) return `${d}d ${hr}h`;
  if (hr) return `${hr}h ${two(m)}m`;
  if (m) return `${m}m ${two(sec)}s`;
  return `${sec}s`;
}
const when = (ms) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

// ---- map silhouettes ------------------------------------------------------------------------------------------

let mapsModule = null;
const loadMaps = () => (mapsModule ??= import('/shared/maps.js').catch((e) => { mapsModule = null; throw e; }));
const thumbs = new Map();   // map id -> offscreen canvas

// The map's solids in the panel's colours: concrete and steel in the key grey, decks lighter, belts cold, spikes
// red, spawn points as amber ticks; the bottom of the well behind. Clipped to the arena and a little of what is
// under its floor.
function paintMap(map) {
  const css = getComputedStyle(document.documentElement);
  const c = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const b = map.bounds, x0 = b.x0, x1 = b.x1, y0 = b.y0, y1 = Math.min(b.killY ?? b.y1 + 6, b.y1 + (b.y1 - b.y0) * 0.09);
  const scale = THUMB_W / (x1 - x0);
  const off = document.createElement('canvas');
  off.width = THUMB_W; off.height = Math.max(1, Math.round((y1 - y0) * scale));
  const g = off.getContext('2d');
  g.fillStyle = c('--well', '#070808');
  g.fillRect(0, 0, off.width, off.height);
  // A faint grid, every 10 m.
  g.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  g.lineWidth = 1;
  for (let x = Math.ceil(x0 / 10) * 10; x < x1; x += 10) { const px = Math.round((x - x0) * scale) + 0.5; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, off.height); g.stroke(); }
  for (let y = Math.ceil(y0 / 10) * 10; y < y1; y += 10) { const py = Math.round((y - y0) * scale) + 0.5; g.beginPath(); g.moveTo(0, py); g.lineTo(off.width, py); g.stroke(); }
  g.save();
  g.scale(scale, scale);
  g.translate(-x0, -y0);
  const metal = (s) => s.finish?.metal;
  const fill = (s) => (s.dmg ? c('--bad', '#f2564f') : s.conveyor ? c('--cold-lo', '#1f6f8c')
    : metal(s) === 'wood' ? c('--amber-lo', '#96641c') : metal(s) === 'painted' ? c('--rule-hi', '#59626b') : c('--s3', '#303337'));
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
  g.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  g.lineWidth = 1 / scale;
  for (const s of map.solids || []) {
    if (!s.pts?.length) continue;
    for (let i = 0; i < s.pts.length; i++) {
      const [ax, ay] = s.pts[i], [bx, by] = s.pts[(i + 1) % s.pts.length];
      if (bx > ax && Math.abs(by - ay) < (bx - ax) * 1.2) { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
    }
  }
  g.fillStyle = c('--amber', '#ffb648');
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
  canvas.style.aspectRatio = `${off.width} / ${off.height}`;
  canvas.getContext('2d').drawImage(off, 0, 0);
}

// ---- the page -------------------------------------------------------------------------------------------------

export function createLobby(root, { getUser, boards, fetchLobbies, onQueue, onLobbies, onProfile, onSettings, onSignOut, onCreateAccount }) {
  let data = null;            // the last list
  let skew = 0;               // server clock minus ours
  let pollTimer = 0, tickTimer = 0, inflight = false, focusOnData = false;
  const cards = new Map();    // lobby id -> card record

  // ---- top bar (as the hangar's) ----
  const acctName = h('strong.lb-acct-name');
  const acctNote = h('span.lb-acct-note');
  const acctBtn = h('button.lb-acct-btn', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => onProfile?.() }, acctName, acctNote);
  const createBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account');
  const settingsBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) }, 'Settings');
  const signOutBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => onSignOut?.() }, 'Sign out');
  const top = h('header.lb-top.strap',
    logo('span.lb-logo'),
    h('span.lb-crumb.lbl', 'Lobby'),
    h('div.lb-acct', acctBtn, createBtn, settingsBtn, signOutBtn));

  // ---- events strip ----
  const eventsList = h('div.lb-events-l');
  const eventsEl = h('section.lb-events', { 'aria-label': 'Events' },
    h('h2.lb-sec-h.lbl', h('span.lb-sec-i', 'EV'), 'Events'),
    eventsList);

  // ---- lobbies ----
  const lobbiesEl = h('div.lb-lobbies');
  const status = h('p.lb-status', { role: 'status' });

  // ---- side: boards ----
  const side = h('aside.lb-side',
    h('section.lb-board.plate-bare', { 'aria-label': 'Leaderboard' },
      h('div.panel-h', h('span.lbl', 'Leaderboard'), h('span.lb-board-n', 'all lobbies')),
      h('div.lb-board-b', boards || null)),
    h('p.lb-side-note', 'Runs from every lobby. Pick a ranked pilot to see their profile.'));

  clear(root).append(h('div.lb-frame', top,
    h('div.lb-main',
      h('section.lb-centre', { 'aria-label': 'Lobbies' },
        h('h2.lb-sec-h.lbl', h('span.lb-sec-i', 'LB'), 'Lobbies', h('span.lb-sec-hint', 'pick one, fit a build, drop in')),
        lobbiesEl, status, eventsEl),
      side)));

  // ---- account ----
  function renderAccount() {
    const user = getUser?.();
    if (!user) return;
    acctName.textContent = user.name;
    createBtn.hidden = !user.guest;
    const rating = user.rank?.rating ?? null;
    acctBtn.className = `lb-acct-btn ${rankClass(rating)}`;
    acctBtn.setAttribute('style', rankStyle(user.name));
    acctBtn.title = `${rankTip(rating)}. Open your profile.`;
    acctNote.textContent = rating != null ? String(Math.round(rating)) : user.guest ? 'Guest' : 'Unranked';
  }

  // ---- a card per lobby, kept between polls (so focus and the drawn map stay put) ----
  function makeCard(l) {
    const led = h('span.led');
    const name = h('h3.lb-card-name.stencil');
    const state = h('span.lb-card-state.lbl');
    const thumb = h('canvas.lb-thumb', { 'aria-hidden': 'true' });
    const mapName = h('span.lb-map-name');
    const mapFacts = h('span.lb-map-facts');
    const blurb = h('p.lb-blurb');
    const people = h('span.lb-count-n.num');
    const bots = h('span.lb-count-b');
    const gaugeFill = h('i');
    const leaders = h('ol.lb-lead');
    const rules = h('p.lb-rules');
    const mods = h('div.lb-mods');
    const go = h('button.btn.btn-hot.lb-go', { type: 'button', onclick: () => { if (!rec.l || go.disabled) return; sound.play('click'); onQueue?.(rec.l); } }, 'Queue');
    const el = h('article.lb-card.plate',
      h('div.lb-card-h.strap', led, name, state),
      h('div.lb-card-b',
        h('figure.lb-map', h('div.lb-thumb-well.readout', thumb), h('figcaption', mapName, mapFacts)),
        h('div.lb-info',
          blurb,
          h('div.lb-count',
            h('span.lbl', 'Pilots'), h('span.lb-count-r.readout', people), bots,
            h('span.gauge.lb-count-g', gaugeFill)),
          h('div.lb-lead-w', h('span.lbl', 'Leading'), leaders),
          rules, mods,
          h('div.lb-go-row', go))));
    const rec = { el, l: null, mapId: null, go, update };
    function update(next) {
      rec.l = next;
      el.classList.toggle('is-featured', !!next.default);
      el.dataset.state = next.state;
      name.textContent = next.name;
      blurb.textContent = next.event?.blurb || next.blurb || '';
      blurb.hidden = !blurb.textContent;
      const m = next.map;
      mapName.textContent = m.name;
      mapFacts.textContent = ` · ${m.width} × ${m.height} m · ${m.spawns} spawns${m.features.length ? ` · ${m.features.join(', ')}` : ''}`;
      if (rec.mapId !== m.id) { rec.mapId = m.id; drawThumb(thumb, m.id).catch((e) => console.warn('lobby: could not draw the map', e)); }
      people.textContent = `${next.players}/${next.capacity}`;
      bots.textContent = next.state === 'upcoming' ? '' : next.bots ? `+ ${next.bots} ${next.bots === 1 ? 'bot' : 'bots'}` : next.players ? '' : `bots fill to ${next.botFill}`;
      gaugeFill.style.transform = `scaleX(${Math.min(1, next.players / Math.max(1, next.capacity))})`;
      clear(leaders);
      if (!next.leaders.length) leaders.append(h('li.lb-lead-none', next.state === 'upcoming' ? 'Not started' : next.players ? 'Nobody has scored yet' : 'Waiting for pilots'));
      next.leaders.forEach((r, i) => leaders.append(h(`li${i ? '' : '.is-first'}`,
        h('span.lb-lead-n', r.name, r.bot ? h('span.lb-bot', 'bot') : null),
        h('span.lb-lead-s.num', r.score.toFixed(2)))));
      rules.textContent = next.rules.line;
      clear(mods);
      for (const t of next.event?.modifiers || []) mods.append(h('span.lb-chip', t));
      mods.hidden = !mods.childElementCount;
      led.style.color = next.state === 'full' ? 'var(--bad)' : next.state === 'upcoming' ? 'var(--amber-lo)' : 'var(--ok)';
      go.disabled = next.state === 'upcoming' || next.state === 'full';
      go.textContent = next.state === 'full' ? 'Full' : next.state === 'upcoming' ? 'Not open yet' : next.default ? 'Queue' : 'Queue for event';
      tickCard(rec);
    }
    return rec;
  }

  // The live bits of a card: its state line counts down.
  function tickCard(rec) {
    const l = rec.l, now = Date.now() + skew;
    const el = rec.el.querySelector('.lb-card-state');
    if (l.state === 'upcoming' && l.event?.startsAt) el.textContent = `Opens in ${countdown(l.event.startsAt - now)}`;
    else if (l.state === 'live' && l.event?.endsAt) el.textContent = `Live · ${countdown(l.event.endsAt - now)} left`;
    else el.textContent = { open: 'Open', live: 'Live', full: 'Full', upcoming: 'Upcoming' }[l.state] || l.state;
  }

  function renderEvents() {
    clear(eventsList);
    const evs = (data?.lobbies || []).filter((l) => l.event);
    if (!evs.length) {
      eventsList.append(h('p.lb-none', h('span.lbl', 'No events scheduled'), h('span.lb-none-t', 'There is one lobby running. Events show up here with a countdown when they are announced.')));
      return;
    }
    for (const l of evs) {
      const at = h('span.lb-ev-at.num', { 'data-id': l.id });
      eventsList.append(h(`article.lb-ev.plate-bare${l.state === 'live' ? '.is-live' : ''}`,
        h('div.lb-ev-h', h('span.led', { style: { color: l.state === 'live' ? 'var(--hot)' : 'var(--amber-lo)' } }), h('strong.lb-ev-t', l.event.title), at),
        l.event.blurb ? h('p.lb-ev-b', l.event.blurb) : null,
        l.event.modifiers.length ? h('div.lb-mods', l.event.modifiers.map((t) => h('span.lb-chip', t))) : null));
    }
    tickEvents();
  }
  function tickEvents() {
    const now = Date.now() + skew;
    for (const el of eventsList.querySelectorAll('.lb-ev-at')) {
      const l = data?.lobbies.find((x) => x.id === el.dataset.id);
      if (!l) continue;
      const e = l.event;
      el.textContent = l.state === 'live' ? (e.endsAt ? `LIVE · ends in ${countdown(e.endsAt - now)}` : 'LIVE')
        : e.startsAt ? `in ${countdown(e.startsAt - now)} · ${when(e.startsAt)}` : 'soon';
    }
  }

  function render() {
    const list = data?.lobbies || [];
    const seen = new Set();
    list.forEach((l) => {
      seen.add(l.id);
      let rec = cards.get(l.id);
      if (!rec) { rec = makeCard(l); cards.set(l.id, rec); }
      rec.update(l);
    });
    for (const [id, rec] of cards) if (!seen.has(id)) { rec.el.remove(); cards.delete(id); }
    // In the list's order, the default lobby first; append only what moved, so a focused key keeps its focus.
    list.forEach((l, i) => { const el = cards.get(l.id).el; if (lobbiesEl.children[i] !== el) lobbiesEl.insertBefore(el, lobbiesEl.children[i] || null); });
    lobbiesEl.classList.toggle('is-single', list.length === 1);
    renderEvents();
    if (focusOnData) {
      focusOnData = false;
      const first = cards.get(data.default)?.go;
      if (first && !first.disabled && (!document.activeElement || document.activeElement === document.body || !root.contains(document.activeElement))) first.focus({ preventScroll: true });
    }
  }

  // ---- polling: only while shown and the tab is visible ----
  const active = () => !root.hidden && document.visibilityState === 'visible';
  async function refresh() {
    if (inflight) return;
    inflight = true;
    clearTimeout(pollTimer);
    let wait = POLL_MS;
    try {
      const next = await fetchLobbies();
      if (!next || !Array.isArray(next.lobbies)) throw new Error('bad list');
      data = next;
      skew = (Number(next.now) || Date.now()) - Date.now();
      status.textContent = '';
      status.classList.remove('is-bad');
      render();
      onLobbies?.(data);
    } catch {
      wait = SLOW_POLL_MS;
      status.textContent = data ? 'Lost touch with the server: these numbers may be stale.' : 'Could not reach the server. Retrying…';
      status.classList.add('is-bad');
    } finally {
      inflight = false;
      if (active()) pollTimer = setTimeout(refresh, wait);
    }
  }
  function startTimers() {
    clearInterval(tickTimer);
    tickTimer = setInterval(() => { for (const rec of cards.values()) tickCard(rec); tickEvents(); }, 1000);
    refresh();
  }
  function stopTimers() { clearTimeout(pollTimer); clearInterval(tickTimer); pollTimer = 0; tickTimer = 0; }
  document.addEventListener('visibilitychange', () => { if (active()) startTimers(); else stopTimers(); });

  return {
    show() {
      root.hidden = false;
      renderAccount();
      if (data) render();
      focusOnData = true;
      if (data) { const first = cards.get(data.default)?.go; if (first && !first.disabled) { first.focus({ preventScroll: true }); focusOnData = false; } }
      if (active()) startTimers();
    },
    hide() { root.hidden = true; stopTimers(); },
    setUser() { renderAccount(); },
    refresh,
    get visible() { return !root.hidden; },
    get data() { return data; },
  };
}
