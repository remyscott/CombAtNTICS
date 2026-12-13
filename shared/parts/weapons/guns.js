// Guns: the ballistic tree. They cost no energy at all. They run on ammunition: a magazine that empties and has
// to be reloaded (R, or by itself when dry), and the loaded gun is a heavy thing to carry and to swing round.
//
// Bullets are real bodies, as in the original game: they fly, drop a little, bounce, shove what they hit, and
// hurt by how hard they hit (impulse x the round's multiplier, minus a little), so a round that has already
// bounced does next to nothing and running into fire hurts more than running from it. A spent round lies about
// for a moment and is gone. Blades and props stop them.
//
// The tree (meta.parent), from the original's gun list:
//   Gun -> SMG -> Minigun -> Vulcan
//       -> Shotgun -> Sawed-Off
//                  -> Ultra Shotgun -> Ultra Ultra Shotgun
//       -> Heavy -> Cannon -> Howitzer (high explosive)
//       -> Sniper -> Anti-Materiel Rifle
//
// One class drives them all from meta.gun:
//   kind    the gun body          round   the bullet kind        speed   muzzle velocity, m/s
//   rate    seconds between shots mag     rounds per magazine    reload  seconds
//   pellets rounds per shot       spread  fan of a multi-shot    jitter  random error per round (radians)
//   recoil  impulse on the core   len     muzzle distance from the pivot
//   alt     two barrels (twin m to each side of the aim line) that fire in turn: the gaps alternate round `rate`
//   fire, burn   incendiary rounds (see the rounds below)
//
// Variants that are more than new numbers: Railgun (railgun.js), Mortar and Akimbo below. Every gun offers the
// mods in GUN_MODS (meta.mods; a few guns leave out ones that mean nothing to them). specFor() applies the ones
// that change the numbers; the ammunition ones ride on each round (load()).
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, dualKinds, box, circle } from '../../kinds.js';
import { BTN, FLAG, GRAVITY, TICK_RATE, sec } from '../../constants.js';
import { Part, hash01 } from '../part.js';

// ---- rounds ------------------------------------------------------------------------------------------------
//
// What a build loads its gun with (its mods) rides on each round in ent.data, read where it matters:
//   ap, shieldK  armour piercing: share of the hull material's kinetic resistance it goes through (Sim.damage),
//                and how much more a deflector field pays to turn it (ShieldGen.turnRound)
//   fire, burn   share of each hit that lands as energy damage (Sim._hurt), and a burn afterwards as a share of
//                what landed (the kind's dealt() hook: ignite)
//   dmgK, tip    explosive tips: the hit's damage is scaled by dmgK and the round bursts where it lands (kind.tip)
//   bounce       ricochets left: it bounces off the arena instead of being spent (its fixture is made springy)
//   fuse         ticks after launch at which a mortar shell bursts in the air

export const QUIET = 'Quiet';   // a suppressed round's kind: the same round with no tracer and no halo

// The first thing a round hits starts its last half second.
function spend(sim, ent, _other, point) {
  if (ent.data.spent) return;
  if (sim.auth) sim.mark(ent, point.x, point.y);
  ent.data.spent = 1;
  ent.born = sim.tick; ent.ttl = sec(0.5);
  sim._timed.add(ent);
}

// A ricochet round off the arena: it bounces (its springy fixture already did that in the solver) and goes on as
// an ordinary round. True when it did.
export function ricochet(sim, ent, other, point) {
  if (other || !(ent.data.bounce > 0)) return false;
  ent.data.bounce--;
  const f = ent.body.getFixtureList();
  f.setRestitution(ent.kind.restitution); f.setFriction(ent.kind.friction);
  if (sim.auth) sim.mark(ent, point.x, point.y);
  return true;
}

// What an ordinary round does on touching something: a ricochet bounces, an explosive tip bursts, and the round
// is spent.
export function strike(sim, ent, other, point) {
  if (ent.data.spent || ricochet(sim, ent, other, point)) return;
  const tip = ent.data.tip && ent.kind.tip;
  if (tip) sim.explode(point.x, point.y, tip[0] * ent.scale, tip[1] * ent.scale, tip[2] * ent.scale, ent.owner);
  spend(sim, ent, other, point);
}

