// What only the Reactor Hall has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   control rods   fall in turn, left to right, either side of the core; each drops off its latch and shakes first
//   the core       shoot its casing off and it runs critical for CORE_FUSE s, then throws out a ring of heat
//   electrodes     an arc jumps between two of them, into whatever is nearest the first; break either and it is over
//   accelerator    a ring over the road: what goes in comes out of the other side fast
//   fuel cask      breaks open into a slug that goes off a moment later, wherever it has been kicked to
import { defineKind, box, circle, ngon, poly } from '../kinds.js';
import { TICK_RATE } from '../constants.js';
import { ticks, loose, driveTo, smooth, fling, hurtOnce } from './partkit.js';

const WHITE = { metal: 'panel', detail: 'plate', rust: 0 }, ZINC = { metal: 'galvanised', detail: 'plain', rust: 0 };
const DARK = { metal: 'dark', detail: 'plain', rust: 0 }, LIT = { metal: 'enamel', tint: 0x46deff, detail: 'plain', rust: 0 };
const HAZARD = { metal: 'hazard', detail: 'plain', rust: 0 }, COPPER = { metal: 'copper', detail: 'plain', rust: 0 };
const HOT = { metal: 'enamel', tint: 0xff7a2a, detail: 'plain', rust: 0 }, WHITEHOT = { metal: 'enamel', tint: 0xfff0c8, detail: 'plain', rust: 0 };
const fin = (s, finish) => ({ ...s, finish });
const of = (e) => (e.mech ? e.mech.core : e);

// ---- control rods ------------------------------------------------------------------------------------------------
// s into its cycle: up until ROD_LATCH, off its latch and shaking until ROD_FALL, down in ROD_DROP, then at ROD_LIFT
// drawn up again by the end of it.
export const ROD_PERIOD = 6, ROD_LATCH = 2, ROD_FALL = 2.8, ROD_DROP = 0.26, ROD_LIFT = 4.3, ROD_SLIP = 0.6, ROD_DMG = 28;
export const rodTime = (tick, phase) => { const P = ticks(ROD_PERIOD); return ((((tick + Math.round(phase * TICK_RATE)) % P) + P) % P) / TICK_RATE; };
// how far down it hangs at s `t`, m, of a whole fall of `drop`
export const rodAt = (t, drop) => {
  if (t < ROD_LATCH) return 0;
  if (t < ROD_FALL) return ROD_SLIP * Math.min(1, (t - ROD_LATCH) / 0.15) + 0.05 * Math.sin(t * 70);
  if (t < ROD_FALL + ROD_DROP) return ROD_SLIP + (drop - ROD_SLIP) * ((t - ROD_FALL) / ROD_DROP) ** 2;
  return t < ROD_LIFT ? drop : drop * (1 - smooth((t - ROD_LIFT) / (ROD_PERIOD - ROD_LIFT)));
};
const ROD_HH = 3.75, ROD_HW = 0.5;
defineKind('reactorRod', {
  type: 'kinematic', friction: 0.4, dmg: 0,
  shapes: [box(ROD_HW, ROD_HH - 0.35, 0, -0.35), poly([[-ROD_HW, ROD_HH - 0.7], [ROD_HW, ROD_HH - 0.7], [0.28, ROD_HH], [-0.28, ROD_HH]])],
  look: [
    fin(box(0.4, ROD_HH - 0.5, 0, -0.4), ZINC), fin(box(0.5, 0.3, 0, -ROD_HH + 0.3), DARK),
    ...[-2.2, -0.7, 0.8].map((y) => fin(box(0.5, 0.16, 0, y), WHITE)), ...[-1.45, 0.05, 1.55].map((y) => fin(box(0.14, 0.42, 0, y), LIT)),
    fin(box(0.5, 0.36, 0, 2.6), HAZARD), fin(poly([[-0.5, 2.96], [0.5, 2.96], [0.28, ROD_HH], [-0.28, ROD_HH]]), DARK),
  ],
  finish: ZINC,
  glow: { color: 0x46deff, radius: 1.6, intensity: 0.35, light: false },
  tick(sim, ent) {
    const d = ent.data, t = rodTime(sim.tick + 1, d.phase), next = d.y + rodAt(t, d.drop);
    driveTo(ent.body, d.x, next);
    if (t < ROD_FALL || t > ROD_FALL + ROD_DROP + 0.5 / TICK_RATE) return;
    // what is under its tip this tick, or as far as it falls in one
    const tip = ent.body.getPosition().y + ROD_HH, end = next + ROD_HH;
    for (const e of sim.entsInRect(d.x - ROD_HW + 0.05, tip - 0.5, d.x + ROD_HW - 0.05, end + 0.25)) {
      if (!loose(e)) continue;
      const p = of(e).body.getPosition();
      if (!hurtOnce(sim, ent, e, { dmg: ROD_DMG, prop: 120, every: 1, x: p.x, y: Math.min(p.y, end) }) && e.mech) continue;
      if (!of(e).gone) fling(of(e), (p.x < d.x ? -1 : 1) * 9, 8);
    }
    if (t >= ROD_FALL + ROD_DROP - 0.5 / TICK_RATE) sim.emit({ t: 'clang', x: d.x, y: end, f: 30 });
  },
});

