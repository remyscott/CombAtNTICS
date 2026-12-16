// Cloaked mechs, as the browser shows them (shared/parts/modules/cloak.js is the sim's side). All of it comes off
// FLAG.CLOAK on the drawn timeline, so it is in step with the mech as drawn.
//
//   fade      the flag going up starts a fade over ARM_SECONDS (0.4 s, the sim's own fade-in, during which the
//             mech is still a fair target); the flag going down (a drop, or a flicker after a hit) shows it at once
//   others    a faded mech's sprites are drawn at ENEMY_ALPHA, a few percent, wavering; over them a faint outline of
//             its real shapes, each piece wobbling a little as if seen through hot air, and now and then a glint
//             on one of its corners. All three grow with its speed (to SPEED_FULL m/s), so a cloak on the move is
//             what a sharp eye catches. Its name, bars, emote, module effects, charge lights, trail, smoke,
//             spider legs and minimap dot are hidden; the reticle does not lock on to it
//   your own  drawn at OWN_ALPHA (semi-transparent), everything over it still shown: you know you are cloaked
//
// scene.js calls update(now) once a frame, before anything is drawn, then asks veil(pid) (how much of a mech's own
// sprites to draw, 0..1) and hud(pid) (how much of what floats over it, 0..1), and draw(g, now, dt, px) for the
// shimmer. veiled(m, pid, me) is the plain flag test the minimap and the reticle use.
import { FLAG } from '/shared/constants.js';
import { ARM_SECONDS } from '/shared/parts/modules/cloak.js';

export const FADE_MS = ARM_SECONDS * 1000;
export const OWN_ALPHA = 0.4;          // your own cloaked mech
export const ENEMY_ALPHA = 0.015;      // someone else's, standing still
export const ENEMY_ALPHA_FAST = 0.06;  // ... and moving at SPEED_FULL or more
export const SPEED_FULL = 18;          // m/s at which the shimmer is as strong as it gets
const OUTLINE_ALPHA = [0.025, 0.13];   // the wavering outline, still and at full speed
const WOBBLE_M = [0.02, 0.06];         // how far its pieces waver, metres
const GLINTS_PER_S = [0.15, 2];        // glints a second, still and at full speed
const GLINT_S = 0.12;                  // how long a glint lasts
const GLINT_ALPHA = 0.5;               // a glint at its brightest
const GLINT_COLOR = 0xdff6ff, OUTLINE_COLOR = 0xbfe8ff;
const HUD_GONE = 0.5;                  // fade past which an enemy's markers are treated as hidden (hidden())

// Pure: how far through its fade a cloak whose flag went up at `since` (ms) is at `now`, 0..1 (0: not cloaked).
export const fadeOf = (since, now) => (since == null ? 0 : Math.max(0, Math.min(1, (now - since) / FADE_MS)));
// Pure: how much of a mech's sprites to draw. k: its fade; speed: m/s; own: it is yours; wave: -1..1, a flicker.
export function veilOf(k, own, speed = 0, wave = 0) {
  if (k <= 0) return 1;
  const s = Math.min(1, speed / SPEED_FULL);
  const floor = own ? OWN_ALPHA : (ENEMY_ALPHA + (ENEMY_ALPHA_FAST - ENEMY_ALPHA) * s) * (1 + 0.35 * wave);
  return 1 - k * (1 - floor);
}
// Pure: whether `m` (a client.mechs entry, key `pid`) is someone else's mech with its cloak up.
export const veiled = (m, pid, me) => pid !== me && ((m?.flags || 0) & FLAG.CLOAK) !== 0;

