// How a mech's health is drawn as a bar: the last part of it gets more width, so a nearly-dead mech is not a sliver.
// barFill(fraction of health, 0..1) -> fraction of the bar's width, 0..1. Monotonic, 0 -> 0, 1 -> 1, concave:
// f ** 0.66, so the last quarter of health takes about 40% of the bar. Used only by the bars over OTHER mechs
// (scene.js): your own bars, over your mech and in the HUD, are straight. Nothing on a bar marks the mapping.
// Anything that reacts to how hurt you are (colours, flashes, warnings) keys off true health, not this.
export const BAR_POWER = 0.66;

export function barFill(fraction) {
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  return f ** BAR_POWER;
}
