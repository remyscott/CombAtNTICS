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
//              -> Akimbo -> Twin Miniguns
//       -> Shotgun -> Sawed-Off
//                  -> Ultra Shotgun -> Ultra Ultra Shotgun
//                  -> Scrap Cannon (tumbling chunks of scrap, below)
//       -> Heavy -> Cannon -> Howitzer (high explosive)
//                -> Buzzsaw Launcher (ricocheting saw blades, below) -> Ripper (one huge saw that comes back)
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
// Variants that are more than new numbers: Railgun (railgun.js), Akimbo, Dragon's Breath, the Scrap Cannon and the Buzzsaw Launcher below. Every gun defines the
// mods in GUN_MODS (meta.mods; a few guns leave out ones that mean nothing to them) and the ones of its own (OWN
// below, named in the variant's `own`); which of them a build can fit is ../offers.js's business. specFor() applies the
// ones that change the numbers; the ones that change what a round does ride on each round (launch()).
import { kindle } from '../../props.js';
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, dualKinds, box, circle, ngon, poly, KINDS, DUAL_OFFSET } from '../../kinds.js';
import { BTN, CAT, FLAG, GRAVITY, TICK_RATE, sec } from '../../constants.js';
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
//   shove        Concussive: this share of the impulse a hit gave its target is given again (slam)
//   catchR       Wide Embers: how near an ember sets a mech burning (catchFire)
//   thick        Thick Fuel: a flame puff does less and adds more fuel (flameKind)
//   blast, fuse  a Howitzer shell's burst [radius, damage, impulse], and how near a mech sets it off (burst, fuse)
//   skip, skipAt Scrap: skips left, and (Skipping Scrap) the tick of the last one (tumble)
//   wreck        Wrecker: extra damage to props, as a share of what landed (wreck)
//   moreBounces, moreHits   a saw blade's, over SAW_BOUNCES and SAW_HITS (sawHit)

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

// A cannon's shell: as any round, and a Concussive one (data.shove) gives what it hits that share again of the impulse
// its impact gave it, at the same point. The impulse is what the shell itself lost, so it notes its velocity every tick
// (before the world steps). The damage is the plain shell's.
function slam(sim, ent, other, point) {
  const d = ent.data;
  if (d.shove && other && !d.spent && d.vx != null && other.body.isDynamic()) {
    const v = ent.body.getLinearVelocity(), k = ent.body.getMass() * d.shove;
    other.body.applyLinearImpulse(Vec2((d.vx - v.x) * k, (d.vy - v.y) * k), Vec2(point.x, point.y), true);
  }
  strike(sim, ent, other, point);
}
const notePace = (_sim, ent) => { if (ent.data.shove) { const v = ent.body.getLinearVelocity(); ent.data.vx = v.x; ent.data.vy = v.y; } };

