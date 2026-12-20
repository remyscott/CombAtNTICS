// What only the Slagfall has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   slagfall   a spout in the roof of a chute. It dribbles for FALL_TELL s, then pours for FALL_POUR: a curtain that
//              shuts the gallery, burns and bears down what is in it
//   hornito    a chimney of welded spatter. Its throat swells for HORNITO_TELL s, then it lobs burning gobs, which
//              splash where they land; a blade sends one back
//   crust      slag skinned over with rock. A mech standing on it cracks it: it glows, and lets go CRUST_HOLDS s later.
//              It skins over again
//   column     basalt standing free. Broken, it comes down whole, away from whoever broke it, on whatever is there,
//              and lies as a bridge or as cover until it is broken up into its drums
// A round, a blade or a ram on a spout or a hornito sets it off early, and what it burns then is that pilot's doing.
import { Vec2 } from 'planck';
import { defineKind, box, poly } from '../kinds.js';
import { TICK_RATE, KILL_CREDIT_SECONDS } from '../constants.js';
import { ticks, loose, touching, hurtOnce, fling } from './partkit.js';

const FIRE = { type: 'energy', elem: 'fire' };
const BASALT = { metal: 'basalt', detail: 'plain', rust: 0.15 };
const lit = (tint) => ({ metal: 'enamel', tint, detail: 'plain', rust: 0 });   // (enamel shows some of its colour unlit)
const HOT = lit(0xffc24a), MOLTEN = lit(0xff6a18), DULL = lit(0xb8350c), SCAB = { metal: 'basalt', tint: 0x2c2624, detail: 'plain', rust: 0.4 };
const tell = (sim, k, o) => sim.emit({ t: 'biome', b: 'slagfall', k, ...o });

// Burns `e`, in the name of `by`, who set this off (0: nobody; it is then whoever knocked it in here).
const burn = (sim, ent, e, o, by = 0) => hurtOnce(sim, ent, e, { ...FIRE, every: 0.5, ...o, by: e.mech?.pid === by ? 0 : by });

// Something that goes off by the clock, or sooner when it is struck: shut, then a tell, then `active` seconds of it.
// data: { period, phase (s) } and, kept here: t (ticks to the next tell), by (who struck it).
function clockwork(sim, ent, tellS, active, on) {
  const d = ent.data;
  d.t ??= ticks((d.phase || 0) % (d.period - tellS - active) + 0.5);
  d.t--;
  if (d.t === 0) on.tell();
  else if (d.t < 0 && d.t === -ticks(tellS)) on.start();
  if (d.t <= -ticks(tellS) && d.t > -ticks(tellS + active)) on.run?.();
  if (d.t <= -ticks(tellS + active)) { on.stop?.(); d.by = 0; d.t = ticks(d.period - tellS - active); }
}
// (not again in the second after it has stopped)
const STRUCK = 4;   // m/s a blow has to come at
function struck(sim, ent, other) {
  const d = ent.data, full = ticks(d.period) - ticks(ent.kind.busy);
  if (!other || other.gone || other.kind.fx || other.kind.name.startsWith('slagfall') || !(d.t > 1) || d.t > full - TICK_RATE) return;
  const v = other.body.getLinearVelocity();
  if (other.kind.cat !== 'proj' && Math.hypot(v.x, v.y) < STRUCK) return;
  d.by = sim.creditOf(other);
  d.t = 1;
}

// ---- the slagfall ----------------------------------------------------------------------------------------------

