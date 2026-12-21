// Energy guns: no ammunition, no reloading, they drink from the battery instead.
//   Plasma Pistol   quick bolts, a few energy each
//     -> Scatter Plasma     three weaker bolts in a fan
//        -> Plasma Gatling  a heavy six-barrelled gun: spins up, then twelve bolts a second that hit harder as it heats; vents when white-hot
//     -> Bouncing Plasma    bolts that glance off the map twice before they die
//     -> Sine Wave          a slow, heavy shot that weaves along a sine path through walls, hitting each thing once
//     -> Ball Lightning     a slow, heavy ball that zaps what it passes and bursts in a blast on what it touches
//        -> Storm Cell      the ball stops where you aimed and hangs there zapping, then goes off
//        -> Chain Lightning its zaps leap from target to target, and its burst arcs out
//        -> Gargantua       the ball, enormous: slower, a far longer charge, a huge zap reach and a huge blast
//     -> Beam       a continuous ray while the key is held; damage per second follows its power setting
//        -> Annihilator     a heavy beam that builds the longer it is held, and at full ramp goes through what it hits
//        -> Prism Beam      three thinner rays in a narrow fan
//        -> Cutting Torch   a few metres of ray, twice the damage per energy
//        -> Leech Beam      the beam's damage, and it drinks the target's battery and gives you half
//        -> Tractor Beam    no damage; pulls what it touches in (pushes with the steady key)
//     -> Pulse      hold to charge, release a lance that strikes at once and bursts where it lands
//        -> Pulse Repeater   two chambers charging in turn: automatic lances
//        -> Lance            the lance passes through walls and everything in its line
//        -> Atomizer         a big, heavy, slow-aiming gun: a slower leak, a deeper capacitor fed from a share of the
//                            battery, and wide blasts all along the lance as well as where it lands; hits hardest
//        -> Nova             the charge goes off as a burst all round the mech; charging roots you to the spot
//           (Lance, Atomizer and Nova draw 40/s for 28/s of charge, so a charge costs 1.4x; they need one charge to fire.
//           Prism, Torch and Tractor likewise run at twice the rating for half the output per energy: the same
//           full-battery output, but a lower sustained one, so a thorium reactor and a small cell do run dry.)
// Bolts are bodies that die on the first thing they touch; blades and props swat them. Guns and turrets stop nothing.
// Mods (meta.mods): every gun takes Efficient Emitters, and has one to three of its own, defined with it below. A mod
// several guns share (Long Lens, Long Arcs, Sealed Cell, Fast Charge) has each gun's own numbers in its text. Focus
// Lens is still defined on most of them; which mods a gun offers is the table in ../offers.js.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, dualKinds, box, circle, ngon, poly } from '../../kinds.js';
import { ignite } from './guns.js';
import { BTN, DT, FLAG, sec } from '../../constants.js';
import { Part, hash01 } from '../part.js';

const FOCUS_REACH = 1.35;   // Focus Lens: range, reach and bolt speed times this
const FOCUS_SPREAD = 0.5;   // ... and fans and splits times this
const FOCUS_NOVA = 1.25;    // ... and a nova's radius times this
const EFFICIENT = 0.8;      // Efficient Emitters: energy times this for the same output
// Overdrive: while the boost key is held a powered energy gun (beams, pulse charging) runs at this many times its
// level. Draw goes with the square of the level, so it is 1.6x the output for 2.56x the energy (Part.throttle).
export const OVERDRIVE = 1.6;
// Plasma that is fed from a fuller battery hits harder: a bolt (or ball, or orb) does CELL_LO of its damage when it leaves
// an empty battery, rising in a line to CELL_HI from a full one, so a bigger battery and a stronger reactor pay off in
// damage as well as in shots. Measured at the moment of firing, before the shot is paid for.
export const CELL_LO = 0.85, CELL_HI = 1.25;
export const cellAmp = (mech) => CELL_LO + (CELL_HI - CELL_LO) * Math.max(0, Math.min(1, mech.energy / mech.maxEnergy));
// Overcharged Coils: every energy gun that has no damage mod of its own. Damage times this, for this much more energy.
export const COILS = 1.2;
const coils = (part) => (part.has('overcharged') ? COILS : 1);

const MODS = [
  { id: 'focusLens', name: 'Focus Lens', cost: 1, desc: `+${Math.round((FOCUS_REACH - 1) * 100)}% range and bolt speed, and ${Math.round((1 - FOCUS_SPREAD) * 100)}% less spread.` },
  { id: 'efficient', name: 'Efficient Emitters', cost: 2, desc: `Same damage for ${Math.round((1 - EFFICIENT) * 100)}% less energy.` },
];
const overcharged = { id: 'overcharged', name: 'Overcharged Coils', cost: 2, desc: `+${Math.round((COILS - 1) * 100)}% damage for ${Math.round((COILS - 1) * 100)}% more energy.` };
MODS.push(overcharged);
const modsWithout = (...ids) => MODS.filter((m) => !ids.includes(m.id));
const reworded = (id, desc) => MODS.map((m) => (m.id === id ? { ...m, desc } : m));   // where the shared text does not fit a gun
// The mods more than one gun has, with the numbers of the gun that asks.
const LONG_LENS = 1.25;          // Long Lens: a ray's range times this (the Tractor and the Lance have their own)
const HEAVY_BOLTS = 1.4;         // Heavy Bolts: a bolt's width times this (its damage and its weight stay)
const TIGHT_FAN = 0.14 / 0.24;   // Tight Fan: the fan times this
// Fast Charge (Gargantua): the time to a full charge times this, and the leak times the other. A supply that runs dry on
// the way waits on the reactor with more in it, where it leaks more: without the second, plutonium on a standard cell
// would fill it later than it fills the plain gun.
const FAST_CHARGE = 0.75, FAST_LEAK = 0.85;
const tenth = (n) => Math.round(n * 10) / 10;
// What every plasma gun's text says about CELL_LO..CELL_HI.
const CELL_TEXT = `Bolts hit harder the fuller your battery: ${Math.round(CELL_LO * 100)}% of their damage from an empty one, ${Math.round(CELL_HI * 100)}% from a full one.`;
const BALL_CELL = `It hits harder the fuller your battery when you let go: ${Math.round(CELL_LO * 100)}% of its damage from an empty one, ${Math.round(CELL_HI * 100)}% from a full one.`;
const cellRange = (d) => `${tenth(d * CELL_LO)}–${tenth(d * CELL_HI)}`;
const degrees = (rad) => tenth(rad * 180 / Math.PI);
const heavyBolts = { id: 'heavyBolts', name: 'Heavy Bolts', cost: 1, desc: `Bolts are ${Math.round((HEAVY_BOLTS - 1) * 100)}% bigger across, so they are easier to land. Same damage.` };
const tightFan = (fan) => ({ id: 'tightFan', name: 'Tight Fan', cost: 1, desc: `Bolts spread over ${degrees(fan * TIGHT_FAN)}° instead of ${degrees(fan)}°.` });
const longLens = (from, to) => ({ id: 'longLens', name: 'Long Lens', cost: 1, desc: `Reaches ${to} m instead of ${from}.` });
const longArcs = (desc) => ({ id: 'longArcs', name: 'Long Arcs', cost: 1, desc });
const sealedCell = { id: 'sealedCell', name: 'Sealed Cell', cost: 1, desc: 'The charge no longer leaks, so it can fill on any battery and stays there while you hold it.' };
const fastCharge = (desc) => ({ id: 'fastCharge', name: 'Fast Charge', cost: 2, desc });

const turret = (name, shapes, extra = {}) => { turretKind(name, shapes, extra); dualKinds(name); };
const turretKind = (name, shapes, extra = {}) => defineKind(name, {
  cat: 'part', noProj: true, density: 0.4, friction: 0.1, angularDamping: 2, dmg: 0, shapes,
  finish: { metal: 'dark', detail: 'plain', rust: 0.1 }, ...extra,
});

function mount(part, kind) {
  const p = part.core.getPosition();
  part.ent = part.spawn(part.dualKind(kind), { x: p.x, y: p.y, angle: part.index ? Math.PI : 0 });
  part.joint(new RevoluteJoint({}, part.core, part.ent.body, Vec2(p.x, p.y)));
}

// ---- plasma pistol -----------------------------------------------------------------------------------------

turret('plasmaGun', [box(0.3, 0.1, 0.8, 0), box(0.14, 0.17, 0.5, 0), box(0.08, 0.14, 1.06, 0, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } })]);

defineKind('plasmaBolt', {
  cat: 'proj', elem: 'plasma', predict: false, bullet: true, gravityScale: 0, density: 0.4, restitution: 0, ttl: 1.4,
  shapes: [circle(0.1)],
  finish: { metal: 'brass', detail: 'plain' },
  glow: { color: 0x58e0ff, radius: 1.5, intensity: 1, light: false },
  // Anything solid stops a bolt. Blades block it for free; cores and props take the damage.
  hit(sim, ent, other, point) {
    // A bigger mech fires bigger bolts, which hit harder; what Heavy Bolts adds to the size (data.wide) adds nothing.
    if (other) sim.damage(other, 10 * ent.scale / (ent.data.wide || 1) * (ent.data.amp || 1), ent.owner, 'energy', point.x, point.y);
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x58e0ff, e: 'plasma' });
    sim.despawn(ent);
  },
});

export class Plasma extends Part {
  static meta = {
    id: 'plasma', slot: 'weapon', class: 'energy', name: 'Plasma Pistol', range: 15, cost: 1,
    // A pull of the trigger: `energy`, then `bolts` bolts of kind `bolt` fanned over `fan` radians at `speed`,
    // at most one pull every `rate` seconds. `charge`: seconds the trigger must be held, once the gun is ready,
    // before each bolt leaves (the pistol only; its variants fire at once). Letting go loses the charge.
    energy: 4, speed: 60, bolt: 'plasmaBolt', bolts: 1, fan: 0, rate: 0.15, charge: 0.15,
    desc: `Hold fire to shoot plasma bolts: 10 damage, 4 energy each, about 3 bolts a second. ${CELL_TEXT}`,
    facts: `10 damage (${cellRange(10)} by battery) · 4 energy a shot · 0.15 s to charge each`,
    mods: [...reworded('focusLens', `+${Math.round((FOCUS_REACH - 1) * 100)}% range and bolt speed.`), heavyBolts],
    tags: ['ranged'],
  };

  build() { mount(this, 'plasmaGun'); this.v = [0, 0]; }   // [cooldown ticks, ticks the next bolt has charged]

  step() {
    const body = this.ent.body, P = this.meta;
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    if (this.v[0] > 0) this.v[0]--;
    if (!this.held()) { this.v[1] = 0; return; }
    if (this.v[0] > 0) return;
    // The charge: the trigger held for `charge` seconds with the gun ready, every bolt.
    if (P.charge && ++this.v[1] <= sec(P.charge)) return;
    const amp = cellAmp(this.mech) * coils(this);
    if (!this.spend(P.energy * (this.has('efficient') ? EFFICIENT : 1) * coils(this))) return;
    this.v[1] = 0;
    this.v[0] = sec(P.rate);
    // The core's velocity as it was before the kick (planck hands back the body's own vector, which the kick changes).
    const a = body.getAngle(), m = this.muzzle(a, 1.2), v0 = this.core.getLinearVelocity(), cv = { x: v0.x, y: v0.y };
    const kick = P.kick ?? 0.4;
    this.kick(-m.dx * kick, -m.dy * kick);
    this.fx('shot', { w: P.shotW || 'plasma', x: m.x, y: m.y });
    const focus = this.has('focusLens'), speed = P.speed * (focus ? FOCUS_REACH : 1), fan = P.fan * (focus ? FOCUS_SPREAD : 1) * (this.has('tightFan') ? TIGHT_FAN : 1);
    const bolts = P.bolts + (this.has('fourthBolt') ? 1 : 0);
    for (let i = 0; i < bolts; i++) {
      const b = bolts > 1 ? a + fan * (i / (bolts - 1) - 0.5) : a;
      const dx = bolts > 1 ? Math.cos(b) : m.dx, dy = bolts > 1 ? Math.sin(b) : m.dy;
      this.shoot(P.bolt, { x: m.x, y: m.y, angle: b, vx: dx * speed + cv.x * 0.5, vy: dy * speed + cv.y * 0.5, ...this.charged(amp) });
    }
  }

  // What the mods change about each bolt, for shoot(): its size, its density, and the data its kind's hooks read (a new
  // object every time: `data` is the bolt's own). Heavy Bolts weigh what the plain ones do.
  boltMods() { return this.has('heavyBolts') ? { scale: HEAVY_BOLTS, densityScale: 1 / HEAVY_BOLTS ** 2, data: { wide: HEAVY_BOLTS } } : null; }
  // boltMods() with the shot's damage share (data.amp: the battery's CELL_LO..CELL_HI, and Overcharged Coils) added.
  charged(amp) { const o = this.boltMods() || {}; return { ...o, data: { ...o.data, amp } }; }
}