// ---- the core ----------------------------------------------------------------------------------------------------
// Three kinds, one after the other in the same place: cased (it has hp), critical, and spent until a new casing closes.
// Nothing sets it off but somebody's fire, and the ring is theirs: damage and kills are credited to them.
export const CORE_HP = 90, CORE_FUSE = 3, CORE_RING = 8.8, CORE_SWEEP = 0.5, CORE_REST = 12, CORE_DMG = 38;
const CORE_R = 3.4;
const neck = [fin(box(0.8, 0.8, 0, -3.7), ZINC), fin(box(1.15, 0.2, 0, -4.3), DARK), fin(box(1, 0.14, 0, -3.55), WHITE)];
// eight plates round the core, with a gap between each and the next that its light comes out of
const plate = (n, r0, r1, finish, half = 0.33) => {
  const a = (n / 8) * Math.PI * 2 + Math.PI / 8, p = (r, b) => [Math.cos(a + b) * r, Math.sin(a + b) * r];
  return fin(poly([p(r0, -half), p(r1, -half), p(r1, half), p(r0, half)]), finish);
};
const plates = (r0, r1, finish, half) => Array.from({ length: 8 }, (_, n) => plate(n, r0, r1, finish, half));
defineKind('reactorCore', {
  type: 'static', hp: CORE_HP, friction: 0.4, restitution: 0.1,
  shapes: [ngon(8, CORE_R, 0, 0, Math.PI / 8), box(0.8, 0.8, 0, -3.7)],
  look: [...neck, fin(circle(3.05), LIT), ...plates(1.9, CORE_R, WHITE), ...plates(2.65, 2.9, DARK, 0.22), ...plates(1.5, 1.75, ZINC, 0.3), fin(circle(1.3), DARK), fin(circle(1.05), LIT)],
  finish: WHITE,
  glow: { color: 0x46deff, radius: 9, intensity: 0.8 },
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition();
    sim.spawn('reactorCoreHot', { x: p.x, y: p.y, data: { t0: sim.tick, by: killerPid || 0 } });
    sim.emit({ t: 'biome', b: 'reactor', k: 'critical', x: p.x, y: p.y, dur: CORE_FUSE, r: CORE_RING });
  },
});
defineKind('reactorCoreHot', {
  type: 'static', friction: 0.4,
  shapes: [circle(2.3), box(0.8, 0.8, 0, -3.7)],
  look: [...neck, ...plates(1.9, 2.3, DARK, 0.24), fin(circle(1.95), HOT), fin(circle(1.2), WHITEHOT)],
  finish: HOT,
  glow: { color: 0xff6a24, radius: 14, intensity: 1.5 },
  tick(sim, ent) {
    const d = ent.data, t = (sim.tick - d.t0) / TICK_RATE - CORE_FUSE, p = ent.body.getPosition();
    if (t < 0) return;
    if (!d.hit) { d.hit = new Set(); sim.emit({ t: 'biome', b: 'reactor', k: 'vent', x: p.x, y: p.y, dur: CORE_SWEEP, r: CORE_RING }); sim.emit({ t: 'clang', x: p.x, y: p.y, f: 90 }); }
    const r = 2.3 + (CORE_RING - 2.3) * Math.min(1, t / CORE_SWEEP);
    for (const e of sim.entsInCircle(p.x, p.y, r)) {
      const m = of(e), q = m.body.getPosition(), dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1;
      if (d.hit.has(m) || l > r || !loose(e) || (e.mech && e !== m)) continue;
      d.hit.add(m);
      if (sim.blastCover(p.x, p.y, e) < 0.3) continue;   // a wall between is a wall; so is a blade held up
      const was = sim.elem;
      sim.elem = 'fire';
      if (e.mech || e.hp != null) sim.damage(m, e.mech ? CORE_DMG : 60, d.by, 'energy', q.x, q.y);
      sim.elem = was;
      if (!m.gone) fling(m, (dx / l) * 14, (dy / l) * 14);
    }
    if (t < CORE_SWEEP) return;
    sim.spawn('reactorCoreSpent', { x: p.x, y: p.y, data: { t0: sim.tick } });
    sim.despawn(ent);
  },
});
defineKind('reactorCoreSpent', {
  type: 'static', friction: 0.4,
  shapes: [circle(2.3), box(0.8, 0.8, 0, -3.7)],
  look: [...neck, ...plates(1.9, 2.3, DARK, 0.24), fin(circle(1.95), ZINC), fin(circle(1.2), DARK)],
  finish: DARK,
  tick(sim, ent) {
    if (sim.tick - ent.data.t0 < ticks(CORE_REST)) return;
    const p = ent.body.getPosition();
    if (sim.entsInCircle(p.x, p.y, CORE_R).some(loose)) return;   // nobody is shut inside the new casing
    sim.spawn('reactorCore', { x: p.x, y: p.y });
    sim.despawn(ent);
  },
});

