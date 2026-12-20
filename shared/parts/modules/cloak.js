// Cloak: press its key to fade out and turn nearly invisible; press it again to come back. It is a toggle, like the
// shield generator's key.
//
// Switching it on takes ARM_SECONDS (0.4 s): the mech fades out over that time and is still plainly visible, and the
// cloak already costs energy and already holds the reactor back. So it cannot be flicked on to dodge a shot, and a
// player who sees the fade begin knows where to look. Once faded, other players see only a faint shimmer where the
// mech is (the browser draws it: public/js/cloakfx.js), stronger the faster it moves; the owner sees themself
// semi-transparent. Name tag, bars, module effects and the minimap dot go with it.
//
// While it is up (fading in or holding):
//   - the reactor charges nothing (haltsRegen: Mech._systems) and the cloak costs DRAIN energy a second. When the
//     battery cannot pay for a tick it drops.
//   - firing any weapon drops it (a weapon's 'shot' or 'beamOn' event: Part.fx -> Mech.reveal), and so does a beam
//     that is still burning; landing damage on another mech drops it too (onDealt: a blade's blow, a ram, a burn
//     that is still ticking). The first shot is the ambush; after it you are seen.
//   - taking hull damage (not radiation) makes it flicker: for FLICKER_SECONDS the mech is visible to everyone and
//     to bots, still paying, and then it fades back in. Damage a shield field turned away does not count.
// Every drop, the key's included, leaves it unable to come back for COOLDOWN_SECONDS. It needs START energy to
// switch on at all.
// Mods (loadout.mods.cloak): Quick Cloak (the cooldown after a drop is QUICK_COOLDOWN_SECONDS), Steady Cloak (the
// flicker after a hit lasts STEADY_FLICKER_SECONDS).
//
// Bots (src/game/bots.js, through hiddenFrom below) do not see a cloaked mech further off than BOT_SIGHT metres
// (times its size), unless it was visible less than BOT_MEMORY seconds ago: they lose it a moment after it fades.
//
// The flag FLAG.CLOAK is up while it is fading in or holding, and down while it flickers, so the browser can time
// the fade from when the flag went up (ARM_SECONDS, the same fade the sim waits for).
import { FLAG, sec } from '../../constants.js';
import { Part } from '../part.js';

export const ARM_SECONDS = 0.4;        // the fade-in: visible, already paying
export const COOLDOWN_SECONDS = 2;     // after any drop, before it can be switched on again
export const FLICKER_SECONDS = 0.5;    // visible after taking a hit, then it fades back in
export const DRAIN = 10;               // energy a second while up (on top of the reactor's output, which it stops)
export const START = 20;               // energy the battery must hold to switch it on
export const BOT_SIGHT = 4;            // metres (times the cloaked mech's size) within which a bot still sees it
export const BOT_MEMORY = 1;           // seconds a bot keeps track of a mech after it was last visible
export const QUICK_COOLDOWN_SECONDS = 1;    // Quick Cloak
export const STEADY_FLICKER_SECONDS = 0.25; // Steady Cloak
const ARM = sec(ARM_SECONDS), MEMORY = sec(BOT_MEMORY);
const OFF = 0, ARMING = 1, HIDDEN = 2;

export class Cloak extends Part {
  static meta = {
    id: 'cloak', slot: 'module', family: 'cloak', btn: 'CLOAK', name: 'Cloak', cost: 2,
    desc: `Press to fade out over ${ARM_SECONDS} s and turn nearly invisible: a faint shimmer shows, more when you move fast. While it is up your reactor charges nothing and it costs ${DRAIN} energy a second; at 0 it drops. Firing or landing a blow drops it, a hit makes it flicker, and it takes ${COOLDOWN_SECONDS} s to come back.`,
    facts: `${ARM_SECONDS} s fade-in · no regen · ${DRAIN} energy/s · firing reveals`,
    tags: ['defence'],
    mods: [
      { id: 'quickCloak', name: 'Quick Cloak', cost: 1, desc: `It can come back ${QUICK_COOLDOWN_SECONDS} s after a drop instead of ${COOLDOWN_SECONDS} s.` },
      { id: 'steadyCloak', name: 'Steady Cloak', cost: 1, desc: `A hit makes it flicker for ${STEADY_FLICKER_SECONDS} s instead of ${FLICKER_SECONDS} s.` },
    ],
  };

