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
//                  -> Scrap Cannon (tumbling chunks of scrap, below)
//       -> Heavy -> Cannon -> Howitzer (high explosive)
//                -> Buzzsaw Launcher (ricocheting saw blades, below)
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
// Variants that are more than new numbers: Railgun (railgun.js), Akimbo, Dragon's Breath, the Scrap Cannon and the Buzzsaw Launcher below. Every gun offers the
// mods in GUN_MODS (meta.mods; a few guns leave out ones that mean nothing to them). specFor() applies the ones
// that change the numbers; the ammunition ones ride on each round (load()).
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, dualKinds, box, circle, ngon, poly, KINDS, DUAL_OFFSET } from '../../kinds.js';
import { BTN, FLAG, TICK_RATE, sec } from '../../constants.js';
import { Part, hash01 } from '../part.js';

// ---- rounds ------------------------------------------------------------------------------------------------
//
// What a build loads its gun with (its mods) rides on each round in ent.data, read where it matters:
//   ap, shieldK  armour piercing: share of the hull material's kinetic resistance it goes through (Sim.damage),
//                and how much more a deflector field pays to turn it (ShieldGen.turnRound); an AP round also goes
//                on through a crate it breaks, as the sniper's rounds (kind.pierce) do (Sim._pierce)
//   fire, burn   share of each hit that lands as energy damage (Sim._hurt), and a burn afterwards as a share of
//                what landed (the kind's dealt() hook: ignite)
//   dmgK, tip    explosive tips: the hit's damage is scaled by dmgK and the round bursts where it lands (kind.tip)
//   bounce       ricochets left: it bounces off the arena instead of being spent (its fixture is made springy)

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
// The pulses keep their own beat (data.t0) through that: fed faster than a pulse (a hose of incendiary rounds, the
// Napalm Thrower), the clock restarting must not keep the next pulse from ever coming.
const BURN_SECONDS = 2, BURN_EVERY = 10;
const burning = new WeakMap();   // sim -> Map(pid -> burn ent)
defineKind('burn', {
  elem: 'fire', interp: true, predict: false, fx: true, fixedShape: true, mask: 0, sensor: true, gravityScale: 0, density: 0.1, dmg: 0,
  ttl: BURN_SECONDS,
  shapes: [circle(0.07)],
  finish: { metal: 'copper', detail: 'plain', rust: 0 },
  tick(sim, ent) {
    const d = ent.data, mech = sim.mechs.get(d.pid);
    if (!mech || !mech.alive || mech.core.gone) { sim.despawn(ent); return; }
    const core = mech.core.body, p = core.getPosition();
    ent.body.setTransform(p, 0);
    ent.body.setLinearVelocity(core.getLinearVelocity());
    const age = sim.tick - ent.born, pulse = sim.tick > d.t0 && !((sim.tick - d.t0) % BURN_EVERY);
    if (pulse) {
      const dmg = d.left / (Math.floor((ent.ttl - age) / BURN_EVERY) + 1);
      d.left -= dmg;
      if (dmg > 0.05) sim.damage(mech.core, dmg, d.by, 'energy');
    }
    // How hard it burns, for the eye (client modfx.js draws the flames by it): damage a second still to come, on
    // every pulse and the tick after it was fed (once, however many pellets fed it that tick).
    if (pulse || d.fed) {
      d.fed = false;
      const left = Math.max(1, ent.ttl - age) / TICK_RATE;
      sim.emit({ t: 'onFire', pid: d.pid, r:Math.round((d.left / left) * 10) / 10 });
    }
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
    old.data.fed = true;
    return;
  }
  const p = mech.core.body.getPosition();
  map.set(mech.pid, sim.spawn('burn', { x: p.x, y: p.y, owner: by, data: { pid: mech.pid, by, left: amount, fed: true, t0: sim.tick } }));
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
round('sniperRound', { w: 0.34, h: 0.1, density: 2.35, dmg: 8.2, min: 3, ttl: 2.5, tracer: { t: 0.06, w: 0.1, color: 0xbfe8ff }, tip: [1.4, 42, 2], pierce: true });   // 80 g

round('amrRound', { w: 0.46, h: 0.14, density: 2.55, dmg: 8.3, min: 3, ttl: 2.5, objectDmg: 3, tracer: { t: 0.07, w: 0.14, color: 0xbfe8ff }, tip: [1.8, 80, 4], pierce: true });   // 164 g
// Dragon's Breath: a burning pellet that sheds its speed within a few metres. Wherever it lands (a mech, a blade held
// up to block it, a crate, the floor) the fire catches: every enemy mech whose core is within EMBER_CATCH_R m of it,
// in the open, is set burning for EMBER_CATCH more (both times the shot's scale). A blade stops the pellet, not the
// flames, so blocking the shot no longer puts it out. A pellet that dies in the air (its life is short) catches too.
export const EMBER_CATCH_R = 2.2, EMBER_CATCH = 2.5;
function catchFire(sim, ent, x, y) {
  if (!sim.auth || ent.data.caught) return;
  ent.data.caught = 1;
  const k = ent.scale || 1, R = EMBER_CATCH_R * k, by = sim.creditOf(ent);
  for (const mech of sim.mechs.values()) {
    if (!mech.alive || mech.pid === ent.owner || mech.core.gone) continue;
    const c = mech.core.body.getPosition();
    if (Math.hypot(c.x - x, c.y - y) > R || sim.raycast(x, y, c.x, c.y, (o) => !!o.isGround)) continue;
    ignite(sim, mech, EMBER_CATCH * k, by);
  }
}
round('emberPellet', {
  w: 0.11, h: 0.09, density: 1.6, dmg: 13, min: 1, ttl: 0.6, linearDamping: 1.8, tracer: { t: 0.07, w: 0.12, color: 0xff7a1a },
  hit(sim, ent, other, point) {
    // From the pellet's centre, not the contact point: a ray from a point on the floor would stop on the floor.
    if (!ent.data.spent && !(other == null && ent.data.bounce > 0)) { const p = ent.body.getPosition(); catchFire(sim, ent, p.x, p.y); }
    strike(sim, ent, other, point);
  },
  expire(sim, ent) { const p = ent.body.getPosition(); catchFire(sim, ent, p.x, p.y); },
});   // 16 g

// Scrap Cannon: a shell packed with junk. Each shot throws SCRAP_PIECES real bodies of three shapes (a hex bolt, a
// torn plate, a gear bit), drawn as lit scrap metal and set tumbling end over end. Every piece weighs SCRAP_MASS,
// nine pellets' worth, so it hurts by its weight rather than its speed (impulse x SCRAP_DMG, less SCRAP_MIN: about
// 20 for a piece square on at arm's length, 80 or so for a whole shot, a shotgun and a half) and throws what it hits
// back harder than any shotgun. Thick air (SCRAP_DRAG) bleeds the speed off fast: half of it gone in 0.43 s, so a
// shot does about half as much at eight metres and a tenth at fourteen.
// It falls at SCRAP_GRAVITY of a full drop, so it arcs where a pellet flies flat. Crates take SCRAP_CRATES times
// the damage: a close shot breaks even a steel one.
// A piece skips SCRAP_SKIPS times off the arena (floor, wall, ceiling) and is spent by its next touch, or at once by
// anything else it hits (a mech, a crate); spent, it drops for at most SCRAP_SPENT s and is gone. No piece outlives
// SCRAP_TTL, and a mech never has more than SCRAP_LIVE_CAP pieces out (ScrapCannon below), so holding the trigger
// cannot pile bodies up in the arena: each one is a full collider the server has to step.
export const SCRAP_PIECES = 6;
export const SCRAP_MASS = 0.15;       // kg a piece (a pellet is 16 g)
export const SCRAP_TTL = 1;           // s
export const SCRAP_SPENT = 0.25;      // s a spent piece lies about at most
export const SCRAP_DRAG = 1.6;        // linear damping, per second
export const SCRAP_GRAVITY = 0.6;     // share of full gravity (rounds fall at 0.3)
export const SCRAP_SKIPS = 1;         // bounces off the arena before a touch spends it
export const SCRAP_CRATES = 2;        // damage multiplier on crates and other props
export const SCRAP_LIVE_CAP = 2 * SCRAP_PIECES;   // pieces a mech may have out at once: two shots' worth
const SCRAP_DMG = 4.2, SCRAP_MIN = 3;
const SCRAP_BOUNCE = 0.3;             // restitution: the skip off the floor keeps about a third of the speed
// Only a faint grey streak: the tumbling metal is what shows, not a line of light.
const SCRAP_TRACER = { t: 0.025, w: 0.08, color: 0xa8a090, alpha: 0.16, core: 0xd8d2c4, coreAlpha: 0.3 };

// What a piece of scrap does on touching something: one free skip off the arena, then spent. A spent piece keeps
// what is left of its life up to SCRAP_SPENT, so it is never round longer than SCRAP_TTL from the muzzle.
function tumble(sim, ent, other, point) {
  if (ent.data.spent) return;
  if (sim.auth) sim.mark(ent, point.x, point.y);
  if (!other && ent.data.skip > 0) { ent.data.skip--; return; }
  ent.data.spent = 1;
  const left = ent.ttl - (sim.tick - ent.born);
  ent.born = sim.tick; ent.ttl = Math.max(1, Math.min(left, sec(SCRAP_SPENT)));
}

// The area of a shape (a convex polygon or a circle), to give every piece the same mass whatever its outline.
const areaOf = (s) => (s.t === 'circle' ? Math.PI * s.r * s.r
  : Math.abs(s.pts.reduce((a, [x, y], i, p) => { const [x2, y2] = p[(i + 1) % p.length]; return a + x * y2 - x2 * y; }, 0)) / 2);

// One kind of scrap piece (and its suppressed twin, as for the rounds): its shapes in body metres, density set so it
// weighs SCRAP_MASS, every shape hitting by the rounds' impulse-minus-min rule.
function scrap(name, shapes, finish) {
  const density = SCRAP_MASS / shapes.reduce((a, s) => a + areaOf(s), 0);
  const def = {
    cat: 'proj', predict: false, bullet: true, gravityScale: SCRAP_GRAVITY, density, friction: 0.4, restitution: SCRAP_BOUNCE,
    ttl: SCRAP_TTL, objectDmg: SCRAP_CRATES, linearDamping: SCRAP_DRAG, angularDamping: 0.2,
    shapes: shapes.map((s) => ({ ...s, dmg: SCRAP_DMG, min: SCRAP_MIN })),
    finish, hit: tumble, dealt: scorch,
  };
  defineKind(name, { tracer: SCRAP_TRACER, ...def });
  defineKind(name + QUIET, def);
}
// A hex bolt: a six-sided head on a short shank, 30 cm end to end.
scrap('scrapBolt', [ngon(6, 0.085, -0.15, 0), box(0.12, 0.035, 0.045, 0)], { metal: 'steel', detail: 'plain', rust: 0.35 });
// A torn plate: an uneven five-sided offcut, about 40 by 20 cm.
scrap('scrapPlate', [{ t: 'poly', pts: [[-0.19, -0.07], [0.14, -0.1], [0.2, 0.03], [0.05, 0.1], [-0.17, 0.08]] }], { metal: 'iron', detail: 'plain', rust: 0.7 });
// A gear bit: an eight-sided hub with four square teeth, 30 cm across the teeth.
scrap('scrapGear', [ngon(8, 0.1), ...[0, 1, 2, 3].map((i) => { const a = (i * Math.PI) / 2; return box(0.035, 0.03, Math.cos(a) * 0.115, Math.sin(a) * 0.115, a); })],
  { metal: 'brass', detail: 'plain', rust: 0.45 });
export const SCRAP_KINDS = ['scrapBolt', 'scrapPlate', 'scrapGear'];

// High explosive: no impact damage to speak of; it bursts on the first thing it touches (a ricochet round skips
// off the arena once first).
function burst(r, dmg, impulse) {
  return (sim, ent, other, point) => {
    if (ricochet(sim, ent, other, point)) return;
    if (sim.auth) sim.mark(ent, point.x, point.y);
    const k = ent.scale || 1;   // a bigger mech's shell, a bigger burst (Part.shoot)
    sim.explode(point.x, point.y, r * k, dmg * k, impulse * k, ent.owner);
    sim.despawn(ent);
  };
}
// The Howitzer's shell: [radius, damage, impulse] of its burst.
export const HE_BLAST = [4.5, 130, 14];
round('heShell', { w: 0.62, h: 0.42, density: 1.6, dmg: 0.5, min: 4, ttl: 4, hit: burst(...HE_BLAST) });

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
      box(mag[0], mag[1], x0 + 0.22, y + thick / 2 + mag[1], 0, { finish: { metal: 'brass', detail: 'plain', marks: 'stud' } }),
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
gunKind('scrapCannon', { len: 1.45, thick: 0.48, mag: [0.26, 0.12], mass: 1.2, metal: 'iron' });

// ---- kill-streak mastery fittings ------------------------------------------------------------------------------
//
// The top mastery tier (shared/masterylook.js) bolts gold fittings on a weapon: by default two prongs at the muzzle
// and three fins along the barrel's back, which suit a plain barrel. These are the hand-made ones for the gun bodies
// that rule does not suit (too short or too fat a barrel, two barrels, or a character worth showing), in the kind's
// frame: the barrel along +x from 0.5 m to `len`, `t` its half thickness, centred on `y`; `up` is -1 for its top side
// and +1 for its underside. For the eye only: the hitbox is the kind's own.
const rect = (x0, x1, y0, y1) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
// A swept muzzle prong, as the automatic ones (k its size).
const prong = (x, y, t, up, k) => poly([[x - 0.2 * k, y + up * (t - 0.015)], [x + 0.02 * k, y + up * (t - 0.015)], [x + 0.15 * k, y + up * (t + 0.035 * k)], [x - 0.06 * k, y + up * (t + 0.075 * k)]]);
// A long, lean one, for a rifle.
const leanProng = (x, t, up) => poly([[x - 0.34, up * (t - 0.01)], [x - 0.1, up * (t - 0.01)], [x + 0.2, up * (t + 0.055)], [x - 0.16, up * (t + 0.04)]]);
// A raked fin, w long at its root and h tall, standing from the edge at `e` (the top edge is -e).
const fin = (a, e, up, w, h) => poly([[a, up * (e - 0.015)], [a + w, up * (e - 0.015)], [a - 0.3 * w, up * (e + h)]]);
// A blunt, flat-topped block of a fin.
const lug = (a, e, up, w, h) => poly([[a, up * (e - 0.015)], [a + w, up * (e - 0.015)], [a + w - 0.05, up * (e + h)], [a - 0.02, up * (e + h)]]);
// A gold band round the barrel, `o` proud of it, its leading corners taken off.
const band = (x0, x1, t, o) => poly([[x0, -(t + o)], [x1 - o * 0.6, -(t + o)], [x1, -(t + o * 0.4)], [x1, t + o * 0.4], [x1 - o * 0.6, t + o], [x0, t + o]]);
// A telescopic sight on a rifle's back, from x0 to x1.
const scope = (x0, x1, t) => [
  rect(x0, x1, -(t + 0.13), -(t + 0.07)),
  poly([[x1 - 0.01, -(t + 0.13)], [x1 + 0.09, -(t + 0.155)], [x1 + 0.09, -(t + 0.045)], [x1 - 0.01, -(t + 0.07)]]),
  poly([[x0 - 0.08, -(t + 0.15)], [x0 + 0.01, -(t + 0.13)], [x0 + 0.01, -(t + 0.07)], [x0 - 0.08, -(t + 0.05)]]),
  rect(x0 + 0.12, x0 + 0.18, -(t + 0.08), -(t - 0.015)),
  rect(x1 - 0.18, x1 - 0.12, -(t + 0.08), -(t - 0.015)),
];

// Gives kind `name` its own fittings, and the two kinds dualKinds made from it theirs, moved as dualKinds moves the
// shapes (A DUAL_OFFSET to one side of the aim line, B mirrored to the other).
export function goldFittings(name, shapes) {
  const set = (k, f, flip) => { KINDS[k].mastery = { ...KINDS[k].mastery, fittings: shapes.map((s) => { const pts = s.pts.map(f); if (flip) pts.reverse(); return { ...s, pts }; }) }; };
  set(name, (p) => p);
  set(name + 'A', ([x, y]) => [x, y - DUAL_OFFSET]);
  set(name + 'B', ([x, y]) => [x, DUAL_OFFSET - y], true);
}

// Rotary guns: three barrel ends standing out of the muzzle, held by clamping bands (the Vulcan's three), and two fins.
for (const [name, len, t, bands] of [['minigun', 1.9, 0.17, [1.0]], ['vulcan', 2.1, 0.22, [1.0, 1.45]]]) {
  const r = 0.17 * t;
  goldFittings(name, [
    ...[-0.56 * t, 0, 0.56 * t].map((y) => rect(len - 0.03, len + 0.18, y - r, y + r)),
    band(len - 0.26, len - 0.1, t, 0.075),
    ...bands.map((x) => band(x, x + 0.14, t, 0.065)),
    fin(0.84, t, -1, 0.13, 0.11), fin(1.26, t, -1, 0.12, 0.09),
  ]);
}
// Akimbo: the prongs and fins on the outer side of each barrel, and a gold bridge tying the pair together.
{
  const len = 1.15, t = 0.075, y = 0.13;
  goldFittings('akimbo', [
    prong(len, -y, t, -1, 0.8), prong(len, y, t, 1, 0.8),
    fin(0.83, y + t, -1, 0.1, 0.075), fin(0.95, y + t, -1, 0.08, 0.055),
    fin(0.83, y + t, 1, 0.1, 0.075), fin(0.95, y + t, 1, 0.08, 0.055),
    rect(len - 0.2, len - 0.12, -y + t - 0.015, y - t + 0.015),
  ]);
}
// The Sawed-Off: too short a barrel for the rule's prongs and fins: stubby prongs and one fin on the receiver.
goldFittings('sawedOff', [prong(1.05, 0, 0.14, -1, 0.85), prong(1.05, 0, 0.14, 1, 0.85), fin(0.58, 0.2, -1, 0.16, 0.12)]);
// The big shotguns: a flared muzzle with a rim, and three fins down the barrel.
for (const [name, len, t, k] of [['ultraShotgun', 1.6, 0.17, 0.8], ['ultraUltraShotgun', 1.7, 0.25, 1]]) {
  goldFittings(name, [
    poly([[len - 0.14 * k, -(t - 0.02)], [len + 0.06 * k, -(t + 0.08 * k)], [len + 0.06 * k, t + 0.08 * k], [len - 0.14 * k, t - 0.02]]),
    rect(len + 0.03 * k, len + 0.11 * k, -(t + 0.1 * k), t + 0.1 * k),
    ...[0, 1, 2].map((i) => fin(0.86 + i * 0.2 * k, t, -1, 0.15 * k, (0.13 - 0.025 * i) * k)),
  ]);
}
// The Scrap Cannon: ragged teeth round the muzzle and a crooked plate welded on its back.
{
  const len = 1.45, t = 0.24;
  goldFittings('scrapCannon', [
    poly([[len - 0.2, -(t - 0.015)], [len - 0.05, -(t - 0.015)], [len - 0.02, -(t + 0.12)]]),
    poly([[len - 0.38, -(t - 0.015)], [len - 0.25, -(t - 0.015)], [len - 0.3, -(t + 0.08)]]),
    poly([[len - 0.18, t - 0.015], [len - 0.04, t - 0.015], [len + 0.03, t + 0.1]]),
    poly([[0.86, -(t - 0.02)], [1.06, -(t - 0.03)], [1.03, -(t + 0.07)], [0.89, -(t + 0.05)]]),
  ]);
}
// The cannons: blunt and heavy. A muzzle brake (the Howitzer's of two baffles), a band at the breech and two lugs.
for (const [name, len, t, baffles] of [['cannon', 2.4, 0.28, 1], ['howitzer', 2.5, 0.33, 2]]) {
  goldFittings(name, [
    band(len - 0.2, len + 0.07, t, 0.07),
    ...(baffles > 1 ? [band(len - 0.38, len - 0.26, t, 0.07)] : []),
    band(0.86, 1.0, t, 0.05),
    lug(1.2, t, -1, 0.24, 0.13), lug(1.6, t, -1, 0.2, 0.1),
  ]);
}
// The rifles: long and lean. The Sniper a slim brake, long prongs and a scope; the Anti-Materiel Rifle a heavy
// two-baffle brake, a longer scope and a bipod folded under its barrel.
goldFittings('sniper', [rect(2.48, 2.65, -0.095, 0.095), leanProng(2.6, 0.07, -1), leanProng(2.6, 0.07, 1), ...scope(1.0, 1.6, 0.07)]);
goldFittings('amr', [
  band(2.7, 2.8, 0.09, 0.06), band(2.88, 3.06, 0.09, 0.06), ...scope(1.0, 1.85, 0.09),
  rect(1.5, 2.25, 0.08, 0.125), rect(2.2, 2.3, 0.08, 0.16),
]);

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
  extMag: { id: 'extMag', name: 'Extended Magazine', cost: 1, desc: `Magazine size +${Math.round((EXT_MAG - 1) * 100)}%.` },
  fastReload: { id: 'fastReload', name: 'Fast Reload', cost: 1, desc: `Reload takes ${Math.round(FAST_RELOAD * 100)}% of the normal time.` },
  beltFed: { id: 'beltFed', name: 'Belt Feed', cost: 2, excludes: ['extMag', 'fastReload'],
    desc: `Never reloads. Needs ${BELT_SPIN / 60} s to spin up before the first shot, then fires ${Math.round((BELT_SUSTAIN - 1) * 100)}% faster than the magazine gun's average rate.` },
  apRounds: { id: 'apRounds', name: 'AP Rounds', cost: 1,
    desc: `Ignores ${Math.round(AP * 100)}% of hull material kinetic resistance. Shield generators pay ${Math.round((AP_SHIELD - 1) * 100)}% more energy to deflect it. Goes on through crates it breaks.` },
  incendiary: { id: 'incendiary', name: 'Incendiary Rounds', cost: 2, excludes: ['apRounds'],
    desc: `${Math.round(FIRE_SHARE * 100)}% of each hit becomes energy damage, plus a burn of ${Math.round(FIRE_BURN * 100)}% of what landed over ${BURN_SECONDS} s.` },
  ricochet: { id: 'ricochet', name: 'Ricochet Rounds', cost: 1, desc: 'Rounds bounce once off walls, floors and ceilings instead of stopping.' },
  explosiveTips: { id: 'explosiveTips', name: 'Explosive Tips', cost: 2, excludes: ['ricochet'],
    desc: `Rounds explode on impact, reaching behind cover, but direct hit damage is ${Math.round((1 - TIP_DIRECT) * 100)}% lower.` },
  recoilBooster: { id: 'recoilBooster', name: 'Recoil Booster', cost: 1, desc: `Recoil x${RECOIL_BOOST} with the same damage. Fire at the floor to jump or behind you to move forward.` },
  suppressor: { id: 'suppressor', name: 'Suppressor', cost: 1, desc: `Other players do not see or hear your shots. Muzzle velocity -${Math.round((1 - QUIET_SPEED) * 100)}%.` },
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
    desc: 'Uses ammo, not energy. 3 shots a second, 8 rounds, 1.3 s reload.',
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
  // `round`: the kind to fire, the gun's own unless a variant picks another (the Scrap Cannon's mixed pieces).
  launch(o, data = {}, round = this.gun.round) {
    const g = this.gun;
    if (this.has('apRounds')) { data.ap = AP; data.shieldK = AP_SHIELD; }
    if (g.fire) { data.fire = g.fire; data.burn = g.burn; }
    if (this.has('incendiary')) { data.fire = Math.max(data.fire || 0, FIRE_SHARE); data.burn = Math.max(data.burn || 0, FIRE_BURN); }
    if (this.has('explosiveTips')) { data.dmgK = TIP_DIRECT; data.tip = 1; }
    if (this.has('ricochet')) data.bounce = 1;
    const ent = this.shoot(this.has('suppressor') ? round + QUIET : round, { ...o, data });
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
  '12 shots a second, 30 rounds, 1.7 s reload. Inaccurate at range.',
  { kind: 'smg', round: 'bulletSmall', speed: 56, rate: 0.083, mag: 30, reload: 1.7, jitter: 0.055, recoil: 0.45, len: 1.25 }, { range: 13 });

export const Minigun = variant('minigun', 'smg', 3, 'Minigun',
  '20 shots a second, 150 rounds, 3.4 s reload. Heavy.',
  { kind: 'minigun', round: 'bulletSmall', speed: 60, rate: 0.05, mag: 150, reload: 3.4, jitter: 0.05, recoil: 0.5, len: 1.95 }, { range: 15, tags: ['ranged', 'heavy'] });

export const Shotgun = variant('shotgun', 'gun', 2, 'Shotgun',
  '8 pellets per shot, 4 shells, 2.1 s reload. Strong up close, weak at range.',
  { kind: 'shotgun', round: 'pellet', speed: 54, rate: 0.85, mag: 4, reload: 2.1, pellets: 8, spread: Math.PI / 9, jitter: 0.03, recoil: 5.7, len: 1.55 }, { range: 8, mods: SHOTGUN_MODS });

export const SawedOff = variant('sawedOff', 'shotgun', 2, 'Sawed-Off',
  '22 pellets per shot in a wide fan, 2 shots, 1.9 s reload. Pellets vanish after 0.2 s, so it only hits up close. Big recoil.',
  { kind: 'sawedOff', round: 'pelletShort', speed: 72, rate: 0.3, mag: 2, reload: 1.9, pellets: 22, spread: Math.PI / 3.2, jitter: 0.05, recoil: 12.7, len: 1.1 }, { range: 5, mods: SHOTGUN_MODS });

export const Heavy = variant('heavy', 'gun', 2, 'Heavy',
  'Heavy slugs that shove what they hit. 2 shots a second, 5 rounds, 2.3 s reload.',
  { kind: 'heavy', round: 'slug', speed: 50, rate: 0.5, mag: 5, reload: 2.3, jitter: 0.008, recoil: 6, len: 1.85 }, { range: 20, tags: ['ranged', 'heavy'], scope: true });

export const Cannon = variant('cannon', 'heavy', 3, 'Cannon',
  'One large shell per shot, 1.3 s reload. Breaks crates and knocks mechs back, with heavy recoil on you.',
  { kind: 'cannon', round: 'shell', speed: 40, rate: 0.6, mag: 1, reload: 1.3, jitter: 0.004, recoil: 21, len: 2.5 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, mods: SINGLE_MODS });

export const Sniper = variant('sniper', 'gun', 2, 'Sniper',
  'Fast 120 m/s round, almost no spread, goes on through crates it breaks. 1 shot every 1.25 s, 4 rounds, 2.2 s reload. Has a scope.',
  { kind: 'sniper', round: 'sniperRound', speed: 120, rate: 1.25, mag: 4, reload: 2.2, jitter: 0, recoil: 4.9, len: 2.7 }, { range: 30, scope: true });

// ---- the top of each branch ------------------------------------------------------------------------------------

export const Vulcan = variant('vulcan', 'minigun', 3, 'Vulcan',
  '15 full-size rounds a second, 240 rounds, 4.5 s reload. Heavy to swing.',
  { kind: 'vulcan', round: 'bullet', speed: 66, rate: 0.067, mag: 240, reload: 4.5, jitter: 0.06, recoil: 0.3, len: 2.15 }, { range: 15, tags: ['ranged', 'heavy'] });

export const UltraShotgun = variant('ultraShotgun', 'shotgun', 3, 'Ultra Shotgun',
  '18 pellets per shot, 2 shots a second, 6 shells, 2.2 s reload. Strong recoil.',
  { kind: 'ultraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 6, reload: 2.2, pellets: 18, spread: Math.PI / 7, jitter: 0.03, recoil: 13, len: 1.65 }, { range: 9, tags: ['ranged', 'heavy'], mods: SHOTGUN_MODS });

export const UltraUltraShotgun = variant('ultraUltraShotgun', 'ultraShotgun', 3, 'Ultra Ultra Shotgun',
  '40 pellets per shot, 2 shots a second, 5 shells, 2.4 s reload. Very heavy recoil.',
  { kind: 'ultraUltraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 5, reload: 2.4, pellets: 40, spread: Math.PI / 5, jitter: 0.04, recoil: 26.7, len: 1.75 }, { range: 9, tags: ['ranged', 'heavy'], mods: SHOTGUN_MODS });

export const Howitzer = variant('howitzer', 'cannon', 3, 'Howitzer',
  `One shell per shot that explodes on impact: ${HE_BLAST[1]} damage in a ${HE_BLAST[0]} m radius. 1.2 s reload. Also hurts you if close.`,
  { kind: 'howitzer', round: 'heShell', speed: 44, rate: 0.6, mag: 1, reload: 1.2, jitter: 0.004, recoil: 22.7, len: 2.6 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, mods: HE_MODS });

export const Amr = variant('amr', 'sniper', 3, 'Anti-Materiel Rifle',
  'One 120 m/s round per shot, 3 times damage to crates and props, and goes on through what it breaks. 1.6 s reload. Has a scope.',
  { kind: 'amr', round: 'amrRound', speed: 120, rate: 1, mag: 1, reload: 1.6, jitter: 0, recoil: 10, len: 3.1 }, { range: 32, tags: ['ranged', 'heavy'], scope: true, mods: SINGLE_MODS });

// ---- leaves ------------------------------------------------------------------------------------------------------

export const Akimbo = variant('akimbo', 'smg', 2, 'Akimbo',
  'Two SMGs firing in turn: 24 shots a second, 50 rounds, 1.6 s reload. Wider spread.',
  { kind: 'akimbo', round: 'bulletSmall', speed: 56, rate: 0.083 / 2, alt: true, twin: 0.13, mag: 50, reload: 1.6, jitter: 0.075, recoil: 0.45, len: 1.2 }, { range: 11 });

export const DragonsBreath = variant('dragonsBreath', 'shotgun', 2, 'Dragon\'s Breath',
  `14 burning pellets per shot, 4 shells, 1.8 s reload. All damage is energy damage, plus a burn of 80% over 2 s. Where a pellet lands the fire catches: enemies within ${EMBER_CATCH_R} m start burning too, even if a blade blocked it. Short range.`,
  { kind: 'shotgun', round: 'emberPellet', speed: 46, rate: 0.75, mag: 4, reload: 1.8, pellets: 14, spread: Math.PI / 7, jitter: 0.04, recoil: 6.4, len: 1.55, fire: 1, burn: 0.8 },
  // All of it heat: armour piercing would change nothing, and it is incendiary already.
  { range: 7, mods: SHOTGUN_MODS.filter((m) => m.id !== 'apRounds' && m.id !== 'incendiary') });

// Scrap Cannon: a shotgun shell of junk (the scrap kinds above). Each shot throws SCRAP_PIECES pieces in an 18 degree
// fan, bolt, plate and gear in turn, each spun SCRAP_SPIN_MIN to SCRAP_SPIN_MAX rad/s one way or the other so it
// tumbles. A mech's oldest piece is cleared away when a new one would put more than SCRAP_LIVE_CAP in the arena.
const SCRAP_SPIN_MIN = 12, SCRAP_SPIN_MAX = 30;
const liveScrap = new WeakMap();   // mech -> its pieces in the arena, oldest first (server only)
class ScrapGun extends Gun {
  build() { super.build(); this.pieces = 0; }

  launch(o, data = {}) {
    const n = this.pieces, sim = this.sim;
    this.pieces = (n + 1) % 4096;
    const h = hash01(n * 29 + 3, this.pid + 11), spin = SCRAP_SPIN_MIN + (SCRAP_SPIN_MAX - SCRAP_SPIN_MIN) * Math.abs(h * 2 - 1);
    data.skip = SCRAP_SKIPS;
    let live = null;
    if (sim.auth) {
      live = liveScrap.get(this.mech);
      if (!live) liveScrap.set(this.mech, live = []);
      for (let i = live.length - 1; i >= 0; i--) if (live[i].gone) live.splice(i, 1);
      while (live.length >= SCRAP_LIVE_CAP) sim.despawn(live.shift());
    }
    const ent = super.launch({ ...o, w: h < 0.5 ? -spin : spin }, data, SCRAP_KINDS[n % SCRAP_KINDS.length]);
    if (ent) live.push(ent);
    return ent;
  }
}

export const ScrapCannon = variant('scrapCannon', 'shotgun', 3, 'Scrap Cannon',
  `${SCRAP_PIECES} heavy chunks of tumbling scrap per shot, 4 shells, 2.4 s reload. Big knockback and ${SCRAP_CRATES} times damage to crates. Short range: the scrap slows fast, drops, skips once off walls and floors, and is gone within ${SCRAP_TTL} s.`,
  { kind: 'scrapCannon', round: SCRAP_KINDS[0], speed: 34, rate: 0.8, mag: 4, reload: 2.4, pellets: SCRAP_PIECES, spread: Math.PI / 10, jitter: 0.05, recoil: 16, len: 1.5 },
  // Ricochet would mean nothing new (every piece skips once already); the shell's explosive tips are off as on any shotgun.
  { range: 7, mods: SHOTGUN_MODS.filter((m) => m.id !== 'ricochet') }, ScrapGun);

// Buzzsaw Launcher: throws spinning saw blades that ricochet. A blade flies flat and fast, skips off the arena up to
// SAW_BOUNCES times keeping its pace (so it can be banked round corners and off ceilings), and goes through what it
// hurts rather than stopping: every mech or prop it touches takes SAW_DMG and the blade bounces on, up to SAW_HITS
// hits, the same thing at most once every SAW_REHIT s. A blade held up stops it dead. Damage and size scale with the shot.
export const SAW_BOUNCES = 3, SAW_HITS = 3, SAW_DMG = 40, SAW_SPEED = 34, SAW_SPIN = 45;
const SAW_REHIT = sec(0.3), SAW_R = 0.3;
function sawHit(sim, ent, other, point) {
  const d = ent.data;
  if (d.spent) return;
  const done = () => { d.spent = 1; if (sim.auth) sim.mark(ent, point.x, point.y); sim.despawn(ent); };
  // Keep it flying at full pace whatever the bounce did (a spinning disc would trade its speed for spin).
  const keepPace = () => {
    const v = ent.body.getLinearVelocity(), s = v.length(), want = d.speed || SAW_SPEED;
    if (s > 1) ent.body.setLinearVelocity(Vec2(v.x * want / s, v.y * want / s));
  };
  if (!other) {
    // One wall touch can start two contacts: count the bounce once a tick.
    if (d.lastBounce !== sim.tick) { d.lastBounce = sim.tick; d.bounces = (d.bounces || 0) + 1; }
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xffd9a0 });
    if (d.bounces > SAW_BOUNCES) { done(); return; }
    keepPace();
    return;
  }
  // A blade (a mech's part that is not its core) parries it.
  if (other.mech && !other.kind.vital) { sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xd8f0ff }); done(); return; }
  const key = other.mech ? -other.mech.pid : other.id, last = (d.hit ||= {})[key];
  if (last != null && sim.tick - last < SAW_REHIT) return;
  d.hit[key] = sim.tick;
  sim.damage(other, SAW_DMG * (ent.scale || 1), ent.owner, 'kinetic', point.x, point.y);
  sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xffd9a0 });
  if ((d.hits = (d.hits || 0) + 1) >= SAW_HITS) { done(); return; }
  keepPace();
}
{
  // A toothed disc: a twelve-sided plate with eight teeth round it, steel with a blade's edge.
  const teeth = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const a = (i * Math.PI) / 4; return box(0.05, 0.04, Math.cos(a) * (SAW_R - 0.02), Math.sin(a) * (SAW_R - 0.02), a); });
  const def = {
    cat: 'proj', predict: false, bullet: true, gravityScale: 0.1, density: 0.5, friction: 0, restitution: 1, linearDamping: 0, angularDamping: 0,
    ttl: 2.6, shapes: [ngon(12, SAW_R - 0.05), ...teeth],
    finish: { metal: 'steel', detail: 'blade', rust: 0 }, hit: sawHit,
  };
  defineKind('sawBlade', { glow: { color: 0xffd9a0, radius: 1, intensity: 0.5, light: false }, ...def });
  defineKind('sawBlade' + QUIET, def);
}
gunKind('buzzsaw', { len: 1.35, thick: 0.44, mag: [0.32, 0.08], mass: 0.8 });
// Its top tier: a row of saw teeth down the barrel's back and two under its muzzle (too short a barrel for the rule's).
goldFittings('buzzsaw', [
  ...[0, 1, 2, 3].map((i) => poly([[0.84 + i * 0.12, -0.205], [0.96 + i * 0.12, -0.205], [0.96 + i * 0.12, -0.3]])),
  ...[0, 1].map((i) => poly([[1.08 + i * 0.12, 0.205], [1.2 + i * 0.12, 0.205], [1.2 + i * 0.12, 0.29]])),
]);

