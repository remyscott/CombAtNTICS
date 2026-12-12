// Energy guns: no ammunition, no reloading, they drink from the battery instead.
//   Plasma Pistol   quick bolts, a few energy each
//     -> Beam       a continuous ray while the key is held; damage per second follows its power setting
//     -> Pulse      hold to charge, release a lance that strikes at once and bursts where it lands
//        -> Pulse Repeater   two chambers charging in turn: automatic lances
// Bolts are bodies that die on the first thing they touch; blades and props swat them. Guns and turrets stop nothing.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, dualKinds, box, circle } from '../../kinds.js';
import { DT, FLAG, sec } from '../../constants.js';
import { Part } from '../part.js';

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

turret('plasmaGun', [box(0.3, 0.1, 0.8, 0), box(0.14, 0.17, 0.5, 0), box(0.08, 0.14, 1.06, 0, 0, { finish: { metal: 'copper', detail: 'plain' } })]);

defineKind('plasmaBolt', {
  cat: 'proj', predict: false, bullet: true, gravityScale: 0, density: 0.4, restitution: 0, ttl: 1.4,
  shapes: [circle(0.1)],
  finish: { metal: 'brass', detail: 'plain' },
  glow: { color: 0x58e0ff, radius: 1.5, intensity: 1, light: false },
  // Anything solid stops a bolt. Blades block it for free; cores and props take the damage.
  hit(sim, ent, other, point) {
    if (other) sim.damage(other, 10 * ent.scale, ent.owner, 'energy', point.x, point.y);   // a bigger mech fires bigger bolts
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x58e0ff });
    sim.despawn(ent);
  },
});

export class Plasma extends Part {
  static meta = {
    id: 'plasma', slot: 'weapon', class: 'energy', name: 'Plasma Pistol', range: 15, cost: 1,
    energy: 3, speed: 60,
    desc: 'Quick bolts of plasma: 10 damage and 3 energy each, as fast as you like until the battery says no.',
    facts: '10 damage · 3 energy a shot',
    tags: ['ranged'],
  };

  build() { mount(this, 'plasmaGun'); this.v = [0]; }   // [cooldown ticks]

  step() {
    const body = this.ent.body;
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    if (this.v[0] > 0) this.v[0]--;
    if (!this.held() || this.v[0] > 0 || !this.spend(this.meta.energy)) return;
    this.v[0] = sec(0.15);
    const a = body.getAngle(), m = this.muzzle(a, 1.2), cv = this.core.getLinearVelocity();
    this.kick(-m.dx * 0.4, -m.dy * 0.4);
    this.fx('shot', { w: 'plasma', x: m.x, y: m.y });
    this.shoot('plasmaBolt', { x: m.x, y: m.y, angle: a, vx: m.dx * this.meta.speed + cv.x * 0.5, vy: m.dy * this.meta.speed + cv.y * 0.5 });
  }
}

// ---- beam --------------------------------------------------------------------------------------------------

const BEAM_RANGE = 400, BEAM_MUZZLE = 1.45;   // further than the arena is wide: it stops at the first solid thing

// `beam` tells the scene where and how to draw the ray while the owner's BEAM flag is up.
const BEAM = { range: BEAM_RANGE, muzzle: BEAM_MUZZLE, color: 0x58e0ff };
turret('beamGun', [box(0.42, 0.09, 0.95, 0), box(0.16, 0.2, 0.52, 0), box(0.06, 0.16, 1.4, 0, 0, { finish: { metal: 'copper', detail: 'plain' } })], { beam: BEAM });

export class Beam extends Part {
  static meta = {
    id: 'beam', slot: 'weapon', class: 'energy', parent: 'plasma', name: 'Beam', range: 30, cost: 2,
    beam: BEAM,
    desc: 'A continuous ray while you hold the trigger. It cannot miss and cannot be dodged, only blocked; what it does is whatever power you feed it.',
    facts: 'no range limit · damage follows power',
    // 2.2 damage per energy: the default 20/s burns 44 hull a second, and no reactor keeps that up for long.
    power: { label: 'Beam', unit: 'damage/s', k: 2.2, min: 8, max: 40, flat: 20, pct: 16 },
    tags: ['ranged'],
  };

  build() { mount(this, 'beamGun'); this.v = [0]; this.acc = 0; this.target = null; }   // [1 while the ray is on]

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
    const hit = dps > 0 ? beamHit(this.sim, this.mech, a, this.meta.beam, from) : null;
    const ent = hit && !hit.ent.isGround ? hit.ent : null;
    // Damage is dealt in lumps ten times a second, so the hit sparks and numbers stay readable.
    if (ent !== this.target) { this.acc = 0; this.target = ent; }
    if (!ent) return;
    this.acc += dps * DT;
    if (this.sim.tick % 6 === 0 && this.acc > 0) { this.sim.damage(ent, this.acc, this.pid, 'energy', hit.x, hit.y); this.acc = 0; }
  }

  flags() { return this.v[0] ? FLAG.BEAM : 0; }
}

