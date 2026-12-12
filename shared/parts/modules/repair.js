// Repair Nanobots: turn energy into hull. They work whenever the hull is damaged and either
//   - you have switched them on with their key (it toggles; they stop by themselves at full hull or on empty), or
//   - the battery is at or above your auto-repair threshold (build options repairAuto / repairAt, a percentage
//     of capacity), so they only ever spend energy you were not using.
// They never drain the battery to zero.
//
// Variants: the Swarm (faster), the Hive (a Swarm that also mends whoever stands close, friend or foe), the
// Scavenger (eats props within reach instead of energy) and Vampire Nanites (no repair of their own: they drink a
// share of the damage this mech deals, through Part.onDealt, which the sim calls on the attacker's parts).
// Mods, on every variant: Emergency Patch, Field Weld, Overplate (see MODS).
import { DT, FLAG, sec } from '../../constants.js';
import { Part } from '../part.js';

const PATCH_AT = 0.25, PATCH_RATE = 3, PATCH_SECONDS = 2.5;   // Emergency Patch: below this share of the hull, x rate, for so long
const WELD_SPEED = 1, WELD_RATE = 2;                          // Field Weld: under this speed (m/s), x rate
const OVERPLATE = 1.1;                                        // Overplate: repairs up to this share of the hull

const MODS = [
  { id: 'emergencyPatch', name: 'Emergency Patch', cost: 2, desc: `Once a life, when the hull first falls below ${PATCH_AT * 100}%, the nanobots work at three times their rate for ${PATCH_SECONDS} seconds, for nothing.` },
  { id: 'fieldWeld', name: 'Field Weld', cost: 1, desc: `Twice the repair rate while you stand still (under ${WELD_SPEED} m/s), for the same energy.` },
  { id: 'overplate', name: 'Overplate', cost: 1, desc: `Repair carries on past a full hull, up to ${Math.round(OVERPLATE * 100)}%, as extra plating that is lost first.` },
];

export class Repair extends Part {
  static meta = {
    id: 'repair', slot: 'module', family: 'repair', btn: 'REPAIR', name: 'Repair Nanobots', cost: 2,
    heal: 4, drain: 10,   // hull per second; energy per second
    desc: 'Nanobots that rebuild the hull from energy. They start by themselves above an energy level you choose, or on their key.',
    facts: '4 hull/s for 10 energy/s',
    tags: ['defence'],
    mods: MODS,
  };

  // v: [1 = switched on by key] (with Emergency Patch also [used this life, ticks of patch left]). `working` is
  // this tick's outcome, recomputed every step, so it is not state prediction has to restore.
  build() { this.v = this.has('emergencyPatch') ? [0, 0, 0] : [0]; this.working = false; }

  // The hull the nanobots build up to: full, or past it with Overplate.
  cap() { return this.mech.maxHp * (this.has('overplate') ? OVERPLATE : 1); }
  // What the repair rate is multiplied by right now: Field Weld doubles it standing still.
  rate() {
    if (!this.has('fieldWeld')) return 1;
    const v = this.core.getLinearVelocity();
    return Math.hypot(v.x, v.y) < WELD_SPEED ? WELD_RATE : 1;
  }
  // Add hull, up to the cap. The hull itself is the server's to change; the browser hears about it in the next
  // snapshot.
  mend(amount) { if (this.sim.auth) this.mech.hp = Math.min(this.cap(), this.mech.hp + amount); }

  step() {
    const v = this.v, mech = this.mech;
    if (!this.meta.passive && this.pressed()) { v[0] = v[0] ? 0 : 1; this.fx(v[0] ? 'repairOn' : 'repairOff'); }
    this.working = false;
    const cap = this.cap();
    if (this.patch(cap)) return;
    const hurt = mech.hp < cap - 0.01;
    if (!hurt) { v[0] = 0; return; }
    this.work();
  }

  // Emergency Patch: once a life, on first falling below PATCH_AT of the hull, free repair at PATCH_RATE times the
  // rate. Returns true while it runs (it replaces the usual repair).
  patch(cap) {
    if (!this.has('emergencyPatch')) return false;
    const v = this.v, mech = this.mech;
    if (!v[1] && mech.hp > 0 && mech.hp < mech.maxHp * PATCH_AT) { v[1] = 1; v[2] = sec(PATCH_SECONDS); this.fx('repairOn'); }
    if (v[2] <= 0) return false;
    v[2]--;
    if (mech.hp < cap - 0.01) { this.working = true; this.mend(this.meta.heal * PATCH_RATE * this.rate() * DT); }
    return true;
  }

  // One tick of repair on a damaged hull: energy into hull, when switched on or above the auto threshold.
  work() {
    const v = this.v, mech = this.mech, m = this.meta;
    const auto = this.config('repairAuto', true) && mech.energy >= mech.maxEnergy * this.config('repairAt', 60) / 100;
    if (!(v[0] || auto)) return;
    // Leave a sliver in the tank: repairing must never be what runs you dry.
    if (mech.energy < m.drain * DT + 1) { v[0] = 0; return; }
    mech.energy -= m.drain * DT;
    this.working = true;
    this.mend(m.heal * this.rate() * DT);
  }