// Burning: a server-only marker that rides on a mech's core and burns it, a pulse every BURN_EVERY ticks. It holds the
// damage still to come (data.left), the fuel, and burns it at BURN_DECAY of what is left a second plus a steady
// BURN_TAIL: a big fire burns hard and dies down exponentially, and the steady part sees the last of it off. So how
// long it burns goes with how much there is: 10 damage in 1.3 s, 30 in 2.5 s, 100 in 4.3 s. On a mech
// at rest every damage put in is paid out.
// Speed blows it out: over WIND_FROM m/s the wind strips fuel off unburnt, doing no damage, up to WIND of what is left
// a second at WIND_FULL m/s and over (windOf). Running helps a little, a dash or nitro a lot, flat-out flight most.
// Fire feeds on fire: fuel put on a mech already burning counts for more, up to 1 + BURN_STACK times as much when it
// holds BURN_STACK_AT or more. The pulses keep their own beat (data.t0) however often it is fed.
export const BURN_DECAY = 0.6, BURN_TAIL = 5, BURN_STACK = 1, BURN_STACK_AT = 50;
export const WIND = 1.8, WIND_FROM = 6, WIND_FULL = 26;
/** The share of a burn's fuel blown off a second at `speed` m/s. */
export const windOf = (speed) => WIND * Math.min(1, Math.max(0, (speed - WIND_FROM) / (WIND_FULL - WIND_FROM)));
const BURN_EVERY = 10;
const BURN_KEEP = Math.exp(-BURN_DECAY * BURN_EVERY / TICK_RATE), BURN_FLOOR = BURN_TAIL / BURN_DECAY;
const burning = new WeakMap();   // sim -> Map(pid -> burn ent)
defineKind('burn', {
  elem: 'fire', interp: true, predict: false, fx: true, fixedShape: true, mask: 0, sensor: true, gravityScale: 0, density: 0.1, dmg: 0,
  shapes: [circle(0.07)],
  finish: { metal: 'copper', detail: 'plain', rust: 0 },
  tick(sim, ent) {
    const d = ent.data, mech = sim.mechs.get(d.pid);
    if (!mech || !mech.alive || mech.core.gone) { sim.despawn(ent); return; }
    const core = mech.core.body, p = core.getPosition();
    ent.body.setTransform(p, 0);
    const v = core.getLinearVelocity();
    ent.body.setLinearVelocity(v);
    d.left *= Math.exp(-windOf(Math.hypot(v.x, v.y)) / TICK_RATE);
    const pulse = sim.tick > d.t0 && !((sim.tick - d.t0) % BURN_EVERY);
    if (pulse) {
      const left = Math.max(0, (d.left + BURN_FLOOR) * BURN_KEEP - BURN_FLOOR), dmg = d.left - left;
      d.left = left;
      sim.damage(mech.core, dmg, d.by, 'energy');
    }
    // How hard it burns, for the eye (client modfx.js draws the flames by it): damage a second, on every pulse and
    // the tick after it was fed (once, however many pellets fed it that tick).
    if (d.left > 0 && (pulse || d.fed)) {
      d.fed = false;
      sim.emit({ t: 'onFire', pid: d.pid, r: Math.round((d.left * BURN_DECAY + BURN_TAIL) * 10) / 10 });
    }
    if (d.left <= 0) sim.despawn(ent);
  },
});
// Put `amount` damage of fuel on `mech`'s fire, lighting it if it is not burning (server only).
export function ignite(sim, mech, amount, by = 0) {
  if (!sim.auth || !(amount > 0) || !mech?.alive) return;
  let map = burning.get(sim);
  if (!map) burning.set(sim, map = new Map());
  const old = map.get(mech.pid);
  if (old && !old.gone) {
    old.data.left += amount * (1 + BURN_STACK * Math.min(1, old.data.left / BURN_STACK_AT));
    if (by) old.data.by = old.owner = by;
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
round('shell', { w: 0.62, h: 0.42, density: 2.2, dmg: 5.5, min: 4, ttl: 4, objectDmg: 2.5, tip: [2.4, 40, 8], hit: slam, tick: notePace });   // 570 g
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
  const k = ent.scale || 1, R = (ent.data.catchR || EMBER_CATCH_R) * k, by = sim.creditOf(ent);
  for (const mech of sim.mechs.values()) {
    if (!mech.alive || mech.pid === ent.owner || mech.core.gone) continue;
    const c = mech.core.body.getPosition();
    if (Math.hypot(c.x - x, c.y - y) > R || sim.raycast(x, y, c.x, c.y, (o) => !!o.isGround)) continue;
    ignite(sim, mech, EMBER_CATCH * k, by);
  }
}
round('emberPellet', {
  w: 0.11, h: 0.09, density: 1.6, dmg: 9.1, min: 1, ttl: 0.6, linearDamping: 1.8, tracer: { t: 0.07, w: 0.12, color: 0xff7a1a },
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
const SKIP_TICKS = 4;                 // Skipping Scrap: touches this close together are one skip
const SCRAP_BOUNCE = 0.3;             // restitution: the skip off the floor keeps about a third of the speed
// Only a faint grey streak: the tumbling metal is what shows, not a line of light.
const SCRAP_TRACER = { t: 0.025, w: 0.08, color: 0xa8a090, alpha: 0.16, core: 0xd8d2c4, coreAlpha: 0.3 };

// What a piece of scrap does on touching something: one free skip off the arena, then spent. A spent piece keeps
// what is left of its life up to SCRAP_SPENT, so it is never round longer than SCRAP_TTL from the muzzle.
function tumble(sim, ent, other, point) {
  if (ent.data.spent) return;
  if (sim.auth) sim.mark(ent, point.x, point.y);
  // Skipping Scrap: a tumbling piece comes down on several of its shapes, all of one skip.
  if (!other && ent.data.skipAt != null) {
    if (sim.tick - ent.data.skipAt < SKIP_TICKS) return;
    if (ent.data.skip > 0) ent.data.skipAt = sim.tick;
  }
  if (!other && ent.data.skip > 0) { ent.data.skip--; return; }
  ent.data.spent = 1;
  const left = ent.ttl - (sim.tick - ent.born);
  ent.born = sim.tick; ent.ttl = Math.max(1, Math.min(left, sec(SCRAP_SPENT)));
}
// What its hits landed: Wrecker's scrap does data.wreck of it again to a crate or other prop.
function wreck(sim, ent, victim, landed, x, y) {
  scorch(sim, ent, victim, landed);
  if (ent.data.wreck && !victim.mech) sim.damage(victim, landed * ent.data.wreck, sim.creditOf(ent), 'kinetic', x, y);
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
    finish, hit: tumble, dealt: wreck,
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
    const [R, D, I] = ent.data.blast || [r, dmg, impulse];
    sim.explode(point.x, point.y, R * k, D * k, I * k, ent.owner);
    sim.despawn(ent);
  };
}
// Proximity Fuse (data.fuse, m from the hull, at scale 1): the shell bursts as it passes an enemy mech that near in the
// open, at the tick it is nearest, so one that is going to strike the mech still does. Never for its owner's mech, nor
// for one it could not hurt (spawn protection, the sandbox's rule) or that is fully cloaked.
function fuse(sim, ent) {
  if (!ent.data.fuse) return;
  const p = ent.body.getPosition(), v = ent.body.getLinearVelocity();
  for (const mech of sim.mechs.values()) {
    if (!mech.alive || mech.pid === ent.owner || mech.core.gone || mech.invuln > 0 || mech.cloak?.cloaked()) continue;
    if (sim.canHurt && !sim.canHurt(ent.owner, mech.pid)) continue;
    const c = mech.core.body.getPosition(), cv = mech.core.body.getLinearVelocity();
    const dx = c.x - p.x, dy = c.y - p.y, vx = v.x - cv.x, vy = v.y - cv.y;
    const t = (dx * vx + dy * vy) / (vx * vx + vy * vy || 1);   // s until the two are nearest
    if (t > 0.5 / TICK_RATE || t < -1 / TICK_RATE) continue;      // not yet, or already behind it
    if (Math.hypot(dx - vx * t, dy - vy * t) > ent.data.fuse * (ent.scale || 1) + FLAME_HULL * mech.scale) continue;
    if (sim.raycast(p.x, p.y, c.x, c.y, (o) => !!o.isGround)) continue;
    ent.kind.hit(sim, ent, mech.core, p);
    return;
  }
}
// The Howitzer's shell: [radius, damage, impulse] of its burst.
export const HE_BLAST = [4.5, 130, 14];
round('heShell', { w: 0.62, h: 0.42, density: 1.6, dmg: 0.5, min: 4, ttl: 4, hit: burst(...HE_BLAST), tick: fuse });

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
const BELT_FINE = 6;   // ticks between shots, under which a belt keeps its pace to a fraction of a tick (Gun.cycle)
export const AP = 0.5, AP_SHIELD = 1.6;           // AP Rounds: share of armour's kinetic resistance ignored; shield cost x
export const FIRE_SHARE = 0.35, FIRE_BURN = 0.4; // Incendiary: share of a hit landing as energy; burn as a share of what landed
export const TIP_DIRECT = 0.6;                    // Explosive Tips: share of the direct hit kept (the burst is the rest)
export const RICOCHET_E = 0.8;                    // Ricochet: restitution of the first bounce off the arena
export const RECOIL_BOOST = 3;
export const QUIET_SPEED = 0.92;                  // Suppressor: muzzle velocity kept
// The mods of one gun or one branch (OWN below).
export const TIGHT_JITTER = 0.028;                // Tight Barrel: the SMG's jitter
export const STABILISER = 0.5;                    // Stabiliser: jitter x
export const CROSS_MIN = 3, CROSS_JITTER = 0.6;   // Crossfire: m from the muzzles, the nearest the two lines cross; jitter x
export const CHOKE = 0.6;                         // Choke: fan x
export const LONGER_BARRELS = 1.4;                // Longer Barrels: a pellet's life x
export const RECOIL_BRACE = 0.6;                  // Recoil Brace: recoil x
export const CONCUSSIVE = 0.5;                    // Concussive: extra shove, as a share of the hit's own
export const WIDE_EMBERS = 3, HOT_LOAD = 0.7;     // Wide Embers: EMBER_CATCH_R; Hot Load: burn
export const HIGH_PRESSURE = 1.3, JET_WIDTH = 0.75;   // High Pressure: a puff's speed x (so its reach x), its radius x
export const THICK_SEAR = 2 / 3, THICK_FUEL = 1.5;   // Thick Fuel: a puff's damage x, the fuel it adds x
export const SKIPPING = 3, WRECKER = 3;           // Skipping Scrap: skips; Wrecker: damage to props x
export const WIDE_BLAST = [6, 105, 14], FUSE_R = 1.5;   // Wide Blast: for HE_BLAST; Proximity Fuse: m from the hull
export const MORE_BOUNCES = 3, MORE_HITS = 3;     // Extra Bounces, Deep Teeth: over SAW_BOUNCES and SAW_HITS
export const LONG_THROW = 0.85, KEEN_RETURN = 1.4; // the Ripper's. Long Throw: for RIP_OUT; Keen Return: damage x on the way home
// Long Barrel: muzzle velocity x. Nothing flies faster than MAX_SPEED (see the rounds above), which the rifles' rounds
// already do, so what is over it goes into the round's weight (gun.heft): it carries the momentum of the faster round and
// drops as little, but takes as long to get there. LONG_BARREL_DMG: what that adds to a hit on a mech, measured (a little
// under the 15%: a heavier round shoves its target away more).
export const LONG_BARREL = 1.15, LONG_BARREL_DMG = 0.13, MAX_SPEED = 120;

const MOD = {
  extMag: { id: 'extMag', name: 'Extended Magazine', cost: 1, desc: `Magazine size +${Math.round((EXT_MAG - 1) * 100)}%.` },
  fastReload: { id: 'fastReload', name: 'Fast Reload', cost: 1, desc: `Reload takes ${Math.round(FAST_RELOAD * 100)}% of the normal time.` },
  beltFed: { id: 'beltFed', name: 'Belt Feed', cost: 2, excludes: ['extMag', 'fastReload'],
    desc: `Never reloads. Needs ${BELT_SPIN / 60} s to spin up before the first shot, then fires ${Math.round((BELT_SUSTAIN - 1) * 100)}% faster than the magazine gun's average rate.` },
  apRounds: { id: 'apRounds', name: 'AP Rounds', cost: 1,
    desc: `Ignores ${Math.round(AP * 100)}% of hull material kinetic resistance. Shield generators pay ${Math.round((AP_SHIELD - 1) * 100)}% more energy to deflect it. Goes on through crates it breaks.` },
  incendiary: { id: 'incendiary', name: 'Incendiary Rounds', cost: 2, excludes: ['apRounds'],
    desc: `${Math.round(FIRE_SHARE * 100)}% of each hit becomes energy damage, plus a burn of ${Math.round(FIRE_BURN * 100)}% of what landed. Burns stack: the more it burns, the harder and longer.` },
  ricochet: { id: 'ricochet', name: 'Ricochet Rounds', cost: 1, desc: 'Rounds bounce once off walls, floors and ceilings instead of stopping.' },
  explosiveTips: { id: 'explosiveTips', name: 'Explosive Tips', cost: 2, excludes: ['ricochet'],
    desc: `Rounds explode on impact, reaching behind cover, but direct hit damage is ${Math.round((1 - TIP_DIRECT) * 100)}% lower.` },
  recoilBooster: { id: 'recoilBooster', name: 'Recoil Booster', cost: 1, excludes: ['recoilBrace'], desc: `Recoil x${RECOIL_BOOST} with the same damage. Fire at the floor to jump or behind you to move forward.` },
  suppressor: { id: 'suppressor', name: 'Suppressor', cost: 1, desc: `Other players see no muzzle flash or tracer and hear no shot. Muzzle velocity -${Math.round((1 - QUIET_SPEED) * 100)}%, so hits do about that much less.` },
};
const mods = (...ids) => ids.map((id) => MOD[id]);
export const GUN_MODS = mods('extMag', 'fastReload', 'beltFed', 'apRounds', 'incendiary', 'ricochet', 'explosiveTips', 'recoilBooster', 'suppressor');
// Shotguns: no explosive tips (forty bursts a shell). One-round guns: no extended magazine (half a round more is a
// second round: twice the gun). HE shells: neither, and nothing that only changes a round's impact (they do no
// impact damage).
export const SHOTGUN_MODS = GUN_MODS.filter((m) => m.id !== 'explosiveTips');
export const SINGLE_MODS = GUN_MODS.filter((m) => m.id !== 'extMag');
export const HE_MODS = mods('fastReload', 'beltFed', 'ricochet', 'recoilBooster', 'suppressor');
// The mods of one gun or one branch, and shared ones whose text has to quote the gun's own numbers: each is made for the
// gun's spec. A variant names its own in `own`; one with the id of a shared mod takes its place.
const deg = (rad) => +((rad * 180) / Math.PI).toFixed(1), pct = (x) => Math.round(x * 100);
const flameReach = (speed) => Math.round((speed / FLAME_DRAG) * (1 - Math.exp(-FLAME_DRAG * FLAME_TTL)));
const OWN = {
  beltFed: (g) => {
    const belt = 1 / Gun.specFor({ gun: g }, (id) => id === 'beltFed').rate, plain = g.mag / ((g.mag - 1) * g.rate + g.reload);
    return { ...MOD.beltFed, desc: `Never reloads: a steady ${Math.round(belt)} shots a second, where reloading averages ${Math.round(plain)}. ${g.spin ? 'It spins up as before.' : `Needs ${BELT_SPIN / 60} s to spin up before the first shot.`}` };
  },
  explosiveTips: (g) => { const [r, dmg] = KINDS[g.round].tip; return { ...MOD.explosiveTips, cost: 1, desc: `Rounds burst where they land: up to ${dmg} damage within ${r} m. The direct hit does ${pct(1 - TIP_DIRECT)}% less.` }; },
  tightBarrel: (g) => ({ id: 'tightBarrel', name: 'Tight Barrel', cost: 1, desc: `Rounds stray at most ${deg(TIGHT_JITTER)}° from your aim instead of ${deg(g.jitter)}°.` }),
  stabiliser: (g) => ({ id: 'stabiliser', name: 'Stabilizer', cost: 1, desc: `Rounds stray at most ${deg(g.jitter * STABILISER)}° from your aim instead of ${deg(g.jitter)}°.` }),
  crossfire: (g) => ({ id: 'crossfire', name: 'Crossfire', cost: 1, desc: `Both guns aim at the point under your cursor, and rounds stray at most ${deg(g.jitter * CROSS_JITTER)}° from it instead of ${deg(g.jitter)}°.` }),
  choke: (g) => ({ id: 'choke', name: 'Choke', cost: 1, desc: `Pellets leave in a ${deg(g.spread * CHOKE)}° fan instead of ${deg(g.spread)}°.` }),
  longerBarrels: (g) => {
    const far = (k) => Math.round((g.speed * sec(KINDS[g.round].ttl * k)) / TICK_RATE);
    return { id: 'longerBarrels', name: 'Longer Barrels', cost: 1, desc: `Pellets fly ${pct(LONGER_BARRELS - 1)}% further before they vanish: about ${far(LONGER_BARRELS)} m instead of ${far(1)} m.` };
  },
  recoilBrace: () => ({ id: 'recoilBrace', name: 'Recoil Brace', cost: 1, excludes: ['recoilBooster'], desc: `${pct(1 - RECOIL_BRACE)}% less recoil.` }),
  concussive: () => ({ id: 'concussive', name: 'Concussive', cost: 1, desc: `Hits shove the target ${pct(CONCUSSIVE)}% harder. Damage stays the same.` }),
  longBarrel: () => ({ id: 'longBarrel', name: 'Long Barrel', cost: 2,
    desc: `Rounds carry the punch of a ${pct(LONG_BARREL - 1)}% higher muzzle speed: about ${pct(LONG_BARREL_DMG)}% more damage and ${pct(1 - 1 / LONG_BARREL ** 2)}% less drop. They already fly at the ${MAX_SPEED} m/s limit, so they arrive no sooner.` }),
  wideEmbers: () => ({ id: 'wideEmbers', name: 'Wide Embers', cost: 1, desc: `Where a pellet lands, the fire catches enemies within ${WIDE_EMBERS} m instead of ${EMBER_CATCH_R} m.` }),
  hotLoad: (g) => ({ id: 'hotLoad', name: 'Hot Load', cost: 2, desc: `The burn is ${pct(HOT_LOAD)}% of the damage a pellet lands instead of ${pct(g.burn)}%.` }),
  highPressure: (g) => ({ id: 'highPressure', name: 'High Pressure', cost: 1, desc: `The jet reaches about ${flameReach(g.speed * HIGH_PRESSURE)} m instead of ${flameReach(g.speed)} m, but is ${pct(1 - JET_WIDTH)}% narrower.` }),
  thickFuel: (g) => { const { dmg, burn } = KINDS[g.round].flame; return { id: 'thickFuel', name: 'Thick Fuel', cost: 2, desc: `Each burst of flame adds ${burn * THICK_FUEL} to the burn instead of ${burn}, but does ${+(dmg * THICK_SEAR).toFixed(1)} damage on touch instead of ${dmg}.` }; },
  longThrow: (g) => ({ id: 'longThrow', name: 'Long Throw', cost: 1, desc: `The saw stays out, cutting and hunting, for ${+(g.reload * LONG_THROW).toFixed(2)} s before it turns back instead of ${+(g.reload * RIP_OUT).toFixed(2)} s.` }),
  keenReturn: () => ({ id: 'keenReturn', name: 'Keen Return', cost: 2, desc: `Hits on the way back do ${Math.round(RIP_DMG * KEEN_RETURN)} damage instead of ${RIP_DMG}.` }),
  skippingScrap: () => ({ id: 'skippingScrap', name: 'Skipping Scrap', cost: 1, desc: `Scrap skips ${SKIPPING} times off walls and floors instead of once.` }),
  wrecker: () => ({ id: 'wrecker', name: 'Wrecker', cost: 1, desc: `Scrap does ${WRECKER} times damage to crates and other props instead of ${SCRAP_CRATES}.` }),
  wideBlast: () => ({ id: 'wideBlast', name: 'Wide Blast', cost: 2, desc: `The blast reaches ${WIDE_BLAST[0]} m instead of ${HE_BLAST[0]} m, but does ${WIDE_BLAST[1]} damage instead of ${HE_BLAST[1]}.` }),
  proximityFuse: () => ({ id: 'proximityFuse', name: 'Proximity Fuse', cost: 2, desc: `The shell also bursts as it passes within ${FUSE_R} m of an enemy in the open. Cloaked enemies do not set it off.` }),
  extraBounces: () => ({ id: 'extraBounces', name: 'Extra Bounces', cost: 1, desc: `Blades bounce up to ${SAW_BOUNCES + MORE_BOUNCES} times instead of ${SAW_BOUNCES}.` }),
  deepTeeth: () => ({ id: 'deepTeeth', name: 'Deep Teeth', cost: 1, desc: `Blades make up to ${SAW_HITS + MORE_HITS} hits instead of ${SAW_HITS}.` }),
};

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
    if (has('tightBarrel')) g.jitter = TIGHT_JITTER;
    if (has('stabiliser')) g.jitter *= STABILISER;
    if (has('crossfire')) g.jitter *= CROSS_JITTER;
    if (has('choke')) g.spread *= CHOKE;
    if (has('recoilBrace')) g.recoil *= RECOIL_BRACE;
    if (has('hotLoad')) g.burn = HOT_LOAD;
    if (has('highPressure')) { g.speed *= HIGH_PRESSURE; g.round = 'flameJet'; }
    if (has('longBarrel')) { const sp = g.speed * LONG_BARREL; g.speed = Math.min(sp, MAX_SPEED); g.heft = sp / g.speed; }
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

  step() {
    const body = this.ent.body, v = this.v, g = this.gun, k = this.aimK;
    this.trackAim(body, 40 * k, 3 * k, 30 * k);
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
    // (gun.spin: barrels that must always be spun up, belt or no belt, for that many ticks: the Twin Miniguns'.)
    const spin = this.gun.spin || (this.gun.belt ? BELT_SPIN : 0);
    if (spin) {
      v[4] = this.held() ? Math.min(spin, v[4] + 1) : Math.max(0, v[4] - 1);
      if (v[4] < spin) return false;
    }
    return this.held() && v[0] <= 0;
  }

  // For the reticle: how far spun up, 0..1 (1 for a gun whose barrels do not have to spin first).
  windUp() {
    const spin = this.gun.spin || (this.gun.belt ? BELT_SPIN : 0);
    return spin ? this.v[4] / spin : 1;
  }

  // Ticks until the next shot. Two barrels firing in turn split the gun's rate between them, a tick each way.
  cycle() {
    const g = this.gun;
    // A fast gun's belt: a whole tick either way would be a quarter of its rate, so the fractions are spread over the
    // shots and it keeps to its pace (BELT_SUSTAIN).
    if (g.belt && g.rate * TICK_RATE < BELT_FINE) { const n = this.v[3], t = g.rate * TICK_RATE; return Math.floor((n + 1) * t) - Math.floor(n * t); }
    if (!g.alt) return sec(g.rate);
    const t = g.rate * TICK_RATE;
    return this.v[3] & 1 ? Math.ceil(t) : Math.floor(t);
  }

  fire() {
    const body = this.ent.body, v = this.v, g = this.gun;
    v[0] = this.cycle(); if (!g.belt) v[1]--; v[3] = (v[3] + 1) % 4096;
    const a0 = body.getAngle(), m = this.muzzle(a0, g.len), cv = this.core.getLinearVelocity(), carry = this.muzzleCarry(m.dx, m.dy, cv.x, cv.y);
    let toe = 0;   // Crossfire: how far each barrel of a pair is turned in, towards the point under the cursor
    if (g.twin) {
      const s = (v[3] & 1 ? 1 : -1) * g.twin * this.mech.scale; m.x -= m.dy * s; m.y += m.dx * s;
      if (this.has('crossfire')) {
        const { aimX, aimY } = this.mech.input, k = this.mech.scale;
        toe = -Math.atan2(s + (this.side || 0) * k, Math.max(CROSS_MIN * k, Math.hypot(aimX, aimY) - g.len * k));
      }
    }
    for (let i = 0; i < g.pellets; i++) {
      // Even fan across the spread, plus each round's own error. Rolled from the shot count so the server and
      // the shooter's own prediction agree on where every round goes.
      const fan = g.pellets > 1 ? (i / (g.pellets - 1) - 0.5) * g.spread : 0;
      const a = a0 + toe + fan + (hash01(v[3] * 37 + i, this.pid) - 0.5) * 2 * g.jitter;
      const sp = g.speed * (g.pellets > 1 ? 0.9 + 0.2 * hash01(v[3] * 53 + i, this.pid + 7) : 1) + carry;
      this.launch({ x: m.x, y: m.y, angle: a, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp });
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
    if (this.has('concussive')) data.shove = CONCUSSIVE;
    if (this.has('wideEmbers')) data.catchR = WIDE_EMBERS;
    if (this.has('thickFuel')) data.thick = 1;
    if (this.has('wideBlast')) data.blast = WIDE_BLAST;
    if (this.has('proximityFuse')) data.fuse = FUSE_R;
    const ent = this.shoot(this.has('suppressor') ? round + QUIET : round, { ...o, data, ...(g.heft > 1 && { densityScale: g.heft }) });
    if (ent && g.heft > 1) ent.body.setGravityScale(this.gravityOf(ent.kind));
    if (ent && this.has('longerBarrels')) ent.ttl = this.lifeOf(ent.kind);
    // A ricochet round is springy and slick until its bounce.
    if (ent && data.bounce) { const f = ent.body.getFixtureList(); f.setRestitution(RICOCHET_E); f.setFriction(0); }
    return ent;
  }

  // What this gun's build makes of a round's fall (its gravity scale) and its life (ticks).
  gravityOf(kind) { const h = this.gun.heft > 1 ? this.gun.heft : 1; return (kind.gravityScale ?? 1) / (h * h); }
  lifeOf(kind) { return sec(kind.ttl * (this.has('longerBarrels') ? LONGER_BARRELS : 1)); }

  // How its round flies, for the sights (shared/ballistics.js): barrel length and speed as fired, fall in m/s², damping,
  // life in ticks, and half the round's height.
  flight() {
    const g = this.gun, kind = KINDS[g.round], ys = kind.shapes[0].pts?.map((p) => p[1]);
    return {
      len: g.len, speed: g.speed, gravity: GRAVITY * this.gravityOf(kind), damping: kind.linearDamping || 0, ticks: this.lifeOf(kind),
      half: (ys ? (Math.max(...ys) - Math.min(...ys)) / 2 : kind.shapes[0].r) * this.mech.scale,
    };
  }

  flags() { return this.v[2] > 0 ? FLAG.RELOAD : 0; }
  cooldown() { return this.gun.rate >= 0.3 ? this.v[0] / sec(this.gun.rate) : 0; }
  ammo() { const g = this.gun; return { n: this.v[1], max: g.mag, reload: this.v[2] > 0 ? 1 - this.v[2] / sec(g.reload) : 0 }; }
}
Gun.meta.facts = info(Gun.meta.gun);

// `own`: the ids of the gun's own mods (OWN), added to the shared ones it takes (`mods`).
export const variant = (id, parent, cost, name, desc, gun, { own = [], ...extra } = {}, Base = Gun) => {
  const g = { ...Gun.meta.gun, ...gun };
  const mods = [...(extra.mods || GUN_MODS).filter((m) => !own.includes(m.id)), ...own.map((m) => OWN[m](g))];
  return class extends Base { static meta = { ...Gun.meta, id, parent, cost, name, desc, gun: g, facts: info(g), ...extra, mods }; };
};

export const Smg = variant('smg', 'gun', 2, 'SMG',
  '12 shots a second, 30 rounds, 1.7 s reload. Inaccurate at range.',
  { kind: 'smg', round: 'bulletSmall', speed: 56, rate: 0.083, mag: 30, reload: 1.7, jitter: 0.055, recoil: 0.45, len: 1.25 }, { range: 13, own: ['tightBarrel'] });

export const Minigun = variant('minigun', 'smg', 3, 'Minigun',
  '20 shots a second, 150 rounds, 3.4 s reload. Heavy.',
  { kind: 'minigun', round: 'bulletSmall', speed: 60, rate: 0.05, mag: 150, reload: 3.4, jitter: 0.05, recoil: 0.5, len: 1.95 }, { range: 15, tags: ['ranged', 'heavy'], own: ['beltFed'] });

export const Shotgun = variant('shotgun', 'gun', 2, 'Shotgun',
  '8 pellets per shot, 4 shells, 2.1 s reload. Strong up close, weak at range.',
  { kind: 'shotgun', round: 'pellet', speed: 54, rate: 0.85, mag: 4, reload: 2.1, pellets: 8, spread: Math.PI / 9, jitter: 0.03, recoil: 5.7, len: 1.55 }, { range: 8, mods: SHOTGUN_MODS, own: ['choke'] });

export const SawedOff = variant('sawedOff', 'shotgun', 2, 'Sawed-Off',
  '22 pellets per shot in a wide fan, 2 shots, 1.9 s reload. Pellets vanish after 0.2 s, so it only hits up close. Big recoil.',
  { kind: 'sawedOff', round: 'pelletShort', speed: 72, rate: 0.3, mag: 2, reload: 1.9, pellets: 22, spread: Math.PI / 3.2, jitter: 0.05, recoil: 12.7, len: 1.1 }, { range: 5, mods: SHOTGUN_MODS, own: ['longerBarrels'] });

export const Heavy = variant('heavy', 'gun', 2, 'Heavy',
  'Heavy slugs that shove what they hit. 2 shots a second, 5 rounds, 2.3 s reload.',
  { kind: 'heavy', round: 'slug', speed: 50, rate: 0.5, mag: 5, reload: 2.3, jitter: 0.008, recoil: 6, len: 1.85 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, own: ['explosiveTips'] });

export const Cannon = variant('cannon', 'heavy', 3, 'Cannon',
  'One large shell per shot, 1.3 s reload. Breaks crates and knocks mechs back, with heavy recoil on you.',
  { kind: 'cannon', round: 'shell', speed: 40, rate: 0.6, mag: 1, reload: 1.3, jitter: 0.004, recoil: 21, len: 2.5 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, mods: SINGLE_MODS, own: ['recoilBrace', 'concussive'] });

export const Sniper = variant('sniper', 'gun', 2, 'Sniper',
  'Fast 120 m/s round, almost no spread, goes on through crates it breaks. 1 shot every 1.25 s, 4 rounds, 2.2 s reload. Has a scope.',
  { kind: 'sniper', round: 'sniperRound', speed: 120, rate: 1.25, mag: 4, reload: 2.2, jitter: 0, recoil: 4.9, len: 2.7 }, { range: 30, scope: true, own: ['longBarrel'] });

// ---- the top of each branch ------------------------------------------------------------------------------------

export const Vulcan = variant('vulcan', 'minigun', 3, 'Vulcan',
  '15 full-size rounds a second, 240 rounds, 4.5 s reload. Heavy to swing.',
  { kind: 'vulcan', round: 'bullet', speed: 66, rate: 0.067, mag: 240, reload: 4.5, jitter: 0.06, recoil: 0.3, len: 2.15 }, { range: 15, tags: ['ranged', 'heavy'], own: ['beltFed', 'stabiliser'] });

export const UltraShotgun = variant('ultraShotgun', 'shotgun', 3, 'Ultra Shotgun',
  '18 pellets per shot, 2 shots a second, 6 shells, 2.2 s reload. Strong recoil.',
  { kind: 'ultraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 6, reload: 2.2, pellets: 18, spread: Math.PI / 7, jitter: 0.03, recoil: 13, len: 1.65 }, { range: 9, tags: ['ranged', 'heavy'], mods: SHOTGUN_MODS, own: ['choke', 'recoilBrace'] });

export const UltraUltraShotgun = variant('ultraUltraShotgun', 'ultraShotgun', 3, 'Ultra Ultra Shotgun',
  '40 pellets per shot, 2 shots a second, 5 shells, 2.4 s reload. Very heavy recoil.',
  { kind: 'ultraUltraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 5, reload: 2.4, pellets: 40, spread: Math.PI / 5, jitter: 0.04, recoil: 26.7, len: 1.75 }, { range: 9, tags: ['ranged', 'heavy'], mods: SHOTGUN_MODS, own: ['choke', 'recoilBrace'] });

export const Howitzer = variant('howitzer', 'cannon', 3, 'Howitzer',
  `One shell per shot that explodes on impact: ${HE_BLAST[1]} damage in a ${HE_BLAST[0]} m radius. 1.2 s reload. Also hurts you if close.`,
  { kind: 'howitzer', round: 'heShell', speed: 44, rate: 0.6, mag: 1, reload: 1.2, jitter: 0.004, recoil: 22.7, len: 2.6 }, { range: 20, tags: ['ranged', 'heavy'], scope: true, mods: HE_MODS, own: ['wideBlast', 'proximityFuse'] });

export const Amr = variant('amr', 'sniper', 3, 'Anti-Materiel Rifle',
  'One 120 m/s round per shot, 3 times damage to crates and props, and goes on through what it breaks. 1.6 s reload. Has a scope.',
  { kind: 'amr', round: 'amrRound', speed: 120, rate: 1, mag: 1, reload: 1.6, jitter: 0, recoil: 10, len: 3.1 }, { range: 32, tags: ['ranged', 'heavy'], scope: true, mods: SINGLE_MODS, own: ['longBarrel', 'recoilBrace'] });

// ---- leaves ------------------------------------------------------------------------------------------------------

export const Akimbo = variant('akimbo', 'smg', 2, 'Akimbo',
  'Two SMGs firing in turn: 24 shots a second, 50 rounds, 1.6 s reload. Wider spread.',
  { kind: 'akimbo', round: 'bulletSmall', speed: 56, rate: 0.083 / 2, alt: true, twin: 0.13, mag: 50, reload: 1.6, jitter: 0.075, recoil: 0.45, len: 1.2 }, { range: 11, own: ['crossfire'] });

export const DragonsBreath = variant('dragonsBreath', 'shotgun', 2, 'Dragon\'s Breath',
  `14 burning pellets per shot, 4 shells, 1.8 s reload. All damage is energy damage, plus a burn of 50% of it that builds with every pellet. Where a pellet lands the fire catches: enemies within ${EMBER_CATCH_R} m start burning too, even if a blade blocked it. Short range.`,
  { kind: 'shotgun', round: 'emberPellet', speed: 46, rate: 0.75, mag: 4, reload: 1.8, pellets: 14, spread: Math.PI / 7, jitter: 0.04, recoil: 6.4, len: 1.55, fire: 1, burn: 0.5 },
  // All of it heat: armour piercing would change nothing, and it is incendiary already.
  { range: 7, mods: SHOTGUN_MODS.filter((m) => m.id !== 'apRounds' && m.id !== 'incendiary'), own: ['wideEmbers', 'hotLoad'] });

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
    if (this.has('skippingScrap')) { data.skip = SKIPPING; data.skipAt = -SKIP_TICKS; }
    if (this.has('wrecker')) data.wreck = WRECKER / SCRAP_CRATES - 1;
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
  { range: 7, mods: SHOTGUN_MODS.filter((m) => m.id !== 'ricochet'), own: ['skippingScrap', 'wrecker'] }, ScrapGun);

// Buzzsaw Launcher: throws spinning saw blades that ricochet. A blade falls at full gravity, skips off the arena
// up to SAW_BOUNCES times, each at its full pace again (so it can be banked round corners and off ceilings), and goes
// through what it hurts rather than stopping: every mech or prop it touches takes SAW_DMG, up to SAW_HITS hits, the
// same thing at most once every SAW_REHIT s. After each cut it hunts: it turns, at its pace, for the nearest other
// enemy mech within SAW_SEEK m, if there is one, aimed over it by what it will fall on the way. A blade held up turns
// it away, which counts as a bounce. It lives SAW_TTL s. Damage and size scale with the shot.
export const SAW_BOUNCES = 8, SAW_HITS = 6, SAW_DMG = 26, SAW_SPEED = 34, SAW_SPIN = 45, SAW_SEEK = 12, SAW_TTL = 4.5;
const SAW_REHIT = sec(0.3), SAW_R = 0.3, SAW = { hits: SAW_HITS, bounces: SAW_BOUNCES, dmg: SAW_DMG, deflect: true, seek: SAW_SEEK };
// (A saw kind may carry its own numbers in kind.saw: { hits, bounces, dmg, deflect, seek }, the Ripper's.)

// The nearest living enemy mech's core to (x, y) within R m, for a saw thrown by `owner`, less `skip` (a mech).
function nearestFoe(sim, x, y, R, owner, skip = null) {
  let best = null, bd = R;
  for (const m of sim.mechs.values()) {
    if (!m.alive || m.pid === owner || m === skip || m.core.gone || m.invuln > 0 || m.cloak?.cloaked()) continue;
    const c = m.core.body.getPosition(), dd = Math.hypot(c.x - x, c.y - y);
    if (dd < bd) { bd = dd; best = c; }
  }
  return best;
}

function sawHit(sim, ent, other, point) {
  const d = ent.data, K = ent.kind.saw || SAW;
  if (d.spent || d.back) return;
  d.touched = 1;   // (the Ripper starts hunting once it has touched anything)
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
    if (d.bounces > K.bounces + (d.moreBounces || 0)) { done(); return; }
    keepPace();
    return;
  }
  // A blade (a mech's part that is not its core) parries it: the Buzzsaw's glances off (a bounce), the Ripper's drops.
  if (other.mech && !other.kind.vital) {
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xd8f0ff });
    if (!K.deflect) { done(); return; }
    if (d.lastBounce !== sim.tick) { d.lastBounce = sim.tick; d.bounces = (d.bounces || 0) + 1; }
    if (d.bounces > K.bounces + (d.moreBounces || 0)) { done(); return; }
    keepPace();
    return;
  }
  const key = other.mech ? -other.mech.pid : other.id, last = (d.hit ||= {})[key];
  if (last != null && sim.tick - last < SAW_REHIT) return;
  d.hit[key] = sim.tick;
  sim.damage(other, K.dmg * (ent.scale || 1), ent.owner, 'kinetic', point.x, point.y);
  sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xffd9a0 });
  if ((d.hits = (d.hits || 0) + 1) >= K.hits + (d.moreHits || 0)) { done(); return; }
  // Off after the next one: at the nearest other enemy within reach, at its pace, lobbed to allow for its fall.
  const p = ent.body.getPosition(), foe = K.seek && nearestFoe(sim, p.x, p.y, K.seek * (ent.scale || 1), ent.owner, other.mech);
  if (foe) {
    const want = d.speed || SAW_SPEED, dx = foe.x - p.x, t = Math.hypot(dx, foe.y - p.y) / want;
    const dy = foe.y - p.y - 0.5 * GRAVITY * ent.body.getGravityScale() * t * t, dd = Math.hypot(dx, dy) || 1;
    ent.body.setLinearVelocity(Vec2(dx / dd * want, dy / dd * want));
    return;
  }
  keepPace();
}

