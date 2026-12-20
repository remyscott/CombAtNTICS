// What only the Scrap Reef has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim.
//   reefMagnet  the yard's electromagnet, on a trolley under a gantry: lifts metal and mechs, carries them over, lets go
//   reefAnchor  a ship's anchor on a chain: shoot the shackle and it comes down
//   reefStack   crushed cars, stacked as high as they will just stand
//   reefTear    torn plating or rebar, that cuts whoever is driven onto it
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, circle, poly } from '../kinds.js';
import { BTN, DT, GRAVITY } from '../constants.js';
import { ticks, loose, driveTo, smooth, hurtTouching } from './partkit.js';

// ---- the magnet -----------------------------------------------------------------------------------------------
// It works the two ends of its run by turns. At each: the coil warms (WARM), pulls with the head down (PULL), goes up
// and across still loaded (CARRY), stutters (STUTTER), lets go, and comes down for the next lift (REST). So what it
// drops at one end it picks up again there and takes back, unless somebody has moved it.
export const WARM = 0.9, PULL = 2.4, CARRY = 3, STUTTER = 0.6, REST = 1.7, HALF = WARM + PULL + CARRY + STUTTER + REST;
export const MAG_LIFT = 28, MAG_OVER = 2.4, MAG_HALF = 3.4;   // m/s² on what stands on the road under it, more the nearer; m it reaches beyond that; m either side
const GRIP = 2.6;          // m from the face at which a thing hangs on and is carried
const HEAD_H = 0.55;       // m from the head's middle to its face
const METALS = new Set(['steel', 'tungsten', 'hazard', 'painted', 'galvanised', 'corrugated', 'dark', 'aluminium', 'panel']);
/** Whether the magnet takes hold of this: a mech (but for a glass or gold hull), or anything loose of iron. */
export const magnetic = (e) => loose(e) && !e.kind.interp && (e.mech ? e.mech.mat.id !== 'glass' && e.mech.mat.id !== 'gold' : METALS.has(e.kind.finish?.metal));