  // v: [state (OFF, ARMING, HIDDEN), ticks left (of the fade-in while ARMING; of the cooldown while OFF), ticks
  // left of a flicker]. `seen` (server only, for the bots): the last tick the mech was not fully hidden.
  build() {
    this.v = [OFF, 0, 0];
    this.coolTicks = sec(this.has('quickCloak') ? QUICK_COOLDOWN_SECONDS : COOLDOWN_SECONDS);   // after a drop
    this.flickerTicks = sec(this.has('steadyCloak') ? STEADY_FLICKER_SECONDS : FLICKER_SECONDS);   // after a hit
    this.seen = this.sim.tick;
    this.mech.cloak = this;
  }

  step() {
    const v = this.v, mech = this.mech;
    if (!this.cloaked()) this.seen = this.sim.tick;
    // Another player's mech in the browser: its battery is the server's; the flag says all there is to know.
    if (mech.netFlags != null) return;
    if (v[2] > 0) v[2]--;
    // Jammed by an EMP (Mech.jam, actives.js): it drops, and cannot come up until the jam is over.
    if (mech.jam > 0) { if (v[0] !== OFF) this.drop('jam'); else if (v[1] > 0) v[1]--; return; }
    if (v[0] === OFF) {
      if (v[1] > 0) v[1]--;
      if (!this.pressed() || v[1] > 0) return;
      if (mech.energy < START) { this.fx('fizzle', { w: 'cloak' }); return; }
      v[0] = ARMING; v[1] = ARM; v[2] = 0;
      this.fx('cloakOn');
      return;
    }
    if (this.pressed()) { this.drop('key'); return; }
    // A beam switched on before the cloak (or still burning) gives it away as surely as a shot.
    this._guns ??= mech.parts.filter((p) => p.slot === 'weapon' && p.flags);
    if (this._guns.some((p) => p.flags() & FLAG.BEAM)) { this.drop('fire'); return; }
    if (!this.drain(DRAIN)) { this.drop('empty'); return; }
    if (v[0] === ARMING && --v[1] <= 0) { v[0] = HIDDEN; v[1] = 0; }
  }

  // Down, and the cooldown starts. why: 'key' | 'fire' | 'strike' | 'empty' (the browser may tell them apart).
  drop(why) {
    const v = this.v;
    v[0] = OFF; v[1] = this.coolTicks; v[2] = 0;
    this.fx('cloakOff', { why });
  }

  onReveal(why) { if (this.v[0] !== OFF) this.drop(why); }
  onDealt() { if (this.v[0] !== OFF) this.drop('strike'); }
  onHurt(amount, type) { if (this.v[0] !== OFF && type !== 'rads' && amount > 0) this.v[2] = this.flickerTicks; }

  // Fully gone from sight: faded in and not flickering.
  cloaked() {
    if (this.mech.netFlags != null) return (this.mech.netFlags & FLAG.CLOAK) !== 0;
    return this.v[0] === HIDDEN && this.v[2] === 0;
  }
  haltsRegen() { return this.v[0] !== OFF && this.mech.netFlags == null; }
  flags() {
    if (this.mech.netFlags != null) return this.mech.netFlags & FLAG.CLOAK;
    return this.v[0] !== OFF && this.v[2] === 0 ? FLAG.CLOAK : 0;
  }
  active() { return this.v[0] !== OFF; }
  cooldown() { return this.v[0] === OFF ? this.v[1] / this.coolTicks : 0; }
}

// Whether a bot at (x, y) fails to see `mech` at `tick`: it is fully cloaked, was last visible more than BOT_MEMORY
// ago, and is further off than BOT_SIGHT (times its size). Server only (the bots' `seen` is the server's).
export function hiddenFrom(mech, x, y, tick) {
  const c = mech.cloak;
  if (!c || !c.cloaked() || tick - c.seen < MEMORY || !mech.core) return false;
  const p = mech.core.body.getPosition();
  return Math.hypot(p.x - x, p.y - y) > BOT_SIGHT * (mech.scale || 1);
}