// What a saw is drawn as (kind.look): a circular saw's blade, R m to its tooth tips. A flat steel disc with `n` fine
// teeth `h` m high ground into its rim, each raked forward the way it spins (clockwise: launch() below), four
// expansion slots cut in from the rim, and a clamping washer round the arbor hole.
function sawLook(R, n, h, steel) {
  const at = (r, a) => [Math.cos(a) * r, Math.sin(a) * r], step = (Math.PI * 2) / n, rim = R - h;
  const dark = { metal: 'silicone', tint: 0x14161c, detail: 'plain', over: 2 };
  return [
    circle(rim),
    // Long back, steep front: the front face runs straight out from the rim.
    ...Array.from({ length: n }, (_, i) => poly([at(rim * 0.97, (i - 0.1) * step), at(R, (i + 1) * step), at(rim * 0.95, (i + 0.97) * step)])),
    ...[0, 1, 2, 3].map((i) => { const a = (i + 0.5) * Math.PI / 2; return box(R * 0.13, Math.max(0.011, R * 0.018), ...at(rim - R * 0.13, a), a + 0.35, { finish: dark }); }),
    circle(R * 0.34, 0, 0, { finish: { ...steel, detail: 'plain', over: 1 } }),
    circle(R * 0.13, 0, 0, { finish: dark }),
  ];
}
{
  // To the arena, a toothed disc: a twelve-sided plate with eight teeth round it.
  const teeth = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const a = (i * Math.PI) / 4; return box(0.05, 0.04, Math.cos(a) * (SAW_R - 0.02), Math.sin(a) * (SAW_R - 0.02), a); });
  const def = {
    cat: 'proj', predict: false, bullet: true, gravityScale: 1, density: 0.5, friction: 0, restitution: 1, linearDamping: 0, angularDamping: 0,
    ttl: SAW_TTL, shapes: [ngon(12, SAW_R - 0.05), ...teeth],
    look: sawLook(SAW_R + 0.03, 26, 0.04, { metal: 'gunmetal' }),
    finish: { metal: 'aluminium', detail: 'plain', rust: 0 }, hit: sawHit,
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
  // Every blade spins up out of the barrel, the way its teeth are raked, and remembers the pace to keep.
  launch(o, data = {}) {
    data.speed = this.gun.speed;
    if (this.has('extraBounces')) data.moreBounces = MORE_BOUNCES;
    if (this.has('deepTeeth')) data.moreHits = MORE_HITS;
    return super.launch({ ...o, w: SAW_SPIN }, data);
  }
}

