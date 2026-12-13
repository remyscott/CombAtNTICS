// The lobbies, as two pages of the site shell (ui/shell.js): Play, a compact row per running arena (its map as a
// small silhouette, who is in it, who leads, the run's rules, and a Queue key into the hangar for it) under one slim
// banner when an event is live or coming; and Events, the events with their countdowns.
//
//   createLobby({ fetchLobbies, onQueue, onLobbies, onEvents }) -> { el, eventsEl, setActive(on), refresh(), active, data }
//     el, eventsEl    the content of the Play page and of the Events page (main.js hands them to shell.addPage)
//     fetchLobbies()  Promise of GET /api/lobbies (src/game/lobbies.js summary: { now, default, lobbies })
//     onQueue(lobby)  the Queue key of a lobby: its summary
//     onLobbies(data) every fresh list (main.js points the warm-up at the default lobby's map)
//     onEvents()      the banner on Play was picked: go to the Events page
//     setActive(on)   main.js: true while the Play or the Events page is showing
// The list is fetched when it becomes active and every POLL_MS while it is and the tab is visible, never otherwise.
// Styles: css/lobby.css.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';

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
  canvas.getContext('2d').drawImage(off, 0, 0);
}

// ---- the pages -------------------------------------------------------------------------------------------------

const STATE_TEXT = { open: 'Open', live: 'Live', full: 'Full', upcoming: 'Upcoming' };
const canQueue = (l) => l.state !== 'upcoming' && l.state !== 'full';