// Where the head is and what the coil does, t seconds into its cycle: { k 0..1 along the run, drop 0..1, coil }.
export function magnetAt(t) {
  const back = t >= HALF, s = back ? t - HALF : t, from = back ? 1 : 0, to = 1 - from;
  if (s < WARM) return { k: from, drop: 1, coil: 'warm' };
  if (s < WARM + PULL) return { k: from, drop: 1, coil: 'live' };
  if (s < WARM + PULL + CARRY) {
    const c = (s - WARM - PULL) / CARRY, up = smooth(Math.min(1, c / 0.4)), over = smooth(Math.max(0, Math.min(1, (c - 0.25) / 0.75)));
    return { k: from + (to - from) * over, drop: 1 - up, coil: 'live' };
  }
  if (s < HALF - REST) return { k: to, drop: 0, coil: Math.floor(s * 10) & 1 ? 'warm' : 'live', hold: true };
  return { k: to, drop: smooth(Math.max(0, (s - HALF + REST - 0.5) / (REST - 0.5))), coil: null };
}
// Dead weight coming down on somebody: how fast it was falling, and who set it going, as of the step before it lands.
const noteFall = (sim, ent) => { const d = ent.data; d.vy = ent.body.getLinearVelocity().y; d.by = d.cut ?? sim.creditOf(ent); };
const FALLING = 6, FULL_FALL = 15;   // m/s: slower than the first it only leans on you; at the second it hits its hardest
// `ent` has come down on `other`: hurts it (once a second at most) by how fast it fell. Whoever is on top is not under it.
function crush(sim, ent, other, point, dmg, prop) {
  const d = ent.data, e = other?.mech ? other.mech.core : other, fast = d.vy || 0;
  if (!e || e.isGround || e.gone || fast < FALLING || (e.hp == null && !e.mech) || e.body.getPosition().y < ent.body.getPosition().y) return;
  if ((d.hurt ||= new Map()).get(e.id) > sim.tick) return;
  d.hurt.set(e.id, sim.tick + ticks(1));
  sim.damage(e, (e.mech ? dmg : prop) * Math.min(1, fast / FULL_FALL), d.by || 0, 'kinetic', point.x, point.y);
}
const RED = { metal: 'painted', tint: 0xa8321f, detail: 'plate', rust: 0.4 }, DARK = { metal: 'dark', detail: 'plate', rust: 0.35 };
const COIL = { type: 'kinematic', sensor: true, mask: 0, dmg: 0, shapes: [box(1.15, 0.09)], tick(sim, ent) { if (!ent.data.head || ent.data.head.gone) sim.despawn(ent); } };
defineKind('reefCoilWarm', { ...COIL, finish: { metal: 'enamel', tint: 0xffa030, detail: 'plain', rust: 0 }, glow: { color: 0xffa030, radius: 2.6, intensity: 0.7, light: false } });
defineKind('reefCoilLive', { ...COIL, finish: { metal: 'enamel', tint: 0x7fd8ff, detail: 'plain', rust: 0 }, glow: { color: 0x6fd3ff, radius: 5.5, intensity: 1.2 } });
defineKind('reefTrolley', {
  type: 'kinematic', dmg: 0, friction: 0.6,
  shapes: [box(0.95, 0.24)],
  look: [box(0.95, 0.24), circle(0.24, -0.62, -0.26, { finish: DARK }), circle(0.24, 0.62, -0.26, { finish: DARK }), box(0.34, 0.2, 0, 0.36, 0, { finish: DARK })],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.35 },
});
defineKind('reefMagnet', {
  type: 'kinematic', dmg: 0, friction: 0.7,
  shapes: [poly([[-1.45, 0.5], [-1.45, 0.05], [-1.05, -0.32], [1.05, -0.32], [1.45, 0.05], [1.45, 0.5]]), box(0.4, 0.22, 0, -0.5)],
  look: [
    poly([[-1.45, 0.5], [-1.45, 0.05], [-1.05, -0.32], [1.05, -0.32], [1.45, 0.05], [1.45, 0.5]]),
    box(1.5, 0.11, 0, 0.14, 0, { finish: DARK }), box(0.4, 0.22, 0, -0.5, 0, { finish: DARK }),
    poly([[-0.95, -0.3], [-0.12, -0.95], [0.02, -0.82], [-0.72, -0.3]], { finish: DARK }), poly([[0.72, -0.3], [-0.02, -0.82], [0.12, -0.95], [0.95, -0.3]], { finish: DARK }),
  ],
  finish: RED,
  tick(sim, ent) {
    const d = ent.data, P = ticks(HALF * 2), n = (sim.tick + ticks(d.phase || 0.02)) % P, at = magnetAt(n * DT);
    const x = d.x0 + (d.x1 - d.x0) * at.k, y = d.y0 + (d.y1 - d.y0) * at.drop;
    driveTo(ent.body, x, y);
    if (d.trolley && !d.trolley.gone) driveTo(d.trolley.body, x, d.top);
    const p = ent.body.getPosition(), v = ent.body.getLinearVelocity(), fx = p.x, fy = p.y + HEAD_H;
    if (d.state !== at.coil) {
      if (d.coil && !d.coil.gone) sim.despawn(d.coil);
      d.coil = at.coil ? sim.spawn(at.coil === 'live' ? 'reefCoilLive' : 'reefCoilWarm', { x: fx, y: fy, data: { head: ent } }) : null;
      if (at.coil === 'live' && d.state === 'warm' && !at.hold || !at.coil) sim.emit({ t: 'clang', x: fx, y: fy, f: at.coil ? 24 : 50 });
      d.state = at.coil;
    }
    if (d.coil) driveTo(d.coil.body, x, y + HEAD_H);
    if (at.coil !== 'live' && !at.hold) return;
    const done = new Set(), reach = (d.far ?? 9) + MAG_OVER, most = MAG_LIFT * (reach + 0.5) / (MAG_OVER + 0.5);
    for (const e0 of sim.entsInRect(fx - MAG_HALF, fy - 0.6, fx + MAG_HALF, fy + reach)) {
      const e = e0.mech ? e0.mech.core : e0;
      if (done.has(e)) continue;
      done.add(e);
      if (!magnetic(e)) continue;
      // (a pilot who holds down fights it: a quarter of the pull, and nothing holds on)
      const c = e.body.getWorldCenter(), dx = fx - c.x, dy = fy + 0.7 - c.y, l = Math.hypot(dx, dy) || 1;
      if (c.y < fy - 0.3 || l > reach) continue;
      const fight = e.mech && e.mech.input.buttons & BTN.DOWN, u = e.body.getLinearVelocity();
      let ax, ay;
      if (l < GRIP && !fight) { ax = (v.x + dx * 3 - u.x) * 0.22; ay = (v.y + dy * 3 - u.y) * 0.22 - GRAVITY * DT * e.body.getGravityScale(); }
      else {
        const pull = most * (1 - l / (reach + 0.5)) * (fight ? 0.25 : 1) * DT;
        ax = (dx / l) * pull + (v.x - u.x) * 0.02; ay = (dy / l) * pull;
      }
      for (const b of e.mech ? e.mech.ents : [e]) { const w = b.body.getLinearVelocity(); b.body.setLinearVelocity(Vec2(w.x + ax, w.y + ay)); b.body.setAwake(true); }
    }
  },
});

