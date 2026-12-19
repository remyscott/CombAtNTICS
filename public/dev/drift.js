// The strip viewer (dev/drift.html): shared/drift.js built live and drawn from the solids shared/cavern.js makes of
// it, so what is on screen is the geometry the game would get, ramps and fillets and all, with every cell that
// cavern.js does not build (steel, liquid, ice, soft ground, crumble, grate, glass, bounce) drawn on top as a cell and
// what stands in each square (strip.features) as a marker. Colours are stand-ins; the lit renderer comes with the
// lobby itself.
import { makeStrip, BIOMES, SETS, HEIGHTS, N, TRAIL, PLAY, LEAD, DRIFT, AIR, ROCK, DECK, STEEL, LIQUID, SCAFFOLD, ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE, pass,
  HALL_SLOT, SET_SLOT, BORE_SLOT, FAULT_SLOT, DUCT_SLOT, TUBE_SLOT, CRATER_SLOT, WEDGE_SLOT, FALL_SLOT, FLOOD_SLOT } from '/shared/drift.js';
import { cavernGeometry, CELL } from '/shared/cavern.js';

const SQ = N * CELL, LIVE = TRAIL + PLAY + LEAD, BUILT = LIVE + 1;   // one more square, so a part square can slide in
// rock, air and a mark colour for each biome, for telling them apart here
const TINT = {
  mossrock: ['#5a665e', '#0c1113', '#68923e'], works: ['#6c6a66', '#110d0c', '#ff8a3a'], reef: ['#7a5a44', '#0d0c0f', '#a45c2c'],
  sump: ['#3f5a66', '#060f14', '#40846a'], geode: ['#7a5a92', '#0d0914', '#e8cef4'], slagfall: ['#4a4040', '#120806', '#ff8024'],
  coldstore: ['#7ea2bc', '#080f18', '#eef7fd'], mycelium: ['#544a5a', '#080b0f', '#54e2ae'], undercity: ['#7e5444', '#0d0b0d', '#7e766a'],
  reactor: ['#8e949c', '#0a0f16', '#e0b01c'], daylight: ['#8c7a56', '#467ca4', '#7cba48'], drywash: ['#a67a52', '#150f0b', '#e6cc9a'],
};
const LIQUID_TINT = { water: '#1a7480', coolant: '#46deff', slag: '#ff6416', rot: '#7f9a1e' };
// the cells cavern.js is not given, and how each is drawn here: [name, colour, how]
const CELLS = {
  [STEEL]: ['Steel', '#9aa4ae', 'full'], [SCAFFOLD]: ['Scaffold', '#56606a', 'post'], [ICE]: ['Ice', '#bfe9f7', 'full'], [SOFT]: ['Soft ground', '#c9a468', 'full'],
  [CRUMBLE]: ['Crumble', '#a8705a', 'cracked'], [GRATE]: ['Grate', '#7f8b96', 'bars'], [GLASS]: ['Glass', '#8fe9ff', 'pane'], [BOUNCE]: ['Bounce cap', '#ff5fb0', 'cap'],
};
// what stands in a square: [name, colour]
const MARK = {
  prop: ['Loose prop', '#d8c08a'], vent: ['Steam vent', '#eef2f5'], belt: ['Belt', '#ffd24a'], press: ['Press', '#ff5a4a'], door: ['Door', '#ff8a6a'],
  laser: ['Laser', '#ff2a7a'], fan: ['Fan', '#7fd0ff'], gravlift: ['Grav lift', '#b68cff'], lift: ['Lift', '#8fe08f'], pad: ['Pad', '#ff9ae0'],
  spinner: ['Spinner', '#ff5a4a'], ball: ['Wrecking ball', '#c0c6cc'], hopper: ['Hopper', '#ffd24a'], incinerator: ['Incinerator', '#ff6416'], railcar: ['Railcar', '#e6cc9a'],
};
const MIN_SQ_PX = 60;
const LOOK = { rock: { finish: 'rock' }, deck: { finish: 'deck' }, bridge: { finish: 'bridge' }, prop: { finish: 'prop' }, chain: { finish: 'prop' }, frame: { finish: 'frame' } };