export function createLobby({ fetchLobbies, onQueue, onLobbies, onEvents }) {
  let data = null;            // the last list
  let skew = 0;               // server clock minus ours
  let on = false;             // a page of ours is showing
  let pollTimer = 0, tickTimer = 0, inflight = false, focusOnData = false;
  const cards = new Map();    // lobby id -> row record
  const now = () => Date.now() + skew;
  const queue = (l) => { if (!l || !canQueue(l)) return; sound.play('click'); onQueue?.(l); };

  // ---- Play ----
  const bannerLed = h('span.led');
  const bannerText = h('span.lb-banner-t');
  const bannerAt = h('span.lb-banner-at.num');
  const banner = h('button.lb-banner.plate-bare', { type: 'button', hidden: true, onclick: () => onEvents?.() },
    bannerLed, bannerText, bannerAt, h('span.lb-banner-go', 'Events ›'));
  const lobbiesEl = h('div.lb-list');
  const status = h('p.lb-status', { role: 'status' });
  const el = h('div.lb', banner, lobbiesEl, status);

  // ---- Events ----
  const eventsEl = h('div.lb-events');

  // ---- a row per lobby, kept between polls (so focus and the drawn map stay put) ----
  function makeCard() {
    const led = h('span.led');
    const name = h('h2.lb-name');
    const state = h('span.lb-state.lbl');
    const thumb = h('canvas.lb-thumb', { 'aria-hidden': 'true' });
    const map = h('p.lb-map');
    const people = h('span.lb-count.readout');
    const bots = h('span.lb-bots');
    const leaders = h('p.lb-lead');
    const rules = h('p.lb-rules');
    const go = h('button.btn.btn-hot.lb-go', { type: 'button', onclick: () => queue(rec.l) }, 'Queue');
    const rowEl = h('article.lb-row.plate-bare',
      h('div.lb-thumb-well.readout', thumb),
      h('div.lb-info',
        h('div.lb-row-h', led, name, state),
        map,
        h('p.lb-pilots', h('span.lbl', 'Pilots'), people, bots),
        rules, leaders),
      h('div.lb-go-w', go));
    const rec = { el: rowEl, l: null, mapId: null, go, state, update };
    function update(next) {
      rec.l = next;
      rowEl.dataset.state = next.state;
      name.textContent = next.name;
      const m = next.map;
      map.textContent = `${m.name} · ${m.width} × ${m.height} m`;
      if (rec.mapId !== m.id) { rec.mapId = m.id; drawThumb(thumb, m.id).catch((e) => console.warn('lobby: could not draw the map', e)); }
      people.textContent = `${next.players}/${next.capacity}`;
      bots.textContent = next.state === 'upcoming' ? '' : next.bots ? `+ ${next.bots} ${next.bots === 1 ? 'bot' : 'bots'}` : '';
      const lead = (next.leaders || []).slice(0, 3);
      leaders.textContent = lead.length ? `Leading: ${lead.map((r) => `${r.name} ${r.score.toFixed(2)}`).join(' · ')}`
        : next.state === 'upcoming' ? 'Not started' : next.players ? 'Nobody has scored yet' : 'Waiting for pilots';
      rules.textContent = next.rules?.line || '';
      rules.hidden = !rules.textContent;
      led.style.color = next.state === 'full' ? 'var(--bad)' : next.state === 'upcoming' ? 'var(--amber-lo)' : 'var(--ok)';
      go.disabled = !canQueue(next);
      go.textContent = next.state === 'full' ? 'Full' : next.state === 'upcoming' ? 'Not open yet' : 'Queue';
      tickCard(rec);
    }
    return rec;
  }

  // The live bit of a row: its state line counts down.
  function tickCard(rec) {
    const l = rec.l;
    if (l.state === 'upcoming' && l.event?.startsAt) rec.state.textContent = `Opens in ${countdown(l.event.startsAt - now())}`;
    else if (l.state === 'live' && l.event?.endsAt) rec.state.textContent = `Live · ${countdown(l.event.endsAt - now())} left`;
    else rec.state.textContent = STATE_TEXT[l.state] || l.state;
  }

  // ---- events: the one the banner names (a live one first, else the next to open), and the Events page ----
  const eventLobbies = () => (data?.lobbies || []).filter((l) => l.event);
  function headline() {
    const evs = eventLobbies();
    const live = evs.filter((l) => l.state !== 'upcoming').sort((a, b) => (a.event.endsAt || Infinity) - (b.event.endsAt || Infinity))[0];
    return live || evs.filter((l) => l.state === 'upcoming').sort((a, b) => (a.event.startsAt || Infinity) - (b.event.startsAt || Infinity))[0] || null;
  }
  const eventAt = (l) => {
    const e = l.event;
    return l.state !== 'upcoming' ? (e.endsAt ? `ends in ${countdown(e.endsAt - now())}` : 'on now')
      : e.startsAt ? `in ${countdown(e.startsAt - now())}` : 'soon';
  };
  function tickBanner() {
    const l = headline();
    banner.hidden = !l;
    if (!l) return;
    const live = l.state !== 'upcoming';
    banner.classList.toggle('is-live', live);
    bannerLed.style.color = live ? 'var(--hot)' : 'var(--amber-lo)';
    bannerText.textContent = `${live ? 'Live event' : 'Next event'}: ${l.event.title}`;
    bannerAt.textContent = eventAt(l);
  }

  function renderEvents() {
    clear(eventsEl);
    const evs = eventLobbies();
    if (!evs.length) {
      eventsEl.append(h('div.lb-none', h('p.lbl', 'No events scheduled'), h('p.lb-none-t', 'Events show up here with a countdown when they are announced.')));
      return;
    }
    for (const l of evs) {
      const live = l.state !== 'upcoming';
      eventsEl.append(h(`article.lb-ev.plate-bare${live ? '.is-live' : ''}`,
        h('div.lb-ev-h', h('span.led', { style: { color: live ? 'var(--hot)' : 'var(--amber-lo)' } }), h('h2.lb-ev-t', l.event.title), h('span.lb-ev-at.num', { 'data-id': l.id })),
        l.event.blurb ? h('p.lb-ev-b', l.event.blurb) : null,
        l.event.modifiers?.length ? h('div.lb-mods', l.event.modifiers.map((t) => h('span.lb-chip', t))) : null,
        h('div.lb-ev-f',
          h('span.lb-ev-where', `${l.name} · ${l.map.name}${l.event.startsAt && !live ? ` · ${when(l.event.startsAt)}` : ''}`),
          h('button.btn.btn-hot.lb-go', { type: 'button', disabled: !canQueue(l), onclick: () => queue(l) }, l.state === 'full' ? 'Full' : live ? 'Queue' : 'Not open yet'))));
    }
    tickEvents();
  }
  function tickEvents() {
    for (const at of eventsEl.querySelectorAll('.lb-ev-at')) {
      const l = data?.lobbies.find((x) => x.id === at.dataset.id);
      if (l?.event) at.textContent = l.state !== 'upcoming' ? `LIVE · ${eventAt(l)}` : eventAt(l);
    }
  }
  // What the events look like from outside (a change is worth a new Events page; a countdown is not).
  let eventsKey = '';

  function render() {
    const list = data?.lobbies || [];
    const seen = new Set();
    list.forEach((l) => {
      seen.add(l.id);
      let rec = cards.get(l.id);
      if (!rec) { rec = makeCard(); cards.set(l.id, rec); }
      rec.update(l);
    });
    for (const [id, rec] of cards) if (!seen.has(id)) { rec.el.remove(); cards.delete(id); }
    // In the list's order, the default lobby first; move only what moved, so a focused key keeps its focus.
    list.forEach((l, i) => { const row = cards.get(l.id).el; if (lobbiesEl.children[i] !== row) lobbiesEl.insertBefore(row, lobbiesEl.children[i] || null); });
    tickBanner();
    // The Events page is rebuilt only when an event changed, so a focused Queue key there keeps its focus too.
    const key = JSON.stringify(eventLobbies().map((l) => [l.id, l.state, l.name, l.map.id, l.event]));
    if (key !== eventsKey || !eventsEl.firstChild) { eventsKey = key; renderEvents(); } else tickEvents();
    if (focusOnData) { focusOnData = false; focusFirst(); }
  }

  // The default lobby's Queue key, when nothing else has the focus (the page just opened by itself, not from the nav).
  function focusFirst() {
    const first = cards.get(data?.default)?.go;
    if (!first || first.disabled || !first.offsetParent) return false;
    if (document.activeElement && document.activeElement !== document.body) return false;
    first.focus({ preventScroll: true });
    return true;
  }

  // ---- polling: only while a page of ours shows and the tab is visible ----
  const active = () => on && document.visibilityState === 'visible';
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
      clearTimeout(pollTimer);
      pollTimer = active() ? setTimeout(refresh, wait) : 0;
    }
  }
  function startTimers() {
    clearInterval(tickTimer);
    tickTimer = setInterval(() => { for (const rec of cards.values()) tickCard(rec); tickBanner(); tickEvents(); }, 1000);
    refresh();
  }
  function stopTimers() { clearTimeout(pollTimer); clearInterval(tickTimer); pollTimer = 0; tickTimer = 0; }
  document.addEventListener('visibilitychange', () => { if (active()) startTimers(); else stopTimers(); });

  return {
    el, eventsEl,
    setActive(next) {
      next = !!next;
      if (next === on) { if (on && data) focusFirst(); return; }
      on = next;
      if (!on) { stopTimers(); return; }
      if (data) render();
      focusOnData = !(data && focusFirst());
      if (active()) startTimers();
    },
    refresh,
    get active() { return on; },
    get data() { return data; },
  };
}
