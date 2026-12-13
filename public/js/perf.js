// Timing logs for loading and first-sight work, off unless asked for: add ?perf to the URL, or run
// localStorage['combantics.perf'] = '1' in the console (and reload). Lines go to the console as
// "[perf] <what> <ms> ms" (and @<ms since page load>).
let on = false;
try { on = new URLSearchParams(location.search).has('perf') || localStorage.getItem('combantics.perf') === '1'; } catch { /* no storage */ }

export const PERF = on;

/** Log how long something took since `since` (a performance.now() reading). */
export function perfLog(what, since) {
  if (!on) return;
  const now = performance.now();
  console.log(`[perf] ${what} ${(now - since).toFixed(1)} ms @${now.toFixed(0)}`);
}

/** Log a point in time. */
export function perfMark(what) {
  if (on) console.log(`[perf] ${what} @${performance.now().toFixed(0)}`);
}
