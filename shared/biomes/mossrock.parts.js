// What only the Mossrock has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   stalactite  it cracks, trembles and drops on whoever lingers under it, or at once when it is shot down; what is left
//               of it lies about as stones, and another grows in its place
//   perch       a boulder, or a stack of logs, on a ledge behind one stump of root: break the stump and it all rolls off
//   vine        a rope of root with a heavy burl on the end: shove it and it swings back, cut it and it falls
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, circle, ngon, poly } from '../kinds.js';
import { ticks, driveTo } from './partkit.js';

const STONE = { metal: 'concrete', tint: 0xc2b595, detail: 'plain', rust: 0.3 };     // flowstone: paler than the cave
const DRIP = { metal: 'concrete', tint: 0xe6dcc0, detail: 'dome', rust: 0.05, over: 1 };
const BARK = { metal: 'basalt', tint: 0x6a4a30, detail: 'plain', rust: 0.2 };
const ROOT = { metal: 'concrete', tint: 0x7d5a3a, detail: 'dome', rust: 0.2 };
const SPLIT = { metal: 'concrete', tint: 0xdcb27a, detail: 'plain', rust: 0.05, over: 1 };   // fresh wood: what is about to go
const MOSS = { metal: 'fungus', tint: 0x688a3a, detail: 'dome', rust: 0.1, over: 2 };
const ring = (tint, over) => ({ ...SPLIT, tint, over });