// ---- plasma gatling ----------------------------------------------------------------------------------------
// The Scatter Plasma's upgrade: six barrels round a drum that must be spun up (GAT_SPIN),
// then GAT_RATE bolts a second in a tight cone (it spins down as fast). It runs on heat, not the battery: a bolt costs only GAT_ENERGY, but
// adds GAT_HEAT to the barrels, and the hotter they are the harder the bolts hit (GAT_DMG cold to GAT_HOT white-hot).
// At full heat the gun must vent: GAT_VENT s with no fire while the barrels cool to nothing. Off the trigger they cool
// GAT_COOL of the way a second. The barrels glow with it (kind.leds.heat: scene.js drawCharge and hotRails). Heavy.
const GAT_SPIN = sec(0.45), GAT_TICKS = 5, GAT_ENERGY = 1.5, GAT_DMG = 10, GAT_HOT = 18, GAT_JITTER = 0.02;
const GAT_HEAT = 1 / 48, GAT_VENT = 1.25, GAT_COOL = 0.45;   // heat a bolt; seconds a vent; share of full heat lost a second, idle
const GAT_FULL = (GAT_TICKS / 60) / GAT_HEAT;               // seconds of fire from cold to a vent
const GAT_BARRELS = [-0.13, 0, 0.13];
turret('plasmaGatling', [
  box(0.5, 0.2, 1.1, 0), box(0.26, 0.3, 0.58, 0),
  ...GAT_BARRELS.map((y) => box(0.42, 0.045, 1.5, y)),
  box(0.06, 0.24, 1.62, 0, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } }),
], { density: 1, leds: {
  // Three lamps on the drum's side count the heat; the barrels themselves glow from dull red to white (heat, rails).
  cells: [0.72, 0.86, 1.0].map((x) => [x, 0.2, 0.05, 0.035]), muzzle: 1.65, secs: GAT_FULL, color: 0xff8a2a, heat: 1,
  rails: GAT_BARRELS.map((y) => [1.5, y, 0.4, 0.04]),
} });
defineKind('plasmaRound', {
  cat: 'proj', elem: 'plasma', predict: false, bullet: true, gravityScale: 0, density: 0.4, restitution: 0, ttl: 1.2,
  shapes: [circle(0.12)],
  finish: { metal: 'brass', detail: 'plain' },
  glow: { color: 0x58ffd8, radius: 1.3, intensity: 0.9, light: false },
  hit(sim, ent, other, point) {
    if (other) sim.damage(other, (ent.data.dmg ?? GAT_DMG) * ent.scale / (ent.data.wide || 1), ent.owner, 'energy', point.x, point.y);
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x58ffd8, e: 'plasma' });
    sim.despawn(ent);
  },
});
export class PlasmaGatling extends Plasma {
  static meta = {
    ...Plasma.meta, id: 'plasmaGatling', parent: 'plasmaScatter', cost: 4, name: 'Plasma Gatling', range: 16, charge: 0,
    energy: GAT_ENERGY, speed: 66, bolt: 'plasmaRound', rate: GAT_TICKS / 60,
    desc: `A six-barrelled plasma gun that runs on heat: ${60 / GAT_TICKS} bolts a second in a tight cone, only ${GAT_ENERGY} energy each. Every bolt heats the barrels, and the hotter they are the harder it hits: ${GAT_DMG} damage cold, rising to ${GAT_HOT} white-hot. After ${tenth(GAT_FULL)} s of fire it must vent for ${GAT_VENT} s; off the trigger it cools. Takes ${GAT_SPIN / 60} s to spin up. Heavy.`,
    facts: `${60 / GAT_TICKS} bolts/s · ${GAT_DMG} → ${GAT_HOT} damage as it heats · ${GAT_ENERGY} energy a bolt · vents ${GAT_VENT} s after ${tenth(GAT_FULL)} s of fire · ${GAT_SPIN / 60} s spin-up`,
    tags: ['ranged', 'heavy'],
    // (Overcharged Coils: it runs on heat, so the price is heat, not energy.)
    mods: [...reworded('overcharged', `+${Math.round((COILS - 1) * 100)}% damage, but the barrels heat ${Math.round((COILS - 1) * 100)}% faster: a vent after ${tenth(GAT_FULL / COILS)} s of fire instead of ${tenth(GAT_FULL)}.`), tightFan(2 * GAT_JITTER), heavyBolts],
  };

  // v: [cooldown ticks, spin-up ticks, bolts fired (for the spread), heat in 1/1000ths, vent ticks left]
  build() { mount(this, 'plasmaGatling'); this.v = [0, 0, 0, 0, 0]; }

  step() {
    const body = this.ent.body, P = this.meta, v = this.v;
    this.trackAngle(body, this.holdAngle(body), 50, 3.5, 40);
    if (v[0] > 0) v[0]--;
    // Venting: no fire; the heat runs out over the vent.
    if (v[4] > 0) { v[4]--; v[3] = Math.round(1000 * v[4] / sec(GAT_VENT)); v[1] = Math.max(0, v[1] - 1); return; }
    const held = this.held(), was = v[1];
    v[1] = held ? Math.min(GAT_SPIN, v[1] + 1) : Math.max(0, v[1] - 1);
    if (held && !was) this.fx('spinUp', { w: P.id });
    if (!held) { v[3] = Math.max(0, v[3] - Math.round(1000 * GAT_COOL / 60)); return; }
    if (v[1] < GAT_SPIN || v[0] > 0) return;
    if (!this.spend(P.energy * (this.has('efficient') ? EFFICIENT : 1))) return;
    const heat = v[3] / 1000;
    v[0] = GAT_TICKS; v[2] = (v[2] + 1) % 4096;
    v[3] = Math.min(1000, v[3] + Math.round(1000 * GAT_HEAT * coils(this)));
    const focus = this.has('focusLens'), speed = P.speed * (focus ? FOCUS_REACH : 1);
    const a0 = body.getAngle(), a = a0 + (hash01(v[2] * 37, this.pid) - 0.5) * 2 * GAT_JITTER * (focus ? FOCUS_SPREAD : 1) * (this.has('tightFan') ? TIGHT_FAN : 1);
    const m = this.muzzle(a0, 1.75), v0 = this.core.getLinearVelocity(), cv = { x: v0.x, y: v0.y };
    // The barrels fire in turn: each bolt leaves a little to one side of the last.
    const off = ((v[2] % 3) - 1) * 0.13 * this.mech.scale;
    this.kick(-m.dx * 0.5, -m.dy * 0.5);
    this.fx('shot', { w: 'plasma', x: m.x, y: m.y });
    const o = this.boltMods() || {}, dmg = (GAT_DMG + (GAT_HOT - GAT_DMG) * heat) * coils(this);
    this.shoot(P.bolt, { x: m.x - m.dy * off, y: m.y + m.dx * off, angle: a, vx: Math.cos(a) * speed + cv.x * 0.5, vy: Math.sin(a) * speed + cv.y * 0.5, ...o, data: { ...o.data, dmg } });
    if (v[3] >= 1000) { v[4] = sec(GAT_VENT); this.fx('fizzle', { w: 'pulse' }); }   // white-hot: vent
  }

  heat() { return this.v[3] / 1000; }
  venting() { return this.v[4] > 0; }
  // For the reticle: spinning up, or waiting out a vent, as a belt-fed gun's spin-up.
  windUp() { return this.v[4] > 0 ? 1 - this.v[4] / sec(GAT_VENT) : this.v[1] / GAT_SPIN; }
  // CHARGE while the barrels are heating under fire (the scene glows them; another player's is guessed from how long it
  // has been up, over kind.leds.secs, the time to a vent).
  flags() { return this.held() && !this.v[4] && this.v[1] >= GAT_SPIN ? FLAG.CHARGE : 0; }
}

// ---- scatter plasma ----------------------------------------------------------------------------------------

defineKind('plasmaShard', {
  cat: 'proj', elem: 'plasma', predict: false, bullet: true, gravityScale: 0, density: 0.4, restitution: 0, ttl: 0.9,
  shapes: [circle(0.08)],
  finish: { metal: 'brass', detail: 'plain' },
  glow: { color: 0x7ae8ff, radius: 1.1, intensity: 0.8, light: false },
  hit(sim, ent, other, point) {
    if (other) sim.damage(other, 6 * ent.scale * (ent.data.amp || 1), ent.owner, 'energy', point.x, point.y);
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x7ae8ff, e: 'plasma' });
    sim.despawn(ent);
  },
});

const SCATTER_BOLTS = 3, SCATTER_FAN = 0.24;   // bolts a shot; radians they spread over
export class ScatterPlasma extends Plasma {
  static meta = {
    ...Plasma.meta, id: 'plasmaScatter', parent: 'plasma', cost: 2, name: 'Scatter Plasma', range: 9, charge: 0,
    energy: 5, speed: 55, bolt: 'plasmaShard', bolts: SCATTER_BOLTS, fan: SCATTER_FAN, rate: 0.2,
    desc: `Three bolts per shot, 6 damage each (18 up close), 5 energy a shot. The fan misses at range. ${CELL_TEXT}`,
    facts: `3 × 6 damage (${cellRange(6)} by battery) · 5 energy a shot`,
    mods: [...MODS, tightFan(SCATTER_FAN), { id: 'fourthBolt', name: 'Fourth Bolt', cost: 2, desc: `${SCATTER_BOLTS + 1} bolts a shot instead of ${SCATTER_BOLTS}, for the same energy.` }],
  };
}

// ---- bouncing plasma ---------------------------------------------------------------------------------------

const BOUNCES = 2;
const EXTRA_BOUNCES = 4, HOT_REBOUND = 0.2;   // mods: Extra Bounces, instead of BOUNCES; Hot Rebound, the damage each bounce made adds
defineKind('bounceBolt', {
  cat: 'proj', elem: 'plasma', predict: false, bullet: true, gravityScale: 0, density: 0.4, restitution: 1, friction: 0, ttl: 2.2,
  shapes: [circle(0.1)],
  finish: { metal: 'brass', detail: 'plain' },
  glow: { color: 0x9affc8, radius: 1.5, intensity: 1, light: false },
  // The map turns it (twice, or data.bounces times); anything else takes the hit and ends it.
  hit(sim, ent, other, point) {
    if (!other && (ent.data.b || 0) < (ent.data.bounces || BOUNCES)) {
      ent.data.b = (ent.data.b || 0) + 1;
      sim.mark(ent, point.x, point.y);   // the browser draws it to the point it turned at
      sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x9affc8, e: 'plasma' });
      return;
    }
    if (other) sim.damage(other, 10 * ent.scale * (1 + (ent.data.hot || 0) * (ent.data.b || 0)) * (ent.data.amp || 1), ent.owner, 'energy', point.x, point.y);
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x9affc8, e: 'plasma' });
    sim.despawn(ent);
  },
});

export class BouncePlasma extends Plasma {
  static meta = {
    ...Plasma.meta, id: 'plasmaBounce', parent: 'plasma', cost: 2, name: 'Bouncing Plasma', charge: 0,
    energy: 4, bolt: 'bounceBolt',
    desc: `Bolts bounce off walls, floors and ceilings ${BOUNCES} times, so you can shoot round corners. 10 damage, 4 energy each. ${CELL_TEXT}`,
    facts: `10 damage (${cellRange(10)} by battery) · 4 energy a shot · ${BOUNCES} bounces`,
    mods: [
      ...MODS,
      { id: 'extraBounces', name: 'Extra Bounces', cost: 1, desc: `Bolts bounce ${EXTRA_BOUNCES} times instead of ${BOUNCES}.` },
      { id: 'hotRebound', name: 'Hot Rebound', cost: 2, desc: `Each bounce adds ${Math.round(HOT_REBOUND * 100)}% to the bolt's damage: ${10 * (1 + HOT_REBOUND * BOUNCES)} after ${BOUNCES} bounces.` },
    ],
  };

  boltMods() { return { data: { ...(this.has('extraBounces') && { bounces: EXTRA_BOUNCES }), ...(this.has('hotRebound') && { hot: HOT_REBOUND }) } }; }
}

// ---- ball lightning ----------------------------------------------------------------------------------------

