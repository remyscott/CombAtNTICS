// What only the Foundry Works has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   worksLadle    a pot of melt on an overhead rail. It tips and pours at one end of its rail, and wherever it is when struck
//   worksStamps   a row of hammers that come down one after another along a belt
//   worksValve    a gas valve: break it and it jets flame along the floor, until it is shut off and mended
//   worksMelt     the open mouth of the blast furnace
import { defineKind, box, circle, ngon, poly } from '../kinds.js';
import { DT } from '../constants.js';
import { ticks, loose, driveTo, smooth, fling, cycle } from './partkit.js';

const MELT = { metal: 'enamel', tint: 0xff8a1e, detail: 'plain', rust: 0 }, MELT_PALE = { metal: 'enamel', tint: 0xffd060, detail: 'plain', rust: 0 };
const PLATE = { metal: 'tungsten', detail: 'plate', rust: 0.5 }, IRON = { metal: 'dark', detail: 'plain', rust: 0.5 }, LINING = { metal: 'clay', detail: 'plain', rust: 0.5 };
const HAZARD = { metal: 'hazard', detail: 'plain', rust: 0.35 }, BRIGHT = { metal: 'steel', detail: 'blade', rust: 0.15 }, RED = { metal: 'painted', tint: 0xa8301e, detail: 'plain', rust: 0.3 };
const GAS = { metal: 'painted', tint: 0xc9962a, detail: 'plain', rust: 0.35 };

// Burns (or crushes) what lies in a box: a mech by its core, a thing by its hp, each at most once every `every` seconds
// for all that share `cds` (a Map). `by`: who set it going; with nobody, a kill goes to whoever hit the mech last, as
// partkit.js hurtOnce has it. Returns what it hurt.
function hurtIn(sim, cds, x0, y0, x1, y1, { dmg, prop = dmg, every = 0.5, type = 'energy', elem = 'fire', by = 0 }) {
  const out = [];
  for (const e of sim.entsInRect(x0, y0, x1, y1)) {
    if (!loose(e) || (e.mech ? !(e.kind.vital || e.kind.hull) : e.hp == null)) continue;
    const target = e.mech ? e.mech.core : e;
    if (cds.get(target.id) > sim.tick) continue;
    if (cds.size > 40) for (const [id, t] of cds) if (t <= sim.tick) cds.delete(id);
    cds.set(target.id, sim.tick + ticks(every));
    const p = target.body.getPosition(), was = sim.elem;
    sim.elem = elem;
    sim.damage(target, e.mech ? dmg : prop, by, type, Math.max(x0, Math.min(x1, p.x)), Math.max(y0, Math.min(y1, p.y)));
    sim.elem = was;
    out.push(target);
  }
  return out;
}