// ---- stalactites ---------------------------------------------------------------------------------------------------
export const LINGER = 0.5, TREMBLE = 0.7;       // s under it before it cracks; s from the crack to the fall
export const SPIKE_DMG = 32, SPIKE_FULL = 14;   // what a whole one does to a mech at SPIKE_FULL m/s or more
export const REGROW = 35;                       // s from the break to a young one, and as long again to a whole one
const GROWN = 1.3, YOUNG = 0.85, UNDER = 1.4;                // the scale of a whole one and of a young one; m either side of it that count as under it
// The body hangs from its origin, at the roof.
const CONE = [poly([[-0.66, -0.12], [0.66, -0.12], [0.5, 0.75], [-0.52, 0.65]]), poly([[-0.52, 0.65], [0.5, 0.75], [0.3, 1.7], [-0.24, 1.6]]), poly([[-0.24, 1.6], [0.3, 1.7], [0.06, 2.75]])];
const SPIKE_LOOK = [
  poly([[-0.8, -0.14], [0.8, -0.14], [0.46, 0.82], [-0.5, 0.72]], { finish: STONE }),
  poly([[-0.5, 0.5], [0.48, 0.6], [0.3, 1.75], [-0.24, 1.62]], { finish: STONE }),
  poly([[-0.25, 1.5], [0.31, 1.6], [0.06, 2.75]], { finish: DRIP }),
  poly([[-0.64, 0.5], [0.6, 0.6], [0.48, 0.86], [-0.5, 0.78]], { finish: DRIP }),          // collars, where it paused
  poly([[-0.42, 1.14], [0.48, 1.24], [0.36, 1.46], [-0.32, 1.38]], { finish: DRIP }),
  poly([[-0.8, -0.14], [0.1, -0.14], [-0.1, 0.16], [-0.5, 0.34], [-0.7, 0.16]], { finish: MOSS }),
  poly([[0.3, -0.14], [0.8, -0.14], [0.7, 0.14], [0.5, 0.1]], { finish: MOSS }),
];
const spawnSpike = (sim, d, scale) => sim.spawn('mossrockStalactite', { x: d.x, y: d.y, scale, data: { x: d.x, y: d.y, reach: d.reach } });
defineKind('mossrockStalactite', {
  type: 'kinematic', hp: 26, friction: 0.4, dmg: 0, sound: 'stone',
  shapes: CONE, look: SPIKE_LOOK, finish: STONE,
  tick(sim, ent) {
    const d = ent.data;
    if (d.going) {
      // cracked: it shakes harder and harder, and comes away
      const left = d.going - sim.tick, k = 1 - left / ticks(TREMBLE);
      if (left <= 0) { sim.despawn(ent); drop(sim, ent, 0); return; }
      driveTo(ent.body, d.x + (sim.tick % 4 < 2 ? 1 : -1) * (0.03 + 0.07 * k), d.y + 0.08 * k);
      return;
    }
    if (ent.scale < GROWN && sim.tick - ent.born >= ticks(REGROW)) { sim.despawn(ent); spawnSpike(sim, d, GROWN); return; }
    if (!d.reach || (sim.tick + ent.id) % 6) return;
    let under = false;
    for (const m of sim.mechs.values()) {
      if (!m.alive) continue;
      const p = m.core.body.getPosition();
      if (Math.abs(p.x - d.x) < UNDER && p.y > d.y + 1 && p.y < d.y + d.reach) { under = true; break; }
    }
    d.under = under ? (d.under || 0) + 6 : Math.max(0, (d.under || 0) - 6);
    if (d.under < ticks(LINGER)) return;
    d.going = sim.tick + ticks(TREMBLE);
    sim.emit({ t: 'biome', b: 'mossrock', k: 'crack', x: d.x, y: d.y });
    sim.emit({ t: 'clang', x: d.x, y: d.y, f: 18, m: 'stone' });
  },
  death(sim, ent, pid) { drop(sim, ent, pid); },
});
function drop(sim, ent, pid) {
  const p = ent.body.getPosition(), d = ent.data;
  ent.body.setActive(false);   // (it is in the world until the step is over, and would throw the other aside)
  sim.spawn('mossrockSpike', { x: p.x, y: p.y + 0.3, vy: 2, scale: ent.scale, owner: pid, data: { by: pid } });
  sim.spawn('mossrockStub', { x: d.x, y: d.y, scale: ent.scale, data: { x: d.x, y: d.y, reach: d.reach } });
}
// One on its way down. The first thing it meets breaks it; a hull it meets is hurt (a blade or a gun held over the
// hull takes the blow instead).
defineKind('mossrockSpike', {
  density: 2.2, friction: 0.5, dmg: 0, ttl: 10, angularDamping: 4, sound: 'stone',
  shapes: CONE, look: SPIKE_LOOK, finish: STONE,
  tick(sim, ent) { ent.data.v = ent.body.getLinearVelocity().y; },   // (its speed before the blow: by the time it is told of one it has stopped)
  hit(sim, ent, other, point) {
    const d = ent.data;
    if (d.spent || (other && (other.kind.cat === 'proj' || other.kind.fx)) || (!other && sim.tick - ent.born < 4)) return;
    d.spent = true;
    const dmg = SPIKE_DMG * (ent.scale / GROWN) * Math.min(1, Math.max(0, (d.v || 0) / SPIKE_FULL));
    if (other && dmg >= 1) {
      const by = d.by;   // whoever shot it down: touching it made it the victim's own
      if (!other.mech) sim.damage(other, dmg * 2, by, 'kinetic', point.x, point.y);
      else if (other.kind.vital || other.kind.hull) sim.damage(other.mech.core, dmg, by, 'kinetic', point.x, point.y);
    }
    const p = ent.body.getPosition(), s = ent.scale;
    sim.emit({ t: 'biome', b: 'mossrock', k: 'shatter', x: point.x, y: point.y, s });
    sim.emit({ t: 'clang', x: point.x, y: point.y, f: 45, m: 'stone' });
    for (const [x, y, k, vx] of [[-0.15, 0.4, 1, -2.5], [0.2, 1.2, 0.8, 2.5], [0, 2, 0.6, -1]]) sim.spawn('mossrockRubble', { x: p.x + x * s, y: p.y + y * s, vx, vy: -2, w: vx, scale: k * s, owner: ent.owner });
    sim.despawn(ent);
  },
});
// What lies there afterwards: loose stones, for a while.
defineKind('mossrockRubble', {
  hp: 40, density: 2, friction: 0.8, restitution: 0.1, ttl: 40, sound: 'stone', dmg: 0.1,
  shapes: [poly([[-0.48, 0.3], [-0.4, -0.22], [0.02, -0.42], [0.46, -0.12], [0.38, 0.34]])],
  look: [poly([[-0.48, 0.3], [-0.4, -0.22], [0.02, -0.42], [0.46, -0.12], [0.38, 0.34]], { finish: STONE }), poly([[-0.4, -0.22], [0.02, -0.42], [0.46, -0.12], [0.1, -0.06]], { finish: DRIP })],
  finish: STONE,
});
// The stump it leaves in the roof, until a young one has grown there.
defineKind('mossrockStub', {
  type: 'static', sensor: true, mask: 0,   // (nothing meets it: least of all the one that has just come off it)
  shapes: [poly([[-0.66, -0.12], [0.66, -0.12], [0.5, 0.22], [-0.52, 0.34]])],
  look: [poly([[-0.8, -0.14], [0.8, -0.14], [0.56, 0.2], [-0.1, 0.36], [-0.56, 0.3]], { finish: STONE }), poly([[-0.5, 0.18], [0.5, 0.08], [0.48, 0.2], [-0.1, 0.34], [-0.48, 0.28]], { finish: DRIP })],
  finish: STONE,
  tick(sim, ent) { if (sim.tick - ent.born >= ticks(REGROW)) { sim.despawn(ent); spawnSpike(sim, ent.data, YOUNG); } },
});