export function createCloakFx(client, PPM) {
  const state = new Map();   // pid -> { since (ms the flag went up), k, veil, hud, x, y, speed, acc (glints), seed }
  const glints = [];         // { pid, ox, oy (metres from the core), life }

  function update(now) {
    const me = client.me?.pid;
    for (const [pid, m] of client.mechs) {
      const on = ((m.flags || 0) & FLAG.CLOAK) !== 0;
      let st = state.get(pid);
      if (!on && !st) continue;
      if (!st) state.set(pid, st = { since: null, k: 0, veil: 1, hud: 1, x: null, y: null, speed: 0, acc: 0, seed: (pid * 0.618034) % 1, t: now });
      if (on && st.since == null) st.since = now;
      else if (!on) st.since = null;
      st.k = fadeOf(st.since, now);
      // Speed from how far the drawn core moved (views carry no velocity); a jump of metres is a respawn.
      const core = client.views.get(m.core), dt = Math.max(1e-3, (now - st.t) / 1000);
      if (core?.ready) {
        if (st.x != null && Math.hypot(core.x - st.x, core.y - st.y) < 6) {
          const v = Math.hypot(core.x - st.x, core.y - st.y) / dt;
          st.speed += (v - st.speed) * Math.min(1, dt * 8);
        }
        st.x = core.x; st.y = core.y;
      }
      st.t = now;
      const own = pid === me;
      const wave = Math.sin(now / 90 + st.seed * 40) * Math.sin(now / 37 + st.seed * 11);
      st.veil = veilOf(st.k, own, st.speed, wave);
      st.hud = own ? 1 : 1 - st.k;
      if (!on && st.k === 0) state.delete(pid);
    }
    for (const pid of state.keys()) if (!client.mechs.has(pid)) state.delete(pid);
  }

  const veil = (pid) => state.get(pid)?.veil ?? 1;
  const hud = (pid) => state.get(pid)?.hud ?? 1;
  const hidden = (pid) => (state.get(pid)?.hud ?? 1) < HUD_GONE;

  // The shimmer over every faded mech that is not yours: a wavering outline of its pieces and the odd glint.
  function draw(g, now, dt, px) {
    const me = client.me?.pid;
    for (const [pid, st] of state) {
      if (pid === me || st.k <= 0) continue;
      const m = client.mechs.get(pid), core = m && client.views.get(m.core);
      if (!core?.ready || core.hidden) continue;
      const s = Math.min(1, st.speed / SPEED_FULL), t = now / 1000;
      const alpha = st.k * (OUTLINE_ALPHA[0] + (OUTLINE_ALPHA[1] - OUTLINE_ALPHA[0]) * s) * (0.75 + 0.25 * Math.sin(t * 7.3 + st.seed * 9));
      const wob = (WOBBLE_M[0] + (WOBBLE_M[1] - WOBBLE_M[0]) * s) * (core.scale || 1);
      const corners = [];
      g.lineStyle(Math.max(1, 1.4 * px), OUTLINE_COLOR, alpha);
      let i = 0;
      for (const id of m.ids || []) {
        const v = client.views.get(id);
        if (!v?.ready || v.hidden) continue;
        // Each piece shifts on its own slow wave, like a view through hot air.
        const ph = t * 5.1 + (i++) * 1.9 + st.seed * 17, ox = Math.sin(ph) * wob, oy = Math.cos(ph * 1.3) * wob;
        const c = Math.cos(v.a), sn = Math.sin(v.a), X = (v.x + ox) * PPM, Y = (v.y + oy) * PPM;
        for (const sh of client.sim.shapesOf(v.kind, v.scale)) {
          if (sh.sensor) continue;
          if (sh.t === 'circle') {
            const cx = sh.x || 0, cy = sh.y || 0, x = X + (cx * c - cy * sn) * PPM, y = Y + (cx * sn + cy * c) * PPM;
            g.strokeCircle(x, y, sh.r * PPM * (1 + 0.04 * Math.sin(ph * 2.3)));
            corners.push([x + sh.r * PPM, y]);
          } else {
            const pts = sh.pts.map(([x, y]) => ({ x: X + (x * c - y * sn) * PPM, y: Y + (x * sn + y * c) * PPM }));
            g.strokePoints(pts, true);
            for (const p of pts) corners.push([p.x, p.y]);
          }
        }
      }
      // Glints: a spark of light on a corner now and then, more of them the faster it goes.
      st.acc += dt * st.k * (GLINTS_PER_S[0] + (GLINTS_PER_S[1] - GLINTS_PER_S[0]) * s);
      while (st.acc >= 1 && corners.length) {
        st.acc--;
        const [x, y] = corners[Math.floor(Math.random() * corners.length)];
        if (glints.length < 32) glints.push({ pid, ox: x / PPM - core.x, oy: y / PPM - core.y, life: GLINT_S });
      }
      if (!corners.length) st.acc = 0;
    }
    for (let i = glints.length - 1; i >= 0; i--) {
      const gl = glints[i], st = state.get(gl.pid), m = client.mechs.get(gl.pid), core = m && client.views.get(m.core);
      gl.life -= dt;
      if (gl.life <= 0 || !st || st.k <= 0 || !core?.ready) { glints.splice(i, 1); continue; }
      const a = Math.sin(Math.PI * (1 - gl.life / GLINT_S)), x = (core.x + gl.ox) * PPM, y = (core.y + gl.oy) * PPM;
      const r = (0.12 + 0.1 * a) * PPM;
      g.lineStyle(Math.max(1, 1.2 * px), GLINT_COLOR, GLINT_ALPHA * a);
      g.lineBetween(x - r, y, x + r, y);
      g.lineBetween(x, y - r, x, y + r);
      g.fillStyle(0xffffff, GLINT_ALPHA * 1.2 * a).fillCircle(x, y, Math.max(1, 1.3 * px));
    }
  }

  return { update, veil, hud, hidden, draw };
}
