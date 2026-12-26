// Railgun: the top of the sniper branch, and the one gun that uses energy. Pull the trigger and the rails charge
// for a moment from the battery (the charge stalls with the battery empty, and is lost if you let go); full, it
// fires by itself: four very fast, very heavy slugs, one behind another down the barrel in a narrow fan (two degrees across), each of which hurts the way every round does (by the impulse of the
// impact) and goes through the first thing it hits, keeping most of its speed. Then a reload, like the rifle it
// grew out of. Kicks like a mule.
//
// Going through: the slug is a real body, so the hit itself is an ordinary impact. On that first hit its velocity
// is put back to PIERCE_KEEP of what it was just before, and it stops colliding with what it went through (that
// whole mech, by its collision group; a prop, by not colliding with props again). The next thing it touches
// spends it as usual.
//
// Mods (meta.mods; the gun mods that make sense for a charged slug, and two of its own): Fast Capacitors charge in
// FAST_CHARGE ticks instead of CHARGE (the energy a charge takes is the same); Overpenetrate lets each slug go through
// two things, each pass costing it the same share of its speed (a slug's data.pierces, see the slug's hit). (AP Rounds
// is not offered here: the slugs go through anyway.)
import { Vec2 } from 'planck';
import { CAT, FLAG, sec } from '../../constants.js';
import { defineKind, dualKinds, box, poly } from '../../kinds.js';
import { Amr, GUN_MODS, round, strike, variant, goldFittings } from './guns.js';
import { hash01 } from '../part.js';

export const CHARGE = sec(0.9), CHARGE_COST = 30;    // ticks to charge; energy a charge takes
export const FAST_CHARGE = sec(0.65);                 // Fast Capacitors: ticks to charge
export const OVERPEN = 2;                             // Overpenetrate: things a slug goes through
export const HIT_PUSH = 0.35;                         // extra shove on what a slug first hits, as a share of its own momentum
export const BANK_KEEP = 0.35;                        // share of the first slugs' shoves the last slug of a volley gives back
export const SLUG_GAP = 0.8;                         // metres between the slugs of a volley, along the barrel
export const PIERCE_KEEP = 0.85;                     // share of its speed a slug keeps going through something

// Twin rails over a breech, with windows set between the rails that light as it charges (scene: kind.leds).
{
  const mass = 1.3, rail = [1.25, 0.05], x0 = 0.5;
  const area = 2 * 4 * rail[0] * rail[1] + 0.4 * 0.4 + 0.3 * 0.24;
  defineKind('railgun', {
    cat: 'part', noProj: true, density: mass / area, friction: 0.1, angularDamping: 2, dmg: 0,
    // Charge windows (scene.js drawCharge): four dashes set in the gap between the rails, filling from the breech out.
    // heat: the rails themselves glow dull red to white-hot with charge (scene.js drawCharge), and cool after a shot.
    leds: { cells: [1.05, 1.6, 2.15, 2.7].map((x) => [x, 0, 0.22, 0.04]), muzzle: 3.0, secs: CHARGE / sec(1), color: 0xff8a2a, heat: 1, rails: [[1.75, -0.11, 1.25, 0.05], [1.75, 0.11, 1.25, 0.05]] },
    shapes: [
      box(rail[0], rail[1], x0 + rail[0], -0.11, 0, { finish: { metal: 'steel', detail: 'plain' } }),
      box(rail[0], rail[1], x0 + rail[0], 0.11, 0, { finish: { metal: 'steel', detail: 'plain' } }),
      box(0.2, 0.2, x0 + 0.2, 0),
      // (rust: 0 keeps the battery its own piece in the top mastery tier, where the rails and it both turn gold)
      box(0.15, 0.12, x0 + 0.3, 0.32, 0, { finish: { metal: 'copper', detail: 'plain', rust: 0 } }),
    ],
    finish: { metal: 'dark', detail: 'plate', rust: 0.05 },
  });
  dualKinds('railgun');
  // Its top mastery tier: a prong on the outer side of each rail's tip, coil clamps along them (clear of the charge
  // windows between them) and a fin on the breech.
  const clamp = (x, up) => poly([[x - 0.06, up * 0.145], [x + 0.06, up * 0.145], [x + 0.04, up * 0.2], [x - 0.04, up * 0.2]]);
  goldFittings('railgun', [
    ...[-1, 1].map((up) => poly([[2.84, up * 0.145], [3.02, up * 0.145], [3.12, up * 0.17], [2.95, up * 0.21]])),
    ...[1.33, 1.88, 2.43].flatMap((x) => [clamp(x, -1), clamp(x, 1)]),
    poly([[0.56, -0.185], [0.76, -0.185], [0.5, -0.32]]),
  ]);
}