export const FALL_TELL = 1.2, FALL_POUR = 2.8, FALL_DMG = 18, FALL_HW = 1.2;
// The pour comes in lengths of 8, 4, 2 and 1 cells, so a fall of any height is a few of them end to end: the stream, and
// the thread that runs before it.
const LENGTHS = [8, 4, 2, 1];
for (const n of LENGTHS) {
  const h = n * 0.75, big = n >= 4;
  defineKind('slagfallPour' + n, {
    type: 'static', sensor: true, mask: 0, noProj: true,
    shapes: [box(FALL_HW, h)],
    // (side by side: of two pieces that overlap, the wider one is what shows)
    look: [[0.12, -1.08, DULL], [0.3, -0.66, MOLTEN], [0.34, -0.02, HOT], [0.32, 0.64, MOLTEN], [0.12, 1.08, DULL]].map(([w, x, finish]) => box(w, h, x, 0, 0, { finish })),
    finish: MOLTEN, glow: { color: 0xff6416, radius: big ? 7 : 3, intensity: 1.1, light: big },
  });
  defineKind('slagfallThread' + n, {
    type: 'static', sensor: true, mask: 0, noProj: true,
    shapes: [box(0.11, h)],
    finish: HOT, glow: { color: 0xff8a3a, radius: 1.4, intensity: 0.5, light: false },
  });
}
const lay = (sim, name, x, y, h) => {
  const out = [];
  let left = Math.round(h / 1.5);
  for (const n of LENGTHS) while (left >= n) { out.push(sim.spawn(name + n, { x, y: y + n * 0.75 })); y += n * 1.5; left -= n; }
  return out;
};
const clearAway = (sim, d) => { for (const e of d.stream || []) sim.despawn(e); d.stream = null; };

// The spout: a lip of basalt teeth round a glowing throat. (x, y): the middle of the roof it hangs from.
defineKind('slagfallSpout', {
  type: 'static', friction: 0.6, busy: FALL_TELL + FALL_POUR,
  shapes: [poly([[-2, -0.5], [-0.75, -0.5], [-0.95, 0.75], [-1.45, 1.05], [-1.9, 0.5]]), poly([[0.75, -0.5], [2, -0.5], [1.9, 0.35], [1.35, 0.85], [0.95, 0.6]]), box(0.8, 0.3, 0, -0.2)],
  look: [
    box(1.1, 0.32, 0, -0.12, 0, { finish: DULL }), box(0.75, 0.2, 0, 0.08, 0, { finish: MOLTEN }),
    poly([[-2, -0.5], [-0.75, -0.5], [-0.95, 0.75], [-1.45, 1.05], [-1.9, 0.5]]), poly([[0.75, -0.5], [2, -0.5], [1.9, 0.35], [1.35, 0.85], [0.95, 0.6]]),
    poly([[-1.3, -0.5], [-0.75, -0.5], [-0.95, 0.75], [-1.2, 0.5]], { finish: SCAB }), poly([[0.75, -0.5], [1.2, -0.5], [1.15, 0.4], [0.95, 0.6]], { finish: SCAB }),
  ],
  finish: BASALT, glow: { color: 0xff6416, radius: 2.4, intensity: 0.7, light: false },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), y1 = p.y + d.h;
    clockwork(sim, ent, FALL_TELL, FALL_POUR, {
      tell() { d.stream = lay(sim, 'slagfallThread', p.x, p.y, d.h); tell(sim, 'dribble', { x: p.x, y: p.y, h: d.h }); },
      start() { clearAway(sim, d); d.stream = lay(sim, 'slagfallPour', p.x, p.y, d.h); tell(sim, 'pour', { x: p.x, y: p.y, h: d.h, dur: FALL_POUR }); },
      run() {
        for (const e of sim.entsInRect(p.x - FALL_HW, p.y, p.x + FALL_HW, y1)) {
          if (!loose(e)) continue;
          burn(sim, ent, e, { dmg: FALL_DMG, prop: 30 }, d.by);
          if (e.gone) continue;
          const v = e.body.getLinearVelocity();   // it bears down on what it runs over
          if (v.y < 14) e.body.setLinearVelocity(Vec2(v.x, v.y + 0.7));
          e.body.setAwake(true);
        }
      },
      stop() { clearAway(sim, d); },
    });
  },
  hit: struck,
});

// ---- the hornito -----------------------------------------------------------------------------------------------

