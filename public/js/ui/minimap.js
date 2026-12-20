// Minimap: the whole arena in the HUD's bottom-right corner. Terrain is painted once per map onto an offscreen
// canvas; moving platforms and every living mech are drawn over it a few times a second from the client's views.
// Players are bright ringed dots labelled with their name's first letter; bots are small, dim squares underneath;
// your own mech is the large dot with a white ring. Someone else's cloaked mech (FLAG.CLOAK) is not on it.
//
// The Drift (a map with `drift`) is the window as it stands, repainted each time it steps on a square: its ground
// tinted by biome, its liquids in their colours, the bulkhead in warning yellow with what lies behind it dimmed
// (built, not yet open), and over it, every redraw, the Scour's hull and the line of its edge.
import { h, hex } from './dom.js';
import { veiled } from '../cloakfx.js';
import { scourEdge, SCOUR_MOUTH, SQ } from '/shared/driftmap.js';
import { driftLook } from '/shared/driftlooks.js';

const GROUND = [0x7d, 0x87, 0x90];
const LIQUID_COLORS = { coolant: '#46deff', slag: '#ff6416', rot: '#6f7a2c' };   // (water: its biome's own, look.liquid)
// The ground of a biome: the plain grey, half way to the biome's first colour (brought to the grey's brightness, so
// a dark biome still stands out from the panel behind it).
function biomeFill(look) {
  const c = look.palette.core[0], rgb = [(c >> 16) & 255, (c >> 8) & 255, c & 255], k = 150 / Math.max(...rgb, 1);
  return 'rgb(' + rgb.map((v, i) => Math.round((Math.min(255, v * k) + GROUND[i]) / 2)).join(',') + ')';
}

const WIDTH_REM = 16;     // on-screen width; the height follows the map's aspect
const REDRAW_MS = 66;     // ~15 fps is plenty for dots

