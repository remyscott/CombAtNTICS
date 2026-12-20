// What only the Cold Store has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim. The browser draws the frost, the jets and the cracks from the events (public/js/render/biomes/coldstore.js).
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, KINDS, box, poly, circle } from '../kinds.js';
import { DT } from '../constants.js';
import { ticks, loose, driveTo, smooth, touching, hurtTouching, fling, liftOf, cycle } from './partkit.js';

const say = (sim, k, x, y, more) => sim.emit({ t: 'biome', b: 'coldstore', k, x: +x.toFixed(2), y: +y.toFixed(2), ...more });
const fin = (metal, rust = 0, tint = undefined, extra = {}) => ({ finish: { metal, detail: 'plain', rust, ...(tint != null && { tint }), ...extra } });
const CLEAR_ICE = fin('ice').finish, BLUE_ICE = fin('ice', 0, 0x8cc4e6).finish, RIME = fin('ice', 0, 0xf0f8ff).finish;
const PIPE = fin('galvanised', 0.25).finish, DARK = fin('dark', 0.3).finish, SKIN = fin('glass', 0, 0xbfe6f8).finish;

// What freezes: every loose thing given loses `k` of its speed over 4 m/s each tick, stops burning, and takes `hurt`.
function freeze(sim, ents, { k, hurt = 0, by = 0, push = 0 }) {
  const done = new Set();
  for (const e of ents) {
    const t = e.mech ? e.mech.core : e;
    if (done.has(t) || !loose(e)) continue;
    done.add(t);
    const v = t.body.getLinearVelocity(), s = Math.hypot(v.x, v.y), f = s > 4 ? 1 - k * (1 - 4 / s) : 1;
    for (const b of e.mech ? e.mech.ents : [e]) { const w = b.body.getLinearVelocity(); b.body.setLinearVelocity(Vec2(w.x * f + push, w.y * f)); b.body.setAwake(true); }
    if (!hurt) continue;
    sim.douse(t);
    if (e.mech || t.hp != null) sim.damage(t, hurt, by, 'energy');
  }
}

// ---- icicles ----------------------------------------------------------------------------------------------------
// A collar of rime that stays in the ceiling and grows an icicle. It shakes for ICICLE_SHAKE s when a mech comes under
// it, then drops, point first; shot, it drops at once, on the shooter's account. Another is out, half grown,
// ICICLE_REGROW s later, and whole as long again after that. data: { drop (m to the floor), size }
export const ICICLE_SHAKE = 0.7, ICICLE_REGROW = 7, ICICLE_DMG = 32, ICICLE_TOUCH = 9;
const UNDER = 1.5;                      // m either side of it a mech sets it off from
const SPIKE = [
  poly([[-0.5, 0], [0.5, 0], [0.36, 0.9], [-0.34, 0.9]], { finish: RIME }),
  poly([[-0.34, 0.9], [0.36, 0.9], [0.2, 1.9], [-0.2, 1.9]], { finish: CLEAR_ICE }),
  poly([[-0.2, 1.9], [0.2, 1.9], [0.03, 3.1]], { finish: BLUE_ICE }),
];
const GLINT = { color: 0x9fdcff, radius: 1.3, intensity: 0.25, light: false };
defineKind('coldstoreIcicleRoot', {
  type: 'static', sensor: true, mask: 0,
  shapes: [poly([[-0.95, -0.12], [0.95, -0.12], [0.55, 0.22], [-0.55, 0.22]]), poly([[-0.9, 0], [-0.6, 0], [-0.72, 0.7]]), poly([[0.6, 0], [0.88, 0], [0.76, 0.5]])],
  finish: RIME,
  tick(sim, ent) {
    const d = ent.data;
    // (what has let go falls from here, the step after: the one that hung is out of its way by then)
    if (d.fall) { const p = ent.body.getPosition(); sim.spawn('coldstoreIcicleFall', { x: p.x, y: p.y, vy: 5, ...d.fall }); d.fall = null; }
    if (d.ice && !d.ice.gone) {
      // half grown, it gives place to a whole one when its time is up
      if (d.whole || sim.tick < d.at || d.ice.data.shake) return;
      sim.despawn(d.ice);
      d.whole = true;
    } else if (d.ice) { d.ice = null; d.whole = false; d.at = sim.tick + ticks(ICICLE_REGROW); return; }
    else if (sim.tick < (d.at || 0)) return;
    else if (d.at) d.at = sim.tick + ticks(ICICLE_REGROW); else d.whole = true;
    const p = ent.body.getPosition();
    d.ice = sim.spawn('coldstoreIcicle', { x: p.x, y: p.y, scale: d.size * (d.whole ? 1 : 0.55), data: { x: p.x, y: p.y, drop: d.drop, root: ent } });
  },
});
const letGo = (ent, by = 0) => { ent.data.root.data.fall = { scale: ent.scale, data: { by } }; };
defineKind('coldstoreIcicle', {
  type: 'kinematic', hp: 16, friction: 0.1, dmg: 0, sound: 'stone', shapes: SPIKE, finish: CLEAR_ICE, glow: GLINT,
  tick(sim, ent) {
    const d = ent.data;
    hurtTouching(sim, ent, { dmg: ICICLE_TOUCH, prop: 0, every: 0.8, kick: 5 });
    if (d.shake) {
      if (sim.tick >= d.shake) { letGo(ent); sim.despawn(ent); } else driveTo(ent.body, d.x + Math.sin(sim.tick * 1.9) * 0.1, d.y);
      return;
    }
    if (sim.tick % 4) return;
    for (const m of sim.mechs.values()) {
      if (!m.alive || Math.abs(m.x - d.x) > UNDER || m.y < d.y + 1 || m.y > d.y + d.drop) continue;
      d.shake = sim.tick + ticks(ICICLE_SHAKE);
      say(sim, 'creak', d.x, d.y, { s: ent.scale });
      return;
    }
  },
  death(sim, ent, by) { letGo(ent, by); },
});
defineKind('coldstoreIcicleFall', {
  density: 0.35, gravityScale: 1.5, fixedRotation: true, friction: 0.1, dmg: 0, ttl: 6, sound: 'stone', shapes: SPIKE, finish: CLEAR_ICE, glow: GLINT,
  hit(sim, ent, other, at) {
    if (ent.data.done || (other && (other.kind.cat === 'proj' || other.kind.fx || other.kind.sensor))) return;
    ent.data.done = true;
    if (other) sim.damage(other.mech ? other.mech.core : other, (other.mech ? ICICLE_DMG : 70) * ent.scale, ent.data.by || 0, 'kinetic', at.x, at.y);
    say(sim, 'smash', at.x, at.y, { s: ent.scale });
    sim.despawn(ent);
  },
});

