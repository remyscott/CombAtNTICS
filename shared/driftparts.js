// What the Drift is furnished with, beyond the Foundry's furniture in props.js: terrain that breaks, loose things to
// knock about, and machines. The kinds are defined here (so importing this file registers them, on the server and in
// the browser alike), and spawnFeature() puts one generated feature into a sim.
//
// Like everything in props.js, the machines run on the server's tick (kind.tick is the server's alone) and reach the
// browser as bodies that move; nothing here is sent but the entities themselves. A kind's shapes are fixed, so what
// has to come in sizes is either built of 1.5 m pieces (a blast door) or spawned at a scale (a laser's beam).
import { Vec2, AABB, RevoluteJoint, RopeJoint } from 'planck';
import { defineKind, KINDS, box, circle, ngon, poly } from './kinds.js';
import { BTN, DT, GRAVITY, TICK_RATE } from './constants.js';
import { ticks, loose, cycle, driveTo, smooth, fling, liftOf } from './biomes/partkit.js';
import { BIOME_MAKERS, BIOME_PROPS } from './biomes/parts.js';
import './props.js';   // the Foundry's kinds, which spawnFeature also places

const CELL = 1.5, HALF = CELL / 2;
// ---- terrain that breaks ---------------------------------------------------------------------------------------

// A block of loose masonry filling one cell. It breaks like anything with hp, and it also gives way under a mech
// that stands on it for CRUMBLE_AFTER seconds (the count runs back down when the mech steps off). Gone for good.
export const CRUMBLE_AFTER = 0.6;
defineKind('crumbleBlock', {
  type: 'static', hp: 60, friction: 0.7, restitution: 0.05, sound: 'stone',
  shapes: [box(HALF, HALF)],
  finish: { metal: 'brick', detail: 'plain', rust: 0.5 },
  tick(sim, ent) {
    const d = ent.data, body = ent.body, top = body.getPosition().y - HALF;
    let stood = false;
    for (let ce = body.getContactList(); ce && !stood; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching() || !c.isEnabled()) continue;
      const other = (c.getFixtureA().getBody() === body ? c.getFixtureB() : c.getFixtureA()).getBody(), oe = other.getUserData();
      stood = !!oe?.mech && (oe.kind.vital || oe.kind.hull) && other.getPosition().y < top;
    }
    d.stood = stood ? (d.stood || 0) + 1 : Math.max(0, (d.stood || 0) - 1);
    if (d.stood >= ticks(CRUMBLE_AFTER)) sim.damage(ent, ent.hp + 1, 0, 'kinetic');
  },
});

// A pane of glass filling one cell: cover that the first real hit shatters.
defineKind('glassPane', {
  type: 'static', hp: 8, friction: 0.3, restitution: 0.05,
  shapes: [box(HALF, HALF)],
  finish: { metal: 'glass', detail: 'plain', rust: 0 },
});

// A stand of crystal: fixed cover, hard to break, that stays where it grew.
defineKind('shardCluster', {
  type: 'static', hp: 70, friction: 0.5, restitution: 0.1,
  shapes: [
    poly([[-0.75, 0.7], [-0.5, -0.35], [-0.1, 0.7]]),
    poly([[-0.3, 0.7], [0.05, -0.7], [0.4, 0.7]]),
    poly([[0.2, 0.7], [0.6, -0.15], [0.8, 0.7]]),
  ],
  finish: { metal: 'crystal', detail: 'plain', rust: 0 },
  glow: { color: 0x9ad8ff, radius: 2.4, intensity: 0.45, light: false },
});

// ---- loose props -----------------------------------------------------------------------------------------------

// A lantern: its light goes where it is knocked.
defineKind('lantern', {
  hp: 30, density: 0.7, friction: 0.6, restitution: 0.2,
  shapes: [poly([[-0.2, -0.32], [0.2, -0.32], [0.3, 0.3], [-0.3, 0.3]]), box(0.1, 0.06, 0, -0.38)],
  finish: { metal: 'brass', detail: 'plate', rust: 0.3 },
  glow: { color: 0xffc070, radius: 8, intensity: 0.85 },
});

// A block of ice: it slides a long way on anything.
defineKind('iceBlock', {
  hp: 50, density: 0.9, friction: 0.01, restitution: 0.05,
  shapes: [box(0.7, 0.7)],
  finish: { metal: 'ice', detail: 'plain', rust: 0 },
});

// A spore pod: it bursts into a cloud that hangs about (drawn from the 'steam' event; the sporeCloud it leaves marks
// where the cloud is for as long as it lasts).
export const SPORE_SECONDS = 6, SPORE_R = 3.5;
defineKind('sporeCloud', {
  type: 'static', sensor: true, mask: 0, ttl: SPORE_SECONDS,
  shapes: [circle(0.12)],
  finish: { metal: 'fungus', detail: 'plain', rust: 0 },
});
defineKind('sporePod', {
  hp: 12, density: 0.3, friction: 0.7, restitution: 0.3, sound: 'rubber',
  shapes: [ngon(8, 0.5, 0, 0, Math.PI / 8)],
  finish: { metal: 'fungus', detail: 'dome', rust: 0 },
  glow: { color: 0xb6ff7a, radius: 1.1, intensity: 0.35, light: false },
  death(sim, ent) {
    const p = ent.body.getPosition();
    sim.spawn('sporeCloud', { x: p.x, y: p.y, data: { r: SPORE_R } });
    sim.emit({ t: 'steam', x: p.x, y: p.y + 0.5, h: SPORE_R, dur: SPORE_SECONDS });
  },
});

