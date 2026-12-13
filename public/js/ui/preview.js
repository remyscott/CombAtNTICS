// Live schematic of a loadout. It builds the real mech from the shared part code in a throwaway, non-authoritative
// Sim with no map, lets the weapons settle towards an aim point, and draws every body's collision shapes as flat
// metal plates on a blueprint grid. A part that throws leaves a placeholder instead of a broken hangar.
import { reducedMotion } from './dom.js';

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
    .then(([sim, mech, planck, up, parts]) => ({ Sim: sim.Sim, Mech: mech.Mech, Vec2: planck.Vec2, system: up.system, ballastOf: parts.ballastOf }))
    .catch((e) => { modules = null; throw e; });
  return modules;
}

// measure(loadout) -> Promise<{ hp, energy, mass } | null>: builds the mech once, off screen, for the numbers.
const measured = new Map();
export async function measure(loadout) {
  const key = JSON.stringify(loadout);
  if (measured.has(key)) return measured.get(key);
  let out = null;
  try {
    const m = await loadModules();
    const sim = new m.Sim({ map: EMPTY_MAP, authoritative: false });
    const mech = new m.Mech(sim, 1, loadout, 0, 0);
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

// createPreview(canvas, onSpecs) -> { set(loadout), destroy() }
// onSpecs({ hp, energy, mass, parts } | null) is called after each rebuild so the hangar can print the numbers.
export function createPreview(canvas, onSpecs) {
  const g = canvas.getContext('2d');
  let sim = null, mech = null, reach = 2, error = null, loading = true, ballast = null;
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
      mech = new mods.Mech(sim, 1, loadout, 0, 0);
      ballast = BALLAST[mods.ballastOf(loadout)?.look] || null;
      const aim = aimAt(performance.now());
      for (let i = 0; i < SETTLE_TICKS; i++) stepOnce(aim);
      reach = measure();
      error = null;
      onSpecs?.({ hp: mech.maxHp, energy: mech.maxEnergy, mass: mech.mass(), parts: mech.ents.length });
    } catch (e) {
      fail(e);
      return;
    }
    draw();
    schedule();
  }

  function fail(e) {
    console.warn('[hangar] preview unavailable:', e);
    teardown();
    loading = false;
    error = 'No schematic for this build';
    onSpecs?.(null);
    draw();
  }

  // Spider Legs' legs at rest, as [hip, knee, tip] in metres from the core: tips on the floor it stands over,
  // knees bent high (the same lengths as the game's legs, public/js/spiderlegs.js). Empty for any other body.
  function spiderPose() {
    if (!mech?.body?.meta?.spider) return [];
    const s = mech.scale || 1, L1 = 1.5 * s, L2 = 1.6 * s, floor = 1.15 * s, out = [];
    for (const side of [1, -1]) {
      [[0.36, -0.22, 0.5], [0.36, -0.07, 1.25], [0.36, 0.08, 2.0], [0.36, 0.22, 2.75]].forEach(([hx, hy, tx]) => {
        const h = [side * hx * s, hy * s], f = [side * tx * s, floor];
        const dx = f[0] - h[0], dy = f[1] - h[1], d = Math.min(Math.hypot(dx, dy), L1 + L2 - 1e-3);
        const bend = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
        const a = Math.atan2(dy, dx) - side * bend;   // the knee up and out
        out.push([h, [h[0] + Math.cos(a) * L1, h[1] + Math.sin(a) * L1], f]);
      });
    }
    return out;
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
    for (const leg of spiderPose()) for (const [x, y] of leg) far = Math.max(far, Math.hypot(x, y) + 0.1);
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
    if (raf || !alive || !mech || !visible || reducedMotion()) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (!mech || !alive) return;
    try {
      stepOnce(aimAt(now - t0));
    } catch (e) {
      fail(e);
      return;
    }
    draw();
    schedule();
  }

  function draw() {
    resize();
    const W = canvas.width, H = canvas.height;
    const css = getComputedStyle(canvas);
    const rule = css.getPropertyValue('--rule').trim() || '#2c3339';
    const dim = css.getPropertyValue('--tx3').trim() || '#7e8993';
    const u = W / canvas.clientWidth || 1;   // one CSS pixel
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);

    const cx = Math.round(W / 2), cy = Math.round(H / 2);
    const scale = (Math.min(W, H) * 0.44) / reach;   // device pixels per metre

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
      return;
    }

    // Reach ring and scale bar.
    g.strokeStyle = rule;
    g.setLineDash([4 * u, 6 * u]);
    g.beginPath();
    g.arc(cx, cy, reach * scale, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);

    const c = mech.core.body.getPosition();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    // Spider Legs: its eight legs (drawn only, no bodies) at rest on a floor, behind the hull.
    for (const [h, k, f] of spiderPose()) {
      const P = ([x, y]) => [cx + x * scale, cy + y * scale];
      const [hx, hy] = P(h), [kx, ky] = P(k), [fx, fy] = P(f);
      g.strokeStyle = '#15181d'; g.lineWidth = Math.max(2, 0.09 * scale);
      g.beginPath(); g.moveTo(hx, hy); g.lineTo(kx, ky); g.lineTo(fx, fy); g.stroke();
      g.strokeStyle = '#7c8794'; g.lineWidth = Math.max(1, 0.04 * scale);
      g.beginPath(); g.moveTo(hx, hy); g.lineTo(kx, ky); g.lineTo(fx, fy); g.stroke();
      g.fillStyle = '#b3bfcb'; g.beginPath(); g.arc(kx, ky, Math.max(1.5, 0.035 * scale), 0, Math.PI * 2); g.fill();
    }
    // The core is drawn last so it sits on top of the weapons pinned to it.
    const order = [...mech.ents].sort((a, b) => (a === mech.core) - (b === mech.core));
    for (const ent of order) {
      const body = ent.body, p = body.getPosition(), a = body.getAngle();
      g.save();
      g.translate(cx + (p.x - c.x) * scale, cy + (p.y - c.y) * scale);
      g.rotate(a);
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
        g.strokeStyle = lighten(colour, -0.62);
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
    set,
    destroy() {
      alive = false;
      token++;
      teardown();
      ro.disconnect();
      io.disconnect();
    },
  };
}