// ---- electrodes --------------------------------------------------------------------------------------------------
// The arc strikes at the end of each cycle, after ARC_CHARGE s of sparks climbing the two terminals. It goes to ground in
// the first thing it meets, so a crate (or a mech) in the gap shelters whatever is behind it.
export const ARC_PERIOD = 3.6, ARC_CHARGE = 1, ARC_STRIKE = 0.35, ARC_DMG = 20, ARC_REACH = 0.9, ARC_TIP = 1.6;
export const arcTime = (tick, phase) => { const P = ticks(ARC_PERIOD); return ((((tick + Math.round(phase * TICK_RATE)) % P) + P) % P) / TICK_RATE; };
// The light of it, as things of their own (as a laser's beam is), so it is there to be seen on any graphics setting: a
// ball of sparks on each terminal while it charges, and the arc, a metre long and spawned at a scale of its length.
const light = { sensor: true, mask: 0, dmg: 0, fx: true, friction: 0 };
defineKind('reactorCharge', {
  ...light, type: 'static', ttl: ARC_CHARGE,
  shapes: [circle(0.3)],
  look: [fin(ngon(8, 0.52), { metal: 'enamel', tint: 0x5f8cff, detail: 'plain', rust: 0 }), fin(circle(0.3), { metal: 'enamel', tint: 0xf2f7ff, detail: 'plain', rust: 0 })],
  finish: LIT,
  glow: { color: 0x9fc4ff, radius: 3.2, intensity: 1.1 },
});
const ZIG = [0, 0.045, -0.035, 0.03, -0.05, 0.04, -0.025, 0];
defineKind('reactorBolt', {
  ...light, type: 'static', ttl: ARC_STRIKE,
  shapes: [box(0.5, 0.02, 0.5, 0)],
  look: ZIG.slice(1).map((y, i) => fin(poly([[i / 7, ZIG[i] - 0.014], [(i + 1) / 7, y - 0.014], [(i + 1) / 7, y + 0.014], [i / 7, ZIG[i] + 0.014]]), { metal: 'enamel', tint: 0xdfeaff, detail: 'plain', rust: 0 })),
  finish: LIT,
  glow: { color: 0x9fc4ff, radius: 4, intensity: 1.3, light: false },
});
defineKind('reactorElectrode', {
  type: 'static', hp: 60, friction: 0.4,
  // it points along +x, away from what it is bolted to
  shapes: [box(0.16, 0.74, 0.16, 0), box(0.55, 0.34, 0.8, 0), circle(0.4, ARC_TIP - 0.3, 0)],
  look: [
    fin(box(0.45, 0.16, 0.75, 0), DARK), fin(box(0.16, 0.74, 0.16, 0), ZINC), fin(box(0.07, 0.52, 0.46, 0), WHITE), fin(box(0.07, 0.43, 0.7, 0), WHITE), fin(box(0.07, 0.34, 0.94, 0), WHITE),
    fin(circle(0.4, ARC_TIP - 0.3, 0), COPPER), fin(circle(0.17, ARC_TIP - 0.16, 0), LIT),
  ],
  finish: ZINC,
  glow: { color: 0x8fb8ff, radius: 1.5, intensity: 0.5, light: false },
  tick(sim, ent) {
    const d = ent.data;
    if (!d.mate || d.mate.gone) return;
    const t = arcTime(sim.tick, d.phase), n = Math.round((t - ARC_PERIOD + ARC_STRIKE) * TICK_RATE);
    if (Math.round((t - ARC_PERIOD + ARC_CHARGE) * TICK_RATE) === 0) for (const [x, y] of [[d.x, d.y], [d.x2, d.y2]]) sim.spawn('reactorCharge', { x, y });
    if (n < 0) return;
    const ux = (d.x2 - d.x) / d.len, uy = (d.y2 - d.y) / d.len, pad = ARC_REACH;
    const along = (q) => (q.x - d.x) * ux + (q.y - d.y) * uy, off = (q) => (q.y - d.y) * ux - (q.x - d.x) * uy;
    let best = null, at = d.len;
    for (const e of sim.entsInRect(Math.min(d.x, d.x2) - pad, Math.min(d.y, d.y2) - pad, Math.max(d.x, d.x2) + pad, Math.max(d.y, d.y2) + pad)) {
      if (!loose(e)) continue;
      const q = e.body.getPosition(), s = along(q);
      if (s > 0 && s < at && Math.abs(off(q)) <= pad) { best = e; at = s; }
    }
    const q = best?.body.getPosition();
    if (n % 5 === 0) sim.emit({ t: 'biome', b: 'reactor', k: 'arc', x: d.x, y: d.y, x2: q ? q.x : d.x2, y2: q ? q.y : d.y2, first: n === 0 ? 1 : 0 });
    if (n === 0) sim.spawn('reactorBolt', { x: d.x, y: d.y, angle: Math.atan2((q ? q.y : d.y2) - d.y, (q ? q.x : d.x2) - d.x), scale: Math.max(0.5, Math.hypot((q ? q.x : d.x2) - d.x, (q ? q.y : d.y2) - d.y)) });
    if (!best) return;
    const side = off(of(best).body.getPosition()) < 0 ? -1 : 1;
    if (hurtOnce(sim, ent, best, { dmg: ARC_DMG, prop: 30, every: 1, type: 'energy', elem: 'shock', x: q.x, y: q.y }) && !best.gone) fling(of(best), -uy * side * 8, ux * side * 8);
  },
});