// A barrel of quench: it bursts into steam that puts out every fire near it, on mechs and on wood.
export const QUENCH_R = 5;
defineKind('quenchBarrel', {
  hp: 22, density: 0.6, friction: 0.5, restitution: 0.2,
  shapes: [ngon(8, 0.6, 0, 0, Math.PI / 8)],
  finish: { metal: 'painted', tint: 0x2f6f9a, detail: 'plate', rust: 0.25 },
  glow: { color: 0x7fd8ff, radius: 1.2, intensity: 0.4, light: false },
  death(sim, ent) {
    const p = ent.body.getPosition();
    sim.emit({ t: 'steam', x: p.x, y: p.y + 0.6, h: QUENCH_R, dur: 1.4 });
    for (const e of sim.entsInCircle(p.x, p.y, QUENCH_R)) if (e !== ent) sim.douse(e);
  },
});

// A boulder: heavy, round enough to roll, and all but unbreakable.
defineKind('boulder', {
  hp: 320, density: 2.6, friction: 0.8, restitution: 0.05, sound: 'stone',
  shapes: [ngon(7, 0.85, 0, 0, 0.3)],
  finish: { metal: 'rock', detail: 'plain', rust: 0.3 },
});

// A felled log. It burns.
defineKind('log', {
  hp: 70, density: 0.6, friction: 0.7, restitution: 0.1,
  shapes: [box(1.5, 0.34)],
  finish: { metal: 'wood', detail: 'plain', rust: 0.4 },
  flammable: true, sound: 'wood',
});

// A clay pot: it breaks at a touch.
defineKind('clayPot', {
  hp: 8, density: 0.7, friction: 0.6, restitution: 0.05, sound: 'stone',
  shapes: [poly([[-0.2, -0.45], [0.2, -0.45], [0.38, -0.1], [0.3, 0.45], [-0.3, 0.45], [-0.38, -0.1]])],
  finish: { metal: 'clay', detail: 'plain', rust: 0.2 },
});

// A cable drum on its side: a big wooden wheel that rolls.
defineKind('cableDrum', {
  hp: 90, density: 0.7, friction: 0.8, restitution: 0.15, angularDamping: 0.1,
  shapes: [ngon(8, 0.8), box(0.22, 0.22)],
  finish: { metal: 'wood', detail: 'dome', rust: 0.35 },
  flammable: true, sound: 'wood',
});

// A sandbag: dead weight. It stays where it is put and soaks up a lot.
defineKind('sandbag', {
  hp: 110, density: 1.7, friction: 0.95, restitution: 0, linearDamping: 0.3, angularDamping: 2,
  shapes: [poly([[-0.62, 0.26], [-0.5, -0.26], [0.5, -0.26], [0.62, 0.26]])],
  finish: { metal: 'sand', detail: 'plain', rust: 0.2 },
});

// A puffball: nearly weightless and very bouncy.
defineKind('puffball', {
  hp: 40, density: 0.25, friction: 0.6, restitution: 0.92, sound: 'rubber',
  shapes: [ngon(10, 0.6)],
  finish: { metal: 'fungus', detail: 'dome', rust: 0 },
});

// ---- machines --------------------------------------------------------------------------------------------------