// ---- crushed cars ----------------------------------------------------------------------------------------------
// A car out of the crusher: an empty shell, slippery, and flat enough to stack. What the magnet carries, and what a
// stack is.
export const CAR_HW = 1.2, CAR_HH = 0.46, CAR_DMG = 24;
const CARS = ['reefCarRed', 'reefCarBlue', 'reefCarCream'];
for (const [i, tint] of [0xa23a26, 0x3f6f8c, 0xc8b68a].entries()) {
  defineKind(CARS[i], {
    hp: 130, density: 0.7, friction: 0.3, restitution: 0.05, dmg: 0.1,
    tick: noteFall, hit(sim, ent, other, point) { crush(sim, ent, other, point, CAR_DMG, 40); },
    shapes: [box(CAR_HW, CAR_HH)],
    look: [
      poly([[-1.2, 0.46], [-1.22, 0.0], [-0.95, -0.1], [0.98, -0.06], [1.22, 0.06], [1.2, 0.46]]),                                // the body, buckled
      poly([[-0.8, -0.06], [-0.62, -0.46], [0.55, -0.4], [0.82, -0.03]]),                                                          // the roof, flattened on it
      poly([[-0.62, -0.08], [-0.5, -0.33], [-0.06, -0.31], [-0.06, -0.06]], { finish: { metal: 'glass', detail: 'plain', rust: 0.2 } }),
      poly([[0.06, -0.06], [0.06, -0.3], [0.46, -0.28], [0.62, -0.05]], { finish: { metal: 'glass', detail: 'plain', rust: 0.2 } }),
      circle(0.27, -0.72, 0.24, { finish: { metal: 'silicone', detail: 'dome', rust: 0.3 } }), circle(0.27, 0.74, 0.24, { finish: { metal: 'silicone', detail: 'dome', rust: 0.3 } }),
      box(0.14, 0.07, 1.1, 0.14, 0, { finish: { metal: 'steel', detail: 'plain', rust: 0.3 } }),
    ],
    finish: { metal: 'painted', tint, detail: 'plate', rust: 0.55 },
  });
}