// ---- the accelerator ---------------------------------------------------------------------------------------------
// It stands round the road and is nothing to walk into: anything loose that goes through its middle leaves the way it was
// going at RING_SPEED. A crate pushed through it is a shot.
export const RING_SPEED = 24, RING_REST = 0.7;
const ringLook = () => {
  // a ring seen nearly edge on: an ellipse of coils, the far half narrower and darker than the near one
  const out = [], RX = 1.25, RY = 3.6, n = 16;
  for (const near of [false, true]) for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 0.9) / n) * Math.PI * 2, m = (a + b) / 2;
    if (Math.cos(m) > 0 !== near) continue;
    const w = near ? 0.62 : 0.4, p = (t, k) => [Math.cos(t) * (RX - k * 0.55), Math.sin(t) * (RY - k)];
    out.push(fin(poly([p(a, 0), p(b, 0), p(b, w), p(a, w)]), !near ? DARK : i % 2 ? WHITE : COPPER));
  }
  return [...out, fin(box(1.2, 0.14, 0, RY), ZINC)];
};
defineKind('reactorRing', {
  type: 'static', sensor: true,
  shapes: [box(0.85, 0.2, 0, 3.45), box(0.85, 0.2, 0, -3.45)],
  look: ringLook(),
  finish: WHITE,
  glow: { color: 0x46deff, radius: 4, intensity: 0.4, light: false },
  tick(sim, ent) {
    const p = ent.body.getPosition(), cd = ent.data.cd ||= new Map();
    for (const e of sim.entsInRect(p.x - 0.5, p.y - 3.5, p.x + 0.5, p.y + 3.5)) {
      const m = of(e);
      if (!loose(e) || cd.get(m.id) > sim.tick) continue;
      const v = m.body.getLinearVelocity();
      if (Math.abs(m.body.getPosition().x - p.x) > 0.7 || Math.abs(v.x) < 1 || Math.abs(v.x) >= RING_SPEED) continue;
      if (cd.size > 40) for (const [id, t] of cd) if (t <= sim.tick) cd.delete(id);
      cd.set(m.id, sim.tick + ticks(RING_REST));
      const dir = Math.sign(v.x);
      fling(m, dir * RING_SPEED, v.y * 0.4 - 1.5);
      sim.emit({ t: 'biome', b: 'reactor', k: 'ring', x: p.x, y: p.y, at: m.body.getPosition().y, dir });
    }
  },
});

