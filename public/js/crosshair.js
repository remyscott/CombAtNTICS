// The firing indicator for aimed weapons (guns and energy guns): where each barrel points right now and how wide
// it throws, where the mouse is asking it to point, how far apart those are, and what is left in the magazine.
//
// It is drawn from the gun as it is drawn (the mech's view, a little in the past like everything else on screen),
// so the cone is a straight continuation of the barrel you see; ammunition and readiness come from the prediction
// sim, which answers at once. A scoped gun's indicator follows the path its round will take (sight(), sights.js); for the
// others bullet drop is not modelled, nor the half of the core's velocity an energy bolt keeps.
//
// What the fire button is doing is shown at the mouse, for every weapon (weaponAct): the reticle closes in while the
// button is down, turns orange while the weapon works, fills a ring as it charges, jumps as a shot or a cut goes, and
// shakes red at a press that can do nothing (empty, reloading, cooling down, no energy, no one in reach).
//
// No Phaser import: the scene hands itself in. The maths at the top is pure (test/crosshair.test.js).
import { FLAG, BTN } from '/shared/constants.js';
import { along } from '/shared/ballistics.js';
import { KINDS } from '/shared/kinds.js';
import { ARM, armVigour } from '/shared/parts/weapons/armblade.js';
import { cssPx } from './render/resolution.js';

const GREEN = 0x7dff8a, AMBER = 0xffd24a, RED = 0xff5a4a, BRASS = 0xd9a84a, WHITE = 0xffffff, DARK = 0x0b0d10;
const ON_TARGET_M = 0.3;     // a barrel with no spread counts as on target within this far of the cursor
const ERR_RED = 0.35;        // rad past the tolerance at which the error colour is fully red
const LOF_RED = 0xff3030;    // a long gun's line of fire, on a target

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

// The two edges of a band `w` to each side of a line of points, in the line's own units.
export function bandOf(pts, w) {
  const left = [], right = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)], l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const ex = (-(q.y - p.y) / l) * w, ey = ((q.x - p.x) / l) * w;
    left.push({ x: pts[i].x + ex, y: pts[i].y + ey }); right.push({ x: pts[i].x - ex, y: pts[i].y - ey });
  }
  return { left, right };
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

// What a weapon's fire button is doing this instant: { held, mode, k }.
//   idle     nothing (or held on a blade whose fire key does nothing)
//   ready    down, and waiting on the release (a katana's tap, not yet a Whirlwind)
//   work     doing its job: firing, beaming, a power stroke, a Whirlwind, a burn (k: what is left of it), a sword
//            coming round to the mouse
//   charge   filling or spinning up, k of the way
//   reload   a magazine going in, k of the way, whether the button is down or not
//   blocked  down, and nothing can come of it now
const BEAM_MIN = 0.5;   // energy under which a weapon fed by the second counts as dry
export function weaponAct(part) {
  const held = part.held(), m = part.meta, energy = part.mech.energy, act = (mode, k = 0) => ({ held, mode, k });
  if (isBlade(part)) {
    if (part.burning?.()) return act('work', part.burnLeft());
    if (part.whirling?.()) return act('work');
    if (!held) return act('idle');
    if (m.arm) return act(part.down(BTN.BRAKE) || (part.down(BTN.SPIN_CW) && part.down(BTN.SPIN_CCW)) ? 'idle' : energy < BEAM_MIN ? 'blocked' : 'work');
    if (m.iaido) return act(energy < BEAM_MIN ? 'blocked' : 'ready');
    if (part.burnReady) return act(part.burnReady() ? 'ready' : 'blocked');
    if (part.config('swordAim') !== 'mouse' || part.down(BTN.BRAKE) || part.down(BTN.SPIN_CW) || part.down(BTN.SPIN_CCW)) return act('idle');
    return act(energy < BEAM_MIN ? 'blocked' : 'work');
  }
  const st = gunStatus(part), charge = part.charge ? Math.min(1, part.charge()) : 0, wind = part.windUp ? part.windUp() : 1;
  if (st.reloading) return act('reload', st.ammo?.reload || 0);
  if (st.empty) return act(held ? 'blocked' : 'idle');
  if (charge > 0) return act('charge', charge);
  if (!held) return act('idle');
  if (wind < 1) return act('charge', wind);
  if ((part.flags ? part.flags() : 0) & FLAG.BEAM) return act('work');
  // An energy gun with less in the battery than its next shot takes. (One between shots has just paid for the last.)
  if (m.class === 'energy' && energy < (m.beam || part.charge ? BEAM_MIN : m.energy || BEAM_MIN)) return act('blocked');
  return act('work');
}