export const HORNITO_TELL = 1, GOB_DMG = 12, MOUTH_DMG = 16, GOBS = 3, SPLASH_SECONDS = 2.2;
const HORNITO_H = 2.1;
defineKind('slagfallBlister', {   // the throat swelling before it throws
  type: 'static', sensor: true, mask: 0, noProj: true,
  shapes: [poly([[-0.62, 0.2], [-0.5, -0.28], [-0.2, -0.55], [0.2, -0.55], [0.5, -0.28], [0.62, 0.2]])],
  look: [poly([[-0.62, 0.2], [-0.5, -0.28], [-0.2, -0.55], [0.2, -0.55], [0.5, -0.28], [0.62, 0.2]]), poly([[-0.3, 0.1], [-0.18, -0.32], [0.14, -0.36], [0.3, 0.1]], { finish: HOT })],
  finish: MOLTEN, glow: { color: 0xff8a3a, radius: 4.5, intensity: 1.2 },
});
const cone = (k, y0, y1, w0, w1, lean = 0) => poly([[-w1 + lean, y0], [w1 + lean, y0], [w0, y1], [-w0 * k, y1]]);
defineKind('slagfallHornito', {
  type: 'static', friction: 0.7, busy: HORNITO_TELL + 0.2, sound: 'stone',
  shapes: [cone(1.05, 0.2, 1.05, 1.75, 1.25), cone(1, -0.55, 0.2, 1.25, 0.86), cone(1, -1.05, -0.55, 0.86, 0.62, 0.04)],
  // lumps of spatter, welded one over another, round a throat that glows
  look: [
    poly([[-0.5, -1.12], [0.5, -1.12], [0.34, -0.2], [-0.3, -0.2]], { finish: MOLTEN }),
    poly([[-1.84, 1.05], [-1.6, 0.42], [-1.1, 0.12], [0.2, 0.2], [0.4, 1.05]]), poly([[-0.1, 1.05], [0.1, 0.25], [1.2, 0.1], [1.65, 0.5], [1.78, 1.05]], { finish: SCAB }),
    poly([[-1.3, 0.4], [-1.22, -0.3], [-0.8, -0.62], [0.1, -0.4], [0.2, 0.4]], { finish: SCAB }), poly([[-0.2, 0.45], [-0.1, -0.35], [0.7, -0.6], [1.15, -0.25], [1.28, 0.35]]),
    poly([[-0.86, -0.3], [-0.78, -0.95], [-0.5, -1.1], [-0.36, -0.75], [-0.3, -0.25]]), poly([[0.3, -0.25], [0.36, -0.8], [0.58, -1.05], [0.8, -0.85], [0.88, -0.3]], { finish: SCAB }),
    poly([[-0.3, 0.1], [-0.12, -0.1], [0.1, 0.85], [-0.05, 0.95]], { finish: DULL }),
  ],
  finish: BASALT, glow: { color: 0xff6416, radius: 1.8, intensity: 0.5, light: false },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), mouth = p.y - HORNITO_H / 2;
    clockwork(sim, ent, HORNITO_TELL, 0.2, {
      tell() { d.blister = sim.spawn('slagfallBlister', { x: p.x, y: mouth - 0.05 }); tell(sim, 'swell', { x: p.x, y: mouth, dur: HORNITO_TELL }); },
      start() {
        if (d.blister) sim.despawn(d.blister);
        d.blister = null;
        d.n = (d.n || 0) + 1;
        tell(sim, 'lob', { x: p.x, y: mouth });
        for (const e of sim.entsInRect(p.x - 0.7, mouth - 1.2, p.x + 0.7, mouth)) {   // whoever sat on it
          if (loose(e) && burn(sim, ent, e, { dmg: MOUTH_DMG, prop: 30 }, d.by) && !e.gone) fling(e, null, -10);
        }
        for (let i = 0; i < GOBS; i++) {
          const r = (k) => { const v = Math.sin((ent.id * 7.1 + d.n) * 12.9898 + i * 78.233 + k) * 43758.5453; return v - Math.floor(v); };
          sim.spawn('slagfallGob', { x: p.x + (i - 1) * 0.35, y: mouth - 0.5 - (i === 1 ? 0.5 : 0), vx: (i - 1) * 2.9 + (r(1) - 0.5) * 1.2, vy: -12.5 - r(2) * 2, w: (r(3) - 0.5) * 8, data: { by: d.by || 0 } });
        }
      },
    });
  },
  hit: struck,
});
// (A prop's `owner` becomes whatever mech touches it, the one it hits included, so whose doing a gob or a falling column
// is stands in its data: `by`.)
// A gob of slag on the fly. It bursts on the ground, on a thing, or on a mech, which it burns; a blade turns it, and it
// is then the swordsman's. A round bursts it in the air.
defineKind('slagfallGob', {
  elem: 'fire', hp: 5, density: 0.8, friction: 0.6, restitution: 0.35, ttl: 5, dmg: 0, sound: 'stone',
  shapes: [poly([[-0.34, -0.1], [-0.16, -0.32], [0.18, -0.3], [0.36, -0.02], [0.2, 0.3], [-0.2, 0.28]])],
  look: [poly([[-0.34, -0.1], [-0.16, -0.32], [0.18, -0.3], [0.36, -0.02], [0.2, 0.3], [-0.2, 0.28]]), poly([[-0.2, -0.06], [-0.06, -0.2], [0.14, -0.14], [0.16, 0.1], [-0.08, 0.16]], { finish: HOT })],
  finish: MOLTEN, glow: { color: 0xff7a1e, radius: 2.6, intensity: 0.9 },
  hit(sim, ent, other, point, normal) {
    if (other?.kind.name.startsWith('slagfall') && other.kind !== ent.kind && !other.body.isDynamic()) return;
    if (other && (other.kind === ent.kind || other.kind.fx || other.kind.cat === 'proj')) return;
    if (other?.mech && other.kind.cleave) { ent.data.by = other.mech.pid; return; }
    if (other) sim.damage(other.mech ? other.mech.core : other, GOB_DMG, ent.data.by || 0, 'energy', point.x, point.y);
    else sim.spawn('slagfallSplash', { x: point.x + normal.x * 0.06, y: point.y + normal.y * 0.06, angle: Math.atan2(normal.x, -normal.y), data: { by: ent.data.by } });
    tell(sim, 'burst', { x: point.x, y: point.y });
    sim.despawn(ent);
  },
});
// Where a gob has landed: it burns until it has set.
defineKind('slagfallSplash', {
  elem: 'fire', type: 'static', sensor: true, noProj: true, ttl: SPLASH_SECONDS,
  shapes: [poly([[-0.75, 0.06], [-0.45, -0.12], [0.1, -0.18], [0.5, -0.1], [0.75, 0.06]])],
  look: [poly([[-0.75, 0.06], [-0.45, -0.12], [0.1, -0.18], [0.5, -0.1], [0.75, 0.06]]), poly([[-0.4, 0.04], [-0.2, -0.08], [0.2, -0.1], [0.4, 0.04]], { finish: HOT })],
  finish: MOLTEN, glow: { color: 0xff6416, radius: 1.8, intensity: 0.7, light: false },
  tick(sim, ent) {
    const p = ent.body.getPosition();
    for (const e of sim.entsInRect(p.x - 0.6, p.y - 0.4, p.x + 0.6, p.y + 0.3)) if (loose(e) && e.kind.name !== 'slagfallGob') burn(sim, ent, e, { dmg: 5, prop: 8 }, ent.data.by);
  },
});

