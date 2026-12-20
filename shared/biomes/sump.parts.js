// What only The Sump has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim. sumpFeatures() (shared/biomes/sump.js) says where they go.
//   outfall   a pipe mouth in a wall. It dribbles and rumbles, then gushes and washes whatever is in front of it away.
//             A round or a knock on the pipe sets it off early, and what it then washes to its death is the shooter's.
//   impeller  a drowned pump with its guard torn off: it draws in what is in the water near it and chews it. It stops to
//             clear itself every cycle, and a loose thing fed to it jams it.
//   cable     a live cable hanging from a switch box into standing water: it spits, and then shocks all that is in the
//             pool, over and over. Break the box and the pool is dead water.
//   raft      planks on drums: it floats, rides, and keeps your feet out of a live pool. Drums float loose beside it.
// The water does no harm. What is drawn beyond the kinds is in public/js/render/biomes/sump.js, told by sim.emit.
import { Vec2 } from 'planck';
import { defineKind, box, circle, poly, ngon } from '../kinds.js';
import { DT, TICK_RATE } from '../constants.js';
import { ticks, loose, touching, hurtOnce, fling } from './partkit.js';

const r1 = (v) => Math.round(v * 10) / 10;
const tell = (sim, k, o) => sim.emit({ t: 'biome', b: 'sump', k, ...o });
const wetAt = (sim, x, y) => !!sim.map.liquids?.some((l) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1);
const GREEN = { metal: 'painted', tint: 0x3f6f58, detail: 'plate', rust: 0.55 }, IRON = { metal: 'tungsten', detail: 'plate', rust: 0.6 };
const COPPER = { metal: 'copper', detail: 'plain', rust: 0.2 }, RUBBER = { metal: 'silicone', detail: 'plain', rust: 0.1 }, BLACK = { metal: 'dark', detail: 'plain', rust: 0.7 };
const arcPiece = (r0, r1_, a0, a1, extra) => poly([[r0, a0], [r1_, a0], [r1_, (a0 + a1) / 2], [r1_, a1], [r0, a1]].map(([r, a]) => [r * Math.cos(a), r * Math.sin(a)]), extra);

// ---- the outfall -----------------------------------------------------------------------------------------------
// Faces +x; the body's origin is the middle of its mouth's back, in the wall's face.
// data: { dir (-1 | 1), period (s), phase (s), reach (m) }
export const GUSH = { dribble: 1.1, gush: 1.6, speed: 17, reach: 11, half: 1.35, early: 0.45 };
defineKind('sumpOutfall', {
  type: 'static', friction: 0.5,
  shapes: [box(0.62, 1.12, 0.6, 0)],
  look: [
    poly([[0, -1.02], [1.05, -1.02], [1.05, 1.02], [0, 1.02]], { finish: GREEN }),
    box(0.16, 1.32, 0.16, 0, 0, { finish: IRON }), box(0.14, 1.22, 1.16, 0, 0, { finish: IRON }),
    // the bolts of its wall flange, the dark of its throat, and a hinged flap held up over the mouth
    ...[-1.1, -0.55, 0.55, 1.1].map((y) => circle(0.1, 0.16, y, { finish: { metal: 'brass', detail: 'plain', rust: 0.6 } })),
    box(0.05, 0.86, 1.27, 0, 0, { finish: BLACK }),
    poly([[1.1, -1.32], [1.75, -1.5], [1.82, -1.34], [1.2, -1.08]], { finish: IRON }),
  ],
  finish: GREEN,
  // A round, a blade or a body knocks its valve: it lets go early, and the one who did it answers for where it sends you.
  hit(sim, ent, other) {
    const d = ent.data, now = sim.tick;
    if (!other || d.end > now || d.go > now && d.go - now <= ticks(GUSH.early) || (d.rest || 0) > now) return;
    const by = sim.creditOf(other);
    if (other.kind.cat !== 'proj' && !(other.kind.cat === 'part' && Math.hypot(other.body.getLinearVelocity().x, other.body.getLinearVelocity().y) > 6)) return;
    d.go = now + ticks(GUSH.early); d.by = by || 0;
    const p = ent.body.getPosition();
    tell(sim, 'dribble', { x: r1(p.x + d.dir * 1.3), y: r1(p.y), d: d.dir, s: GUSH.early, hit: 1 });
  },
  tick(sim, ent) {
    const d = ent.data, now = sim.tick, P = ticks(d.period || 7), p = ent.body.getPosition(), mx = p.x + d.dir * 1.3;
    if (d.go == null) d.go = now + P - Math.round((d.phase || 0) * TICK_RATE) % P + ticks(GUSH.dribble);
    if (now === d.go - ticks(GUSH.dribble)) tell(sim, 'dribble', { x: r1(mx), y: r1(p.y), d: d.dir, s: GUSH.dribble });
    if (now === d.go) {
      const wall = sim.raycast(mx, p.y, mx + d.dir * GUSH.reach, p.y, (e) => e.isGround);
      d.len = wall ? Math.max(1.5, Math.abs(wall.x - mx)) : GUSH.reach;
      d.end = now + ticks(GUSH.gush);
      tell(sim, 'gush', { x: r1(mx), y: r1(p.y), d: d.dir, len: r1(d.len), s: GUSH.gush });
    }
    if (!(d.end > now)) { if (d.end === now) { d.go = now + P; d.rest = now + ticks(1.5); d.by = 0; } return; }
    const x0 = Math.min(mx, mx + d.dir * d.len), x1 = Math.max(mx, mx + d.dir * d.len), y0 = p.y - GUSH.half, y1 = p.y + GUSH.half;
    for (const e of sim.entsInRect(x0, y0, x1, y1)) {
      if (!loose(e)) continue;
      const c = e.body.getWorldCenter();
      if (c.x < x0 || c.x > x1 || c.y < y0 - 0.4 || c.y > y1 + 0.4) continue;
      const v = e.body.getLinearVelocity(), want = GUSH.speed * (1 - 0.4 * Math.abs(c.x - mx) / GUSH.reach), lag = want - v.x * d.dir;
      if (lag > 0) e.body.setLinearVelocity(Vec2(v.x + d.dir * lag * 0.2, v.y * 0.97));
      e.body.setAwake(true);
      if (!d.by) continue;
      if (e.mech) { if (d.by !== e.mech.pid) { e.mech.lastHitBy = d.by; e.mech.lastHitTick = now; } } else { e.owner = d.by; e.ownerTick = now; }
    }
  },
});

