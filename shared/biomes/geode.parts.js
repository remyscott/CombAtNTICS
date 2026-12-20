// What only the Geode has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   geodeTeeth, geodeFang, geodeSpear   amethyst growing out of any face of the rock. The points hurt what comes onto
//                them, more the harder it comes; the flanks are only crystal. Hit hard, one snaps off and is loose
//   geodeShard, geodeShaft   what has snapped off: sharp itself, for whoever it lands on
//   geodeSinger  a tall crystal that rings when it is struck, and SING seconds later bursts into shards, snapping every
//                spike near it and setting off any other singer. Its stump grows a new one
//   geodeMirror  a polished crystal: rounds glance off its faces at full force, and bodies spring off it
//   geodeBeam    a piece of the great crystal beams: walked on, and cut out with enough fire, when it falls (geodeLog)
import { defineKind, poly, box } from '../kinds.js';
import { touching, hurtOnce, fling, ticks } from './partkit.js';

const CRYSTAL = (tint, detail = 'blade') => ({ metal: 'crystal', tint, detail, rust: 0 });
const LIT = CRYSTAL(0xc79cff), MID = CRYSTAL(0x9560ea), DEEP = CRYSTAL(0x5f35b0), ROOT = CRYSTAL(0x44277e, 'dome');
const CUT = CRYSTAL(0xf0e2ff, 'plain');   // a broken face: pale, and flat

// One crystal lying along +x from the rock at x = 0: how far it stands out, its half width, how far off to a side it
// starts and leans, how deep it is rooted. shapes: a shaft, and a point that is `sharp`; look: its two faces.
function crystal(len, hw, y = 0, lean = 0, root = 0.4) {
  const p = (x, v) => [x, +(y + v + (lean * x) / len).toFixed(3)], neck = len * 0.5;
  return {
    shapes: [poly([p(-root, -hw), p(neck, -hw * 0.96), p(neck, hw * 0.96), p(-root, hw)]), poly([p(neck, -hw * 0.9), p(len, 0), p(neck, hw * 0.9)], { sharp: true })],
    look: [poly([p(-root, -hw), p(len * 0.66, -hw * 0.94), p(len, 0), p(-root, hw * 0.1)], { finish: LIT }), poly([p(-root, hw * 0.1), p(len, 0), p(len * 0.56, hw * 0.96), p(-root, hw)], { finish: len > 1.5 ? MID : DEEP })],
  };
}
const grow = (list, roots = []) => {
  const made = list.map((c) => crystal(...c));
  return {
    shapes: made.flatMap((m) => m.shapes), look: [...made.flatMap((m) => m.look), ...roots.map(([x, y, r]) => poly(Array.from({ length: 6 }, (_, i) => [+(x + Math.cos(i * 1.047 + y) * r * 0.75).toFixed(3), +(y + Math.sin(i * 1.047 + y) * r).toFixed(3)]), { finish: ROOT }))],
  };
};

// How hard `other` came at this thing (m/s, along the touch, before the solver stopped it: Sim's own measure), and
// whether it came onto a sharp piece of it.
function blow(ent, other) {
  let speed = 0, sharp = false;
  for (const [e, c] of touching(ent)) {
    if (e !== other) continue;
    speed = Math.max(speed, c._vn || 0);
    if ((c.getFixtureA().getBody() === ent.body ? c.getFixtureA() : c.getFixtureB()).getUserData().sharp) sharp = true;
  }
  return { speed, sharp };
}