  flags() { return this.working ? FLAG.REPAIR : 0; }
  active() { return this.working; }
}

export class RepairSwarm extends Repair {
  static meta = {
    ...Repair.meta, id: 'repairSwarm', parent: 'repair', cost: 2, name: 'Nanobot Swarm',
    heal: 7.5, drain: 15,
    desc: 'A denser swarm: nearly twice the repair rate, and a better rate of exchange.',
    facts: '7.5 hull/s for 15 energy/s',
  };
}

// Hive: a swarm that spills over. While it works on its own hull, every other mech within `range` metres (in a
// free-for-all that is anyone: the bots do not ask whose side you are on) is mended at `share` of its rate.
export class RepairHive extends RepairSwarm {
  static meta = {
    ...RepairSwarm.meta, id: 'repairHive', parent: 'repairSwarm', cost: 2, name: 'Hive',
    range: 4, share: 0.4,
    desc: 'A swarm that does not stop at your hull: while it works, everyone within 4 m is mended at 40% of its rate. Everyone.',
    facts: '7.5 hull/s for 15 energy/s · 3 hull/s to anyone within 4 m',
  };

  work() {
    super.work();
    if (!this.working || !this.sim.auth) return;
    const m = this.meta, x = this.mech.x, y = this.mech.y, r = m.range * this.mech.scale;
    const gain = m.heal * m.share * this.rate() * DT;
    for (const other of this.sim.mechs.values()) {
      if (other === this.mech || !other.alive || other.core.gone || other.hp >= other.maxHp) continue;
      if (Math.hypot(other.x - x, other.y - y) > r) continue;
      other.hp = Math.min(other.maxHp, other.hp + gain);
    }
  }
}

// Scavenger: no energy at all. The nanobots strip the nearest breakable prop within `reach` (crates, girders; not
// explosives, which they leave alone) and build the hull from it, hull point for hit point; a prop eaten to nothing
// breaks. With nothing in reach they do nothing. Automatic whenever hurt (unless auto-repair is off: then on the key).
export class RepairScavenger extends Repair {
  static meta = {
    ...Repair.meta, id: 'repairScavenger', parent: 'repair', cost: 2, name: 'Scavenger',
    heal: 5, drain: 0, reach: 3,
    desc: 'Nanobots that eat scrap instead of energy: the nearest crate or girder within 3 m is stripped to rebuild the hull. Nothing in reach, no repair.',
    facts: '5 hull/s from props within 3 m · no energy',
  };

  // The prop the nanobots would eat: the nearest breakable, loose, non-explosive one within reach.
  food() {
    const reach = this.meta.reach * this.mech.scale, p = this.core.getPosition();
    let best = null, bestD = Infinity;
    for (const ent of this.sim.entsInCircle(p.x, p.y, reach)) {
      if (ent.mech || ent.kind.cat !== 'prop' || !(ent.hp > 0) || ent.kind.death || ent.kind.fx || !ent.body.isDynamic()) continue;
      const c = ent.body.getWorldCenter(), d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d <= reach && d < bestD) { best = ent; bestD = d; }
    }
    return best;
  }

  work() {
    if (!(this.v[0] || this.config('repairAuto', true))) return;
    const food = this.food();
    if (!food) return;
    this.working = true;
    if (!this.sim.auth) return;
    const bite = this.meta.heal * this.rate() * DT;
    this.mend(Math.min(bite, food.hp));
    // The last bite breaks it the usual way (event, credit, its own death hook).
    if (bite >= food.hp) this.sim.damage(food, food.hp, this.pid, 'kinetic');
    else food.hp -= bite;
  }
}

// Vampire Nanites: no repair of their own and no key. A share of every point of damage this mech deals to another
// mech comes back as hull (the sim calls onDealt on the attacker's parts; server only).
export class RepairVampire extends Repair {
  static meta = {
    ...Repair.meta, id: 'repairVampire', parent: 'repair', cost: 2, name: 'Vampire Nanites', passive: true,
    drink: 0.3, drain: 0,
    desc: 'No repair of their own: they drink 30% of the damage you deal to other mechs and turn it into hull.',
    facts: '30% of damage dealt comes back as hull',
  };

  work() {}

  onDealt(amount) {
    if (!this.mech.alive || amount <= 0) return;
    const before = this.mech.hp;
    this.mend(amount * this.meta.drink * this.rate());
    if (this.mech.hp > before) this.glowUntil = this.sim.tick + 20;   // server-side look only: FLAG.REPAIR for a moment
  }

  flags() { return this.working || this.glowUntil > this.sim.tick ? FLAG.REPAIR : 0; }
}