// ---- the ladle -------------------------------------------------------------------------------------------------
// A trolley runs to and fro under its rail with the pot slung on trunnions. The pot tips over (TIP_SECONDS: the tell),
// pours for POUR_SECONDS, and rights itself; then it is empty, and dark, until it has been refilled. The melt falls to
// the first floor under the lip and lies there, cooling. data: { x0, x1 (the trolley's travel), rail, end, u (where it
// is, 0..1), go (which way) } and what it is doing: { tip: the tick it was struck or called, to: which side, by }
export const LADLE_SPEED = 2.2, TIP_SECONDS = 0.8, POUR_SECONDS = 1.5, RIGHT_SECONDS = 1, REFILL_SECONDS = 5, POUR_DMG = 12, SPILL_DMG = 6, SPILL_SECONDS = 3.5;
const DROP = 2.5, TILT = 1.5, LIP = [1.25, -0.95];   // rail to trunnion (m); how far over it goes (radians); its lip from its trunnion
defineKind('worksRail', {
  type: 'static', friction: 0.7, noProj: true,
  shapes: [box(1.5, 0.16)],
  look: [box(1.5, 0.1, 0, 0, 0, { finish: IRON }), box(1.5, 0.05, 0, -0.14, 0, { finish: HAZARD }), box(1.5, 0.05, 0, 0.14, 0, { finish: PLATE }), box(0.06, 0.16, -1.1, 0, 0, { finish: PLATE }), box(0.06, 0.16, 1.1, 0, 0, { finish: PLATE })],
  finish: IRON,
});
defineKind('worksPost', {   // what holds up either end of the rail; you walk past it
  type: 'static', sensor: true, mask: 0,
  shapes: [box(0.2, 5.1)],
  look: [box(0.2, 5.1, 0, 0, 0, { finish: PLATE }), box(0.5, 0.18, 0, 4.95, 0, { finish: IRON }), box(0.42, 0.14, 0, -4.9, 0, { finish: IRON }), box(0.26, 0.45, 0, 3.4, 0, { finish: HAZARD })],
  finish: PLATE,
});
defineKind('worksTrolley', {
  type: 'kinematic', friction: 0.6, dmg: 0, noProj: true,
  shapes: [box(1.1, 0.22, 0, 0.5), box(0.09, 1.1, -1.5, 1.6, 0, { sensor: true }), box(0.09, 1.1, 1.5, 1.6, 0, { sensor: true })],
  look: [
    box(0.1, 1.15, -1.5, 1.6, 0, { finish: IRON }), box(0.1, 1.15, 1.5, 1.6, 0, { finish: IRON }),   // the bail
    poly([[-1.6, 0.6], [-1.1, 0.35], [1.1, 0.35], [1.6, 0.6], [1.6, 0.8], [-1.6, 0.8]], { finish: HAZARD }),
    circle(0.26, -0.7, 0.3, { finish: BRIGHT }), circle(0.26, 0.7, 0.3, { finish: BRIGHT }), box(0.4, 0.2, 0, 0.5, 0, { finish: PLATE }),
    circle(0.24, -1.5, DROP, { finish: BRIGHT }), circle(0.24, 1.5, DROP, { finish: BRIGHT }),
  ],
  finish: HAZARD,
});
defineKind('worksLadle', {
  type: 'kinematic', hp: 1000, friction: 0.4, dmg: 0.1,
  shapes: [poly([[-1.35, -1], [1.35, -1], [1.02, 1.05], [-1.02, 1.05]])],
  look: [
    box(1.5, 0.1, 0, 0, 0, { finish: BRIGHT }),   // its trunnions
    poly([[-1.35, -1], [1.35, -1], [1.02, 1.05], [-1.02, 1.05]], { finish: PLATE }),
    poly([[-1.05, -0.98], [1.05, -0.98], [0.98, -0.72], [-0.98, -0.72]], { finish: LINING }),
    box(1.32, 0.11, 0, -0.45, 0, { finish: IRON }), box(1.12, 0.11, 0, 0.6, 0, { finish: IRON }),
    poly([[-1.35, -1.08], [-1.62, -1.14], [-1.3, -0.72]], { finish: IRON }), poly([[1.35, -1.08], [1.62, -1.14], [1.3, -0.72]], { finish: IRON }),
    circle(0.3, 0, 0.05, { finish: HAZARD }),
  ],
  finish: PLATE,
  // a blow says which side it came from, and who struck it (a beam says neither: tick reads that off the events)
  hit(sim, ent, other, point) {
    if (!other || other.gone && other.kind.cat !== 'proj' || other.kind.fx) return;
    ent.data.from = point.x; ent.data.by = sim.creditOf(other); ent.data.hitAt = sim.tick;
  },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition();
    d.cds ||= new Map();
    // struck: hard enough to have hurt it, if it were the kind of thing that breaks
    const lost = ent.maxHp - ent.hp;
    ent.hp = ent.maxHp;
    if (lost >= 3 && d.tip == null && d.full) {
      const fresh = sim.tick - (d.hitAt ?? -99) <= 2, ev = fresh ? null : sim.events.findLast((e) => e.t === 'hit' && e.id === ent.id);
      d.tip = sim.tick; d.why = fresh ? d.by : ev?.by || 0;
      d.to = (fresh ? d.from : ev?.x ?? p.x - d.go) < p.x ? 1 : -1;   // it goes over away from the blow
    }
    let a = 0;
    if (d.tip != null) {
      const t = (sim.tick - d.tip) / 60;
      if (t === 0) sim.emit({ t: 'biome', b: 'works', k: 'tip', x: p.x, y: p.y, s: d.to });
      const over = Math.min(1, t / TIP_SECONDS), back = Math.max(0, Math.min(1, (t - TIP_SECONDS - POUR_SECONDS) / RIGHT_SECONDS));
      a = d.to * TILT * (over < 1 ? over * over : 1 - smooth(back));
      if (over >= 1 && back <= 0) pour(sim, d, p, Math.round((t - TIP_SECONDS) * 60));
      if (back >= 1) { d.tip = null; d.empty = sim.tick; }
      else if (t >= TIP_SECONDS + POUR_SECONDS && d.full) d.full = false;
    } else {
      // along the rail, and over at the far end of it if there is anything to pour
      const step = LADLE_SPEED * DT / (d.x1 - d.x0);
      d.u += d.go * step;
      if (d.u >= 1 || d.u <= 0) {
        d.u = Math.max(0, Math.min(1, d.u));
        if (d.full && d.go === d.end) { d.tip = sim.tick + 1; d.to = -d.end; d.why = 0; }
        d.go = d.u >= 1 ? -1 : 1;
      }
      if (!d.full && sim.tick - d.empty >= ticks(REFILL_SECONDS)) d.full = true;
    }
    const x = d.x0 + (d.x1 - d.x0) * d.u, y = d.rail + DROP;
    driveTo(ent.body, x, y);
    ent.body.setAngularVelocity((a - ent.body.getAngle()) / DT);
    driveTo(d.trolley.body, x, d.rail);
    // the melt in it: there to be seen while the pot is full, and hot to stand in
    if (d.full && (!d.melt || d.melt.gone)) d.melt = sim.spawn('worksCharge', { x: p.x, y: p.y, angle: ent.body.getAngle(), data: { pot: ent } });
    if (!d.full && d.melt) { sim.despawn(d.melt); d.melt = null; }
    if (d.full && d.tip == null) hurtIn(sim, d.cds, p.x - 1, p.y - 1.5, p.x + 1, p.y - 1, { dmg: 8 });
  },
});
defineKind('worksCharge', {   // the melt in the pot
  type: 'kinematic', sensor: true, mask: 0, dmg: 0,
  shapes: [poly([[-1.02, -1.16], [-0.6, -1.24], [0.7, -1.22], [1.02, -1.16], [1, -0.96], [-1, -0.96]])],
  finish: MELT, glow: { color: 0xff7a1e, radius: 5, intensity: 0.9 },
  tick(sim, ent) {
    const pot = ent.data.pot, b = pot.body;
    driveTo(ent.body, b.getPosition().x + b.getLinearVelocity().x * DT, b.getPosition().y);
    ent.body.setAngularVelocity((b.getAngle() + b.getAngularVelocity() * DT - ent.body.getAngle()) / DT);
  },
});
// The stream: 1.5 m lengths of it, coming on one below another, over whatever stands between the lip and the floor.
const POUR_HW = 0.34, FALL = 4;   // half its width (m); ticks for each length of it to fall
defineKind('worksPour', {
  type: 'static', sensor: true, mask: 0, ttl: POUR_SECONDS,
  shapes: [box(POUR_HW, 0.75)],
  look: [poly([[-0.34, -0.8], [0.3, -0.8], [0.36, 0], [0.28, 0.8], [-0.32, 0.8], [-0.28, 0.1]], { finish: MELT }), box(0.12, 0.8, 0.02, 0, 0, { finish: MELT_PALE })],
  finish: MELT, glow: { color: 0xff7a1e, radius: 2.6, intensity: 0.9, light: false },
});
defineKind('worksSpill', {   // and where it lands, until it has set
  type: 'static', sensor: true, ttl: SPILL_SECONDS,
  shapes: [box(1.5, 0.1)],
  look: [poly([[-1.6, 0.1], [-1.2, -0.07], [-0.3, -0.16], [0.6, -0.13], [1.3, -0.05], [1.6, 0.1]], { finish: MELT }), poly([[-0.8, 0.02], [-0.2, -0.1], [0.6, -0.07], [0.9, 0.02]], { finish: MELT_PALE })],
  finish: MELT, glow: { color: 0xff6a1a, radius: 3, intensity: 0.8 },
  tick(sim, ent) {
    const p = ent.body.getPosition();
    hurtIn(sim, (ent.data.cds ||= new Map()), p.x - 1.5, p.y - 0.5, p.x + 1.5, p.y + 0.1, { dmg: SPILL_DMG, by: ent.data.by });
  },
});
function pour(sim, d, p, t) {
  const c = Math.cos(TILT), s = Math.sin(TILT), x = p.x + d.to * (LIP[0] * c - LIP[1] * s), y = p.y + LIP[0] * s + LIP[1] * c;
  if (t === 0) {
    const floor = sim.raycast(x, y, x, y + 40, (e) => e.isGround);
    d.foot = floor ? floor.y : y + 12;
    d.lengths = Math.max(1, Math.ceil((d.foot - y) / 1.5 - 0.2));
    sim.emit({ t: 'biome', b: 'works', k: 'pour', x, y, h: d.foot - y, dur: POUR_SECONDS });
  }
  const far = Math.floor(t / FALL);
  if (t % FALL === 0 && far < d.lengths) sim.spawn('worksPour', { x, y: far === d.lengths - 1 && far ? d.foot - 0.75 : y + 0.75 + far * 1.5 });
  if (t === d.lengths * FALL) sim.spawn('worksSpill', { x, y: d.foot - 0.1, data: { by: d.why } });
  hurtIn(sim, d.cds, x - 0.5, y, x + 0.5, Math.min(d.foot, y + (far + 1) * 1.5), { dmg: POUR_DMG, prop: 20, by: d.why });
}