// ---- heavy things on the move ----------------------------------------------------------------------------------------
// A boulder, a log or a burl hurts by how fast it was coming at what it meets: nothing under SLOW, `dmg` at FAST and
// over. It is told of a blow only when it is over, and by then whoever it hit counts as the last to have shoved it; so
// each tick it notes how it was going and whose doing that was.
const SLOW = 3.5, FAST = 13;   // m/s
const heavy = (dmg, props = 1) => ({
  dmg: 0,
  tick(sim, ent) { const v = ent.body.getLinearVelocity(), d = ent.data; d.vx = v.x; d.vy = v.y; d.by = sim.creditOf(ent); },
  hit(sim, ent, other, point) {
    if (!other || other.kind.cat === 'proj' || other.kind.fx || (other.mech ? !(other.kind.vital || other.kind.hull) : other.hp == null || !props)) return;
    const d = ent.data, target = other.mech ? other.mech.core : other, p = ent.body.getPosition(), q = target.body.getPosition(), l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const k = (((d.vx || 0) * (q.x - p.x) + (d.vy || 0) * (q.y - p.y)) / l - SLOW) / (FAST - SLOW);
    if (k <= 0.05 || (d.cd ||= new Map()).get(target.id) > sim.tick) return;
    d.cd.set(target.id, sim.tick + ticks(0.5));
    sim.damage(target, dmg * Math.min(1, k) * (other.mech ? 1 : props), d.by, 'kinetic', point.x, point.y);
  },
});

const GREY = { metal: 'concrete', tint: 0x86807a, detail: 'plain', rust: 0.45 };
// ---- the load on the ledge -----------------------------------------------------------------------------------------
export const BOULDER_R = 1.2, LOG_R = 0.6, ROLL = 6;   // m; m; m/s it all sets off at
defineKind('mossrockBoulder', {
  hp: 420, density: 2.2, friction: 0.9, restitution: 0.05, sound: 'stone', ...heavy(40, 2),
  shapes: [ngon(8, BOULDER_R, 0, 0, Math.PI / 8)],
  look: [
    ngon(8, BOULDER_R + 0.02, 0, 0, Math.PI / 8),
    poly([[-0.95, -0.1], [-0.5, -0.8], [0.3, -0.7], [0.1, 0]], { finish: { ...GREY, tint: 0xa8a090, over: 1 } }),   // faces
    poly([[0.2, 0.25], [0.85, -0.15], [0.9, 0.45], [0.35, 0.95]], { finish: { ...GREY, tint: 0x5e5a52, over: 1 } }),
    poly([[-0.48, -1.12], [0.48, -1.12], [0.84, -0.76], [0.2, -0.66], [-0.5, -0.78]], { finish: MOSS }),
  ],
  finish: GREY,
});
// A log seen end on, so it rolls: bark, sapwood, the rings and the heart.
defineKind('mossrockLog', {
  hp: 90, density: 1.1, friction: 0.35, restitution: 0.1, sound: 'wood', flammable: true, ...heavy(18),
  shapes: [ngon(10, LOG_R)],
  look: [ngon(10, LOG_R + 0.01, 0, 0, 0, { finish: BARK }), circle(0.49, 0, 0, { finish: ring(0xdcb27a, 1) }), circle(0.38, 0.02, 0.01, { finish: ring(0xb98a54, 2) }), circle(0.28, 0.02, 0.01, { finish: ring(0xd2a468, 3) }), circle(0.16, 0.03, 0.02, { finish: ring(0x7d5330, 4) })],
  finish: BARK,
});
// The stump that holds it, split already: what to shoot.
defineKind('mossrockStump', {
  type: 'static', hp: 30, friction: 0.6, dmg: 0, sound: 'wood', flammable: true,
  shapes: [poly([[-0.26, -1.05], [0.18, -1.15], [0.34, 0.02], [-0.34, 0.02]])],
  look: [
    poly([[-0.28, -0.95], [0.22, -0.95], [0.32, 0.04], [-0.34, 0.04]], { finish: BARK }),
    poly([[-0.3, -0.3], [-0.2, 0.04], [-0.62, 0.06]], { finish: BARK }), poly([[0.26, -0.3], [0.6, 0.06], [0.2, 0.04]], { finish: BARK }),   // its spurs
    poly([[-0.28, -0.8], [0.22, -0.84], [0.1, -1.0], [-0.2, -1.0]], { finish: SPLIT }), poly([[-0.28, -0.94], [-0.06, -1.36], [0.0, -0.94]], { finish: SPLIT }), poly([[0.0, -0.94], [0.16, -1.24], [0.22, -0.9]], { finish: SPLIT }),
    poly([[-0.1, -0.85], [0.1, -0.85], [0.0, -0.2]], { finish: SPLIT }),   // splintered at the top, and split down the front
  ],
  finish: BARK,
  death(sim, ent, pid) {
    const { load = [], dir = 1 } = ent.data;
    for (const [i, e] of load.entries()) {
      if (e.gone) continue;
      // (a lone boulder sets off rolling; logs in a stack slide, or they would brake on each other)
      e.body.setLinearVelocity(Vec2(dir * (ROLL + i), 0)); e.body.setAngularVelocity(load.length > 1 ? 0 : (dir * ROLL) / BOULDER_R); e.body.setAwake(true);
      if (pid) { e.owner = pid; e.ownerTick = sim.tick; }
    }
    const p = ent.body.getPosition();
    sim.emit({ t: 'biome', b: 'mossrock', k: 'loose', x: p.x, y: p.y });
  },
});