// ---- a burst coolant line -----------------------------------------------------------------------------------------
// A valve on a wall, its pipe split: it spits frost for JET_TELL s, then blows a freezing jet JET_LEN m along the floor
// for JET_BLOW s, every JET_PERIOD s. Shoot the valve off and it blows without stopping for RUPTURE_SECONDS, on the
// shooter's account, until it freezes shut. data: { dir (-1 | 1), phase }
export const JET_PERIOD = 4.5, JET_TELL = 0.8, JET_BLOW = 1.4, JET_LEN = 7.2, JET_DMG = 5, RUPTURE_SECONDS = 5;
const JET_EVERY = 0.25;
const blow = (sim, ent, by) => {
  const p = ent.body.getPosition(), dir = ent.data.dir, x0 = dir > 0 ? p.x : p.x - JET_LEN;
  const list = sim.entsInRect(x0, p.y - 1.1, x0 + JET_LEN, p.y + 1.1);
  if (list.length) freeze(sim, list, { k: 0.14, push: dir * 0.12, by, hurt: sim.tick % ticks(JET_EVERY) === 0 ? JET_DMG : 0 });
};
const PLATE = box(0.16, 0.95, 0.16, 0, 0, { finish: DARK });
defineKind('coldstoreJet', {
  type: 'static', hp: 40, dmg: 0, finish: PIPE,
  shapes: [
    PLATE,
    box(0.14, 1.3, 0.42, 0),                                                                           // the line down the wall
    poly([[0.5, -0.34], [0.95, -0.22], [0.95, 0.22], [0.5, 0.34]], fin('copper', 0.3)),                // the split, belled open
    circle(0.3, 0.42, -0.85, { finish: { metal: 'painted', tint: 0xc23a2e, detail: 'dome', rust: 0.2 } }),   // its hand wheel
    poly([[0.3, 0.34], [0.95, 0.22], [0.7, 0.75], [0.32, 1.05]], { finish: RIME }),
  ],
  glow: { color: 0x6fd3ff, radius: 1.6, intensity: 0.6, light: false },
  tick(sim, ent) {
    const d = ent.data, t = Math.round(cycle(sim, d, JET_PERIOD) * ticks(JET_PERIOD)), p = ent.body.getPosition();
    if (t === 0) say(sim, 'hiss', p.x + d.dir * 0.95, p.y, { d: d.dir, s: JET_TELL });
    if (t === ticks(JET_TELL)) say(sim, 'jet', p.x + d.dir * 0.95, p.y, { d: d.dir, s: JET_BLOW, l: JET_LEN - 0.95 });
    if (t >= ticks(JET_TELL) && t < ticks(JET_TELL + JET_BLOW)) blow(sim, ent, 0);
  },
  death(sim, ent, by = 0) {
    const p = ent.body.getPosition(), { dir, phase } = ent.data;
    sim.spawn('coldstoreRupture', { x: p.x, y: p.y, angle: ent.body.getAngle(), data: { dir, phase, by } });
    say(sim, 'jet', p.x + dir * 0.4, p.y, { d: dir, s: RUPTURE_SECONDS, l: JET_LEN - 0.4 });
  },
});
defineKind('coldstoreRupture', {
  type: 'static', sensor: true, mask: 0, ttl: RUPTURE_SECONDS, finish: PIPE,
  shapes: [PLATE, poly([[0.28, -1.3], [0.56, -1.3], [0.62, -0.4], [0.28, -0.25]]), poly([[0.28, 0.25], [0.66, 0.45], [0.56, 1.3], [0.28, 1.3]])],
  glow: { color: 0x6fd3ff, radius: 2.4, intensity: 0.9, light: false },
  tick(sim, ent) { blow(sim, ent, ent.data.by); },
  expire(sim, ent) { const p = ent.body.getPosition(), { dir, phase } = ent.data; sim.spawn('coldstoreJet', { x: p.x, y: p.y, angle: ent.body.getAngle(), data: { dir, phase } }); },
});