// ---- the drowned pump --------------------------------------------------------------------------------------------
// The casing is only to look at (what is left of it: a volute with its guard gone); the rotor is what bites.
const V = 1.95;
defineKind('sumpCasing', {
  type: 'static', sensor: true, mask: 0,
  shapes: [box(1.9, 0.2, 0, 2.02)],
  look: [
    box(1.9, 0.2, 0, 2.02, 0, { finish: BLACK }), box(0.3, 0.45, -1.35, 1.6, 0, { finish: IRON }), box(0.3, 0.45, 1.35, 1.6, 0, { finish: IRON }),
    ...[0, 1, 2, 3, 4, 5].map((i) => arcPiece(1.62, V, 0.12 + i * 0.6, 0.12 + (i + 1) * 0.6, { finish: GREEN })),
    // the stump of its riser, and two bars of the guard, bent
    poly([[1.35, -1.35], [1.75, -1.0], [2.2, -1.75], [1.75, -2.1]], { finish: GREEN }), box(0.1, 0.36, 1.98, -1.92, 0.86, { finish: IRON }),
    poly([[-1.75, -0.95], [-1.6, -0.98], [-1.15, -1.95], [-1.3, -2.02]], { finish: IRON }), poly([[-0.75, -1.8], [-0.6, -1.75], [0.1, -2.15], [0.02, -2.25]], { finish: IRON }),
  ],
  finish: GREEN,
});
export const PUMP = { off: 2.6, spin: 1.2, on: 5, jam: 3.5, w: 11, r: 1.5, draw: 7.5, dmg: 15, prop: 60, kick: 11, cough: 1.2 };
const blade = (a) => {
  const c = Math.cos(a), s = Math.sin(a), at = ([x, y]) => [x * c - y * s, x * s + y * c];
  return [poly([[0.3, -0.16], [1.1, -0.3], [PUMP.r, 0.06], [1.0, 0.2], [0.3, 0.2]].map(at), { finish: IRON }), poly([[1.02, -0.3], [1.2, -0.34], [PUMP.r + 0.04, 0.08], [1.36, 0.1]].map(at), { finish: { metal: 'steel', detail: 'blade', rust: 0 } })];
};
const blades = [0, 1, 2, 3, 4].map((i) => blade((i / 5) * Math.PI * 2));
defineKind('sumpRotor', {
  type: 'kinematic', friction: 0.4, dmg: 0,
  shapes: [circle(0.45), ...blades.map(([b]) => b)],
  look: [...blades.flat(), circle(0.46, 0, 0, { finish: { metal: 'brass', detail: 'dome', rust: 0.45 } }), ngon(6, 0.18, 0, 0, 0, { finish: BLACK })],
  finish: IRON,
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), total = PUMP.off + PUMP.spin + PUMP.on;
    if (d.jam > sim.tick) { ent.body.setAngularVelocity(Math.sin(sim.tick * 1.7) * 0.8); return; }   // it shudders on what it has in its teeth
    if (d.jam) { d.t0 = sim.tick - ticks(PUMP.off); d.jam = 0; }                                      // free again: it winds up from nothing
    const T = ticks(total), at = (sim.tick - (d.t0 ?? 0) + (d.t0 == null ? Math.round((d.phase || 0) * TICK_RATE) : 0) + T) % T, u = at / TICK_RATE;   // (whole ticks: its warning must never fall between two)
    const go = u < PUMP.off ? Math.max(0, 1 - u / 0.6) : u < PUMP.off + PUMP.spin ? ((u - PUMP.off) / PUMP.spin) ** 2 : 1;
    ent.body.setAngularVelocity(PUMP.w * go);
    if (at === ticks(PUMP.off)) tell(sim, 'pump', { x: r1(p.x), y: r1(p.y), s: PUMP.spin, on: PUMP.on });
    if (u < PUMP.off || d.full > sim.tick) return;   // (a mouthful of hull, and it coughs: no pull and no bite for a moment)
    // what it draws: things in the same water, with nothing but water between
    for (const e of sim.entsInRect(p.x - PUMP.draw, p.y - PUMP.draw, p.x + PUMP.draw, p.y + PUMP.draw)) {
      if (!loose(e)) continue;
      const c = e.body.getWorldCenter(), dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy);
      if (l > PUMP.draw || l < 0.5 || !wetAt(sim, c.x, c.y)) continue;
      if (l > 2 && sim.raycast(c.x, c.y, p.x, p.y, (q) => q.isGround)) continue;
      const v = e.body.getLinearVelocity(), lag = Math.max(0, Math.min(1.5, 1 - (v.x * dx + v.y * dy) / l / 8)), f = go * lag * (16 + 12 * (1 - l / PUMP.draw)) * DT / l;
      e.body.setLinearVelocity(Vec2(v.x + dx * f, v.y + dy * f));
      e.body.setAwake(true);
    }
    if (go < 1) return;
    for (const [e] of touching(ent)) {
      if (!loose(e)) continue;
      const c = e.body.getPosition();
      if (e.mech) {
        if (!hurtOnce(sim, ent, e, { dmg: PUMP.dmg, every: 0.5, x: (c.x + p.x) / 2, y: (c.y + p.y) / 2 }) || e.gone) continue;
        const l = Math.hypot(c.x - p.x, c.y - p.y) || 1;
        fling(e, ((c.x - p.x) / l) * PUMP.kick, ((c.y - p.y) / l) * PUMP.kick);
        d.full = sim.tick + ticks(PUMP.cough);
        tell(sim, 'bite', { x: r1(p.x), y: r1(p.y) });
      } else if (e.hp != null) {
        sim.damage(e, PUMP.prop, 0, 'kinetic', c.x, c.y);
        d.jam = sim.tick + ticks(PUMP.jam);
        sim.emit({ t: 'clang', x: p.x, y: p.y, f: 60 });
        tell(sim, 'jam', { x: r1(p.x), y: r1(p.y), s: PUMP.jam });
        return;
      }
    }
  },
});