// ---- the anchor ------------------------------------------------------------------------------------------------
export const SLIP = 0.5, ANCHOR_DMG = 36;   // s the chain slips before it lets go; a full hit
const LINK = 0.76, LINKS = 2;
defineKind('reefShackle', {
  type: 'static', hp: 18, friction: 0.5,
  shapes: [box(0.5, 0.2, 0, 0.12), box(0.17, 0.32, -0.28, 0.5), box(0.17, 0.32, 0.28, 0.5), circle(0.2, 0, 0.62)],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.3 },
  glow: { color: 0xffb020, radius: 1.6, intensity: 0.6, light: false },
  // whoever breaks it is answerable for what comes down
  death(sim, ent, killerPid) {
    const a = ent.data.anchor, p = ent.body.getPosition();
    if (!a || a.gone) return;
    a.data.cut = killerPid || sim.creditOf(ent); a.data.loose = sim.tick + ticks(SLIP);
    a.body.setAwake(true);
    sim.emit({ t: 'clang', x: p.x, y: p.y, f: 60 });
    sim.emit({ t: 'biome', b: 'reef', k: 'slip', x: p.x, y: p.y });
  },
});
defineKind('reefAnchor', {
  interp: true,
  hp: 170, density: 3.4, friction: 0.7, restitution: 0.02, angularDamping: 0.3, dmg: 0,
  shapes: [
    box(0.2, 1.25), box(0.85, 0.14, 0, -0.95),
    poly([[0, 1.55], [-1.05, 0.85], [-1.4, 0.2], [-0.95, 0.45], [0, 0.95]]), poly([[0, 0.95], [0.95, 0.45], [1.4, 0.2], [1.05, 0.85], [0, 1.55]]),
  ],
  look: [
    box(0.2, 1.25), circle(0.14, -0.85, -0.95), circle(0.14, 0.85, -0.95), box(0.85, 0.1, 0, -0.95), circle(0.3, 0, -1.3, { finish: DARK }),
    poly([[0, 1.55], [-0.72, 1.22], [-0.45, 0.93], [0, 1.1]]), poly([[-0.72, 1.22], [-1.15, 0.75], [-0.85, 0.58], [-0.45, 0.93]]),
    poly([[0, 1.1], [0.45, 0.93], [0.72, 1.22], [0, 1.55]]), poly([[0.45, 0.93], [0.85, 0.58], [1.15, 0.75], [0.72, 1.22]]),
    poly([[-1.45, 0.1], [-0.68, 0.5], [-1.08, 0.95]], { finish: { metal: 'steel', detail: 'blade', rust: 0.3 } }), poly([[1.45, 0.1], [1.08, 0.95], [0.68, 0.5]], { finish: { metal: 'steel', detail: 'blade', rust: 0.3 } }),
  ],
  finish: { metal: 'tungsten', detail: 'plate', rust: 0.6 },
  tick(sim, ent) {
    const d = ent.data, v = ent.body.getLinearVelocity();
    // the chain slips through the broken shackle first: it judders down, and then it goes
    if (d.loose > sim.tick) ent.body.setLinearVelocity(Vec2(v.x * 0.9, sim.tick % 8 < 4 ? 1.4 : 0.2));
    noteFall(sim, ent);
  },
  hit(sim, ent, other, point) {
    if (!ent.data.loose) return;
    if (other && !other.isGround) return crush(sim, ent, other, point, ANCHOR_DMG, 120);
    if (ent.data.vy < FALLING) return;
    sim.emit({ t: 'clang', x: point.x, y: point.y, f: 60 });
    sim.emit({ t: 'biome', b: 'reef', k: 'land', x: point.x, y: point.y });
  },
});

// ---- torn plating ----------------------------------------------------------------------------------------------
// Each stands on y = 0 and points up; it is turned to stand out of whatever it was torn from.
export const TEAR_DMG = 14;
const BRIGHT = { metal: 'steel', detail: 'blade', rust: 0.35 };
const cuts = { type: 'static', friction: 0.35, dmg: 0, tick(sim, ent) { hurtTouching(sim, ent, { dmg: TEAR_DMG, prop: 10, every: 0.6, kick: 6 }); } };
defineKind('reefPlate', {
  ...cuts, hp: 160,
  shapes: [
    poly([[-1.4, 0.2], [-1.3, -1.0], [-0.7, -0.35], [-0.5, 0.2]]), poly([[-0.75, 0.2], [-0.62, -0.5], [-0.3, -1.9], [0.15, -0.6], [0.2, 0.2]]),
    poly([[0.05, 0.2], [0.15, -0.6], [0.72, -1.4], [0.8, -0.4], [0.8, 0.2]]), poly([[0.65, 0.2], [0.8, -0.4], [1.38, -0.8], [1.4, 0.2]]),
  ],
  look: [
    poly([[-1.4, 0.2], [-1.3, -1.0], [-0.7, -0.35], [-0.5, 0.2]], { finish: BRIGHT }), poly([[-0.75, 0.2], [-0.62, -0.5], [-0.3, -1.9], [0.15, -0.6], [0.2, 0.2]], { finish: BRIGHT }),
    poly([[0.05, 0.2], [0.15, -0.6], [0.72, -1.4], [0.8, -0.4], [0.8, 0.2]], { finish: BRIGHT }), poly([[0.65, 0.2], [0.8, -0.4], [1.38, -0.8], [1.4, 0.2]], { finish: BRIGHT }),
    poly([[-1.45, 0.25], [-1.42, -0.22], [-0.5, -0.12], [0.4, -0.26], [1.42, -0.14], [1.45, 0.25]]),   // the plate they are torn from, still painted
    circle(0.07, -1.0, 0.02, { finish: DARK }), circle(0.07, -0.2, 0.04, { finish: DARK }), circle(0.07, 0.6, 0.02, { finish: DARK }), circle(0.07, 1.15, 0.04, { finish: DARK }),
  ],
  finish: { metal: 'painted', tint: 0x8a4620, detail: 'plate', rust: 0.6 },
});
const rod = (x, lean, h, w = 0.075) => poly([[x - w, 0.1], [x - w + lean * h, -h], [x + w * 0.4 + lean * h, -h - 0.22], [x + w, 0.1]]);
defineKind('reefRebar', {
  ...cuts, hp: 110,
  shapes: [poly([[-1.2, 0.2], [-1.05, -0.3], [-0.3, -0.45], [0.7, -0.38], [1.2, 0.2]]), poly([[-1.0, -0.2], [-1.32, -1.35], [-0.5, -0.4]]), poly([[-0.5, -0.3], [-0.2, -1.95], [0.15, -0.35]]), poly([[0.1, -0.3], [0.62, -1.62], [0.7, -0.3]]), poly([[0.6, -0.25], [1.35, -1.0], [1.05, -0.1]])],
  look: [
    rod(-0.95, -0.28, 1.15), rod(-0.6, -0.05, 0.85), rod(-0.3, 0.06, 1.7), rod(0.0, -0.1, 1.25), rod(0.3, 0.2, 1.4), rod(0.62, 0.05, 0.9), rod(0.8, 0.55, 0.85),
    poly([[-1.2, 0.2], [-1.05, -0.3], [-0.3, -0.45], [0.7, -0.38], [1.2, 0.2]], { finish: { metal: 'concrete', detail: 'plain', rust: 0.4 } }),
  ],
  finish: { metal: 'steel', tint: 0xb8673a, detail: 'plain', rust: 0.5 },
});