const $ = (id) => document.getElementById(id);
const scope = $('scope'), ctx = scope.getContext('2d'), status = $('status');
const st = { seed: 7031, height: 4, only: null, sq: 0, speed: 60, running: false };   // sq: squares the arena has drifted
let strip, layer = null, built = null, feats = [], scale = 1, dpr = 1;

const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('is-bad', bad); };

function remake() {
  try {
    strip = makeStrip(st.seed, { height: st.height, only: st.only, footing: $('c-foot').checked });
    built = null;
    draw();
  } catch (e) { say('The strip could not be built: ' + e.message, true); }
}

// one cell of a kind cavern.js does not build, at x, y (metres, in the layer)
function drawCell(g, m, x, y, liquid) {
  const C = CELL + 0.02;
  if (m === LIQUID) { g.fillStyle = LIQUID_TINT[liquid] || LIQUID_TINT.water; g.fillRect(x, y, C, C); return; }
  const [, colour, how] = CELLS[m];
  g.fillStyle = colour;
  if (how === 'post') g.fillRect(x + 0.5, y, 0.5, C);
  else if (how === 'bars') { for (let i = 0; i < 3; i++) g.fillRect(x + 0.1 + i * 0.5, y, 0.22, 0.6); g.fillRect(x, y, C, 0.16); }
  else if (how === 'pane') { g.globalAlpha = 0.45; g.fillRect(x, y, C, C); g.globalAlpha = 1; g.fillRect(x, y, C, 0.14); g.fillRect(x, y, 0.14, C); }
  else if (how === 'cap') { g.fillStyle = '#5a3a4c'; g.fillRect(x, y, C, C); g.fillStyle = colour; g.fillRect(x, y, C, 0.5); }
  else {
    g.fillRect(x, y, C, C);
    if (how === 'cracked') { g.fillStyle = 'rgba(4, 5, 6, 0.6)'; g.fillRect(x + 0.2, y + 0.65, 1.1, 0.14); g.fillRect(x + 0.7, y + 0.15, 0.14, 1.2); }
  }
}