// ---- a flask of coolant ----------------------------------------------------------------------------------------------
// Loose and light. Broken, it leaves FOG_SECONDS of freezing fog, which slows and hurts whoever is in it and puts out
// what burns.
export const FOG_R = 4, FOG_SECONDS = 3.5, FOG_DMG = 4;
defineKind('coldstoreFog', {
  type: 'static', sensor: true, mask: 0, ttl: FOG_SECONDS,
  shapes: [circle(0.12)], finish: RIME, glow: { color: 0x9fdcff, radius: 4, intensity: 0.5, light: false },
  tick(sim, ent) {
    const p = ent.body.getPosition();
    freeze(sim, sim.entsInCircle(p.x, p.y, FOG_R), { k: 0.1, by: ent.data.by, hurt: (sim.tick - ent.born) % ticks(0.5) === 1 ? FOG_DMG : 0 });
  },
});
const FLASK = [
  poly([[-0.4, -0.35], [-0.22, -0.6], [0.22, -0.6], [0.4, -0.35], [0.4, 0.5], [0.3, 0.62], [-0.3, 0.62], [-0.4, 0.5]], fin('aluminium')),
  box(0.15, 0.14, 0, -0.72, 0, fin('brass', 0.1)),
];
defineKind('coldstoreFlask', {
  hp: 12, density: 0.5, friction: 0.5, restitution: 0.2, shapes: FLASK,
  look: [...FLASK, box(0.4, 0.16, 0, 0.02, 0, fin('painted', 0.1, 0x1f7fc4, { over: true }))],
  finish: { metal: 'aluminium', detail: 'plain', rust: 0 }, glow: { color: 0x6fd3ff, radius: 1.2, intensity: 0.5, light: false },
  death(sim, ent, by) {
    const p = ent.body.getPosition();
    sim.spawn('coldstoreFog', { x: p.x, y: p.y, data: { by: by || sim.creditOf(ent) } });
    say(sim, 'fog', p.x, p.y, { r: FOG_R, s: FOG_SECONDS });
  },
});

