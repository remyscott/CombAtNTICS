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
import { KINDS } from '/shared/kinds.js';
import { ARM, armVigour } from '/shared/parts/weapons/armblade.js';
import { cssPx } from './render/resolution.js';

const GREEN = 0x7dff8a, AMBER = 0xffd24a, RED = 0xff5a4a, BRASS = 0xd9a84a, WHITE = 0xffffff, DARK = 0x0b0d10;
const ON_TARGET_M = 0.3;     // a barrel with no spread counts as on target within this far of the cursor
const ERR_RED = 0.35;        // rad past the tolerance at which the error colour is fully red
const LOF_RANGE = 80, LOF_RED = 0xff3030;   // how far a long gun's line of fire is searched for a target

export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Parts that get an indicator.
export const isAimed = (part) => part.slot === 'weapon' && !!part.ent && (part.meta.class === 'ballistic' || part.meta.class === 'energy');

// Blades (swords, katanas, the Arm Blade): they get the blade reticle instead of a firing cone.
export const isBlade = (part) => part.slot === 'weapon' && !!part.ent && !!part.meta.tags?.includes('melee');

// How far a blade's shapes reach along its own +x from its origin (its pin, or the Arm Blade's wrist), in metres.
export function shapeReach(shapes) {
  let r = 0;
  for (const sh of shapes) {
    if (sh.t === 'circle') r = Math.max(r, (sh.x || 0) + sh.r);
    else for (const [x] of sh.pts) r = Math.max(r, x);
  }
  return r;
}

// The Arm Blade's reach for a cursor `dist` metres from the core, on a mech and arm of combined size s: how far out
// the arm is (t, 0 tucked in .. 1 full stretch), and the nearest and furthest its blade's point can be (len: the blade; longer: a Long Arm's extra metres).
export function armReach(dist, s, len, longer = 0) {
  const t = Math.min(1, Math.max(0, (dist - ARM.NEAR * s) / ((ARM.FAR - ARM.NEAR) * s)));
  return { t, min: ARM.REACH_MIN * s + len, max: (ARM.REACH_MAX + longer) * s + len };
}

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

// Half the width (metres, at scale 1) of the barrel's bore, where the indicator starts: as wide as the barrel the gun
// is drawn with (its first shape: a heavier gun's thicker barrel, a wider cone), or the round it fires if that is
// wider (the bolt, for a plasma gun), never less than BORE_MIN. A real mech of scale k has a gun and rounds k times
// the size (Part.shoot): scale the result by that.
export const BORE_MIN = 0.04, BORE_DEFAULT = 0.06;
const halfHeight = (sh) => {
  if (!sh) return 0;
  if (sh.t === 'circle') return sh.r;
  const ys = sh.pts.map((p) => p[1]);
  return (Math.max(...ys) - Math.min(...ys)) / 2;
};
export function boreHalf(meta, kinds = KINDS) {
  const round = meta.gun ? kinds[meta.gun.round] : meta.bolt ? kinds[meta.bolt] : null;
  const barrel = meta.gun ? kinds[meta.gun.kind] : null;
  const h = Math.max(halfHeight(round?.shapes?.[0]), halfHeight(barrel?.shapes?.[0]));
  return Math.max(BORE_MIN, h || BORE_DEFAULT);
}