// Burning: a server-only marker that rides on a mech's core and burns it, a pulse every BURN_EVERY ticks, until
// what it holds is spent over BURN_SECONDS. A new burn on a burning mech adds to it and starts the time again.
const BURN_SECONDS = 2, BURN_EVERY = 10;
const burning = new WeakMap();   // sim -> Map(pid -> burn ent)
defineKind('burn', {
  interp: true, predict: false, fx: true, fixedShape: true, mask: 0, sensor: true, gravityScale: 0, density: 0.1, dmg: 0,
  ttl: BURN_SECONDS,
  shapes: [circle(0.07)],
  finish: { metal: 'copper', detail: 'plain', rust: 0 },
  glow: { color: 0xff6a1a, radius: 1.5, intensity: 1.4, light: false },
  tick(sim, ent) {
    const d = ent.data, mech = sim.mechs.get(d.pid);
    if (!mech || !mech.alive || mech.core.gone) { sim.despawn(ent); return; }
    const core = mech.core.body;
    ent.body.setTransform(core.getPosition(), 0);
    ent.body.setLinearVelocity(core.getLinearVelocity());
    const age = sim.tick - ent.born;
    if (age <= 0 || age % BURN_EVERY) return;
    const dmg = d.left / (Math.floor((ent.ttl - age) / BURN_EVERY) + 1);
    d.left -= dmg;
    if (dmg > 0.05) sim.damage(mech.core, dmg, d.by, 'energy');
  },
});
// Set `mech` burning for `amount` more damage over the next two seconds (server only).
export function ignite(sim, mech, amount, by = 0) {
  if (!sim.auth || !(amount > 0) || !mech?.alive) return;
  let map = burning.get(sim);
  if (!map) burning.set(sim, map = new Map());
  const old = map.get(mech.pid);
  if (old && !old.gone) {
    old.data.left += amount;
    if (by) old.data.by = old.owner = by;
    old.born = sim.tick;
    return;
  }
  const p = mech.core.body.getPosition();
  map.set(mech.pid, sim.spawn('burn', { x: p.x, y: p.y, owner: by, data: { pid: mech.pid, by, left: amount } }));
}
// Every round's kind hears what its hits landed (Sim._hurt): incendiary ones set the mech burning.
function scorch(sim, ent, victim, landed) {
  if (ent.data.burn && victim.mech) ignite(sim, victim.mech, landed * ent.data.burn, sim.creditOf(ent));
}

// `tracer` and `glow` are for the eye only: the streak a round trails (length in seconds of flight, width in m)
// and the halo round it. `tip`: [radius, damage, impulse] of the burst an explosive tip makes. Each round also
// gets a suppressed twin (name + QUIET) that shows neither.
export function round(name, { w, h, density, dmg, min, ttl = 2.2, objectDmg = 1, hit = strike, tracer = {}, tip = null, ...extra }) {
  const tw = Math.max(0.07, h * 0.8);
  const def = {
    cat: 'proj', predict: false, bullet: true, gravityScale: 0.3, density, friction: 0.3, restitution: 0.15, ttl, objectDmg,
    linearDamping: 0.05,
    shapes: [box(w / 2, h / 2, 0, 0, 0, { dmg, min })],
    finish: { metal: 'brass', detail: 'plain', rust: 0 },
    hit, dealt: scorch, tip,
    ...extra,
  };
  defineKind(name, {
    tracer: { t: 0.035, w: tw, color: 0xffc860, ...tracer },
    // Only the big rounds carry a halo (never a light of their own): the tracer is what shows the small ones.
    ...(h >= 0.18 ? { glow: { color: tracer.color ?? 0xffb040, radius: 0.5 + tw * 3, light: false, intensity: 0.9 } } : {}),
    ...def,
  });
  defineKind(name + QUIET, def);
}
// Mass = w x h x density; a hit's impulse is about mass x closing speed. A deflector field pays by that impulse
// alone, so a round's damage should come from its mass and speed more than its multiplier. 120 m/s is as fast as
// anything goes (planck moves a body at most 2 m a step).
round('bullet', { w: 0.22, h: 0.1, density: 1.5, dmg: 5.5, min: 1.5, tip: [1.2, 6, 1.5] });            // 33 g
round('bulletSmall', { w: 0.16, h: 0.08, density: 1.5, dmg: 5, min: 1.3, ttl: 1.4, tip: [1, 3, 0.8] });   // 19 g
round('pellet', { w: 0.11, h: 0.09, density: 1.6, dmg: 8, min: 1, ttl: 1.2 });   // 16 g
round('pelletShort', { w: 0.11, h: 0.09, density: 1.6, dmg: 8, min: 1, ttl: 0.2 });   // 16 g; gone in a fifth of a second
round('slug', { w: 0.34, h: 0.18, density: 2, dmg: 4.2, min: 2.5, ttl: 3, tip: [1.6, 12, 3] });       // 122 g
round('shell', { w: 0.62, h: 0.42, density: 2.2, dmg: 5.5, min: 4, ttl: 4, objectDmg: 2.5, tip: [2.4, 40, 8] });   // 570 g
round('sniperRound', { w: 0.34, h: 0.1, density: 2.35, dmg: 8.2, min: 3, ttl: 2.5, tracer: { t: 0.06, w: 0.1, color: 0xbfe8ff }, tip: [1.4, 42, 2] });   // 80 g

