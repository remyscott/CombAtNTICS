// The hangar's picture of a loadout, behind one small interface (createPreview, at the bottom). Two drawings stand
// behind it, picked at runtime:
//   the render     ui/preview-stage.js: the game's own renderer (the Phaser game warm.js boots behind the hangar)
//                  draws the mech, with its real textures, materials, glows and a lighting rig, and the frame is
//                  copied into the hangar's canvas. Used whenever that game is up and not running a match.
//   the schematic  createSchematic below: the mech's collision shapes as flat metal plates on a blueprint grid, in
//                  a 2D canvas. Used until the game has booted, whenever it cannot be had (no WebGL, ?mock, a lost
//                  GPU context, a failed boot), and in the Esc / between-lives overlay during a match (the game is
//                  busy drawing the arena then).
// Both build the real mech from the shared part code in a throwaway, non-authoritative Sim with no map and let the
// weapons settle towards an aim point. A part that throws leaves a placeholder instead of a broken hangar.
import { reducedMotion } from './dom.js';
import { previewMech, pickPart, spiderPose, partSpot, mechReach } from './preview-geom.js';

// Flat colours for each finish.metal / body material. Unknown names get a neutral steel.
const METALS = {
  steel: '#8c98a4', dark: '#3d444c', brass: '#b9924a', hazard: '#d9a21b', tungsten: '#59626d',
  titanium: '#aab6c0', aluminium: '#d3dae0', silicone: '#d8cfb8', copper: '#c0703f', iron: '#6f757b',
  gold: '#d4af37', rubber: '#2f3336', glass: '#9fd4e6', plastic: '#d65c40', energy: '#5ccaf0', hot: '#ff6b1a',
};
const FALLBACK = '#8c98a4';

// Core ballast is mass inside the core body, not an entity, so it is drawn from the loadout. Same sizes and metals
// as BALLAST_LOOK in public/js/scene.js (half-size in metres).
const BALLAST = { titaniumBallast: { half: 0.12, metal: 'titanium' }, tungstenBallast: { half: 0.14, metal: 'tungsten' } };

const EMPTY_MAP = { solids: [], bounds: { x0: -50, y0: -50, x1: 50, y1: 50, killY: 1e9 } };
const SETTLE_TICKS = 45;

let modules = null;
function loadModules() {
  modules ??= Promise.all([import('/shared/sim/sim.js'), import('/shared/sim/mech.js'), import('planck'), import('/shared/upgrades.js'), import('/shared/parts/index.js')])
    .then(([sim, mech, planck, up, parts]) => ({ Sim: sim.Sim, Mech: mech.Mech, PreviewMech: previewMech(mech.Mech), Vec2: planck.Vec2, planck, system: up.system, ballastOf: parts.ballastOf }))
    .catch((e) => { modules = null; throw e; });
  return modules;
}

// measure(loadout, level) -> Promise<{ hp, energy, mass } | null>: builds the mech once, off screen, for the numbers
// it has flown at `level` (the hull grows with it).
const measured = new Map();
export async function measure(loadout, level) {
  const key = `${level} ${JSON.stringify(loadout)}`;
  if (measured.has(key)) return measured.get(key);
  let out = null;
  try {
    const m = await loadModules();
    const sim = new m.Sim({ map: EMPTY_MAP, authoritative: false });
    const mech = new m.Mech(sim, 1, loadout, 0, 0, null, level);
    out = { hp: mech.maxHp, energy: mech.maxEnergy, mass: mech.mass() };
    mech.destroy();
  } catch { out = null; }
  if (measured.size > 64) measured.clear();
  measured.set(key, out);
  return out;
}

const lighten = (hexColor, k) => {
  const n = parseInt(hexColor.slice(1), 16);
  const ch = (shift) => {
    const c = (n >> shift) & 255;
    return Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k));
  };
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
};

function metalOf(ent, shape) {
  const kind = ent.kind;
  const name = shape.finish?.metal ?? (kind.usesMaterial && ent.mat ? ent.mat : kind.finish?.metal);
  return METALS[name] || FALLBACK;
}

