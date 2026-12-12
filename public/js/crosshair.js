// The firing indicator for aimed weapons (guns and energy guns): where each barrel points right now and how wide
// it throws, where the mouse is asking it to point, how far apart those are, and what is left in the magazine.
//
// The truth is the prediction sim, not the sprite (which is drawn a little in the past): the origin is the core
// body, the barrel is the gun body's angle, and the aim is the cursor from the core, exactly what the client sends.
// Not modelled: bullet drop and the velocity a round inherits from the core.
//
// No Phaser import: the scene hands itself in. The maths at the top is pure (test/crosshair.test.js).
import { FLAG } from '/shared/constants.js';

const GREEN = 0x7dff8a, AMBER = 0xffd24a, RED = 0xff5a4a, BRASS = 0xd9a84a, WHITE = 0xffffff, VIOLET = 0xb49bff, BLUE = 0x4fc3ff, DARK = 0x0b0d10;
const ON_TARGET_M = 0.3;     // a barrel with no spread counts as on target within this far of the cursor
const ERR_RED = 0.35;        // rad past the tolerance at which the error colour is fully red
const DISCRETE_MAX = 12;     // magazines up to this size show a segment a round

export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Parts that get an indicator.
export const isAimed = (part) => part.slot === 'weapon' && !!part.ent && (part.meta.class === 'ballistic' || part.meta.class === 'energy');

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

const LOOK_COLOR = { ok: WHITE, low: AMBER, empty: RED, reload: BRASS };
const css = (c) => '#' + c.toString(16).padStart(6, '0');