// ---- the live cable ----------------------------------------------------------------------------------------------
// The box is the thing to shoot; the cable hangs from it in lengths of a metre and a half, the last one frayed and in
// the water. data: { zone: [x0, y0, x1, y1] the pool, tip: [x, y], run: [the lengths], phase (s) }
export const LIVE = { period: 3.4, tell: 0.75, dmg: 16, prop: 8 };
const CABLE = { metal: 'silicone', tint: 0x23262c, detail: 'plain', rust: 0.1 };
defineKind('sumpCable', {
  type: 'static', sensor: true, mask: 0,
  shapes: [box(0.1, 0.75)],
  look: [poly([[-0.1, -0.78], [0.1, -0.78], [0.24, -0.25], [0.04, -0.25]]), poly([[0.04, -0.27], [0.24, -0.27], [0.1, 0.27], [-0.1, 0.27]]), poly([[-0.1, 0.25], [0.1, 0.25], [0.1, 0.78], [-0.1, 0.78]]), box(0.16, 0.07, 0, -0.7, 0, { finish: IRON })],
  finish: CABLE,
});
defineKind('sumpCableEnd', {
  type: 'static', sensor: true, mask: 0,
  shapes: [box(0.1, 0.75)],
  look: [poly([[-0.1, -0.78], [0.1, -0.78], [0.3, 0.05], [0.1, 0.1]]), poly([[0.1, 0.08], [0.3, 0.03], [0.22, 0.45], [0.06, 0.45]]),
    poly([[0.07, 0.42], [0.12, 0.42], [-0.06, 0.86], [-0.12, 0.84]], { finish: COPPER }), poly([[0.12, 0.42], [0.17, 0.42], [0.16, 0.95], [0.1, 0.95]], { finish: COPPER }), poly([[0.16, 0.42], [0.21, 0.42], [0.4, 0.8], [0.35, 0.84]], { finish: COPPER })],
  finish: CABLE,
  glow: { color: 0x7fd8ff, radius: 1.8, intensity: 0.7, light: false },
});
defineKind('sumpBox', {
  elem: 'shock', type: 'static', hp: 45, friction: 0.5,
  shapes: [box(0.62, 0.6)],
  look: [
    box(0.1, 0.2, -0.36, -0.68, 0, { finish: IRON }), box(0.1, 0.2, 0.36, -0.68, 0, { finish: IRON }),
    box(0.62, 0.56, 0, 0, 0, { finish: { metal: 'painted', tint: 0xc8a02a, detail: 'plate', rust: 0.5 } }), box(0.46, 0.4, 0, 0, 0, { finish: { metal: 'dark', detail: 'plain', rust: 0.3 } }),
    poly([[0.08, -0.32], [-0.18, 0.04], [-0.02, 0.04], [-0.1, 0.32], [0.2, -0.06], [0.02, -0.06]].slice(0, 3), { finish: { metal: 'enamel', tint: 0xffd23a, detail: 'plain', rust: 0 } }),
    poly([[0.02, -0.06], [0.2, -0.06], [-0.1, 0.32]], { finish: { metal: 'enamel', tint: 0xffd23a, detail: 'plain', rust: 0 } }),
    box(0.16, 0.12, 0, 0.62, 0, { finish: RUBBER }),
  ],
  finish: { metal: 'painted', tint: 0xc8a02a, detail: 'plate', rust: 0.5 },
  glow: { color: 0x7fd8ff, radius: 2.2, intensity: 0.6 },
  tick(sim, ent) {
    const d = ent.data, P = ticks(LIVE.period), t = (sim.tick + Math.round((d.phase || 0) * TICK_RATE)) % P, [zx0, zy0, zx1, zy1] = d.zone, [x, y] = d.tip;
    if (t === P - ticks(LIVE.tell)) {
      sim.emit({ t: 'spark', x, y, c: 0x9fe4ff, e: 'plasma' });
      tell(sim, 'spit', { x: r1(x), y: r1(y), s: LIVE.tell, z: d.zone.map(r1) });
    }
    if (t) return;
    const p = ent.body.getPosition();
    sim.emit({ t: 'ballZap', x: p.x, y: p.y + 0.7, x2: x, y2: y });
    tell(sim, 'shock', { x: r1(x), y: r1(y), z: d.zone.map(r1) });
    for (const e of sim.entsInRect(zx0, zy0, zx1, zy1)) {
      if (!loose(e)) continue;
      // (in the water: a hull, a wheel or a foot of it, not a thing riding over it)
      const c = e.body.getWorldCenter();
      if (c.x < zx0 || c.x > zx1 || c.y < zy0 || c.y > zy1 || !wetAt(sim, c.x, c.y)) continue;
      hurtOnce(sim, ent, e, { dmg: LIVE.dmg, prop: LIVE.prop, every: 1, type: 'energy', elem: 'shock', x: c.x, y: c.y });
    }
  },
  death(sim, ent) {
    const [x, y] = ent.data.tip;
    for (const c of ent.data.run || []) sim.despawn(c);
    tell(sim, 'dead', { x: r1(x), y: r1(y) });
  },
});

