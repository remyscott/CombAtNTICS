// Where a pilot stands in a run, said the same way everywhere: the strip at the top of the hangar between lives, the
// HUD's life count, the death card and the first page of the run report. A run is one life at each level from the
// lobby's first to its last; dying at the last ends it for good and the points go back to the first. (Players kept
// asking why their points had reset, so every screen that could answer it does, before it happens and after.)
//
//   runAt(range, level)     { lives, life (1 = the first), final } for range { start, max }
//   runWords(range, level, { fresh })   { title, text } for the hangar's strip. fresh: the last run just ended
//   deathWords(range, level)            { over, text } for a death in a mech of `level`
//   runPips(range, level)   a pip per life: spent, the one in hand, still to come (decorative: the words say it too)
import { h } from './dom.js';

const points = (n) => `${n} ${n === 1 ? 'point' : 'points'}`;

export function runAt({ start, max }, level) {
  const at = Math.max(start, Math.min(max, level));
  return { lives: max - start + 1, life: at - start + 1, final: at >= max };
}

export function runWords(range, level, { fresh = false } = {}) {
  const { lives, life, final } = runAt(range, level), { start, max } = range;
  if (fresh) return { title: `New run: life 1 of ${lives}`, text: `Your last run is finished, so you are back to ${points(start)}. Every run starts there.` };
  if (final) return { title: `Final life: ${life} of ${lives}`, text: `When this mech is destroyed the run is over for good. Your next run starts at ${points(start)}.` };
  return { title: `Life ${life} of ${lives}`, text: `Each death adds a point. Dying at level ${max} ends the run, and you start again at ${points(start)}.` };
}

export function deathWords(range, level) {
  const { lives, life, final } = runAt(range, level);
  return final
    ? { over: true, text: `That was life ${life} of ${lives}. Your next run starts at ${points(range.start)}.` }
    : { over: false, text: `Life ${life + 1} of ${lives} is next, with ${points(level + 1)} to build with` };
}

export function runPips(range, level) {
  const { lives, life, final } = runAt(range, level);
  return h(`span.run-pips${final ? '.is-final' : ''}`, { 'aria-hidden': 'true' },
    Array.from({ length: lives }, (_, i) => h(`i${i + 1 < life ? '.is-spent' : i + 1 === life ? '.is-now' : ''}`)));
}