export const BuzzsawLauncher = variant('buzzsaw', 'heavy', 2, 'Buzzsaw Launcher',
  `Fires spinning saw blades that arc and fall: ${SAW_DMG} damage a hit. A blade ricochets off walls, floors and ceilings up to ${SAW_BOUNCES} times at full speed and cuts on through what it hits, up to ${SAW_HITS} hits, turning after each cut for the nearest other enemy within ${SAW_SEEK} m. A blade held up turns it away, which counts as a bounce. 2.5 shots a second, 5 blades, 1.8 s reload.`,
  { kind: 'buzzsaw', round: 'sawBlade', speed: SAW_SPEED, rate: 0.4, mag: 5, reload: 1.8, jitter: 0.01, recoil: 2.5, len: 1.4 },
  // It bounces already, cuts rather than strikes, and carries no charge: only the magazine, feed, recoil and suppressor mods.
  { range: 16, mods: mods('extMag', 'fastReload', 'beltFed', 'recoilBooster', 'suppressor'), own: ['extraBounces', 'deepTeeth'] }, SawGun);

// Ripper: the Buzzsaw Launcher's upgrade. One saw, RIP_R m across the half of it, and the gun holds no other: it flies
// out as a Buzzsaw's blade does (skipping off the arena, cutting on through whatever it hurts, with no limit to its
// hits: the same thing at most once every SAW_REHIT s) for RIP_OUT of the gun's reload, then turns round wherever it is
// and flies straight home to the muzzle through everything, cutting what it passes again on the way. The gun is
// loaded again when the reload is up, which is when the saw is back. A blade held up knocks it down on the way out.
// The saw is the server's (rounds are not predicted): the gun steers it home from its own step.
// On the way out, once it has touched anything, it hunts: it curves (at most RIP_CURVE rad a tick) for the nearest
// enemy within RIP_SEEK m, so it buzzes round a target until it turns for home.
export const RIP_DMG = 24, RIP_R = 0.62, RIP_OUT = 0.75, RIP_BOUNCES = 14, RIP_SEEK = 10;
const RIP_HOME = 40, RIP_CATCH = 1.1, RIP_CURVE = 0.2;
{
  const teeth = Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return box(0.08, 0.06, Math.cos(a) * (RIP_R - 0.03), Math.sin(a) * (RIP_R - 0.03), a); });
  const def = {
    cat: 'proj', predict: false, bullet: true, gravityScale: 0.05, density: 0.5, friction: 0, restitution: 1, linearDamping: 0, angularDamping: 0,
    ttl: 6, shapes: [ngon(12, RIP_R - 0.08), ...teeth, circle(0.16)],
    look: sawLook(RIP_R + 0.05, 44, 0.055, { metal: 'enamel', tint: 0xd8761c }),
    finish: { metal: 'steel', detail: 'plain', rust: 0 }, hit: sawHit, saw: { hits: Infinity, bounces: RIP_BOUNCES, dmg: RIP_DMG, deflect: false, seek: 0 },
  };
  defineKind('ripSaw', { glow: { color: 0xffb070, radius: 1.6, intensity: 0.7, light: false }, ...def });
  defineKind('ripSaw' + QUIET, def);
}
gunKind('ripper', { len: 1.5, thick: 0.62, mag: [0.4, 0.09], mass: 1.5, metal: 'iron' });
// Its top tier: a row of big saw teeth down the housing's back.
goldFittings('ripper', [0, 1, 2, 3].map((i) => poly([[0.74 + i * 0.18, -0.295], [0.92 + i * 0.18, -0.295], [0.92 + i * 0.18, -0.43]])));