// ---- what floats ---------------------------------------------------------------------------------------------------
const DRUM = { metal: 'painted', tint: 0x2f5f86, detail: 'plate', rust: 0.5 }, HOOP = { metal: 'steel', detail: 'plain', rust: 0.6 };
defineKind('sumpDrum', {
  hp: 55, density: 0.35, friction: 0.5, restitution: 0.15, angularDamping: 0.4,
  shapes: [box(0.46, 0.64)],
  look: [box(0.44, 0.62, 0, 0, 0, { finish: DRUM }), box(0.49, 0.06, 0, -0.6, 0, { finish: HOOP }), box(0.49, 0.06, 0, 0.6, 0, { finish: HOOP }), box(0.48, 0.05, 0, -0.2, 0, { finish: HOOP }), box(0.48, 0.05, 0, 0.2, 0, { finish: HOOP }), circle(0.08, 0.2, -0.4, { finish: BLACK })],
  finish: DRUM,
});
const PLANK = { metal: 'wood', detail: 'plain', rust: 0.5 };
defineKind('sumpRaft', {
  hp: 150, density: 0.2, friction: 0.9, restitution: 0.05, angularDamping: 2, flammable: true, sound: 'wood',
  shapes: [box(2.15, 0.16, 0, -0.42), box(0.55, 0.42, -1.4, 0.14), box(0.55, 0.42, 0, 0.14), box(0.55, 0.42, 1.4, 0.14)],
  look: [
    ...[-1.4, 0, 1.4].flatMap((x) => [box(0.56, 0.41, x, 0.14, 0, { finish: DRUM }), box(0.05, 0.43, x - 0.5, 0.14, 0, { finish: HOOP }), box(0.05, 0.43, x + 0.5, 0.14, 0, { finish: HOOP }), box(0.05, 0.43, x, 0.14, 0, { finish: HOOP })]),
    box(2.18, 0.1, 0, -0.48, 0, { finish: PLANK }), box(1.95, 0.07, 0, -0.32, 0, { finish: { metal: 'wood', detail: 'plain', rust: 0.8 } }), box(0.07, 0.2, -0.7, -0.4, 0, { finish: CABLE }), box(0.07, 0.2, 0.7, -0.4, 0, { finish: CABLE }),
  ],
  finish: PLANK,
  // it rides level: three drums abreast want their own depth of water
  tick(sim, ent) {
    const b = ent.body, c = b.getWorldCenter();
    if (!b.isAwake() || !wetAt(sim, c.x, c.y + 0.4)) return;
    const a = Math.atan2(Math.sin(b.getAngle()), Math.cos(b.getAngle()));
    b.setAngularVelocity(b.getAngularVelocity() * 0.96 - a * 9 * DT);
  },
});