round('amrRound', { w: 0.46, h: 0.14, density: 2.55, dmg: 8.3, min: 3, ttl: 2.5, objectDmg: 3, tracer: { t: 0.07, w: 0.14, color: 0xbfe8ff }, tip: [1.8, 80, 4] });   // 164 g
// Dragon's Breath: a burning pellet that sheds its speed within a few metres.
round('emberPellet', { w: 0.11, h: 0.09, density: 1.6, dmg: 9, min: 1, ttl: 0.45, linearDamping: 2.2, tracer: { t: 0.07, w: 0.12, color: 0xff7a1a } });   // 16 g

// High explosive: no impact damage to speak of; it bursts on the first thing it touches (a ricochet round skips
// off the arena once first).
function burst(r, dmg, impulse) {
  return (sim, ent, other, point) => {
    if (ricochet(sim, ent, other, point)) return;
    if (sim.auth) sim.mark(ent, point.x, point.y);
    sim.explode(point.x, point.y, r, dmg, impulse, ent.owner);
    sim.despawn(ent);
  };
}
round('heShell', { w: 0.62, h: 0.42, density: 1.6, dmg: 0.5, min: 4, ttl: 4, hit: burst(4.5, 100, 14) });
// Mortar: a lighter HE shell lobbed on a full arc (whole gravity, no drag). It bursts on what it touches, or in
// the air when its fuse (data.fuse, ticks after launch, set from the aim) runs out.
export const MORTAR_BLAST = [4.5, 90, 10];   // radius, damage, impulse
const mortarBurst = burst(...MORTAR_BLAST);
round('mortarShell', {
  w: 0.46, h: 0.3, density: 1.6, dmg: 0.5, min: 4, ttl: 4, gravityScale: 1, linearDamping: 0, hit: mortarBurst,
  tick(sim, ent) {
    if (ent.data.fuse != null && sim.tick - ent.born >= ent.data.fuse) mortarBurst(sim, ent, ent, ent.body.getPosition());
  },
});

// ---- gun bodies --------------------------------------------------------------------------------------------

// A barrel along +x from just outside the core, a receiver behind it and a magazine under it. `mass` is what
// the loaded gun weighs; most of it sits in the magazine.
// `twin`: two of them side by side, `twin` m either side of the aim line (Akimbo).
function gunKind(name, { len, thick, mag = [0.13, 0.2], mass, metal = 'dark', twin = 0 }) {
  const x0 = 0.5, barrel = len - x0, ys = twin ? [-twin, twin] : [0];
  const area = ys.length * (barrel * thick + 0.3 * (thick + 0.12) + 4 * mag[0] * mag[1]);
  defineKind(name, {
    cat: 'part', noProj: true, density: mass / area, friction: 0.1, angularDamping: 2, dmg: 0,
    shapes: ys.flatMap((y) => [
      box(barrel / 2, thick / 2, x0 + barrel / 2, y),
      box(0.15, thick / 2 + 0.06, x0 + 0.15, y),
      box(mag[0], mag[1], x0 + 0.22, y + thick / 2 + mag[1], 0, { finish: { metal: 'brass', detail: 'plain' } }),
    ]),
    finish: { metal, detail: 'plain', rust: 0.1 },
  });
  dualKinds(name);
}
gunKind('gun', { len: 1.25, thick: 0.18, mass: 0.35 });
gunKind('smg', { len: 1.2, thick: 0.2, mag: [0.1, 0.3], mass: 0.5 });
gunKind('minigun', { len: 1.9, thick: 0.34, mag: [0.3, 0.3], mass: 1.3 });
gunKind('shotgun', { len: 1.5, thick: 0.24, mag: [0.2, 0.1], mass: 0.6 });
gunKind('sawedOff', { len: 1.05, thick: 0.28, mag: [0.14, 0.1], mass: 0.45 });
gunKind('heavy', { len: 1.8, thick: 0.3, mag: [0.2, 0.22], mass: 0.9 });
gunKind('cannon', { len: 2.4, thick: 0.56, mag: [0.3, 0.2], mass: 1.8, metal: 'iron' });
gunKind('ultraShotgun', { len: 1.6, thick: 0.34, mag: [0.24, 0.1], mass: 0.9 });
gunKind('ultraUltraShotgun', { len: 1.7, thick: 0.5, mag: [0.3, 0.1], mass: 1.4, metal: 'iron' });
gunKind('vulcan', { len: 2.1, thick: 0.44, mag: [0.34, 0.14], mass: 1.8 });
gunKind('howitzer', { len: 2.5, thick: 0.66, mag: [0.3, 0.12], mass: 2.2, metal: 'iron' });
gunKind('amr', { len: 3, thick: 0.18, mag: [0.14, 0.12], mass: 1 });
gunKind('sniper', { len: 2.6, thick: 0.14, mag: [0.12, 0.16], mass: 0.7 });
gunKind('akimbo', { len: 1.15, thick: 0.15, mag: [0.08, 0.26], mass: 0.9, twin: 0.13 });
gunKind('mortar', { len: 1.7, thick: 0.42, mag: [0.22, 0.12], mass: 1.6, metal: 'iron' });

