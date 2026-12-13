// A rate limiter for repeating cues (shield pings, near-miss whizzes): so a hose of rounds reads as a stream and
// never as a wall of identical sounds. Pure: the caller passes the time, so it runs (and is tested) anywhere.
//   const lim = createLimiter({ gap, keyGap, max, window, active, activeMs })
//   lim.allow(key, now)   true (and counted) if a cue may go now; false if any rule says not yet
//   lim.recent(now)       how many were allowed in the last `window` ms (to soften a dense burst)
//   lim.reset()
// Rules (each optional):
//   gap       least ms between any two
//   keyGap    least ms between two with the same key (a shooter's pid, say); key null skips it
//   max       most allowed in any `window` ms
//   active    most "sounding" at once, each counting as sounding for `activeMs` after it was allowed
export function createLimiter({ gap = 0, keyGap = 0, max = Infinity, window = 1000, active = Infinity, activeMs = 0 } = {}) {
  const times = [];          // allowed times, oldest first, kept no longer than the longer of window and activeMs
  const byKey = new Map();   // key -> when it was last allowed
  const keep = Math.max(window, activeMs, keyGap, gap);
  let last = -Infinity;
  const prune = (now) => {
    while (times.length && now - times[0] >= keep) times.shift();
    if (byKey.size > 64) for (const [k, t] of byKey) if (now - t >= keep) byKey.delete(k);
  };
  return {
    allow(key, now) {
      prune(now);
      if (now - last < gap) return false;
      if (key != null && keyGap > 0 && now - (byKey.get(key) ?? -Infinity) < keyGap) return false;
      let inWindow = 0, sounding = 0;
      for (let i = 0; i < times.length; i++) {
        const age = now - times[i];
        if (age < window) inWindow++;
        if (age < activeMs) sounding++;
      }
      if (inWindow >= max || sounding >= active) return false;
      times.push(now);
      last = now;
      if (key != null) byKey.set(key, now);
      return true;
    },
    recent(now) {
      let n = 0;
      for (let i = 0; i < times.length; i++) if (now - times[i] < window) n++;
      return n;
    },
    reset() { times.length = 0; byKey.clear(); last = -Infinity; },
  };
}