// The rules every ball keeps (Ball Lightning, Storm Cell, Chain Lightning, Gargantua; ballKind below), whatever its numbers:
//   charge   paid for as it fills; past half, let go, a ball scaled by the charge in everything it does; short of it, a fizzle
//   battery  its damage goes with the battery it left (cellAmp), zaps, hit, burst and arcs alike
//   zaps     at the nearest things the map does not hide, biting harder the closer (bite)
//   brake    down to BALL_BRAKE of its pace while an enemy is within BALL_ZAP_R m
//   burst    on the first thing it touches, or at the end of its life; spares its own mech; digs little
//   mods     Long Arcs is every arc it throws, zap, leap or burst, LONG_ARCS times as long
// What a variant adds to that (the Storm Cell's hang, the Chain's leaps, the Gargantua's size and leak) is its own.
//
// A big, slow ball of lightning. Every BALL_ZAP_EVERY seconds of its flight it throws a small bolt at each of the
// BALL_ZAP_MAX nearest things it can hurt within BALL_ZAP_R m that it can see (the map hides them; mechs and crates
// do not), BALL_ZAP_DMG each. Whatever it touches (a blade too) sets it off: BALL_HIT on that, then a blast of
// BALL_DMG at the middle over BALL_R m. At the end of its life it goes off where it is. Its own mech it spares.
// All of it scales with the shot (a bigger mech throws a bigger ball).
const BALL_HIT = 20, BALL_DMG = 50, BALL_R = 3.2, BALL_PUSH = 7;
// Every ball's burst digs far less of the ground than a blast its size would: a disc of BALL_DIG_R of the blast's
// radius at strength BALL_DIG_S (a shell's table digs 0.45 of it at up to full strength).
const BALL_DIG_R = 0.22, BALL_DIG_S = 0.3;
const BALL_ZAP_R = 5, BALL_ZAP_DMG = 3, BALL_ZAP_EVERY = 0.2, BALL_ZAP_MAX = 2;
const BALL_TTL = 3.5;
// Let go past this share of the charge and a smaller ball flies (every ball gun: plain, Storm Cell, Chain Lightning,
// Gargantua); short of it, the charge fizzles. The gun's windows, its hum and the HUD mark the moment it is reached.
export const BALL_MIN_CHARGE = 0.5;
// Every ball brakes beside a mech: while an enemy's core is within BALL_ZAP_R m (times the ball's scale and Long Arcs; the
// same for the Gargantua, whose own zaps reach further) it eases down to BALL_BRAKE of the pace it was thrown at, and
// back up once none is, so it stays where the close zaps bite hardest instead of sailing past. BALL_EASE: the share of the gap to the wanted pace closed every tick.
export const BALL_BRAKE = 0.4;
const BALL_EASE = 0.12;
const BALL_SLOWS = `It slows to ${Math.round(BALL_BRAKE * 100)}% speed while an enemy is within ${BALL_ZAP_R} m.`;   // every ball's
// Every ball's zaps (plain, Storm Cell, Chain Lightning, Gargantua) bite far harder up close: a zap at distance d of reach R does
// its zap damage × (1 + BALL_CLOSE × (1 − d/R)^2), so for the plain ball 3 at the edge of its reach, ~10 at half, up to 3 × (1 + BALL_CLOSE)
// point blank (and five zaps a second).
const BALL_CLOSE = 11;
const bite = (d, R) => 1 + BALL_CLOSE * (1 - Math.min(1, d / R)) ** 2;
// The balls' mods ride on the ball in ent.data (boltMods() of each gun): arcs, more things it zaps at once; reach, the
// length of every arc times this (the zaps bite as hard at each distance as before: past the old reach they do the least);
// jumps, Chain Lightning's: more leaps.
const THIRD_ARC = 1, LONG_ARCS = 1.3, STORM_LINGER = 6, CHAIN_EXTRA = 2;
// Storm Cell: the ball flies to the point you aimed at (no nearer than STORM_MIN m, no further than STORM_MAX) and
// stops there, hanging in the air for STORM_HOLD s and zapping harder and faster, then goes off. Touching it pops it.
const STORM_MIN = 4, STORM_MAX = 26, STORM_HOLD = 4, STORM_SPEED = 14;
const STORM_ZAP_R = 6, STORM_ZAP_EVERY = 0.15, STORM_ZAP_MAX = 3;
// Chain Lightning: every zap leaps on from what it struck to the nearest thing within CHAIN_R m that it has not
// struck yet, up to CHAIN_JUMPS times, each leap CHAIN_RISE times the one before (it starts from at least CHAIN_FLOOR
// times a zap's least damage): the more it links, the harder it bites. When the ball goes off, the burst also arcs
// out to up to CHAIN_BURST_MAX things within CHAIN_BURST_R m, CHAIN_BURST_DMG for the first, each next CHAIN_RISE more.
const CHAIN_R = 4, CHAIN_JUMPS = 3, CHAIN_RISE = 1.1, CHAIN_FLOOR = 1, CHAIN_BURST_R = 7, CHAIN_BURST_MAX = 4, CHAIN_BURST_DMG = 10;
// Gargantua: the same ball, enormous. A body GARG_SIZE m across that crawls along at GARG_SPEED m/s for GARG_TTL s,
// zapping up to GARG_ZAP_MAX things anywhere within GARG_ZAP_R m, GARG_ZAP_DMG each, GARG_ZAP_RATE times a second;
// whatever it touches takes GARG_HIT and it goes off in a GARG_R m blast of up to GARG_DMG. It takes GARG_CHARGE s to
// charge, paying GARG_ENERGY as it fills (more than a standard cell holds: the charge waits on the reactor for the rest).
// Its charge leaks (GARG_LEAK, see BallLightning.step), and it costs more than a standard cell holds: on thorium and a
// standard cell the charge tops out at about 85%, so it only ever throws a smaller ball. Measured from a full cell: plutonium fills it in
// about 2.9 s (8.4 s from empty), cesium in about 3.4 s from empty, thorium on a Capacitor Bank in 1.7 s.
const GARG_SIZE = 2.8, GARG_SPEED = 5, GARG_TTL = 7, GARG_CHARGE = 1.6, GARG_ENERGY = 140, GARG_LEAK = 0.12;
const GARG_ZAP_R = 12, GARG_ZAP_MAX = 5, GARG_ZAP_DMG = 6, GARG_ZAP_RATE = 7;
const GARG_HIT = 60, GARG_DMG = 230, GARG_R = 9, GARG_PUSH = 28;

// What a ball can zap from (x, y): enemy mechs (through their cores) and breakable props within R that the map does
// not hide, nearest first, less any in `skip`.
function zapTargets(sim, x, y, R, own, self, skip) {
  const near = [];
  for (const e of sim.entsInCircle(x, y, R)) {
    if (e === self || e.kind.cat === 'proj' || e.kind.fx || skip?.has(e)) continue;
    if (e.mech ? (!e.kind.vital || e.mech === own || !e.mech.alive) : e.hp == null) continue;
    const c = e.body.getWorldCenter(), d = Math.hypot(c.x - x, c.y - y);
    if (d > R || sim.raycast(x, y, c.x, c.y, (o) => !!o.isGround)) continue;
    near.push({ e, c, d });
  }
  return near.sort((a, b) => a.d - b.d);
}
function zap(sim, ent, from, to, dmg) {
  sim.emit({ t: 'ballZap', x: from.x, y: from.y, x2: to.c.x, y2: to.c.y });
  sim.damage(to.e, dmg, ent.owner, 'energy', to.c.x, to.c.y);
}

// A braking ball's pace: BALL_BRAKE of the pace it was thrown at while an enemy core is within R, else all of it.
function brake(sim, ent, R) {
  const d = ent.data, v = ent.body.getLinearVelocity(), vx = v.x, vy = v.y, s = Math.hypot(vx, vy);
  if (d.cruise == null) d.cruise = s;
  if (s < 1e-3) return;
  const p = ent.body.getPosition();
  let near = false;
  for (const m of sim.mechs.values()) {
    if (!m.alive || m.pid === ent.owner || m.core.gone) continue;
    const c = m.core.body.getPosition();
    if (Math.hypot(c.x - p.x, c.y - p.y) <= R) { near = true; break; }
  }
  const next = s + (d.cruise * (near ? BALL_BRAKE : 1) - s) * BALL_EASE;
  ent.body.setLinearVelocity(Vec2(vx * next / s, vy * next / s));
}

// The balls are one kind each, made here from their numbers (`o`); their hooks are server only.
function ballKind(name, o) {
  const burst = (sim, ent, x, y, other) => {
    if (ent.data.spent) return;
    ent.data.spent = true;
    const k = ent.scale, own = sim.mechs.get(ent.owner), { amp = 1, reach = 1 } = ent.data;   // amp: the battery it left (cellAmp)
    if (other) sim.damage(other, (o.hit ?? BALL_HIT) * k * amp, ent.owner, 'energy', x, y);
    const R = (o.blastR ?? BALL_R) * k;
    sim.explode(x, y, R, (o.dmg ?? BALL_DMG) * k * amp, (o.push ?? BALL_PUSH) * k, ent.owner, 'energy', own, { s: 'shock', ...(o.huge && { huge: 1 }), dig: { r: R * BALL_DIG_R, s: BALL_DIG_S } });
    // Chain Lightning's burst arcs: each one after the first strikes CHAIN_RISE harder than the one before.
    if (o.chain) zapTargets(sim, x, y, CHAIN_BURST_R * k * reach, own, ent).slice(0, CHAIN_BURST_MAX).forEach((t, j) => zap(sim, ent, { x, y }, t, CHAIN_BURST_DMG * k * amp * CHAIN_RISE ** j));
    sim.despawn(ent);
  };
  defineKind(name, {
    cat: 'proj', elem: 'shock', predict: false, bullet: true, gravityScale: 0, density: 0.15, restitution: 0, friction: 0, ttl: o.ttl,
    shapes: [circle(o.r)],
    finish: { metal: 'copper', detail: 'plain', rust: 0 },
    glow: { color: o.color, radius: o.r * 8.4, intensity: 1.6, light: true },
    crackle: { r: o.r * 2.9, color: o.arc, n: o.arcs ?? 3 },   // the scene draws arcs flickering round it (scene.js drawLines)
    hit(sim, ent, other, point) { burst(sim, ent, point.x, point.y, other); },
    expire(sim, ent) { const p = ent.body.getPosition(); burst(sim, ent, p.x, p.y, null); },
    tick(sim, ent) {
      if (ent.data.spent) return;
      const age = sim.tick - ent.born;
      const p = ent.body.getPosition(), { amp = 1, arcs = 0, reach = 1, jumps = 0, stop } = ent.data;   // the battery and the mods of the gun that threw it
      // A storm cell that has come to where it was aimed (`stop`: from where, how far, and the latest tick it stops at) hangs
      // there for `hold` ticks from then, however long braking made the flight.
      if (stop && !stop.at && (Math.hypot(p.x - stop.x, p.y - stop.y) >= stop.far || age >= stop.by)) { stop.at = age; ent.ttl = age + stop.hold; }
      const parked = !!stop?.at;
      if (parked) ent.body.setLinearVelocity(Vec2(0, 0));
      else brake(sim, ent, BALL_ZAP_R * ent.scale * reach);
      const every = sec(parked ? o.parkEvery : o.zapEvery ?? BALL_ZAP_EVERY);
      if (age <= 0 || age % every) return;
      const k = ent.scale, own = sim.mechs.get(ent.owner), least = (o.zapDmg ?? BALL_ZAP_DMG) * k * amp;   // least: what a zap at the edge of its reach does
      const R = (parked ? o.parkR : o.zapR ?? BALL_ZAP_R) * k, max = (parked ? o.parkMax : o.zapMax ?? BALL_ZAP_MAX) + arcs;
      const struck = new Set();
      for (const t of zapTargets(sim, p.x, p.y, R * reach, own, ent).slice(0, max)) {
        const first = least * bite(t.d, R);
        zap(sim, ent, p, t, first);
        struck.add(t.e);
        if (!o.chain) continue;
        // Each leap strikes CHAIN_RISE harder than the last, from what the zap did on its first target at the edge of
        // the ball's reach at least (so a long chain pays even when the first zap was a far one).
        let from = t, dmg = Math.max(first, least * CHAIN_FLOOR);
        for (let j = 0; j < CHAIN_JUMPS + jumps; j++) {
          const next = zapTargets(sim, from.c.x, from.c.y, CHAIN_R * k * reach, own, ent, struck)[0];
          if (!next) break;
          dmg *= CHAIN_RISE;
          zap(sim, ent, from.c, next, dmg);
          struck.add(next.e);
          from = next;
        }
      }
    },
  });
}
ballKind('ballLightning', { r: 0.38, ttl: BALL_TTL, color: 0x7fc8ff, arc: 0x5aa8ff });
ballKind('chainBall', { r: 0.38, ttl: BALL_TTL, chain: true, color: 0xb8e4ff, arc: 0x8a7bff });
ballKind('gargantua', { r: GARG_SIZE / 2, ttl: GARG_TTL, dmg: GARG_DMG, hit: GARG_HIT, blastR: GARG_R, push: GARG_PUSH, huge: true,
  zapR: GARG_ZAP_R, zapMax: GARG_ZAP_MAX, zapDmg: GARG_ZAP_DMG, zapEvery: 1 / GARG_ZAP_RATE, arcs: 8, color: 0xa8dcff, arc: 0x4a90ff });
ballKind('stormCell', { r: 0.46, ttl: STORM_MAX / STORM_SPEED + STORM_HOLD, parkEvery: STORM_ZAP_EVERY, parkR: STORM_ZAP_R, parkMax: STORM_ZAP_MAX, color: 0x9fd0ff, arc: 0x6ab0ff });

// Its gun: chunkier than the pistol, with a row of windows that light up as the ball charges (scene.js drawCharge).
turret('ballGun', [box(0.34, 0.15, 0.85, 0), box(0.18, 0.22, 0.5, 0), box(0.12, 0.2, 1.14, 0, 0, { finish: { metal: 'copper', detail: 'plain' } })],
  { leds: { cells: [0.66, 0.84, 1.02].map((x) => [x, 0, 0.06, 0.07]), muzzle: 1.3, secs: 0.45, color: 0x7fc8ff, arm: BALL_MIN_CHARGE } });

// No cooldown, only the charge: hold fire to charge (the HUD, the gun's windows and the hum show it filling), let go
// to throw the ball. The charge takes the ball's energy as it fills, so a full charge always fires. Let go past
// BALL_MIN_CHARGE (meta.minCharge where a gun has its own) and it throws a smaller ball: everything it does (its
// size, zaps, hit and blast) times the charge. Let go before that and it fizzles, and what went into it is lost.
export class BallLightning extends Plasma {
  static meta = {
    ...Plasma.meta, id: 'plasmaBall', parent: 'plasma', cost: 3, name: 'Ball Lightning', range: 14,
    energy: 32, speed: 12, bolt: 'ballLightning', rate: 0, charge: 0.45, chargeMax: 1, kick: 3, shotW: 'ballLightning',
    desc: `Hold fire to charge (${0.45} s, paying for the ball as it fills), release to throw a slow ball of lightning (${Math.round(BALL_TTL * 12)} m reach). It bursts on whatever it touches: ${BALL_HIT} damage to that and a ${BALL_R} m blast of up to ${BALL_DMG}. While it flies it zaps up to ${BALL_ZAP_MAX} things within ${BALL_ZAP_R} m for ${BALL_ZAP_DMG} damage, ${1 / BALL_ZAP_EVERY} times a second, and far more the closer they are: up to ${BALL_ZAP_DMG * (1 + BALL_CLOSE)} a zap point blank. ${BALL_SLOWS} 32 energy a ball. Let go past half charge for a smaller ball. ${BALL_CELL}`,
    facts: `slow · ${BALL_HIT} + ${BALL_DMG} blast over ${BALL_R} m · zaps ${BALL_ZAP_DMG}–${BALL_ZAP_DMG * (1 + BALL_CLOSE)} × ${1 / BALL_ZAP_EVERY}/s within ${BALL_ZAP_R} m, harder the closer · 32 energy a ball`,
    mods: [
      ...MODS,
      { id: 'thirdArc', name: 'Third Arc', cost: 2, desc: `Zaps up to ${BALL_ZAP_MAX + THIRD_ARC} things at once instead of ${BALL_ZAP_MAX}.` },
      longArcs(`Zaps reach ${BALL_ZAP_R * LONG_ARCS} m instead of ${BALL_ZAP_R}.`),
    ],
    tags: ['ranged', 'heavy'],
  };