// ---- placing them ----------------------------------------------------------------------------------------------
export const makers = {
  // y: the gantry's underside; x0 x1 and y1: the clear space it works in; far: from its lowest down to the road, m
  reefMagnet: (sim, f) => {
    const d = { x0: f.x0 + 1.7, x1: f.x1 - 1.7, top: f.y - 0.4, y0: f.y + 1.6, y1: f.y1 - 0.8, phase: f.phase, far: f.far }, at = magnetAt(((sim.tick * DT + (f.phase || 0)) % (HALF * 2)));
    const x = d.x0 + (d.x1 - d.x0) * at.k, y = d.y0 + (d.y1 - d.y0) * at.drop;
    d.trolley = sim.spawn('reefTrolley', { x, y: d.top });
    const head = sim.spawn('reefMagnet', { x, y, data: d });
    // the load it is found with, under its face
    return [d.trolley, head, sim.spawn(CARS[Math.floor(f.x) % 3], { x, y: Math.min(f.y1 - CAR_HH, y + HEAD_H + CAR_HH + 0.1) })];
  },
  // (x, y): under the plate it hangs from
  reefAnchor: (sim, f) => {
    const shackle = sim.spawn('reefShackle', { x: f.x, y: f.y }), out = [shackle];
    let prev = shackle.body, y = f.y + 0.62;
    for (let i = 0; i < LINKS; i++) {
      const link = sim.spawn('chainLink', { x: f.x, y: y + LINK / 2, angle: Math.PI / 2 });
      sim.world.createJoint(new RevoluteJoint({}, prev, link.body, Vec2(f.x, y)));
      prev = link.body; y += LINK; out.push(link);
    }
    const anchor = shackle.data.anchor = sim.spawn('reefAnchor', { x: f.x, y: y + 1.35 });
    sim.world.createJoint(new RevoluteJoint({}, prev, anchor.body, Vec2(f.x, y)));
    out.push(anchor);
    return out;
  },
  reefStack: (sim, f) => Array.from({ length: f.n }, (_, i) => {
    const s = Math.floor((f.seed || 0) / 4 ** i);
    return sim.spawn(CARS[(s + i) % 3], { x: f.x + [-0.22, 0.2, -0.1, 0.26][(s + i * 3) & 3], y: f.y - CAR_HH - 0.02 - i * (CAR_HH * 2 + 0.01), angle: s & 1 ? Math.PI : 0 });
  }),
  reefTear: (sim, f) => [sim.spawn(f.rebar ? 'reefRebar' : 'reefPlate', { x: f.x, y: f.y, angle: (f.turn * Math.PI) / 2 })],
};
export const props = [];