// A piston press: a heavy head on a telescoping ram, hung from a housing set into the ceiling, that slams down to the
// floor on a timer, shutting the passage under it and crushing what is there. Three bodies: the housing (static), the
// head with the ram on it, and the sleeve the ram runs in (kinematic, a picture only: it follows the head out at half
// its travel). At rest the head hangs just under the housing, in sight, and everything of it above stays inside a
// ceiling as thin as a Foundry storey's floor (spawnFeature measures the rock and hangs it lower where it has to).
// data: { x, y (the head's centre, up), h (m it comes down), top (where the housing's gland is), sleeve, period (s),
//         phase (s), dmg (a mech caught under it), propDmg }
// The cycle: up for PRESS_UP of it (hissing for PRESS_TELL s before it goes), down in PRESS_SLAM seconds, shut until
// PRESS_SHUT of it, then drawn back up.
// Nothing it moves ends up inside rock. The head is frictionless and its top slopes, so nothing rides it or is dragged
// along its sides; the ram and sleeve are not solid. What would be squeezed between the head and the floor stops it
// short and is crushed and thrown clear to whichever side has room; what is still on the head as it draws back up holds
// it until it has been tipped off.
export const PRESS_HW = 1.4, PRESS_UP = 0.45, PRESS_SHUT = 0.75, PRESS_SLAM = 0.2, PRESS_TELL = 0.5, PRESS_DMG = 70;
export const PRESS_STAGE = 2.8, PRESS_GLAND = 0.25;   // m: each stage of the ram; how far the housing's gland hangs under its mount
const PRESS_LAP = 0.4, PRESS_STEP = 0.55, RAM_HW = 0.28, SLEEVE_HW = 0.4, BARREL_HW = 0.62;   // m: (stage overlap; the most it moves a tick)
const PRESS_REACH = 2 * (PRESS_STAGE - PRESS_LAP);   // the longest stroke the ram makes
const pressAt = (u, P) => {   // how far out the head is, 0..1, at point u of a cycle P ticks long
  const slam = Math.min(0.2, ticks(PRESS_SLAM) / P);
  return u < PRESS_UP ? 0 : u < PRESS_UP + slam ? (u - PRESS_UP) / slam : u < PRESS_SHUT ? 1 : 1 - smooth((u - PRESS_SHUT) / (1 - PRESS_SHUT));
};
// What a thing takes up: its own solid fixtures, or a mech's all together (by their broad-phase boxes, a tenth of a
// metre fat all round, so the head stops just short of what it would crush).
function boundsOf(e) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const o of e.mech ? e.mech.ents : [e]) {
    if (o.gone) continue;
    for (let f = o.body.getFixtureList(); f; f = f.getNext()) {
      if (f.isSensor()) continue;
      const a = f.getAABB(0);
      b.x0 = Math.min(b.x0, a.lowerBound.x); b.y0 = Math.min(b.y0, a.lowerBound.y);
      b.x1 = Math.max(b.x1, a.upperBound.x); b.y1 = Math.max(b.y1, a.upperBound.y);
    }
  }
  return b;
}
// Which way to throw a thing out from under the head at x: its own side, unless rock stops it getting clear there
// (0: there is no getting out either way).
function clearSide(sim, x, b) {
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, own = cx < x ? -1 : 1;
  const room = (dir) => {
    const need = dir > 0 ? x + PRESS_HW - b.x0 : b.x1 - (x - PRESS_HW);   // how far it must go to be out from under it
    const hit = sim.raycast(cx, cy, cx + dir * (need + 1), cy, (e) => e.isGround);
    return (hit ? Math.abs(hit.x - cx) - (b.x1 - b.x0) / 2 : need + 1) - need;
  };
  if (room(own) >= 0) return own;
  return room(-own) >= 0 ? -own : 0;
}
const pressHurt = (sim, d, target, cyc, x, y) => {
  const hit = (d.hit ||= new Map());
  if (hit.get(target.id) === cyc) return false;
  if (hit.size > 30) for (const [id, c] of hit) if (c !== cyc) hit.delete(id);
  hit.set(target.id, cyc);
  if (target.mech) sim.damage(target, d.dmg ?? PRESS_DMG, 0, 'kinetic', x, y);
  else if (target.hp != null) sim.damage(target, d.propDmg ?? 250, 0, 'kinetic', x, y);
  return true;
};
// Its finishes. A part is baked so each pixel shows the piece it lies deepest in (render/textures.js bakePart), so what
// is laid on the head or the barrel says `over`, or the big piece under it swallows it. Little rust: it is kept up.
const IRON = { metal: 'dark', detail: 'plate', rust: 0.12 }, BAND = { metal: 'gunmetal', detail: 'plate', rust: 0.1, over: 1 };
const HAZARD = { metal: 'hazard', detail: 'plain', rust: 0.08, over: 2 }, FACE = { metal: 'steel', detail: 'blade', rust: 0.04, over: 2 };
const BRIGHT = { metal: 'steel', detail: 'blade', rust: 0.05 }, CHROME = { metal: 'chrome', detail: 'plain', rust: 0, over: 1 };
const BARREL_F = { metal: 'steel', detail: 'plate', rust: 0.12 }, HOOP = { metal: 'dark', detail: 'plain', rust: 0.1, over: 1 };
const HOSE = { metal: 'painted', tint: 0xa8301e, detail: 'plain', rust: 0.15, over: 1 }, GLAND = { metal: 'gunmetal', detail: 'plate', rust: 0.08, over: 1 };
const HEAD = [[-PRESS_HW, HALF], [PRESS_HW, HALF], [PRESS_HW, -0.05], [0.42, -HALF], [-0.42, -HALF], [-PRESS_HW, -0.05]];
const BOLT = { metal: 'chrome', detail: 'plain', rust: 0, over: 3 };
const bolts = (pts, r = 0.065) => pts.map(([x, y]) => circle(r, x, y, { finish: BOLT }));
defineKind('pistonPress', {
  type: 'kinematic', friction: 0, dmg: 0,
  shapes: [poly(HEAD)],
  look: [
    box(RAM_HW, PRESS_STAGE / 2, 0, -HALF - PRESS_STAGE / 2, 0, { finish: BRIGHT }),   // the ram
    box(0.05, PRESS_STAGE / 2 - 0.1, -0.12, -HALF - PRESS_STAGE / 2, 0, { finish: CHROME }),   // the shine down it
    poly(HEAD, { finish: IRON }),
    poly([[-PRESS_HW + 0.12, -0.1], [-0.38, -HALF + 0.1], [0.38, -HALF + 0.1], [PRESS_HW - 0.12, -0.1], [PRESS_HW - 0.12, 0.06], [-PRESS_HW + 0.12, 0.06]], { finish: BAND }),   // the cap plate
    box(PRESS_HW - 0.02, 0.21, 0, 0.3, 0, { finish: HAZARD }),   // the striped band
    box(PRESS_HW + 0.04, 0.1, 0, HALF - 0.1, 0, { finish: FACE }),   // the striking face
    box(0.5, 0.11, 0, -HALF - 0.04, 0, { finish: GLAND }), box(0.36, 0.07, 0, -HALF - 0.2, 0, { finish: GLAND }),   // where the ram is keyed in
    ...bolts([[-1.18, -0.02], [1.18, -0.02], [-0.72, -0.36], [0.72, -0.36], [-0.36, -HALF - 0.04], [0.36, -HALF - 0.04]], 0.075),
  ],
  finish: IRON,
  tick(sim, ent) {
    const d = ent.data, P = ticks(d.period || 4), s = d.h ?? 3, top = d.top ?? d.y - HALF, x = d.x;
    const T = sim.tick + Math.round((d.phase || 0) * TICK_RATE), t = T % P, cyc = Math.floor(T / P);
    const out = pressAt(t / P, P), was = pressAt(((t + P - 1) % P) / P, P);
    const p = ent.body.getPosition(), floor = d.y + HALF + s;
    const go = ticks(PRESS_UP * (d.period || 4)), tell = ticks(PRESS_TELL);
    // the tell: a hiss from under the housing, and the head shivers on its ram
    if (t === Math.max(0, go - tell)) sim.emit({ t: 'steam', x, y: top + 0.05, h: 0.9, dur: 0.35 });
    const shiver = t < go && t >= go - tell ? 0.025 * (1 + Math.sin(t * 2.3)) : 0;
    let want = d.y + s * out + shiver;
    want = Math.max(p.y - PRESS_STEP, Math.min(p.y + PRESS_STEP, want));
    let jam = false;
    if (want > p.y + 1e-6) {
      // coming down: what it would squeeze against the floor stops it, and is crushed and thrown out from under it
      const done = new Set();
      for (const e of sim.entsInRect(x - PRESS_HW + 0.02, p.y + HALF - 0.1, x + PRESS_HW - 0.02, floor)) {
        if (e === ent || !loose(e)) continue;
        const target = e.mech ? e.mech.core : e;
        if (done.has(target)) continue;
        done.add(target);
        const b = boundsOf(target);
        if (b.x1 < x - PRESS_HW + 0.02 || b.x0 > x + PRESS_HW - 0.02 || b.y0 < p.y + HALF - 0.25) continue;
        if (floor - (want + HALF) > b.y1 - b.y0 + 0.02) continue;
        want = Math.max(p.y, Math.min(want, b.y0 - HALF - 0.01));
        jam = true;
        const hx = Math.max(b.x0, Math.min(b.x1, x));
        if (pressHurt(sim, d, target, cyc, hx, b.y0)) sim.emit({ t: 'clang', x: hx, y: b.y0, f: 60 });
        const side = target.gone ? 0 : clearSide(sim, x, b);
        if (side) fling(target, side * 9, null);
      }
    } else if (want < p.y - 1e-6) {
      // drawing back up: what is still on it holds it, and is tipped off to the side it is on
      const done = new Set();
      for (const e of sim.entsInRect(x - PRESS_HW, p.y - HALF - 0.3, x + PRESS_HW, p.y + 0.1)) {
        if (e === ent || !loose(e)) continue;
        const target = e.mech ? e.mech.core : e;
        if (done.has(target)) continue;
        done.add(target);
        const b = boundsOf(target);
        // (on it: its foot down on the head's top, not above the ceiling, nor beside the head)
        if (b.x1 < x - PRESS_HW || b.x0 > x + PRESS_HW || b.y1 > p.y + 0.15 || b.y1 < p.y - HALF - 0.3 || (b.y0 + b.y1) / 2 > p.y - 0.3) continue;
        if (b.y0 - (p.y - want) > top + 0.03) continue;
        want = Math.max(want, p.y - Math.max(0, b.y0 - top - 0.03));
        const side = (b.x0 + b.x1) / 2 < x ? -1 : 1, v = target.body.getLinearVelocity();
        if (v.x * side < 5) fling(target, side * 5, null);
      }
    }
    driveTo(ent.body, x, want);
    if (d.sleeve && !d.sleeve.gone) driveTo(d.sleeve.body, x, top + Math.max(0, want - d.y) / 2);
    if (!jam && want >= d.y + s - 1e-6 && out >= 1 && was < 1) sim.emit({ t: 'clang', x, y: floor, f: 60 });
  },
});
// The sleeve the ram runs in: a picture, following the head (the press's tick drives it). Its origin is its foot.
defineKind('pistonSleeve', {
  type: 'kinematic', sensor: true, mask: 0, dmg: 0,
  shapes: [box(SLEEVE_HW, PRESS_STAGE / 2, 0, -PRESS_STAGE / 2)],
  look: [
    box(SLEEVE_HW, PRESS_STAGE / 2, 0, -PRESS_STAGE / 2, 0, { finish: BRIGHT }),
    box(0.06, PRESS_STAGE / 2 - 0.15, -0.18, -PRESS_STAGE / 2, 0, { finish: CHROME }),
    box(SLEEVE_HW + 0.08, 0.1, 0, -0.1, 0, { finish: GLAND }),   // its gland, the ram coming out of it
  ],
  finish: BRIGHT,
});
// The housing: the cylinder set up into the ceiling, its gland hanging just under it. Its origin is the gland's foot.
const BARREL = PRESS_STAGE - PRESS_GLAND + 0.1;
defineKind('pistonHousing', {
  type: 'static', friction: 0.4, noProj: false,
  shapes: [box(0.55, PRESS_GLAND / 2, 0, -PRESS_GLAND / 2), box(BARREL_HW, BARREL / 2, 0, -PRESS_GLAND - BARREL / 2)],
  look: [
    box(BARREL_HW, BARREL / 2, 0, -PRESS_GLAND - BARREL / 2, 0, { finish: BARREL_F }),
    ...[0.55, 1.35, 2.15].map((y) => box(BARREL_HW + 0.06, 0.08, 0, -PRESS_GLAND - y, 0, { finish: HOOP })),   // its hoops
    box(0.07, BARREL / 2, BARREL_HW + 0.12, -PRESS_GLAND - BARREL / 2 - 0.2, 0, { finish: HOSE }),   // the line that feeds it
    box(1.25, 0.13, 0, -PRESS_GLAND - 0.02, 0, { finish: { ...IRON, over: 1 } }),   // the mount, flush with the ceiling
    box(0.55, PRESS_GLAND / 2, 0, -PRESS_GLAND / 2, 0, { finish: GLAND }), box(0.6, 0.05, 0, -0.04, 0, { finish: HAZARD }),
    ...bolts([[-1.05, -PRESS_GLAND - 0.02], [-0.8, -PRESS_GLAND - 0.02], [0.8, -PRESS_GLAND - 0.02], [1.05, -PRESS_GLAND - 0.02], [-0.42, -0.12], [0.42, -0.12]], 0.055),
  ],
  finish: BARREL_F,
});
// How far up from y the rock over x goes on unbroken (to at most `most` m), by the ground's own shapes.
function rockOver(sim, x, y, most) {
  const solidAt = (px, py) => {
    let hit = false;
    const at = Vec2(px, py);
    sim.world.queryAABB(new AABB(Vec2(px - 0.01, py - 0.01), Vec2(px + 0.01, py + 0.01)), (f) => {
      if (f.getBody().getUserData()?.isGround && !f.isSensor() && !f.getUserData()?.oneWay && f.testPoint(at)) hit = true;
      return !hit;
    });
    return hit;
  };
  let up = 0;
  while (up < most && [-BARREL_HW, 0, BARREL_HW].every((dx) => solidAt(x + dx, y - up - 0.1))) up += 0.25;
  return up;
}
// A press hung from the ceiling at y over a gap h tall. It hangs lower than flush when the stroke is longer than the
// ram reaches, or the ceiling too thin to take the ram drawn up.
function hangPress(sim, x, y, h, period, phase) {
  const rock = rockOver(sim, x, y, 8);
  // (with no rock over it at all, it hangs in the open, and there is nothing for it to poke through)
  const hang = Math.max(0, h - 2 * HALF - PRESS_GLAND - PRESS_REACH, rock > 0 ? PRESS_STAGE - PRESS_GLAND - rock + 0.1 : 0);
  const top = y + hang + PRESS_GLAND, s = Math.max(0.5, y + h - 2 * HALF - top);
  const housing = sim.spawn('pistonHousing', { x, y: top });
  const sleeve = sim.spawn('pistonSleeve', { x, y: top });
  const press = sim.spawn('pistonPress', { x, y: top + HALF, data: { x, y: top + HALF, h: s, top, sleeve, period, phase } });
  return [press, sleeve, housing];
}

