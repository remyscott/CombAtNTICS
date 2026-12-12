// The firing indicator for aimed weapons (guns and energy guns): where each barrel points right now and how wide
// it throws, where the mouse is asking it to point, how far apart those are, and what is left in the magazine.
//
// It is drawn from the gun as it is drawn (the mech's view, a little in the past like everything else on screen),
// so the cone is a straight continuation of the barrel you see; ammunition and readiness come from the prediction
// sim, which answers at once. Not modelled: bullet drop and the velocity a round inherits from the core.
//
// No Phaser import: the scene hands itself in. The maths at the top is pure (test/crosshair.test.js).
import { FLAG, BTN } from '/shared/constants.js';
import { beamHit } from '/shared/parts/weapons/energy.js';

const GREEN = 0x7dff8a, AMBER = 0xffd24a, RED = 0xff5a4a, BRASS = 0xd9a84a, WHITE = 0xffffff, VIOLET = 0xb49bff, BLUE = 0x4fc3ff, DARK = 0x0b0d10;
const ON_TARGET_M = 0.3;     // a barrel with no spread counts as on target within this far of the cursor
const ERR_RED = 0.35;        // rad past the tolerance at which the error colour is fully red
const DISCRETE_MAX = 12;     // magazines up to this size show a segment a round
const LOF_RANGE = 80, LOF_RED = 0xff3030;   // how far a long gun's line of fire is searched for a target

export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Parts that get an indicator.
export const isAimed = (part) => part.slot === 'weapon' && !!part.ent && (part.meta.class === 'ballistic' || part.meta.class === 'energy');

// Fine aiming: the steady key is down and it is not a blade's brake (Part.holdAngle).
export function fineAim(mech) {
  if (!((mech.input?.buttons || 0) & BTN.BRAKE)) return false;
  return !mech.parts.some((p) => p.slot === 'weapon' && (p.meta.class || 'melee') === 'melee');
}

// Long guns mark whatever mech is in their line of fire.
export const showsLof = (meta) => meta.id === 'sniper' || meta.id === 'amr';

// Half the angle a shot can leave the barrel across: half the pellet fan plus each round's own error.
export function spreadHalf(meta) {
  const g = meta.gun;
  return g ? (g.pellets > 1 ? g.spread / 2 : 0) + (g.jitter || 0) : 0;
}

// Core at (px, py), cursor at (cx, cy), barrel at gunAngle. err is how far the barrel has to turn to reach the
// aim (signed, the short way); on target when the cursor is inside the spread, or within ON_TARGET_M of the line.
export function aimState(px, py, cx, cy, gunAngle, half = 0) {
  const R = Math.hypot(cx - px, cy - py), aim = Math.atan2(cy - py, cx - px);
  const err = angleDiff(aim, gunAngle);
  const tol = Math.max(half, Math.atan(ON_TARGET_M / Math.max(R, 1e-6)));
  return { R, aim, err, tol, on: Math.abs(err) <= tol };
}

const mix = (a, b, t) => {
  const ch = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

// Green on target, amber just off it, red by ERR_RED further out.
export function errColor(absErr, tol) {
  if (absErr <= tol) return GREEN;
  return mix(AMBER, RED, Math.min(1, (absErr - tol) / ERR_RED));
}

// Can it fire this instant, and if not why. ammo is the part's { n, max, reload } or null (energy guns).
export function gunStatus(part, brownout = false) {
  const ammo = part.ammo ? part.ammo() : null;
  const reloading = !!((part.flags ? part.flags() : 0) & FLAG.RELOAD);
  const empty = !!ammo && ammo.n <= 0;
  const cycling = (part.cooldown ? part.cooldown() : 0) > 0;
  const dead = !ammo && !!brownout;
  return { ammo, reloading, empty, cycling, ready: !(reloading || empty || cycling || dead) };
}

// 'reload' | 'empty' | 'low' | 'ok': low is the last quarter of the magazine (at least its last round).
export function ammoLook(ammo, reloading) {
  if (reloading) return 'reload';
  if (ammo.n <= 0) return 'empty';
  return ammo.n < ammo.max && ammo.n <= Math.max(1, Math.floor(ammo.max * 0.25)) ? 'low' : 'ok';
}

// The part of the ring round the reticle that gun i of n fills: { a0, sweep }, filling from a0 through sweep
// (signed). One gun has the whole ring from the top; of two, the first fills the left half and the second the
// right, both from the bottom up.
export function ringSpan(i, n) {
  if (n < 2) return { a0: -Math.PI / 2, sweep: Math.PI * 2 };
  const pad = 0.14;
  return i === 0 ? { a0: Math.PI / 2 + pad, sweep: Math.PI - 2 * pad } : { a0: Math.PI / 2 - pad, sweep: -(Math.PI - 2 * pad) };
}

// Is the point (x, y) on physics shape sh of a thing drawn at view v (all in metres), give or take pad?
export function overShape(sh, v, x, y, pad = 0) {
  const c = Math.cos(v.a), s = Math.sin(v.a), dx = x - v.x, dy = y - v.y;
  const lx = dx * c + dy * s, ly = -dx * s + dy * c;   // into the thing's own frame
  if (sh.t === 'circle') return Math.hypot(lx - (sh.x || 0), ly - (sh.y || 0)) <= sh.r + pad;
  let inside = false;
  const p = sh.pts;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > ly) !== (yj > ly) && lx < ((xj - xi) * (ly - yi)) / (yj - yi) + xi) inside = !inside;
  }
  if (inside || pad <= 0) return inside;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {   // near an edge
    const [ax, ay] = p[j], [bx, by] = p[i], ex = bx - ax, ey = by - ay;
    const t = Math.max(0, Math.min(1, ((lx - ax) * ex + (ly - ay) * ey) / (ex * ex + ey * ey || 1)));
    if (Math.hypot(lx - ax - ex * t, ly - ay - ey * t) <= pad) return true;
  }
  return false;
}

