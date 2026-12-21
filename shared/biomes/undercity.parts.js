// What only the Undercity has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   the train       three cars on a timetable; it hits what is on its track and can be ridden
//   escalators      carry what stands on them
//   live rails      a rail that is live in bursts until the box that feeds it is broken
//   shop windows    a pane that breaks
//   vendors         a heavy machine to push over; it bursts into cans
import { Vec2 } from 'planck';
import { defineKind, box, circle, poly } from '../kinds.js';
import { DT, GRAVITY } from '../constants.js';
import { ticks, loose, touching, hurtOnce, hurtTouching, fling, driveTo } from './partkit.js';

const say = (sim, k, o) => sim.emit({ t: 'biome', b: 'undercity', k, ...o });

// ---- the train -------------------------------------------------------------------------------------------------
// It waits at one end of its line, rings TRAIN_BELL seconds before it leaves, runs to the other end, and waits there.
// data of every car: { line, at (m from the train's tail to this car's middle) }; `line` is shared:
// { x (the tail's place at the left end), y, run (m), side (0 | 1), t (ticks into the wait or the run), going, k0, k1 }
export const CAR = 5.9, CARS = 3, TRAIN = 18, TRAIN_TOP = 3.1;
export const TRAIN_SPEED = 22, TRAIN_ACC = 9, TRAIN_WAIT = 7, TRAIN_BELL = 2.2, TRAIN_HURT = 36, TRAIN_SAFE = 5;
const TRAIL = 2, PLAY = 12;   // the squares of a window the arena has left behind, and where its sector wall stands (drift.js)

// How far it has gone, t seconds into a run of `run` metres, and how long the run takes.
export function trainRun(run, t) {
  const up = Math.min(TRAIN_SPEED, Math.sqrt(TRAIN_ACC * run)) / TRAIN_ACC, v = up * TRAIN_ACC, total = up + run / v;
  const s = t <= 0 ? 0 : t >= total ? run : t < up ? TRAIN_ACC * t * t / 2 : t > total - up ? run - TRAIN_ACC * (total - t) ** 2 / 2 : v * (t - up / 2);
  return { s, total };
}

// A line is shut while the sector wall still stands across it. When the Scour comes to its near end a train standing there
// leaves one last time, and nothing comes back.
const runs = (sim, l) => { const k = sim.map.drift?.k0; return k == null || (l.k1 < k + PLAY && l.k0 > k + TRAIL - (l.side ? 0 : 1)); };

function trainTick(sim, ent) {
  const d = ent.data, l = d.line;
  if (d.lead) {
    const was = l.s;
    l.t++;
    if (!l.going) {
      const left = ticks(TRAIN_WAIT) - l.t;
      if (left <= ticks(TRAIN_BELL) && !l.rung) {
        if (!runs(sim, l)) l.t = 0;
        else { l.rung = true; say(sim, 'bell', { x: l.x + l.s + TRAIN / 2, y: l.y - 2, x0: l.x - 1.5, x1: l.x + l.run + TRAIN + 1.5, dir: l.side ? -1 : 1, s: TRAIN_BELL }); }
      }
      if (left <= 0) { l.going = true; l.t = 0; l.rung = false; say(sim, 'go', { x: l.x + l.s + TRAIN / 2, y: l.y - 2 }); }
    }
    if (l.going) {
      const { s, total } = trainRun(l.run, l.t * DT);
      l.s = l.side ? l.run - s : s;
      if (l.t * DT >= total) { l.going = false; l.side ^= 1; l.t = 0; }
    }
    l.v = (l.s - was) / DT;
  }
  driveTo(ent.body, l.x + l.s + d.at, l.y);
  if (!d.lead || Math.abs(l.v) < TRAIN_SAFE) return;
  // what its front runs into: hurt by how fast it is going, and thrown ahead of it and up
  const dir = Math.sign(l.v), nose = l.x + l.s + (dir > 0 ? TRAIN : 0), k = Math.abs(l.v) / TRAIN_SPEED;
  const reach = 0.45 + Math.abs(l.v) * DT, done = new Set();
  for (const e of sim.entsInRect(Math.min(nose, nose + dir * reach), l.y - TRAIN_TOP + 0.35, Math.max(nose, nose + dir * reach), l.y - 0.1)) {
    if (!loose(e)) continue;
    const target = e.mech ? e.mech.core : e;
    if (done.has(target)) continue;
    const p = target.body.getPosition();
    if (p.y < l.y - TRAIN_TOP - 0.3) continue;   // riding on it
    done.add(target);
    const hurt = hurtOnce(sim, ent, target, { dmg: TRAIN_HURT * k, prop: 70 * k, every: 1.2, x: nose, y: p.y });
    if (hurt) say(sim, 'struck', { x: nose, y: p.y });
    if (!target.gone) fling(target, l.v * 1.12, -8 - 5 * k);
  }
}

