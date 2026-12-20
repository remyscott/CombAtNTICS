// What only the Dry Wash has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim. A saguaro that pricks and comes apart, quicksand, a slide and a balanced rock waiting to be let go, a
// crate of dynamite with its plunger, and tumbleweed. All of it is server-side but the bodies themselves.
import { Vec2 } from 'planck';
import { defineKind, box, circle, ngon, poly } from '../kinds.js';
import { DT, TICK_RATE } from '../constants.js';
import { ticks, loose, touching, fling, driveTo, liftOf } from './partkit.js';

const ID = 'drywash';
const thud = (sim, x, y, f = 40) => sim.emit({ t: 'clang', x, y, f, m: 'stone' });

// Hurts `e` (a mech by its core) for `dmg`, to the credit of `by`, at most once every `every` seconds. Returns whether it
// hurt.
function strike(sim, ent, e, dmg, every, x, y, by = 0) {
  const target = e.mech ? e.mech.core : e, cd = ent.data.cd ||= new Map();
  if ((e.mech ? !(e.kind.vital || e.kind.hull) : e.hp == null) || cd.get(target.id) > sim.tick) return false;
  for (const [id, t] of cd) if (t <= sim.tick) cd.delete(id);
  cd.set(target.id, sim.tick + ticks(every));
  return sim.damage(target, dmg, by, 'kinetic', x, y) > 0;
}
// Who sent this loose thing on its way: whoever had hold of it before this tick's touches. (What a mech touches is its own
// from then on, so by the time a rock has landed on somebody it is already theirs.)
const sender = (sim, ent) => { const d = ent.data, by = d.by ?? ent.owner; d.by = sim.creditOf(ent); return by; };
const ghost = (ent) => { for (let f = ent.body.getFixtureList(); f; f = f.getNext()) f.setSensor(true); };   // (what it lets go of must not be shoved by it on its last tick)