// Four chevrons round (x, y), d out, each pointing in at the middle: [[arm, tip, arm], ...]. k: arm length.
export function chevrons(x, y, d, k) {
  return [0, 1, 2, 3].map((q) => {
    const ux = Math.cos(q * Math.PI / 2), uy = Math.sin(q * Math.PI / 2);
    const tx = x + ux * d, ty = y + uy * d, bx = tx + ux * k, by = ty + uy * k;
    return [{ x: bx - uy * k, y: by + ux * k }, { x: tx, y: ty }, { x: bx + uy * k, y: by - ux * k }];
  });
}

const LOOK_COLOR = { ok: WHITE, low: AMBER, empty: RED, reload: BRASS };
const LOCK = 0xff4a3a;
const HOVER_PAD = 0.15;   // m: how near a mech's parts the cursor has to be to lock on
const css = (c) => '#' + c.toString(16).padStart(6, '0');

// scene: the Phaser scene. ppm: pixels per metre. pointer(): the mouse in world pixels, for this frame's camera.
// scoped(): true while scope lasers are showing (a scoped gun's muzzle line is left out then).
// update() draws the frame and returns whether there was anything to show (the scene hides the OS cursor then).
export function createCrosshair(scene, client, { ppm, depth, pointer, scoped = () => false }) {
  const g = scene.add.graphics().setDepth(depth);
  const labels = [0, 1].map(() => ({
    obj: scene.add.text(0, 0, '', {
      fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '19px', fontStyle: 'bold',
      color: '#ffffff', stroke: '#0b0d10', strokeThickness: 5,
    }).setDepth(depth).setVisible(false),
    text: '', color: 0xffffff, on: false,
  }));
  // The chevrons' lock: how far closed onto a mech (t, 0..1), and round what (world px).
  const lock = { t: 0, x: 0, y: 0, r: 0, at: performance.now() };

  // Text is a canvas re-uploaded on every change: only touch it when what it says changes.
  function label(i, x, y, text, color, px, left) {
    const l = labels[i];
    if (!l) return;
    if (l.text !== text) { l.text = text; l.obj.setText(text); }
    if (l.color !== color) { l.color = color; l.obj.setColor(css(color)); }
    l.obj.setOrigin(left ? 1 : 0, 0.5).setScale(px).setPosition(x, y).setVisible(true);
    l.on = true;
  }

  function arc(x, y, r, a0, a1) {
    g.beginPath();
    g.arc(x, y, r, Math.min(a0, a1), Math.max(a0, a1));
    g.strokePath();
  }

  function update() {
    g.clear();
    for (const l of labels) l.on = false;
    const mech = client.mech, guns = mech ? mech.parts.filter(isAimed).slice(0, 2) : [];
    const core = mech && client.views.get(mech.core.id);
    const show = guns.length > 0 && !!core?.ready;
    if (show) draw(mech, guns, core);
    for (const l of labels) if (!l.on) l.obj.setVisible(false);
    return show;
  }

  function draw(mech, guns, core) {
    // Fine aiming (the steady key) makes all of it bigger and brighter.
    const fine = fineAim(mech), px = 1 / scene.cameras.main.zoom;   // px: one screen pixel, in world units
    const u = px * (fine ? 1.35 : 1), al = (a) => Math.min(1, a * (fine ? 1.6 : 1));
    const c = pointer(), scale = mech.scale || 1, cx = c.x / ppm, cy = c.y / ppm;
    let allOn = true;

    guns.forEach((part, i) => {
      // The gun as it is drawn: the cone is a straight continuation of the barrel on screen.
      const v = client.views.get(part.ent.id);
      const a = v?.ready ? v.a : part.ent.body.getAngle(), half = spreadHalf(part.meta), s = aimState(core.x, core.y, cx, cy, a, half);
      const st = gunStatus(part, mech.brownout);
      const color = errColor(Math.abs(s.err), s.tol), dim = st.ready ? 1 : 0.45;
      if (!s.on) allOn = false;

      // The muzzle (one of two guns sits to one side of the aim line, see Part.muzzle), and the cursor's range.
      const side = (part.side || 0) * scale, dx = Math.cos(a), dy = Math.sin(a);
      const ox = core.x - dy * side, oy = core.y + dx * side;
      const len = (part.meta.gun?.len ?? part.meta.beam?.muzzle ?? 1.4) * scale;
      const R = Math.max(s.R, len + 0.8), L = (R - len) * ppm;
      const mx = (ox + dx * len) * ppm, my = (oy + dy * len) * ppm;
      const at = (ang, r) => ({ x: mx + Math.cos(ang) * r, y: my + Math.sin(ang) * r });

      // How far apart: an arc from the barrel's line round to the cursor, the short way.
      if (!s.on) {
        g.lineStyle(3 * u, color, al(0.8));
        arc(core.x * ppm, core.y * ppm, R * ppm + i * 5 * u, a, a + s.err);
      }

      // Where it would fire: every round leaves the muzzle inside this wedge (a line for a gun with no spread).
      const lasered = part.meta.scope && scoped(), beaming = part.meta.beam && part.v[0];
      if (half > 0.02) {
        const pts = [{ x: mx, y: my }];
        for (let k = 0; k <= 10; k++) pts.push(at(a - half + (2 * half * k) / 10, L));
        g.fillStyle(color, al(0.11) * dim).fillPoints(pts, true);
        g.lineStyle(1.5 * u, color, al(0.5) * dim);
        for (const e of [a - half, a + half]) { const t = at(e, L); g.lineBetween(mx, my, t.x, t.y); }
      } else if (!lasered && !beaming) {
        const t = at(a, Math.max(0, L - 9 * u));
        g.lineStyle(1.5 * u, color, al(0.45) * dim).lineBetween(mx, my, t.x, t.y);
      }

      // The pip: the far end of that at the cursor's range, bracketed by the spread.
      const span = Math.max(half, (7 * u) / L);
      g.lineStyle(6.5 * u, DARK, 0.6 * dim);
      arc(mx, my, L, a - span, a + span);
      g.lineStyle(3 * u, color, dim);
      arc(mx, my, L, a - span, a + span);
      for (const e of [a - span, a + span]) { const t0 = at(e, L - 6 * u), t1 = at(e, L + 6 * u); g.lineBetween(t0.x, t0.y, t1.x, t1.y); }
      const mid = at(a, L);
      g.fillStyle(color, dim).fillCircle(mid.x, mid.y, 2.6 * u);

      if (showsLof(part.meta)) lineOfFire(mech, a, ox, oy, R, u);
      ring(part, st, i, guns.length, c, u, mech);
    });

    // The reticle: four chevrons pointing in at the mouse, or, over another mech, closed round it.
    const now = performance.now(), dt = Math.min(0.1, (now - lock.at) / 1000);
    lock.at = now;
    const hit = hovered(mech, cx, cy);
    if (hit) {
      if (lock.t < 0.02) { lock.x = hit.x; lock.y = hit.y; lock.r = hit.r; }
      const f = 1 - Math.exp(-20 * dt);
      lock.x += (hit.x - lock.x) * f; lock.y += (hit.y - lock.y) * f; lock.r += (hit.r - lock.r) * f;
    }
    lock.t += ((hit ? 1 : 0) - lock.t) * (1 - Math.exp(-16 * dt));
    const t = lock.t, ease = t * t * (3 - 2 * t);
    const X = c.x + (lock.x - c.x) * ease, Y = c.y + (lock.y - c.y) * ease;
    const d = 8 * u + (lock.r + 4 * u - 8 * u) * ease + Math.sin(now / 90) * 1.5 * u * ease;
    const k = (6 + 2 * ease) * u;
    const col = mix(allOn ? GREEN : WHITE, LOCK, ease);
    for (const [w, color, alpha] of [[5.5, DARK, 0.7], [2.6, col, 1]]) {
      g.lineStyle(w * u, color, alpha);
      for (const pts of chevrons(X, Y, d, k)) g.strokePoints(pts, false);
    }
    g.fillStyle(DARK, 0.7).fillCircle(c.x, c.y, 2.8 * u);
    g.fillStyle(col, 1).fillCircle(c.x, c.y, 1.6 * u);
  }

  // The other mech the cursor (metres) is over, if any: its core (world px) and a radius round all its parts.
  function hovered(mech, cx, cy) {
    for (const [pid, m] of client.mechs) {
      if (pid === mech.pid) continue;
      const core = client.views.get(m.core);
      if (!core?.ready || core.hidden) continue;
      const views = (m.ids || []).map((id) => client.views.get(id)).filter((v) => v?.ready && !v.hidden);
      const over = views.some((v) => client.sim.shapesOf(v.kind, v.scale).some((sh) => overShape(sh, v, cx, cy, HOVER_PAD)));
      if (!over) continue;
      let r = 0.9 * (core.scale || 1);
      for (const v of views) r = Math.max(r, Math.hypot(v.x - core.x, v.y - core.y) + 0.45 * (v.scale || 1));
      return { x: core.x * ppm, y: core.y * ppm, r: r * ppm };
    }
    return null;
  }

  // Long guns: the first thing along the barrel's line. If it is a mech, it is marked: brackets round it, and the
  // line carried on from the pip to where the round would strike. (Straight: no drop, as everywhere here.)
  function lineOfFire(mech, a, ox, oy, R, u) {
    const hit = beamHit(client.sim, mech, a, { range: LOF_RANGE }, { x: ox, y: oy });
    const target = hit && !hit.ent.isGround ? hit.ent.mech : null;
    if (!target || target === mech) return;
    const d = hit.fraction * LOF_RANGE, dx = Math.cos(a), dy = Math.sin(a);
    const hx = (ox + dx * d) * ppm, hy = (oy + dy * d) * ppm;
    if (d > R) g.lineStyle(2 * u, LOF_RED, 0.7).lineBetween((ox + dx * R) * ppm, (oy + dy * R) * ppm, hx, hy);
    g.fillStyle(LOF_RED, 0.5).fillCircle(hx, hy, 6 * u);
    g.fillStyle(WHITE, 1).fillCircle(hx, hy, 2.4 * u);
    const tv = client.views.get(target.core.id);
    const tx = (tv?.ready ? tv.x : target.core.body.getPosition().x) * ppm, ty = (tv?.ready ? tv.y : target.core.body.getPosition().y) * ppm;
    const r = (1.05 + 0.07 * Math.sin(performance.now() / 70)) * (target.scale || 1) * ppm, k = r * 0.45;
    for (const [w, color, alpha] of [[6.5, DARK, 0.6], [3.2, LOF_RED, 1]]) {
      g.lineStyle(w * u, color, alpha);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const X = tx + sx * r, Y = ty + sy * r;
        g.lineBetween(X, Y, X - sx * k, Y);
        g.lineBetween(X, Y, X, Y - sy * k);
      }
    }
  }

  // Ammunition round the reticle: a segment a round for small magazines, a gauge for big ones; a brass sweep and
  // the seconds left while a magazine goes in. Energy guns show their capacitor, or failing that the battery.
  function ring(part, st, i, n, c, u, mech) {
    const { a0, sweep } = ringSpan(i, n), r = 22 * u;
    const seg = (f0, f1, color, alpha, w = 5) => { g.lineStyle(w * u, color, alpha); arc(c.x, c.y, r, a0 + sweep * f0, a0 + sweep * f1); };
    seg(0, 1, DARK, 0.7, 8.5);
    const ammo = st.ammo;
    if (!ammo) {
      const pulse = typeof part.charge === 'function';
      const f = pulse ? part.charge() : mech.energy / (mech.maxEnergy || 1);
      const color = mech.brownout ? RED : pulse ? VIOLET : BLUE;
      seg(0, 1, color, 0.3);
      if (f > 0.005) seg(0, Math.min(1, f), color, 1);
      return;
    }
    const look = ammoLook(ammo, st.reloading), color = LOOK_COLOR[look];
    const left = n > 1 && i === 0, tx = c.x + (left ? -34 : 34) * u;
    if (look === 'reload') {
      seg(0, 1, BRASS, 0.3);
      if (ammo.reload > 0.005) seg(0, ammo.reload, BRASS, 1);
      label(i, tx, c.y, ((1 - ammo.reload) * part.meta.gun.reload).toFixed(1) + 's', BRASS, u, left);
      return;
    }
    if (ammo.max <= DISCRETE_MAX) {
      const gap = Math.min(0.16, (Math.abs(sweep) / ammo.max) * 0.3) / Math.abs(sweep);   // as a fraction of the span
      for (let k = 0; k < ammo.max; k++) seg(k / ammo.max + gap / 2, (k + 1) / ammo.max - gap / 2, color, k < ammo.n ? 1 : 0.3);
    } else {
      seg(0, 1, color, 0.3);
      if (ammo.n > 0) seg(0, ammo.n / ammo.max, color, 1);
    }
    label(i, tx, c.y, String(ammo.n), color, u, left);
  }

  return {
    update,
    destroy() { g.destroy(); for (const l of labels) l.obj.destroy(); },
  };
}