class SawGun extends Gun {
  // Every blade spins up out of the barrel, and remembers the pace to keep.
  launch(o, data = {}) {
    data.speed = this.gun.speed;
    return super.launch({ ...o, w: (this.index ? -1 : 1) * SAW_SPIN }, data);
  }
}

export const BuzzsawLauncher = variant('buzzsaw', 'heavy', 2, 'Buzzsaw Launcher',
  `Fires spinning saw blades: ${SAW_DMG} damage a hit. A blade ricochets off walls, floors and ceilings up to ${SAW_BOUNCES} times at full speed and cuts on through what it hits, up to ${SAW_HITS} hits. Blades held up stop it. 2.5 shots a second, 5 blades, 1.8 s reload.`,
  { kind: 'buzzsaw', round: 'sawBlade', speed: SAW_SPEED, rate: 0.4, mag: 5, reload: 1.8, jitter: 0.01, recoil: 2.5, len: 1.4 },
  // It bounces already, cuts rather than strikes, and carries no charge: only the magazine, feed, recoil and suppressor mods.
  { range: 16, mods: mods('extMag', 'fastReload', 'beltFed', 'recoilBooster', 'suppressor') }, SawGun);

// Napalm Thrower: a liquid flamethrower. It hoses a stream of burning jelly that arcs under gravity (it falls at
// NAPALM_GRAVITY of a full drop) and slows in the air, so it is lobbed over cover and walked onto a target rather than
// aimed like a gun. A glob that hits a mech's hull lands NAPALM_DMG energy damage and sets it burning for NAPALM_BURN
// more (both times the shot's scale); a blade held up catches it. A glob that touches the arena (floor, wall,
// ceiling) sticks and burns there as a pool for POOL_TTL s: every enemy mech whose core is within POOL_R m of it, in
// the open, is set burning for POOL_BURN more each POOL_EVERY ticks. A glob landing within POOL_MERGE m of one of the
// shooter's own pools feeds that pool instead (it burns afresh, a little wider, up to POOL_GROW_MAX), and a mech never
// has more than POOL_CAP pools burning (the oldest goes out), so the arena never fills with bodies.
export const NAPALM_DMG = 2, NAPALM_BURN = 1.6, NAPALM_GRAVITY = 0.75, NAPALM_SPEED = 24;
export const POOL_TTL = 3.5, POOL_R = 1.8, POOL_BURN = 2.4, POOL_EVERY = 10, POOL_MERGE = 1.1, POOL_CAP = 10, POOL_GROW_MAX = 1.6;
const NAPALM_COLOR = 0xff7a1a;
const pools = new WeakMap();   // sim -> Map(owner pid -> that pilot's pools, oldest first) (server only)
function poolsOf(sim, pid) {
  let map = pools.get(sim);
  if (!map) pools.set(sim, map = new Map());
  let list = map.get(pid);
  if (!list) map.set(pid, list = []);
  for (let i = list.length - 1; i >= 0; i--) if (list[i].gone) list.splice(i, 1);
  return list;
}
function splash(sim, ent, x, y) {
  if (!sim.auth) return;
  const k = ent.scale || 1, list = poolsOf(sim, ent.owner);
  const near = list.find((p) => { const q = p.body.getPosition(); return Math.hypot(q.x - x, q.y - y) <= POOL_MERGE * k; });
  if (near) {
    near.born = sim.tick;
    near.data.grow = Math.min(POOL_GROW_MAX, near.data.grow + 0.08);
    near.data.k = Math.max(near.data.k, k);
    return;
  }
  while (list.length >= POOL_CAP) sim.despawn(list.shift());
  list.push(sim.spawn('napalmPool', { x, y, owner: ent.owner, data: { k, grow: 1 } }));
}
defineKind('napalmGlob', {
  cat: 'proj', elem: 'fire', predict: false, bullet: true, gravityScale: NAPALM_GRAVITY, density: 0.3, restitution: 0, friction: 1,
  linearDamping: 0.9, ttl: 1.1,
  shapes: [circle(0.09)],
  finish: { metal: 'copper', detail: 'plain', rust: 0 },
  tracer: { t: 0.06, w: 0.2, color: NAPALM_COLOR, alpha: 0.7, core: 0xffd070, coreAlpha: 0.9 },
  glow: { color: 0xff8a2a, radius: 0.9, intensity: 0.8, light: false },
  hit(sim, ent, other, point) {
    if (ent.data.spent) return;
    ent.data.spent = 1;
    const k = ent.scale || 1, by = sim.creditOf(ent);
    if (!other) {
      // It sticks where it struck, just off the surface on the side it came from (a ray from inside the floor
      // would stop on the floor).
      const p = ent.body.getPosition(), dx = p.x - point.x, dy = p.y - point.y, d = Math.hypot(dx, dy);
      splash(sim, ent, d > 1e-3 ? point.x + (dx / d) * 0.12 : p.x, d > 1e-3 ? point.y + (dy / d) * 0.12 : p.y);
    } else if (other.mech && !(other.kind.vital || other.kind.hull)) {
      sim.emit({ t: 'spark', x: point.x, y: point.y, c: NAPALM_COLOR });   // a blade catches it
    } else {
      sim.damage(other, NAPALM_DMG * k, by, 'energy', point.x, point.y);
      if (other.mech) ignite(sim, other.mech, NAPALM_BURN * k, by);
    }
    sim.despawn(ent);
  },
});
defineKind('napalmPool', {
  elem: 'fire', type: 'kinematic', predict: false, fx: true, fixedShape: true, mask: 0, sensor: true, gravityScale: 0, density: 0.1, dmg: 0,
  ttl: POOL_TTL,
  shapes: [circle(0.08)],
  finish: { metal: 'dark', detail: 'plain', rust: 0.6 },
  glow: { color: 0xff6a1a, radius: 2.2, intensity: 1, light: true },
  // The browser draws a fire on it (scene.js): `rate` flames a second, `w` m wide.
  flames: { rate: 34, w: 0.9 },
  tick(sim, ent) {
    if (!sim.auth || (sim.tick - ent.born) % POOL_EVERY) return;
    const p = ent.body.getPosition(), d = ent.data, R = POOL_R * d.k * d.grow, by = sim.creditOf(ent);
    for (const mech of sim.mechs.values()) {
      if (!mech.alive || mech.pid === ent.owner || mech.core.gone) continue;
      const c = mech.core.body.getPosition();
      if (Math.hypot(c.x - p.x, c.y - p.y) > R || sim.raycast(p.x, p.y, c.x, c.y, (o) => !!o.isGround)) continue;
      ignite(sim, mech, POOL_BURN * d.k, by);
    }
  },
});
// A short nozzle on a fat fuel tank.
gunKind('napalm', { len: 1.5, thick: 0.2, mag: [0.3, 0.2], mass: 0.9, metal: 'iron' });

export const NapalmThrower = variant('napalm', 'dragonsBreath', 3, 'Napalm Thrower',
  `A liquid flamethrower: a stream of burning jelly, 20 globs a second, 60 in a tank, 2.4 s refill. The stream arcs and slows, so lob it. Each glob does ${NAPALM_DMG} energy damage and sets the target burning. Globs that hit the floor or walls stick and burn as pools for ${POOL_TTL} s, setting enemies within ${POOL_R} m alight.`,
  { kind: 'napalm', round: 'napalmGlob', speed: NAPALM_SPEED, rate: 0.05, mag: 60, reload: 2.4, jitter: 0.05, recoil: 0.12, len: 1.55 },
  // Fuel, not rounds: only the tank and feed mods mean anything to it.
  { range: 10, mods: mods('extMag', 'fastReload', 'beltFed') });