// Where a mech's beam ends: the first solid thing along `angle` from its muzzle that is not part of itself and
// not a projectile. Returns the raycast hit or null (clear to full range). The scene calls this too.
// A raised deflector field stops it at the field's edge, anywhere on the field: the hit is on that mech (its
// shield pays for it), marked `shield`.
// `from` is where the ray starts: the core, unless the caller draws the mech somewhere else (the scene shows mechs
// a little in the past, and the ray has to start where the beam is drawn or it ends short of what it is seen to hit).
export function beamHit(sim, mech, angle, beam, from = mech.core.body.getPosition()) {
  const p = from, dx = Math.cos(angle), dy = Math.sin(angle);
  let best = sim.raycast(p.x, p.y, p.x + dx * beam.range, p.y + dy * beam.range,
    (ent) => ent.isGround || (ent.mech !== mech && ent.kind.cat !== 'proj' && !ent.kind.noProj));
  let reach = best ? best.fraction * beam.range : beam.range;
  for (const other of sim.mechs.values()) {
    if (other === mech || !other.alive) continue;
    const field = other.modules.find((m) => m.fieldRadius && m.active());
    if (!field) continue;
    const c = other.core.body.getPosition(), R = field.fieldRadius();
    const fx = p.x - c.x, fy = p.y - c.y, b = fx * dx + fy * dy, cc = fx * fx + fy * fy - R * R;
    if (cc <= 0) continue;   // fired from inside the field
    const disc = b * b - cc;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t >= reach) continue;
    reach = t;
    const x = p.x + dx * t, y = p.y + dy * t;
    best = { ent: other.core, x, y, nx: (x - c.x) / R, ny: (y - c.y) / R, fraction: t / beam.range, shield: true };
  }
  return best;
}

// ---- pulse -------------------------------------------------------------------------------------------------

// The pulse capacitor. You choose how much energy a second goes into it (the gun's power setting); one charge unit
// is CHARGE_UNIT of energy. It leaks, and the leak grows as the square of what it holds, so every feed rate has a
// level it tops out at: about 2.4 units at 10 energy/s, 4.3 at 28, and the 6-unit ceiling at 60 (which takes a
// reactor that can deliver it: thorium feeds 30/s at most, plutonium 45).
const CHARGE_COST = 28, CHARGE_UNIT = 30.8;   // the default feed, energy/s; energy per charge unit
const CHARGE_LEAK = 0.05;                     // charge units lost per second, times the charge squared

// `chargeAt`: where the scene draws the gathering charge while the owner's CHARGE flag is up.
turret('pulseGun', [box(0.36, 0.14, 0.9, 0), box(0.18, 0.22, 0.55, 0), box(0.1, 0.2, 1.28, 0, 0, { finish: { metal: 'copper', detail: 'plain' } })], { chargeAt: 1.45 });

const PULSE_RANGE = 30;
const CHARGE_MAX = 6;   // charge units the capacitor can hold at all

// The lance: from the muzzle straight to the first solid thing, at once. It strikes that, then bursts. `c` is the
// charge (0..CHARGE_MAX); (ox, oy) moves where it is drawn leaving from (twin barrels). Server only.
function lance(part, c, angle, m, ox = 0, oy = 0) {
  const sim = part.sim, p = part.core.getPosition(), k = part.mech.scale;
  const hit = beamHit(sim, part.mech, angle, { range: PULSE_RANGE });
  const d = hit ? hit.fraction * PULSE_RANGE : PULSE_RANGE;
  const ex = p.x + m.dx * Math.max(0, d - 0.1), ey = p.y + m.dy * Math.max(0, d - 0.1);
  sim.emit({ t: 'pulseBeam', pid: part.pid, x: m.x + ox, y: m.y + oy, x2: ex, y2: ey, c: Math.round(c * 100) / 100 });
  if (hit && !hit.ent.isGround) {
    sim.damage(hit.ent, (10 + 30 * c) * k, part.pid, 'energy', hit.x, hit.y);
    if (!hit.ent.gone && hit.ent.body.isDynamic()) {
      const j = 2 + 7 * Math.min(c, 3);
      hit.ent.body.applyLinearImpulse(Vec2(m.dx * j, m.dy * j), Vec2(hit.x, hit.y), true);
    }
  }
  // The blast spares the one who fired it (and so the shooter's own prediction stays true).
  sim.explode(ex, ey, 2.4 + 2 * Math.min(c, 2) + 0.8 * Math.max(0, c - 2), (12 + 28 * c) * k, 2 + 9 * Math.min(c, 3), part.pid, 'blast', part.mech);
}