// ---- spikes ----------------------------------------------------------------------------------------------------
// dmg: what a brush with the point costs; most: the most a crash onto it does, from FULL m/s up.
const EASY = 4, FULL = 18, OFF = 6, LEAN = 30;   // m/s; m/s it throws a thing off at; ticks between its looks at what rests on it
export const SPIKE = { geodeTeeth: { dmg: 8, most: 14, hp: 14 }, geodeFang: { dmg: 11, most: 24, hp: 45 }, geodeSpear: { dmg: 15, most: 38, hp: 110 } };
function prick(sim, ent, other, point, speed) {
  const { dmg, most } = SPIKE[ent.kind.name], a = ent.body.getAngle();
  const d = dmg + (most - dmg) * Math.max(0, Math.min(1, (speed - EASY) / (FULL - EASY)));
  if (!hurtOnce(sim, ent, other, { dmg: d, x: point.x, y: point.y }) || other.gone) return;
  fling(other, other.body.getLinearVelocity().x * 0.5 + Math.cos(a) * OFF, other.body.getLinearVelocity().y * 0.5 + Math.sin(a) * OFF);
}
const spike = (name, from, roots, snaps) => defineKind(name, {
  type: 'static', hp: SPIKE[name].hp, dmg: 0, friction: 0.3, restitution: 0.1, sound: 'stone', ...grow(from, roots),
  finish: MID,
  hit(sim, ent, other, point) {
    if (!other || !other.body.isDynamic() || other.kind.cat === 'proj' || other.kind.fx) return;
    const { speed, sharp } = blow(ent, other);
    if (sharp) prick(sim, ent, other, point, speed);
    // what comes at it hard enough breaks it, by its weight and its pace
    const force = speed > 8 && !ent.gone ? speed * Math.min(6, (other.mech ? other.mech.core : other).body.getMass()) * 1.6 : 0;
    if (force > 1) sim.damage(ent, force, sim.creditOf(other), 'kinetic', point.x, point.y);
  },
  // (and what leans on the point instead of hitting it)
  tick(sim, ent) {
    if ((sim.tick + ent.id) % LEAN || !ent.body.getContactList()) return;
    for (const [e, c] of touching(ent)) {
      if (!e.body.isDynamic() || e.kind.cat === 'proj' || e.kind.fx) continue;
      const mine = c.getFixtureA().getBody() === ent.body ? c.getFixtureA() : c.getFixtureB(), w = c.getWorldManifold(null)?.points?.[0];
      if (mine.getUserData().sharp && w && e.mech) prick(sim, ent, e, w, 0);
    }
  },
  // snapped: each [kind, how far out of the rock, how far to the side, scale] comes loose where it grew
  death(sim, ent, by) {
    const p = ent.body.getPosition(), a = ent.body.getAngle(), c = Math.cos(a), s = Math.sin(a);
    for (const [kind, x, y, scale] of snaps) sim.spawn(kind, { x: p.x + c * x - s * y, y: p.y + s * x + c * y, angle: a, scale, vx: c * 1.5, vy: s * 1.5, w: y, owner: by, data: { by } });
  },
});
spike('geodeTeeth', [[0.75, 0.17, -0.8, -0.16], [1.15, 0.24, -0.3, -0.05], [0.9, 0.2, 0.28, 0.06], [0.65, 0.16, 0.78, 0.2]], [[-0.05, -0.55, 0.3], [-0.05, 0.02, 0.34], [-0.05, 0.56, 0.3]], [['geodeShard', 0.8, -0.35, 0.9], ['geodeShard', 0.7, 0.35, 0.8]]);
spike('geodeFang', [[0.95, 0.2, -0.5, -0.3], [2.4, 0.38], [1.2, 0.22, 0.48, 0.3]], [[-0.05, -0.42, 0.38], [-0.05, 0.4, 0.36]], [['geodeShaft', 1.3, 0, 1], ['geodeShard', 0.7, 0.6, 0.9]]);
spike('geodeSpear', [[1.6, 0.3, -0.75, -0.45], [4.2, 0.56], [2.1, 0.34, 0.72, 0.5], [1, 0.24, -1.05, -0.5]], [[-0.1, -0.7, 0.5], [-0.1, 0.1, 0.5], [-0.1, 0.8, 0.46]], [['geodeShaft', 2.3, 0, 1.7], ['geodeShard', 1, -0.9, 1.1], ['geodeShard', 1.2, 0.9, 1.2]]);