// one thing that stands in a square, at its place in the layer (X: the layer's left edge, metres)
function drawFeature(g, f, X) {
  const c = MARK[f.type][1], x = (f.x ?? f.x0) - X;
  g.fillStyle = g.strokeStyle = c; g.lineWidth = 0.18;
  const veil = (rx, ry, w, h) => { g.globalAlpha = 0.18; g.fillRect(rx, ry, w, h); g.globalAlpha = 1; g.strokeRect(rx, ry, w, h); };
  if (f.type === 'prop') g.fillRect(x - 0.5, f.y - 1, 1, 1);
  else if (f.type === 'vent') { g.globalAlpha = 0.16; g.fillRect(x - 0.6, f.y - f.h, 1.2, f.h); g.globalAlpha = 1; g.fillRect(x - 1.1, f.y - 0.3, 2.2, 0.45); }
  else if (f.type === 'belt') {
    g.fillRect(x, f.y - 0.35, f.x1 - f.x0, 0.35);
    g.fillStyle = '#040506';
    for (let a = x + 0.6; a < x + f.x1 - f.x0 - 0.4; a += 1.5) { g.beginPath(); g.moveTo(a, f.y - 0.32); g.lineTo(a + Math.sign(f.speed) * 0.5, f.y - 0.18); g.lineTo(a, f.y - 0.04); g.fill(); }
  } else if (f.type === 'press') { g.fillRect(x - 0.75, f.y, 1.5, f.h * 0.4); g.setLineDash([0.3, 0.3]); g.strokeRect(x - 0.75, f.y, 1.5, f.h); g.setLineDash([]); }
  else if (f.type === 'door') veil(x - 0.3, f.y - f.h, 0.6, f.h);
  else if (f.type === 'laser') { g.fillRect(x - 0.1, f.y, 0.2, f.len); g.fillRect(x - 0.45, f.y, 0.9, 0.35); }
  else if (f.type === 'fan' || f.type === 'gravlift' || f.type === 'incinerator') {
    veil(x - f.w / 2, f.y - f.h, f.w, f.h);
    const d = f.dir === 'left' ? [-1, 0] : f.dir === 'right' ? [1, 0] : [0, -1], cx = x, cy = f.y - f.h / 2;
    if (f.type !== 'incinerator') { g.beginPath(); g.moveTo(cx - d[0], cy - d[1]); g.lineTo(cx + d[0], cy + d[1]); g.stroke(); g.fillRect(cx + d[0] - 0.25, cy + d[1] - 0.25, 0.5, 0.5); }
  } else if (f.type === 'lift') { g.fillRect(x - 0.09, f.y0, 0.18, f.y1 - f.y0); g.fillRect(x - 1.5, f.y1 - 0.35, 3, 0.35); g.fillRect(x - 1.5, f.y0 - 0.12, 3, 0.12); }
  else if (f.type === 'pad') g.fillRect(x - 1.5, f.y - 0.3, 3, 0.3);
  else if (f.type === 'spinner') { g.beginPath(); g.arc(x, f.y, 4.5, 0, Math.PI * 2); g.stroke(); g.fillRect(x - 4.5, f.y - 0.12, 9, 0.24); }
  else if (f.type === 'ball') { g.fillRect(x - 0.08, f.y, 0.16, f.links); g.beginPath(); g.arc(x, f.y + f.links + 0.9, 1, 0, Math.PI * 2); g.fill(); }
  else if (f.type === 'hopper') { g.beginPath(); g.moveTo(x - 1, f.y); g.lineTo(x + 1, f.y); g.lineTo(x, f.y + 1.4); g.fill(); }
  else if (f.type === 'railcar') { g.fillRect(x, f.y - 0.14, f.x1 - f.x0, 0.14); g.fillRect(x, f.y - 2.4, 6, 2.2); }
}