export function createMinimap() {
  const canvas = h('canvas.hud-minimap', { 'aria-hidden': 'true' });
  const ctx = canvas.getContext('2d');
  let terrain = null, mapId = null, scale = 1, b = null, last = 0;

  // CSS px width and device pixel ratio; the terrain is repainted when either changes (resize, zoom).
  // (The root font size is read once and again on a resize, not on every redraw: getComputedStyle after the HUD
  // has written to the page forces a style recalculation.)
  let rem = 0;
  addEventListener('resize', () => { rem = 0; });
  const sizeKey = (map) => {
    rem ||= parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const w = Math.round(WIDTH_REM * rem), dpr = window.devicePixelRatio || 1;
    return { key: `${map.navId || map.id}:${map.drift?.rev ?? ''}:${w}:${dpr}`, w, dpr };   // (navId and rev: a map that changes, the Drift, as it now stands and as dug)
  };

  function layout(map, { key, w, dpr }) {
    b = map.bounds;
    const hgt = Math.round(w * (b.y1 - b.y0) / (b.x1 - b.x0));
    canvas.style.width = `${w}px`; canvas.style.height = `${hgt}px`;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    scale = canvas.width / (b.x1 - b.x0);
    terrain = paintTerrain(map, canvas.width, canvas.height);
    mapId = key;
  }

  function paintTerrain(map, w, hgt) {
    const off = document.createElement('canvas');
    off.width = w; off.height = hgt;
    const g = off.getContext('2d');
    g.scale(scale, scale);
    g.translate(-b.x0, -b.y0);
    const strip = map.drift?.strip, fills = new Map();   // square -> its biome's ground colour
    const lookOf = (sq) => driftLook(strip.biomeAt(Math.max(0, sq)).id);
    const fillOf = (sq) => { let f = fills.get(sq); if (!f) fills.set(sq, f = biomeFill(lookOf(sq))); return f; };
    if (strip) for (const l of map.liquids || []) {
      g.globalAlpha = 0.75;
      g.fillStyle = LIQUID_COLORS[l.kind] || hex(lookOf(l.sq ?? Math.floor((l.x0 + l.x1) / 2 / SQ)).liquid.color);
      g.fillRect(l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0);
    }
    g.globalAlpha = 1;
    // Each colour's solids as one path, filled once: the Drift's rock is many pieces, and filled one at a time their
    // anti-aliased edges would leave a hairline along every seam.
    let wall = null;
    const paths = new Map();   // fill -> its path
    for (const s of map.solids || []) {
      if (s.t !== 'poly' || !s.pts?.length) continue;
      if (s.bulkhead) { wall = s; continue; }
      const fill = s.dmg ? '#c94a3a' : strip && s.sq != null ? fillOf(s.sq) : '#7d8790';
      let path = paths.get(fill);
      if (!path) paths.set(fill, path = new Path2D());
      s.pts.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      path.closePath();
    }
    for (const [fill, path] of paths) { g.fillStyle = fill; g.fill(path); }
    if (wall) {
      // the bulkhead, wide enough to see at this size; what is behind it is built but not open yet
      const x = Math.min(...wall.pts.map((p) => p[0])), wide = Math.max(1.5, 2 / scale);
      g.fillStyle = 'rgba(7,9,12,0.55)';
      g.fillRect(x, b.y0, b.x1 - x, b.y1 - b.y0);
      g.fillStyle = '#ffc040';
      g.fillRect(x, b.y0, wide, b.y1 - b.y0);
    }
    return off;
  }

  // Positions come from the views the scene draws (interpolated for others, predicted for you).
  function draw(client, now) {
    const map = client?.map;
    if (!map?.bounds) { canvas.hidden = true; return; }
    canvas.hidden = false;
    if (now - last < REDRAW_MS) return;
    last = now;
    const size = sizeKey(map);
    if (size.key !== mapId) layout(map, size);

    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(terrain, 0, 0);
    const px = (x) => (x - b.x0) * scale, py = (y) => (y - b.y0) * scale;

    // The Scour: the machine's hull over what it has taken, its mouth, and its edge (the same clock the arena draws
    // it from).
    if (map.drift) {
      const e = Math.min(b.x1, scourEdge(map, client.serverTick || 0));
      if (e > b.x0) {
        const color = driftLook(map.drift.strip.biomeAt(Math.max(0, Math.floor(e / SQ))).id).scour.color, line = Math.max(1.5 * (window.devicePixelRatio || 1), 1);
        ctx.fillStyle = hex(color);
        ctx.globalAlpha = 0.5; ctx.fillRect(0, 0, px(e), H);
        ctx.globalAlpha = 1; ctx.fillStyle = '#241a16'; ctx.fillRect(0, 0, Math.max(0, px(e - SCOUR_MOUTH)), H);
        ctx.fillStyle = hex(color); ctx.fillRect(px(e) - line, 0, line, H);
        ctx.fillStyle = '#fff3d6'; ctx.fillRect(px(e) - Math.max(1, line / 3), 0, Math.max(1, line / 3), H);
      }
    }

    // Moving platforms (lifts and ferries) are terrain too.
    ctx.fillStyle = '#a9b3bb';
    for (const v of client.views.values()) {
      if (!v.ready || v.kind?.name !== 'platform') continue;
      ctx.fillRect(px(v.x - 3), py(v.y - 0.3), 6 * scale, Math.max(0.6 * scale, 1));
    }

    const me = client.me?.pid;
    const dpr = canvas.width / parseFloat(canvas.style.width);
    const r = Math.max(2.5 * dpr, 1.1 * scale);   // at least 5 CSS px across, whatever the map's size
    let mine = null;
    const humans = [];
    // Bots first: small, dim squares underneath everyone else.
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = dpr;
    const rb = r * 0.8;
    for (const [pid, m] of client.mechs) {
      const v = client.views.get(m.core);
      if (!v?.ready) continue;
      if (pid === me) { mine = v; continue; }
      if (m.loadout?.mods?.body?.includes('silentRunning')) continue;   // the hover's Silent Running mod
      if (veiled(m, pid, me)) continue;                                  // cloaked (shared/parts/modules/cloak.js)
      const p = client.players.get(pid);
      if (!p?.bot) { humans.push([p, v]); continue; }
      ctx.fillStyle = hex(p.color ?? 0xffffff);
      ctx.fillRect(px(v.x) - rb, py(v.y) - rb, rb * 2, rb * 2);
      ctx.strokeRect(px(v.x) - rb, py(v.y) - rb, rb * 2, rb * 2);
    }
    ctx.globalAlpha = 1;

    // Players: full-bright dots with a light ring and the first letter of their name above.
    ctx.font = `800 ${Math.round(9 * dpr)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    const label = (p, x, y, rr) => {
      const ch = [...String(p?.name ?? '').trim()][0]?.toUpperCase();
      if (!ch) return;
      const ty = Math.max(y - rr - 1.5 * dpr, 9 * dpr);   // keep it on the canvas near the top edge
      ctx.lineWidth = 2.5 * dpr; ctx.strokeStyle = 'rgba(0,0,0,0.9)'; ctx.strokeText(ch, x, ty);
      ctx.fillStyle = '#fff'; ctx.fillText(ch, x, ty);
    };
    for (const [p, v] of humans) {
      const x = px(v.x), y = py(v.y), rr = r * 1.3;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fillStyle = hex(p?.color ?? 0xffffff); ctx.fill();
      ctx.lineWidth = 1.2 * dpr; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      label(p, x, y, rr);
    }
    // Mine last, on top of everything.
    if (mine) {
      const p = client.players.get(me);
      const x = px(mine.x), y = py(mine.y), rr = r * 1.6;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fillStyle = hex(p?.color ?? 0xffffff); ctx.fill();
      ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = '#fff'; ctx.stroke();
      label(p, x, y, rr);
    }
  }

  return { el: canvas, draw, reset() { last = 0; ctx.clearRect(0, 0, canvas.width, canvas.height); } };
}