const CREAM = { metal: 'painted', tint: 0xd8cba4, detail: 'plain', rust: 0.22 }, OXBLOOD = { metal: 'painted', tint: 0x7c2420, detail: 'plain', rust: 0.25 };
const ROOF = { metal: 'galvanised', detail: 'plate', rust: 0.4 }, UNDER = { metal: 'dark', detail: 'plate', rust: 0.5 };
const LIT = { metal: 'enamel', tint: 0xffd98a, detail: 'plain', rust: 0 }, BRASS = { metal: 'brass', detail: 'plain', rust: 0.15 }, WHEEL = { metal: 'tungsten', detail: 'dome', rust: 0.3 };
const HL = CAR / 2 - 0.05;
// y 0 is the rail; `cab` -1 | 1 is the end with a cab in it
function carLook(cab) {
  const out = [
    box(HL - 0.25, 0.2, 0, -0.72, 0, { finish: UNDER }),
    box(0.95, 0.16, -1.75, -0.42, 0, { finish: UNDER }), box(0.95, 0.16, 1.75, -0.42, 0, { finish: UNDER }),
    ...[-2.3, -1.2, 1.2, 2.3].map((x) => circle(0.36, x, -0.4, { finish: WHEEL })),
    box(HL, 0.5, 0, -1.35, 0, { finish: OXBLOOD }),
    box(HL, 0.42, 0, -2.22, 0, { finish: CREAM }),
    box(HL, 0.05, 0, -1.83, 0, { finish: BRASS }),
    poly([[-HL, -2.62], [-HL + 0.5, -3.08], [HL - 0.5, -3.08], [HL, -2.62]], { finish: ROOF }),
    box(0.7, 0.07, -0.9, -3.1, 0, { finish: UNDER }), box(0.5, 0.07, 1.3, -3.1, 0, { finish: UNDER }),
  ];
  // sliding doors with a window each, and the windows between them
  for (const x of [-1.45, 1.45]) {
    out.push(box(0.5, 0.86, x, -1.72, 0, { finish: ROOF }), box(0.19, 0.4, x - 0.24, -2.05, 0, { finish: LIT }), box(0.19, 0.4, x + 0.24, -2.05, 0, { finish: LIT }));
  }
  out.push(box(0.62, 0.28, 0, -2.2, 0, { finish: LIT }));
  for (const s of [-1, 1]) if (s !== cab) out.push(box(0.3, 0.28, s * 2.4, -2.2, 0, { finish: LIT }));
  if (cab) {
    const X = (a) => cab * a, quad = (pts, finish) => out.push(poly(cab > 0 ? pts : pts.map(([x, y]) => [x, y]).reverse(), { finish }));
    quad([[X(HL - 0.75), -2.5], [X(HL - 0.12), -2.5], [X(HL + 0.02), -1.95], [X(HL - 0.75), -1.95]], { metal: 'glass', detail: 'plain', rust: 0 });
    quad([[X(HL - 0.3), -1.62], [X(HL + 0.03), -1.62], [X(HL + 0.03), -0.6], [X(HL - 0.3), -0.6]], { metal: 'hazard', detail: 'plain', rust: 0.2 });
    out.push(circle(0.17, X(HL - 0.08), -1.35, { finish: LIT }));
  }
  return out;
}
const car = (name, cab) => defineKind(name, {
  type: 'kinematic', friction: 0.95, restitution: 0, dmg: 0,
  shapes: [poly([[-HL, -0.15], [-HL, -2.62], [-HL + 0.45, -TRAIN_TOP], [HL - 0.45, -TRAIN_TOP], [HL, -2.62], [HL, -0.15]])],
  look: carLook(cab), finish: CREAM,
  glow: { color: 0xffd98a, radius: 3.2, intensity: 0.45, light: false },
  tick: trainTick,
});
car('undercityCabLeft', -1); car('undercityCar', 0); car('undercityCabRight', 1);