// ---- what comes loose ------------------------------------------------------------------------------------------
// A loose piece hurts what it meets by how fast the two come together: nothing under `from` m/s, `per` a m/s, `most` at
// the worst (for a piece of scale 1). The hurt is credited to whoever broke it loose or last pushed it. What it strikes
// breaks it too (`wear`, hp a m/s).
const LOOSE = { geodeShard: { from: 6, per: 0.7, most: 12, wear: 9 }, geodeShaft: { from: 5, per: 1.1, most: 22, wear: 2 }, geodeLog: { from: 4, per: 1.9, most: 40, wear: 5 } };
function land(sim, ent, other, point) {
  const d = ent.data, L = LOOSE[ent.kind.name];
  if (other && (other.kind.cat === 'proj' || other.kind.fx)) return;
  if (!other) {   // the ground: the heavy ones break up on it
    const v = ent.body.getLinearVelocity(), fell = Math.hypot((d.vx ?? v.x) - v.x, (d.vy ?? v.y) - v.y);
    if (fell > 12 && ent.kind.name !== 'geodeShard') sim.damage(ent, fell * L.wear, d.by, 'kinetic', point.x, point.y);
    return;
  }
  const { speed } = blow(ent, other);
  if (speed >= L.from && !LOOSE[other.kind.name] && !(d.burst && (d.burst.get((other.mech || other)) || 0) >= BURST_HITS)) {
    const target = other.mech ? other.mech.core : other, can = other.mech ? other.kind.vital || other.kind.hull : other.hp != null;
    if (can && !((d.cd ||= new Map()).get(target.id) > sim.tick)) {
      d.cd.set(target.id, sim.tick + ticks(0.5));
      if (d.burst) d.burst.set(other.mech || other, (d.burst.get(other.mech || other) || 0) + 1);
      sim.damage(target, Math.min(L.most, L.per * speed) * Math.min(1.7, ent.scale), d.by, 'kinetic', point.x, point.y);
      if (!ent.gone) sim.damage(ent, speed * L.wear, d.by, 'kinetic', point.x, point.y);
    }
  } else if (other.mech) d.by = other.mech.pid;   // shoved: what it does next is theirs
}
const pace = (_sim, ent) => { const v = ent.body.getLinearVelocity(); ent.data.vx = v.x; ent.data.vy = v.y; };
const crumbs = (n) => (sim, ent, by) => {
  const p = ent.body.getPosition(), a = ent.body.getAngle(), v = ent.body.getLinearVelocity();
  for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 1.1 * ent.scale; sim.spawn('geodeShard', { x: p.x + Math.cos(a) * o, y: p.y + Math.sin(a) * o, angle: a + i * 2.1, vx: v.x * 0.5 + Math.cos(a + i) * 3, vy: v.y * 0.3 - 2, w: i - 1, owner: by, data: { by: by || ent.data.by } }); }
};
defineKind('geodeShard', {
  hp: 8, density: 1.1, friction: 0.4, restitution: 0.2, dmg: 0, ttl: 9, sound: 'stone',
  shapes: [poly([[-0.45, -0.1], [0.1, -0.17], [0.55, 0], [0.08, 0.17], [-0.45, 0.12]])],
  look: [poly([[-0.45, -0.1], [0.1, -0.17], [0.55, 0], [-0.45, 0.03]], { finish: LIT }), poly([[-0.45, 0.03], [0.55, 0], [0.08, 0.17], [-0.45, 0.12]], { finish: MID })],
  finish: MID, hit: land,
});
defineKind('geodeShaft', {
  hp: 45, density: 1.5, friction: 0.5, restitution: 0.05, dmg: 0, ttl: 25, sound: 'stone',
  shapes: [poly([[-1, -0.3], [0.35, -0.36], [1.15, 0], [0.2, 0.36], [-0.85, 0.34]])],
  look: [poly([[-1, -0.3], [0.45, -0.36], [1.15, 0], [-0.9, 0.06]], { finish: LIT }), poly([[-0.9, 0.06], [1.15, 0], [0.2, 0.36], [-0.85, 0.34]], { finish: MID }), poly([[-1.02, -0.28], [-0.82, -0.24], [-0.72, 0.28], [-0.87, 0.32]], { finish: CUT })],
  finish: MID, tick: pace, hit: land, death: crumbs(2),
});

