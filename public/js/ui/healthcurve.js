// How a mech's health is drawn as a bar: the last part of it gets more width, so a nearly-dead mech is not a sliver.
// barFill(fraction of health, 0..1) -> fraction of the bar's width, 0..1. Monotonic, 0 -> 0, 1 -> 1, concave:
// f ** 0.66, so the last quarter of health takes about 40% of the bar. Ticks at 25/50/75% (BAR_TICKS) are drawn at
// their mapped places so the bar stays honest. Used by the bars over mechs (scene.js) and your own (hud.js).
// Anything that reacts to how hurt you are (colours, flashes, warnings) keys off true health, not this.
export const BAR_POWER = 0.66;
export const BAR_TICKS = [0.25, 0.5, 0.75];

export function barFill(fraction) {
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  return f ** BAR_POWER;
}

// Where the ticks sit, as fractions of the bar's width.
export const barTickPositions = () => BAR_TICKS.map(barFill);