// The squares [k0, k0 + BUILT) drawn once to a canvas of their own; each frame only slides it.
function build(k0) {
  const t0 = performance.now();
  const rows = strip.rows(k0, BUILT), geo = cavernGeometry(rows, LOOK), raw = $('c-cells').checked;
  const c = document.createElement('canvas'), W = BUILT * SQ, H = strip.H * CELL;
  c.width = Math.ceil(W * scale * dpr); c.height = Math.ceil(H * scale * dpr);
  const g = c.getContext('2d');
  g.scale(scale * dpr, scale * dpr);
  let open = 0, filled = 0, frag = 0;
  for (let j = 0; j < BUILT; j++) { g.fillStyle = TINT[strip.biomeAt(k0 + j).id][1]; g.fillRect(j * SQ, 0, SQ + 0.05, H); }
  let solids = 0;
  if (!raw) {
    for (const s of geo.solids) {
      if (s.finish === 'frame') continue;
      solids++;
      const cx = s.pts.reduce((a, p) => a + p[0], 0) / s.pts.length, b = strip.biomeAt(k0 + Math.min(BUILT - 1, Math.max(0, Math.floor(cx / SQ))));
      g.fillStyle = g.strokeStyle = s.finish === 'rock' ? TINT[b.id][0] : s.finish === 'bridge' ? '#9aa4ae' : '#b98a4a';
      g.lineWidth = 0.08;
      g.beginPath(); s.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fill(); g.stroke();
    }
  }
  for (let j = 0; j < BUILT; j++) {
    const b = strip.biomeAt(k0 + j), col = strip.column(k0 + j), liquid = strip.liquidAt(k0 + j);
    filled += col.filled;
    let n = 0;
    for (let p = 0; p < col.length; p++) {
      const m = col[p];
      if (pass(m)) open++;
      if (m === CRUMBLE || m === GLASS) n++;
      if (m === AIR) continue;
      const x = j * SQ + (p % N) * CELL, y = Math.floor(p / N) * CELL;
      if (m === ROCK) { if (raw) { g.fillStyle = TINT[b.id][0]; g.fillRect(x, y, CELL + 0.02, CELL + 0.02); } }
      else if (m === DECK) { if (raw) { g.fillStyle = '#b98a4a'; g.fillRect(x, y, CELL + 0.02, 0.6); } }
      else drawCell(g, m, x, y, liquid);
    }
    frag = Math.max(frag, n);
  }
  if (!raw) {
    // a lit edge where rock has air over it, in the biome's mark colour
    for (let j = 0; j < BUILT; j++) {
      g.fillStyle = TINT[strip.biomeAt(k0 + j).id][2];
      for (let x = (k0 + j) * N; x < (k0 + j + 1) * N; x++) for (let y = 1; y < strip.H; y++) {
        if (strip.cell(x, y) === ROCK && strip.cell(x, y - 1) === AIR) g.fillRect((x - k0 * N) * CELL, y * CELL, CELL + 0.02, 0.22);
      }
    }
  }
  feats = [];
  for (let j = 0; j < BUILT; j++) feats.push(...strip.features(k0 + j));
  if ($('c-feat').checked) for (const f of feats) drawFeature(g, f, k0 * SQ);
  const reach = strip.reach(k0, BUILT);
  $('r-foot').textContent = Math.round((reach.home / reach.spots) * 100) + '% of standing room';
  let rungs = 0, caps = 0;
  for (let j = 0; j < BUILT; j++) { rungs += strip.column(k0 + j).decks; caps += strip.column(k0 + j).caps; }
  $('r-rungs').textContent = Math.round(rungs / 2) + ' rungs, ' + caps + ' cap cells';
  const props = feats.filter((f) => f.type === 'prop').length;
  $('r-feat').textContent = feats.length - props + ' machines, ' + props + ' props';
  $('r-frag').textContent = frag + ' in the fullest square';
  strip.forget(k0);
  $('r-open').textContent = Math.round((open / (BUILT * N * strip.H)) * 100) + '%';
  $('r-fill').textContent = (open + filled ? ((filled / (open + filled)) * 100).toFixed(2) : '0.00') + '% of the air';
  $('r-solids').textContent = String(solids || 'cells shown');
  $('r-ms').textContent = (performance.now() - t0).toFixed(0) + ' ms for ' + BUILT + ' squares';
  layer = c; built = k0;
}

const label = (text, x, y, colour) => {
  ctx.font = '700 11px "Cascadia Mono", Consolas, monospace';
  const w = ctx.measureText(text).width + 8;
  ctx.fillStyle = 'rgba(4, 5, 6, 0.82)'; ctx.fillRect(x, y - 13, w, 15);
  ctx.fillStyle = colour; ctx.fillText(text, x + 4, y - 2);
};