class RipGun extends SawGun {
  launch(o, data = {}) {
    const ent = super.launch(o, data);
    if (!ent) return ent;
    if (this.saw && !this.saw.gone) this.sim.despawn(this.saw);
    const life = sec(this.gun.reload);
    this.saw = ent; this.sawTurn = this.sim.tick + Math.round(life * (this.has('longThrow') ? LONG_THROW : RIP_OUT)); this.sawEnd = this.sim.tick + life;
    return ent;
  }

  step() {
    super.step();
    const saw = this.saw, sim = this.sim;
    if (!saw) return;
    if (saw.gone || saw.data.spent) { this.saw = null; return; }
    if (sim.tick < this.sawTurn) {
      // Hunting on the way out: bend the flight towards the nearest enemy, keeping the pace.
      if (!saw.data.touched) return;
      const p = saw.body.getPosition(), foe = nearestFoe(sim, p.x, p.y, RIP_SEEK * (saw.scale || 1), this.pid);
      if (!foe) return;
      const v = saw.body.getLinearVelocity(), sp = Math.max(v.length(), 1), want = saw.data.speed || sp;
      const cur = Math.atan2(v.y, v.x), to = Math.atan2(foe.y - p.y, foe.x - p.x);
      let turn = to - cur;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const a = cur + Math.max(-RIP_CURVE, Math.min(RIP_CURVE, turn));
      saw.body.setLinearVelocity(Vec2(Math.cos(a) * want, Math.sin(a) * want));
      return;
    }
    const body = saw.body, d = saw.data, p = body.getPosition();
    if (!d.back) {
      // Round it turns: a ghost from here on, and what it cut on the way out may be cut again.
      d.back = 1; d.hit = {};
      for (let f = body.getFixtureList(); f; f = f.getNext()) f.setSensor(true);
      body.setGravityScale(0);
      sim.emit({ t: 'spark', x: p.x, y: p.y, c: 0xffb070 });
    }
    const gun = this.ent.body, m = this.muzzle(gun.getAngle(), this.gun.len), dx = m.x - p.x, dy = m.y - p.y, dist = Math.hypot(dx, dy);
    if (dist < RIP_CATCH * this.mech.scale || sim.tick >= this.sawEnd) { d.spent = 1; sim.despawn(saw); this.saw = null; return; }
    // (Never slower than it must go to be home when the gun is loaded.)
    const sp = Math.max(RIP_HOME, dist / Math.max(1, this.sawEnd - sim.tick) * TICK_RATE);
    body.setLinearVelocity(Vec2(dx / dist * sp, dy / dist * sp));
    // What it passes through on the way: every enemy mech and every breakable thing, once every SAW_REHIT.
    const r = RIP_R * (saw.scale || 1);
    for (const ent of sim.entsInCircle(p.x, p.y, r + 0.5)) {
      if (ent === saw || ent.mech === this.mech || ent.kind.fx || ent.kind.cat === 'proj' || ent.isGround) continue;
      if (ent.mech ? !ent.mech.alive || !(ent.kind.vital || ent.kind.hull) : ent.hp == null) continue;
      const key = ent.mech ? -ent.mech.pid : ent.id, last = d.hit[key];
      if (last != null && sim.tick - last < SAW_REHIT) continue;
      d.hit[key] = sim.tick;
      sim.damage(ent.mech ? ent.mech.core : ent, RIP_DMG * (this.has('keenReturn') ? KEEN_RETURN : 1) * (saw.scale || 1), this.pid, 'kinetic', p.x, p.y);
      sim.emit({ t: 'spark', x: p.x, y: p.y, c: 0xffd9a0 });
    }
  }
}