// ---- saguaro ---------------------------------------------------------------------------------------------------
// Thorns over the whole of it: what is pushed into it is pricked and thrown off. Each arm can be shot off and drops, still
// thorny; cut through, the trunk falls and takes its arms with it.
export const THORN = 10, THORN_LIMB = 7, THORN_EVERY = 0.6;
const GREEN = { metal: 'silicone', tint: 0x5f7d46, detail: 'plain', rust: 0 }, RIB = { ...GREEN, tint: 0x86a05c, over: 1 }, SPINE = { metal: 'sand', tint: 0xf0e2b8, detail: 'plain', rust: 0, over: 2 }, BLOOM = { metal: 'enamel', tint: 0xc83a4a, detail: 'plain', rust: 0, over: 3 };
// A rounded column of cactus from (x, y0) down to y1, its ribs, and thorns down both sides.
const stem = (x, y0, y1, hw) => [
  poly([[x - hw * 0.45, y0], [x + hw * 0.45, y0], [x + hw * 0.86, y0 + hw * 0.36], [x + hw, y0 + hw * 0.9], [x + hw, y1], [x - hw, y1], [x - hw, y0 + hw * 0.9], [x - hw * 0.86, y0 + hw * 0.36]]),
  ...[-0.5, 0.12].map((o) => box(hw * 0.13, (y1 - y0) / 2 - hw * 0.45, x + hw * o, (y0 + y1) / 2 + hw * 0.3, 0, { finish: RIB })),
  ...Array.from({ length: Math.floor((y1 - y0 - hw) / 0.34) }, (_, i) => [-1, 1].map((s) => { const y = y0 + hw + i * 0.34 + (s > 0 ? 0.14 : 0); return poly([[x + s * hw * 0.8, y - 0.045], [x + s * (hw + 0.24), y - 0.1], [x + s * hw * 0.8, y + 0.045]], { finish: SPINE }); })).flat(),
];
const bloom = (x, y) => [circle(0.13, x - 0.1, y, { finish: BLOOM }), circle(0.13, x + 0.12, y + 0.02, { finish: BLOOM })];
// An arm, in its own frame: out from the trunk at the origin to the right, then up.
const armLook = [box(0.42, 0.22, 0.42, 0), circle(0.26, 0.82, 0), ...stem(0.84, -1.25, 0.06, 0.25), ...bloom(0.84, -1.28)];
const armShapes = [box(0.42, 0.22, 0.42, 0), box(0.25, 0.62, 0.84, -0.56)];
const flipX = (list) => list.map((s) => (s.t === 'circle' ? { ...s, x: -(s.x || 0) } : { ...s, pts: s.pts.map(([x, y]) => [-x, y]).reverse() }));
const pricks = (dmg, kick) => (sim, ent) => {
  const p = ent.body.getPosition(), by = ent.body.isStatic() ? 0 : sender(sim, ent);
  for (const [e, c] of touching(ent)) {
    if (!loose(e) || e.kind.thorny || e.kind.name === 'drywashTumbleweed') continue;
    const w = c.getWorldManifold(null)?.points?.[0];
    if (!strike(sim, ent, e, dmg, THORN_EVERY, w?.x, w?.y, by) || !kick || e.gone) continue;
    const q = (e.mech ? e.mech.core : e).body.getPosition();
    fling(e, q.x < p.x ? -kick : kick, -kick * 0.4);
  }
};
const limb = (sim, kind, p, vx, by) => sim.spawn(kind, { x: p.x, y: p.y, angle: p.a || 0, vx, vy: -1, w: vx * 0.5, owner: by });
for (const [side, flip] of [['R', (l) => l], ['L', flipX]]) {
  const shapes = flip(armShapes), art = flip(armLook), s = side === 'R' ? 1 : -1;
  // broken off: loose, and still thorns all over
  defineKind('drywashLimb' + side, { thorny: true, hp: 30, density: 0.7, friction: 0.8, restitution: 0.05, ttl: 25, sound: 'wood', shapes, look: art, finish: GREEN, dmg: 0, tick: pricks(THORN_LIMB, 3) });
  defineKind('drywashArm' + side, {
    thorny: true, type: 'static', hp: 26, friction: 0.5, sound: 'wood', shapes, look: art, finish: GREEN, tick: pricks(THORN, 6),
    death(sim, ent, by) { ghost(ent); limb(sim, 'drywashLimb' + side, ent.body.getPosition(), s * 1.5, by); },
  });
}
const TRUNK_H = 4;   // m tall
defineKind('drywashLog', { thorny: true, hp: 60, density: 0.8, friction: 0.8, restitution: 0.05, ttl: 25, sound: 'wood', shapes: [box(0.42, 1.5)], look: [...stem(0, -1.5, 1.5, 0.42), ...bloom(0, -1.52)], finish: GREEN, dmg: 0, tick: pricks(THORN_LIMB, 3) });
defineKind('drywashSaguaro', {
  thorny: true, type: 'static', hp: 80, friction: 0.5, sound: 'wood',
  shapes: [box(0.42, TRUNK_H / 2)], look: [...stem(0, -TRUNK_H / 2, TRUNK_H / 2, 0.42), ...bloom(0, -TRUNK_H / 2 - 0.02)], finish: GREEN,
  tick: pricks(THORN, 6),
  death(sim, ent, by) {
    const p = ent.body.getPosition(), from = by ? sim.mechs.get(by)?.core?.body.getPosition().x : null, d = from != null && from > p.x ? -1 : 1;
    ghost(ent);
    sim.spawn('drywashLog', { x: p.x, y: p.y - 0.4, angle: d * 0.12, w: d * 1.6, vx: d * 0.8, owner: by });   // away from whoever cut it
    for (const a of ent.data.arms || []) if (!a.gone) sim.damage(a, 999, by);
  },
});