  build() { mount(this, this.meta.turret || 'ballGun'); this.v = [0, 0]; }   // [unused, charge 0..1]

  step() {
    const body = this.ent.body, P = this.meta, v = this.v, full = P.charge * (this.has('fastCharge') ? FAST_CHARGE : 1);   // full: seconds to a full charge
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    // The ball is paid for as it charges, a share of its energy every tick; with the battery empty the charge waits
    // for the reactor. A gun with a `leak` loses that share of the charge a second times the charge squared (like the
    // Pulse's capacitor), so a weak reactor tops out short of full. Held once full, it costs nothing more.
    if (this.held()) {
      if (v[1] >= 1) return;
      if (this.drain(P.energy * (this.has('efficient') ? EFFICIENT : 1) * coils(this) / full)) v[1] += DT / full;
      v[1] -= (P.leak || 0) * (this.has('fastCharge') ? FAST_LEAK : 1) * v[1] * v[1] * DT;
      v[1] = v[1] >= 1 - 1e-6 ? 1 : Math.max(0, v[1]);
      return;
    }
    if (!v[1]) return;
    const c = v[1];
    v[1] = 0;
    if (c < (P.minCharge ?? BALL_MIN_CHARGE)) { this.fx('fizzle', { w: 'pulse' }); return; }   // let go too soon: what went in is lost
    const amp = cellAmp(this.mech) * coils(this);
    const a = body.getAngle(), m = this.muzzle(a, P.muzzleLen || 1.3), v0 = this.core.getLinearVelocity(), cv = { x: v0.x, y: v0.y };   // before the kick
    const speed = P.speed * (this.has('focusLens') ? FOCUS_REACH : 1);
    this.kick(-m.dx * P.kick, -m.dy * P.kick);
    this.fx('shot', { w: P.shotW, x: m.x, y: m.y });
    const ball = this.shoot(P.bolt, { x: m.x, y: m.y, angle: a, vx: m.dx * speed + cv.x * 0.5, vy: m.dy * speed + cv.y * 0.5, ...this.charged(amp), scale: c });
    if (ball) this.launched(ball, speed, m);
  }
  launched(_ball, _speed, _m) {}   // server only: what a variant does to the ball it just threw
  // (every ball gun's: a mod a gun does not offer is never fitted)
  boltMods() { return { data: { ...(this.has('thirdArc') && { arcs: THIRD_ARC }), ...(this.has('longArcs') && { reach: LONG_ARCS }), ...(this.has('extraJumps') && { jumps: CHAIN_EXTRA }) } }; }

  charge() { return this.v[1]; }
  // How many times faster than kind.leds.secs it charges, for guessing another player's charge (scene.js drawCharge).
  ledPace() { return this.has('fastCharge') ? 1 / FAST_CHARGE : 1; }
  flags() { return this.v[1] > 0 ? FLAG.CHARGE : 0; }
}

// ---- gargantua ---------------------------------------------------------------------------------------------

// A great heavy projector, slow to swing round, with a long row of charge windows.
turret('gargGun', [box(0.55, 0.26, 1.05, 0), box(0.3, 0.34, 0.55, 0), box(0.2, 0.38, 1.65, 0, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } })],
  { density: 0.9, leds: { cells: [0.6, 0.78, 0.96, 1.14, 1.32].map((x) => [x, 0, 0.06, 0.1]), muzzle: 1.9, secs: GARG_CHARGE, color: 0x7fc8ff, arm: BALL_MIN_CHARGE } });

export class Gargantua extends BallLightning {
  static meta = {
    ...BallLightning.meta, id: 'plasmaGargantua', parent: 'plasmaBall', cost: 4, name: 'Gargantua', range: 20,
    energy: GARG_ENERGY, speed: GARG_SPEED, bolt: 'gargantua', charge: GARG_CHARGE, leak: GARG_LEAK, kick: 14, turret: 'gargGun', muzzleLen: 2.3,
    desc: `Ball Lightning, gargantuan. Hold fire ${GARG_CHARGE} s to charge (it pays ${GARG_ENERGY} energy as it fills, and the charge leaks: a thorium reactor on a standard cell cannot fill it; you need a stronger reactor or a bigger battery for a full one), release to launch a ${GARG_SIZE} m ball of lightning that crawls along at ${GARG_SPEED} m/s. It zaps up to ${GARG_ZAP_MAX} things anywhere within ${GARG_ZAP_R} m for ${GARG_ZAP_DMG} damage (far more up close: up to ${GARG_ZAP_DMG * (1 + BALL_CLOSE)}), ${GARG_ZAP_RATE} times a second, and whatever it touches takes ${GARG_HIT} and sets off a ${GARG_R} m blast of up to ${GARG_DMG}. ${BALL_SLOWS} Let go past half charge for a smaller ball. Heavy: slow to aim, and a big kick. ${BALL_CELL}`,
    facts: `${GARG_SIZE} m ball · ${GARG_SPEED} m/s · zaps ${GARG_ZAP_MAX} × ${GARG_ZAP_DMG}–${GARG_ZAP_DMG * (1 + BALL_CLOSE)}, ${GARG_ZAP_RATE}/s within ${GARG_ZAP_R} m · ${GARG_HIT} + ${GARG_DMG} blast over ${GARG_R} m · ${GARG_CHARGE} s charge · ${GARG_ENERGY} energy · leaks: a full ball needs more than thorium on a standard cell · past half for a smaller ball`,
    mods: [...MODS, fastCharge(`Fully charged in ${tenth(GARG_CHARGE * FAST_CHARGE)} s instead of ${GARG_CHARGE} for the same energy, and it leaks ${Math.round((1 - FAST_LEAK) * 100)}% less.`)],
  };

  // It swings round slowly, like the Atomizer.
  step() {
    const body = this.ent.body;
    super.step();
    this.trackAngle(body, this.holdAngle(body), 24, 2, 16);
  }
}

// ---- storm cell --------------------------------------------------------------------------------------------

export class StormCell extends BallLightning {
  static meta = {
    ...BallLightning.meta, id: 'plasmaStorm', parent: 'plasmaBall', cost: 2, name: 'Storm Cell', range: 18,
    energy: 40, speed: STORM_SPEED, bolt: 'stormCell',
    desc: `Hold fire to charge, release to throw a ball of lightning that stops where you aimed (${STORM_MIN}–${STORM_MAX} m away) and hangs there for ${STORM_HOLD} s, zapping up to ${STORM_ZAP_MAX} things within ${STORM_ZAP_R} m for ${BALL_ZAP_DMG} damage (up to ${BALL_ZAP_DMG * (1 + BALL_CLOSE)} point blank), ${Math.round(1 / STORM_ZAP_EVERY)} times a second. Then it goes off: a ${BALL_R} m blast of up to ${BALL_DMG}. Touching it sets it off early. On the way ${BALL_SLOWS.replace('It', 'it')} 40 energy. Let go past half charge for a smaller ball. ${BALL_CELL}`,
    facts: `stops at the cursor · hangs ${STORM_HOLD} s · zaps ${STORM_ZAP_MAX} × ${BALL_ZAP_DMG}–${BALL_ZAP_DMG * (1 + BALL_CLOSE)}, harder the closer, ${Math.round(1 / STORM_ZAP_EVERY)}/s within ${STORM_ZAP_R} m · ${BALL_DMG} blast · 40 energy`,
    mods: [
      ...MODS,
      { id: 'lingering', name: 'Lingering Storm', cost: 1, desc: `Hangs in the air for ${STORM_LINGER} s instead of ${STORM_HOLD}.` },
      longArcs(`Zaps reach ${tenth(STORM_ZAP_R * LONG_ARCS)} m instead of ${STORM_ZAP_R} once it has stopped, and ${tenth(BALL_ZAP_R * LONG_ARCS)} m instead of ${BALL_ZAP_R} in flight.`),
    ],
  };

  // It stops after flying as far as the cursor is, or, held up on the way (liquid), once it has had time for that braking
  // all the way. Its ttl covers that and the hang, and is set again when it stops (ballKind's tick).
  launched(ball, speed, m) {
    const p = this.core.getPosition(), { aimX, aimY } = this.mech.input;
    const want = Math.max(STORM_MIN, Math.min(STORM_MAX, Math.hypot(aimX, aimY))) * this.mech.scale;
    const flown = Math.max(0, want - Math.hypot(m.x - p.x, m.y - p.y));
    const by = Math.max(1, Math.round(sec(flown / (speed * BALL_BRAKE)))), hold = sec(this.has('lingering') ? STORM_LINGER : STORM_HOLD);
    ball.data.stop = { x: m.x, y: m.y, far: flown, by, hold, at: 0 };
    ball.ttl = by + hold;
  }
}

// ---- chain lightning ---------------------------------------------------------------------------------------

export class ChainLightning extends BallLightning {
  static meta = {
    ...BallLightning.meta, id: 'plasmaChain', parent: 'plasmaBall', cost: 2, name: 'Chain Lightning',
    energy: 34, bolt: 'chainBall',
    desc: `Ball Lightning (zaps far harder up close, slows beside an enemy; let go past half charge for a smaller ball) whose zaps leap on from what they strike to up to ${CHAIN_JUMPS} more things within ${CHAIN_R} m, each leap ${Math.round((CHAIN_RISE - 1) * 100)}% harder than the last: the more it links, the harder it bites. When it bursts, arcs also strike up to ${CHAIN_BURST_MAX} things within ${CHAIN_BURST_R} m, ${CHAIN_BURST_DMG} for the first and ${Math.round((CHAIN_RISE - 1) * 100)}% more for each next. 34 energy. ${BALL_CELL}`,
    facts: `zaps chain ${CHAIN_JUMPS} times within ${CHAIN_R} m, +${Math.round((CHAIN_RISE - 1) * 100)}% a leap · burst arcs ${CHAIN_BURST_MAX} within ${CHAIN_BURST_R} m, ${CHAIN_BURST_DMG} rising ${Math.round((CHAIN_RISE - 1) * 100)}% each · 34 energy`,
    mods: [
      ...MODS,
      { id: 'extraJumps', name: 'Extra Jumps', cost: 2, desc: `Zaps leap on to up to ${CHAIN_JUMPS + CHAIN_EXTRA} more things instead of ${CHAIN_JUMPS}.` },
      longArcs(`Zaps reach ${tenth(BALL_ZAP_R * LONG_ARCS)} m instead of ${BALL_ZAP_R}, each leap ${tenth(CHAIN_R * LONG_ARCS)} m instead of ${CHAIN_R}, and the burst's arcs ${tenth(CHAIN_BURST_R * LONG_ARCS)} m instead of ${CHAIN_BURST_R}.`),
    ],
  };

}

// ---- sine wave ---------------------------------------------------------------------------------------------

// A glowing orb that is no body at all as far as the physics goes: a sensor that touches nothing (mask 0), so the
// map, props and mechs never stop it. Every tick the server puts it where its path says it is: SINE_SPEED m/s
// along the line it was fired on, swinging SINE_AMP m to either side of that line once every SINE_WAVE m
// travelled, for SINE_LIFE seconds (28 m of flight; Focus Lens makes it 35% faster, so 35% further in the same
// time, and halves the swing). Whatever it overlaps takes SINE_DMG once (a hit set per shot): a mech through its
// core, a breakable prop directly, and a knock of SINE_KNOCK along the line of flight. Its owner's mech is never hit.
const SINE_SPEED = 14, SINE_LIFE = 2, SINE_AMP = 1.8, SINE_WAVE = 9;   // m/s; s; m to each side; m per full swing
const SINE_DMG = 40, SINE_KNOCK = 8;   // damage per thing it passes through; impulse along its travel (both times the shot's scale)
const SINE_R = 0.6;                    // m: the orb's reach round its centre (a little field about the 0.22 m core)
const SINE_ENERGY = 15, SINE_RATE = 1.2;   // energy a shot; seconds between shots
// Mods: Wide Wave and Flat Wave, the swing instead of SINE_AMP; Long Wave, the life instead of SINE_LIFE.
const SINE_WIDE = 2.6, SINE_FLAT = 0.9, SINE_LONG = SINE_LIFE * 4 / 3;
const SINE_COLOR = 0xc07bff;
defineKind('sineOrb', {
  cat: 'proj', elem: 'plasma', predict: false, type: 'kinematic', sensor: true, mask: 0, gravityScale: 0, density: 0.1, ttl: SINE_LIFE,
  shapes: [circle(0.22)],
  finish: { metal: 'copper', detail: 'plain', rust: 0 },
  glow: { color: SINE_COLOR, radius: 2.2, intensity: 1.4, light: false },
  // `trail`: the browser keeps the last `t` seconds of where it was drawn and lays a fading ribbon along them, so
  // the weave shows (a tracer's straight streak would cut across it).
  trail: { t: 0.35, w: 0.22, color: SINE_COLOR, core: 0xf0e0ff },
  tick(sim, ent) {
    const d = ent.data, t = (sim.tick - ent.born) * DT;
    const s = d.v * t, ph = (2 * Math.PI * s) / SINE_WAVE;
    const side = d.amp * Math.sin(ph), sideV = d.amp * Math.cos(ph) * (2 * Math.PI * d.v) / SINE_WAVE;
    // Along the line (dx, dy), and off it along its normal (-dy, dx).
    const x = d.x0 + d.dx * s - d.dy * side, y = d.y0 + d.dy * s + d.dx * side;
    ent.body.setTransform(Vec2(x, y), 0);
    // The velocity matches the path, so the step carries it to about where the next tick puts it (and the browser,
    // drawing between snapshots, sees it moving the right way).
    ent.body.setLinearVelocity(Vec2(d.dx * d.v - d.dy * sideV, d.dy * d.v + d.dx * sideV));
    for (const other of sim.entsInCircle(x, y, SINE_R * ent.scale)) {
      if (other === ent || other.kind.cat === 'proj' || other.kind.fx) continue;
      if (other.mech) {
        if (other.mech.pid === ent.owner || !other.kind.vital) continue;   // a mech is hit through its core only
      } else if (other.hp == null) continue;   // unbreakable things: it goes straight through
      const key = other.mech ? -other.mech.pid : other.id;   // one hit per mech, one per prop
      if (d.hit.includes(key)) continue;
      d.hit.push(key);
      const c = other.body.getPosition();
      sim.damage(other, (d.dmg ?? SINE_DMG) * ent.scale, ent.owner, 'energy', c.x, c.y);
      sim.emit({ t: 'spark', x: c.x, y: c.y, c: SINE_COLOR, e: 'plasma' });
      if (!other.gone && other.body.isDynamic()) {
        const j = SINE_KNOCK * ent.scale;
        other.body.applyLinearImpulse(Vec2(d.dx * j, d.dy * j), other.body.getWorldCenter(), true);
      }
    }
  },
});