export const Ripper = variant('ripper', 'buzzsaw', 3, 'Ripper',
  `Throws one huge saw, ${RIP_R * 2} m across: ${RIP_DMG} damage a hit, with no limit to its hits. It skips off walls up to ${RIP_BOUNCES} times and cuts on through whatever it hurts; once it has touched anything it curves after the nearest enemy within ${RIP_SEEK} m, buzzing round them. Then it turns and flies straight back to the gun through everything, cutting what it passes again. One saw: the gun cannot fire until it is back (3 s). A blade held up knocks it down on the way out.`,
  { kind: 'ripper', round: 'ripSaw', speed: 30, rate: 0.4, mag: 1, reload: 3, jitter: 0.004, recoil: 9, len: 1.55 },
  { range: 16, tags: ['ranged', 'heavy'], mods: mods('fastReload', 'recoilBooster', 'suppressor'), own: ['longThrow', 'keenReturn'] }, RipGun);

// Twin Miniguns: the Akimbo's upgrade, a minigun on each side of the aim line firing in turn. The barrels must be
// spun up before the first round after any pause (gun.spin ticks, as a belt's, and they spin down as fast), the
// spread is wide, and the pair is the heaviest thing a mech can swing.
gunKind('twinMiniguns', { len: 1.85, thick: 0.3, mag: [0.26, 0.22], mass: 2.6, twin: 0.3 });
// Its top tier, as the Akimbo's: a prong outside each muzzle, fins on the outer side of each barrel (clear of the
// lower one's magazine), and a bar joining the muzzles.
goldFittings('twinMiniguns', [
  prong(1.85, -0.3, 0.15, -1, 1), prong(1.85, 0.3, 0.15, 1, 1),
  fin(0.9, 0.45, -1, 0.14, 0.1), fin(1.1, 0.45, -1, 0.12, 0.08),
  fin(1.25, 0.45, 1, 0.14, 0.1), fin(1.45, 0.45, 1, 0.12, 0.08),
  rect(1.6, 1.7, -0.165, 0.165),
]);
export const TwinMiniguns = variant('twinMiniguns', 'akimbo', 3, 'Twin Miniguns',
  '2 miniguns firing in turn: 40 shots a second, 300 rounds, 5 s reload. They take 0.5 s to spin up before the first shot after any pause. Very wide spread, and very heavy to swing.',
  { kind: 'twinMiniguns', round: 'bulletSmall', speed: 60, rate: 1 / 40, alt: true, twin: 0.3, mag: 300, reload: 5, jitter: 0.07, recoil: 0.5, len: 1.9, spin: sec(0.5) },
  { range: 14, tags: ['ranged', 'heavy'], own: ['beltFed', 'stabiliser'] });