// ---- quicksand -------------------------------------------------------------------------------------------------
// A pit of it, flush with the floor. What stands on it goes down SINK m/s; over SAND_DEEP it is in over its wheels and the
// sand crushes it, a bite every SAND_EVERY seconds. A jump or a burst gets out at any depth; left alone the sand fills again.
// The sand that holds a body up is a slab that travels down the pit, so every browser's own sim stands on it too.
export const SINK = 0.6, SAND_FILL = 1.1, SAND_DEEP = 1.1, SAND_MOST = 2.2, SAND_DMG = 9, SAND_EVERY = 0.6;
const SAND = { metal: 'sand', tint: 0xb98f52, detail: 'plain', rust: 0.1 };
defineKind('drywashSink', { type: 'kinematic', friction: 0.95, restitution: 0, dmg: 0, sound: 'stone', shapes: [box(2.94, 0.3)], finish: SAND });
defineKind('drywashQuicksand', {
  type: 'static', sensor: true, mask: 0,
  shapes: [box(2.98, 1.46)],
  look: [box(2.98, 1.46), ...[[1.1, -0.9, -1.2], [0.8, 1.2, -0.85], [1.4, 0.2, -0.4]].map(([w, x, y]) => poly([[x - w, y], [x - w * 0.4, y - 0.09], [x + w * 0.5, y - 0.07], [x + w, y], [x, y + 0.05]], { finish: { ...SAND, tint: 0xdab876, over: 1 } }))],
  finish: { ...SAND, tint: 0x9d7640 },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), slab = d.slab;
    if (!slab || slab.gone) return;
    const top = p.y - 1.5 + d.deep, on = new Set();
    // (by where it is, not by touch: a walker's legs hold it up without one)
    for (const e of sim.entsInRect(p.x - 2.7, top - 0.75, p.x + 2.7, top + 0.05)) {
      if (e === slab || !loose(e) || e.mech && !(e.kind.vital || e.kind.hull)) continue;
      const c = e.body.getWorldCenter();
      if (c.y < top && Math.abs(c.x - p.x) < 3) on.add(e.mech ? e.mech.core : e);
    }
    d.deep = on.size ? Math.min(SAND_MOST, d.deep + SINK * DT) : Math.max(0, d.deep - SAND_FILL * DT);
    driveTo(slab.body, p.x, p.y - 1.5 + d.deep + 0.3);
    for (const e of on) { e.body.setAwake(true); if (d.deep > SAND_DEEP) strike(sim, ent, e, SAND_DMG, SAND_EVERY); }
  },
});

// ---- what is waiting to come down --------------------------------------------------------------------------------
// Loose rock and a whole boulder. They hurt by how fast they were going when they met something: nothing at a roll.
export const ROCK_DMG = 13, BOULDER_DMG = 36, FALLS_AT = 5;
const CLAY = { metal: 'rock', tint: 0xb8764e, detail: 'plain', rust: 0.15 }, CRUST = { ...CLAY, tint: 0xd8a878, over: 1 };
const crushes = (dmg) => (sim, ent) => {
  const was = ent.data.v || 0, by = sender(sim, ent), v = ent.body.getLinearVelocity();
  if (was > FALLS_AT) for (const [e, c] of touching(ent)) {
    if (!loose(e) || e.kind.name === ent.kind.name) continue;
    const w = c.getWorldManifold(null)?.points?.[0];
    strike(sim, ent, e, dmg, 0.8, w?.x, w?.y, by);
  }
  ent.data.v = Math.hypot(v.x, v.y);
};
defineKind('drywashRock', { hp: 70, density: 1.8, friction: 0.7, restitution: 0.1, ttl: 14, dmg: 0, sound: 'stone', shapes: [ngon(6, 0.52, 0, 0, 0.35)], finish: CLAY, tick: crushes(ROCK_DMG) });
defineKind('drywashBoulder', { hp: 260, density: 2, friction: 0.7, restitution: 0.08, ttl: 25, dmg: 0, sound: 'stone', shapes: [ngon(8, 1.3, 0, 0, 0.2)], finish: CLAY, tick: crushes(BOULDER_DMG) });