// ---- hanging loads ---------------------------------------------------------------------------------------------------
// A rail under the ceiling with two trolleys, each with a frozen bale on a hook. Every RAIL_PERIOD s the line jerks along
// RAIL_STEP m and back, and the bales swing: they shove, and hurt whoever they catch. Shoot a trolley off the rail and
// its bale comes down, on the shooter's account. What is lost is hung again RAIL_RESTOCK s later.
export const RAIL_PERIOD = 5, RAIL_STEP = 4, RAIL_RESTOCK = 16, BALE_DMG = 30;
const HANG = 3.1;                      // m from the trolley down to the middle of its bale
const jerk = (v) => smooth(Math.max(0, Math.min(1, v / 0.17)));
const stepAt = (u) => (u < 0.5 ? jerk(u - 0.1) : 1 - jerk(u - 0.6));
const trolleyX = (sim, d, i) => d.x + (i ? 2.9 : -2.9) + (stepAt(cycle(sim, d, RAIL_PERIOD)) - 0.5) * RAIL_STEP;
defineKind('coldstoreRail', {
  type: 'static', sensor: true, mask: 0, finish: PIPE,
  shapes: [box(7.3, 0.1, 0, 0.5), ...[-6.8, -2.3, 2.3, 6.8].map((x) => box(0.09, 0.28, x, 0.22, 0, { finish: DARK })), ...[-7.2, 7.2].map((x) => box(0.12, 0.3, x, 0.5, 0, fin('hazard', 0.2)))],
  tick(sim, ent) {
    const d = ent.data;
    for (const [i, t] of d.line.entries()) {
      const there = t.trolley && !t.trolley.gone;
      if (there && !t.load.gone) continue;
      if (!t.at) t.at = sim.tick + ticks(RAIL_RESTOCK);
      if (sim.tick < t.at) continue;
      if (there) sim.despawn(t.trolley);
      d.line[i] = hang(sim, ent, i);
    }
  },
});
defineKind('coldstoreTrolley', {
  type: 'kinematic', hp: 18, dmg: 0, friction: 0.3, finish: DARK,
  shapes: [box(0.42, 0.16, 0, 0, 0, fin('painted', 0.3, 0xd8a020)), circle(0.15, -0.26, -0.2), circle(0.15, 0.26, -0.2)],
  tick(sim, ent) { const d = ent.data; driveTo(ent.body, trolleyX(sim, d, d.i), d.y); },
  death(sim, ent, by) { const l = ent.data.load; if (!l.gone) { l.data.falls = true; l.data.by = by || 0; l.body.setAwake(true); } },
});
const HOOK = [0.07, 1.2, 0, -1.9, 0], SACK = [[-0.62, -0.75], [0.62, -0.75], [0.8, -0.5], [0.8, 0.95], [-0.8, 0.95], [-0.8, -0.5]];
const BALE = [box(...HOOK, { density: 0.3, finish: DARK }), poly(SACK, fin('panel', 0.15, 0xc4d2dc)), box(0.9, 0.11, 0, 1.04, 0, fin('wood', 0.3))];
const strap = (y) => box(0.8, 0.07, 0, y, 0, fin('painted', 0.2, 0x1f7fc4, { over: true }));
defineKind('coldstoreBale', {
  interp: true,                          // (hung by the server's own joint, so drawn from snapshots, as chains are)
  hp: 120, density: 1.5, friction: 0.25, restitution: 0.1, dmg: 1, angularDamping: 0.15, shapes: BALE,
  look: [...BALE, strap(0.05), strap(0.6), poly([[-0.84, -0.5], [-0.6, -0.84], [0.6, -0.84], [0.84, -0.5], [0.45, -0.28], [-0.4, -0.28]], { finish: { ...RIME, over: true } })],
  finish: { metal: 'panel', detail: 'plain', rust: 0.15 },
  // off the rail, the first thing it lands on has the whole weight of it
  hit(sim, ent, other, at) {
    const d = ent.data;
    if (!d.falls || (other && (other.kind.cat === 'proj' || other.kind.fx || other.kind.sensor || other.kind.name === 'coldstoreTrolley'))) return;
    d.falls = false;
    if (other) sim.damage(other.mech ? other.mech.core : other, other.mech ? BALE_DMG : 90, d.by, 'kinetic', at.x, at.y);
  },
});
function hang(sim, rail, i) {
  const d = rail.data, x = trolleyX(sim, d, i), y = d.y + 0.82;
  const load = sim.spawn('coldstoreBale', { x, y: y + HANG });
  const trolley = sim.spawn('coldstoreTrolley', { x, y, data: { x: d.x, y, phase: d.phase, i, load } });
  sim.world.createJoint(new RevoluteJoint({}, trolley.body, load.body, Vec2(x, y)));
  return { load, trolley, at: 0 };
}

