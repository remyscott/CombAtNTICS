// The lobbies: the Play page of the site shell (ui/shell.js). A compact row per running arena: its map as a small
// silhouette, its name, who is in it, the run's rules, who leads (once someone has scored), and a Queue key into the
// hangar for it. Each fact is said once: the key itself says Full or Not open yet, so the row has no status label.
//
//   createLobby({ fetchLobbies, onQueue, onLobbies }) -> { el, setActive(on), refresh(), active, data }
//     el              the content of the Play page (main.js hands it to shell.addPage)
//     fetchLobbies()  Promise of GET /api/lobbies (src/game/lobbies.js summary: { now, default, lobbies })
//     onQueue(lobby)  the Queue key of a lobby: its summary
//     onLobbies(data) every fresh list (main.js points the warm-up at the default lobby's map)
//     setActive(on)   main.js: true while the Play page is showing
// The list is fetched when it becomes active and every POLL_MS while it is and the tab is visible, never otherwise.
// Styles: css/lobby.css.
import { h } from './dom.js';
import { sound } from '../sound.js';

const POLL_MS = 5000;
const SLOW_POLL_MS = 15000;   // after a failed fetch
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

export function createLobby({ fetchLobbies, onQueue, onLobbies }) {
  let data = null;            // the last list
  let on = false;             // the page is showing
  let pollTimer = 0, inflight = false, focusOnData = false;
  const cards = new Map();    // lobby id -> row record
  const queue = (l) => { if (!l || !canQueue(l)) return; sound.play('click'); onQueue?.(l); };

  const lobbiesEl = h('div.lb-list');
  const status = h('p.lb-status', { role: 'status' }, 'Finding lobbies…');
  const el = h('div.lb', lobbiesEl, status);

  // ---- a row per lobby, kept between polls (so focus and the drawn map stay put) ----
  function makeCard() {
    const name = h('h2.lb-name');
    const thumb = h('canvas.lb-thumb', { 'aria-hidden': 'true' });
    const facts = h('p.lb-facts');
    const leaders = h('p.lb-lead');
    const rules = h('p.lb-rules');
    const go = h('button.btn.btn-hot.lb-go', { type: 'button', onclick: () => queue(rec.l) }, 'Queue');
    const rowEl = h('article.lb-row',
      h('div.lb-thumb-well', thumb),
      h('div.lb-info', name, facts, rules, leaders),
      go);
    const rec = { el: rowEl, l: null, mapId: null, go, update };
    function update(next) {
      rec.l = next;
      rowEl.dataset.state = next.state;
      name.textContent = next.name;
      const m = next.map;
      if (rec.mapId !== m.id) { rec.mapId = m.id; drawThumb(thumb, m.id).catch((e) => console.warn('lobby: could not draw the map', e)); }
      const who = next.state === 'upcoming' ? '' : `${next.players}/${next.capacity} pilots${next.bots ? ` + ${next.bots} ${next.bots === 1 ? 'bot' : 'bots'}` : ''}`;
      facts.textContent = [m.name, who].filter(Boolean).join(' · ');
      const lead = (next.leaders || []).slice(0, 3);
      leaders.textContent = lead.length ? `Leading: ${lead.map((r) => `${r.name} ${r.score.toFixed(2)}`).join(' · ')}` : '';
      leaders.hidden = !lead.length;
      rules.textContent = next.rules?.line || '';
      rules.hidden = !rules.textContent;
      go.disabled = !canQueue(next);
      go.textContent = next.state === 'full' ? 'Full' : next.state === 'upcoming' ? 'Not open yet' : 'Queue';
      go.setAttribute('aria-label', canQueue(next) ? `Queue for ${next.name}` : `${next.name}: ${go.textContent}`);
    }
    return rec;
  }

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
    if (!list.length) say('No lobby is running right now. This list checks again every few seconds.');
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
    let wait = POLL_MS;
    try {
      const next = await fetchLobbies();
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