// ---- the crust -------------------------------------------------------------------------------------------------

export const CRUST_BEARS = 0.35, CRUST_HOLDS = 0.6, CRUST_REGROWS = 7;
const CRUST_HW = 1.44;
const plate = [[-CRUST_HW, -0.1], [-1.1, -0.2], [1.2, -0.2], [CRUST_HW, -0.08], [1.25, 0.2], [-1.2, 0.22]];
const crack = (pts) => poly(pts, { finish: HOT });
const standing = (ent) => { const y = ent.body.getPosition().y; return touching(ent).some(([e]) => e.mech && (e.kind.vital || e.kind.hull) && e.body.getPosition().y < y); };
const letGo = (sim, ent) => { const p = ent.body.getPosition(); tell(sim, 'crust', { x: p.x, y: p.y }); sim.spawn('slagfallSkin', { x: p.x, y: p.y }); };
// (a blow that breaks it opens the slag under it at once)
defineKind('slagfallCrust', {
  type: 'static', hp: 35, friction: 0.8, restitution: 0.02, sound: 'stone',
  shapes: [poly(plate)],
  look: [poly(plate), poly([[-1.2, 0.08], [1.25, 0.06], [1.1, 0.2], [-1.1, 0.22]], { finish: DULL }), poly([[-0.3, -0.2], [0.1, -0.2], [0.25, 0.1], [-0.12, 0.1]], { finish: SCAB })],
  finish: BASALT,
  tick(sim, ent) {
    const d = ent.data;
    d.stood = standing(ent) ? (d.stood || 0) + 1 : Math.max(0, (d.stood || 0) - 1);
    if (d.stood < ticks(CRUST_BEARS)) return;
    const p = ent.body.getPosition();
    sim.despawn(ent);
    sim.spawn('slagfallCrustCracked', { x: p.x, y: p.y });
    tell(sim, 'crack', { x: p.x, y: p.y, dur: CRUST_HOLDS });
  },
  death: letGo,
});
defineKind('slagfallCrustCracked', {   // the same plate, split, the slag showing through: it is going, whoever steps off
  type: 'static', hp: 12, friction: 0.8, restitution: 0.02, ttl: CRUST_HOLDS, sound: 'stone',
  shapes: [poly(plate)],
  look: [
    poly(plate), poly([[-1.2, 0.04], [1.25, 0.02], [1.1, 0.2], [-1.1, 0.22]], { finish: MOLTEN }),
    crack([[-0.95, -0.2], [-0.78, -0.2], [-0.6, 0.2], [-0.72, 0.2]]), crack([[-0.2, -0.2], [0.02, -0.2], [-0.04, 0.2], [-0.2, 0.2]]), crack([[0.62, -0.2], [0.8, -0.2], [0.62, 0.2], [0.48, 0.2]]),
  ],
  finish: BASALT, glow: { color: 0xff8a3a, radius: 3, intensity: 1.1 },
  expire: letGo, death: letGo,
});
defineKind('slagfallSkin', {   // slag skinning over: nothing holds on it yet
  type: 'static', sensor: true, mask: 0, noProj: true, ttl: CRUST_REGROWS,
  shapes: [box(1, 0.05)],
  look: [poly([[-1.1, 0.04], [-0.9, -0.05], [-0.3, -0.05], [-0.2, 0.04]]), poly([[0, 0.04], [0.2, -0.05], [0.8, -0.05], [1.05, 0.04]])],
  finish: SCAB,
  expire(sim, ent) {
    const p = ent.body.getPosition(), busy = sim.entsInRect(p.x - CRUST_HW, p.y - 0.4, p.x + CRUST_HW, p.y + 0.4).some(loose);
    const next = sim.spawn(busy ? 'slagfallSkin' : 'slagfallCrust', { x: p.x, y: p.y });
    if (busy) next.ttl = TICK_RATE;
  },
});

