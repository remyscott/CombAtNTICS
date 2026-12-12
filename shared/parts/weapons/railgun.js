// Railgun: the top of the sniper branch, and the one gun that uses energy. Pull the trigger and the rails charge
// for a moment from the battery (the charge stalls with the battery empty, and is lost if you let go); full, it
// fires by itself: four very fast, very heavy slugs in a tight fan, each of which hurts the way every round does (by the impulse of the
// impact) and goes through the first thing it hits, keeping most of its speed. Then a reload, like the rifle it
// grew out of. Kicks like a mule.
//
// Going through: the slug is a real body, so the hit itself is an ordinary impact. On that first hit its velocity
// is put back to PIERCE_KEEP of what it was just before, and it stops colliding with what it went through (that
// whole mech, by its collision group; a prop, by not colliding with props again). The next thing it touches
// spends it as usual.
import { CAT, FLAG, sec } from '../../constants.js';
import { defineKind, dualKinds, box } from '../../kinds.js';
import { Amr, GUN_MODS, round, strike, variant } from './guns.js';

export const CHARGE = sec(0.45), CHARGE_COST = 30;   // ticks to charge; energy a charge takes
export const PIERCE_KEEP = 0.85;                     // share of its speed a slug keeps going through something

// Twin rails over a breech, with a coil glowing between them while it charges (scene: kind.chargeAt).
{
  const mass = 1.3, rail = [1.25, 0.05], x0 = 0.5;
  const area = 2 * 4 * rail[0] * rail[1] + 0.4 * 0.4 + 0.3 * 0.24;
  defineKind('railgun', {
    cat: 'part', noProj: true, density: mass / area, friction: 0.1, angularDamping: 2, dmg: 0, chargeAt: 1.5,
    shapes: [
      box(rail[0], rail[1], x0 + rail[0], -0.11, 0, { finish: { metal: 'steel', detail: 'plain' } }),
      box(rail[0], rail[1], x0 + rail[0], 0.11, 0, { finish: { metal: 'steel', detail: 'plain' } }),
      box(0.2, 0.2, x0 + 0.2, 0),
      box(0.15, 0.12, x0 + 0.3, 0.32, 0, { finish: { metal: 'copper', detail: 'plain' } }),
    ],
    finish: { metal: 'dark', detail: 'plate', rust: 0.05 },
  });
  dualKinds('railgun');
}

// The slug: tungsten, 170 g, at 120 m/s (as fast as anything can fly: planck moves a body at most 2 m a step). The kind's tick notes its velocity every tick (before the world steps), so the hit
// knows what it was doing before the impact slowed it.
round('railSlug', {
  w: 0.5, h: 0.14, density: 2.4, dmg: 8.5, min: 3, ttl: 1.5, gravityScale: 0.05, objectDmg: 3,
  tracer: { t: 0.09, w: 0.16, color: 0x7fd8ff },
  finish: { metal: 'tungsten', detail: 'plain', rust: 0 },
  tick(sim, ent) { const v = ent.body.getLinearVelocity(); ent.data.vx = v.x; ent.data.vy = v.y; },
  hit(sim, ent, other, point) {
    const d = ent.data;
    if (other && !d.pierced && !d.spent && d.vx != null) {
      d.pierced = 1;
      const f = ent.body.getFixtureList(), filter = { groupIndex: f.getFilterGroupIndex(), categoryBits: f.getFilterCategoryBits(), maskBits: f.getFilterMaskBits() };
      if (other.mech) filter.groupIndex = other.mech.group; else filter.maskBits &= ~CAT.PROP;
      f.setFilterData(filter);
      ent.body.setLinearVelocity({ x: d.vx * PIERCE_KEEP, y: d.vy * PIERCE_KEEP });
      if (sim.auth) sim.mark(ent, point.x, point.y);
      sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x7fd8ff, big: 1 });
      return;
    }
    strike(sim, ent, other, point);
  },
});

// A slug that passes through things would not burst on them; and a breech that takes one round has no magazine
// to extend nor a belt to feed.
const RAIL_MODS = GUN_MODS.filter((m) => !['extMag', 'beltFed', 'explosiveTips'].includes(m.id));

class Rails extends Amr {
  // Charging: held, between shots, with a round in. Each tick of charge is paid for; with the battery empty it
  // stalls. Let go and the charge is gone. Full: fire.
  ready() {
    const v = this.v;
    if (!this.held() || v[0] > 0) {
      if (v[4] > 0) { v[4] = 0; this.fx('fizzle', { w: 'rail' }); }
      return false;
    }
    if (v[4] < CHARGE && this.spend(CHARGE_COST / CHARGE)) {
      if (v[4] === 0) this.fx('charge', { w: 'rail' });
      v[4]++;
    }
    if (v[4] < CHARGE) return false;
    v[4] = 0;
    return true;
  }

  flags() { return super.flags() | (this.v[4] > 0 ? FLAG.CHARGE : 0); }
  charge() { return this.v[4] / CHARGE; }
}

export const Railgun = variant('railgun', 'amr', 3, 'Railgun',
  'Hold the trigger and the rails charge from the battery for half a second, then loose four tungsten slugs in a tight fan, each twice an anti-materiel round\'s weight at a hundred and twenty metres a second. They go clean through the first thing they hit and on into the next.',
  { kind: 'railgun', round: 'railSlug', speed: 120, rate: 1, mag: 1, reload: 2.2, pellets: 4, spread: Math.PI / 40, jitter: 0, recoil: 9, len: 2.9 },
  { range: 34, tags: ['ranged', 'heavy'], scope: true, chargeMax: 1, energy: CHARGE_COST, mods: RAIL_MODS }, Rails);