// ---- escalators ------------------------------------------------------------------------------------------------
// Seven cells along and four up. What stands on its steps is carried (as a belt carries, whatever its legs or wheels
// do): everything touching it is set on along the slope, and since the steps themselves are level, nothing rolls back
// down it. data: { up }
export const ESC_W = 10.5, ESC_H = 6, ESC_SPEED = 3;
const SLOPE = Math.hypot(ESC_W, ESC_H);
export function escalatorTick(sim, ent) {
  const d = ent.data, dir = d.up ? 1 : -1, ux = (d.left ? -1 : 1) * (ESC_W / SLOPE) * dir, uy = -(ESC_H / SLOPE) * dir, step = ESC_SPEED * DT, done = new Set();
  const hold = GRAVITY * (ESC_H / SLOPE) * DT;   // what the slope would add to its speed this step
  for (const [e] of touching(ent)) {
    if (!loose(e)) continue;
    const who = e.mech || e;
    if (done.has(who)) continue;
    done.add(who);
    for (const b of e.mech ? e.mech.ents : [e]) {
      const p = b.body.getPosition();
      b.body.setTransform(Vec2(p.x + ux * step, p.y + uy * step), b.body.getAngle());
      const v = b.body.getLinearVelocity(), g = hold * b.body.getGravityScale();
      b.body.setLinearVelocity(Vec2(v.x + (d.left ? -1 : 1) * (ESC_W / SLOPE) * g, v.y - (ESC_H / SLOPE) * g));
      b.body.setAwake(true);
    }
  }
}
// local frame: (0, 0) the middle of the foot of its box; s: the side its top is on
function escalator(name, s) {
  const W = ESC_W / 2, H = ESC_H, P = (pts) => (s > 0 ? pts : pts.map(([x, y]) => [-x, y]).reverse());
  const along = (a, b, lift, thick, finish) => {   // a band along the slope, from a to b of its length
    const at = (t, l) => [-W + ESC_W * t, -H * t - l];
    return poly(P([at(a, lift), at(a, lift + thick), at(b, lift + thick), at(b, lift)]), { finish });
  };
  const STEEL = { metal: 'galvanised', detail: 'plate', rust: 0.25 }, RUBBER = { metal: 'silicone', tint: 0x24262c, detail: 'plain', rust: 0 };
  const look = [poly(P([[-W, 0], [W, -H], [W, 0]]), { finish: { metal: 'painted', tint: 0x4a5a4c, detail: 'plate', rust: 0.35 } }), along(0, 1, -0.5, 0.5, STEEL)];
  // the balustrade behind the steps, its rail, its lamps
  look.unshift(along(0.02, 0.98, 0, 0.95, { metal: 'painted', tint: 0x6d5a34, detail: 'plain', rust: 0.2 }));
  look.push(along(0.01, 0.99, 0.95, 0.14, RUBBER), along(0.02, 0.98, 0.84, 0.07, BRASS));
  for (const t of [0.2, 0.5, 0.8]) look.push(circle(0.13, (s > 0 ? 1 : -1) * (-W + ESC_W * t), -H * t - 0.55, { finish: LIT }));
  for (const t of [0.35, 0.65, 0.9]) look.push(poly(P([[-W + ESC_W * t - 0.14, 0], [-W + ESC_W * t - 0.14, -H * t + 0.55], [-W + ESC_W * t + 0.14, -H * t + 0.55], [-W + ESC_W * t + 0.14, 0]]), { finish: STEEL }));
  defineKind(name, {
    type: 'static', friction: 0.95, restitution: 0, dmg: 0,
    shapes: [poly(P([[-W, 0], [W, -H], [W, 0]]))], look, finish: STEEL, tick: escalatorTick,
  });
}
escalator('undercityEscalatorR', 1); escalator('undercityEscalatorL', -1);