const info = (g) => `${g.pellets > 1 ? `${g.pellets} × ` : ''}${g.mag} rounds · ${g.reload} s reload`;

// ---- mods ----------------------------------------------------------------------------------------------------

const EXT_MAG = 1.5, FAST_RELOAD = 2 / 3;
// Belt Feed: never reloads, but spins up for BELT_SPIN ticks before the first round after a pause (and spins down
// as fast while the trigger is off). With no reloads to pay for, a belt cycles no faster than BELT_SUSTAIN times
// the sustained rate the magazine gives (rounds over the time to fire them and reload): about a quarter more fire
// over time, and no pauses. (Without the cap a belt-fed sawed-off would fire its twenty-two pellets three times
// a second forever.)
export const BELT_SPIN = sec(0.35), BELT_SUSTAIN = 1.25;
export const AP = 0.5, AP_SHIELD = 1.6;           // AP Rounds: share of armour's kinetic resistance ignored; shield cost x
export const FIRE_SHARE = 0.35, FIRE_BURN = 0.25; // Incendiary: share of a hit landing as energy; burn as a share of what landed
export const TIP_DIRECT = 0.6;                    // Explosive Tips: share of the direct hit kept (the burst is the rest)
export const RICOCHET_E = 0.8;                    // Ricochet: restitution of the first bounce off the arena
export const RECOIL_BOOST = 3;
export const QUIET_SPEED = 0.92;                  // Suppressor: muzzle velocity kept

const MOD = {
  extMag: { id: 'extMag', name: 'Extended Magazine', cost: 1, desc: 'Half as many rounds again in every magazine.' },
  fastReload: { id: 'fastReload', name: 'Fast Reload', cost: 1, desc: 'Reloads in two thirds of the time.' },
  beltFed: { id: 'beltFed', name: 'Belt Feed', cost: 2, excludes: ['extMag', 'fastReload'],
    desc: 'One long belt: it never reloads. The feed takes a third of a second to spin up before the first round after a pause, and cycles about a quarter faster than a magazine keeps up over time, no faster.' },
  apRounds: { id: 'apRounds', name: 'AP Rounds', cost: 1,
    desc: 'Hardened cores: armour stops only half of what it would (tungsten, titanium and silicone hulls take more), and a deflector field pays 60% more to turn one.' },
  incendiary: { id: 'incendiary', name: 'Incendiary Rounds', cost: 2, excludes: ['apRounds'],
    desc: 'A third of every hit lands as heat (energy damage), and what lands sets the hull burning for a quarter as much again over two seconds.' },
  ricochet: { id: 'ricochet', name: 'Ricochet Rounds', cost: 1, desc: 'Springy jackets: a round that hits the arena bounces off it once, still fast, instead of being spent.' },
  explosiveTips: { id: 'explosiveTips', name: 'Explosive Tips', cost: 2, excludes: ['ricochet'],
    desc: 'Each round bursts where it lands: a small blast round the impact (it reaches behind cover), for less direct damage.' },
  recoilBooster: { id: 'recoilBooster', name: 'Recoil Booster', cost: 1, desc: 'Three times the kick on you, same damage. Aim at the floor and fire to jump; aim behind you to fly.' },
  suppressor: { id: 'suppressor', name: 'Suppressor', cost: 1, desc: 'Nobody else sees the muzzle flash, hears the shot or sees a tracer. Rounds leave a little slower.' },
};
const mods = (...ids) => ids.map((id) => MOD[id]);
export const GUN_MODS = mods('extMag', 'fastReload', 'beltFed', 'apRounds', 'incendiary', 'ricochet', 'explosiveTips', 'recoilBooster', 'suppressor');
// Shotguns: no explosive tips (forty bursts a shell). One-round guns: no extended magazine (half a round more is a
// second round: twice the gun). HE shells: neither, and nothing that only changes a round's impact (they do no
// impact damage).
export const SHOTGUN_MODS = GUN_MODS.filter((m) => m.id !== 'explosiveTips');
export const SINGLE_MODS = GUN_MODS.filter((m) => m.id !== 'extMag');
export const HE_MODS = mods('fastReload', 'beltFed', 'ricochet', 'recoilBooster', 'suppressor');

