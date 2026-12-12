// Repair Nanobots: turn energy into hull. They work whenever the hull is damaged and either
//   - you have switched them on with their key (it toggles; they stop by themselves at full hull or on empty), or
//   - the battery is at or above your auto-repair threshold (build options repairAuto / repairAt, a percentage
//     of capacity), so they only ever spend energy you were not using.
// They never run during a brownout and never drain the battery to zero.
import { DT, FLAG } from '../../constants.js';
import { Part } from '../part.js';

export class Repair extends Part {
  static meta = {
    id: 'repair', slot: 'module', btn: 'REPAIR', name: 'Repair Nanobots', cost: 2,
    heal: 4, drain: 10,   // hull per second; energy per second
    desc: 'Nanobots that rebuild the hull from energy. They start by themselves above an energy level you choose, or on their key.',
    facts: '4 hull/s for 10 energy/s',
    tags: ['defence'],
  };

  // v: [1 = switched on by key]. `working` is this tick's outcome, recomputed every step, so it is not state
  // prediction has to restore.
  build() { this.v = [0]; this.working = false; }

  step() {
    const v = this.v, mech = this.mech, m = this.meta;
    if (this.pressed()) { v[0] = v[0] ? 0 : 1; this.fx(v[0] ? 'repairOn' : 'repairOff'); }
    this.working = false;
    const hurt = mech.hp < mech.maxHp - 0.01;
    if (!hurt) { v[0] = 0; return; }
    const auto = this.config('repairAuto', true) && mech.energy >= mech.maxEnergy * this.config('repairAt', 60) / 100;
    if (!(v[0] || auto) || mech.brownout) return;
    // Leave a sliver in the tank: repairing must never be what browns you out.
    if (mech.energy < m.drain * DT + 1) { v[0] = 0; return; }
    mech.energy -= m.drain * DT;
    this.working = true;
    // The hull itself is the server's to change; the browser hears about it in the next snapshot.
    if (this.sim.auth) mech.hp = Math.min(mech.maxHp, mech.hp + m.heal * DT);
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
