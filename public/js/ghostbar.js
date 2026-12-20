// The "damage taken" zone on a health bar: when the value drops, a ghost of the old value stays behind it for a
// moment (flashing white at first, then the bar's damage colour), then drains down to meet it. Healing moves the
// ghost up with the bar, so only losses are shown.
//
//   const g = ghostBar();
//   g.update(frac, nowMs) -> { ghost, flash }   ghost: 0..1, never below frac; flash: 0..1, how white the zone is

export const GHOST_HOLD_MS = 450;     // how long the lost chunk stays before it starts to drain
export const GHOST_DRAIN = 1.4;       // bar fractions per second once it does
export const GHOST_FLASH_MS = 140;    // how long a fresh loss flashes white

export function ghostBar() {
  let ghost = null, last = null, hitAt = -Infinity, at = null;
  return {
    update(frac, now) {
      frac = Math.max(0, Math.min(1, frac));
      const dt = at == null ? 0 : Math.max(0, now - at) / 1000;
      at = now;
      if (ghost == null || frac >= ghost) ghost = frac;
      else {
        if (last != null && frac < last - 1e-4) hitAt = now;
        if (now - hitAt > GHOST_HOLD_MS) ghost = Math.max(frac, ghost - GHOST_DRAIN * dt);
      }
      last = frac;
      const flash = Math.max(0, 1 - (now - hitAt) / GHOST_FLASH_MS);
      return { ghost, flash };
    },
    reset() { ghost = last = at = null; hitAt = -Infinity; },
  };
}

// A health bar's fill stays one colour (red is the damage zone's); how much is left shows on its border instead:
// yellow fading in around half, then red and pulsing at low health (quicker the lower it gets).
//   hullWarning(frac, nowMs) -> null | { color, alpha }
// Every hull bar's fill: the ones over the mechs (scene.js) and your own at the foot of the HUD (ui/hud.js).
export const HULL_COLOR = 0x7dff8a;
export const HULL_WARN = 0.5, HULL_LOW = 0.25;
export const WARN_COLOR = 0xffd24a, LOW_COLOR = 0xff3b30;
export function hullWarning(frac, now) {
  if (frac > HULL_WARN + 0.05) return null;
  if (frac > HULL_LOW) return { color: WARN_COLOR, alpha: Math.min(1, (HULL_WARN + 0.05 - frac) / 0.1) };
  const period = 340 + 400 * Math.max(0, frac) / HULL_LOW;   // ms: 740 at a quarter, 340 near empty
  return { color: LOW_COLOR, alpha: 0.45 + 0.55 * (0.5 + 0.5 * Math.cos((now / period) * Math.PI * 2)) };
}