// The shove on what a volley hits is held back until its last slug lands. A slug's own impact moves the target (about
// 20 m/s on a hover), and the next slug of the volley, arriving a hundredth of a second later, would hit a target already
// moving away: each hurt a fifth less than the one before. So a slug that is not the last takes back the impulse its
// impact gave the target and banks it; the last slug gives back BANK_KEEP of the bank (the whole of it is a hundred m/s on a hover: too much), and its own HIT_PUSH on top. (A volley
// whose last slug misses leaves its bank unpaid: the target is simply not shoved. So the bank is the volley's own,
// data.bank on each of its slugs, a Map(body -> impulse [x, y] held back), and is gone when they are.)
function shove(ent, other, point, d) {
  const m = ent.body.getMass(), v = ent.body.getLinearVelocity();
  const jx = m * (d.vx - v.x), jy = m * (d.vy - v.y);   // what the impact gave the target
  const map = d.bank ||= new Map();
  const bank = map.get(other.body) || [0, 0];
  const p = Vec2(point.x, point.y);
  if (!d.last) {
    other.body.applyLinearImpulse(Vec2(-jx, -jy), p, true);
    bank[0] += jx; bank[1] += jy; map.set(other.body, bank);
    return;
  }
  map.delete(other.body);
  const k = m * HIT_PUSH;
  other.body.applyLinearImpulse(Vec2(bank[0] * BANK_KEEP + d.vx * k, bank[1] * BANK_KEEP + d.vy * k), p, true);
}

// The slug: tungsten, 170 g, at 120 m/s (as fast as anything can fly: planck moves a body at most 2 m a step). The kind's tick notes its velocity every tick (before the world steps), so the hit
// knows what it was doing before the impact slowed it.
round('railSlug', {
  w: 0.5, h: 0.14, density: 2.4, dmg: 8.5, min: 3, ttl: 1.5, gravityScale: 0.05, objectDmg: 3,
  tracer: { t: 0.045, w: 0.12, color: 0xff8a3a, core: 0xfff1dc, alpha: 0.5, coreAlpha: 0.95, smoke: 1 },   // a slug left white-hot by the rails: a bright streak and a vapour trail, not a beam
  finish: { metal: 'tungsten', detail: 'plain', rust: 0 },
  tick(sim, ent) { const v = ent.body.getLinearVelocity(); ent.data.vx = v.x; ent.data.vy = v.y; },
  hit(sim, ent, other, point) {
    const d = ent.data;
    if (other && (d.pierced || 0) < (d.pierces || 1) && !d.spent && d.vx != null) {
      d.pierced = (d.pierced || 0) + 1;
      const f = ent.body.getFixtureList(), filter = { groupIndex: f.getFilterGroupIndex(), categoryBits: f.getFilterCategoryBits(), maskBits: f.getFilterMaskBits() };
      if (other.mech) filter.groupIndex = other.mech.group; else filter.maskBits &= ~CAT.PROP;
      f.setFilterData(filter);
      if (other.body?.isDynamic() && !other.gone) shove(ent, other, point, d);
      ent.body.setLinearVelocity({ x: d.vx * PIERCE_KEEP, y: d.vy * PIERCE_KEEP });
      if (sim.auth) sim.mark(ent, point.x, point.y);
      // Drawing only: w tags the kinetic impact (scene.js railImpact); dx, dy the slug's heading; g a hit on the map; to the mech hit.
      const sp = Math.hypot(d.vx, d.vy) || 1;
      sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xb8bec6, big: 1, w: 'rail', dx: d.vx / sp, dy: d.vy / sp, g: other.isGround ? 1 : 0, to: other.mech ? other.mech.pid : undefined });
      return;
    }
    strike(sim, ent, other, point);
  },
});

// A slug that passes through things would not burst on them; and a breech that takes one round has no magazine
// to extend nor a belt to feed.
const RAIL_MODS = [...GUN_MODS.filter((m) => !['extMag', 'beltFed', 'explosiveTips', 'apRounds'].includes(m.id)),
  { id: 'fastCapacitors', name: 'Fast Capacitors', cost: 2, desc: `Charges in ${FAST_CHARGE / 60} s instead of ${CHARGE / 60} s. The charge takes the same ${CHARGE_COST} energy.` },
  { id: 'overpenetrate', name: 'Overpenetrate', cost: 1, desc: `Each slug goes through ${OVERPEN} things instead of 1, losing the same ${Math.round((1 - PIERCE_KEEP) * 100)}% of its speed at each.` },
];

