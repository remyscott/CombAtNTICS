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
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, dualKinds, box } from '../../kinds.js';
import { BTN, FLAG, sec } from '../../constants.js';
import { Part, hash01 } from '../part.js';

// ---- rounds ------------------------------------------------------------------------------------------------

// The first thing a round hits starts its last half second.
function spend(sim, ent, _other, point) {
  if (ent.data.spent) return;
  if (sim.auth) sim.mark(ent, point.x, point.y);
  ent.data.spent = 1;
  ent.born = sim.tick; ent.ttl = sec(0.5);
  sim._timed.add(ent);
}

// `tracer` and `glow` are for the eye only: the streak a round trails (length in seconds of flight, width in m)
// and the halo round it.
function round(name, { w, h, density, dmg, min, ttl = 2.2, objectDmg = 1, hit = spend, tracer = {} }) {
  const tw = Math.max(0.07, h * 0.8);
  defineKind(name, {
    tracer: { t: 0.035, w: tw, color: 0xffc860, ...tracer },
    // Only the big rounds carry a halo (never a light of their own): the tracer is what shows the small ones.
    ...(h >= 0.18 ? { glow: { color: tracer.color ?? 0xffb040, radius: 0.5 + tw * 3, light: false, intensity: 0.9 } } : {}),
    cat: 'proj', predict: false, bullet: true, gravityScale: 0.3, density, friction: 0.3, restitution: 0.15, ttl, objectDmg,
    linearDamping: 0.05,
    shapes: [box(w / 2, h / 2, 0, 0, 0, { dmg, min })],
    finish: { metal: 'brass', detail: 'plain', rust: 0 },
    hit,
  });
}
// Mass = w x h x density; a hit's impulse is about mass x closing speed.
round('bullet', { w: 0.22, h: 0.1, density: 1.5, dmg: 5.5, min: 1.5 });            // 33 g
round('bulletSmall', { w: 0.16, h: 0.08, density: 1.5, dmg: 5, min: 1.3, ttl: 1.4 });   // 19 g
round('pellet', { w: 0.11, h: 0.09, density: 1.6, dmg: 8, min: 1, ttl: 1.2 });   // 16 g
round('slug', { w: 0.34, h: 0.18, density: 2, dmg: 4.2, min: 2.5, ttl: 3 });       // 122 g
round('shell', { w: 0.62, h: 0.42, density: 2.2, dmg: 5.5, min: 4, ttl: 4, objectDmg: 2.5 });   // 570 g
round('sniperRound', { w: 0.3, h: 0.08, density: 1.5, dmg: 18, min: 3, ttl: 2.5, tracer: { t: 0.06, w: 0.1, color: 0xbfe8ff } });   // 36 g

round('amrRound', { w: 0.4, h: 0.12, density: 1.6, dmg: 16, min: 3, ttl: 2.5, objectDmg: 3, tracer: { t: 0.07, w: 0.14, color: 0xbfe8ff } });   // 77 g
// High explosive: no impact damage to speak of; it bursts on the first thing it touches.
round('heShell', {
  w: 0.62, h: 0.42, density: 1.6, dmg: 0.5, min: 4, ttl: 4,
  hit(sim, ent, _other, point) {
    if (sim.auth) sim.mark(ent, point.x, point.y);
    sim.explode(point.x, point.y, 4.5, 60, 14, ent.owner);
    sim.despawn(ent);
  },
});

// ---- gun bodies --------------------------------------------------------------------------------------------