// ---- the singer ------------------------------------------------------------------------------------------------
export const SING = 1.8, BURST_R = 9, BURST_HITS = 3, REGROW = 25;   // s from the blow to the burst; m it snaps spikes within; shards of one burst that can hurt one victim; s
const SHARDS = 14, SPEED = 21, WAKES = 4;   // what it throws, how fast (m/s), the damage that wakes it
function ring(sim, ent, by) {
  const d = ent.data;
  if (by) d.by = by;
  if (d.at) return;
  const p = ent.body.getPosition();
  d.at = sim.tick + ticks(SING);
  sim.emit({ t: 'biome', b: 'geode', k: 'ring', x: p.x, y: p.y - 1.6, id: ent.id, s: SING, r: BURST_R });
}
function burst(sim, ent, by) {
  const p = ent.body.getPosition(), y = p.y - 1.8, d = ent.data, hits = new Map();
  if (d.done) return;
  d.done = true;
  if (!ent.gone) sim.despawn(ent);
  sim.emit({ t: 'biome', b: 'geode', k: 'burst', x: p.x, y, r: BURST_R });
  sim.emit({ t: 'clang', x: p.x, y, f: 60 });
  sim.spawn('geodeStump', { x: p.x, y: p.y });
  // out every way but into the floor, the lowest at somebody beside it
  for (let i = 0; i < SHARDS; i++) {
    const a = Math.PI - 0.35 + ((Math.PI + 0.7) * i) / (SHARDS - 1), c = Math.cos(a), s = Math.sin(a);
    sim.spawn('geodeShard', { x: p.x + c * 0.9, y: y + s * 1.1, angle: a, vx: c * SPEED, vy: s * SPEED, owner: by, scale: 1.1, data: { by, burst: hits } });
  }
  for (const e of sim.entsInCircle(p.x, y, BURST_R)) {
    if (e === ent || e.gone) continue;
    if (SPIKE[e.kind.name]) sim.damage(e, e.hp + 1, by);
    else if (e.kind.name === 'geodeSinger') ring(sim, e, by);
  }
}
const singerBody = [poly([[-0.62, 0.4], [-0.55, -2.5], [0, -3.5], [0.5, -2.7], [0.62, 0.4]])];
defineKind('geodeSinger', {
  type: 'static', hp: 400, dmg: 0, friction: 0.4, restitution: 0.15,
  shapes: [...singerBody, poly([[-1.15, 0.4], [-1.05, -0.5], [-0.5, -0.95], [-0.5, 0.4]]), poly([[0.5, 0.4], [0.5, -1.15], [0.95, -0.75], [1.15, 0.4]])],
  look: [
    poly([[-1.15, 0.4], [-1.05, -0.5], [-0.5, -0.95], [-0.5, 0.4]], { finish: DEEP }), poly([[0.5, 0.4], [0.5, -1.15], [0.95, -0.75], [1.15, 0.4]], { finish: DEEP }),
    poly([[-0.62, 0.4], [-0.55, -2.5], [-0.16, -2.15], [-0.2, 0.4]], { finish: CRYSTAL(0xe9d4ff) }), poly([[-0.55, -2.5], [0, -3.5], [0.5, -2.7], [0.22, -2.1], [-0.16, -2.15]], { finish: CRYSTAL(0xfbf2ff) }),
    poly([[-0.2, 0.4], [-0.16, -2.15], [0.22, -2.1], [0.26, 0.4]], { finish: CRYSTAL(0xc9a4ff) }), poly([[0.26, 0.4], [0.22, -2.1], [0.5, -2.7], [0.62, 0.4]], { finish: CRYSTAL(0x8e5ade) }),
  ],
  finish: LIT, glow: { color: 0xd9a8ff, radius: 2.6, intensity: 0.5, light: false },
  hit(sim, ent, other) {
    if (!other || other.kind.fx) return;
    ent.data.last = sim.creditOf(other);
    if (other.kind.cat !== 'proj' && blow(ent, other).speed > 6) ring(sim, ent, ent.data.last);   // run into
  },
  // any damage that is more than a scratch sets it ringing, whatever did it (a beam's doer is read off its own hit)
  tick(sim, ent) {
    const d = ent.data;
    if (ent.hp < ent.maxHp) {
      d.took = (d.took || 0) + ent.maxHp - ent.hp;
      ent.hp = ent.maxHp;
      const ev = d.last ? null : sim.events.findLast((e) => e.t === 'hit' && e.id === ent.id);
      if (d.took >= WAKES) ring(sim, ent, d.last || ev?.by || 0);
    }
    if (!d.at) return;
    const left = d.at - sim.tick;
    if (left <= 0) { burst(sim, ent, d.by || 0); return; }
    // it rings faster and louder the nearer it is
    if (sim.tick >= (d.next || 0)) { const p = ent.body.getPosition(); d.next = sim.tick + Math.max(5, Math.round(left / 5)); sim.emit({ t: 'clang', x: p.x, y: p.y - 2, f: 20 + 35 * (1 - left / ticks(SING)) }); }
  },
  death(sim, ent, by) { burst(sim, ent, by || ent.data.by || 0); },
});
defineKind('geodeStump', {
  type: 'static', dmg: 0, friction: 0.5,
  shapes: [poly([[-1.1, 0.4], [-1, -0.3], [0.9, -0.42], [1.1, 0.4]])],
  look: [poly([[-1.1, 0.4], [-1, -0.22], [-0.1, -0.3], [0, 0.4]], { finish: DEEP }), poly([[0, 0.4], [-0.1, -0.3], [0.9, -0.34], [1.1, 0.4]], { finish: MID }), poly([[-0.95, -0.22], [-0.5, -0.34], [0.6, -0.42], [0.9, -0.32], [0, -0.16]], { finish: CUT })],
  finish: MID,
  tick(sim, ent) {
    if (sim.tick - ent.born < ticks(REGROW) || sim.tick % 30) return;
    const p = ent.body.getPosition();
    if (sim.entsInRect(p.x - 1.4, p.y - 3.6, p.x + 1.4, p.y - 0.5).some((e) => e.body.isDynamic())) return;   // (not up through somebody)
    sim.spawn('geodeSinger', { x: p.x, y: p.y });
    sim.despawn(ent);
  },
});