// ---- the part ----------------------------------------------------------------------------------------------

export class Gun extends Part {
  static meta = {
    id: 'gun', slot: 'weapon', class: 'ballistic', name: 'Gun', range: 18, cost: 1,
    desc: 'A plain sidearm. No energy, eight rounds, a real bullet every third of a second.',
    tags: ['ranged'],
    gun: { kind: 'gun', round: 'bullet', speed: 62, rate: 0.3, mag: 8, reload: 1.3, pellets: 1, spread: 0, jitter: 0.012, recoil: 1, len: 1.3 },
    mods: GUN_MODS,
  };

  // The spec this gun fires to: its meta.gun, changed by the mods fitted.
  static specFor(meta, has) {
    const g = { ...meta.gun };
    if (has('extMag')) g.mag = Math.round(g.mag * EXT_MAG);
    if (has('fastReload')) g.reload *= FAST_RELOAD;
    // (a magazine's cycle: the reload starts as the last round leaves, so mag - 1 gaps and a reload a magazine)
    if (has('beltFed')) { g.belt = true; g.rate = Math.max(g.rate, ((g.mag - 1) * g.rate + g.reload) / g.mag / BELT_SUSTAIN); }
    if (has('recoilBooster')) g.recoil *= RECOIL_BOOST;
    if (has('suppressor')) g.speed *= QUIET_SPEED;
    return g;
  }

  build() {
    const p = this.core.getPosition(), g = this.gun = this.constructor.specFor(this.meta, (id) => this.has(id));
    this.ent = this.spawn(this.dualKind(g.kind), { x: p.x, y: p.y, angle: this.index ? Math.PI : 0 });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    // Heavier guns get proportionally stronger aiming motors, so they all track; they just carry more swing.
    this.aimK = Math.max(1, this.ent.body.getInertia() / 0.35);
    // [ticks to the next shot, rounds left, reload ticks left, shots fired (for spread), belt spin-up / charge ticks]
    this.v = [0, g.mag, 0, 0, 0];
  }

  // Where the barrel should point.
  aimFor(body) { return this.holdAngle(body); }

  step() {
    const body = this.ent.body, v = this.v, g = this.gun, k = this.aimK;
    this.trackAngle(body, this.aimFor(body), 40 * k, 3 * k, 30 * k);
    if (v[0] > 0) v[0]--;
    if (v[2] > 0) {
      if (--v[2] === 0) { v[1] = g.mag; this.fx('reloaded', { w: this.meta.id }); }
      return;
    }
    if (!g.belt && (v[1] <= 0 || (this.justDown(BTN.RELOAD) && v[1] < g.mag))) {
      v[2] = sec(g.reload); v[4] = 0;
      this.fx('reload', { w: this.meta.id });
      return;
    }
    if (this.ready()) this.fire();
  }

  // Whether a shot goes this tick. A belt spins up while the trigger is held and down while it is not.
  ready() {
    const v = this.v;
    if (this.gun.belt) {
      v[4] = this.held() ? Math.min(BELT_SPIN, v[4] + 1) : Math.max(0, v[4] - 1);
      if (v[4] < BELT_SPIN) return false;
    }
    return this.held() && v[0] <= 0;
  }