// Either lets go when it is broken, or SLIP seconds after somebody climbs on to it: it creaks and sheds dust first.
export const SLIP = 0.8;
const watch = (sim, ent) => {
  const d = ent.data, p = ent.body.getPosition();
  if (!d.go) for (const [e] of touching(ent)) if (e.mech && (e.kind.vital || e.kind.hull) && e.body.getPosition().y < p.y) { d.go = sim.tick + ticks(SLIP); d.by = sim.creditOfMech(e.mech); }
  if (!d.go) return;
  if ((d.go - sim.tick) % 12 === 0) { sim.emit({ t: 'biome', b: ID, k: 'crack', x: p.x + d.dir * 0.8, y: p.y + 0.9, w: 1.5 }); thud(sim, p.x, p.y, 14); }
  if (sim.tick >= d.go) sim.damage(ent, ent.hp + 1, d.by || 0);
};
const letGo = (sim, ent, what) => {
  const p = ent.body.getPosition(), d = ent.data.dir;
  ghost(ent);
  sim.emit({ t: 'biome', b: ID, k: 'slide', x: p.x + d, y: p.y, w: 2.5 });
  thud(sim, p.x, p.y, 70);
  for (const [kind, x, y, vx] of what) sim.spawn(kind, { x: p.x + d * x, y: p.y + y, vx: d * vx, vy: -0.5, w: d * vx * 0.8, owner: ent.data.owed || 0 });
};
// A slide: slabs and scree heaped at the lip of a drop behind one timber wedge. (3 m long, 2.6 high, the drop to the right)
const slideLook = [
  poly([[-1.45, 1.3], [-1.45, -0.1], [-0.9, -0.75], [0.1, -0.5], [1.15, 0.75], [1.2, 1.3]]),
  poly([[-1.4, -0.1], [-1.25, -0.5], [0.35, 0.0], [0.25, 0.35]], { finish: CRUST }), poly([[-1.35, 0.5], [-1.3, 0.2], [0.75, 0.62], [0.7, 0.92]], { finish: CRUST }),
  ngon(6, 0.45, -0.95, -0.85, 0.2, { finish: { ...CLAY, over: 2, tint: 0xc07c52 } }), ngon(6, 0.5, -0.1, -0.5, 0.5, { finish: { ...CLAY, over: 2, tint: 0xa86440 } }), ngon(5, 0.38, 0.55, 0.15, 0.1, { finish: { ...CLAY, over: 2, tint: 0xc07c52 } }),
  box(0.13, 0.62, 1.22, 0.72, 0.28, { finish: { metal: 'wood', detail: 'plain', rust: 0.3, over: 3 } }), box(0.34, 0.12, 1.1, 1.18, 0, { finish: { metal: 'wood', detail: 'plain', rust: 0.45, over: 3 } }),
];
const slideShapes = [poly([[-1.45, 1.3], [-1.45, -0.6], [-0.9, -1.2], [0.1, -0.85], [0.95, 0.05], [1.4, 1.3]])];
// A balanced rock: a boulder on a neck of softer bed worn almost through.
const NECK = { finish: { ...CLAY, tint: 0x96593a } }, neck = [poly([[-0.75, 2.05], [-0.22, 1.2], [0.24, 1.2], [0.8, 2.05]], NECK), poly([[-0.22, 1.2], [-0.34, 0.45], [0.38, 0.45], [0.24, 1.2]], NECK)];
const balanced = [ngon(8, 1.3, 0, -0.7, 0.2), ...neck];
for (const [side, flip] of [['R', (l) => l], ['L', flipX]]) {
  defineKind('drywashSlide' + side, {
    type: 'static', hp: 45, friction: 0.8, sound: 'stone', shapes: flip(slideShapes), look: flip(slideLook), finish: CLAY, tick: watch,
    death(sim, ent, by) { ent.data.owed = by; letGo(sim, ent, [['drywashRock', 0.95, 0.5, 4.5], ['drywashRock', 0.2, -0.1, 5], ['drywashRock', -0.75, 0.3, 4], ['drywashRock', -0.7, -0.75, 5.5], ['drywashRock', 0.1, 0.8, 3.5]]); },
  });
}
defineKind('drywashBalanced', {
  type: 'static', hp: 35, friction: 0.8, sound: 'stone', shapes: balanced, finish: CLAY, tick: watch,
  death(sim, ent, by) { ent.data.owed = by; letGo(sim, ent, [['drywashBoulder', 0.3, -0.7, 5]]); },
});