// ---- the stamps ------------------------------------------------------------------------------------------------
// Hammers STAMP_GAP apart over a belt, each STAMP_LAG behind the one before it, the way the belt runs. Each hangs still,
// hauls itself up a hand's breadth and shakes (the tell), and drops. data: { x, y (its middle, hung), drop, phase, cds }
export const STAMP_GAP = 3, STAMP_LAG = 0.35, STAMP_PERIOD = 3.2, STAMP_DMG = 26;
const HUNG = 0.5, DROPS = 0.72, SHUT = 0.8, STAMP_HH = 0.6, STAMP_DROP_SECONDS = 0.12;
export const stampAt = (u, drop) => {   // how far down it is at point u of its cycle (m; up is negative)
  if (u < HUNG) return 0;
  if (u < DROPS) return -0.32 * smooth(Math.min(1, (u - HUNG) / 0.09)) + (u > HUNG + 0.09 ? 0.05 * Math.sin(u * 900) : 0);
  const slam = STAMP_DROP_SECONDS / STAMP_PERIOD;
  if (u < DROPS + slam) { const q = (u - DROPS) / slam; return -0.32 + (drop + 0.32) * q * q; }
  return u < SHUT ? drop : drop * (1 - smooth((u - SHUT) / (1 - SHUT)));
};
defineKind('worksStamp', {
  type: 'kinematic', friction: 0.5, dmg: 0,
  shapes: [box(1.05, STAMP_HH), box(0.24, 2, 0, -2.5, 0, { sensor: true })],
  look: [
    box(0.24, 2, 0, -2.5, 0, { finish: BRIGHT }), box(0.5, 0.2, 0, -0.75, 0, { finish: IRON }),
    poly([[-0.8, -0.6], [0.8, -0.6], [1.05, -0.3], [1.05, 0.25], [-1.05, 0.25], [-1.05, -0.3]], { finish: PLATE }),
    poly([[-1.05, 0.2], [1.05, 0.2], [0.95, 0.6], [-0.95, 0.6]], { finish: BRIGHT }),
    poly([[-0.75, -0.32], [-0.35, -0.32], [-0.65, 0.12], [-1.05, 0.12]], { finish: HAZARD }), poly([[0.1, -0.32], [0.5, -0.32], [0.2, 0.12], [-0.2, 0.12]], { finish: HAZARD }), poly([[0.85, -0.32], [1.05, -0.32], [1.05, 0.12], [0.65, 0.12]], { finish: HAZARD }),
  ],
  finish: PLATE,
  tick(sim, ent) {
    const d = ent.data, u = cycle(sim, d, STAMP_PERIOD), P = ticks(STAMP_PERIOD);
    const at = stampAt(u, d.drop), was = stampAt((u + 1 - 1 / P) % 1, d.drop);
    driveTo(ent.body, d.x, d.y + at);
    if (!(at >= d.drop && was < d.drop)) return;
    const foot = d.y + d.drop + STAMP_HH;
    sim.emit({ t: 'clang', x: d.x, y: foot, f: 50 });
    sim.emit({ t: 'biome', b: 'works', k: 'stamp', x: d.x, y: foot });
    for (const t of hurtIn(sim, d.cds, d.x - 1, foot - 1, d.x + 1, foot - 0.04, { dmg: STAMP_DMG, prop: 140, every: 1.6, type: 'kinetic', elem: null })) if (!t.gone) fling(t, (t.body.getPosition().x < d.x ? -1 : 1) * 9, -3);
  },
});
defineKind('worksGantry', {   // one hammer's length of the frame they hang in: a beam to stand on, on posts you walk past
  type: 'static', friction: 0.7,
  shapes: [box(STAMP_GAP / 2, 0.22)],
  look: [
    box(0.12, 2.75, -1.38, 2.95, 0, { finish: PLATE }), box(0.12, 2.75, 1.38, 2.95, 0, { finish: PLATE }), box(0.22, 0.12, -1.28, 5.58, 0, { finish: IRON }), box(0.22, 0.12, 1.28, 5.58, 0, { finish: IRON }),
    box(STAMP_GAP / 2, 0.22, 0, 0, 0, { finish: PLATE }), box(STAMP_GAP / 2, 0.05, 0, -0.19, 0, { finish: HAZARD }), box(0.42, 0.3, 0, 0.05, 0, { finish: IRON }),
  ],
  finish: PLATE,
});