// A fan duct: a grille that blows a column of wind. Up: the grille is in the floor and the column stands on it, `w`
// wide and `h` high. Left or right: the grille is in a wall and the column runs `h` metres out from it, `w` tall.
// The wind falls to FAN_FAR of its force at the far end and pushes less the faster a thing already goes with it
// (not at all at `top` m/s), so an upward one (stronger than gravity at the grille, weaker at the top) carries
// things up and holds them, steady, near its top.
// data: { w, h, dir: 'up' | 'left' | 'right' | 'down', force (m/s²), top (m/s) }
export const FAN_FORCE = 44, FAN_TOP = 16, FAN_FAR = 0.5;
const FAN_DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
defineKind('fanDuct', {
  type: 'static', sensor: true,
  shapes: [box(0.9, 0.12)],
  finish: { metal: 'mesh', detail: 'grip', rust: 0.3 },
  glow: { color: 0xbfe8ff, radius: 1.2, intensity: 0.3, light: false },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), w = (d.w || 3) / 2, h = d.h || 9;
    const [ux, uy] = FAN_DIRS[d.dir] || FAN_DIRS.up, force = d.force ?? (uy < 0 ? FAN_FORCE : 30), top = d.top ?? FAN_TOP;
    const x0 = ux ? Math.min(p.x, p.x + ux * h) : p.x - w, x1 = ux ? Math.max(p.x, p.x + ux * h) : p.x + w;
    const y0 = uy ? Math.min(p.y, p.y + uy * h) : p.y - w, y1 = uy ? Math.max(p.y, p.y + uy * h) : p.y + w;
    for (const e of sim.entsInRect(x0, y0, x1, y1)) {
      if (!loose(e)) continue;
      const body = e.body, c = body.getWorldCenter();
      if (c.x < x0 || c.x > x1 || c.y < y0 || c.y > y1) continue;
      const far = ((c.x - p.x) * ux + (c.y - p.y) * uy) / h, v = body.getLinearVelocity();
      // the wind pushes by how much faster than the thing it is going: nothing at `top`, twice over on what comes at it
      const lag = Math.min(2, 1 - (v.x * ux + v.y * uy) / top);
      if (lag <= 0) continue;
      const dv = force * (1 - (1 - FAN_FAR) * far) * lag * DT;
      body.setLinearVelocity(Vec2(v.x + ux * dv, v.y + uy * dv));
      body.setAwake(true);
    }
  },
});