// ---- dynamite --------------------------------------------------------------------------------------------------
// A crate of it, loose, that goes up when it is broken or burnt; and the plunger wired to it. Leaning on the handle sets it
// off FUSE seconds later, wherever the crate has got to, to the credit of whoever did it.
export const FUSE = 1.2, CHARGE_R = 5.5, CHARGE_DMG = 40;
const STICK = { metal: 'enamel', tint: 0xb8322a, detail: 'plain', rust: 0.1, over: 1 }, BAND = { metal: 'dark', detail: 'plain', rust: 0.3, over: 2 };
defineKind('drywashCharge', {
  hp: 14, density: 0.7, friction: 0.8, restitution: 0.05, flammable: true, sound: 'wood',
  shapes: [box(0.7, 0.5)],
  look: [box(0.7, 0.5), ...[-0.42, -0.14, 0.14, 0.42].map((x) => box(0.12, 0.44, x, -0.34, 0, { finish: STICK })), box(0.64, 0.07, 0, -0.3, 0, { finish: BAND }), box(0.7, 0.07, 0, 0.1, 0, { finish: { metal: 'wood', detail: 'plain', rust: 0.1, over: 2 } }), box(0.035, 0.2, 0.05, -0.92, 0.3, { finish: BAND })],
  finish: { metal: 'wood', detail: 'plain', rust: 0.4 },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition();
    if (!d.lit) return;
    if ((d.lit - sim.tick) % 10 === 0) sim.emit({ t: 'biome', b: ID, k: 'spit', x: p.x, y: p.y - 0.9 });
    if (sim.tick >= d.lit) sim.damage(ent, ent.hp + 1, d.by || 0);
  },
  death(sim, ent, by) {
    const p = ent.body.getPosition();
    ghost(ent);
    sim.explode(p.x, p.y - 0.1, CHARGE_R, CHARGE_DMG, 26, by || sim.creditOf(ent));
    sim.emit({ t: 'biome', b: ID, k: 'slide', x: p.x, y: p.y, w: 3 });
  },
});
defineKind('drywashHandle', {
  type: 'kinematic', friction: 0.8, dmg: 0, sound: 'wood',
  shapes: [box(0.5, 0.09, 0, -0.35), box(0.07, 0.35)],
  finish: { metal: 'wood', detail: 'plain', rust: 0.2 },
});
defineKind('drywashPlunger', {
  type: 'static', friction: 0.7, sound: 'wood',
  shapes: [box(0.42, 0.42)],
  look: [box(0.42, 0.42), box(0.46, 0.07, 0, -0.36, 0, { finish: { metal: 'brass', detail: 'plain', rust: 0.3, over: 1 } }), box(0.46, 0.07, 0, 0.34, 0, { finish: { metal: 'brass', detail: 'plain', rust: 0.3, over: 1 } }), box(0.22, 0.12, 0, 0, 0, { finish: STICK })],
  finish: { metal: 'wood', detail: 'plain', rust: 0.35 },
  tick(sim, ent) {
    const d = ent.data, h = d.handle, p = ent.body.getPosition();
    if (!h || h.gone) return;
    if (!d.down) {
      // whoever leans on it, or what they have thrown on to it (not what merely rolls there)
      for (const [e] of [...touching(h), ...touching(ent)]) {
        if (!loose(e) || !e.mech && (!sim.creditOf(e) || Math.hypot(e.body.getLinearVelocity().x, e.body.getLinearVelocity().y) < 2)) continue;
        d.down = sim.tick;
        thud(sim, p.x, p.y, 20);
        const c = d.charge;
        if (c && !c.gone && !c.data.lit) {
          const q = c.body.getPosition();
          c.data.lit = sim.tick + ticks(FUSE); c.data.by = sim.creditOf(e);
          sim.emit({ t: 'biome', b: ID, k: 'fuse', x: p.x, y: p.y, x2: q.x, y2: q.y, s: FUSE });
        }
        break;
      }
    }
    const t = d.down ? Math.min(1, (sim.tick - d.down) / 8) : 0;
    driveTo(h.body, p.x, p.y - 0.72 + t * 0.42);
  },
});