// ---- the gas valve ---------------------------------------------------------------------------------------------
// Break it and the gas comes out of its nozzle: a hiss and a pilot flame for FLARE_AFTER seconds, then a jet FLARE_LONG m
// along the floor for FLARE_SECONDS, whoever broke it answering for what it burns. MEND_SECONDS after that it is whole.
export const FLARE_AFTER = 0.6, FLARE_SECONDS = 4.5, FLARE_LONG = 7, FLARE_DMG = 9, MEND_SECONDS = 9;
const NOZZLE = [0.85, -1.15];
const faced = (shapes, dir) => (dir > 0 ? shapes : shapes.map((s) => (s.t === 'circle' ? { ...s, x: -(s.x || 0) } : { ...s, pts: s.pts.map(([x, y]) => [-x, y]).reverse() })));
const STAND = [
  box(0.55, 0.1, -0.1, -0.1, 0, { finish: IRON }), box(0.24, 0.85, -0.1, -1, 0, { finish: GAS }), box(0.34, 0.09, -0.1, -0.42, 0, { finish: IRON }),
  poly([[0.1, -1.36], [0.6, -1.36], [0.88, -1.42], [0.88, -0.88], [0.6, -0.94], [0.1, -0.94]], { finish: IRON }),
];
for (const [side, dir] of [['R', 1], ['L', -1]]) {
  defineKind('worksValve' + side, {
    type: 'static', hp: 22, friction: 0.5,
    shapes: faced([box(0.5, 0.95, 0, -0.95), circle(0.42, -0.1, -2.05)], dir),
    look: faced([...STAND, box(0.1, 0.2, -0.1, -1.95, 0, { finish: IRON }), ngon(10, 0.5, -0.1, -2.15, 0, { finish: RED }), ngon(10, 0.32, -0.1, -2.15, 0, { finish: IRON }), box(0.48, 0.06, -0.1, -2.15, 0.5, { finish: RED }), box(0.48, 0.06, -0.1, -2.15, 0.5 + Math.PI / 2, { finish: RED })], dir),
    finish: GAS, glow: { color: 0xffb020, radius: 1.1, intensity: 0.5, light: false },
    death(sim, ent, by) {
      const p = ent.body.getPosition();
      sim.spawn('worksBurst' + side, { x: p.x, y: p.y, data: { dir, by: by || sim.creditOf(ent), t0: sim.tick, cds: new Map() } });
      sim.emit({ t: 'biome', b: 'works', k: 'gas', x: p.x + dir * NOZZLE[0], y: p.y + NOZZLE[1], s: dir, after: FLARE_AFTER, dur: FLARE_SECONDS });
    },
  });
  defineKind('worksBurst' + side, {   // broken, its wheel gone
    type: 'static', friction: 0.5,
    shapes: faced([box(0.5, 0.9, 0, -0.9)], dir),
    look: faced([...STAND, poly([[-0.3, -1.8], [0.1, -1.8], [0.02, -2.05], [-0.1, -1.9], [-0.22, -2.1]], { finish: IRON })], dir),
    finish: GAS,
    tick(sim, ent) {
      const d = ent.data, t = sim.tick - d.t0, p = ent.body.getPosition(), x = p.x + dir * NOZZLE[0], y = p.y + NOZZLE[1];
      if (t === 1) sim.spawn('worksPilot', { x: x + dir * 0.3, y, angle: dir > 0 ? 0 : Math.PI });
      if (t === ticks(FLARE_AFTER)) sim.spawn('worksFlare', { x, y, angle: dir > 0 ? 0 : Math.PI });
      if (t >= ticks(FLARE_AFTER) && t < ticks(FLARE_AFTER + FLARE_SECONDS)) {
        const far = x + dir * FLARE_LONG * Math.min(1, (t - ticks(FLARE_AFTER)) / 12);
        hurtIn(sim, d.cds, Math.min(x, far), y - 0.7, Math.max(x, far), y + 0.7, { dmg: FLARE_DMG, by: d.by, every: 0.45 });
      }
      if (t >= ticks(FLARE_AFTER + FLARE_SECONDS + MEND_SECONDS)) { sim.despawn(ent); sim.spawn('worksValve' + side, { x: p.x, y: p.y }); }
    },
  });
}
const BLUE = { metal: 'enamel', tint: 0x6fb8ff, detail: 'plain', rust: 0 };
defineKind('worksPilot', {   // the pilot flame, from the nozzle along +x (the browser makes it sputter: render/biomes/works.js)
  type: 'static', sensor: true, mask: 0, ttl: FLARE_AFTER,
  shapes: [ngon(6, 0.22)],
  look: [poly([[-0.3, -0.07], [-0.05, -0.12], [0.22, -0.04], [0.3, 0], [0.22, 0.04], [-0.05, 0.12], [-0.3, 0.07]], { finish: BLUE })],
  finish: BLUE, glow: { color: 0x6fb8ff, radius: 1.4, intensity: 0.7, light: false },
});
// The jet, from its nozzle along +x. Its shape is where it burns (FLARE_LONG along, 0.7 m either side of its axis, as
// the burst's tick has it). What it looks like is the browser's (render/biomes/works.js: a live flame, grown out over
// its first fifth of a second, that licks, throws embers and smoke, lights what is round it and gutters out); all the
// look here is the blue throat at the nozzle and a dull heat along it, under that, and minimal graphics draws the shape.
defineKind('worksFlare', {
  type: 'static', sensor: true, mask: 0, ttl: FLARE_SECONDS,
  shapes: [poly([[0, -0.16], [2.5, -0.5], [5.2, -0.62], [FLARE_LONG, 0], [5.2, 0.62], [2.5, 0.5], [0, 0.16]])],
  look: [
    poly([[0, -0.1], [1.6, -0.2], [3.2, -0.16], [3.8, 0], [3.2, 0.16], [1.6, 0.2], [0, 0.1]], { finish: { metal: 'enamel', tint: 0x8a2a0c, detail: 'plain', rust: 0 } }),
    poly([[0, -0.11], [0.5, -0.13], [1.1, -0.05], [1.25, 0], [1.1, 0.05], [0.5, 0.13], [0, 0.11]], { finish: BLUE }),
  ],
  finish: MELT, glow: { color: 0xff7a28, radius: 3, intensity: 0.6 },
});