// What has to follow from a press or a release of the fire button, and within how long (ms), or the reticle says it
// came to nothing: only for moves whose answer cannot be read off the weapon at once. edge: 'press' | 'release'; ms
// the button was down for. Returns { t: event type, ms } or null.
const ANSWER_MS = 90, TAP_MS = 180;
export function expected(part, edge, ms) {
  const tech = part.meta.iaido && part.tech;
  if (tech && edge === 'press') return part.down(BTN.BRAKE) ? { t: 'strike', ms: ANSWER_MS } : null;
  if (tech) return ms <= TAP_MS && !part.down(BTN.BRAKE) ? { t: 'slash', ms: ANSWER_MS + tech.iaido.draw * 1000 / 60 } : null;
  if (part.thrustReady && edge === 'release') return part.down(BTN.BRAKE) ? null : { t: 'ram', ms: ANSWER_MS };
  return null;
}

// How hard the reticle jumps at one of your own effects, 0..1: all the way for a blow or a slow gun's shot, a little
// for each round of a fast one, not at all for what is not a discharge.
export function kickOf(t, part) {
  if (t === 'slash' || t === 'strike' || t === 'ram' || t === 'ignite') return 1;
  if (t !== 'shot') return 0;
  const rate = part?.gun?.rate ?? part?.meta.rate ?? 0.5;
  return rate >= 0.3 || part?.charge ? 1 : 0.45;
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
const PRESS_MS = 110;   // a click shows for at least this long, however quick
const LOCK = 0xff4a3a, STROKE_C = 0xff8a2a, GUARD_C = 0x6ad8ff;
const HOVER_PAD = 0.15;   // m: how near a mech's parts the cursor has to be to lock on
const css = (c) => '#' + c.toString(16).padStart(6, '0');

// scene: the Phaser scene. ppm: pixels per metre. pointer(): the mouse in world pixels, for this frame's camera.
// scoped(): true while scope lasers are showing (a scoped gun's muzzle line is left out then).
// update() draws the frame and returns whether there was anything to show (the scene hides the OS cursor then).
// sight(part): the path of one of your guns' rounds, as drawn (sights.js pathOf), or null.
// hidden(pid): someone else's mech under a cloak (public/js/cloakfx.js): the reticle neither locks on to it nor
// brackets it in a long gun's line of fire.
export function createCrosshair(scene, client, { ppm, depth, pointer, scoped = () => false, sight = () => null, hidden = () => false }) {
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

  // Each weapon's button, as the reticle shows it. press, work, refuse: eased 0..1; shake: 1 at a press that comes to nothing, dying away; down: when it was last pressed;
  // want: the effect a press still has to be answered by. Then what the whole reticle shares: kick, 0..1 (the last shot
  // or cut), and when the last one worth a shock ring went.
  const acts = new Map();
  let kick = 0, shockAt = -1e9, actAt = performance.now(), actMech = null;
  const onFx = (ev) => {
    if (!ev.mine || !client.mech) return;
    for (const a of acts.values()) if (a.want?.t === ev.t) a.want = null;
    const part = client.mech.parts.find((p) => acts.get(p.slotKey)?.act.held && (isAimed(p) || isBlade(p)));
    const k = kickOf(ev.t, part);
    if (!k) return;
    kick = Math.max(kick, k);
    if (k === 1) shockAt = performance.now();
  };
  client.on('fxNow', onFx);

  // One frame of the above for these weapons, in slot order; returns their states.
  function stepActs(mech, parts) {
    const now = performance.now(), dt = Math.min(0.1, (now - actAt) / 1000), ease = (r) => 1 - Math.exp(-r * dt);
    actAt = now;
    if (mech !== actMech) { acts.clear(); actMech = mech; kick = 0; shockAt = -1e9; }
    kick *= Math.exp(-11 * dt);
    return [...parts].sort((a, b) => a.index - b.index).map((part) => {
      let a = acts.get(part.slotKey);
      if (!a) acts.set(part.slotKey, a = { press: 0, work: 0, refuse: 0, shake: 0, down: -1e9, want: null, act: { held: false, mode: 'idle', k: 0 } });
      const was = a.act, act = a.act = weaponAct(part);
      // A burn spent by this press: still holding the button afterwards is not another press refused.
      if (!act.held || !was.held) a.spent = false;
      if (part.burnReady && act.mode === 'work') a.spent = true;
      if (a.spent && act.mode === 'blocked') act.mode = 'idle';
      let no = false;   // a press has just come to nothing
      if (act.held !== was.held) {
        const e = expected(part, act.held ? 'press' : 'release', now - a.down);
        if (e) a.want = { t: e.t, by: now + e.ms };
        if (act.held) { a.down = now; no = act.mode === 'blocked' || act.mode === 'reload'; }
      }
      if (a.want && now > a.want.by) { a.want = null; no = true; }
      a.shake *= Math.exp(-9 * dt);
      a.press += ((act.held || now - a.down < PRESS_MS ? 1 : 0) - a.press) * ease(act.held ? 45 : 18);
      a.work += ((act.mode === 'work' || act.mode === 'charge' ? 1 : 0) - a.work) * ease(26);
      a.refuse = act.mode === 'blocked' ? a.refuse + (1 - a.refuse) * ease(40) : a.refuse * Math.exp(-7 * dt);
      if (no) a.refuse = a.shake = 1;
      a.cool = part.cooldown ? Math.min(1, part.cooldown()) : 0;
      a.part = part;
      return a;
    });
  }
  const most = (list, key) => list.reduce((m, a) => Math.max(m, a[key]), 0);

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
    const states = stepActs(mech, [...guns, ...blades]), refuse = most(states, 'refuse'), press = most(states, 'press');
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
      const R = Math.max(s.R, len + 0.8), mx = (ox + dx * len) * ppm, my = (oy + dy * len) * ppm;
      // A scoped gun's round falls on its way: the indicator runs down its path, the pip where it is at the cursor's range.
      let path = part.meta.scope ? sight(part) : null;
      if (path?.straight) path = null;
      const there = path && along(path.free, R - len);
      const aw = there ? Math.atan2(there.y * ppm - my, there.x * ppm - mx) : a;
      const L = there ? Math.hypot(there.x * ppm - mx, there.y * ppm - my) : (R - len) * ppm;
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
      if (path && half <= 0.02) {
        if (!lasered) {
          const line = along(path.pts, R - len).upTo.map((p) => ({ x: p.x * ppm, y: p.y * ppm })), { left, right } = bandOf(line, bw);
          g.fillStyle(color, al(0.16) * dim).fillPoints([...left, ...right.slice().reverse()], true);
          g.lineStyle(1.5 * u, color, al(0.5) * dim).strokePoints(left).strokePoints(right);
          g.lineStyle(1 * u, color, al(0.3) * dim).strokePoints(line);
        }
      } else if ((!lasered && !beaming) || half > 0.02) {
        const n = half > 0.02 ? Math.max(10, Math.ceil(half * 60)) : 1, rays = wedgeRays(bw, half, n);
        const near = rays.map((r) => ({ x: sx + nx * r.oy, y: sy + ny * r.oy }));
        const far = rays.map((r, k) => cast(near[k].x, near[k].y, aw + Math.atan2(r.dy, r.dx), L));
        g.fillStyle(color, al(half > 0.02 ? 0.11 : 0.16) * dim).fillPoints([...near, ...far.slice().reverse()], true);
        g.lineStyle(1.5 * u, color, al(0.5) * dim);
        for (const k of [0, n]) g.lineBetween(near[k].x, near[k].y, far[k].x, far[k].y);
        if (half <= 0.02) { const t = cast(sx, sy, a, Math.max(0, L - 9 * u)); g.lineStyle(1 * u, color, al(0.3) * dim).lineBetween(sx, sy, t.x, t.y); }
      }

      // The pip: the far end of that at the cursor's range, bracketed by the spread.
      const span = Math.max(half, (7 * u) / L);
      g.lineStyle(6.5 * u, DARK, 0.6 * dim);
      arc(mx, my, L, aw - span, aw + span);
      g.lineStyle(3 * u, color, dim);
      arc(mx, my, L, aw - span, aw + span);
      for (const e of [aw - span, aw + span]) { const t0 = at(e, L - 6 * u), t1 = at(e, L + 6 * u); g.lineBetween(t0.x, t0.y, t1.x, t1.y); }
      const mid = at(aw, L);
      g.fillStyle(color, dim).fillCircle(mid.x, mid.y, 2.6 * u);

      if (path && showsLof(part.meta)) lineOfFire(path, R - len, u);
      count(part, st, i, guns.length, c, u);
    });

    // Blades: their reach, where the point is and where it is going; what the reticle should say about them.
    const bs = blades.length ? bladeMarks(mech, blades, core, c, cx, cy, u) : null;
    shock(c, u);
    const shake = most(states, 'shake');
    if (shake > 0.02) c.x += Math.sin(performance.now() / 17) * 4 * u * shake;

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
    // (Open, they close on the mouse as the button goes down and are thrown out by the shot.)
    const open = (4.5 - 2 * press + 6 * kick) * u;
    if (!(bs && !guns.length)) actRings(c, u, states);
    const d = open + (lock.r * 0.8 - open) * ease + Math.sin(now / 90) * 1.5 * u * ease;
    if (bs && !guns.length) {
      bladeReticle(c, u, bs, now, states);
      if (ease < 0.02) return;
    }
    const col = mix(mix(allOn ? GREEN : WHITE, LOCK, ease), RED, guns.length ? refuse : 0);
    const shapes = chevrons(X, Y, d, (5.5 + 3.5 * ease) * u, (3 + ease) * u, ease * Math.PI / 4);
    g.lineStyle(3.2 * u, DARK, 0.75);
    for (const pts of shapes) g.strokePoints(pts, true);
    g.fillStyle(col, 1);
    for (const pts of shapes) g.fillPoints(pts, true);
  }

  // What each weapon's button is doing, as a ring round the mouse: the whole of it for one weapon, the left half for
  // the first of two and the right half for the second. Nothing while the button is up and the weapon rested.
  function actRings(c, u, states) {
    const two = states.length > 1, R = (17 + 3 * kick) * u;
    states.forEach((a, i) => {
      const mid = two ? (i ? 0 : Math.PI) : -Math.PI / 2, half = two ? Math.PI / 2 - 0.22 : Math.PI;
      const ring = (w, col, alpha, k = 1) => {
        // (Filled from the bottom up in a half, clockwise from the top in a whole one.)
        const a0 = !two ? mid : i ? mid + half : mid - half, way = two && i ? -1 : 1;
        if (k > 0.005) { g.lineStyle(w * u, col, alpha); arc(c.x, c.y, R, a0, a0 + way * 2 * half * k); }
      };
      const on = Math.max(a.press, a.work, a.refuse), { mode, k } = a.act;
      if (mode === 'reload') {
        ring(6, DARK, 0.5);
        ring(3 + on, mix(BRASS, RED, a.refuse), 0.9, k);
      } else if (on > 0.03) {
        const col = mix(mix(WHITE, STROKE_C, a.work), RED, a.refuse);
        ring(7, DARK, 0.55 * on);
        if (mode === 'charge') {
          ring(3, STROKE_C, 0.3 * on);
          ring(4.5, k > 0.985 ? WHITE : STROKE_C, on, k);
        } else if (mode === 'work' && a.cool > 0.01) {   // between a slow gun's shots
          ring(3, col, 0.3 * on);
          ring(4.2, col, on, 1 - a.cool);
        } else ring(3 + 1.2 * a.work, col, on);
      } else if (a.cool > 0.01) {
        ring(5, DARK, 0.4);
        ring(2.4, BRASS, 0.8, 1 - a.cool);
      }
    });
    const on = Math.max(most(states, 'work'), most(states, 'refuse') * 0.8);
    if (on > 0.03) {
      g.fillStyle(DARK, 0.7 * on).fillCircle(c.x, c.y, 3.8 * u);
      g.fillStyle(mix(STROKE_C, RED, most(states, 'refuse')), on).fillCircle(c.x, c.y, 2.4 * u);
    }
  }

  // A heavy shot or a cut has just gone: a ring thrown off the reticle.
  function shock(c, u) {
    const t = (performance.now() - shockAt) / 260;
    if (t >= 1) return;
    const r = (14 + 22 * (1 - (1 - t) * (1 - t))) * u;
    g.lineStyle(5 * (1 - t) * u + u, DARK, 0.5 * (1 - t)).strokeCircle(c.x, c.y, r);
    g.lineStyle(3.4 * (1 - t) * u + 0.6 * u, mix(WHITE, STROKE_C, t), 1 - t).strokeCircle(c.x, c.y, r);
  }

  // Each blade's marks, and the state the reticle shows: in reach of an enemy, a power stroke, a guard, a spin.
  function bladeMarks(mech, blades, core, c, cx, cy, u) {
    const scale = mech.scale || 1, aim = Math.atan2(cy - core.y, cx - core.x), dist = Math.hypot(cx - core.x, cy - core.y);
    const out = { color: WHITE, gauge: null, spin: 0, guard: false, brake: false, aim, inReach: false, home: 0 };   // home: a sword sent to the mouse, 1 there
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
        if (part.down(BTN.BRAKE) || (cw && ccw)) { out.brake = true; out.color = GUARD_C; }
        else if (cw !== ccw) out.spin = cw ? 1 : -1;
        if (part.whirling?.()) { out.spin = 2 * part.facing(); out.brake = false; }
        // A sword being brought round to the mouse: the way still to go, along the circle its point sweeps.
        const { mode } = weaponAct(part);
        if (mode === 'work' && !part.meta.iaido && !part.burnReady) {
          const err = angleDiff(aim, v.a), R = len * ppm;
          out.home = Math.max(out.home, 1 - Math.min(1, Math.abs(err) / 0.5));
          if (Math.abs(err) > 0.06) {
            out.spin = Math.sign(err);
            g.lineStyle(7 * u, DARK, 0.4); arc(X0, Y0, R, v.a, v.a + err);
            g.lineStyle(3.5 * u, STROKE_C, 0.9); arc(X0, Y0, R, v.a, v.a + err);
          }
          diamond(X0 + Math.cos(aim) * R, Y0 + Math.sin(aim) * R, 5 * u, STROKE_C, 1);
        }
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
  // either); it turns while a spin key is down or the blade is on its way; a bar across it on guard; a clamp
  // at each side while a blade is braked; a gauge under it for how far the arm reaches, one over it for a burn or a cooldown. The fire button draws
  // it in tight round a bigger dot, and it closes to a full ring once a sword sent to the mouse is there.
  function bladeReticle(c, u, st, now, states) {
    const press = Math.max(most(states, 'press'), st.brake ? 0.7 : 0), work = most(states, 'work'), refuse = most(states, 'refuse');
    const r = (14 - 3.5 * press + 5 * kick) * u, rot = st.spin ? (now / 1000) * 8 * st.spin : Math.PI / 4;
    const half = 0.5 + 0.12 * press + (Math.PI / 4 - 0.62) * (work > 0.5 ? st.home : 0), bold = 1.6 * Math.max(press, work);
    st.color = mix(mix(st.color, STROKE_C, st.guard || st.brake ? 0 : work), RED, refuse);
    for (const [w, col, alpha] of [[(8 + bold) * u, DARK, 0.7], [(4 + bold) * u, st.color, 1]]) {
      g.lineStyle(w, col, alpha);
      for (let q = 0; q < 4; q++) { const m = rot + q * Math.PI / 2; arc(c.x, c.y, r, m - half, m + half); }
    }
    g.fillStyle(DARK, 0.7).fillCircle(c.x, c.y, (4.4 + 2 * press) * u);
    g.fillStyle(st.color, 1).fillCircle(c.x, c.y, (2.7 + 2 * press) * u);
    // A burn running down, or a cooldown filling back up.
    states.filter((a) => a.act.k > 0 || a.cool > 0.01).slice(0, 1).forEach((a) => {
      const burn = a.act.k > 0, k = burn ? a.act.k : 1 - a.cool, R = 21 * u, a0 = -Math.PI * 0.75;
      g.lineStyle(5 * u, DARK, 0.6); arc(c.x, c.y, R, a0, -Math.PI * 0.25);
      g.lineStyle(2.6 * u, burn ? STROKE_C : BRASS, 1);
      if (k > 0.01) arc(c.x, c.y, R, a0, a0 + Math.PI / 2 * k);
    });
    if (st.brake) {
      for (const [w, col, alpha] of [[8 * u, DARK, 0.7], [4.5 * u, st.color, 1]]) {
        g.lineStyle(w, col, alpha);
        for (const s of [-1, 1]) g.lineBetween(c.x + s * (r + 5.5 * u), c.y - 7 * u, c.x + s * (r + 5.5 * u), c.y + 7 * u);
      }
    }
    if (st.guard) {
      const nx = -Math.sin(st.aim), ny = Math.cos(st.aim), k = r + 7 * u;
      g.lineStyle(7.5 * u, DARK, 0.7).lineBetween(c.x - nx * k, c.y - ny * k, c.x + nx * k, c.y + ny * k);
      g.lineStyle(3.6 * u, st.color, 1).lineBetween(c.x - nx * k, c.y - ny * k, c.x + nx * k, c.y + ny * k);
    }
    if (st.gauge != null) {
      // The arm's stretch: a quarter-arc under the ring, filled from tucked (left) to full stretch (right).
      const R = 21 * u, a0 = Math.PI * 0.75, a1 = Math.PI * 0.25;   // from lower left round to lower right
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

  // Long guns: the first thing the round would meet. If it is a mech, it is marked: brackets round it, and the path
  // carried on from the pip (`d` metres down it) to where the round would strike.
  function lineOfFire(path, d, u) {
    const target = path.hit?.pid != null ? client.remote.get(path.hit.pid) : null;
    if (!target) return;
    const { upTo, short } = along(path.pts, d), hx = path.hit.x * ppm, hy = path.hit.y * ppm;
    if (!short) g.lineStyle(2 * u, LOF_RED, 0.7).strokePoints([upTo[upTo.length - 1], ...path.pts.slice(upTo.length - 1)].map((p) => ({ x: p.x * ppm, y: p.y * ppm })));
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
    destroy() { client.off('fxNow', onFx); g.destroy(); for (const l of labels) l.obj.destroy(); },
  };
}