export class SinePlasma extends Plasma {
  static meta = {
    ...Plasma.meta, id: 'plasmaSine', parent: 'plasma', cost: 2, name: 'Sine Wave', range: 18, charge: 0,
    energy: SINE_ENERGY, speed: SINE_SPEED, bolt: 'sineOrb', rate: SINE_RATE,
    desc: `A slow orb that weaves ${SINE_AMP} m either side of its line and passes through walls and everything else, ${SINE_DMG} damage to each thing it goes through. ${SINE_ENERGY} energy a shot, one every ${SINE_RATE} s. ${CELL_TEXT.replace('Bolts hit', 'Orbs hit')}`,
    facts: `${SINE_DMG} damage (${cellRange(SINE_DMG)} by battery) to each thing it passes · through walls · ${SINE_ENERGY} energy a shot · ${SINE_RATE} s between shots`,
    mods: [
      ...MODS,
      { id: 'wideWave', name: 'Wide Wave', cost: 1, excludes: ['flatWave'], desc: `Weaves ${SINE_WIDE} m either side of its line instead of ${SINE_AMP}.` },
      { id: 'flatWave', name: 'Flat Wave', cost: 1, excludes: ['wideWave'], desc: `Weaves only ${SINE_FLAT} m either side of its line instead of ${SINE_AMP}.` },
      { id: 'longWave', name: 'Long Wave', cost: 1, desc: `Flies for ${tenth(SINE_LONG)} s instead of ${SINE_LIFE}: ${Math.round(SINE_SPEED * SINE_LONG)} m instead of ${SINE_SPEED * SINE_LIFE}.` },
    ],
  };

  build() { mount(this, 'plasmaGun'); this.v = [0, 0]; }   // [cooldown ticks, 1 once this hold has fired or fizzled]

  // Hold to fire one orb every SINE_RATE seconds. The HUD shows the wait (cooldown()); a press that comes to
  // nothing, let go before the gun was ready or made with too little in the battery, fizzles so it is not missed.
  step() {
    const body = this.ent.body, P = this.meta, v = this.v;
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    if (v[0] > 0) v[0]--;
    if (!this.held()) {
      if (this.released() && !v[1]) this.fx('fizzle', { w: 'plasmaSine' });
      v[1] = 0;
      return;
    }
    if (v[0] > 0) return;
    const amp = cellAmp(this.mech) * coils(this);
    if (!this.spend(P.energy * (this.has('efficient') ? EFFICIENT : 1) * coils(this))) {
      if (!v[1]) { v[1] = 1; this.fx('fizzle', { w: 'plasmaSine' }); }
      return;
    }
    v[1] = 1;
    v[0] = sec(P.rate);
    const a = body.getAngle(), m = this.muzzle(a, 1.2), focus = this.has('focusLens');
    this.kick(-m.dx * 1.5, -m.dy * 1.5);
    this.fx('shot', { w: 'plasmaSine', x: m.x, y: m.y });
    const cell = amp, swing = this.has('wideWave') ? SINE_WIDE : this.has('flatWave') ? SINE_FLAT : SINE_AMP;
    const orb = this.shoot(P.bolt, {
      x: m.x, y: m.y, angle: a,
      data: { x0: m.x, y0: m.y, dx: m.dx, dy: m.dy, v: P.speed * (focus ? FOCUS_REACH : 1), amp: swing * this.mech.scale * (focus ? FOCUS_SPREAD : 1), hit: [], dmg: SINE_DMG * cell },
    });
    if (orb && this.has('longWave')) orb.ttl = sec(SINE_LONG);
  }

  cooldown() { return this.v[0] / sec(this.meta.rate); }
}

// ---- beam --------------------------------------------------------------------------------------------------

const BEAM_K = 3.2;   // the beam's damage per energy at its rating
const BEAM_RANGE = 400, BEAM_MUZZLE = 1.45;   // further than the arena is wide: it stops at the first solid thing
const HOT_LENS = 1.2;   // Hot Lens: the output and the draw times this

// `beam` tells the scene where and how to draw the ray while the owner's BEAM flag is up.
const BEAM = { range: BEAM_RANGE, muzzle: BEAM_MUZZLE, color: 0x58e0ff };
turret('beamGun', [box(0.42, 0.09, 0.95, 0), box(0.16, 0.2, 0.52, 0), box(0.06, 0.16, 1.4, 0, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } })], { beam: BEAM });

export class Beam extends Part {
  static meta = {
    id: 'beam', slot: 'weapon', class: 'energy', parent: 'plasma', name: 'Beam', range: 30, cost: 2,
    beam: BEAM,
    desc: `Hold fire for an instant ray that cannot be dodged, only blocked. ${BEAM_K * 20} damage a second on a full battery, less as it drains. Hold Boost to overdrive it: 60% more damage for 2.6 times the energy.`,
    facts: 'no range limit · damage follows power',
    // BEAM_K damage per energy: the rated 20/s burns 64 hull a second, and no reactor keeps that up for long.
    power: { label: 'Beam', unit: 'damage/s', k: BEAM_K, rated: 20 },
    overdrive: OVERDRIVE,
    mods: [   // (no Focus Lens: it already reaches across the arena, in a line)
      ...modsWithout('focusLens'),
      { id: 'longLens', name: 'Long Lens', cost: 1, desc: `Reaches ${BEAM_RANGE * LONG_LENS} m instead of ${BEAM_RANGE}. Both cross any arena.` },
      { id: 'hotLens', name: 'Hot Lens', cost: 2, desc: `+${Math.round((HOT_LENS - 1) * 100)}% damage for ${Math.round((HOT_LENS - 1) * 100)}% more energy.` },
    ],
    tags: ['ranged'],
  };

  // this.beam: the ray as this gun casts it (meta.beam, changed by its mods); the scene draws it from this too.
  // acc / target: per ray, the damage gathered for the next lump and what it is gathered on (server only).
  build() {
    mount(this, this.meta.turret || 'beamGun'); this.v = [0];   // [1 while the ray is on]
    const b = this.meta.beam;
    this.beam = this.has('focusLens') ? { ...b, range: b.range * FOCUS_REACH, split: (b.split || 0) * FOCUS_SPREAD } : b;
    // Long Lens (meta.longLens where a gun has its own share) and the Torch's Long Flame; the Prism's two splits.
    const far = this.has('longLens') ? this.meta.longLens ?? LONG_LENS : this.has('longFlame') ? TORCH_LONG : 1;
    const split = this.has('narrowSplit') ? PRISM_NARROW : this.has('wideSplit') ? PRISM_WIDE : 1;
    if (far !== 1 || split !== 1) this.beam = { ...this.beam, range: this.beam.range * far, split: (this.beam.split || 0) * split };
    this.acc = [0, 0, 0]; this.target = [null, null, null]; this.last = [null, null, null];
  }

  drawScale() { return this.has('efficient') ? EFFICIENT : 1; }
  // Hot Lens and Overcharged Coils: more output for as much more draw.
  power(share = 1) { return super.power(share * (this.has('hotLens') ? HOT_LENS : 1) * coils(this)); }

  step() {
    const body = this.ent.body;
    this.trackAngle(body, this.holdAngle(body), 34, 2.5, 26);
    const dps = this.held() ? this.power() : 0;
    const was = this.v[0];
    this.v[0] = dps > 0 ? 1 : 0;
    if (this.v[0] && !was) this.fx('beamOn', { w: 'beam' });
    if (!this.sim.auth) return;
    // One of two guns: the ray leaves from its own barrel, a little to one side of the core (see dualKind).
    const a = body.getAngle(), side = (this.side || 0) * this.mech.scale, p = this.core.getPosition();
    const from = side ? { x: p.x - Math.sin(a) * side, y: p.y + Math.cos(a) * side } : p;
    // A split beam (Prism) casts three rays, the centre one and one either side, each with its share of the output.
    const b = this.beam, split = b.split || 0;
    for (let i = 0; i < (split ? 3 : 1); i++) {
      const ra = a + (i === 1 ? -split : i === 2 ? split : 0);
      this.touch(i, dps > 0 ? beamHit(this.sim, this.mech, ra, b, from) : null, split ? dps * b.share : dps, ra);
    }
  }

  // What ray `i` (at angle `ra`) does to what it touches this tick, server only; `out` is its output a second.
  // Damage is dealt in lumps ten times a second, so the hit sparks and numbers stay readable.
  // Moving off a target (or letting go) first lands what was gathered on it, so none of the output is lost.
  // A bigger mech's ray hits as much harder as its shots do (the mech's scale), for the same draw.
  touch(i, hit, out, _ra) {
    const ent = hit && !hit.ent.isGround ? hit.ent : null;
    if (ent !== this.target[i]) { this.flush(i); this.target[i] = ent; }
    if (!ent) return;
    this.acc[i] += out * DT * this.mech.scale;
    this.last[i] = hit;
    if (this.sim.tick % 6 === 0) this.flush(i);
  }
  flush(i) {
    const ent = this.target[i], hit = this.last[i];
    if (ent && hit && this.acc[i] > 0 && !ent.gone) this.lump(ent, this.acc[i], hit);
    this.acc[i] = 0;
  }
  // Returns the damage it really did.
  lump(ent, amount, hit) { this.sim.beam = true; const dealt = this.sim.damage(ent, amount, this.pid, 'energy', hit.x, hit.y); this.sim.beam = false; return dealt; }

  flags() { return this.v[0] ? FLAG.BEAM : 0; }
}

// ---- beam variants -----------------------------------------------------------------------------------------
// The same gun; each casts its own ray (`beam`: range, colour, and for the scene a width and a split).

const PRISM_SPLIT = 0.035, PRISM_SHARE = 0.4;   // radians either side; each ray's share of the output (1.2 in all)
const PRISM_NARROW = 0.5, PRISM_WIDE = 2;       // mods: Narrow Split and Wide Split, PRISM_SPLIT times this
export class PrismBeam extends Beam {
  static meta = {
    ...Beam.meta, id: 'beamPrism', parent: 'beam', cost: 2, name: 'Prism Beam', range: 14,
    beam: { ...BEAM, split: PRISM_SPLIT, share: PRISM_SHARE, width: 0.6, color: 0x9fd8ff },
    desc: `Three rays ${Math.round(PRISM_SPLIT * 180 / Math.PI)}° apart, each ${Math.round(PRISM_SHARE * 100)}% of a beam. Up close all three hit for ${Math.round(PRISM_SHARE * 300 - 100)}% more than one beam; at range they miss.`,
    facts: `3 rays × ${Math.round(PRISM_SHARE * 100)}% · damage follows power`,
    // Twice the beam's draw for half its output per energy: the same on a full battery, but it settles lower and drains the cell.
    power: { ...Beam.meta.power, k: BEAM_K / 2, rated: 40 },
    mods: [
      ...MODS,
      { id: 'narrowSplit', name: 'Narrow Split', cost: 1, excludes: ['wideSplit'], desc: `The rays are ${degrees(PRISM_SPLIT * PRISM_NARROW)}° apart instead of ${degrees(PRISM_SPLIT)}°, so all three land from twice as far.` },
      { id: 'wideSplit', name: 'Wide Split', cost: 1, excludes: ['narrowSplit'], desc: `The rays are ${degrees(PRISM_SPLIT * PRISM_WIDE)}° apart instead of ${degrees(PRISM_SPLIT)}°, so they cover twice the width.` },
    ],
  };
}

const TORCH_RANGE = 4, TORCH_K = 6.4;   // reach; damage per energy (melee range, so it hits like a blade)
// Mods. Long Flame: the reach times this. Igniter: this share of the damage it lands goes on the target's fire (ignite
// in guns.js, where fuel put on a mech already burning counts for up to twice as much).
const TORCH_LONG = 1.3, TORCH_IGNITE = 0.25;
export class CuttingTorch extends Beam {
  static meta = {
    ...Beam.meta, id: 'beamTorch', parent: 'beam', cost: 2, name: 'Cutting Torch', range: 3,
    beam: { range: TORCH_RANGE, muzzle: BEAM_MUZZLE, width: 1.3, color: 0xffa040 },
    desc: `${TORCH_RANGE} m flame, ${TORCH_K} damage per energy (${(TORCH_K / BEAM_K).toFixed(1)} times the Beam), about ${TORCH_K * 32} damage a second on a full battery.`,
    facts: `${TORCH_RANGE} m reach · ${TORCH_K} damage per energy`,
    power: { label: 'Torch', unit: 'damage/s', k: TORCH_K, rated: 32 },
    mods: [
      ...MODS,
      { id: 'longFlame', name: 'Long Flame', cost: 1, desc: `Reaches ${TORCH_RANGE * TORCH_LONG} m instead of ${TORCH_RANGE}.` },
      { id: 'igniter', name: 'Igniter', cost: 2, desc: `Sets mechs on fire: they burn for another ${Math.round(TORCH_IGNITE * 100)}% of the damage it does, rising to ${Math.round(TORCH_IGNITE * 200)}% the longer you keep it on them.` },
    ],
  };