// ---- the furnace's mouth ---------------------------------------------------------------------------------------
// Melt across the bottom of the cup: it burns what comes down to it and throws it back up, half a chance to get out.
export const MOUTH_DMG = 16;
defineKind('worksMelt', {
  type: 'static', friction: 0.4, restitution: 0,
  shapes: [box(4.5, 0.7)],
  look: [box(4.5, 0.62, 0, 0.08, 0, { finish: MELT }), poly([[-4.5, -0.5], [-3.4, -0.72], [-2, -0.6], [-0.4, -0.78], [1.4, -0.62], [3, -0.76], [4.5, -0.52], [4.5, -0.3]], { finish: MELT_PALE }), poly([[-3.2, -0.2], [-1.6, -0.34], [-1, -0.05], [-2.4, 0.08]], { finish: LINING }), poly([[0.8, -0.12], [2.2, -0.3], [3.1, -0.1], [1.9, 0.12]], { finish: LINING })],
  finish: MELT, glow: { color: 0xff6a1a, radius: 9, intensity: 1.2 },
  tick(sim, ent) {
    const p = ent.body.getPosition();
    for (const t of hurtIn(sim, (ent.data.cds ||= new Map()), p.x - 4.5, p.y - 1.5, p.x + 4.5, p.y + 0.7, { dmg: MOUTH_DMG, prop: 30 })) {
      sim.emit({ t: 'biome', b: 'works', k: 'lick', x: t.body.getPosition().x, y: p.y - 0.7 });
      if (!t.gone) fling(t, null, -14);
    }
  },
});