class Rails extends Amr {
  build() {
    super.build();
    this.chargeT = this.has('fastCapacitors') ? FAST_CHARGE : CHARGE;   // ticks a charge takes
    this.pierces = this.has('overpenetrate') ? OVERPEN : 1;             // things a slug goes through
  }

  // Charging: held, between shots, with a round in. Each tick of charge is paid for; with the battery empty it
  // stalls. Let go and the charge is gone. Full: fire.
  ready() {
    const v = this.v;
    if (!this.held() || v[0] > 0) {
      if (v[4] > 0) { v[4] = 0; this.fx('fizzle', { w: 'rail' }); }
      return false;
    }
    if (v[4] < this.chargeT && this.spend(CHARGE_COST / this.chargeT)) {
      if (v[4] === 0) this.fx('charge', { w: 'rail' });
      v[4]++;
    }
    if (v[4] < this.chargeT) return false;
    v[4] = 0;
    return true;
  }

  // The volley leaves in one tick, laid out down the barrel's axis: the first slug at the muzzle and the others
  // SLUG_GAP metres apart behind it, along the barrel. Each flies a little off the axis: an even fan across the
  // gun's spread plus a round's own jitter, rolled from the shot count like every gun's (so the server and the
  // shooter's prediction agree). They share the shooter's collision group, so they pass through one another and
  // through the mech that fired them, and they reach a target a hundredth of a second apart: the shove on the target
  // is held back until the last one lands (see shove), so each slug hits as hard as it would alone. The kick is the
  // whole volley's, once.
  fire() {
    const v = this.v, g = this.gun, a = this.ent.body.getAngle(), m = this.muzzle(a, g.len), cv = this.core.getLinearVelocity();
    const sp = g.speed + this.muzzleCarry(m.dx, m.dy, cv.x, cv.y);
    v[0] = this.cycle(); v[1]--; v[3] = (v[3] + 1) % 4096;
    const bank = new Map();
    for (let i = 0; i < g.pellets; i++) {
      const back = i * SLUG_GAP * this.mech.scale;
      const fan = g.pellets > 1 ? (i / (g.pellets - 1) - 0.5) * g.spread : 0;
      const ai = a + fan + (hash01(v[3] * 37 + i, this.pid) - 0.5) * 2 * g.jitter;
      // Only the last slug of the volley carries the shove (HIT_PUSH, see the slug): the others reach the target
      // before it has been moved.
      const data = i === g.pellets - 1 ? { bank, last: 1 } : { bank };
      if (this.pierces > 1) data.pierces = this.pierces;
      this.launch({ x: m.x - m.dx * back, y: m.y - m.dy * back, angle: ai, vx: Math.cos(ai) * sp, vy: Math.sin(ai) * sp }, data);
    }
    this.kick(-m.dx * g.recoil, -m.dy * g.recoil);
    this.fx('shot', this.has('suppressor') ? { w: this.meta.id, x: m.x, y: m.y, quiet: 1 } : { w: this.meta.id, x: m.x, y: m.y });
  }

  flags() { return super.flags() | (this.v[4] > 0 ? FLAG.CHARGE : 0); }
  charge() { return this.v[4] / this.chargeT; }
  // How many times faster than kind.leds.secs it charges, for guessing another player's charge (scene.js drawCharge).
  ledPace() { return this.has('fastCapacitors') ? CHARGE / FAST_CHARGE : 1; }
}

export const Railgun = variant('railgun', 'amr', 3, 'Railgun',
  `Hold fire to charge for ${CHARGE / 60} s (${CHARGE_COST} energy), then fire 4 slugs at 120 m/s. Each passes through the first thing it hits, keeping ${Math.round(PIERCE_KEEP * 100)}% of its speed. 2.2 s reload.`,
  { kind: 'railgun', round: 'railSlug', speed: 120, rate: 1, mag: 1, reload: 2.2, pellets: 4, spread: Math.PI / 90, jitter: 0.004, recoil: 22, len: 2.9 },
  { range: 34, tags: ['ranged', 'heavy'], scope: true, chargeMax: 1, energy: CHARGE_COST, mods: RAIL_MODS }, Rails);