  lump(ent, amount, hit) {
    const dealt = super.lump(ent, amount, hit);
    if (this.has('igniter') && ent.mech) ignite(this.sim, ent.mech, dealt * TORCH_IGNITE, this.pid);
    return dealt;
  }
}

// Annihilator: the Beam's own upgrade, a heavy projector that builds. It climbs with every tick of fire, to ANN_PEAK
// times its output after ANN_RAMP; at full ramp the ray goes on through what it hits (up to three things, each taking
// all of it) until the map or a deflector field stops it. The ray widens as it climbs, and sets what it stays on
// burning: ANN_IGNITE of the damage it lands, times the ramp, goes on the target's fire (ignite in guns.js). The turret
// turns a little slower the further it has climbed (ANN_SLOW of its drive gone at the top). Off the trigger, or with
// the battery flat, the ramp runs down ANN_DECAY times as fast as it built, so a short break costs little. Its draw is
// more than a thorium reactor keeps up.
const ANN_RAMP = sec(2.5), ANN_PEAK = 2.2, ANN_SLOW = 0.15, ANN_K = 2.2, ANN_RATED = 36, ANN_THROUGH = 3, ANN_DECAY = 2, ANN_IGNITE = 0.5;
const ANN_BEAM = { range: BEAM_RANGE, muzzle: 1.95, width: 1.25, color: 0xff6a5a, ramp: ANN_RAMP, peak: 2.4, pierce: true };
turret('annihilatorGun', [
  box(0.62, 0.2, 1.15, 0), box(0.3, 0.33, 0.6, 0),
  box(0.3, 0.06, 1.55, -0.24, 0, { finish: { metal: 'iron', detail: 'plate' } }), box(0.3, 0.06, 1.55, 0.24, 0, { finish: { metal: 'iron', detail: 'plate' } }),
  box(0.08, 0.26, 1.87, 0, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } }),
], { beam: ANN_BEAM, density: 0.9 });
export class Annihilator extends Beam {
  static meta = {
    ...Beam.meta, id: 'beamAnnihilator', parent: 'beam', cost: 4, name: 'Annihilator', range: 30,
    beam: ANN_BEAM, turret: 'annihilatorGun',
    desc: `A heavy beam that builds: ${Math.round(ANN_K * ANN_RATED)} damage a second at first, climbing to ${ANN_PEAK} times that (${Math.round(ANN_K * ANN_RATED * ANN_PEAK)}) over ${ANN_RAMP / 60} s of fire on a full battery. The ray widens as it builds and sets what it stays on burning, up to another ${Math.round(ANN_IGNITE * 100)}% of its damage at the top. At full ramp it goes through mechs and crates, hitting up to ${ANN_THROUGH} in a line. Letting go runs the build down ${ANN_DECAY} times as fast as it climbed. Draws ${ANN_RATED} energy a second: more than a thorium reactor sustains.`,
    facts: `${Math.round(ANN_K * ANN_RATED)} → ${Math.round(ANN_K * ANN_RATED * ANN_PEAK)} damage/s over ${ANN_RAMP / 60} s · burns, rising with the build · pierces at full ramp · ${ANN_RATED} energy/s`,
    power: { label: 'Beam', unit: 'damage/s', k: ANN_K, rated: ANN_RATED },
    tags: ['ranged', 'heavy'],
  };

  build() {
    super.build();
    this.v = [0, 0];   // [1 while the ray is on, ticks of build (to ANN_RAMP)]
  }

  step() {
    const body = this.ent.body, v = this.v, ramp = v[1] / ANN_RAMP, slow = 1 - ANN_SLOW * ramp;
    this.trackAngle(body, this.holdAngle(body), 70 * slow, 3.5, 60 * slow);
    const base = this.held() ? this.power() : 0, was = v[0];
    v[0] = base > 0 ? 1 : 0;
    v[1] = base > 0 ? Math.min(ANN_RAMP, v[1] + 1) : Math.max(0, v[1] - ANN_DECAY);
    if (v[0] && !was) this.fx('beamOn', { w: 'beam' });
    if (v[1] === ANN_RAMP - 1 && base > 0) this.fx('full', { w: 'beamAnnihilator' });
    if (!this.sim.auth) return;
    const a = body.getAngle(), side = (this.side || 0) * this.mech.scale, p = this.core.getPosition();
    const from = side ? { x: p.x - Math.sin(a) * side, y: p.y + Math.cos(a) * side } : p;
    const dps = base * (1 + (ANN_PEAK - 1) * ramp), full = v[1] >= ANN_RAMP, skip = new Set();
    // One ray, or at full ramp the same ray carried on through what it hit: a slot of the beam's bookkeeping each.
    let on = dps > 0;
    for (let i = 0; i < ANN_THROUGH; i++) {
      const hit = on && (i === 0 || full) ? beamHit(this.sim, this.mech, a, this.beam, from, skip) : null;
      this.touch(i, hit, dps, a);
      if (!hit || hit.ent.isGround || hit.shield) on = false; else skip.add(hit.ent.mech || hit.ent);
    }
  }

  // What it lands sets mechs burning, more the further it has built.
  lump(ent, amount, hit) {
    const dealt = super.lump(ent, amount, hit);
    if (ent.mech && this.v[1] > 0) ignite(this.sim, ent.mech, dealt * ANN_IGNITE * this.ramp(), this.pid);
    return dealt;
  }

  ramp() { return this.v[1] / ANN_RAMP; }
  // CHARGE with BEAM: at full ramp (the scene draws the ray wide and through; nothing else pairs the two).
  flags() { return (this.v[0] ? FLAG.BEAM : 0) | (this.v[0] && this.v[1] >= ANN_RAMP ? FLAG.CHARGE : 0); }
}

// Leech: a Beam in full (the same damage a second for the same draw), that also drains LEECH_DRAIN energy out of
// the target's battery for every point of damage it does; LEECH_BACK of what it really gets goes into yours.
const LEECH_RANGE = 30, LEECH_BACK = 0.5, LEECH_DRAIN = 0.45;
const LEECH_DEEP = 0.7;   // Deep Drain: the share that comes back, instead of LEECH_BACK
export class LeechBeam extends Beam {
  static meta = {
    ...Beam.meta, id: 'beamLeech', parent: 'beam', cost: 2, name: 'Leech Beam', range: 20,
    beam: { range: LEECH_RANGE, muzzle: BEAM_MUZZLE, width: 0.8, color: 0x6dff8a },
    desc: `A Beam that also drinks: the same ${BEAM_K * 20} damage a second on a full battery, and it drains ${LEECH_DRAIN} energy from the enemy's battery per point of damage (about ${Math.round(BEAM_K * 20 * LEECH_DRAIN)} a second), giving you ${Math.round(LEECH_BACK * 100)}% of it.`,
    facts: `beam damage · drains ${LEECH_DRAIN} energy per damage · ${Math.round(LEECH_BACK * 100)}% back to you`,
    mods: [
      ...MODS,
      { id: 'deepDrain', name: 'Deep Drain', cost: 2, desc: `You get ${Math.round(LEECH_DEEP * 100)}% of the energy it drains instead of ${Math.round(LEECH_BACK * 100)}%.` },
      longLens(LEECH_RANGE, LEECH_RANGE * LONG_LENS),
    ],
  };

  lump(ent, amount, hit) {
    const them = ent.mech;
    if (them && them !== this.mech && them.alive && !(them.invuln > 0)) {
      const got = Math.min(amount * LEECH_DRAIN, them.energy);
      them.energy -= got;
      this.mech.energy = Math.min(this.mech.maxEnergy, this.mech.energy + got * (this.has('deepDrain') ? LEECH_DEEP : LEECH_BACK));
    }
    return super.lump(ent, amount, hit);
  }
}

// Tractor: its output is a force, newtons, along the ray towards the gun (away while the steady key is held).
// A mech is pulled as a whole (every piece by its share of the mass). The pull fades out below TRACTOR_NEAR m.
// The beam is wide: three parallel rays, the centre and one TRACTOR_HALF m either side, and everything any of them
// touches is hauled (each thing once, at the full pull).
const TRACTOR_RANGE = 20, TRACTOR_NEAR = 2.5, TRACTOR_HALF = 0.7, TRACTOR_K = 1;
const TRACTOR_LONG = 26, TRACTOR_PULL = 32, TRACTOR_STRONG = 44;   // Long Lens: its range; its pull on a full battery, N, and with Strong Pull
export class TractorBeam extends Beam {
  static meta = {
    ...Beam.meta, id: 'beamTractor', parent: 'beam', cost: 2, name: 'Tractor Beam', range: 12,
    beam: { range: TRACTOR_RANGE, muzzle: BEAM_MUZZLE, width: 3.2, color: 0xb49bff },
    desc: `No damage. A ${TRACTOR_RANGE} m ray, ${TRACTOR_HALF * 2} m wide, that pulls mechs and crates towards you. Hold the steady key to push instead.`,
    facts: `${TRACTOR_RANGE} m · ${TRACTOR_HALF * 2} m wide · ${32 * TRACTOR_K} N of pull on a full battery · steady key pushes`,
    power: { label: 'Pull', unit: 'N of pull', k: TRACTOR_K, rated: 32 },
    longLens: TRACTOR_LONG / TRACTOR_RANGE,
    mods: [
      ...reworded('efficient', `Same pull for ${Math.round((1 - EFFICIENT) * 100)}% less energy.`),
      { id: 'strongPull', name: 'Strong Pull', cost: 1, desc: `Pulls and pushes with ${TRACTOR_STRONG} N instead of ${TRACTOR_PULL} on a full battery, for the same energy.` },
      longLens(TRACTOR_RANGE, TRACTOR_LONG),
    ],
  };

  power(share = 1) { return super.power(share) * (this.has('strongPull') ? TRACTOR_STRONG / TRACTOR_PULL : 1); }

  touch(_i, centre, out, ra) {
    if (out <= 0) return;
    const p = this.core.getPosition(), nx = -Math.sin(ra) * TRACTOR_HALF, ny = Math.cos(ra) * TRACTOR_HALF;
    const seen = new Set();
    for (const side of [0, 1, -1]) {
      const hit = side ? beamHit(this.sim, this.mech, ra, this.beam, { x: p.x + nx * side, y: p.y + ny * side }) : centre;
      const ent = hit && !hit.ent.isGround ? hit.ent : null;
      const key = ent && (ent.mech || ent);
      if (!ent || seen.has(key) || !ent.body.isDynamic()) continue;
      seen.add(key);
      this.haul(ent, hit, out, ra, p);
    }
  }

  haul(ent, hit, out, ra, p) {
    const push = this.down(BTN.BRAKE);
    const d = Math.hypot(hit.x - p.x, hit.y - p.y);
    const f = out * (push ? -1 : Math.max(0, Math.min(1, (d - TRACTOR_NEAR) / 1.5)));
    if (!f) return;
    const ux = -Math.cos(ra) * f, uy = -Math.sin(ra) * f;
    const bodies = ent.mech ? ent.mech.ents.map((e) => e.body) : [ent.body];
    const total = bodies.reduce((s, b) => s + b.getMass(), 0) || 1;
    for (const b of bodies) { const k = b.getMass() / total; b.applyForce(Vec2(ux * k, uy * k), b.getWorldCenter(), true); }
  }
}

// Where a mech's beam ends: the first solid thing along `angle` from its muzzle that is not part of itself and
// not a projectile. Returns the raycast hit or null (clear to full range). The scene calls this too.
// A raised deflector field stops it at the field's edge, anywhere on the field: the hit is on that mech (its
// shield pays for it), marked `shield`.
// `from` is where the ray starts: the core, unless the caller draws the mech somewhere else (the scene shows mechs
// a little in the past, and the ray has to start where the beam is drawn or it ends short of what it is seen to hit).
// `skip`: mechs and things the ray has already gone through (the Annihilator's, at full ramp). beam.through: only the
// map stops it (for drawing such a ray to where it ends).
export function beamHit(sim, mech, angle, beam, from = mech.core.body.getPosition(), skip = null) {
  const p = from, dx = Math.cos(angle), dy = Math.sin(angle);
  let best = sim.raycast(p.x, p.y, p.x + dx * beam.range, p.y + dy * beam.range,
    (ent) => ent.isGround || (!beam.through && ent.mech !== mech && ent.kind.cat !== 'proj' && !ent.kind.noProj && !(skip && skip.has(ent.mech || ent))));
  if (beam.through) return best;
  let reach = best ? best.fraction * beam.range : beam.range;
  for (const other of sim.mechs.values()) {
    if (other === mech || !other.alive || (skip && skip.has(other))) continue;
    const field = other.modules.find((m) => m.fieldRadius && m.active());
    if (!field) continue;
    const c = other.core.body.getPosition(), R = field.fieldRadius();
    const fx = p.x - c.x, fy = p.y - c.y, b = fx * dx + fy * dy, cc = fx * fx + fy * fy - R * R;
    if (cc <= 0) continue;   // fired from inside the field
    const disc = b * b - cc;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t >= reach) continue;
    if (field.covers && !field.covers(p.x + dx * t, p.y + dy * t)) continue;   // a part-field (Riot Plate) that does not face it
    reach = t;
    const x = p.x + dx * t, y = p.y + dy * t;
    best = { ent: other.core, x, y, nx: (x - c.x) / R, ny: (y - c.y) / R, fraction: t / beam.range, shield: true };
  }
  return best;
}