// ---- ropes of root -------------------------------------------------------------------------------------------------
const ROPE = 1.1;   // m: one length
// (interp: their joints are made here, on the server only, so the browser draws them from snapshots)
defineKind('mossrockRope', {
  interp: true, hp: 16, density: 1.6, friction: 0.4, angularDamping: 0.6, linearDamping: 0.1, sound: 'wood', flammable: true, dmg: 0,
  shapes: [box(0.1, ROPE / 2)],
  look: [poly([[-0.17, -0.62], [0.02, -0.62], [0.15, 0], [-0.02, 0]], { finish: ROOT }), poly([[-0.02, 0], [0.15, 0], [0.02, 0.62], [-0.17, 0.62]], { finish: ROOT }),
    poly([[0.0, -0.62], [0.17, -0.62], [0.0, 0.02], [-0.16, 0]], { finish: { ...ROOT, tint: 0xa07a50, over: 1 } }), poly([[-0.16, 0], [0.0, 0], [0.17, 0.62], [0.0, 0.62]], { finish: { ...ROOT, tint: 0xa07a50, over: 1 } }), circle(0.12, 0.13, 0.1, { finish: MOSS })],
  finish: BARK,
});
defineKind('mossrockBurl', {
  interp: true, hp: 70, density: 2.4, friction: 0.5, restitution: 0.15, linearDamping: 0.05, sound: 'wood', flammable: true, ...heavy(15, 0),
  shapes: [ngon(8, 0.62, 0, 0, Math.PI / 8)],
  look: [ngon(8, 0.64, 0, 0, Math.PI / 8, { finish: { ...BARK, detail: 'dome' } }), circle(0.3, -0.26, 0.18, { finish: { ...ROOT, over: 1 } }), circle(0.23, 0.3, 0.24, { finish: { ...ROOT, tint: 0x9a7248, over: 1 } }), circle(0.14, 0.2, -0.16, { finish: { ...ROOT, tint: 0x4a3422, over: 1 } }),
    poly([[-0.46, -0.46], [0.0, -0.66], [0.46, -0.44], [0.1, -0.3], [-0.34, -0.28]], { finish: MOSS })],
  finish: BARK,
});

export const makers = {
  // (x, y): the middle of its root, at the roof; reach: m of clear fall under it, where it minds who is there
  mossrockStalactite: (sim, f) => [spawnSpike(sim, { x: f.x, y: f.y, reach: f.reach }, GROWN)],
  // (x, y): the middle of the lip's cell, at the floor; dir: which way it goes
  mossrockPerch: (sim, f) => {
    const sx = f.x - f.dir * 0.3, at = (kind, r, back, up = 0) => sim.spawn(kind, { x: sx - f.dir * (0.36 + r + back), y: f.y - r - 0.02 - up });
    const load = f.load === 'boulder' ? [at('mossrockBoulder', BOULDER_R, 0)] : [at('mossrockLog', LOG_R, 0), at('mossrockLog', LOG_R, 2 * LOG_R), at('mossrockLog', LOG_R, LOG_R, LOG_R * 1.74)];
    return [...load, sim.spawn('mossrockStump', { x: sx, y: f.y, data: { load, dir: f.dir } })];
  },
  // (x, y): where it hangs from; links: lengths of rope
  mossrockVine: (sim, f) => {
    const out = [];
    let prev = sim.ground, y = f.y;
    const tie = (ent) => { sim.world.createJoint(new RevoluteJoint({}, prev, ent.body, Vec2(f.x, y))); prev = ent.body; out.push(ent); };
    for (let i = 0; i < (f.links || 4); i++) { tie(sim.spawn('mossrockRope', { x: f.x, y: y + ROPE / 2 })); y += ROPE; }
    tie(sim.spawn('mossrockBurl', { x: f.x, y: y + 0.5 }));
    return out;
  },
};
export const props = [];