// ---- the mirror ------------------------------------------------------------------------------------------------
// Both faces lean, so a level shot leaves it climbing. All it does is be smooth and springy: the solver turns the round,
// and a round that has bounced still hurts by how hard it hits.
const FACE = { metal: 'chrome', tint: 0xe6d8ff, detail: 'blade', rust: 0 };
defineKind('geodeMirror', {
  type: 'static', hp: 260, dmg: 0, friction: 0, restitution: 0.9,
  shapes: [poly([[-1.35, 0.3], [-0.4, -2.75], [0.4, -2.75], [1.35, 0.3]])],
  look: [
    poly([[-1.35, 0.3], [-0.4, -2.75], [-0.05, -2.75], [-0.45, 0.3]], { finish: FACE }), poly([[0.45, 0.3], [0.05, -2.75], [0.4, -2.75], [1.35, 0.3]], { finish: FACE }),
    poly([[-0.45, 0.3], [-0.05, -2.75], [0.05, -2.75], [0.45, 0.3]], { finish: MID }), poly([[-1.4, 0.35], [-1.25, -0.12], [-0.5, 0], [0.4, -0.06], [1.22, -0.12], [1.4, 0.35]], { finish: ROOT }),
  ],
  finish: FACE, death: crumbs(3),
});

// ---- the beams -------------------------------------------------------------------------------------------------
const BW = 0.95, BL = 2.74;   // half of PIECE (geode.js), and a lap so no seam shows
const SEL = [CRYSTAL(0xf3eaff, 'plain'), CRYSTAL(0xc9b2f0, 'plain'), CRYSTAL(0x8f72c4, 'plain')];
const beamLook = [box(BL, BW * 0.2, 0, -BW * 0.8, 0, { finish: SEL[0] }), box(BL, BW * 0.5, 0, -BW * 0.1, 0, { finish: SEL[1] }), box(BL, BW * 0.3, 0, BW * 0.7, 0, { finish: SEL[2] })];
defineKind('geodeBeam', {
  type: 'static', hp: 200, dmg: 0, friction: 0.7, restitution: 0.05, sound: 'stone',
  shapes: [box(BL, BW)], look: beamLook, finish: SEL[1],
  death(sim, ent, by) { const p = ent.body.getPosition(), a = ent.body.getAngle(); sim.spawn('geodeLog', { x: p.x, y: p.y, angle: a, scale: ent.scale, owner: by, data: { by } }); },
});
defineKind('geodeLog', {
  hp: 130, density: 1.3, friction: 0.7, restitution: 0.02, dmg: 0, ttl: 40, sound: 'stone',
  shapes: [poly([[-BL + 0.15, -BW], [BL - 0.3, -BW], [BL - 0.05, 0], [BL - 0.4, BW], [-BL + 0.4, BW], [-BL + 0.05, 0.2]])],
  look: [...beamLook.map((s, i) => box(BL - 0.28, [0.2, 0.5, 0.3][i] * BW, 0, [-0.8, -0.1, 0.7][i] * BW, 0, { finish: SEL[i] })), poly([[-BL + 0.15, -BW], [-BL + 0.5, -BW], [-BL + 0.45, BW], [-BL + 0.3, BW], [-BL + 0.05, 0.2]], { finish: CUT }), poly([[BL - 0.5, -BW], [BL - 0.3, -BW], [BL - 0.05, 0], [BL - 0.4, BW], [BL - 0.6, BW]], { finish: CUT })],
  finish: SEL[1], tick: pace, hit: land, death: crumbs(5),
});