// ---- pulse -------------------------------------------------------------------------------------------------

// The pulse capacitor. The gun's power level (it follows the battery) is how much energy a second goes into it; one
// charge unit is CHARGE_UNIT of energy. It leaks, and the leak grows as the square of what it holds, so every
// feed has a level it tops out at: about 4.3 units on a full battery, less as the battery drains.
const CHARGE_COST = 28, CHARGE_UNIT = 30.8;   // the default feed, energy/s; energy per charge unit
const CHARGE_LEAK = 0.05;                     // charge units lost per second, times the charge squared

// `leds`: the charge windows the scene lights in the receiver while the owner's CHARGE flag is up (scene.js drawCharge):
// cells [x, y, half length, half height] in the gun's own frame, one per charge unit; the muzzle's x; and, for other
// players' guns (whose charge is not sent), the seconds a charge is guessed to take.
const PULSE_LEDS = { cells: [0.66, 0.78, 0.9, 1.02, 1.14].map((x) => [x, 0, 0.05, 0.06]), muzzle: 1.3, secs: 4, color: 0xb49bff };
turret('pulseGun', [box(0.36, 0.14, 0.9, 0), box(0.18, 0.22, 0.55, 0), box(0.1, 0.2, 1.28, 0, 0, { finish: { metal: 'copper', detail: 'plain' } })], { leds: PULSE_LEDS });

const PULSE_MUZZLE = 1.4;
const PULSE_RANGE = BEAM_RANGE;   // no limit: further than the arena is wide, it stops at the first solid thing
const LANCE_RANGE = 30;           // the piercing Lance stops for nothing, so it keeps a reach
const CHARGE_MAX = 5;   // charge units the capacitor can hold at all
// Sixth Charge: one more. The leak holds even a full battery to about 4 (above), so the bigger capacitor also leaks by
// how full it is rather than by how much is in it: every feed tops out 6/5 as high.
const SIXTH = 1, SIXTH_LEAK = (CHARGE_MAX / (CHARGE_MAX + SIXTH)) ** 2;
const PULSE_K = 0.85;   // the plain Pulse: a charge costs 1.18 times CHARGE_UNIT

// Atomizer: its leak; the most metres of its lance that blast (a lance into nothing runs far past the arena).
const ATOM_LEAK = 0.02, ATOM_REACH = 120;
const ATOM_R = 1.35;      // its blasts' radii (strip and end) times this
const ATOM_PULL = 0.25;   // on top of its rated feed, it pours this share of what is left in the battery a second into the capacitor
const ATOM_MAX = 8;       // charge units its bigger capacitor holds
const ATOM_FAST = 1.25;   // Fast Charge: its feed, and what it draws for it, times this
// A bigger, heavier gun on a weaker drive: it swings round slowly and overshoots.
turret('atomGun', [box(0.55, 0.22, 1.2, 0), box(0.28, 0.32, 0.65, 0), box(0.14, 0.28, 1.75, 0, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } })],
  { density: 0.9, leds: { cells: [0.66, 0.8, 0.94, 1.08, 1.22, 1.36, 1.5, 1.64].map((x) => [x, 0, 0.05, 0.08]), muzzle: 1.85, secs: 5, color: 0xffb04a } });
const ATOM_DMG = 1.9;
// What a lance does: its strike on what it hits and the blast where it lands, each [base, per charge].
const LANCE_HIT = [10, 16], LANCE_BLAST = [12, 30];
const lanceHit = (c) => LANCE_HIT[0] + LANCE_HIT[1] * c, lanceBlast = (c) => LANCE_BLAST[0] + LANCE_BLAST[1] * c;   // its strike, its strip blast and its end blast, all times this: the dearest pulse hits hardest

// The lance: from the muzzle straight to the first solid thing, at once. It strikes that, then bursts there (a
// lance that meets nothing has nothing to burst on). `c` is the charge (0..CHARGE_MAX); (ox, oy) moves where it is
// drawn leaving from (twin barrels); `trail` blasts along the whole way (up to ATOM_REACH m), smaller than the
// blast at the end, falling off with the distance from the line. Server only.
function lance(part, c, angle, m, ox = 0, oy = 0, trail = false) {
  const sim = part.sim, p = part.core.getPosition(), k = part.mech.scale, amp = coils(part);
  const R = part.reach();
  const hit = beamHit(sim, part.mech, angle, { range: R });
  const d = hit ? hit.fraction * R : R;
  const ex = p.x + m.dx * Math.max(0, d - 0.1), ey = p.y + m.dy * Math.max(0, d - 0.1);
  sim.emit({ t: 'pulseBeam', pid: part.pid, x: m.x + ox, y: m.y + oy, x2: ex, y2: ey, c: Math.round(c * 100) / 100, ...(trail && { atom: 1 }) });
  if (trail) {
    const r = (1.8 + 0.5 * Math.min(c, 3)) * k * ATOM_R, dmg = (6 + 12 * c) * k * ATOM_DMG * amp, push = 1 + 4 * Math.min(c, 3);
    const L = Math.min(d, ATOM_REACH);
    sim.explodeLine(m.x + ox, m.y + oy, p.x + m.dx * L, p.y + m.dy * L, r, dmg, push, part.pid, 'blast', part.mech, { s: 'atom' });
  }
  if (hit && !hit.ent.isGround) {
    sim.damage(hit.ent, lanceHit(c) * k * (trail ? ATOM_DMG : 1) * amp, part.pid, 'energy', hit.x, hit.y);
    if (!hit.ent.gone && hit.ent.body.isDynamic()) {
      const j = 2 + 7 * Math.min(c, 3);
      hit.ent.body.applyLinearImpulse(Vec2(m.dx * j, m.dy * j), Vec2(hit.x, hit.y), true);
    }
  }
  // The blast spares the one who fired it (and so the shooter's own prediction stays true).
  // The atomizer's own is drawn in its colours, going off as the strip's wave reaches it.
  const look = trail ? { s: 'atom', end: 1, at: Math.round(d * 10) / 10 } : null;   // at: metres down the lance
  if (hit) sim.explode(ex, ey, (2.4 + 2 * Math.min(c, 2) + 0.8 * Math.max(0, c - 2)) * (trail ? ATOM_R : 1) * k, lanceBlast(c) * k * (trail ? ATOM_DMG : 1) * amp, 2 + 9 * Math.min(c, 3), part.pid, 'blast', part.mech, look);
}

export class Pulse extends Part {
  static meta = {
    id: 'pulse', slot: 'weapon', class: 'energy', parent: 'plasma', name: 'Pulse', range: 24, cost: 2,
    energy: CHARGE_COST, chargeMax: CHARGE_MAX, scope: true,
    desc: `Hold fire to charge, release to fire an instant shot at any range that explodes on impact. ${LANCE_HIT[0]} damage plus ${LANCE_HIT[1]} per charge on what it hits, and a blast of ${LANCE_BLAST[0]} plus ${LANCE_BLAST[1]} per charge, up to ${CHARGE_MAX} charges (about 1.3 s each on a full battery).`,
    facts: `instant · any range · ${LANCE_HIT[0]} + ${LANCE_HIT[1]} per charge hit · ${LANCE_BLAST[0]} + ${LANCE_BLAST[1]} per charge blast · a charge is ${Math.round(CHARGE_UNIT / PULSE_K)} energy · up to ${CHARGE_MAX} charges`,
    // k below 1: a charge costs 1/PULSE_K of CHARGE_UNIT (the variants set their own).
    power: { label: 'Charge', unit: 'energy/s into the capacitor', k: PULSE_K, rated: CHARGE_COST },
    overdrive: OVERDRIVE,
    mods: [   // (no Focus Lens: it already reaches as far as there is anything to hit)
      ...modsWithout('focusLens'), sealedCell,
      { id: 'sixthCharge', name: 'Sixth Charge', cost: 2, desc: `Holds up to ${CHARGE_MAX + SIXTH} charges instead of ${CHARGE_MAX}, and on any battery the charge tops out ${Math.round(SIXTH / CHARGE_MAX * 100)}% higher.` },
    ],
    tags: ['ranged'],
  };

  build() { mount(this, this.meta.turret || 'pulseGun'); this.v = [0, 0]; }   // [cooldown ticks, charge 0..chargeMax]
  // Energy a second's worth of charge going in this tick (times the part's k).
  feed() { return this.power(); }

  reach() { return PULSE_RANGE; }
  // For the sights (shared/ballistics.js): a lance goes straight, `reach` metres from the core.
  flight() { return { len: PULSE_MUZZLE, reach: this.reach() }; }
  drawScale() { return (this.has('efficient') ? EFFICIENT : 1) * coils(this); }   // (Overcharged Coils: a charge costs more)
  most() { return this.meta.chargeMax + (this.has('sixthCharge') ? SIXTH : 0); }   // charge units it holds
  leak() { return this.has('sealedCell') ? 0 : (this.meta.leak ?? CHARGE_LEAK) * (this.has('sixthCharge') ? SIXTH_LEAK : 1); }

  step() {
    const body = this.ent.body, v = this.v, [kp, kd, tq] = this.meta.track || [40, 2.5, 30], max = this.most();
    this.trackAngle(body, this.holdAngle(body), kp, kd, tq);
    if (v[0] > 0) v[0]--;
    if (this.held() && v[0] === 0) {
      // Charging pays as it goes at the part's level; on an empty battery it gets its share of the reactor.
      // The leak runs all the while: with nothing coming in, the charge drains away again.
      const fed = this.feed();
      v[1] = Math.max(0, Math.min(max, v[1] + (fed / CHARGE_UNIT - this.leak() * v[1] * v[1]) * DT));
      if (v[1] > 0) return;
    }
    if (v[1] <= 0) return;
    const c = v[1];
    if (c < (this.meta.minCharge ?? 0)) { v[1] = 0; this.fx('fizzle', { w: 'pulse' }); return; }   // let go too soon: the charge just bleeds away
    v[1] = 0; v[0] = sec(0.5);
    this.fire(c, body.getAngle());
  }

  // Let a charge of `c` go along angle `a`: recoil and sound (predicted), then the strike (server only).
  fire(c, a) {
    const m = this.muzzle(a, PULSE_MUZZLE);
    const kick = 0.5 + 3 * Math.min(c, 3);
    this.kick(-m.dx * kick, -m.dy * kick);
    this.fx('shot', { w: 'pulse', x: m.x, y: m.y });
    if (this.sim.auth) lance(this, c, a, m);
  }

  charge() { return this.v[1] / this.most(); }
  cooldown() { return this.v[0] / sec(0.5); }
  flags() { return this.v[1] > 0 ? FLAG.CHARGE : 0; }
}

// ---- lance -------------------------------------------------------------------------------------------------

// The piercing lance strikes everything along its full reach, walls included: the first thing for PIERCE_DMG
// times a pulse's strike, and each thing it passes through (a wall, a crate, a mech) takes PIERCE_LOSS off what
// is left. No blast at the end.
const PIERCE_DMG = 2.1, PIERCE_LOSS = 0.65;
const PIERCE_KEEN = 0.85, LANCE_LONG = 38;   // mods: Keen Point, instead of PIERCE_LOSS; Long Lens, instead of LANCE_RANGE

export class PulseLance extends Pulse {
  static meta = {
    ...Pulse.meta, id: 'pulseLance', parent: 'pulse', cost: 2, name: 'Lance', reach: LANCE_RANGE,
    power: { ...Pulse.meta.power, k: 0.7, rated: 40 },   // 40/0.7 for the pulse's 28/1: a charge costs 1.43x the energy and fills as fast on a full battery
    minCharge: 1,   // below one charge it does not fire
    desc: `Hold to charge, release to fire a ${LANCE_RANGE} m lance through walls, crates and mechs: ${Math.round(10 * PIERCE_DMG)} damage plus ${Math.round(30 * PIERCE_DMG)} per charge, ${Math.round((1 - PIERCE_LOSS) * 100)}% weaker after each thing it passes. No blast. Needs 1 charge; a charge costs 1.4 times the Pulse's energy.`,
    facts: `instant · ${LANCE_RANGE} m · pierces · ${Math.round(10 * PIERCE_DMG)} damage + ${Math.round(30 * PIERCE_DMG)} per charge · −${Math.round((1 - PIERCE_LOSS) * 100)}% per thing passed · min 1 charge`,
    mods: [
      ...MODS,
      { id: 'keenPoint', name: 'Keen Point', cost: 1, desc: `Loses ${Math.round((1 - PIERCE_KEEN) * 100)}% of its damage per thing it passes instead of ${Math.round((1 - PIERCE_LOSS) * 100)}%.` },
      longLens(LANCE_RANGE, LANCE_LONG),
    ],
  };

  reach() { return (this.has('longLens') ? LANCE_LONG : LANCE_RANGE) * (this.has('focusLens') ? FOCUS_REACH : 1); }