// ---- live rails ------------------------------------------------------------------------------------------------
// Six metres of conductor rail on its insulators. It spits for RAIL_TELL seconds, is live for RAIL_LIVE, and rests.
// The feeder box at its end keeps it so; break the box and it is dead for good. data: { box, phase (s) }
export const RAIL_EVERY = 5, RAIL_TELL = 0.8, RAIL_LIVE = 2.2, RAIL_HURT = 14, RAIL_HW = 2.7;
const PORCELAIN = { metal: 'panel', detail: 'plain', rust: 0.1 };
export const railAt = (sim, d) => { const t = (sim.tick + ticks((d.phase || 0) + DT)) % ticks(RAIL_EVERY); return t < ticks(RAIL_TELL) ? 'tell' : t < ticks(RAIL_TELL + RAIL_LIVE) ? 'live' : 'rest'; };
defineKind('undercityRail', {
  type: 'static', friction: 0.5, dmg: 0,
  shapes: [box(RAIL_HW, 0.16, 0, -0.5)],
  look: [
    ...[-2.1, 0, 2.1].flatMap((x) => [box(0.28, 0.06, x, -0.06, 0, { finish: UNDER }), box(0.1, 0.3, x, -0.28, 0, { finish: PORCELAIN }), box(0.18, 0.05, x, -0.2, 0, { finish: PORCELAIN }), box(0.18, 0.05, x, -0.33, 0, { finish: PORCELAIN })]),
    box(RAIL_HW, 0.16, 0, -0.5, 0, { finish: { metal: 'copper', detail: 'plain', rust: 0.35 } }),
    box(RAIL_HW - 0.1, 0.045, 0, -0.64, 0, { finish: { metal: 'steel', detail: 'plain', rust: 0 } }),
  ],
  finish: { metal: 'copper', detail: 'plain', rust: 0.35 },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition();
    if (!d.box || d.box.gone) { if (!d.dead) { d.dead = true; say(sim, 'dead', { x: p.x, y: p.y - 0.6, id: ent.id }); } return; }
    const now = railAt(sim, d);
    if (now !== d.was) { d.was = now; if (now !== 'rest') say(sim, now, { x: p.x, y: p.y - 0.6, id: ent.id, s: now === 'live' ? RAIL_LIVE : RAIL_TELL }); }
    if (now === 'live') hurtTouching(sim, ent, { dmg: RAIL_HURT, prop: 6, every: 0.8, type: 'energy', elem: 'shock', kick: 9 });
  },
});
defineKind('undercityFeeder', {
  type: 'static', hp: 40, friction: 0.5, dmg: 0,
  shapes: [box(0.45, 0.85, 0, -0.85)],
  look: [
    box(0.45, 0.85, 0, -0.85, 0, { finish: { metal: 'painted', tint: 0x3f5a4a, detail: 'plate', rust: 0.35 } }),
    poly([[-0.52, -1.66], [-0.4, -1.82], [0.4, -1.82], [0.52, -1.66]], { finish: UNDER }),
    poly([[0.06, -1.42], [-0.2, -0.94], [0, -0.94], [-0.06, -0.56], [0.2, -1.06], [0.02, -1.06]].slice(0, 3), { finish: { metal: 'hazard', detail: 'plain', rust: 0 } }),
    poly([[-0.06, -0.56], [0.2, -1.06], [0.0, -1.06]], { finish: { metal: 'hazard', detail: 'plain', rust: 0 } }),
    circle(0.08, 0.27, -1.48, { finish: { metal: 'enamel', tint: 0xff5a3a, detail: 'plain', rust: 0 } }),
  ],
  finish: { metal: 'painted', tint: 0x3f5a4a, detail: 'plate', rust: 0.35 },
  glow: { color: 0xff6a3a, radius: 1.2, intensity: 0.4, light: false },
  death(sim, ent) { const p = ent.body.getPosition(); say(sim, 'blown', { x: p.x, y: p.y - 0.9 }); },
});