export class Pulse extends Part {
  static meta = {
    id: 'pulse', slot: 'weapon', class: 'energy', parent: 'plasma', name: 'Pulse', range: 24, cost: 2,
    energy: CHARGE_COST, reach: PULSE_RANGE, chargeMax: CHARGE_MAX, scope: true,
    desc: 'Hold to charge, release to fire: a lance of light that crosses the arena at once and bursts where it lands. You set how much energy a second goes into its capacitor. It will build for many seconds, but the capacitor leaks faster the more it holds, so a harder feed charges quicker and tops out higher.',
    facts: `instant · 10 damage + 30 per charge + blast · a charge is ${Math.round(CHARGE_UNIT)} energy · up to ${CHARGE_MAX} charges`,
    power: { label: 'Charge', unit: 'energy/s into the capacitor', k: 1, min: 10, max: 60, flat: CHARGE_COST, pct: 20 },
    tags: ['ranged'],
  };

  build() { mount(this, 'pulseGun'); this.v = [0, 0]; }   // [cooldown ticks, charge 0..CHARGE_MAX]

  step() {
    const body = this.ent.body, v = this.v;
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    if (v[0] > 0) v[0]--;
    if (this.held() && v[0] === 0) {
      // Charging pays as it goes at the chosen feed, and never takes the last of the battery (no brownout). The
      // leak runs all the while: out of energy, the charge drains away again.
      const fed = this.mech.energy > this.wantedRate() * DT + 0.01 ? this.power() : 0;
      v[1] = Math.max(0, Math.min(CHARGE_MAX, v[1] + (fed / CHARGE_UNIT - CHARGE_LEAK * v[1] * v[1]) * DT));
      if (v[1] > 0) return;
    }
    if (v[1] <= 0) return;
    const c = v[1];
    v[1] = 0; v[0] = sec(0.5);
    const a = body.getAngle(), m = this.muzzle(a, 1.4);
    const kick = 0.5 + 3 * Math.min(c, 3);
    this.kick(-m.dx * kick, -m.dy * kick);
    this.fx('shot', { w: 'pulse', x: m.x, y: m.y });
    if (this.sim.auth) lance(this, c, a, m);
  }

  charge() { return this.v[1] / CHARGE_MAX; }
  cooldown() { return this.v[0] / sec(0.5); }
  flags() { return this.v[1] > 0 ? FLAG.CHARGE : 0; }
}

// ---- pulse repeater ----------------------------------------------------------------------------------------

turret('pulseTwin', [
  box(0.36, 0.07, 0.9, -0.15), box(0.36, 0.07, 0.9, 0.15), box(0.2, 0.26, 0.55, 0),
  box(0.08, 0.1, 1.3, -0.15, 0, { finish: { metal: 'copper', detail: 'plain' } }), box(0.08, 0.1, 1.3, 0.15, 0, { finish: { metal: 'copper', detail: 'plain' } }),
], { chargeAt: 1.45 });

const TWIN_TIME = 0.8, TWIN_CHARGE = 0.5, TWIN_COST = 14;   // seconds a chamber takes; the charge it fires at; energy/s per chamber

export class PulseRepeater extends Part {
  static meta = {
    id: 'pulseAuto', slot: 'weapon', class: 'energy', parent: 'pulse', name: 'Pulse Repeater', range: 24, cost: 3,
    energy: TWIN_COST * 2, reach: PULSE_RANGE,
    desc: 'Two chambers, charging half a beat apart. Hold the trigger and each fires the moment it is full while the other is still building: a lance every 0.4 seconds for as long as the battery lasts.',
    facts: `automatic · a ${10 + 30 * TWIN_CHARGE}-damage lance + blast every ${TWIN_TIME / 2} s · ${TWIN_COST * 2} energy/s`,
    tags: ['ranged'],
  };

  // v: the two chambers, 0..1 full. The second starts half a cycle behind (negative = not started yet).
  build() { mount(this, 'pulseTwin'); this.v = [0, -0.5]; }

  step() {
    const body = this.ent.body, v = this.v;
    this.trackAngle(body, this.holdAngle(body), 40, 2.5, 30);
    if (!this.held() || this.mech.brownout) { v[0] = 0; v[1] = -0.5; return; }
    for (let i = 0; i < 2; i++) {
      if (!this.drain(TWIN_COST)) continue;   // out of energy: this chamber holds what it has
      v[i] += DT / TWIN_TIME;
      if (v[i] < 1) continue;
      v[i] = 0;
      const a = body.getAngle(), m = this.muzzle(a, 1.4);
      const side = (i ? 0.15 : -0.15) * this.mech.scale, ox = -m.dy * side, oy = m.dx * side;
      this.kick(-m.dx * 1.2, -m.dy * 1.2);
      this.fx('shot', { w: 'pulse', x: m.x + ox, y: m.y + oy });
      if (this.sim.auth) lance(this, TWIN_CHARGE, a, m, ox, oy);
    }
  }

  charge() { return Math.max(0, this.v[0], this.v[1]); }
  flags() { return this.v[0] > 0 || this.v[1] > 0 ? FLAG.CHARGE : 0; }
}