// ---- tumbleweed ------------------------------------------------------------------------------------------------
// Dry brush, all but weightless. The wash has a wind: every GUST seconds it blows one way or the other, and they go with
// it. They burn, and carry the fire with them.
export const GUST = 9;
// (a tangle: twigs laid across it every way, none through the middle)
const twigs = Array.from({ length: 17 }, (_, i) => { const a = i * 2.4, o = 0.1 + ((i * 7) % 17) / 17 * 0.5, l = Math.sqrt(0.56 - o * o); return box(l, 0.032, -Math.sin(a) * o, Math.cos(a) * o, a, { finish: { metal: 'wood', tint: i % 3 ? 0xc89a5c : 0xe8c88c, detail: 'plain', rust: 0, over: 1 + (i % 3) } }); });
defineKind('drywashTumbleweed', {
  hp: 14, density: 0.12, friction: 0.9, restitution: 0.45, angularDamping: 0.05, flammable: true, sound: 'wood',
  shapes: [ngon(8, 0.7)],
  look: [ngon(9, 0.46, 0, 0, 0.2, { finish: { metal: 'wood', tint: 0x6e4e2c, detail: 'plain', rust: 0.3 } }), ...twigs],
  finish: { metal: 'wood', tint: 0xa87c48, detail: 'plain', rust: 0.2 },
  tick(sim, ent) {
    const t = sim.tick / TICK_RATE, n = Math.floor(t / GUST), u = t / GUST - n;
    if (u > 0.4) return;
    const v = ent.body.getLinearVelocity(), want = (n & 1 ? -1 : 1) * 8 * Math.sin((u / 0.4) * Math.PI);
    if (Math.abs(v.x) < Math.abs(want) || v.x * want < 0) ent.body.setLinearVelocity(Vec2(v.x + want * 2.2 * DT, v.y));
    ent.body.setAwake(true);
  },
});

// ---- placing them ----------------------------------------------------------------------------------------------
const waiting = new WeakMap();   // sim -> the last crate set down, for the plunger that comes after it
export const makers = {
  drywashSaguaro: (sim, f) => {
    const y = f.y - TRUNK_H / 2 + 0.05, s = f.flip ? -1 : 1;
    const arms = [sim.spawn(s > 0 ? 'drywashArmR' : 'drywashArmL', { x: f.x + s * 0.4, y: y + 0.2 }), sim.spawn(s > 0 ? 'drywashArmL' : 'drywashArmR', { x: f.x - s * 0.4, y: y - 0.45 })];
    return [sim.spawn('drywashSaguaro', { x: f.x, y, data: { arms } }), ...arms];
  },
  drywashQuicksand: (sim, f) => {
    const slab = sim.spawn('drywashSink', { x: f.x, y: f.y + 0.3 });
    return [sim.spawn('drywashQuicksand', { x: f.x, y: f.y + 1.5, data: { slab, deep: 0 } }), slab];
  },
  drywashSlide: (sim, f) => [sim.spawn(f.dir > 0 ? 'drywashSlideR' : 'drywashSlideL', { x: f.x, y: f.y - 1.3, data: { dir: f.dir } })],
  drywashBalanced: (sim, f) => [sim.spawn('drywashBalanced', { x: f.x, y: f.y - 2.05, data: { dir: f.dir } })],
  drywashCharge: (sim, f) => { const ent = sim.spawn('drywashCharge', { x: f.x, y: f.y - 0.52 }); waiting.set(sim, ent); return [ent]; },
  drywashPlunger: (sim, f) => {
    const y = f.y - 0.42, handle = sim.spawn('drywashHandle', { x: f.x, y: y - 0.72 }), charge = waiting.get(sim);
    return [sim.spawn('drywashPlunger', { x: f.x, y, data: { handle, charge: charge && !charge.gone && Math.hypot(charge.body.getPosition().x - f.x, charge.body.getPosition().y - y) < 20 ? charge : null } }), handle];
  },
  drywashTumbleweed: (sim, f) => [sim.spawn('drywashTumbleweed', { x: f.x, y: f.y - 0.72 })],
};
export const props = [];
