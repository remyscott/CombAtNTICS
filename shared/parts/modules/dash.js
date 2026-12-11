// Dash: an instant burst of speed in the direction you are moving (or aiming, when standing still).
import { sec } from '../../constants.js';
import { Part } from '../part.js';

export class Dash extends Part {
  static meta = {
    id: 'dash', slot: 'module', name: 'Dash', cooldown: 0.9,
    desc: 'A burst of speed towards where you are heading. Short cooldown.',
    tags: ['mobility'],
    stats: { Mobility: 5, Utility: 2 },
  };

  build() { this.v = [0]; }   // [cooldown ticks]

  step() {
    if (this.v[0] > 0) this.v[0]--;
    if (!this.pressed() || this.v[0] > 0 || !this.spend(22)) return;
    this.v[0] = sec(Dash.meta.cooldown);
    let dir = this.moveDir();
    if (!dir.x && !dir.y) dir = this.aimDir();
    const m = this.mech.mass() * 15;
    this.kick(dir.x * m, dir.y * m);
    this.fx('dash', { x: this.mech.x, y: this.mech.y, dx: dir.x, dy: dir.y });
  }

  // Fraction of the cooldown remaining, for the HUD.
  cooldown() { return this.v[0] / sec(Dash.meta.cooldown); }
}