// ---- shop windows ----------------------------------------------------------------------------------------------
export const PANE_H = 4.5;
defineKind('undercityPane', {
  type: 'static', hp: 8, friction: 0.2, restitution: 0.05, sound: 'glass',
  shapes: [box(0.12, PANE_H / 2, 0, -PANE_H / 2)],
  look: [
    box(0.1, PANE_H / 2 - 0.15, 0, -PANE_H / 2, 0, { finish: { metal: 'glass', detail: 'plain', rust: 0 } }),
    box(0.2, 0.14, 0, -0.14, 0, { finish: BRASS }), box(0.2, 0.14, 0, -PANE_H + 0.14, 0, { finish: BRASS }),
    box(0.15, 0.05, 0, -PANE_H * 0.62, 0, { finish: BRASS }), box(0.15, 0.22, 0, -PANE_H * 0.3, 0, { finish: OXBLOOD }),
  ],
  finish: { metal: 'glass', detail: 'plain', rust: 0 },
});

// ---- vending machines ------------------------------------------------------------------------------------------
export const CANS = 5;
defineKind('undercityCan', {
  hp: 4, density: 0.5, friction: 0.4, restitution: 0.45, ttl: 14, angularDamping: 0.2,
  shapes: [box(0.2, 0.13)],
  finish: { metal: 'enamel', tint: 0xd8452e, detail: 'plain', rust: 0 },
});
defineKind('undercityVendor', {
  hp: 60, density: 1.5, friction: 0.7, restitution: 0.05,
  shapes: [box(0.62, 1.15)],
  look: [
    box(0.62, 1.15, 0, 0, 0, { finish: OXBLOOD }),
    box(0.62, 0.17, 0, -0.97, 0, { finish: CREAM }),
    box(0.34, 0.62, -0.18, -0.1, 0, { finish: LIT }),
    ...[-0.5, -0.17, 0.16].flatMap((y) => [-0.36, -0.18, 0].map((x) => box(0.06, 0.1, x, y, 0, { finish: { metal: 'enamel', tint: 0xd8452e, detail: 'plain', rust: 0 } }))),
    box(0.1, 0.2, 0.42, -0.2, 0, { finish: UNDER }), circle(0.05, 0.42, -0.5, { finish: BRASS }),
    box(0.42, 0.14, -0.08, 0.82, 0, { finish: UNDER }),
  ],
  finish: OXBLOOD,
  glow: { color: 0xffe0a0, radius: 2.2, intensity: 0.5, light: false },
  death(sim, ent) {
    const p = ent.body.getPosition();
    for (let i = 0; i < CANS; i++) { const a = (i / (CANS - 1) - 0.5) * 2.4; sim.spawn('undercityCan', { x: p.x + a * 0.25, y: p.y - 0.3, angle: a, vx: Math.sin(a) * 9, vy: -Math.cos(a) * 9, w: a * 6 }); }
    say(sim, 'cans', { x: p.x, y: p.y });
  },
});

// ---- putting them in -------------------------------------------------------------------------------------------
export const makers = {
  // (x, y): the train's tail at the left end of its line, on the rails; x1: the same at the right end
  undercityTrain: (sim, f) => {
    const line = { x: f.x, y: f.y, run: f.x1 - f.x, s: 0, v: 0, side: 0, going: false, t: ticks(f.wait || DT), k0: f.k0, k1: f.k1 };
    return ['undercityCabLeft', 'undercityCar', 'undercityCabRight'].map((kind, i) => {
      const at = TRAIN / 2 + (i - 1) * (CAR + 0.1);
      return sim.spawn(kind, { x: f.x + at, y: f.y, data: { line, at, lead: i === 0 } });
    });
  },
  undercityEscalator: (sim, f) => [sim.spawn(f.left ? 'undercityEscalatorL' : 'undercityEscalatorR', { x: f.x, y: f.y, data: { up: f.up, left: f.left } })],
  undercityRail: (sim, f) => {
    const feeder = sim.spawn('undercityFeeder', { x: f.feed, y: f.y });
    return [sim.spawn('undercityRail', { x: f.x, y: f.y, data: { box: feeder, phase: f.phase } }), feeder];
  },
  undercityPane: (sim, f) => [sim.spawn('undercityPane', { x: f.x, y: f.y })],
  undercityVendor: (sim, f) => [sim.spawn('undercityVendor', { x: f.x, y: f.y - 1.17 })],
};
export const props = [];