// ---- thin ice --------------------------------------------------------------------------------------------------------
// A skin over a hole in the lake. It holds a mech THIN_HOLDS s, cracking, then lets it through into the water; a hard hit
// breaks it at once. It freezes over again THIN_REFREEZE s later, when nobody is in the hole.
export const THIN_HOLDS = 1.1, THIN_REFREEZE = 12;
defineKind('coldstoreThin', {
  type: 'static', hp: 45, friction: 0.04, restitution: 0, sound: 'stone', shapes: [box(2.25, 0.2)], finish: SKIN,
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), was = d.stood || 0;
    const stood = touching(ent).some(([e]) => e.mech && (e.kind.vital || e.kind.hull) && e.body.getPosition().y < p.y);
    d.stood = stood ? was + 1 : Math.max(0, was - 0.5);
    for (const at of [0.1, 0.45, 0.75]) { const n = ticks(THIN_HOLDS * at); if (was < n && d.stood >= n) say(sim, 'crack', p.x, p.y, { n: at }); }
    if (d.stood >= ticks(THIN_HOLDS)) sim.damage(ent, ent.hp + 1, 0, 'kinetic');
  },
  death(sim, ent) { const p = ent.body.getPosition(); say(sim, 'smash', p.x, p.y, { s: 1.2, w: 2 }); sim.spawn('coldstoreRefreeze', { x: p.x, y: p.y }); },
});
defineKind('coldstoreRefreeze', {
  type: 'static', sensor: true, mask: 0, ttl: THIN_REFREEZE, finish: SKIN,
  shapes: [poly([[-2.25, -0.2], [-1.8, -0.2], [-2, 0.16], [-2.25, 0.2]]), poly([[1.7, -0.2], [2.25, -0.2], [2.25, 0.2], [1.95, 0.18]])],   // what is left round the edge
  expire(sim, ent) {
    const p = ent.body.getPosition(), busy = sim.entsInRect(p.x - 2.25, p.y - 0.8, p.x + 2.25, p.y + 0.8).some((e) => e !== ent && loose(e));
    const next = sim.spawn(busy ? 'coldstoreRefreeze' : 'coldstoreThin', { x: p.x, y: p.y });
    if (busy) next.ttl = ticks(1.5);
  },
});

// ---- the glaze on the slide: all but frictionless, laid on a slope of one in two --------------------------------------
// Legs and wheels find no hold on it either: what stands on it is swept downhill, faster and faster up to GLAZE_TOP m/s.
// (What it had gathered is kept from one step to the next, so feet that brake are no use.) The way up is to jump or fly.
export const GLAZE_PULL = 13, GLAZE_TOP = 14;
const gathered = new WeakMap();         // thing -> { tick, v }: the speed it went downhill at when last on any sheet
for (const len of [4, 7]) {               // cells of slope it covers
  const hw = len * 1.5 * Math.sqrt(1.25) / 2;
  defineKind('coldstoreGlaze' + len, {
    type: 'static', friction: 0.001, restitution: 0, shapes: [box(hw, 0.13)], finish: BLUE_ICE,
    tick(sim, ent) {
      const a = ent.body.getAngle(), s = Math.sign(a), ux = Math.cos(a) * s, uy = Math.abs(Math.sin(a)), done = new Set();
      for (const [e] of touching(ent)) {
        const t = e.mech ? e.mech.core : e;
        if (done.has(t) || !loose(e)) continue;
        done.add(t);
        const v = t.body.getLinearVelocity();
        const now = v.x * ux + v.y * uy, was = gathered.get(t);
        const want = Math.min(GLAZE_TOP, Math.max(now, was && sim.tick - was.tick <= 2 ? was.v : now) + (was?.tick === sim.tick ? 0 : GLAZE_PULL * DT));
        gathered.set(t, { tick: sim.tick, v: want });
        if (want > now) fling(e, v.x + ux * (want - now), v.y + uy * (want - now));
      }
    },
    look: [box(hw, 0.13), box(hw, 0.04, 0, -0.09, 0, { finish: { ...RIME, over: true } })],
  });
}

const one = (e) => [e];
export const makers = {
  coldstoreIcicle: (sim, f) => one(sim.spawn('coldstoreIcicleRoot', { x: f.x, y: f.y, scale: f.size, data: { drop: f.drop, size: f.size } })),
  coldstoreJet: (sim, f) => one(sim.spawn('coldstoreJet', { x: f.x, y: f.y, angle: f.dir > 0 ? 0 : Math.PI, data: { dir: f.dir, phase: f.phase } })),
  coldstoreFlask: (sim, f) => one(sim.spawn('coldstoreFlask', { x: f.x, y: f.y - liftOf(KINDS.coldstoreFlask) })),
  coldstoreRail: (sim, f) => {
    const rail = sim.spawn('coldstoreRail', { x: f.x, y: f.y, data: { x: f.x, y: f.y, phase: f.phase, line: [] } });
    rail.data.line = [hang(sim, rail, 0), hang(sim, rail, 1)];
    return [rail, ...rail.data.line.flatMap((t) => [t.trolley, t.load])];
  },
  coldstoreThin: (sim, f) => one(sim.spawn('coldstoreThin', { x: f.x, y: f.y + 0.2 })),
  coldstoreGlaze: (sim, f) => one(sim.spawn('coldstoreGlaze' + f.len, { x: f.x, y: f.y, angle: (f.dir > 0 ? 1 : -1) * Math.atan(0.5) })),
};
export const props = [];
