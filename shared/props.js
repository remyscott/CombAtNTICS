// Arena furniture: things that are not part of any mech. Maps place them; the server keeps the crates stocked.
import { Vec2 } from 'planck';
import { defineKind, box, circle, ngon, poly } from './kinds.js';

defineKind('crate', {
  hp: 45, density: 0.55, friction: 0.6, restitution: 0.1,
  shapes: [box(0.78, 0.78)],
  finish: { metal: 'steel', detail: 'plate', rust: 0.6 },
});

defineKind('girder', {
  hp: 90, density: 0.8, friction: 0.6,
  shapes: [box(2.2, 0.22)],
  finish: { metal: 'steel', detail: 'plate', rust: 0.8 },
});

// Explosive barrel: breaks easily and takes the neighbourhood with it.
defineKind('barrel', {
  hp: 22, density: 0.6, friction: 0.5, restitution: 0.2,
  shapes: [ngon(8, 0.6, 0, 0, Math.PI / 8)],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.25 },
  glow: { color: 0xff5a1e, radius: 1.2, intensity: 0.5 },
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition();
    sim.explode(p.x, p.y, 5.5, 55, 26, killerPid || sim.creditOf(ent));
  },
});

// Moving platform. data: { x, y, dx, dy, period (s), phase } - slides between (x,y) -/+ (dx,dy).
defineKind('platform', {
  type: 'kinematic', friction: 0.9,
  shapes: [box(3, 0.3)],
  finish: { metal: 'steel', detail: 'plate', rust: 0.3 },
  tick(sim, ent) {
    const d = ent.data, w = (Math.PI * 2) / d.period, t = sim.tick / 60 + (d.phase || 0);
    const s = Math.sin(w * t), c = Math.cos(w * t) * w;
    const p = ent.body.getPosition();
    // Velocity of the ideal path plus a pull back onto it, so rounding never accumulates.
    ent.body.setLinearVelocity(Vec2(d.dx * c + (d.x + d.dx * s - p.x) * 4, d.dy * c + (d.y + d.dy * s - p.y) * 4));
  },
});

// Spinner: a spiked bar turning at a constant rate. data: { w } rad/s.
const SPIKE = { dmg: 1.2, flat: 14, finish: { metal: 'steel', detail: 'blade' } };
defineKind('spinner', {
  type: 'kinematic', friction: 0.3,
  shapes: [
    box(5.2, 0.28),
    circle(0.8),
    poly([[5.2, -0.6], [6.3, 0], [5.2, 0.6]], SPIKE),
    poly([[-5.2, -0.6], [-6.3, 0], [-5.2, 0.6]], SPIKE),
  ],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.2 },
  glow: { color: 0xff3b30, radius: 2.2, intensity: 0.7 },
  tick(sim, ent) { ent.body.setAngularVelocity(ent.data.w); },
});

// interp: their joints are made by the map on the server only, so the browser draws them from snapshots.
defineKind('chainLink', {
  interp: true,
  density: 1.5, friction: 0.3, angularDamping: 0.2,
  shapes: [box(0.38, 0.1)],
  finish: { metal: 'dark', detail: 'plain', rust: 0.5 },
});

defineKind('wreckingBall', {
  interp: true,
  density: 3.2, friction: 0.4, restitution: 0.25, dmg: 0.5,
  shapes: [circle(1.3)],
  finish: { metal: 'tungsten', detail: 'plate', rust: 0.45 },
});