// The indicator's outline for a gun whose bore is half-width `bw` and spread half-angle `half`, in whatever units
// `bw` and `len` are in: a truncated cone. Ray k of n+1 leaves the muzzle at its own point across the bore (so the
// edges start bw to each side of the axis, the middle on it) and points an angle -half..half off the aim. Returns
// each ray as { ox, oy, dx, dy }: origin offset from the muzzle and unit direction, in the aim's own frame
// (x along the barrel, y across it). With half = 0 it is a band bw to each side, running parallel.
export function wedgeRays(bw, half, n) {
  const out = [];
  for (let k = 0; k <= n; k++) {
    const t = n ? (2 * k) / n - 1 : 0, ang = t * half;
    out.push({ ox: 0, oy: t * bw, dx: Math.cos(ang), dy: Math.sin(ang) });
  }
  return out;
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
export function gunStatus(part, vented = false) {
  const ammo = part.ammo ? part.ammo() : null;
  const reloading = !!((part.flags ? part.flags() : 0) & FLAG.RELOAD);
  const empty = !!ammo && ammo.n <= 0;
  const cycling = (part.cooldown ? part.cooldown() : 0) > 0;
  const dead = !ammo && !!vented;   // an energy gun that overheated and is venting
  return { ammo, reloading, empty, cycling, ready: !(reloading || empty || cycling || dead) };
}

// 'reload' | 'empty' | 'low' | 'ok': low is the last quarter of the magazine (at least its last round).
export function ammoLook(ammo, reloading) {
  if (reloading) return 'reload';
  if (ammo.n <= 0) return 'empty';
  return ammo.n < ammo.max && ammo.n <= Math.max(1, Math.floor(ammo.max * 0.25)) ? 'low' : 'ok';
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

// Four solid chevrons round (x, y), their tips d out, each pointing in at the middle, the set turned by rot.
// Each is the outline [arm, tip, arm, arm', notch, arm']. k: how far the arms sweep back and out; t: thickness.
export function chevrons(x, y, d, k, t = k / 2, rot = 0) {
  return [0, 1, 2, 3].map((q) => {
    const ux = Math.cos(rot + q * Math.PI / 2), uy = Math.sin(rot + q * Math.PI / 2);
    const at = (along, side) => ({ x: x + ux * along - uy * side, y: y + uy * along + ux * side });
    return [at(d + k, k), at(d, 0), at(d + k, -k), at(d + k + t, -k), at(d + t, 0), at(d + k + t, k)];
  });
}

const LOOK_COLOR = { ok: WHITE, low: AMBER, empty: RED, reload: BRASS };
const LOCK = 0xff4a3a, STROKE_C = 0xff8a2a, GUARD_C = 0x6ad8ff;
const HOVER_PAD = 0.15;   // m: how near a mech's parts the cursor has to be to lock on
const css = (c) => '#' + c.toString(16).padStart(6, '0');

// scene: the Phaser scene. ppm: pixels per metre. pointer(): the mouse in world pixels, for this frame's camera.
// scoped(): true while scope lasers are showing (a scoped gun's muzzle line is left out then).
// update() draws the frame and returns whether there was anything to show (the scene hides the OS cursor then).
// hidden(pid): someone else's mech under a cloak (public/js/cloakfx.js): the reticle neither locks on to it nor
// brackets it in a long gun's line of fire.
export function createCrosshair(scene, client, { ppm, depth, pointer, scoped = () => false, hidden = () => false }) {
  const g = scene.add.graphics().setDepth(depth);
  const labels = [0, 1].map(() => ({
    obj: scene.add.text(0, 0, '', {
      fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '19px', fontStyle: 'bold',
      color: '#ffffff', stroke: '#0b0d10', strokeThickness: 5, resolution: scene.game.__res || 1,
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
    const blades = mech ? mech.parts.filter(isBlade) : [];
    const core = mech && client.views.get(mech.core.id);
    const show = guns.length + blades.length > 0 && !!core?.ready;
    if (show) draw(mech, guns, blades, core);
    for (const l of labels) if (!l.on) l.obj.setVisible(false);
    return show;
  }

  function draw(mech, guns, blades, core) {
    // Fine aiming (the steady key) makes all of it bigger and brighter.
    const fine = fineAim(mech), px = cssPx(scene);   // px: one screen (CSS) pixel, in world units
    const u = px * (fine ? 1.35 : 1), al = (a) => Math.min(1, a * (fine ? 1.6 : 1));
    const c = pointer(), scale = mech.scale || 1, cx = c.x / ppm, cy = c.y / ppm;
    let allOn = true;

    guns.forEach((part, i) => {
      // The gun as it is drawn: the cone is a straight continuation of the barrel on screen.
      const v = client.views.get(part.ent.id);
      const a = v?.ready ? v.a : part.ent.body.getAngle(), half = spreadHalf(part.gun ? part : part.meta), s = aimState(core.x, core.y, cx, cy, a, half);
      const st = gunStatus(part, false);
      const color = errColor(Math.abs(s.err), s.tol), dim = st.ready ? 1 : 0.45;
      if (!s.on) allOn = false;

      // The muzzle (one of two guns sits to one side of the aim line, see Part.muzzle), and the cursor's range.
      const side = (part.side || 0) * scale, dx = Math.cos(a), dy = Math.sin(a);
      const ox = core.x - dy * side, oy = core.y + dx * side;
      const len = (part.meta.gun?.len ?? part.meta.beam?.muzzle ?? 1.4) * scale;
      const R = Math.max(s.R, len + 0.8), L = (R - len) * ppm;
      const mx = (ox + dx * len) * ppm, my = (oy + dy * len) * ppm;
      const at = (ang, r) => ({ x: mx + Math.cos(ang) * r, y: my + Math.sin(ang) * r });
      // Rounds stop at the map: each ray of the preview ends at the first wall or floor in its way. A barrel
      // poking into a wall fires from where the map begins (Part.muzzle), so the rays start there.
      const wall = mapHit(ox, oy, ox + dx * len, oy + dy * len);
      const sx = wall ? wall.x * ppm : mx, sy = wall ? wall.y * ppm : my, back = wall ? Math.hypot(mx - sx, my - sy) : 0;

      // How far apart: an arc from the barrel's line round to the cursor, the short way.
      if (!s.on) {
        g.lineStyle(3 * u, color, al(0.8));
        arc(core.x * ppm, core.y * ppm, R * ppm + i * 5 * u, a, a + s.err);
      }

      // Where it would fire: every round leaves the muzzle inside this truncated cone, as wide as the bore at the muzzle
      // and widening with the spread (a parallel band for a gun with none). Every ray starts at its own point across the bore.
      const lasered = part.meta.scope && scoped(), beaming = part.meta.beam && part.v[0];
      const bw = boreHalf(part.meta) * scale * ppm, nx = -dy, ny = dx;
      // One ray of it: from (x, y) px along angle `ang` for r px (and the wall-pocket `back`), cut short by the map.
      const cast = (x, y, ang, r) => {
        const ex = x + Math.cos(ang) * (r + back), ey = y + Math.sin(ang) * (r + back), hit = mapHit(x / ppm, y / ppm, ex / ppm, ey / ppm);
        return hit ? { x: hit.x * ppm, y: hit.y * ppm } : { x: ex, y: ey };
      };
      if ((!lasered && !beaming) || half > 0.02) {
        const n = half > 0.02 ? Math.max(10, Math.ceil(half * 60)) : 1, rays = wedgeRays(bw, half, n);
        const near = rays.map((r) => ({ x: sx + nx * r.oy, y: sy + ny * r.oy }));
        const far = rays.map((r, k) => cast(near[k].x, near[k].y, a + Math.atan2(r.dy, r.dx), L));
        g.fillStyle(color, al(half > 0.02 ? 0.11 : 0.16) * dim).fillPoints([...near, ...far.slice().reverse()], true);
        g.lineStyle(1.5 * u, color, al(0.5) * dim);
        for (const k of [0, n]) g.lineBetween(near[k].x, near[k].y, far[k].x, far[k].y);
        if (half <= 0.02) { const t = cast(sx, sy, a, Math.max(0, L - 9 * u)); g.lineStyle(1 * u, color, al(0.3) * dim).lineBetween(sx, sy, t.x, t.y); }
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
      count(part, st, i, guns.length, c, u);
    });

    // Blades: their reach, where the point is and where it is going; what the reticle should say about them.
    const bs = blades.length ? bladeMarks(mech, blades, core, c, cx, cy, u) : null;

    // The reticle: four chevrons meeting at the mouse, or, over another mech, turned to its corners and closed
    // round it. With only blades, a bigger ring at the mouse instead, and the chevrons only for the lock.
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
    const d = 4.5 * u + (lock.r * 0.8 - 4.5 * u) * ease + Math.sin(now / 90) * 1.5 * u * ease;
    if (bs && !guns.length) {
      bladeReticle(c, u, bs, now);
      if (ease < 0.02) return;
    }
    const col = mix(allOn ? GREEN : WHITE, LOCK, ease);
    const shapes = chevrons(X, Y, d, (5.5 + 3.5 * ease) * u, (3 + ease) * u, ease * Math.PI / 4);
    g.lineStyle(3.2 * u, DARK, 0.75);
    for (const pts of shapes) g.strokePoints(pts, true);
    g.fillStyle(col, 1);
    for (const pts of shapes) g.fillPoints(pts, true);
  }

  // Each blade's marks, and the state the reticle shows: in reach of an enemy, a power stroke, a guard, a spin.
  function bladeMarks(mech, blades, core, c, cx, cy, u) {
    const scale = mech.scale || 1, aim = Math.atan2(cy - core.y, cx - core.x), dist = Math.hypot(cx - core.x, cy - core.y);
    const out = { color: WHITE, gauge: null, spin: 0, guard: false, aim, inReach: false };
    const marks = [];
    let reach = 0;
    for (const part of blades) {
      const v = client.views.get(part.ent.id);
      if (!v?.ready) continue;
      const len = shapeReach(client.sim.shapesOf(v.kind, v.scale));
      const m = { part, v, len, arm: !!part.meta.arm };
      if (m.arm) { m.r = armReach(dist, scale * (part.meta.armSize || 1), len, part.longer); reach = Math.max(reach, m.r.max); }
      else reach = Math.max(reach, len);
      marks.push(m);
    }
    // An enemy whose core is within the blades' reach (give or take its size).
    for (const [pid, m] of client.mechs) {
      if (pid === mech.pid || hidden(pid)) continue;
      const ec = client.views.get(m.core);
      if (!ec?.ready || ec.hidden) continue;
      if (Math.hypot(ec.x - core.x, ec.y - core.y) <= reach + 0.9 * (ec.scale || 1)) { out.inReach = true; break; }
    }
    const hot = out.inReach ? GREEN : WHITE, X0 = core.x * ppm, Y0 = core.y * ppm;
    for (const { part, v, len, arm, r } of marks) {
      const cw = part.down(BTN.SPIN_CW), ccw = part.down(BTN.SPIN_CCW);
      if (arm) {
        // The swing zone: from tucked in to full stretch, a sector either side of the aim.
        const guard = part.down(BTN.BRAKE) || (cw && ccw), stroke = !guard && part.held();
        const weak = armVigour(mech.energy / mech.maxEnergy) < 1, dry = mech.energy < 1;
        out.gauge = r.t; out.guard ||= guard; out.weak = weak;
        if (!guard && cw !== ccw) out.spin = cw ? 1 : -1;
        out.color = guard ? (dry ? RED : GUARD_C) : stroke ? (dry ? RED : STROKE_C) : hot;
        const mid = (r.min + r.max) / 2 * ppm, w = (r.max - r.min) * ppm;
        g.lineStyle(w, out.color, 0.07);
        arc(X0, Y0, mid, aim - 1.1, aim + 1.1);
        g.lineStyle(1.5 * u, out.color, out.inReach ? 0.55 : 0.3);
        arc(X0, Y0, r.max * ppm, aim - 1.1, aim + 1.1);
        arc(X0, Y0, r.min * ppm, aim - 1.1, aim + 1.1);
        // Where the blade is being sent: a ghost of it from the hand to the point, and a thread on to the cursor.
        const goal = part.goal;
        if (goal) {
          const hx = (core.x + goal.hx) * ppm, hy = (core.y + goal.hy) * ppm;
          const tx = hx + Math.cos(goal.t3) * len * ppm, ty = hy + Math.sin(goal.t3) * len * ppm;
          g.lineStyle(6 * u, DARK, 0.35).lineBetween(hx, hy, tx, ty);
          g.lineStyle(2.5 * u, out.color, 0.5).lineBetween(hx, hy, tx, ty);
          if (!guard) g.lineStyle(1 * u, out.color, 0.3).lineBetween(tx, ty, c.x, c.y);
          diamond(tx, ty, 5 * u, out.color, 0.9);
        }
      } else {
        // A blade on a pin: the circle its point sweeps.
        g.lineStyle(1.5 * u, hot, out.inReach ? 0.55 : 0.25);
        g.strokeCircle(X0, Y0, len * ppm);
        out.color = hot;
        if (cw !== ccw) out.spin = cw ? 1 : -1;
      }
      // Where the point is now.
      diamond((v.x + Math.cos(v.a) * len) * ppm, (v.y + Math.sin(v.a) * len) * ppm, 4 * u, WHITE, 1);
    }
    return out;
  }

  function diamond(x, y, r, color, alpha) {
    const pts = [{ x: x + r, y }, { x, y: y + r }, { x: x - r, y }, { x, y: y - r }];
    g.lineStyle(3 * (r / 4), DARK, 0.7).strokePoints(pts, true);
    g.fillStyle(color, alpha).fillPoints(pts, true);
  }

  // The blade reticle: a broken ring at the mouse with a dot in it, bigger and bolder than the gun's chevrons. Its
  // colour is the state (white, green in reach, orange on a power stroke, blue on guard, red with no energy for
  // either); it turns while a spin key is down; a bar across it on guard; a gauge round it for how far the arm reaches.
  function bladeReticle(c, u, st, now) {
    const r = 14 * u, rot = st.spin ? (now / 1000) * 8 * st.spin : Math.PI / 4;
    for (const [w, col, alpha] of [[8 * u, DARK, 0.7], [4 * u, st.color, 1]]) {
      g.lineStyle(w, col, alpha);
      for (let q = 0; q < 4; q++) { const m = rot + q * Math.PI / 2; arc(c.x, c.y, r, m - 0.5, m + 0.5); }
    }
    g.fillStyle(DARK, 0.7).fillCircle(c.x, c.y, 4.4 * u);
    g.fillStyle(st.color, 1).fillCircle(c.x, c.y, 2.7 * u);
    if (st.guard) {
      const nx = -Math.sin(st.aim), ny = Math.cos(st.aim), k = r + 7 * u;
      g.lineStyle(7.5 * u, DARK, 0.7).lineBetween(c.x - nx * k, c.y - ny * k, c.x + nx * k, c.y + ny * k);
      g.lineStyle(3.6 * u, st.color, 1).lineBetween(c.x - nx * k, c.y - ny * k, c.x + nx * k, c.y + ny * k);
    }
    if (st.gauge != null) {
      // The arm's stretch: a quarter-arc under the ring, filled from tucked (left) to full stretch (right).
      const R = r + 7 * u, a0 = Math.PI * 0.75, a1 = Math.PI * 0.25;   // from lower left round to lower right
      g.lineStyle(5 * u, DARK, 0.6);
      arc(c.x, c.y, R, a1, a0);
      const flick = st.weak ? 0.55 + 0.45 * Math.abs(Math.sin(now / 120)) : 1;   // low on energy: the arm is weak
      g.lineStyle(2.6 * u, st.weak ? AMBER : st.color, flick);
      if (st.gauge > 0.01) arc(c.x, c.y, R, a0 - (a0 - a1) * st.gauge, a0);
    }
  }

  // The first wall or floor between two points (metres), or null.
  function mapHit(x1, y1, x2, y2) {
    if (Math.abs(x2 - x1) + Math.abs(y2 - y1) < 1e-6) return null;
    return client.sim.raycast(x1, y1, x2, y2, (ent) => !!ent.isGround);
  }

  // The other mech the cursor (metres) is over, if any: its core (world px) and a radius round all its parts.
  function hovered(mech, cx, cy) {
    for (const [pid, m] of client.mechs) {
      if (pid === mech.pid || hidden(pid)) continue;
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
    if (!target || target === mech || hidden(target.pid)) return;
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

  // Ammunition beside the reticle: the rounds left, or the seconds left while a magazine goes in.
  function count(part, st, i, n, c, u) {
    const ammo = st.ammo;
    if (!ammo) return;
    const look = ammoLook(ammo, st.reloading), left = n > 1 && i === 0, tx = c.x + (left ? -22 : 22) * u;
    const text = look === 'reload' ? ((1 - ammo.reload) * (part.gun ?? part.meta.gun).reload).toFixed(1) + 's' : String(ammo.n);   // part.gun: with its mods
    label(i, tx, c.y, text, LOOK_COLOR[look], u * 0.85, left);
  }

  return {
    update,
    destroy() { g.destroy(); for (const l of labels) l.obj.destroy(); },
  };
}