  // Ticks until the next shot. Two barrels firing in turn split the gun's rate between them, a tick each way.
  cycle() {
    const g = this.gun;
    if (!g.alt) return sec(g.rate);
    const t = g.rate * TICK_RATE;
    return this.v[3] & 1 ? Math.ceil(t) : Math.floor(t);
  }

  fire() {
    const body = this.ent.body, v = this.v, g = this.gun;
    v[0] = this.cycle(); if (!g.belt) v[1]--; v[3] = (v[3] + 1) % 4096;
    const a0 = body.getAngle(), m = this.muzzle(a0, g.len), cv = this.core.getLinearVelocity();
    if (g.twin) { const s = (v[3] & 1 ? 1 : -1) * g.twin * this.mech.scale; m.x -= m.dy * s; m.y += m.dx * s; }
    for (let i = 0; i < g.pellets; i++) {
      // Even fan across the spread, plus each round's own error. Rolled from the shot count so the server and
      // the shooter's own prediction agree on where every round goes.
      const fan = g.pellets > 1 ? (i / (g.pellets - 1) - 0.5) * g.spread : 0;
      const a = a0 + fan + (hash01(v[3] * 37 + i, this.pid) - 0.5) * 2 * g.jitter;
      const sp = g.speed * (g.pellets > 1 ? 0.9 + 0.2 * hash01(v[3] * 53 + i, this.pid + 7) : 1);
      this.launch({ x: m.x, y: m.y, angle: a, vx: Math.cos(a) * sp + cv.x, vy: Math.sin(a) * sp + cv.y });
    }
    this.kick(-m.dx * g.recoil, -m.dy * g.recoil);
    // A suppressed shot is not shown or heard by anyone but its shooter (public/js/scene.js, main.js).
    this.fx('shot', this.has('suppressor') ? { w: this.meta.id, x: m.x, y: m.y, quiet: 1 } : { w: this.meta.id, x: m.x, y: m.y });
  }

  // One round out of the barrel, loaded with what the build's mods put in it (server only: null in prediction).
  launch(o, data = {}) {
    const g = this.gun;
    if (this.has('apRounds')) { data.ap = AP; data.shieldK = AP_SHIELD; }
    if (g.fire) { data.fire = g.fire; data.burn = g.burn; }
    if (this.has('incendiary')) { data.fire = Math.max(data.fire || 0, FIRE_SHARE); data.burn = Math.max(data.burn || 0, FIRE_BURN); }
    if (this.has('explosiveTips')) { data.dmgK = TIP_DIRECT; data.tip = 1; }
    if (this.has('ricochet')) data.bounce = 1;
    const ent = this.shoot(this.has('suppressor') ? g.round + QUIET : g.round, { ...o, data });
    // A ricochet round is springy and slick until its bounce.
    if (ent && data.bounce) { const f = ent.body.getFixtureList(); f.setRestitution(RICOCHET_E); f.setFriction(0); }
    return ent;
  }

  flags() { return this.v[2] > 0 ? FLAG.RELOAD : 0; }
  cooldown() { return this.gun.rate >= 0.3 ? this.v[0] / sec(this.gun.rate) : 0; }
  ammo() { const g = this.gun; return { n: this.v[1], max: g.mag, reload: this.v[2] > 0 ? 1 - this.v[2] / sec(g.reload) : 0 }; }
}
Gun.meta.facts = info(Gun.meta.gun);

export const variant = (id, parent, cost, name, desc, gun, extra = {}, Base = Gun) => {
  const g = { ...Gun.meta.gun, ...gun };
  return class extends Base { static meta = { ...Gun.meta, id, parent, cost, name, desc, gun: g, facts: info(g), ...extra }; };
};

export const Smg = variant('smg', 'gun', 2, 'SMG',
  'Twelve small rounds a second from a thirty-round stick. Sprays; best up close.',
  { kind: 'smg', round: 'bulletSmall', speed: 56, rate: 0.083, mag: 30, reload: 1.7, jitter: 0.055, recoil: 0.45, len: 1.25 }, { range: 13 });

export const Minigun = variant('minigun', 'smg', 3, 'Minigun',
  'Twenty rounds a second, a hundred and fifty in the drum, and it weighs like it. A wall of lead with a long reload.',
  { kind: 'minigun', round: 'bulletSmall', speed: 60, rate: 0.05, mag: 150, reload: 3.4, jitter: 0.05, recoil: 0.5, len: 1.95 }, { range: 15, tags: ['ranged', 'heavy'] });