export const makers = {
  sumpOutfall: (sim, f) => [sim.spawn('sumpOutfall', { x: f.x, y: f.y, angle: f.dir < 0 ? Math.PI : 0, data: { dir: f.dir, period: f.period, phase: f.phase } })],
  sumpPump: (sim, f) => [sim.spawn('sumpCasing', { x: f.x, y: f.y }), sim.spawn('sumpRotor', { x: f.x, y: f.y, data: { phase: f.phase } })],
  // (x, y): the ceiling the box is bolted to; h: from there to the water
  sumpLive: (sim, f) => {
    const n = Math.max(1, Math.round((f.h - 1.2) / 1.5)), step = (f.h + 0.45 - 1.2) / n, run = [];
    for (let i = 0; i < n; i++) run.push(sim.spawn(i === n - 1 ? 'sumpCableEnd' : 'sumpCable', { x: f.x, y: f.y + 1.2 + step * (i + 0.5), scale: step / 1.5 }));
    return [sim.spawn('sumpBox', { x: f.x, y: f.y + 0.72, data: { zone: f.zone, tip: [f.x + 0.1, f.y + f.h], run, phase: f.phase } }), ...run];
  },
  // (x, y): on the water's surface
  sumpRaft: (sim, f) => [sim.spawn('sumpRaft', { x: f.x, y: f.y - 0.1 })],
  sumpDrum: (sim, f) => [sim.spawn('sumpDrum', { x: f.x, y: f.y - 0.1, angle: f.tilt || 0 })],
};
export const props = [];