// A grav lift: a pad whose shaft floats whatever is in it steadily upward and draws it to the middle. A pilot who
// holds down sinks through it instead. data: { w, h, speed (m/s) }
export const LIFT_SPEED = 7;
defineKind('gravLift', {
  type: 'static', sensor: true,
  shapes: [box(0.9, 0.1)],
  finish: { metal: 'anodised', tint: 0x2a8fb0, detail: 'grip', rust: 0 },
  glow: { color: 0x6fd3ff, radius: 2.6, intensity: 0.7 },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), w = (d.w || 3) / 2, h = d.h || 12, speed = d.speed || LIFT_SPEED;
    for (const e of sim.entsInRect(p.x - w, p.y - h, p.x + w, p.y)) {
      if (!loose(e)) continue;
      const body = e.body, c = body.getWorldCenter();
      if (c.x < p.x - w || c.x > p.x + w || c.y < p.y - h || c.y > p.y) continue;
      const sink = e.mech && e.mech.input.buttons & BTN.DOWN, v = body.getLinearVelocity();
      const want = sink ? speed * 0.7 : -speed;
      body.setLinearVelocity(Vec2(v.x * 0.98 + (p.x - c.x) * 1.5 * DT, v.y + (want - v.y) * 0.25 - GRAVITY * DT * body.getGravityScale()));
      body.setAwake(true);
    }
  },
});