// The schematic: same interface as createPreview (below). set() resolves false if the build could not be drawn.
export function createSchematic(canvas, opts = {}) {
  const { onSpecs, onHover, overlay } = typeof opts === 'function' ? { onSpecs: opts } : opts || {};
  const g = canvas.getContext('2d');
  let needOverlay = true, lastT = 0;   // the overlay (the hangar's ring) is still animating
  let sim = null, mech = null, reach = 2, error = null, loading = true, ballast = null;
  let view = null;        // how the last frame mapped metres to canvas pixels: { cx, cy, scale, x, y (the core) }
  let lit = null;         // highlight(): { slot, index }
  let hoverKey = '', lastPointer = null;
  let token = 0, raf = 0, t0 = performance.now(), alive = true, visible = true;

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  const io = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) schedule(); });
  io.observe(canvas);

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), hgt = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
  }

  function aimAt(time) {
    // A slow sweep around "up and to the right", so jointed weapons show how they hang and move.
    const a = -0.35 + (reducedMotion() ? 0 : Math.sin(time / 1700) * 0.5);
    return { x: Math.cos(a), y: Math.sin(a) };
  }

  async function set(loadout) {
    const mine = ++token;
    let mods;
    try { mods = await loadModules(); } catch (e) {
      if (mine !== token) return;
      fail(e);
      return;
    }
    if (mine !== token || !alive) return;
    loading = false;
    teardown();
    try {
      sim = new mods.Sim({ map: EMPTY_MAP, authoritative: false });
      // Bodies that walk or roll would fall forever with no floor; weightless, they hold their pose.
      sim.world.setGravity(mods.Vec2(0, 0));
      mech = new mods.PreviewMech(sim, 1, loadout, 0, 0);
      ballast = BALLAST[mods.ballastOf(loadout)?.look] || null;
      const aim = aimAt(performance.now());
      for (let i = 0; i < SETTLE_TICKS; i++) stepOnce(aim);
      reach = measure();
      error = null;
      onSpecs?.({ hp: mech.maxHp, energy: mech.maxEnergy, mass: mech.mass(), parts: mech.ents.length });
    } catch (e) {
      fail(e);
      return false;
    }
    draw();
    schedule();
    rehover();   // what is under a resting pointer may have changed with the build
    return true;
  }

  // ---- what is under the pointer ----
  function pick(clientX, clientY) {
    if (!mech || !view || !sim) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const px = (clientX - rect.left) * (canvas.width / rect.width), py = (clientY - rect.top) * (canvas.height / rect.height);
    const wx = view.x + (px - view.cx) / view.scale, wy = view.y + (py - view.cy) / view.scale;
    const tol = (5 * (canvas.width / rect.width)) / view.scale;   // five CSS pixels of slack, in metres
    return pickPart(mech, sim, wx, wy, tol);
  }
  function hoverAt(e) {
    lastPointer = e ? { x: e.clientX, y: e.clientY } : null;
    let hit = null;
    try { hit = lastPointer ? pick(lastPointer.x, lastPointer.y) : null; } catch { hit = null; }
    const key = hit ? `${hit.slot}:${hit.index}:${hit.id}` : '';
    if (key === hoverKey) return;
    hoverKey = key;
    onHover?.(hit ? { ...hit, clientX: lastPointer.x, clientY: lastPointer.y } : null);
  }
  const rehover = () => { if (lastPointer) hoverAt({ clientX: lastPointer.x, clientY: lastPointer.y }); };
  const onMove = (e) => hoverAt(e), onLeave = () => hoverAt(null);
  if (onHover) {
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
  }
  function highlight(ref) {
    lit = ref ? { slot: ref.slot, index: ref.index ?? 0 } : null;
    draw();
  }

  function fail(e) {
    console.warn('[hangar] preview unavailable:', e);
    teardown();
    loading = false;
    error = 'No schematic for this build';
    onSpecs?.(null);
    draw();
  }

  function teardown() {
    cancelAnimationFrame(raf);
    raf = 0;
    try { mech?.destroy(); } catch { /* the whole sim is dropped next */ }
    sim = null;
    mech = null;
  }

  function stepOnce(aim) {
    mech.input = { buttons: 0, aimX: aim.x * 6, aimY: aim.y * 6 };
    sim.step();
    sim.events.length = 0;
    sim.spawned.length = 0;
    sim.despawned.length = 0; sim.lateGone.length = 0;
  }

  // Furthest any shape reaches from the core, so the drawing scale never changes as weapons swing.
  function measure() {
    const c = mech.core.body.getPosition();
    let far = 0.8;
    for (const leg of spiderPose(mech)) for (const [x, y] of leg) far = Math.max(far, Math.hypot(x, y) + 0.1);
    for (const ent of mech.ents) {
      const body = ent.body, p = body.getPosition(), a = body.getAngle();
      const cos = Math.cos(a), sin = Math.sin(a);
      const d0 = Math.hypot(p.x - c.x, p.y - c.y);
      for (const s of sim.shapesOf(ent.kind, ent.scale)) {
        if (s.t === 'circle') {
          far = Math.max(far, d0 + Math.hypot(s.x || 0, s.y || 0) + s.r);
        } else {
          for (const [x, y] of s.pts) far = Math.max(far, Math.hypot(p.x + x * cos - y * sin - c.x, p.y + x * sin + y * cos - c.y));
        }
      }
    }
    return far;
  }

  function schedule() {
    if (raf || !alive || !visible) return;
    const animate = !!mech && !reducedMotion();
    if (!animate && !(overlay && needOverlay)) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (!alive) return;
    const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 1 / 60;
    lastT = now;
    if (overlay) needOverlay = !!overlay.tick(dt);
    if (mech && !reducedMotion()) {
      try {
        stepOnce(aimAt(now - t0));
      } catch (e) {
        fail(e);
        return;
      }
    }
    draw();
    if (!needOverlay) lastT = 0;
    schedule();
  }
  // The overlay changed (a pan, a hover): draw again, and keep drawing while it moves.
  function invalidate() { needOverlay = true; schedule(); }

  function draw() {
    resize();
    const W = canvas.width, H = canvas.height;
    const css = getComputedStyle(canvas);
    const rule = css.getPropertyValue('--rule').trim() || '#2c3339';
    const dim = css.getPropertyValue('--tx3').trim() || '#7e8993';
    const u = canvas.clientWidth ? W / canvas.clientWidth : 1;   // one CSS pixel (1 while hidden)
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);

    // With an overlay its camera frames the world (the core is its origin); otherwise the build fills the box.
    const ov = overlay?.view();
    const scale = ov ? ov.s * u : (Math.min(W, H) * 0.44) / reach;   // device pixels per metre
    const cx = ov ? W / 2 - ov.ox * scale : Math.round(W / 2), cy = ov ? H / 2 - ov.oy * scale : Math.round(H / 2);
    const paintOverlay = () => { if (overlay) { g.setTransform(1, 0, 0, 1, 0, 0); overlay.paint({ kind: '2d', g, u, toPx: (x, y) => [cx + x * scale, cy + y * scale] }); } };

    // Blueprint grid: one line per metre, heavier through the core.
    g.lineWidth = Math.max(1, Math.round(u));
    const stepPx = scale >= 28 * u ? scale : scale * 2;
    g.strokeStyle = 'rgba(255,255,255,0.035)';
    g.beginPath();
    for (let x = cx % stepPx; x < W; x += stepPx) { g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, H); }
    for (let y = cy % stepPx; y < H; y += stepPx) { g.moveTo(0, Math.round(y) + 0.5); g.lineTo(W, Math.round(y) + 0.5); }
    g.stroke();
    g.strokeStyle = rule;
    g.beginPath();
    g.moveTo(cx + 0.5, 0); g.lineTo(cx + 0.5, H);
    g.moveTo(0, cy + 0.5); g.lineTo(W, cy + 0.5);
    g.stroke();

    view = null;
    if (!mech) {
      g.fillStyle = dim;
      g.font = `600 ${Math.round(12 * u)}px Bahnschrift, "Segoe UI", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const text = (loading ? 'Building schematic' : error || 'No schematic').toUpperCase();
      const tw = g.measureText(text).width + 24 * u;
      g.fillStyle = '#0b0d0f';
      g.fillRect(cx - tw / 2, cy - 14 * u, tw, 28 * u);
      g.strokeStyle = rule;
      g.strokeRect(Math.round(cx - tw / 2) + 0.5, Math.round(cy - 14 * u) + 0.5, Math.round(tw), Math.round(28 * u));
      g.fillStyle = dim;
      g.fillText(text, cx, cy + u);
      paintOverlay();
      return;
    }

    // Reach ring and scale bar.
    if (!overlay) {
      g.strokeStyle = rule;
      g.setLineDash([4 * u, 6 * u]);
      g.beginPath();
      g.arc(cx, cy, reach * scale, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }

    const c = mech.core.body.getPosition();
    view = { cx, cy, scale, x: c.x, y: c.y };
    const cold = css.getPropertyValue('--cold').trim() || '#5ccaf0';
    g.lineJoin = 'round';
    g.lineCap = 'round';
    // Spider Monkey: its four arms (drawn only, no bodies) at rest, hands flat on a floor, behind the hull: the same
    // tapered plates, pauldrons and clawed hands as the arena's (public/js/spiderlegs.js).
    const ms = (mech.scale || 1) * scale;   // pixels per metre of the build's own size
    const quad = (x0, y0, x1, y1, h0, h1, o0, o1) => {
      const d = Math.hypot(x1 - x0, y1 - y0) || 1e-4;
      let nx = -(y1 - y0) / d, ny = (x1 - x0) / d;
      if (ny > 0) { nx = -nx; ny = -ny; }
      g.beginPath();
      g.moveTo(x0 + nx * (h0 + o0), y0 + ny * (h0 + o0)); g.lineTo(x1 + nx * (h1 + o1), y1 + ny * (h1 + o1));
      g.lineTo(x1 - nx * (h1 - o1), y1 - ny * (h1 - o1)); g.lineTo(x0 - nx * (h0 - o0), y0 - ny * (h0 - o0));
      g.closePath(); g.fill();
    };
    const taper = (x0, y0, x1, y1, w0, w1, c) => {
      w0 *= ms; w1 *= ms;
      g.fillStyle = '#15181d'; quad(x0, y0, x1, y1, w0 / 2 + 1, w1 / 2 + 1, 0, 0);
      g.fillStyle = c; quad(x0, y0, x1, y1, w0 * 0.4, w1 * 0.4, 0, 0);
      g.fillStyle = 'rgba(201,211,220,0.75)'; quad(x0, y0, x1, y1, w0 * 0.08, w1 * 0.08, w0 * 0.3, w1 * 0.3);
      g.fillStyle = 'rgba(21,24,29,0.35)'; quad(x0, y0, x1, y1, w0 * 0.1, w1 * 0.1, -w0 * 0.28, -w1 * 0.28);
    };
    const disc = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, Math.max(1, r), 0, Math.PI * 2); g.fill(); };
    const joint = (x, y, r) => { r *= ms; disc(x, y, r + 1, '#15181d'); disc(x, y, r * 0.78, '#7c8794'); disc(x, y, r * 0.38, 'rgba(21,24,29,0.6)'); };
    for (const [h, k, w] of spiderPose(mech)) {   // (the fingertips, the 4th point, only bound the pose)
      const P = ([x, y]) => [cx + x * scale, cy + y * scale];
      const [hx, hy] = P(h), [kx, ky] = P(k), [wx, wy] = P(w);
      // The hand, flat on the floor below the wrist: claws spread along the floor and hooked into it, then the plate.
      const at = (fwd, side) => [wx + side * ms, wy + fwd * ms];
      for (const kk of [-1, 0, 1]) {
        const [bx, by] = at(0.2, kk * 0.15), mid = kk === 0;
        const s1 = (mid ? 0.08 : 0.15) * ms, s2 = (mid ? 0.08 : 0.13) * ms;
        const a1 = Math.PI / 2 - kk * 1.15, a2 = mid ? Math.PI / 2 + 0.7 : a1 + kk * 0.85;
        const mx = bx + Math.cos(a1) * s1, my = by + Math.sin(a1) * s1;
        taper(bx, by, mx, my, 0.12, 0.1, '#7c8794');
        taper(mx, my, mx + Math.cos(a2) * s2, my + Math.sin(a2) * s2, 0.1, 0.025, '#b3bfcb');
        disc(mx, my, 0.055 * ms + 1, '#15181d');
      }
      const plate = (pts, c) => { g.fillStyle = c; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
      plate([at(-0.03, -0.14), at(-0.03, 0.14), at(0.24, 0.23), at(0.24, -0.23)], '#15181d');
      plate([at(0, -0.11), at(0, 0.11), at(0.21, 0.19), at(0.21, -0.19)], '#6c7784');
      plate([at(0.02, -0.09), at(0.02, 0.09), at(0.08, 0.12), at(0.08, -0.12)], 'rgba(179,191,203,0.55)');
      taper(kx, ky, wx, wy, 0.22, 0.13, '#5d6672');   // forearm
      joint(wx, wy, 0.13);
      taper(hx, hy, kx, ky, 0.38, 0.22, '#7c8794');   // upper arm, over it
      joint(kx, ky, 0.18);
      // The pauldron: a round plate over the shoulder, lit on top.
      const r = 0.3 * ms;
      disc(hx, hy, r + 1.5, '#15181d'); disc(hx, hy, r * 0.86, '#6c7784');
      g.fillStyle = 'rgba(179,191,203,0.85)'; g.beginPath(); g.moveTo(hx, hy); g.arc(hx, hy, r * 0.86, Math.PI * 1.08, Math.PI * 1.92); g.closePath(); g.fill();
      disc(hx, hy + r * 0.12, r * 0.62, '#6c7784'); disc(hx, hy + r * 0.12, r * 0.3, '#15181d');
    }
    // The core is drawn last so it sits on top of the weapons pinned to it.
    const order = [...mech.ents].sort((a, b) => (a === mech.core) - (b === mech.core));
    for (const ent of order) {
      const body = ent.body, p = body.getPosition(), a = body.getAngle();
      g.save();
      g.translate(cx + (p.x - c.x) * scale, cy + (p.y - c.y) * scale);
      g.rotate(a);
      const own = lit && mech.owners?.get(ent), isLit = !!own && own.slot === lit.slot && own.index === lit.index;
      // A kind with a `look` (the katana's curve) is drawn by it, as in the arena.
      const k = ent.scale || 1, look = ent.kind.look?.map((sh) => (k === 1 ? sh : { ...sh, pts: sh.pts?.map(([x, y]) => [x * k, y * k]) }));
      for (const s of look || sim.shapesOf(ent.kind, ent.scale)) {
        if (s.sensor || ent.kind.sensor) continue;
        const colour = metalOf(ent, s);
        g.beginPath();
        if (s.t === 'circle') g.arc((s.x || 0) * scale, (s.y || 0) * scale, s.r * scale, 0, Math.PI * 2);
        else {
          s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * scale, y * scale) : g.moveTo(x * scale, y * scale)));
          g.closePath();
        }
        g.fillStyle = colour;
        g.fill();
        g.lineWidth = Math.max(1, 1.25 * u);
        g.strokeStyle = isLit ? cold : lighten(colour, -0.62);
        if (isLit) g.lineWidth = Math.max(2, 2 * u);
        g.stroke();
        // Machined detail: an inner ring and a heading mark on round plates.
        if (s.t === 'circle' && s.r * scale > 10 * u) {
          const x = (s.x || 0) * scale, y = (s.y || 0) * scale, r = s.r * scale;
          g.lineWidth = Math.max(1, u);
          g.strokeStyle = lighten(colour, -0.3);
          g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2); g.stroke();
          g.strokeStyle = lighten(colour, 0.35);
          g.beginPath(); g.arc(x, y, r * 0.8, -2.4, -1.2); g.stroke();
          g.fillStyle = lighten(colour, -0.62);
          g.beginPath(); g.arc(x, y, Math.max(1.5 * u, r * 0.12), 0, Math.PI * 2); g.fill();
        }
      }
      // The ballast block sits on the core, turning with it.
      if (ent === mech.core && ballast) {
        const colour = METALS[ballast.metal] || FALLBACK, s = ballast.half * scale;
        g.fillStyle = colour;
        g.fillRect(-s, -s, 2 * s, 2 * s);
        g.lineWidth = Math.max(1, 1.25 * u);
        g.strokeStyle = lighten(colour, -0.62);
        g.strokeRect(-s, -s, 2 * s, 2 * s);
        g.strokeStyle = lighten(colour, 0.4);
        g.beginPath(); g.moveTo(-s * 0.6, -s * 0.6); g.lineTo(s * 0.6, -s * 0.6); g.stroke();
      }
      const glow = ent.kind.glow;
      if (glow) {
        const col = typeof glow.color === 'number' ? `#${glow.color.toString(16).padStart(6, '0')}` : '#ff6b1a';
        g.fillStyle = col;
        g.beginPath(); g.arc(0, 0, Math.max(2 * u, 0.09 * scale), 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }

    if (overlay) { paintOverlay(); return; }
    // Scale bar, bottom left: one metre.
    const bx = Math.round(14 * u), by = H - Math.round(14 * u);
    g.strokeStyle = dim;
    g.lineWidth = Math.max(1, Math.round(u));
    g.beginPath();
    g.moveTo(bx + 0.5, by - 4 * u); g.lineTo(bx + 0.5, by + 0.5); g.lineTo(bx + scale + 0.5, by + 0.5); g.lineTo(bx + scale + 0.5, by - 4 * u);
    g.stroke();
    g.fillStyle = dim;
    g.font = `${Math.round(10 * u)}px "Cascadia Mono", Consolas, monospace`;
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    g.fillText('1 m', bx + scale + 6 * u, by + 2 * u);
  }

  resize();
  draw();

  return {
    set, highlight, pick, invalidate,
    spot: (ref) => { try { return partSpot(mech, sim, ref); } catch { return null; } },
    reach: () => { try { return mechReach(mech, sim); } catch { return 0; } },
    destroy() {
      alive = false;
      token++;
      teardown();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      ro.disconnect();
      io.disconnect();
    },
  };
}