// ---- the column ------------------------------------------------------------------------------------------------

export const COLUMN_H = 6.6, COLUMN_DMG = 36;
const CW = 0.8, DRUM = COLUMN_H / 3;
// one drum of it seen from the side: the three faces of a six-sided prism that show, and the dished joint over it
const drum = (y) => [
  box(CW, DRUM / 2, 0, y), box(0.2, DRUM / 2 - 0.02, -CW + 0.2, y, 0, { finish: SCAB }), box(0.17, DRUM / 2 - 0.02, CW - 0.17, y, 0, { finish: { ...BASALT, tint: 0x5c5f6a } }),
  box(CW - 0.03, 0.05, 0, y - DRUM / 2 + 0.05, 0, { finish: { ...BASALT, tint: 0x17161a } }),
];
const DRUMS = [-DRUM, 0, DRUM], SHAFT = DRUMS.flatMap(drum);
const heel = [poly([[-1.05, COLUMN_H / 2], [-0.8, COLUMN_H / 2 - 0.45], [0.8, COLUMN_H / 2 - 0.45], [1.05, COLUMN_H / 2]])];
// (the joint it will go at, with the heat of the place in it)
const joint = [poly([[-CW, 2.4], [0, 2.52], [0, 2.62], [-CW, 2.5]], { finish: DULL }), poly([[0, 2.52], [CW, 2.36], [CW, 2.46], [0, 2.62]], { finish: DULL })];
defineKind('slagfallColumn', {
  type: 'static', hp: 80, friction: 0.6, restitution: 0.02, sound: 'stone',
  shapes: [box(CW, COLUMN_H / 2), ...heel],
  look: [...SHAFT, ...heel, ...joint],
  finish: BASALT,
  death(sim, ent, pid) {
    const p = ent.body.getPosition(), by = sim.mechs.get(pid), dir = by ? (by.core.body.getPosition().x < p.x ? 1 : -1) : ent.data.dir || 1, w = dir * 1.3;
    // (it turns about the foot it goes over: every point of it starts at w times its height)
    sim.spawn('slagfallColumnDown', { x: p.x, y: p.y - 0.03, vx: w * (COLUMN_H / 2), w, data: { by: pid || 0, until: sim.tick + ticks(KILL_CREDIT_SECONDS) } });
    tell(sim, 'topple', { x: p.x, y: p.y + COLUMN_H / 2 });
  },
});
// Off its foot. What it comes down on is hurt by how fast it was coming, once each, and by whoever brought it down.
const CRUSH_FROM = 4;   // m/s
defineKind('slagfallColumnDown', {
  hp: 170, density: 1.7, friction: 0.8, restitution: 0.02, dmg: 0, sound: 'stone',
  shapes: DRUMS.map((y) => box(CW, DRUM / 2, 0, y)), look: SHAFT,
  finish: BASALT,
  tick(sim, ent) {   // (as it goes into the step: by the time a hit is told of, the blow has stopped it)
    const v = ent.body.getLinearVelocity();
    ent.data.v = [v.x, v.y, ent.body.getAngularVelocity()];
  },
  hit(sim, ent, other, point) {
    const v = ent.data.v;
    if (!v || !other || !loose(other) || other.kind.name.startsWith('slagfallColumn')) return;
    const c = ent.body.getWorldCenter(), o = other.body.getLinearVelocity();
    const speed = Math.hypot(v[0] - v[2] * (point.y - c.y), v[1] + v[2] * (point.x - c.x)), was = Math.hypot(o.x, o.y);
    if (speed < CRUSH_FROM || speed < was * 0.5) return;
    const t = other.mech ? other.mech.core : other, done = (ent.data.done ||= new Map());
    if (done.get(t.id) > sim.tick || (other.mech && !(other.kind.vital || other.kind.hull))) return;
    done.set(t.id, sim.tick + ticks(1.5));
    sim.damage(t, Math.min(COLUMN_DMG, 4 * (speed - CRUSH_FROM) + 10), ent.data.until > sim.tick ? ent.data.by : 0, 'kinetic', point.x, point.y);
  },
  death(sim, ent, pid) {
    const a = ent.body.getAngle(), p = ent.body.getPosition(), v = ent.body.getLinearVelocity();
    for (const y of DRUMS) sim.spawn('slagfallDrum', { x: p.x - Math.sin(a) * y, y: p.y + Math.cos(a) * y, angle: a, vx: v.x, vy: v.y, owner: pid || 0 });
  },
});
// One six-sided drum: loose, heavy, and it rolls badly.
defineKind('slagfallDrum', {
  hp: 140, density: 1.7, friction: 0.8, restitution: 0.03, sound: 'stone',
  shapes: [box(CW - 0.02, DRUM / 2 - 0.03)], look: drum(0),
  finish: BASALT,
});

export const makers = {
  // (x, y): the middle of the roof it comes out of; h: down to the slag
  slagfallFall: (sim, f) => [sim.spawn('slagfallSpout', { x: f.x, y: f.y, data: { h: f.h, period: f.period, phase: f.phase } })],
  slagfallHornito: (sim, f) => [sim.spawn('slagfallHornito', { x: f.x, y: f.y - HORNITO_H / 2, data: { period: f.period, phase: f.phase } })],
  // (x, y): the left end of a run of n plates, at the slag's surface
  slagfallCrust: (sim, f) => Array.from({ length: f.n }, (_, i) => sim.spawn('slagfallCrust', { x: f.x + 1.5 + i * 3, y: f.y })),
  slagfallColumn: (sim, f) => [sim.spawn('slagfallColumn', { x: f.x, y: f.y - COLUMN_H / 2, data: { dir: f.dir } })],
};
export const props = ['slagfallDrum'];