// Flamethrower (id 'napalm', from when it threw burning jelly): a roaring jet of fire. It blows twenty puffs of flame
// a second straight down the aim line, out to about 10 m. Each starts as narrow as the nozzle and
// billows as it goes, from FLAME_R0 to FLAME_R1 m across its radius, slowing in the air (FLAME_DRAG) and rising a
// little. A puff is fire, not a round: it goes through mechs and round blades, searing every enemy mech whose hull it
// washes over, in the open, once for FLAME_DMG energy damage and FLAME_BURN of fuel on their fire (all times the
// shot's scale). Only the arena and crates stop it: it rolls along them, and burns what breaks. A field turns it.
export const FLAME_DMG = 3, FLAME_BURN = 4, FLAME_SPEED = 30, FLAME_DRAG = 2.2, FLAME_TTL = 0.65;
export const FLAME_R0 = 0.4, FLAME_R1 = 1.7;
const FLAME_HULL = 0.5;     // m from a mech's core to its hull, about (times its scale)
const FLAME_EVERY = 2;      // ticks between looks at what it washes over
// A kind of flame puff, by its numbers `f`: { dmg, burn, drag, ttl, r0, r1 }. Returns its radius (m, at scale 1) at
// `t` (0..1) of its life: quick to open, then slower. The client draws it by this. Thick Fuel (data.thick) trades some
// of its heat for fuel.
function flameKind(name, f) {
  const dmg = (d) => f.dmg * (d.thick ? THICK_SEAR : 1), burn = (d) => f.burn * (d.thick ? THICK_FUEL : 1);
  const radius = (t) => f.r0 + (f.r1 - f.r0) * Math.min(1, Math.max(0, t)) ** 0.7;
  defineKind(name, {
    cat: 'proj', elem: 'fire', predict: false, bullet: true, gravityScale: -0.06, density: 0.12, restitution: 0.1, friction: 0,
    linearDamping: f.drag, ttl: f.ttl, fixedRotation: true, mask: CAT.MAP | CAT.PROP,
    shapes: [circle(0.14)],
    finish: { metal: 'copper', detail: 'plain', rust: 0 },
    // Drawn as fire by the browser (modfx.js drawPuffs), never as a body.
    flame: { ttl: f.ttl, radius, dmg: f.dmg, burn: f.burn },
    tick(sim, ent) {
      const age = sim.tick - ent.born;
      if (!sim.auth || age % FLAME_EVERY) return;
      const p = ent.body.getPosition(), k = ent.scale || 1, R = radius(age / ent.ttl) * k, by = sim.creditOf(ent), d = ent.data;
      const seared = d.seared ||= [];
      for (const mech of sim.mechs.values()) {
        if (!mech.alive || mech.pid === ent.owner || mech.core.gone || seared.includes(mech.pid)) continue;
        const c = mech.core.body.getPosition();
        if (Math.hypot(c.x - p.x, c.y - p.y) > R + FLAME_HULL * mech.scale || sim.raycast(p.x, p.y, c.x, c.y, (o) => !!o.isGround)) continue;
        seared.push(mech.pid);
        // Where it struck the hull, on the side the flame came from.
        const dx = p.x - c.x, dy = p.y - c.y, dd = Math.hypot(dx, dy) || 1, h = Math.min(dd, FLAME_HULL * mech.scale);
        sim.damage(mech.core, dmg(d) * k, by, 'energy', c.x + (dx / dd) * h, c.y + (dy / dd) * h);
        ignite(sim, mech, burn(d) * k, by);
      }
    },
    // A crate or other breakable thing in its way burns, once a puff. Wood only scorches at the touch (a third of
    // the puff's damage): the rest goes into setting it alight (props.js kindle), so a crate under the jet stands
    // long enough to be seen burning.
    hit(sim, ent, other, point) {
      if (!other || other.mech || other.hp == null || ent.data.lit) return;
      const d = ent.data;
      d.lit = 1;
      const k = ent.scale || 1, by = sim.creditOf(ent), wood = other.kind.flammable;
      if (wood) kindle(sim, other, burn(d) * k, by);
      sim.damage(other, (wood ? dmg(d) / 3 : dmg(d) + burn(d)) * k, by, 'energy', point.x, point.y);
    },
  });
  return radius;
}
export const flameRadius = flameKind('flamePuff', { dmg: FLAME_DMG, burn: FLAME_BURN, drag: FLAME_DRAG, ttl: FLAME_TTL, r0: FLAME_R0, r1: FLAME_R1 });
// High Pressure's puff: the same fire, JET_WIDTH as wide. A kind of its own, so the browser draws it as wide as it burns.
flameKind('flameJet', { dmg: FLAME_DMG, burn: FLAME_BURN, drag: FLAME_DRAG, ttl: FLAME_TTL, r0: FLAME_R0 * JET_WIDTH, r1: FLAME_R1 * JET_WIDTH });
// A short nozzle on a fat fuel tank.
gunKind('napalm', { len: 1.5, thick: 0.2, mag: [0.3, 0.2], mass: 0.9, metal: 'iron' });

