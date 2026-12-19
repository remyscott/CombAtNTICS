// The gate on Ultra graphics (settings.quality 'ultra': ultrafx.js): a benchmark that runs in the match itself, on
// the frames the player is really getting, rather than a synthetic test before it.
//   judge(deltas)   pure: a window of frame times (ms) -> { ok, hz, p50, p95, drops }. It passes when the display runs
//                   at MIN_HZ or better, the slow frames (95th percentile) are within P95 of the usual one, and no
//                   more than DROPS of the frames took over 1.6 of it (a missed refresh).
//   createBench()   fed every frame (scene.js). Windows of FRAMES frames, none counted while the tab is hidden, the
//                   window is out of focus or a frame stalls (alt-tab, a debugger).
//                     on High, never chosen by hand   PASSES good windows in a row turn Ultra on, and say so
//                     on Ultra                        FAILS bad windows in a row turn it back to High, and say so;
//                                                     if the player chose Ultra themself it stays, with one warning
//                   What it found is kept in settings.ultraBench ({ ok, hz, p95, at }) for the settings menu.
export const BENCH = { FRAMES: 480, WARMUP: 300, MIN_HZ: 50, P95: 1.35, DROPS: 0.04, PASSES: 2, FAILS: 3, STALL_MS: 250 };

export function judge(deltas) {
  const s = Float64Array.from(deltas).sort(), n = s.length;
  if (!n) return { ok: false, hz: 0, p50: 0, p95: 0, drops: 1 };
  const p50 = s[n >> 1], p95 = s[Math.min(n - 1, Math.floor(n * 0.95))];
  let late = 0;
  for (let i = 0; i < n; i++) if (s[i] > p50 * 1.6) late++;
  const hz = 1000 / p50, drops = late / n;
  return { ok: hz >= BENCH.MIN_HZ && p95 <= p50 * BENCH.P95 && drops <= BENCH.DROPS, hz: Math.round(hz), p50: +p50.toFixed(1), p95: +p95.toFixed(1), drops: +drops.toFixed(3) };
}

/** settings: the settings store; say(text): a line to the player; doc: the document (tests pass their own). */
export function createBench({ settings, say = () => {}, doc = globalThis.document } = {}) {
  const win = new Float64Array(BENCH.FRAMES);
  let n = 0, warm = 0, good = 0, bad = 0, warned = false;
  const restart = () => { n = 0; };
  function verdict(r) {
    const q = settings.get('quality');
    settings.set('ultraBench', { ok: r.ok, hz: r.hz, p95: r.p95, at: Date.now() });
    if (r.ok) { good++; bad = 0; } else { bad++; good = 0; }
    if (q === 'high' && !settings.get('qualityPicked') && good >= BENCH.PASSES) {
      good = 0;
      settings.set('quality', 'ultra');
      say('Ultra graphics on: this machine has frame time to spare. Scorch marks, and things that glow when heated. Change it in Settings.');
    } else if (q === 'ultra' && bad >= BENCH.FAILS) {
      bad = 0;
      if (settings.get('qualityPicked')) {
        if (!warned) { warned = true; say(`Ultra graphics is dropping frames here (slow frames ${r.p95} ms at ${r.hz} Hz). High would run smoother.`); }
      } else {
        settings.set('quality', 'high');
        say('Ultra graphics off: frames were dropping. Back to High.');
      }
    }
  }
  return {
    /** One frame of play took `delta` ms. */
    frame(delta) {
      const q = settings.get('quality');
      if (q !== 'high' && q !== 'ultra') return;
      if (q === 'high' && settings.get('qualityPicked')) return;   // they chose High: nothing to decide
      if (!(delta > 0) || delta > BENCH.STALL_MS || doc?.hidden || (doc?.hasFocus && !doc.hasFocus())) { restart(); return; }
      if (warm < BENCH.WARMUP) { warm++; return; }   // the match loading in: bakes, first shaders
      win[n++] = delta;
      if (n < BENCH.FRAMES) return;
      n = 0;
      verdict(judge(win));
    },
    reset() { n = warm = good = bad = 0; warned = false; },
  };
}