// A laser gate: an emitter whose beam blinks on and off on a timer (or, with `sweep`, stays on and swings to and
// fro), burning the first thing in it. The beam is an entity of its own (laserBeam, a metre long, spawned at a scale
// of the gate's `len`), so the browser sees it come, go and swing.
// data: { len (m), dir: 'right' | 'left' | 'up' | 'down' or radians, period (s), phase (s), on (the share of the
//         period it is lit, 0.5), sweep (radians, the whole swing), dps }
export const LASER_DPS = 45, LASER_EVERY = 6;
const LASER_DIRS = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
defineKind('laserBeam', {
  type: 'kinematic', sensor: true, mask: 0, dmg: 0,
  shapes: [box(0.5, 0.012, 0.5, 0)],
  finish: { metal: 'enamel', tint: 0xff3b30, detail: 'plain', rust: 0 },
  glow: { color: 0xff3b30, radius: 1.4, intensity: 1.1, light: false },
  tick(sim, ent) { if (!ent.data.src || ent.data.src.gone) sim.despawn(ent); },
});
defineKind('laserGate', {
  type: 'static', noProj: true,
  shapes: [box(0.28, 0.28)],
  finish: { metal: 'dark', detail: 'plate', rust: 0.2 },
  glow: { color: 0xff3b30, radius: 1.6, intensity: 0.6, light: false },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition(), len = d.len || 6, u = cycle(sim, d, 3);
    const base = typeof d.dir === 'number' ? d.dir : LASER_DIRS[d.dir] ?? 0;
    const at = (v) => base + (d.sweep ? Math.sin(v * Math.PI * 2) * d.sweep / 2 : 0);
    const lit = d.sweep ? true : u < (d.on ?? 0.5);
    let beam = d.beam && !d.beam.gone ? d.beam : null;
    if (!lit) { if (beam) sim.despawn(beam); d.beam = null; return; }
    const a = at(u);
    if (!beam) beam = d.beam = sim.spawn('laserBeam', { x: p.x, y: p.y, angle: a, scale: len, data: { src: ent } });
    else if (d.sweep) beam.body.setAngularVelocity((at(u + 1 / ticks(d.period || 3)) - beam.body.getAngle()) / DT);
    if (sim.tick % LASER_EVERY) return;
    const dx = Math.cos(a), dy = Math.sin(a);
    const hit = sim.raycast(p.x + dx * 0.3, p.y + dy * 0.3, p.x + dx * len, p.y + dy * len, (e) => e.isGround || (e !== ent && e.kind.cat !== 'proj' && !e.kind.noProj));
    if (!hit || hit.ent.isGround) return;
    const target = hit.ent.mech ? hit.ent.mech.core : hit.ent;
    sim.beam = true;
    sim.damage(target, (d.dps ?? LASER_DPS) * LASER_EVERY / TICK_RATE, 0, 'energy', hit.x, hit.y);
    sim.beam = false;
  },
});

