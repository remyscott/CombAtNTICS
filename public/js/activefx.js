// What the actives (shared/parts/modules/actives.js, dashactives.js) look like as they go off, drawn by modfx.js (its
// draw() and onFx() hand on to these). Like the rest of modfx, all of it is pooled additive images and particle
// sprays laid fresh each frame, and each effect comes off the machine that makes it:
//
//   Field Burst      the coil dumps its field: a shell of light thrown out to the true reach (the bubble texture
//                    growing to `r`), a hard ring at the edge, sparks flung outwards
//   Overcharge       while FLAG.OVERCHARGE is up the weapons run hot: an orange-white glow down each one, its light on
//                    the metal, and arcs crawling off it
//   Emergency Patch  a welder at work on the hull for most of a second: blue-white arc light hopping round the core,
//                    orange sparks dropping off each weld
//   EMP              a violet shell out to the true reach and arcs every way; on a jammed mech (FLAG.JAM) arcs crawl
//                    over the hull for as long as it lasts
//   Saw Ring         the blades are bodies (the scene draws them); here a blur ring on each orbiting blade, sparks off
//                    every cut, white ones off a parry
//   Slam             a jet on top of the mech driving it down and a streak behind it; on landing a shock ring at the
//                    true reach, dust thrown along the ground, sparks
//   Recall           the way back drawn as a streak of cyan light along the path it took; for your own mech, while it
//                    is ready, a faint ghost where it would take you and the trail to it
//   Afterimage       a cold flash where the decoy is left; the decoy flickers in its pilot's colour while it stands
//
// readiness(pid, id, m): how far back an active is (0 just used, 1 ready), for the fitting's light (modfx.js). Your own
// comes from prediction; anyone else's from when its event was last seen and the cooldown its build gives it.
import { FLAG } from '/shared/constants.js';
import { PARTS } from '/shared/parts/index.js';
import { QUICK } from '/shared/parts/modules/actives.js';
import { FX_TEX, FX_SIZE } from './render/fx.js';

const TAU = Math.PI * 2;
// The event each active announces itself with, and the part it is.
const USE = { fieldBurst: 'fieldBurst', overcharge: 'overcharge', patch: 'emergencyPatch', emp: 'emp', sawRing: 'sawRing', slamDive: 'slam', recall: 'recall', afterimage: 'afterimage' };
const EVENTS = new Set([...Object.keys(USE), 'jammed', 'sawCut', 'sawParry', 'slam']);
const BURST_C = 0x8fd8ff, EMP_C = 0xb89cff, OVER_C = 0xffa848, OVER_HOT = 0xffe6b8, RECALL_C = 0x7fe8ff, WELD_C = 0xcfe6ff;
const DUST = { spread: 0.5, speed: 6, r: 0.2, r1: 0.9, life: 0.7, color: 0x8c8478, a: 0.4 };
const JETSPEC = { sj: 0.1 };