function draw() {
  const cssW = scope.clientWidth;
  dpr = window.devicePixelRatio || 1;
  // (all sixteen squares where there is room; on a narrow screen fewer, at a size that can still be read)
  const want = Math.max(cssW / (LIVE * SQ), MIN_SQ_PX / SQ), H = strip.H * CELL;
  if (want !== scale || scope.width !== Math.round(cssW * dpr) || scope.height !== Math.round(H * want * dpr)) {
    scale = want; built = null;
    scope.width = Math.round(cssW * dpr); scope.height = Math.round(H * scale * dpr);
    scope.style.height = H * scale + 'px';
  }
  const k0 = Math.floor(st.sq), off = (st.sq - k0) * SQ;   // the view's left edge is the back of the trailing buffer
  try { if (built !== k0) build(k0); } catch (e) { say('The strip could not be built: ' + e.message, true); return; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, scope.width, scope.height);
  ctx.drawImage(layer, Math.round(-off * scale * dpr), 0);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const X = (cells) => (cells * CELL - st.sq * SQ) * scale, Y = (cells) => cells * CELL * scale, Hpx = H * scale;

  if ($('c-seams').checked) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = k0; k <= k0 + BUILT; k++) { ctx.moveTo(X(k * N), 0); ctx.lineTo(X(k * N), Hpx); }
    for (let j = 1; j < st.height; j++) { ctx.moveTo(0, Y(j * N)); ctx.lineTo(cssW, Y(j * N)); }
    ctx.stroke();
  }
  if ($('c-road').checked) {
    ctx.strokeStyle = '#ffb648'; ctx.lineWidth = 2; ctx.beginPath();
    for (let k = k0; k <= k0 + BUILT; k++) { const x = X(k * N), y = Y(strip.road(k)); if (k === k0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke();
  }
  if ($('c-layers').checked) {
    const x0 = k0 * N, x1 = (k0 + BUILT) * N, CUT = '#ff6b1a', box = (a, top, b, bottom, colour, name, dash) => {
      if (b < x0 || a > x1) return;
      ctx.strokeStyle = colour; ctx.lineWidth = 1.5; ctx.setLineDash(dash || []);
      ctx.strokeRect(X(a), Y(top), X(b) - X(a), Y(bottom) - Y(top)); ctx.setLineDash([]);
      label(name, Math.max(2, X(a)) + 2, Y(top) + 16, colour);
    };
    const slots = (span, lead = 0) => { const out = []; for (let i = Math.floor((k0 - lead) / span) - 1; i <= Math.floor((k0 + BUILT) / span); i++) out.push(i); return out; };
    for (const i of slots(HALL_SLOT)) { const h = strip.hall(i); box(h.x0, h.top, h.x1, h.fy, '#5ccaf0', 'hall: ' + h.type, [6, 4]); }
    for (const i of slots(SET_SLOT)) {
      const p = strip.piece(i); if (!p) continue;
      const [name, l, r, up] = SETS[p.type];
      box(p.cx - l, Math.max(1, p.fl - up), p.cx + r, p.fl, '#eef2f5', name);
    }
    for (const i of slots(DUCT_SLOT)) { const d = strip.duct(i); box(d.x0, d.y - 5, d.x1, d.y + 1, CUT, 'viaduct'); }
    for (const i of slots(TUBE_SLOT)) {
      const t = strip.tube(i);
      if (t.x1 < x0 || t.x0 > x1) continue;
      ctx.strokeStyle = CUT; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]); ctx.beginPath();
      for (let x = Math.max(t.x0, x0); x < Math.min(t.x1, x1); x += 2) { const y = strip.tubeY(t, x); if (x <= Math.max(t.x0, x0)) ctx.moveTo(X(x), Y(y)); else ctx.lineTo(X(x), Y(y)); }
      ctx.stroke(); ctx.setLineDash([]);
      label('lava tube', Math.max(2, X(t.x0)) + 4, Y(strip.tubeY(t, Math.max(t.x0, x0))) - 8, CUT);
    }
    for (const i of slots(CRATER_SLOT)) { const c = strip.crater(i); box(c.cx - c.r, 0, c.cx + c.r, c.d, CUT, 'crater'); }
    for (const i of slots(WEDGE_SLOT)) {
      const w = strip.wedge(i); if (!w) continue;
      const bx = w.x + w.lean * w.len;
      if (Math.max(w.x, bx) < x0 || Math.min(w.x, bx) > x1) continue;
      ctx.strokeStyle = CUT; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(w.x), Y(w.y)); ctx.lineTo(X(bx), Y(w.y + w.len)); ctx.stroke();
      label('wedge', X(w.x) + 6, Y(w.y) + 14, CUT);
    }
    for (const i of slots(FALL_SLOT)) { const f = strip.fall(i); if (f) box(f.cx - f.r, f.y - f.r, f.cx + f.r, f.y + 1, CUT, 'collapse'); }
    for (const i of slots(FLOOD_SLOT)) {
      const w = strip.wetline(i);
      for (let k = Math.max(w.k0, k0); k < Math.min(w.k1, k0 + BUILT); k++) {
        if (strip.wetAt(k) >= strip.H) continue;
        ctx.strokeStyle = '#5ccaf0'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(k * N), Y(strip.wetAt(k))); ctx.lineTo(X((k + 1) * N), Y(strip.wetAt(k))); ctx.stroke();
        if (k === Math.max(w.k0, k0)) label('flood line', Math.max(2, X(k * N)) + 4, Y(strip.wetAt(k)) - 4, '#5ccaf0');
      }
    }
    ctx.strokeStyle = CUT; ctx.lineWidth = 1.5;
    for (const i of slots(BORE_SLOT)) {
      const b = strip.bore(i), top = b.x - (strip.H / 2) * b.s, bot = b.x + (strip.H / 2) * b.s;
      if (Math.max(top, bot) < x0 - 4 || Math.min(top, bot) > x1 + 4) continue;
      for (const d of [-3, 3]) { ctx.beginPath(); ctx.moveTo(X(top + d), 0); ctx.lineTo(X(bot + d), Hpx); ctx.stroke(); }
      label('borehole', X(top) + 8, 34, CUT);
    }
    for (const i of slots(FAULT_SLOT, 5)) {
      const f = strip.fault(i), top = f.x - f.dir * (strip.H / 2) * 0.7, bot = f.x + f.dir * (strip.H / 2) * 0.7;
      if (Math.max(top, bot) < x0 || Math.min(top, bot) > x1) continue;
      ctx.strokeStyle = CUT; ctx.beginPath(); ctx.moveTo(X(top), 0); ctx.lineTo(X(bot), Hpx); ctx.stroke();
      label('fault', X(f.x) + 6, Hpx / 2, CUT);
    }
  }
  // machines are named; loose props are only marked
  if ($('c-feat').checked && $('c-names').checked) for (const f of feats) {
    if (f.type === 'prop') continue;
    const fx = f.x ?? f.x0, fy = f.type === 'vent' ? f.y - f.h : f.type === 'lift' ? f.y0 : f.type === 'door' || f.type === 'fan' || f.type === 'gravlift' || f.type === 'incinerator' ? f.y - f.h : f.type === 'railcar' ? f.y - 2.4 : f.type === 'spinner' ? f.y - 4.5 : f.y;
    label(MARK[f.type][0].toLowerCase(), (fx - st.sq * SQ) * scale + 6, fy * scale + (f.type === 'press' || f.type === 'laser' || f.type === 'ball' || f.type === 'hopper' ? 14 : -2), MARK[f.type][1]);
  }
  if ($('c-arena').checked) {
    const a = TRAIL * SQ * scale, b = (TRAIL + PLAY) * SQ * scale;
    ctx.fillStyle = 'rgba(4, 5, 6, 0.55)'; ctx.fillRect(0, 0, a, Hpx); ctx.fillRect(b, 0, cssW - b, Hpx);
    ctx.fillStyle = '#5ccaf0'; ctx.fillRect(a - 1, 0, 2, Hpx); ctx.fillRect(b - 1, 0, 2, Hpx);
    label('kept behind', 6, Hpx - 6, '#b6c0c9'); label('in play', a + 8, Hpx - 6, '#8fe0ff'); label('built ahead', b + 8, Hpx - 6, '#b6c0c9');
  }
  for (let k = k0; k <= k0 + BUILT; k++) if (X(k * N) > -40) label('S ' + String(k).padStart(4, '0'), X(k * N) + 3, 14, '#939ea9');

  const t = (st.sq * SQ) / DRIFT, names = [...new Set([TRAIL, TRAIL + PLAY - 1].map((j) => strip.biomeAt(k0 + j).name))];
  $('r-time').textContent = Math.floor(t / 3600) + ':' + String(Math.floor(t / 60) % 60).padStart(2, '0') + ':' + String(Math.floor(t) % 60).padStart(2, '0');
  $('r-biome').textContent = names.join(' into ');
  if (document.activeElement !== $('goto')) $('goto').value = String(k0);
  if (!status.classList.contains('is-bad')) say(st.running ? 'Drifting at ' + (st.speed === 1 ? 'real time' : st.speed + ' times real time') + '.' : 'Stopped at square ' + k0 + '.');
}