  fire(c, a) {
    const m = this.muzzle(a, PULSE_MUZZLE);
    const kick = 0.5 + 3 * Math.min(c, 3);
    this.kick(-m.dx * kick, -m.dy * kick);
    this.fx('shot', { w: 'pulse', x: m.x, y: m.y });
    if (!this.sim.auth) return;
    const sim = this.sim, p = this.core.getPosition(), R = this.reach(), dx = Math.cos(a), dy = Math.sin(a);
    // Everything on the line, in order: each piece of map once, each mech once (its first piece), each prop once.
    const hits = [];
    sim.world.rayCast(Vec2(p.x, p.y), Vec2(p.x + dx * R, p.y + dy * R), (fixture, point, _n, fraction) => {
      const ent = fixture.getBody().getUserData();
      if (fixture.isSensor() || !ent || ent.kind?.fx || ent.mech === this.mech) return -1;
      if (!ent.isGround && (ent.kind.cat === 'proj' || ent.kind.noProj)) return -1;
      hits.push({ ent, key: ent.isGround ? fixture : ent.mech || ent, x: point.x, y: point.y, fraction });
      return 1;
    });
    hits.sort((u, w) => u.fraction - w.fraction);
    sim.emit({ t: 'pulseBeam', pid: this.pid, x: m.x, y: m.y, x2: p.x + dx * R, y2: p.y + dy * R, c: Math.round(c * 100) / 100 });
    const seen = new Set();
    let dmg = (10 + 30 * c) * PIERCE_DMG * this.mech.scale * coils(this);
    const j = 2 + 7 * Math.min(c, 3);
    for (const h of hits) {
      if (seen.has(h.key)) continue;
      seen.add(h.key);
      if (h.ent.isGround) sim.emit({ t: 'spark', x: h.x, y: h.y, c: 0xb49bff, e: 'plasma' });
      else {
        const target = h.ent.mech ? h.ent.mech.core : h.ent;
        if (!target.gone) sim.damage(target, dmg, this.pid, 'energy', h.x, h.y);
        if (!target.gone && target.body.isDynamic()) target.body.applyLinearImpulse(Vec2(dx * j, dy * j), Vec2(h.x, h.y), true);
      }
      dmg *= this.has('keenPoint') ? PIERCE_KEEN : PIERCE_LOSS;
    }
  }
}

// ---- atomizer ----------------------------------------------------------------------------------------------

// A pulse whose capacitor leaks less than half as fast (so it fills deeper on the same feed and holds a charge
// longer on a dead battery), and whose lance blasts all along its length (everything within a few metres of the
// line, less the further off it) as well as where it lands. Neither hurts the mech that fired.
export class PulseAtomizer extends Pulse {
  static meta = {
    ...Pulse.meta, id: 'pulseAtomizer', parent: 'pulse', cost: 4, name: 'Atomizer', leak: ATOM_LEAK,
    turret: 'atomGun', track: [24, 2, 16], chargeMax: ATOM_MAX,
    power: { ...Pulse.meta.power, k: 0.7, rated: 40 },   // 40/0.7 for the pulse's 28/1: a charge costs 1.43x the energy and fills as fast on a full battery
    minCharge: 1,   // below one charge it does not fire
    desc: `Pulse that also blasts along the whole line of fire, and ${Math.round((ATOM_DMG - 1) * 100)}% harder: ${Math.round(LANCE_HIT[0] * ATOM_DMG)} damage plus ${Math.round(LANCE_HIT[1] * ATOM_DMG)} per charge, and a blast of ${Math.round(LANCE_BLAST[0] * ATOM_DMG)} plus ${Math.round(LANCE_BLAST[1] * ATOM_DMG)} per charge. Blasts ${Math.round((ATOM_R - 1) * 100)}% wider. Up to ${ATOM_MAX} charges; it also pours ${Math.round(ATOM_PULL * 100)}% of your remaining battery a second into the charge. Heavy: slow to aim. Needs 1 charge. Holds charge longer on a low battery.`,
    facts: `instant · any range · ${Math.round(LANCE_HIT[0] * ATOM_DMG)} damage + ${Math.round(LANCE_HIT[1] * ATOM_DMG)} per charge · blasts along its length + one at the end · min 1 charge · up to ${ATOM_MAX} charges · drinks ${Math.round(ATOM_PULL * 100)}% of the battery a second · heavy`,
    mods: [...modsWithout('focusLens'), sealedCell, fastCharge(`Charges ${Math.round((ATOM_FAST - 1) * 100)}% faster, for the same energy per charge.`)],
  };

  ledPace() { return this.has('fastCharge') ? ATOM_FAST : 1; }   // (see BallLightning)

  feed() {
    const k = this.has('fastCharge') ? ATOM_FAST : 1;
    const out = this.power(k), mech = this.mech, take = mech.energy * ATOM_PULL * k * DT;
    if (take <= 0) return out;
    mech.energy -= take;
    return out + (take / DT) * this.meta.power.k / this.drawScale();
  }

  fire(c, a) {
    const m = this.muzzle(a, PULSE_MUZZLE);
    const kick = 0.5 + 3 * Math.min(c, 3);
    this.kick(-m.dx * kick, -m.dy * kick);
    this.fx('shot', { w: 'pulse', x: m.x, y: m.y });
    if (this.sim.auth) lance(this, c, a, m, 0, 0, true);
  }
}

// ---- nova --------------------------------------------------------------------------------------------------

// The charge goes off round the mech: radius NOVA_R + NOVA_R_PER a charge (up to three), damage NOVA_DMG +
// NOVA_PER a charge at the middle, both falling off to nothing at the edge. It spares its own mech.
const NOVA_R = 4.5, NOVA_R_PER = 1.5, NOVA_DMG = 55, NOVA_PER = 110;
const NOVA_WIDE = 2, NOVA_LOOSE = 0.5;   // mods: Wide Nova, instead of NOVA_R_PER; Loose Footing, the share of its speed the mech keeps while charging
const NOVA_SPOKES = 6;
const NOVA_SPIN = [0.8, 9];   // rad/s it turns at: idle, and added at a full capacitor

// Its gun: no barrel, it fires every way at once. A hexagonal hub on the core with six spokes, each ending in a
// copper emitter, and a charge window on every spoke; it turns on its own, faster as the charge builds. Drawn from
// `look`; its body is a small disc inside the hull, so the spokes never catch on the map.
const NOVA_LOOK = [ngon(6, 0.36, 0, 0, Math.PI / 6)];
for (let i = 0; i < NOVA_SPOKES; i++) {
  const a = (i / NOVA_SPOKES) * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
  // The spokes and emitters are too thin for the mastery trim: they take none, and are plain gold at the top tier.
  NOVA_LOOK.push(box(0.26, 0.065, 0.56 * cx, 0.56 * cy, a, { finish: { mastery: null } }));
  NOVA_LOOK.push(box(0.065, 0.16, 0.86 * cx, 0.86 * cy, a, { finish: { metal: 'copper', detail: 'plain', mastery: null } }));
}
NOVA_LOOK.push(ngon(6, 0.17, 0, 0, 0, { finish: { metal: 'copper', detail: 'plain' } }));
// Its top-tier fittings: no barrel for the gun rule, so a star of gold vanes off the hub's corners, between the spokes.
const polar = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
const NOVA_VANES = Array.from({ length: NOVA_SPOKES }, (_, i) => {
  const a = ((i + 0.5) / NOVA_SPOKES) * Math.PI * 2;
  return poly([polar(0.3, a - 0.24), polar(0.53, a), polar(0.3, a + 0.24)]);
});
turret('novaGun', [circle(0.3)], {
  look: NOVA_LOOK,
  mastery: { fittings: NOVA_VANES },
  leds: {
    cells: Array.from({ length: NOVA_SPOKES }, (_, i) => { const a = (i / NOVA_SPOKES) * Math.PI * 2; return [0.62 * Math.cos(a), 0.62 * Math.sin(a), 0.05, 0.05]; }),
    muzzle: 0, secs: 4, color: 0xb49bff,
  },
});

export class PulseNova extends Pulse {
  static meta = {
    ...Pulse.meta, id: 'pulseNova', parent: 'pulse', cost: 2, name: 'Nova', range: 4, scope: false, turret: 'novaGun',
    power: { ...Pulse.meta.power, k: 0.7, rated: 40 },   // 40/0.7 for the pulse's 28/1: a charge costs 1.43x the energy and fills as fast on a full battery
    minCharge: 1,   // below one charge it does not fire
    desc: `Hold fire to charge, release to blast all around you: ${NOVA_R + NOVA_R_PER} m radius and ${NOVA_DMG + NOVA_PER} damage at the center for one charge, more for extra charges. Walls stop it, a blade held in the way soaks most of it, and it spares you. You cannot move or jump while it charges. Needs 1 charge; a charge costs 1.4 times the Pulse's energy.`,
    facts: `burst · rooted while charging · ${NOVA_R} m + ${NOVA_R_PER} per charge · ${NOVA_DMG} + ${NOVA_PER} damage per charge at the middle · min 1 charge`,
    mods: [
      ...reworded('focusLens', `Blast radius +${Math.round((FOCUS_NOVA - 1) * 100)}%.`),
      { id: 'wideNova', name: 'Wide Nova', cost: 2, desc: `Each charge adds ${NOVA_WIDE} m of radius instead of ${NOVA_R_PER}, up to 3 charges.` },
      { id: 'looseFooting', name: 'Loose Footing', cost: 1, desc: `While charging you can move and jump at ${Math.round(NOVA_LOOSE * 100)}% speed instead of being rooted.` },
    ],
  };

  // No aim: it spins, faster as it charges (no gravity correction needed, its weight sits on the pivot).
  step() {
    const body = this.ent.body, w = NOVA_SPIN[0] + NOVA_SPIN[1] * this.charge();
    body.setAngularVelocity(w);
    super.step();
  }
  trackAngle() { return 0; }   // the Pulse's aiming, switched off
  // Charging roots the mech: no driving, no jumping (Mech.step takes the keys away from the other parts).
  roots() { return this.v[1] > 0 && !this.has('looseFooting'); }
  // Loose Footing leaves the mech its keys and slows it instead: every body asks for this (../bodies/footing.js).
  footing() { return this.v[1] > 0 && this.has('looseFooting') ? NOVA_LOOSE : 1; }

  novaRadius(c) { return (NOVA_R + (this.has('wideNova') ? NOVA_WIDE : NOVA_R_PER) * Math.min(c, 3)) * this.mech.scale * (this.has('focusLens') ? FOCUS_NOVA : 1); }

  fire(c) {
    const p = this.core.getPosition();
    this.fx('shot', { w: 'pulse', x: p.x, y: p.y });
    if (this.sim.auth) this.sim.explode(p.x, p.y, this.novaRadius(c), (NOVA_DMG + NOVA_PER * c) * this.mech.scale * coils(this), 4 + 10 * Math.min(c, 3), this.pid, 'energy', this.mech);
  }
}

// ---- pulse repeater ----------------------------------------------------------------------------------------

turret('pulseTwin', [
  box(0.36, 0.07, 0.9, -0.15, 0, { finish: { mastery: null } }), box(0.36, 0.07, 0.9, 0.15, 0, { finish: { mastery: null } }), box(0.2, 0.26, 0.55, 0),
  box(0.08, 0.1, 1.3, -0.15, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } }), box(0.08, 0.1, 1.3, 0.15, 0, { finish: { metal: 'copper', detail: 'plain', mastery: null } }),
], { leds: { cells: [-0.19, -0.063, 0.063, 0.19].map((y) => [0.55, y, 0.1, 0.045]), muzzle: 1.35, secs: 0.8, loop: true, color: 0xb49bff } });

const TWIN_TIME = 0.8, TWIN_CHARGE = 0.5, TWIN_COST = 14;   // seconds a chamber takes; the charge it fires at; energy/s per chamber
const TWIN_FAST = 0.8;   // Overclock: a chamber's time times this, and its energy a second over it, so a shot costs the same

export class PulseRepeater extends Part {
  static meta = {
    id: 'pulseAuto', slot: 'weapon', class: 'energy', parent: 'pulse', name: 'Pulse Repeater', range: 24, cost: 3,
    energy: TWIN_COST * 2,
    desc: `Hold fire for automatic shots, one every ${TWIN_TIME / 2} s, each ${lanceHit(TWIN_CHARGE)} damage plus a ${lanceBlast(TWIN_CHARGE)}-damage blast, at any range. Drains ${TWIN_COST * 2} energy a second.`,
    facts: `automatic · any range · a ${lanceHit(TWIN_CHARGE)}-damage lance + blast every ${TWIN_TIME / 2} s · ${TWIN_COST * 2} energy/s`,
    mods: [...modsWithout('focusLens'), { id: 'overclock', name: 'Overclock', cost: 2, desc: `Fires every ${Math.round(TWIN_TIME * TWIN_FAST * 50) / 100} s instead of ${TWIN_TIME / 2}. A shot costs the same, so it drains ${TWIN_COST * 2 / TWIN_FAST} energy a second.` }],
    tags: ['ranged'],
  };

  // v: the two chambers, 0..1 full. The second starts half a cycle behind (negative = not started yet).
  build() { mount(this, 'pulseTwin'); this.v = [0, -0.5]; }

  reach() { return PULSE_RANGE; }

  step() {
    const body = this.ent.body, v = this.v, fast = this.has('overclock') ? TWIN_FAST : 1, cost = TWIN_COST * (this.has('efficient') ? EFFICIENT : 1) * coils(this) / fast;
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    if (!this.held()) { v[0] = 0; v[1] = -0.5; return; }
    for (let i = 0; i < 2; i++) {
      if (!this.drain(cost)) continue;   // out of energy: this chamber holds what it has
      v[i] += DT / (TWIN_TIME * fast);
      if (v[i] < 1) continue;
      v[i] = fast < 1 ? v[i] - 1 : 0;   // (overclocked, a chamber takes no whole number of ticks: what is over counts towards its next shot)
      const a = body.getAngle(), m = this.muzzle(a, PULSE_MUZZLE);
      const side = (i ? 0.15 : -0.15) * this.mech.scale, ox = -m.dy * side, oy = m.dx * side;
      this.kick(-m.dx * 1.2, -m.dy * 1.2);
      this.fx('shot', { w: 'pulse', x: m.x + ox, y: m.y + oy });
      if (this.sim.auth) lance(this, TWIN_CHARGE, a, m, ox, oy);
    }
  }

  charge() { return Math.max(0, this.v[0], this.v[1]); }
  ledPace() { return this.has('overclock') ? 1 / TWIN_FAST : 1; }   // (see BallLightning)
  flags() { return this.v[0] > 0 || this.v[1] > 0 ? FLAG.CHARGE : 0; }
}