export const makers = {
  worksLadle: (sim, f) => {
    const out = [], rail = f.rail + 0.16, x0 = f.x0 + 2, x1 = f.x1 - 2, w = f.x1 - f.x0;
    for (let x = f.x0 + 1.5; x < f.x1 + 1; x += 3) out.push(sim.spawn('worksRail', { x: Math.min(x, f.x1 - 1.5), y: rail }));
    for (const x of [f.x0 + 0.5, f.x1 - 0.5]) out.push(sim.spawn('worksPost', { x, y: f.y - 5.1 }));
    const travel = 2 * (x1 - x0) / LADLE_SPEED, t = ((f.phase || 0) % travel) / travel * 2, u = t < 1 ? t : 2 - t, x = x0 + (x1 - x0) * u;
    const trolley = sim.spawn('worksTrolley', { x, y: rail });
    out.push(trolley, sim.spawn('worksLadle', { x, y: rail + DROP, data: { x0, x1, rail, end: f.end, u, go: t < 1 ? 1 : -1, full: true, tip: null, trolley } }));
    return out;
  },
  worksStamps: (sim, f) => {
    const out = [], cds = new Map(), n = f.n, y = f.y - 4.75;
    for (let i = 0; i < n; i++) {
      const x = f.x + (i - (n - 1) / 2) * STAMP_GAP, turn = f.dir > 0 ? i : n - 1 - i;
      out.push(sim.spawn('worksGantry', { x, y: f.y - 5.7 }));
      out.push(sim.spawn('worksStamp', { x, y, data: { x, y, drop: 4.75 - STAMP_HH - 0.14, period: STAMP_PERIOD, phase: (f.phase || 0) + 3 * STAMP_PERIOD - turn * STAMP_LAG, cds } }));
    }
    return out;
  },
  worksValve: (sim, f) => [sim.spawn('worksValve' + (f.dir > 0 ? 'R' : 'L'), { x: f.x, y: f.y })],
  worksMelt: (sim, f) => [sim.spawn('worksMelt', { x: f.x, y: f.y - 0.7 })],
};
export const props = [];