/** ctx: modfx's (see createModuleFx). Returns { draw(now, dt), onFx(ev) -> true when it was an active's, readiness(pid, id, m) }. */
export function createActiveFx(ctx) {
  const { client, fx, PPM, DEPTH } = ctx;
  const D_OVER = DEPTH.proj - 0.5, D_WEAP = DEPTH.part + 0.5, D_JET = DEPTH.part - 0.5;
  const shells = [];          // Field Burst and EMP: { x, y, r, color, life, max }
  const snaps = [];           // Recall: { pts: [x, y, ...], life, max }
  const welds = [];           // Emergency Patch: { pid, life, acc }
  const dives = new Map();    // pid -> ms the dive's jet stops showing by (a landing ends it sooner)
  const uses = new Map();     // pid -> Map(part id -> ms it was last used)
  const reach = new Map();    // kind name -> how far its shapes reach along +x, m (a weapon's length)

  const img = (tex, d) => fx.img(tex, d);
  const glow = (d, x, y, r, color, a) => fx.place(img(FX_TEX.ember, d), x, y, 0, (r * PPM) / FX_SIZE.ember, (r * PPM) / FX_SIZE.ember, color, a);
  const bar = (d, x1, y1, x2, y2, w, color, a) => {
    const L = Math.hypot(x2 - x1, y2 - y1);
    return fx.place(img(FX_TEX.bar, d), x1, y1, Math.atan2(y2 - y1, x2 - x1), Math.max(1, L) / FX_SIZE.barW, Math.max(0.05, w / FX_SIZE.barH), color, a, 0, 0.5);
  };
  const coreOf = (pid) => { const m = client.mechs.get(pid); const v = m && client.views.get(m.core); return v?.ready && !v.hidden && !v.dieAt ? v : null; };
  const lenOf = (kind) => {
    let L = reach.get(kind.name);
    if (L == null) {
      L = 0.6;
      for (const s of kind.look || kind.shapes || []) L = Math.max(L, s.t === 'circle' ? (s.x || 0) + s.r : Math.max(...s.pts.map((p) => p[0])));
      reach.set(kind.name, L);
    }
    return L;
  };
  // The cooldown an active of this build has, s (its Quick Cycle counted).
  const cdOf = (m, id) => {
    const meta = PARTS[id]?.meta;
    if (!meta) return 1;
    const mods = m?.loadout?.mods?.[meta.family ?? id] || [];
    return meta.cooldown * (mods.includes('quickCycle') ? QUICK : 1);
  };

  function readiness(pid, id, m) {
    if (pid === client.me?.pid && client.mech) {
      const p = client.mech.modules.find((q) => q.meta.id === id);
      if (p?.cooldown) return 1 - Math.min(1, Math.max(0, p.cooldown()));
    }
    const t = uses.get(pid)?.get(id);
    if (t == null) return 1;
    return Math.min(1, (performance.now() - t) / (cdOf(m, id) * 1000));
  }

  function draw(now, dt) {
    const q = ctx.q(), t = now / 1000;
    for (const [pid, m] of client.mechs) {
      const f = m.flags || 0;
      if (!(f & (FLAG.OVERCHARGE | FLAG.JAM)) || ctx.hidden?.(pid)) continue;
      const core = coreOf(pid);
      if (!core) continue;
      const X = core.x * PPM, Y = core.y * PPM, s = core.scale || 1;
      if (!ctx.onScreen(X, Y, 4 * s * PPM)) continue;
      if (f & FLAG.OVERCHARGE) drawOver(pid, m, s, t, q);
      if (f & FLAG.JAM) drawJam(pid, X, Y, s, t, q);
    }
    drawSaws(t, q);
    drawWelds(dt, q);
    drawDives(now, q);
    drawShells(dt);
    drawSnaps(dt);
    drawGhost(t);
  }

  // Overcharge: every weapon of the mech glows hot down its length and throws arcs.
  function drawOver(pid, m, s, t, q) {
    let n = 0;
    for (const id of m.ids || []) {
      const v = client.views.get(id);
      if (!v?.ready || v.hidden || !v.slot?.startsWith('weapon')) continue;
      const L = lenOf(v.kind) * (v.scale || 1), ca = Math.cos(v.a || 0), sa = Math.sin(v.a || 0), X = v.x * PPM, Y = v.y * PPM;
      const pulse = 0.75 + 0.25 * Math.sin(t * 17 + id);
      for (const k of [0.3, 0.6, 0.9]) glow(D_WEAP, X + ca * L * k * PPM, Y + sa * L * k * PPM, 0.55 * s, OVER_C, 0.55 * pulse);
      glow(D_WEAP, X + ca * L * 0.95 * PPM, Y + sa * L * 0.95 * PPM, 0.3 * s, OVER_HOT, 0.9 * pulse);
      if (n++ === 0) ctx.lamp(`over${pid}`, OVER_C, X + ca * L * 0.6 * PPM, Y + sa * L * 0.6 * PPM, 0.9 * pulse, { radius: 0.5, reach: 3, halo: 0.2 });
      if (Math.random() < 0.35 * q) {
        const k = 0.2 + Math.random() * 0.8, px = X + ca * L * k * PPM, py = Y + sa * L * k * PPM;
        fx.spray(fx.arcs, px, py, 1, { dir: Math.random() * TAU, spread: 0.6, v0: 2 * PPM, v1: 6 * PPM, life0: 0.06, life1: 0.14, sy: 0.35, len: 0.4 * PPM, tint: OVER_HOT });
      }
    }
  }

  // Jammed: arcs crawling over the hull, a violet flicker on it.
  function drawJam(pid, X, Y, s, t, q) {
    const flick = Math.sin(t * 41 + pid * 3) > 0.2 ? 1 : 0.35;
    glow(D_OVER, X, Y, 1.3 * s, EMP_C, 0.22 * flick);
    if (Math.random() < 0.6 * q) {
      const a = Math.random() * TAU, r = 0.45 * s * PPM;
      fx.spray(fx.arcs, X + Math.cos(a) * r, Y + Math.sin(a) * r, 1 + (Math.random() < 0.3 ? 1 : 0), { dir: a + Math.PI / 2, spread: 2.4, v0: 1 * PPM, v1: 5 * PPM, life0: 0.05, life1: 0.16, sy: 0.4, len: 0.5 * PPM, tint: 0xe4dcff });
    }
  }

  // Saw Ring: a blur round each blade out on its orbit (a disc that turns faster than the frames can show).
  function drawSaws(t, q) {
    for (const v of client.views.values()) {
      if (v.kind.name !== 'ringSaw' || !v.ready || v.hidden || v.dieAt) continue;
      const core = v.mechPid != null ? coreOf(v.mechPid) : null;
      if (!core || ctx.hidden?.(v.mechPid)) continue;
      const out = Math.hypot(v.x - core.x, v.y - core.y) / (core.scale || 1);
      if (out < 0.9) continue;
      const X = v.x * PPM, Y = v.y * PPM, R = 0.32 * (v.scale || 1) * PPM;
      if (!ctx.onScreen(X, Y, R * 3)) continue;
      fx.place(img(FX_TEX.ring, D_OVER), X, Y, t * 30, R / FX_SIZE.ring, R / FX_SIZE.ring, 0xe6eef6, 0.45);
      if (Math.random() < 0.08 * q) ctx.sparkSpray(v.x, v.y, 1, Math.cos(t * 10), Math.sin(t * 10), 1.2, 4, 10);
    }
  }

  // Emergency Patch: weld after weld round the core.
  function drawWelds(dt, q) {
    for (let i = welds.length - 1; i >= 0; i--) {
      const o = welds[i];
      o.life -= dt;
      const core = coreOf(o.pid);
      if (o.life <= 0 || !core) { welds.splice(i, 1); continue; }
      const s = core.scale || 1, X = core.x * PPM, Y = core.y * PPM;
      o.acc += dt * 14;
      if (o.acc >= 1) {
        o.acc -= 1;
        o.a = Math.random() * TAU;
        ctx.sparkSpray(core.x + Math.cos(o.a) * 0.45 * s, core.y + Math.sin(o.a) * 0.45 * s, Math.round(5 * q) + 1, Math.cos(o.a), Math.sin(o.a) + 0.6, 1.4, 3, 9);
      }
      const wx = X + Math.cos(o.a) * 0.45 * s * PPM, wy = Y + Math.sin(o.a) * 0.45 * s * PPM, flick = 0.6 + 0.4 * Math.random();
      glow(D_OVER, wx, wy, 0.5 * s, WELD_C, 0.9 * flick);
      glow(D_OVER, wx, wy, 0.18 * s, 0xffffff, flick);
      ctx.lamp(`weld${o.pid}`, WELD_C, wx, wy, 1.2 * flick, { radius: 0.3, reach: 2.6, halo: 0.25 });
    }
  }

  // Slam: the jet that drives the dive, out of the top of the mech, and a streak up the way it came.
  function drawDives(now, q) {
    for (const [pid, until] of dives) {
      const core = coreOf(pid);
      if (now > until || !core) { dives.delete(pid); continue; }
      const s = core.scale || 1, X = core.x * PPM, Y = core.y * PPM;
      const top = Y - 0.55 * s * PPM;
      JETSPEC.rot = -Math.PI / 2; JETSPEC.s0 = (1.3 * s * PPM) / FX_SIZE.flameW; JETSPEC.sy = (0.45 * s * PPM) / FX_SIZE.flameH;
      JETSPEC.tint = 0xffc070; JETSPEC.a = 0.85; JETSPEC.life0 = JETSPEC.life1 = 0.06;
      fx.spray(fx.flames, X, top - 0.4 * s * PPM, 1, JETSPEC);
      bar(D_JET, X, top, X, top - 2.2 * s * PPM, 0.5 * s * PPM, 0xffe6c0, 0.25);
      if (Math.random() < 0.4 * q) ctx.puff(core.x, core.y - 0.9 * s, 1, 0, -1, { spread: 0.6, speed: 2, r: 0.12, r1: 0.5, life: 0.4, color: 0x6c6f74, a: 0.3 });
    }
  }

  // Field Burst and EMP: a shell of light thrown out to the reach, fast then slowing, gone as it gets there.
  function drawShells(dt) {
    for (let i = shells.length - 1; i >= 0; i--) {
      const o = shells[i];
      o.life -= dt;
      if (o.life <= 0) { shells.splice(i, 1); continue; }
      const k = 1 - o.life / o.max, e = 1 - (1 - k) ** 3, R = o.r * (0.2 + 0.8 * e) * PPM, X = o.x * PPM, Y = o.y * PPM;
      if (!ctx.onScreen(X, Y, R + 2 * PPM)) continue;
      fx.place(img(FX_TEX.bubble, D_OVER), X, Y, k * 2, R / FX_SIZE.bubble, R / FX_SIZE.bubble, o.color, 0.9 * (1 - k) ** 1.2);
      fx.place(img(FX_TEX.ring, D_OVER), X, Y, 0, R / FX_SIZE.ring, R / FX_SIZE.ring, 0xffffff, 0.5 * (1 - k));
    }
  }

  // Recall: the way back as a streak, fading.
  function drawSnaps(dt) {
    for (let i = snaps.length - 1; i >= 0; i--) {
      const o = snaps[i];
      o.life -= dt;
      if (o.life <= 0) { snaps.splice(i, 1); continue; }
      const k = o.life / o.max, f = k ** 1.3, p = o.pts;
      for (let j = 0; j + 3 < p.length; j += 2) {
        const x1 = p[j] * PPM, y1 = p[j + 1] * PPM, x2 = p[j + 2] * PPM, y2 = p[j + 3] * PPM;
        bar(D_OVER, x1, y1, x2, y2, 0.8 * PPM * (0.5 + 0.5 * k), RECALL_C, 0.28 * f);
        bar(D_OVER, x1, y1, x2, y2, Math.max(2, 0.14 * PPM * k), 0xffffff, 0.8 * f);
      }
    }
  }

  // Your own Recall, ready: a faint ghost where it would take you and the trail there. (Only yours: no one else's
  // record is sent.)
  function drawGhost(t) {
    const mech = client.mech;
    if (!mech?.alive) return;
    const r = mech.modules.find((p) => p.meta.id === 'recall');
    if (!r || r.cooldown() > 0) return;
    const trail = r.trail();
    if (trail.length < 2) return;
    const core = coreOf(mech.pid);
    if (!core) return;
    const [gx, gy] = trail[0], s = core.scale || 1;
    if (Math.hypot(gx - core.x, gy - core.y) < 0.8) return;
    for (let j = 0; j + 1 < trail.length; j++) bar(D_OVER, trail[j][0] * PPM, trail[j][1] * PPM, trail[j + 1][0] * PPM, trail[j + 1][1] * PPM, 0.08 * PPM, RECALL_C, 0.18);
    bar(D_OVER, trail[trail.length - 1][0] * PPM, trail[trail.length - 1][1] * PPM, core.x * PPM, core.y * PPM, 0.08 * PPM, RECALL_C, 0.18);
    const pulse = 0.8 + 0.2 * Math.sin(t * 4);
    glow(D_OVER, gx * PPM, gy * PPM, 1.1 * s, RECALL_C, 0.22 * pulse);
    const R = 0.55 * s * PPM;
    fx.place(img(FX_TEX.ring, D_OVER), gx * PPM, gy * PPM, 0, R / FX_SIZE.ring, R / FX_SIZE.ring, RECALL_C, 0.5 * pulse);
  }

  function onFx(ev) {
    if (!EVENTS.has(ev.t)) return false;
    if (ev.pid != null && ev.t !== 'jammed' && ctx.hidden?.(ev.pid)) return true;
    const id = USE[ev.t];
    if (id && ev.pid != null) { let u = uses.get(ev.pid); if (!u) uses.set(ev.pid, u = new Map()); u.set(id, performance.now()); }
    const q = ctx.q(), me = ev.pid === client.me?.pid;
    switch (ev.t) {
      case 'fieldBurst': {
        if (shells.length < 8) shells.push({ x: ev.x, y: ev.y, r: ev.r, color: BURST_C, life: 0.3, max: 0.3 });
        ctx.ring(ev.x, ev.y, ev.r, BURST_C, 0.3, 0.7);
        ctx.flash(ev.x, ev.y, BURST_C, 3, 2, 0.15);
        ctx.sparkSpray(ev.x, ev.y, Math.round(16 * q), 0, -1, TAU, 10, 24);
        if (me) ctx.shake(8);
        return true;
      }
      case 'emp': {
        if (shells.length < 8) shells.push({ x: ev.x, y: ev.y, r: ev.r, color: EMP_C, life: 0.26, max: 0.26 });
        ctx.ring(ev.x, ev.y, ev.r, EMP_C, 0.28, 0.8);
        ctx.flash(ev.x, ev.y, EMP_C, 4, 2.4, 0.12);
        fx.spray(fx.arcs, ev.x * PPM, ev.y * PPM, Math.round(18 * q), { dir: 0, spread: TAU, v0: 8 * PPM, v1: 20 * PPM, life0: 0.1, life1: 0.25, sy: 0.4, len: 0.8 * PPM, tint: 0xe4dcff });
        return true;
      }
      case 'jammed': {
        ctx.flash(ev.x, ev.y, EMP_C, 2.4, 1.6, 0.15);
        fx.spray(fx.arcs, ev.x * PPM, ev.y * PPM, Math.round(8 * q), { dir: 0, spread: TAU, v0: 3 * PPM, v1: 9 * PPM, life0: 0.08, life1: 0.2, sy: 0.4, len: 0.6 * PPM, tint: 0xe4dcff });
        return true;
      }
      case 'overcharge': {
        ctx.flash(ev.x, ev.y, OVER_C, 3, 2, 0.2);
        ctx.ring(ev.x, ev.y, 1.6, OVER_C, 0.25, 0.6);
        fx.spray(fx.arcs, ev.x * PPM, ev.y * PPM, Math.round(10 * q), { dir: 0, spread: TAU, v0: 3 * PPM, v1: 10 * PPM, life0: 0.08, life1: 0.2, sy: 0.4, len: 0.6 * PPM, tint: OVER_HOT });
        return true;
      }
      case 'patch': {
        if (welds.length < 10) welds.push({ pid: ev.pid, life: 0.85, acc: 1, a: 0 });
        ctx.flash(ev.x, ev.y, WELD_C, 2.4, 1.4, 0.18);
        return true;
      }
      case 'sawRing': {
        ctx.flash(ev.x, ev.y, 0xe6eef6, 2, 1.2, 0.12);
        ctx.sparkSpray(ev.x, ev.y, Math.round(10 * q), 0, -1, TAU, 6, 16);
        return true;
      }
      case 'sawCut': {
        const a = (ev.a || 0) + Math.PI / 2;
        ctx.sparkSpray(ev.x, ev.y, Math.round(9 * q) + 2, Math.cos(a), Math.sin(a), 0.9, 8, 22);
        return true;
      }
      case 'sawParry': {
        ctx.flash(ev.x, ev.y, 0xffffff, 1.4, 1.4, 0.08);
        ctx.sparkSpray(ev.x, ev.y, Math.round(10 * q) + 2, 0, -1, TAU, 8, 20);
        return true;
      }
      case 'slamDive': dives.set(ev.pid, performance.now() + 1300); return true;
      case 'slam': {
        dives.delete(ev.pid);
        const n = Math.min(1, (ev.s || 12) / 40), r = ev.r || 3.5;
        ctx.ring(ev.x, ev.y + 0.3, r, 0xffe0b0, 0.35, 0.75);
        ctx.ring(ev.x, ev.y + 0.3, r * 0.5, 0xffffff, 0.2, 0.6);
        ctx.flash(ev.x, ev.y + 0.3, 0xffd8a0, 3 + 3 * n, 2, 0.15);
        ctx.puff(ev.x - 0.4, ev.y + 0.5, Math.round((4 + 6 * n) * q), -1, -0.15, DUST);
        ctx.puff(ev.x + 0.4, ev.y + 0.5, Math.round((4 + 6 * n) * q), 1, -0.15, DUST);
        ctx.sparkSpray(ev.x, ev.y + 0.4, Math.round((10 + 14 * n) * q), 0, -1, 2.4, 6, 22);
        if (me) ctx.shake(10 + 16 * n);
        return true;
      }
      case 'recall': {
        const pts = [ev.x0, ev.y0, ...(ev.p || []), ev.x, ev.y];
        if (snaps.length < 6) snaps.push({ pts, life: 0.45, max: 0.45 });
        ctx.ring(ev.x0, ev.y0, 1.2, RECALL_C, 0.25, 0.5);
        ctx.ring(ev.x, ev.y, 1.8, RECALL_C, 0.3, 0.7);
        ctx.flash(ev.x, ev.y, RECALL_C, 3.5, 2, 0.15);
        return true;
      }
      case 'afterimage': {
        ctx.flash(ev.x, ev.y, 0xb8c8ff, 2.4, 1.4, 0.15);
        ctx.ring(ev.x, ev.y, 1.1, 0xb8c8ff, 0.3, 0.5);
        return true;   // (the dash it came with, 'dash', is an event of its own, drawn by modfx as ever)
      }
    }
    return false;
  }

  return { draw, onFx, readiness };
}