// ---- which drawing ----------------------------------------------------------------------------------------

// Where the game booted behind the hangar comes from: () => Promise of warm.js's stage (or null). main.js hands
// over warm.stage; until it does, or while it answers null, the schematic is drawn.
let stageSource = null;
export function setPreviewStage(getter) { stageSource = typeof getter === 'function' ? getter : null; }

// The render's module imports scene.js (and with it Phaser), so it is only loaded once there is a stage.
let stageModule = null;
const loadStageModule = () => (stageModule ??= import('./preview-stage.js').catch((e) => { stageModule = null; throw e; }));

// createPreview(canvas, { onSpecs, onHover, look }) -> { set(loadout), restyle(), highlight(ref), pick(clientX, clientY), destroy() }
//   set(loadout)            show this build (async; the latest call wins)
//   highlight(ref | null)   outline one part: ref = { slot: 'body' | 'weapon' | 'module', index }
//   pick(clientX, clientY)  the part under a point of the page: { slot, index, id } or null
//   restyle()               dress the build shown again in the current opts.look (no-op if nothing is shown)
//   destroy()               stop drawing and let go of the canvas
//   onSpecs({ hp, energy, mass, parts } | null)   after each rebuild; hp as at the start level (measure() has a level's own)
//   onHover({ slot, index, id, clientX, clientY } | null)   the part under the pointer changed (null: none)
//   look() -> { color, paint, care, tag, badge, wear, skins } | null   optional: the render dresses the mech in this
//     look instead of the pilot's (null: the pilot's, as without it); call restyle() after the answer changes.
//     The schematic ignores it.
// index is the weapon mount (0 / 1) or the module's place in loadout.modules; id is the part's id.
// (A bare function as the second argument is onSpecs, as it used to be.)
//
// The render (ui/preview-stage.js) draws whenever the stage is up, not running a match, and its GPU context has
// not been lost; the schematic otherwise. Each set() picks again, so the Esc overlay during a match gets the
// schematic and the hangar after it the render. A build the render cannot draw falls back to the schematic, which
// says so. Both draw into the same 2D canvas; canvas.dataset.render says which one is up ('stage' | 'schematic').
export function createPreview(canvas, opts = {}) {
  const o = typeof opts === 'function' ? { onSpecs: opts } : opts || {};
  let impl = createSchematic(canvas, o), mode = 'schematic';
  let stage = null, mod = null, asking = false, broken = false, alive = true;
  let last = null, lit = null;
  canvas.dataset.render = mode;

  const usable = () => !!stage && !!mod && !broken && !stage.game?.renderer?.contextLost;

  function use(next) {
    if (next === mode || !alive) return;
    impl.destroy();
    mode = next;
    try {
      impl = next === 'stage' ? mod.createStagePreview(canvas, stage, { ...o, loadModules, onLost }) : createSchematic(canvas, o);
    } catch (e) {
      console.warn('[hangar] the rendered preview could not start; drawing the schematic', e);
      broken = true;
      mode = 'schematic';
      impl = createSchematic(canvas, o);
    }
    canvas.dataset.render = mode;
    if (lit) impl.highlight(lit);
  }

  // The GPU context went (or a frame could not be drawn or copied): the schematic for the rest of the session.
  function onLost() {
    broken = true;
    if (mode !== 'stage' || !alive) return;
    use('schematic');
    if (last) impl.set(last);
  }

  // Asked again on each set() until the stage is there: before warm.start() the answer is null.
  function askStage() {
    if (stage || asking || broken || !stageSource) return;
    asking = true;
    Promise.resolve().then(stageSource).then(async (s) => {
      if (!s) return;
      mod = await loadStageModule();
      stage = s;
      if (alive && last && usable()) show(last);   // it came up while the schematic was showing
    }).catch((e) => {
      console.warn('[hangar] the rendered preview is unavailable; drawing the schematic', e);
      broken = true;
    }).finally(() => { asking = false; });
  }

  async function show(loadout) {
    use(usable() ? 'stage' : 'schematic');
    const drawing = impl;
    const ok = await drawing.set(loadout);
    if (ok === false && alive && drawing === impl && mode === 'stage' && loadout === last) {
      use('schematic');
      impl.set(loadout);
    }
  }

  return {
    set(loadout) {
      last = loadout;
      askStage();
      return show(loadout);
    },
    restyle: () => impl.restyle?.(),   // the render re-dresses its build; the schematic has no look to change
    highlight(ref) {
      lit = ref ? { slot: ref.slot, index: ref.index ?? 0 } : null;
      impl.highlight(lit);
    },
    pick: (clientX, clientY) => impl.pick(clientX, clientY),
    spot: (ref) => impl.spot?.(ref) ?? null,     // where a part is: { x, y, r } in metres from the core
    reach: () => impl.reach?.() ?? 0,            // how far the build reaches from its core (metres)
    invalidate: () => impl.invalidate?.(),
    emote: (canvas, k) => impl.emote?.(canvas, k),   // a speech tab over the mech (the Cosmetics showcase)
    get mode() { return mode; },
    destroy() {
      alive = false;
      impl.destroy();
    },
  };
}