// ---- fuel casks --------------------------------------------------------------------------------------------------
export const SLUG_FUSE = 1.4, SLUG_R = 4.5, SLUG_DMG = 30;
defineKind('reactorSlug', {
  ttl: SLUG_FUSE, density: 2.4, friction: 0.5, restitution: 0.35, dmg: 0.2,
  shapes: [ngon(8, 0.3)],
  look: [fin(ngon(8, 0.3), HOT), fin(circle(0.17), WHITEHOT)],
  finish: HOT,
  glow: { color: 0xff6a24, radius: 4.5, intensity: 1.2 },
  expire(sim, ent) {
    const p = ent.body.getPosition(), was = sim.elem;
    sim.elem = 'fire';
    sim.explode(p.x, p.y, SLUG_R, SLUG_DMG, 14, ent.data.by || 0);
    sim.elem = was;
  },
});
defineKind('reactorCask', {
  hp: 35, density: 1, friction: 0.6, restitution: 0.1,
  shapes: [poly([[-0.4, -0.7], [0.4, -0.7], [0.5, -0.55], [0.5, 0.55], [0.4, 0.7], [-0.4, 0.7], [-0.5, 0.55], [-0.5, -0.55]])],
  look: [
    fin(box(0.42, 0.62), WHITE), fin(box(0.5, 0.12, 0, -0.5), ZINC), fin(box(0.5, 0.12, 0, 0.5), ZINC), fin(box(0.28, 0.1, 0, -0.66), DARK), fin(box(0.28, 0.1, 0, 0.66), DARK),
    fin(box(0.15, 0.27), DARK), fin(box(0.09, 0.22), LIT),
  ],
  finish: WHITE,
  glow: { color: 0x46deff, radius: 1.6, intensity: 0.5, light: false },
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition(), v = ent.body.getLinearVelocity(), by = killerPid || sim.creditOf(ent);
    sim.spawn('reactorSlug', { x: p.x, y: p.y, vx: v.x, vy: v.y, w: 4, owner: by, data: { by } });
  },
});

export const makers = {
  // y: the top of its socket; drop: how far it comes down
  reactorRod: (sim, f) => { const y = f.y + ROD_HH; return [sim.spawn('reactorRod', { x: f.x, y: y + rodAt(rodTime(sim.tick, f.phase), f.drop), data: { x: f.x, y, drop: f.drop, phase: f.phase } })]; },
  reactorCore: (sim, f) => [sim.spawn('reactorCore', { x: f.x, y: f.y })],
  // from (x, y) to (x2, y2): the faces the two are bolted to
  reactorArc: (sim, f) => {
    const a = Math.atan2(f.y2 - f.y, f.x2 - f.x), ux = Math.cos(a), uy = Math.sin(a), len = Math.hypot(f.x2 - f.x, f.y2 - f.y) - 2 * ARC_TIP;
    const tip = { x: f.x + ux * ARC_TIP, y: f.y + uy * ARC_TIP, x2: f.x2 - ux * ARC_TIP, y2: f.y2 - uy * ARC_TIP };
    const mate = sim.spawn('reactorElectrode', { x: f.x2, y: f.y2, angle: a + Math.PI });
    return [sim.spawn('reactorElectrode', { x: f.x, y: f.y, angle: a, data: { mate, phase: f.phase, len, ...tip } }), mate];
  },
  reactorRing: (sim, f) => [sim.spawn('reactorRing', { x: f.x, y: f.y })],
};
export const props = ['reactorCask'];