// scene: the Phaser scene. ppm: pixels per metre. pointer(): the mouse in world pixels, for this frame's camera.
// scoped(): true while scope lasers are showing (a scoped gun's muzzle line is left out then).
// update() draws the frame and returns whether there was anything to show (the scene hides the OS cursor then).
export function createCrosshair(scene, client, { ppm, depth, pointer, scoped = () => false }) {
  const g = scene.add.graphics().setDepth(depth);
  const labels = [0, 1].map(() => ({
    obj: scene.add.text(0, 0, '', {
      fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '15px', fontStyle: 'bold',
      color: '#ffffff', stroke: '#0b0d10', strokeThickness: 4,
    }).setDepth(depth).setVisible(false),
    text: '', color: 0xffffff, on: false,
  }));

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
    const px = 1 / scene.cameras.main.zoom;   // one screen pixel, in world units
    const c = pointer(), p = mech.core.body.getPosition(), scale = mech.scale || 1;
    const cx = c.x / ppm, cy = c.y / ppm;
    let allOn = true;

    guns.forEach((part, i) => {
      const a = part.ent.body.getAngle(), half = spreadHalf(part.meta), s = aimState(p.x, p.y, cx, cy, a, half);
      const st = gunStatus(part, mech.brownout);
      const R = Math.max(s.R, 1.2 * scale), Rp = R * ppm;
      const color = errColor(Math.abs(s.err), s.tol), dim = st.ready ? 1 : 0.4;
      if (!s.on) allOn = false;

      // How far apart: an arc from the barrel's line round to the cursor, the short way.
      if (!s.on) {
        g.lineStyle(2 * px, color, 0.7);
        arc(p.x * ppm, p.y * ppm, Rp + i * 4 * px, a, a + s.err);
      }

      // The pip: where this barrel points at the cursor's range, bracketed by its spread. One of two guns sits to
      // one side of the aim line (Part.muzzle), and so does its pip.
      const side = (part.side || 0) * scale, dx = Math.cos(a), dy = Math.sin(a);
      const ox = (p.x - dy * side) * ppm, oy = (p.y + dx * side) * ppm;
      const span = Math.max(half, (5 * px) / Rp);
      const at = (ang, r) => ({ x: ox + Math.cos(ang) * r, y: oy + Math.sin(ang) * r });
      g.lineStyle(4.5 * px, DARK, 0.55 * dim);
      arc(ox, oy, Rp, a - span, a + span);
      g.lineStyle(2 * px, color, 0.95 * dim);
      arc(ox, oy, Rp, a - span, a + span);
      for (const e of [a - span, a + span]) { const t0 = at(e, Rp - 4 * px), t1 = at(e, Rp + 4 * px); g.lineBetween(t0.x, t0.y, t1.x, t1.y); }
      const mid = at(a, Rp);
      g.fillStyle(color, dim).fillCircle(mid.x, mid.y, 1.8 * px);

      // From the muzzle as it is drawn out to the pip: one line, or the two edges of the cone.
      const v = client.views.get(part.ent.id);
      const len = (part.meta.gun?.len ?? part.meta.beam?.muzzle ?? 1.4) * scale;
      const lasered = part.meta.scope && scoped(), beaming = part.meta.beam && part.v[0];
      if (v?.ready && !lasered && !beaming && R > len + 0.4) {
        const vx = Math.cos(v.a), vy = Math.sin(v.a);
        const mx = (core.x + vx * len - vy * side) * ppm, my = (core.y + vy * len + vx * side) * ppm;
        g.lineStyle(1 * px, color, 0.22 * dim);
        if (half > 0.02) for (const e of [a - half, a + half]) { const t = at(e, Rp); g.lineBetween(mx, my, t.x, t.y); }
        else { const t = at(a, Rp - 7 * px); g.lineBetween(mx, my, t.x, t.y); }
      }

      ring(part, st, i, guns.length, c, px, mech);
    });

    // The reticle: where the mouse is.
    const col = allOn ? GREEN : WHITE;
    for (const [w, k, al] of [[3.5, DARK, 0.6], [1.5, col, 1]]) {
      g.lineStyle(w * px, k, al);
      for (let q = 0; q < 4; q++) {
        const ux = Math.cos(q * Math.PI / 2), uy = Math.sin(q * Math.PI / 2);
        g.lineBetween(c.x + ux * 4 * px, c.y + uy * 4 * px, c.x + ux * 9 * px, c.y + uy * 9 * px);
      }
    }
    g.fillStyle(DARK, 0.6).fillCircle(c.x, c.y, 2.6 * px);
    g.fillStyle(col, 1).fillCircle(c.x, c.y, 1.5 * px);
  }

  // Ammunition round the reticle: a segment a round for small magazines, a gauge for big ones; a brass sweep and
  // the seconds left while a magazine goes in. Energy guns show their capacitor, or failing that the battery.
  function ring(part, st, i, n, c, px, mech) {
    const { a0, sweep } = ringSpan(i, n), r = 15 * px;
    const seg = (f0, f1, color, alpha, w = 3) => { g.lineStyle(w * px, color, alpha); arc(c.x, c.y, r, a0 + sweep * f0, a0 + sweep * f1); };
    seg(0, 1, DARK, 0.55, 5.5);
    const ammo = st.ammo;
    if (!ammo) {
      const pulse = typeof part.charge === 'function';
      const f = pulse ? part.charge() : mech.energy / (mech.maxEnergy || 1);
      const color = mech.brownout ? RED : pulse ? VIOLET : BLUE;
      seg(0, 1, color, 0.22);
      if (f > 0.005) seg(0, Math.min(1, f), color, 0.95);
      return;
    }
    const look = ammoLook(ammo, st.reloading), color = LOOK_COLOR[look];
    const left = n > 1 && i === 0, tx = c.x + (left ? -24 : 24) * px;
    if (look === 'reload') {
      seg(0, 1, BRASS, 0.22);
      if (ammo.reload > 0.005) seg(0, ammo.reload, BRASS, 0.95);
      label(i, tx, c.y, ((1 - ammo.reload) * part.meta.gun.reload).toFixed(1) + 's', BRASS, px, left);
      return;
    }
    if (ammo.max <= DISCRETE_MAX) {
      const gap = Math.min(0.16, (Math.abs(sweep) / ammo.max) * 0.3) / Math.abs(sweep);   // as a fraction of the span
      for (let k = 0; k < ammo.max; k++) {
        const f0 = k / ammo.max + gap / 2, f1 = (k + 1) / ammo.max - gap / 2;
        seg(f0, f1, color, k < ammo.n ? 0.95 : 0.22);
      }
    } else {
      seg(0, 1, color, 0.22);
      if (ammo.n > 0) seg(0, ammo.n / ammo.max, color, 0.95);
    }
    label(i, tx, c.y, String(ammo.n), color, px, left);
  }

  return {
    update,
    destroy() { g.destroy(); for (const l of labels) l.obj.destroy(); },
  };
}