export const Shotgun = variant('shotgun', 'gun', 2, 'Shotgun',
  'Eight pellets in a tight fan. Brutal at arm\'s length, a tickle across the room. Four shells.',
  { kind: 'shotgun', round: 'pellet', speed: 54, rate: 0.85, mag: 4, reload: 2.1, pellets: 8, spread: Math.PI / 9, jitter: 0.03, recoil: 5.7, len: 1.55 }, { range: 8, mods: SHOTGUN_MODS });

export const SawedOff = variant('sawedOff', 'shotgun', 2, 'Sawed-Off',
  'Both barrels, twenty-two hot pellets each, across a quarter turn. They hit hard and die within a few strides. Two shots, then a reload. The kick throws you back.',
  { kind: 'sawedOff', round: 'pelletShort', speed: 72, rate: 0.3, mag: 2, reload: 1.9, pellets: 22, spread: Math.PI / 3.2, jitter: 0.05, recoil: 12.7, len: 1.1 }, { range: 5, mods: SHOTGUN_MODS });

export const Heavy = variant('heavy', 'gun', 2, 'Heavy',
  'A slow gun throwing slugs four times a bullet\'s weight. Each one shoves what it hits. Five rounds.',
  { kind: 'heavy', round: 'slug', speed: 50, rate: 0.5, mag: 5, reload: 2.3, jitter: 0.008, recoil: 6, len: 1.85 }, { range: 20, tags: ['ranged', 'heavy'], scope: true });

export const Cannon = variant('cannon', 'heavy', 3, 'Cannon',
  'One shell the size of your head. It breaks crates, throws mechs across the arena, and throws you the other way.',
  { kind: 'cannon', round: 'shell', speed: 40, rate: 0.6, mag: 1, reload: 1.3, jitter: 0.004, recoil: 21, len: 2.5 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, mods: SINGLE_MODS });

export const Sniper = variant('sniper', 'gun', 2, 'Sniper',
  'A long barrel and a very fast round that hits five times as hard as a bullet. Three shots, one a second.',
  { kind: 'sniper', round: 'sniperRound', speed: 120, rate: 1.25, mag: 4, reload: 2.2, jitter: 0, recoil: 4.9, len: 2.7 }, { range: 30, scope: true });

// ---- the top of each branch ------------------------------------------------------------------------------------

export const Vulcan = variant('vulcan', 'minigun', 3, 'Vulcan',
  'Fifteen full-size rounds a second out of a two-hundred-and-forty-round drum. Nothing in front of it stays standing; neither do you if you try to turn quickly.',
  { kind: 'vulcan', round: 'bullet', speed: 66, rate: 0.067, mag: 240, reload: 4.5, jitter: 0.06, recoil: 0.3, len: 2.15 }, { range: 15, tags: ['ranged', 'heavy'] });