// A blast door: a wall that is only sometimes there. It is built of 1.5 m pieces stacked up the doorway
// (spawnFeature), all sharing one `door` record; the first piece (lead) works it and the rest follow. Open, the whole
// stack is drawn up by its own height into the ceiling. It will not come down on anything: it waits for the doorway
// to clear.
// data: { x, y (this piece's centre, shut), lead, door: { h, period (s), phase (s), open (share of the period), up } }
export const DOOR_HW = 0.4, DOOR_SPEED = 6;   // (m/s it opens and shuts at)
defineKind('blastDoor', {
  type: 'kinematic', friction: 0.5, dmg: 0,
  shapes: [box(DOOR_HW, HALF)],
  finish: { metal: 'panel', detail: 'plate', rust: 0.25 },
  tick(sim, ent) {
    const d = ent.data, door = d.door;
    if (d.lead) {
      const want = cycle(sim, door, 6) < (door.open ?? 0.4) ? door.h : 0, step = DOOR_SPEED * DT;
      if (want > door.up) door.up = Math.min(want, door.up + step);
      else if (want < door.up) {
        // the doorway under its foot, down to the sill
        const foot = d.y + HALF - door.up;
        const blocked = sim.entsInRect(d.x - DOOR_HW, foot, d.x + DOOR_HW, d.y + HALF - 0.05).some((e) => e.kind !== ent.kind && loose(e));
        if (!blocked) door.up = Math.max(want, door.up - step);
      }
    }
    driveTo(ent.body, d.x, d.y - door.up);
  },
});

// A rail car: a heavy flat car that shuttles between two stops on a timetable, waiting RAIL_WAIT of its round trip
// at each. What stands on it rides; what stands in its way is pushed along.
// data: { x0, x1, y (its centre), period (s, the round trip), phase (s) }
export const RAIL_WAIT = 0.15, RAIL_HH = 0.3;
const railAt = (u) => (u < RAIL_WAIT ? 0 : u < 0.5 ? smooth((u - RAIL_WAIT) / (0.5 - RAIL_WAIT)) : u < 0.5 + RAIL_WAIT ? 1 : 1 - smooth((u - 0.5 - RAIL_WAIT) / (0.5 - RAIL_WAIT)));
defineKind('railCar', {
  type: 'kinematic', friction: 0.95, dmg: 0.1,
  shapes: [box(2.4, RAIL_HH), box(0.5, 0.14, -1.5, RAIL_HH + 0.14), box(0.5, 0.14, 1.5, RAIL_HH + 0.14)],
  finish: { metal: 'corrugated', detail: 'plate', rust: 0.45 },
  tick(sim, ent) {
    const d = ent.data;
    driveTo(ent.body, d.x0 + (d.x1 - d.x0) * railAt(cycle(sim, d, 10)), d.y);
  },
});

// A launch pad: whatever comes down on it is thrown up and forward. data: { dir (-1 | 1), up, fwd (m/s) }
export const PAD_UP = 24, PAD_FWD = 12;
defineKind('launchPad', {
  type: 'static', friction: 0.8,
  shapes: [box(0.9, 0.12)],
  finish: { metal: 'hazard', detail: 'grip', rust: 0.15 },
  glow: { color: 0xffb020, radius: 1.6, intensity: 0.6, light: false },
  tick(sim, ent) {
    const d = ent.data, body = ent.body, up = d.up ?? PAD_UP, fwd = (d.dir < 0 ? -1 : 1) * (d.fwd ?? PAD_FWD);
    let thrown = false;
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching()) continue;
      const other = (c.getFixtureA().getBody() === body ? c.getFixtureB() : c.getFixtureA()).getBody(), e = other.getUserData();
      if (!e || !loose(e) || (e.mech && !(e.kind.vital || e.kind.hull))) continue;
      if (other.getPosition().y > body.getPosition().y || other.getLinearVelocity().y < -up * 0.5) continue;   // under it, or thrown already
      fling(e, fwd, -up);
      thrown = true;
    }
    if (thrown) { const p = body.getPosition(); sim.emit({ t: 'clang', x: p.x, y: p.y, f: 40 }); }
  },
});

// ---- placing them ----------------------------------------------------------------------------------------------

// The loose things a generator may ask for by name ({ type: 'prop', kind }): the Foundry's and the Drift's own.
export const PROP_KINDS = [
  'crate', 'crateSteel', 'barrel', 'tire', 'gasCanister', 'girder', 'ingot', 'pipe',
  'lantern', 'iceBlock', 'shardCluster', 'sporePod', 'quenchBarrel', 'boulder', 'log', 'clayPot', 'cableDrum', 'sandbag', 'puffball',
  ...BIOME_PROPS,   // and what only one biome has (shared/biomes/<id>.parts.js)
];

// Hangs `links` chain links from a fixed point and ends them with a ball (as the Foundry does, shared/maps.js). The
// rope from the hook to the ball caps the chain's length, so hard knocks never pull the links apart.
function wreckingBall(sim, x, y, links) {
  const out = [];
  let prev = sim.ground, py = y;
  for (let i = 0; i < links; i++) {
    const link = sim.spawn('chainLink', { x, y: py + 0.38, angle: Math.PI / 2 });
    sim.world.createJoint(new RevoluteJoint({}, prev, link.body, Vec2(x, py)));
    prev = link.body; py += 0.76;
    out.push(link);
  }
  const ball = sim.spawn('wreckingBall', { x, y: py + 1.2, vx: 9 });
  sim.world.createJoint(new RevoluteJoint({}, prev, ball.body, Vec2(x, py)));
  sim.world.createJoint(new RopeJoint({
    maxLength: py - y + 0.02, localAnchorA: sim.ground.getLocalPoint(Vec2(x, y)), localAnchorB: ball.body.getLocalPoint(Vec2(x, py)),
  }, sim.ground, ball.body));
  out.push(ball);
  return out;
}