export const Flamethrower = variant('napalm', 'dragonsBreath', 3, 'Flamethrower',
  `A jet of fire that widens as it goes, out to about 10 m. 20 bursts of flame a second, 4 s of fuel, 2 s refill. Each does ${FLAME_DMG} energy damage and builds up the target's burn: keep it on them and they go on burning for seconds after. It washes through mechs and past blades; only walls, crates and shields stop it.`,
  { kind: 'napalm', round: 'flamePuff', speed: FLAME_SPEED, rate: 0.05, mag: 80, reload: 2, jitter: 0.07, recoil: 0.12, len: 1.55 },
  // Fuel, not rounds: only the tank and feed mods mean anything to it.
  { range: 10, mods: mods('extMag', 'fastReload', 'beltFed'), own: ['highPressure', 'thickFuel'] });

// Inferno Lance: the Flamethrower with the valve taken off, and the upgrade on from it.
// The same fire, thrown four times as far: LANCE_SPEED m/s
// out of the nozzle and slow to lose it (LANCE_DRAG), so the jet reaches about LANCE_RANGE m before it gutters, a
// second after it left, as wide as a mech is tall by then. Each puff does two thirds of what the Flamethrower's does. It pays in
// fuel (3 s of it, and a long refill) and in kick: the jet shoves the mech back the whole time it burns.
export const LANCE_SPEED = 62, LANCE_DRAG = 1, LANCE_TTL = 1.1, LANCE_DMG = 2, LANCE_BURN = 3;
export const LANCE_RANGE = Math.round((LANCE_SPEED / LANCE_DRAG) * (1 - Math.exp(-LANCE_DRAG * LANCE_TTL)));
flameKind('lancePuff', { dmg: LANCE_DMG, burn: LANCE_BURN, drag: LANCE_DRAG, ttl: LANCE_TTL, r0: 0.45, r1: 2.3 });
// A long lance of a nozzle on two fuel tanks.
gunKind('infernoLance', { len: 2.3, thick: 0.24, mag: [0.5, 0.3], mass: 1.5, metal: 'iron' });

export const InfernoLance = variant('infernoLance', 'napalm', 2, 'Inferno Lance',
  `A flamethrower with the valve taken off: a jet of fire about ${LANCE_RANGE} m long, as wide as a mech by the far end. 20 bursts of flame a second, each ${LANCE_DMG} energy damage and more burn on the target. 3 s of fuel, 3 s refill, and it shoves you backwards the whole time it burns. Only walls, crates and shields stop it.`,
  { kind: 'infernoLance', round: 'lancePuff', speed: LANCE_SPEED, rate: 0.05, mag: 60, reload: 3, jitter: 0.035, recoil: 0.4, len: 2.35 },
  { range: LANCE_RANGE, mods: mods('extMag', 'fastReload', 'beltFed'), own: ['thickFuel', 'recoilBrace'] });