export const UltraShotgun = variant('ultraShotgun', 'shotgun', 3, 'Ultra Shotgun',
  'Eighteen pellets a shell and six shells, twice a second. It clears a corridor.',
  { kind: 'ultraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 6, reload: 2.2, pellets: 18, spread: Math.PI / 7, jitter: 0.03, recoil: 13, len: 1.65 }, { range: 9, tags: ['ranged', 'heavy'], mods: SHOTGUN_MODS });

export const UltraUltraShotgun = variant('ultraUltraShotgun', 'ultraShotgun', 3, 'Ultra Ultra Shotgun',
  'Forty pellets a shell. A wall of lead leaves the barrel and you leave the other way.',
  { kind: 'ultraUltraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 5, reload: 2.4, pellets: 40, spread: Math.PI / 5, jitter: 0.04, recoil: 26.7, len: 1.75 }, { range: 9, tags: ['ranged', 'heavy'], mods: SHOTGUN_MODS });

export const Howitzer = variant('howitzer', 'cannon', 3, 'Howitzer',
  'A high-explosive shell: it bursts on the first thing it touches and takes four and a half metres of arena with it. Mind where you stand.',
  { kind: 'howitzer', round: 'heShell', speed: 36, rate: 0.6, mag: 1, reload: 1.4, jitter: 0.004, recoil: 22.7, len: 2.6 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, mods: HE_MODS });

export const Amr = variant('amr', 'sniper', 3, 'Anti-Materiel Rifle',
  'One enormous round at a hundred and ten metres a second. It goes through crates and most of a mech.',
  { kind: 'amr', round: 'amrRound', speed: 120, rate: 1, mag: 1, reload: 1.6, jitter: 0, recoil: 10, len: 3.1 }, { range: 32, tags: ['ranged', 'heavy'], scope: true, mods: SINGLE_MODS });

// ---- leaves ------------------------------------------------------------------------------------------------------

export const Akimbo = variant('akimbo', 'smg', 2, 'Akimbo',
  'Two SMGs on one mount, firing in turn: twenty-four rounds a second and a wider spray. The fifty-round stick is gone in two seconds.',
  { kind: 'akimbo', round: 'bulletSmall', speed: 56, rate: 0.083 / 2, alt: true, twin: 0.13, mag: 50, reload: 1.6, jitter: 0.075, recoil: 0.45, len: 1.2 }, { range: 11 });

export const DragonsBreath = variant('dragonsBreath', 'shotgun', 2, 'Dragon\'s Breath',
  'Twelve burning pellets in a wide fan. They burn out within a few metres; what they hit takes it all as heat, and burns for half as much again over two seconds.',
  { kind: 'shotgun', round: 'emberPellet', speed: 46, rate: 0.85, mag: 4, reload: 2.1, pellets: 12, spread: Math.PI / 7, jitter: 0.04, recoil: 6.4, len: 1.55, fire: 1, burn: 0.5 },
  // All of it heat: armour piercing would change nothing, and it is incendiary already.
  { range: 6, mods: SHOTGUN_MODS.filter((m) => m.id !== 'apRounds' && m.id !== 'incendiary') });

// Mortar: the barrel lifts itself to drop the shell on the cursor on a high arc, and the fuse bursts it just above
// that point; it bursts on anything it touches before. Aim at the ground behind a wall.
const MORTAR_MIN = 5;          // m: the nearest it will lob to (closer would burst on its own crew)
const MORTAR_EARLY = 0.06;     // s before the shell would come down through the aim point that it bursts

// World angle (+y down) that drops a shell leaving (x0, y0) at `speed` through (tx, ty) on the high arc, falling
// at `g`; 45 degrees towards it when it is out of reach.
export function lobAngle(x0, y0, tx, ty, speed, g = GRAVITY) {
  const dx = tx - x0, h = y0 - ty, x = Math.max(1e-3, Math.abs(dx)), v2 = speed * speed;
  const disc = v2 * v2 - g * (g * x * x + 2 * h * v2);
  const up = disc >= 0 ? Math.atan((v2 + Math.sqrt(disc)) / (g * x)) : Math.PI / 4;
  return dx < 0 ? up - Math.PI : -up;
}
// Seconds until something leaving height y0 at vertical speed vy comes down through height ty (+y down); the
// top of its arc if it never gets that high.
export function fallTime(y0, vy, ty, g = GRAVITY) {
  const disc = vy * vy + 2 * g * (ty - y0);
  return disc >= 0 ? (-vy + Math.sqrt(disc)) / g : Math.max(0, -vy / g);
}

class Lobber extends Gun {
  // The point it is dropping shells on: the cursor, no nearer than MORTAR_MIN to either side.
  target() {
    const p = this.core.getPosition(), { aimX, aimY } = this.mech.input;
    const x = Math.abs(aimX) >= MORTAR_MIN ? aimX : aimX < 0 ? -MORTAR_MIN : MORTAR_MIN;
    return { x: p.x + x, y: p.y + aimY };
  }

  aimFor() {
    const g = this.gun, t = this.target(), p = this.core.getPosition(), L = g.len * this.mech.scale;
    const a = lobAngle(p.x, p.y, t.x, t.y, g.speed);   // from the core, then again from where that puts the muzzle
    return lobAngle(p.x + Math.cos(a) * L, p.y + Math.sin(a) * L, t.x, t.y, g.speed);
  }

  launch(o, data = {}) {
    data.fuse = Math.max(sec(0.2), Math.round((fallTime(o.y, o.vy, this.target().y) - MORTAR_EARLY) * TICK_RATE));
    return super.launch(o, data);
  }
}

export const Mortar = variant('mortar', 'howitzer', 2, 'Mortar',
  'Lobs a shell on a high arc onto the cursor, over walls, and bursts it in the air just above: four and a half metres of blast from above. Three shells.',
  { kind: 'mortar', round: 'mortarShell', speed: 26, rate: 0.5, mag: 3, reload: 1.8, jitter: 0.01, recoil: 11, len: 1.75 },
  { range: 22, tags: ['ranged', 'heavy'], mods: HE_MODS }, Lobber);