// One feature each, all in metres and world coordinates (+y down). Every maker returns the entities it spawned.
const one = (ent) => [ent];
const MAKERS = {
  // a loose thing standing on the floor at y
  prop: (sim, f) => (PROP_KINDS.includes(f.kind) && KINDS[f.kind] ? one(sim.spawn(f.kind, { x: f.x, y: f.y - liftOf(KINDS[f.kind]) })) : []),
  // (x, y): the centre of the cell it fills
  crumble: (sim, f) => one(sim.spawn('crumbleBlock', { x: f.x, y: f.y })),
  glass: (sim, f) => one(sim.spawn('glassPane', { x: f.x, y: f.y })),
  // a platform riding between y0 (top) and y1 (bottom)
  lift: (sim, f) => { const y = (f.y0 + f.y1) / 2; return one(sim.spawn('platform', { x: f.x, y, data: { x: f.x, y, dx: 0, dy: (f.y1 - f.y0) / 2, period: f.period || 6, phase: f.phase || 0 } })); },
  spinner: (sim, f) => one(sim.spawn('spinner', { x: f.x, y: f.y, data: { w: f.w ?? 1.1 } })),
  ball: (sim, f) => wreckingBall(sim, f.x, f.y, Math.max(1, Math.round(f.links || 5))),
  vent: (sim, f) => one(sim.spawn('steamVent', { x: f.x, y: f.y - 0.1, data: { h: f.h, period: 4, burst: 1.6, lift: 20, phase: f.phase || 0 } })),
  // hangs from the ceiling at y and comes down to the floor h under it (the press first)
  press: (sim, f) => hangPress(sim, f.x, f.y, f.h || 6, f.period || 4, f.phase || 0),
  // up or down: (x, y) is the middle of the grille, the column w wide and h long; left or right: the grille stands
  // in the wall, turned to face along the column, which is w tall
  fan: (sim, f) => {
    const dir = FAN_DIRS[f.dir] ? f.dir : 'up', side = FAN_DIRS[dir][0];
    return one(sim.spawn('fanDuct', { x: f.x, y: f.y - (dir === 'up' ? 0.12 : 0), angle: side ? Math.PI / 2 : 0, data: { w: f.w, h: f.h, dir, ...(f.force != null && { force: f.force }) } }));
  },
  gravlift: (sim, f) => one(sim.spawn('gravLift', { x: f.x, y: f.y - 0.1, data: { w: f.w, h: f.h } })),
  laser: (sim, f) => one(sim.spawn('laserGate', { x: f.x, y: f.y, data: { len: f.len, dir: f.dir ?? 'right', period: f.period || 3, phase: f.phase || 0, ...(f.sweep && { sweep: f.sweep }), ...(f.on != null && { on: f.on }) } })),
  // (x, y): the middle of the sill; h: the doorway's height (rounded up to whole 1.5 m pieces)
  door: (sim, f) => {
    const n = Math.max(1, Math.ceil((f.h || CELL) / CELL - 1e-6));
    const door = { h: n * CELL, period: f.period || 6, phase: f.phase || 0, open: f.open ?? 0.4, up: 0 };
    const out = [];
    for (let i = 0; i < n; i++) { const y = f.y - HALF - i * CELL; out.push(sim.spawn('blastDoor', { x: f.x, y, data: { x: f.x, y, lead: i === 0, door } })); }
    return out;
  },
  // y: the rails it runs on
  railcar: (sim, f) => { const y = f.y - RAIL_HH - 0.3; return one(sim.spawn('railCar', { x: f.x0, y, data: { x0: f.x0, x1: f.x1, y, period: f.period || 10, phase: f.phase || 0 } })); },
  pad: (sim, f) => one(sim.spawn('launchPad', { x: f.x, y: f.y - 0.12, data: { dir: f.dir < 0 ? -1 : 1 } })),
  hopper: (sim, f) => one(sim.spawn('crateHopper', { x: f.x, y: f.y, data: { every: f.every || 2.6 } })),
  // (x, y): the middle of the chamber's floor; w, h: the chamber
  incinerator: (sim, f) => one(sim.spawn('incinerator', { x: f.x, y: f.y - 0.1, data: { w: (f.w || 5) / 2, h: f.h || 2, prop: 14, mech: 9 } })),
};
for (const type of Object.keys(BIOME_MAKERS)) if (MAKERS[type]) throw new Error(`feature "${type}" is taken`); else MAKERS[type] = BIOME_MAKERS[type];
export const FEATURE_TYPES = Object.keys(MAKERS);

/** Puts one feature into the sim (the server does this, as it populates a map). Returns what it spawned; a type or a
 *  prop kind it does not know spawns nothing. */
export function spawnFeature(sim, f) {
  const make = f && Object.hasOwn(MAKERS, f.type) ? MAKERS[f.type] : null;
  return make ? make(sim, f) : [];
}