// ---- placing them ----------------------------------------------------------------------------------------------
const KIND = { teeth: 'geodeTeeth', fang: 'geodeFang', spear: 'geodeSpear' };
// The real face of the rock behind (x, y), seen from along the way out `a` (the strip only knows cells; corners are cut).
function face(sim, x, y, a) {
  const c = Math.cos(a), s = Math.sin(a), hit = sim.raycast(x + c, y + s, x - c * 2.4, y - s * 2.4, (e) => !!e.isGround);
  if (!hit) return [x - c * 0.75, y - s * 0.75, a];
  const nx = hit.nx + c, ny = hit.ny + s;   // half the face's own way out, half the general one: crystals are never quite square
  return [hit.x, hit.y, Math.hypot(nx, ny) > 0.5 ? Math.atan2(ny, nx) : a];
}
export const makers = {
  // of: [size, x, y (in the air before the rock), the way out]
  geodeSpikes: (sim, f) => f.of.map(([size, x, y, a]) => { const [px, py, pa] = face(sim, x, y, a); return sim.spawn(KIND[size], { x: px, y: py, angle: pa }); }),
  geodeSinger: (sim, f) => [sim.spawn('geodeSinger', { x: f.x, y: f.y })],
  geodeMirror: (sim, f) => [sim.spawn('geodeMirror', { x: f.x, y: f.y })],
  geodeBeam: (sim, f) => f.at.map(([x, y]) => sim.spawn('geodeBeam', { x, y, angle: f.a, scale: f.len })),
};
export const props = [];