// A barrel along +x from just outside the core, a receiver behind it and a magazine under it. `mass` is what
// the loaded gun weighs; most of it sits in the magazine.
function gunKind(name, { len, thick, mag = [0.13, 0.2], mass, metal = 'dark' }) {
  const x0 = 0.5, barrel = len - x0;
  const area = barrel * thick + 0.3 * (thick + 0.12) + 4 * mag[0] * mag[1];
  defineKind(name, {
    cat: 'part', noProj: true, density: mass / area, friction: 0.1, angularDamping: 2, dmg: 0,
    shapes: [
      box(barrel / 2, thick / 2, x0 + barrel / 2, 0),
      box(0.15, thick / 2 + 0.06, x0 + 0.15, 0),
      box(mag[0], mag[1], x0 + 0.22, thick / 2 + mag[1], 0, { finish: { metal: 'brass', detail: 'plain' } }),
    ],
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

// ---- the part ----------------------------------------------------------------------------------------------

const info = (g) => `${g.pellets > 1 ? `${g.pellets} × ` : ''}${g.mag} rounds · ${g.reload} s reload`;

export class Gun extends Part {
  static meta = {
    id: 'gun', slot: 'weapon', class: 'ballistic', name: 'Gun', range: 18, cost: 1,
    desc: 'A plain sidearm. No energy, eight rounds, a real bullet every third of a second.',
    tags: ['ranged'],
    gun: { kind: 'gun', round: 'bullet', speed: 62, rate: 0.3, mag: 8, reload: 1.3, pellets: 1, spread: 0, jitter: 0.012, recoil: 1, len: 1.3 },
  };

  build() {
    const p = this.core.getPosition(), g = this.meta.gun;
    this.ent = this.spawn(this.dualKind(g.kind), { x: p.x, y: p.y, angle: this.index ? Math.PI : 0 });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    // Heavier guns get proportionally stronger aiming motors, so they all track; they just carry more swing.
    this.aimK = Math.max(1, this.ent.body.getInertia() / 0.35);
    this.v = [0, g.mag, 0, 0];   // [ticks to the next shot, rounds left, reload ticks left, shots fired (for spread)]
  }

  step() {
    const body = this.ent.body, v = this.v, g = this.meta.gun, k = this.aimK;
    this.trackAngle(body, this.holdAngle(body), 40 * k, 3 * k, 30 * k);
    if (v[0] > 0) v[0]--;
    if (v[2] > 0) {
      if (--v[2] === 0) { v[1] = g.mag; this.fx('reloaded', { w: this.meta.id }); }
      return;
    }
    if (v[1] <= 0 || (this.justDown(BTN.RELOAD) && v[1] < g.mag)) {
      v[2] = sec(g.reload);
      this.fx('reload', { w: this.meta.id });
      return;
    }
    if (!this.held() || v[0] > 0) return;
    v[0] = sec(g.rate); v[1]--; v[3] = (v[3] + 1) % 4096;

    const a0 = body.getAngle(), m = this.muzzle(a0, g.len), cv = this.core.getLinearVelocity();
    for (let i = 0; i < g.pellets; i++) {
      // Even fan across the spread, plus each round's own error. Rolled from the shot count so the server and
      // the shooter's own prediction agree on where every round goes.
      const fan = g.pellets > 1 ? (i / (g.pellets - 1) - 0.5) * g.spread : 0;
      const a = a0 + fan + (hash01(v[3] * 37 + i, this.pid) - 0.5) * 2 * g.jitter;
      const sp = g.speed * (g.pellets > 1 ? 0.9 + 0.2 * hash01(v[3] * 53 + i, this.pid + 7) : 1);
      this.shoot(g.round, { x: m.x, y: m.y, angle: a, vx: Math.cos(a) * sp + cv.x, vy: Math.sin(a) * sp + cv.y });
    }
    this.kick(-m.dx * g.recoil, -m.dy * g.recoil);
    this.fx('shot', { w: this.meta.id, x: m.x, y: m.y });
  }

  flags() { return this.v[2] > 0 ? FLAG.RELOAD : 0; }
  cooldown() { return this.meta.gun.rate >= 0.3 ? this.v[0] / sec(this.meta.gun.rate) : 0; }
  ammo() { const g = this.meta.gun; return { n: this.v[1], max: g.mag, reload: this.v[2] > 0 ? 1 - this.v[2] / sec(g.reload) : 0 }; }
}
Gun.meta.facts = info(Gun.meta.gun);

const variant = (id, parent, cost, name, desc, gun, extra = {}) => {
  const g = { ...Gun.meta.gun, ...gun };
  return class extends Gun { static meta = { ...Gun.meta, id, parent, cost, name, desc, gun: g, facts: info(g), ...extra }; };
};

export const Smg = variant('smg', 'gun', 2, 'SMG',
  'Twelve small rounds a second from a thirty-round stick. Sprays; best up close.',
  { kind: 'smg', round: 'bulletSmall', speed: 56, rate: 0.083, mag: 30, reload: 1.7, jitter: 0.055, recoil: 0.45, len: 1.25 }, { range: 13 });

export const Minigun = variant('minigun', 'smg', 3, 'Minigun',
  'Twenty rounds a second, a hundred and fifty in the drum, and it weighs like it. A wall of lead with a long reload.',
  { kind: 'minigun', round: 'bulletSmall', speed: 60, rate: 0.05, mag: 150, reload: 3.4, jitter: 0.05, recoil: 0.5, len: 1.95 }, { range: 15, tags: ['ranged', 'heavy'] });

export const Shotgun = variant('shotgun', 'gun', 2, 'Shotgun',
  'Eight pellets in a tight fan. Brutal at arm\'s length, a tickle across the room. Four shells.',
  { kind: 'shotgun', round: 'pellet', speed: 54, rate: 0.85, mag: 4, reload: 2.1, pellets: 8, spread: Math.PI / 9, jitter: 0.03, recoil: 3.2, len: 1.55 }, { range: 8 });

export const SawedOff = variant('sawedOff', 'shotgun', 2, 'Sawed-Off',
  'Both barrels, fourteen pellets each, across a quarter turn. Two shots, then a reload. The kick throws you back.',
  { kind: 'sawedOff', round: 'pellet', speed: 50, rate: 0.3, mag: 2, reload: 1.9, pellets: 14, spread: Math.PI / 3.2, jitter: 0.05, recoil: 5.5, len: 1.1 }, { range: 5 });

export const Heavy = variant('heavy', 'gun', 2, 'Heavy',
  'A slow gun throwing slugs four times a bullet\'s weight. Each one shoves what it hits. Five rounds.',
  { kind: 'heavy', round: 'slug', speed: 50, rate: 0.5, mag: 5, reload: 2.3, jitter: 0.008, recoil: 3, len: 1.85 }, { range: 20, tags: ['ranged', 'heavy'], scope: true });

export const Cannon = variant('cannon', 'heavy', 3, 'Cannon',
  'One shell the size of your head. It breaks crates, throws mechs across the arena, and throws you the other way.',
  { kind: 'cannon', round: 'shell', speed: 40, rate: 0.6, mag: 1, reload: 2.6, jitter: 0.004, recoil: 12, len: 2.5 }, { range: 20, tags: ['ranged', 'heavy'], scope: true });

export const Sniper = variant('sniper', 'gun', 2, 'Sniper',
  'A long barrel and a very fast round that hits five times as hard as a bullet. Three shots, one a second.',
  { kind: 'sniper', round: 'sniperRound', speed: 115, rate: 1.25, mag: 4, reload: 2.2, jitter: 0, recoil: 2.4, len: 2.7 }, { range: 30, scope: true });

// ---- the top of each branch ------------------------------------------------------------------------------------

export const Vulcan = variant('vulcan', 'minigun', 3, 'Vulcan',
  'Thirty full-size rounds a second out of a two-hundred-and-forty-round drum. Nothing in front of it stays standing; neither do you if you try to turn quickly.',
  { kind: 'vulcan', round: 'bullet', speed: 66, rate: 0.033, mag: 240, reload: 4.5, jitter: 0.06, recoil: 0.3, len: 2.15 }, { range: 15, tags: ['ranged', 'heavy'] });

export const UltraShotgun = variant('ultraShotgun', 'shotgun', 3, 'Ultra Shotgun',
  'Eighteen pellets a shell and six shells, twice a second. It clears a corridor.',
  { kind: 'ultraShotgun', round: 'pellet', speed: 60, rate: 0.5, mag: 6, reload: 2.2, pellets: 18, spread: Math.PI / 7, jitter: 0.03, recoil: 5, len: 1.65 }, { range: 9, tags: ['ranged', 'heavy'] });

export const UltraUltraShotgun = variant('ultraUltraShotgun', 'ultraShotgun', 3, 'Ultra Ultra Shotgun',
  'Forty pellets a shell. A wall of lead leaves the barrel and you leave the other way.',
  { kind: 'ultraUltraShotgun', round: 'pellet', speed: 60, rate: 0.6, mag: 5, reload: 2.8, pellets: 40, spread: Math.PI / 5, jitter: 0.04, recoil: 11, len: 1.75 }, { range: 9, tags: ['ranged', 'heavy'] });

export const Howitzer = variant('howitzer', 'cannon', 3, 'Howitzer',
  'A high-explosive shell: it bursts on the first thing it touches and takes four and a half metres of arena with it. Mind where you stand.',
  { kind: 'howitzer', round: 'heShell', speed: 36, rate: 0.6, mag: 1, reload: 3.2, jitter: 0.004, recoil: 14, len: 2.6 }, { range: 20, tags: ['ranged', 'heavy'], scope: true });

export const Amr = variant('amr', 'sniper', 3, 'Anti-Materiel Rifle',
  'One enormous round at a hundred and ten metres a second. It goes through crates and most of a mech.',
  { kind: 'amr', round: 'amrRound', speed: 120, rate: 1, mag: 1, reload: 2, jitter: 0, recoil: 5, len: 3.1 }, { range: 32, tags: ['ranged', 'heavy'], scope: true });