// ---- the drift ----
let last = 0;
function tick(now) {
  if (!st.running) return;
  st.sq += ((Math.min(100, now - last) / 1000) * DRIFT * st.speed) / SQ;
  last = now;
  draw();
  requestAnimationFrame(tick);
}
function run(on) {
  st.running = on;
  $('play').textContent = on ? 'Stop' : 'Run';
  $('play').setAttribute('aria-pressed', String(on));
  if (on) { last = performance.now(); requestAnimationFrame(tick); } else draw();
}
const move = (sq) => { st.sq = Math.max(0, sq); status.classList.remove('is-bad'); draw(); };

// ---- the legend: every cell and marker drawn here, from the same tables the drawing uses ----
const swatch = (colour, name, line) => {
  const s = document.createElement('span'), i = document.createElement('i');
  i.style.color = colour;
  if (!line) i.className = 'chip';
  s.append(i, name);
  return s;
};
$('key-cells').append(...Object.values(CELLS).map(([name, colour]) => swatch(colour, name)), ...Object.entries(LIQUID_TINT).map(([kind, colour]) => swatch(colour, 'Liquid: ' + kind)));
$('key-feats').append(...Object.values(MARK).map(([name, colour]) => swatch(colour, name)));

// ---- controls ----
$('play').addEventListener('click', () => run(!st.running));
for (const b of document.querySelectorAll('[data-speed]')) {
  b.setAttribute('aria-pressed', String(+b.dataset.speed === st.speed));
  b.addEventListener('click', () => { st.speed = +b.dataset.speed; for (const o of document.querySelectorAll('[data-speed]')) o.setAttribute('aria-pressed', String(o === b)); draw(); });
}
$('back').addEventListener('click', () => move(Math.ceil(st.sq) - 1));
$('fwd').addEventListener('click', () => move(Math.floor(st.sq) + 1));
$('goto').addEventListener('change', () => move(Math.floor(+$('goto').value) || 0));
for (const h of HEIGHTS) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn'; b.textContent = String(h); b.setAttribute('aria-pressed', String(h === st.height));
  b.addEventListener('click', () => { st.height = h; for (const o of $('heights').children) o.setAttribute('aria-pressed', String(o === b)); remake(); });
  $('heights').append(b);
}
$('biome').append(new Option('As the strip lays them', ''), ...BIOMES.map((b, i) => new Option(b.name + ' only', String(i))));
$('biome').addEventListener('change', () => { st.only = $('biome').value === '' ? null : +$('biome').value; remake(); });
$('seed').addEventListener('change', () => { st.seed = Math.max(0, Math.floor(+$('seed').value) || 0); status.classList.remove('is-bad'); remake(); });
$('reseed').addEventListener('click', () => { st.seed = Math.floor(Math.random() * 100000); $('seed').value = String(st.seed); status.classList.remove('is-bad'); remake(); });
for (const id of ['c-road', 'c-layers', 'c-arena', 'c-seams', 'c-names']) $(id).addEventListener('change', draw);
for (const id of ['c-cells', 'c-feat']) $(id).addEventListener('change', () => { built = null; draw(); });
$('c-foot').addEventListener('change', remake);

scope.addEventListener('keydown', (e) => {
  const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  move(d > 0 ? Math.floor(st.sq) + 1 : Math.ceil(st.sq) - 1);
});
let drag = null;
scope.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, sq: st.sq }; scope.setPointerCapture(e.pointerId); scope.classList.add('is-drag'); });
scope.addEventListener('pointermove', (e) => { if (drag) move(drag.sq - (e.clientX - drag.x) / scale / SQ); });
for (const ev of ['pointerup', 'pointercancel']) scope.addEventListener(ev, () => { drag = null; scope.classList.remove('is-drag'); });
new ResizeObserver(() => { if (strip) draw(); }).observe(scope);

remake();
