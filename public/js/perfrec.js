// The performance recorder (Settings > Developer > Performance recorder): while it is on, every frame of a match is
// measured, and at the end of each run (the run over, leaving the match, the socket closing) a report is written
// out: on a local server (localhost) into the repo's perf-reports/ folder (POST /api/dev/perf), anywhere else as
// a download. Settings also keeps the last report to download again.
//
// What a report holds (perf-report v1, JSON):
//   env        browser, GPU, screen, canvas resolution, quality and the settings that change the picture
//   summary    frame times (mean, percentiles, 1% / 0.1% lows), hitches (frames that missed the display's refresh
//              by half a frame or more) by severity and by likely cause, the per-frame cost of each part of the
//              frame (sections), garbage collections, and the network: ping, snapshot arrival jitter and gaps,
//              clock resyncs, prediction falling behind, and the server's own tick times
//   effects    every event the frame reacted to (kills, booms, deaths, spawns, hits, shots, views added...), how
//              often each was followed by a hitch within 3 frames against how often any frame is, and what its
//              handlers cost on the main thread
//   hitches    the worst frames in detail: what ran that frame, what happened on it and the one before, the
//              particle, flash, light and view counts, a GC, a resolution change, Long Animation Frame scripts
//   timeline   one row a second: fps, worst frame, dropped frames, ping, snapshot gaps, things on screen
//   frames     every frame's interval and CPU time (base64 Uint16, 0.1 ms units), for deeper digging
//
// Hooks (all cheap no-ops while nothing is recording):
//   perfRec.attach(game, probe)  the arena scene, on create: game events time each frame; probe() -> counts
//   perfRec.detach()             the arena scene, on destroy
//   perfRec.begin(meta)          main.js: a run starts (meta: lobby, map, sandbox...); nothing unless the setting is on
//   perfRec.end(reason)          main.js: the run is over: the report is built and exported
//   perfRec.lap(name)            time since the last lap (or the frame's start) goes to section `name`
//   perfRec.add(name, ms)        work outside the game's frame (the HUD's own rAF, socket messages)
//   perfRec.ev(type, n)          something happened this frame
//   perfRec.cost(type, ms)       main-thread time an event's handlers took
//   perfRec.snapshot(bytes, ms)  a snapshot arrived; perfRec.ping(rtt, srv) a pong did
import { settings } from './settings.js';
import { DT, SNAPSHOT_EVERY } from '/shared/constants.js';

const LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const VERSION = 1;
const WARMUP_S = 3;            // the first seconds of a run are bakes and uploads: reported apart
const HITCH_KEEP = 400;        // hitches kept in detail (the worst)
const AFTER = 3;               // frames after an event in which a hitch counts against it
const MIN_FRAMES = 300;        // runs shorter than this many frames are not worth a report
const SNAP_GAP_K = 2.5;        // a snapshot later than this many times the expected interval is a gap
const SNAP_MS = SNAPSHOT_EVERY * DT * 1000;   // how often the server sends a snapshot
const GC_DROP = 512 * 1024;    // the heap shrinking by this much in a frame: a collection ran

let game = null, probe = null, cur = null, lastReport = null, loafObs = null;
const handlers = [];
const now = () => performance.now();
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

// ---- frame hooks ----------------------------------------------------------------------------------------------

function onPreStep() {
  const c = cur;
  if (!c) return;
  const t = now();
  // The frame before is committed here, at the start of the next one: its interval is only known now.
  if (c.open) commit(c, t);
  c.open = true;
  c.fStart = t; c.mark = t; c.fUpdateEnd = 0; c.fRenderStart = 0; c.fRenderEnd = 0;
}
function onPostStep() { if (cur?.open) { cur.fUpdateEnd = now(); } }
function onPreRender() { if (cur?.open) { const t = now(); cur.fRenderStart = t; cur.mark = t; } }
function onPostRender() { if (cur?.open) cur.fRenderEnd = now(); }

function newFrameState() {
  return { sec: Object.create(null), evs: Object.create(null), outside: Object.create(null), nEv: 0 };
}

function commit(c, t) {
  const f = c.frame;
  // The frame's interval runs from its own start to the next one's: everything done in it is inside.
  const interval = t - c.fStart;
  const ts = (c.fStart - c.t0) / 1000;
  const update = c.fUpdateEnd ? c.fUpdateEnd - c.fStart : 0;
  const render = c.fRenderEnd && c.fRenderStart ? c.fRenderEnd - c.fRenderStart : 0;
  const cpu = (c.fRenderEnd || c.fUpdateEnd || c.fStart) - c.fStart;
  let outside = 0;
  for (const k in f.outside) outside += f.outside[k];
  const p = probe ? safeProbe() : null;
  const covered = !!p?.covered, hidden = document.hidden;
  const heap = performance.memory?.usedJSHeapSize || 0;
  const gc = c.heap && heap && c.heap - heap > GC_DROP ? c.heap - heap : 0;
  if (heap) { if (heap > c.heap && c.heap) c.allocated += heap - c.heap; c.heap = heap; }
  if (gc) { c.gcCount++; c.gcBytes += gc; }

  // The display's refresh: the typical fast frame (learnt from the first frames, then followed slowly).
  if (c.refresh === 0) {
    c.warm.push(interval);
    if (c.warm.length >= 30) { const s = [...c.warm].sort((a, b) => a - b); c.refresh = s[Math.floor(s.length * 0.3)]; }
  } else if (interval < c.refresh * 1.25 && interval > c.refresh * 0.6) c.refresh += (interval - c.refresh) * 0.02;
  const refresh = c.refresh || 1000 / 60;
  const hitch = !hidden && interval > refresh * 1.5 + 1;
  const dropped = hitch ? Math.max(1, Math.round(interval / refresh) - 1) : 0;
  const phase = hidden ? 'hidden' : covered ? 'covered' : ts < WARMUP_S ? 'warmup' : 'play';
  const inPlay = phase === 'play';

  // Every frame, compactly.
  if (c.n >= c.intervals.length) grow(c);
  c.intervals[c.n] = Math.min(65535, Math.round(interval * 10));
  c.cpus[c.n] = Math.min(65535, Math.round(cpu * 10));
  c.phases[c.n] = PHASES.indexOf(phase);
  c.n++;

  if (inPlay) {
    if (!document.hasFocus()) c.unfocused++;   // a window in the background may be throttled by the browser
    c.play.push(interval);
    c.playCpu.push(cpu); c.playUpdate.push(update); c.playRender.push(render);
    for (const k in f.sec) (c.secs[k] ||= []).push(f.sec[k]);
    c.secFrames++;
    for (const k in f.outside) { c.outsideSum[k] = (c.outsideSum[k] || 0) + f.outside[k]; c.outsideMax[k] = Math.max(c.outsideMax[k] || 0, f.outside[k]); }
    if (hitch) c.playHitches++;
  }

  // The second this frame belongs to.
  const si = Math.floor(ts);
  let row = c.secRows[si];
  if (!row) row = c.secRows[si] = { t: si, frames: 0, sum: 0, max: 0, dropped: 0, hitches: 0, cpu: 0, views: 0, particles: 0, flashes: 0, lights: 0, events: Object.create(null), snaps: 0, snapMax: 0, ping: c.lastPing, phase };
  row.frames++; row.sum += interval; row.max = Math.max(row.max, interval); row.dropped += dropped; row.cpu += cpu;
  if (hitch) row.hitches++;
  if (p) { row.views = Math.max(row.views, p.views || 0); row.particles = Math.max(row.particles, p.particles || 0); row.flashes = Math.max(row.flashes, p.flashes || 0); row.lights = Math.max(row.lights, p.lights || 0); }
  for (const k in f.evs) row.events[k] = (row.events[k] || 0) + f.evs[k];
  if (inPlay) row.phase = 'play';

  // Events against hitches: is a hitch in the event's own frame or the AFTER-1 after it likelier than in any
  // AFTER frames?
  for (let i = c.watch.length - 1; i >= 0; i--) {
    const w = c.watch[i];
    if (hitch && inPlay) w.hit = true;
    if (--w.left <= 0) { if (w.hit) c.effects[w.type].hit++; c.watch.splice(i, 1); }
  }
  if (inPlay) {
    for (const k in f.evs) {
      const e = c.effects[k] ||= { count: 0, frames: 0, hit: 0, cost: 0, costMax: 0 };
      e.frames++;
      if (AFTER <= 1) { if (hitch) e.hit++; } else c.watch.push({ type: k, left: AFTER - 1, hit: hitch });
    }
  }

  if (hitch) {
    c.hitchCount++;
    c.droppedTotal += dropped;
    const sev = interval >= 100 ? 'severe' : dropped >= 2 ? 'major' : 'minor';
    c.bySev[phase] ||= { minor: 0, major: 0, severe: 0 };
    c.bySev[phase][sev]++;
    const cause = causeOf(cpu, f.sec, gc, outside, c.prevPhase !== phase, refresh);
    if (inPlay) c.byCause[cause] = (c.byCause[cause] || 0) + 1;
    keepHitch(c, {
      t: r2(ts), ms: r1(interval), dropped, sev, phase, cause,
      cpu: { total: r1(cpu), update: r1(update), render: r1(render), outside: r1(outside), idle: r1(Math.max(0, interval - cpu - outside)) },
      sections: roundAll(f.sec), outside: roundAll(f.outside),
      events: { ...f.evs }, eventsFrameBefore: { ...c.prevEvs },
      gcMB: gc ? r2(gc / 1048576) : 0,
      counts: p ? { views: p.views, particles: p.particles, flashes: p.flashes, debris: p.debris, lights: p.lights, drawCalls: p.drawCalls, quads: p.quads, res: p.res } : null,
    });
  }

  c.prevEvs = f.evs; c.prevPhase = phase;
  c.frame = newFrameState();
}

const PHASES = ['play', 'warmup', 'covered', 'hidden'];

function safeProbe() { try { return probe(); } catch { return null; } }

function grow(c) {
  const n = c.intervals.length * 2;
  for (const k of ['intervals', 'cpus']) { const a = new Uint16Array(n); a.set(c[k]); c[k] = a; }
  const ph = new Uint8Array(n); ph.set(c.phases); c.phases = ph;
}

function roundAll(o) { const out = {}; for (const k in o) if (o[k] >= 0.05) out[k] = r1(o[k]); return out; }

// The likeliest reason a frame came late: the CPU work in it (and which part of it), a garbage collection, work
// outside the game's frame, a phase change (the hangar overlay closing, the tab coming back), or none of those:
// the GPU, the compositor or the rest of the machine (the CPU sat idle waiting while the frame was late).
function causeOf(cpu, sec, gc, outside, phaseChanged, budget) {
  if (phaseChanged) return 'phase change';
  let top = null, topMs = 0;
  for (const k in sec) if (sec[k] > topMs) { top = k; topMs = sec[k]; }
  if (gc && topMs < budget * 0.5) return 'gc';
  if (topMs > budget * 0.5) return `cpu: ${top}`;
  if (outside > budget * 0.5) return 'outside the frame (hud / socket)';
  if (cpu + outside > budget * 0.8) return 'cpu: spread';
  return 'gpu / browser / os';
}

function keepHitch(c, d) {
  const list = c.hitches;
  if (list.length < HITCH_KEEP) { list.push(d); if (d.ms < c.hitchFloor || list.length === 1) c.hitchFloor = d.ms; return; }
  if (d.ms <= c.hitchFloor) return;
  let mi = 0;
  for (let i = 1; i < list.length; i++) if (list[i].ms < list[mi].ms) mi = i;
  list[mi] = d;
  c.hitchFloor = Infinity;
  for (const h of list) c.hitchFloor = Math.min(c.hitchFloor, h.ms);
}

// ---- the recorder ---------------------------------------------------------------------------------------------

function fresh(meta) {
  const n = 1 << 14;
  return {
    meta, t0: now(), startedAt: new Date().toISOString(),
    open: false, fStart: 0, mark: 0, fUpdateEnd: 0, fRenderStart: 0, fRenderEnd: 0,
    frame: newFrameState(), prevEvs: {}, prevPhase: 'warmup',
    refresh: 0, warm: [],
    intervals: new Uint16Array(n), cpus: new Uint16Array(n), phases: new Uint8Array(n), n: 0,
    play: [], playCpu: [], playUpdate: [], playRender: [], playHitches: 0, secs: Object.create(null), secFrames: 0,
    outsideSum: Object.create(null), outsideMax: Object.create(null),
    secRows: [], hitches: [], hitchFloor: 0, hitchCount: 0, droppedTotal: 0, bySev: {}, byCause: {},
    effects: Object.create(null), watch: [], evTotals: Object.create(null),
    heap: 0, allocated: 0, gcCount: 0, gcBytes: 0, unfocused: 0,
    pings: [], lastPing: 0,
    snapLast: 0, snapIntervals: [], snapGaps: [], snapBytes: 0, snapCount: 0, snapMs: [],
    resyncs: 0, simBehind: 0, resChanges: [], loaf: [], notes: [],
  };
}

export const perfRec = {
  get on() { return !!cur; },
  get enabled() { return !!settings.get('perfRecord'); },
  get lastReport() { return lastReport; },

  attach(g, p) {
    this.detach();
    game = g; probe = p;
    const ev = g.events;
    const on = (name, fn) => { ev.on(name, fn); handlers.push([name, fn]); };
    on('prestep', onPreStep); on('poststep', onPostStep); on('prerender', onPreRender); on('postrender', onPostRender);
  },
  detach() {
    if (game) for (const [name, fn] of handlers) game.events.off(name, fn);
    handlers.length = 0;
    game = null; probe = null;
    if (cur) cur.open = false;
  },

  begin(meta = {}) {
    if (!settings.get('perfRecord')) return;
    if (cur) this.end('restarted');
    cur = fresh(meta);
    startLoaf();
  },
  /** End the run's recording: builds the report and exports it. Returns the report, or null. */
  end(reason = 'ended') {
    const c = cur;
    if (!c) return null;
    cur = null;
    stopLoaf();
    if (c.n < MIN_FRAMES) return null;
    let rep;
    try { rep = build(c, reason); } catch (e) { console.error('perf report failed', e); return null; }
    lastReport = rep;
    exportReport(rep);
    return rep;
  },

  lap(name) {
    const c = cur;
    if (!c || !c.open) return;
    const t = now(), s = c.frame.sec;
    s[name] = (s[name] || 0) + (t - c.mark);
    c.mark = t;
  },
  add(name, ms) {
    const c = cur;
    if (!c) return;
    const o = c.frame.outside;
    o[name] = (o[name] || 0) + ms;
  },
  ev(type, n = 1) {
    const c = cur;
    if (!c) return;
    const e = c.frame.evs;
    e[type] = (e[type] || 0) + n;
    c.evTotals[type] = (c.evTotals[type] || 0) + n;
  },
  cost(type, ms) {
    const c = cur;
    if (!c) return;
    const e = c.effects[type] ||= { count: 0, frames: 0, hit: 0, cost: 0, costMax: 0 };
    e.count++; e.cost += ms; if (ms > e.costMax) e.costMax = ms;
  },
  snapshot(bytes, ms) {
    const c = cur;
    if (!c) return;
    const t = now();
    if (c.snapLast && !document.hidden) {
      const iv = t - c.snapLast;
      c.snapIntervals.push(iv);
      if (iv > SNAP_MS * SNAP_GAP_K && c.snapGaps.length < 500) c.snapGaps.push({ t: r2((t - c.t0) / 1000), ms: r1(iv) });
      const row = c.secRows[Math.floor((t - c.t0) / 1000)];
      if (row) { row.snaps++; row.snapMax = Math.max(row.snapMax, iv); }
    }
    c.snapLast = t; c.snapBytes += bytes; c.snapCount++; c.snapMs.push(ms);
  },
  ping(rtt, srv) {
    const c = cur;
    if (!c) return;
    c.lastPing = rtt;
    c.pings.push({ t: r1((now() - c.t0) / 1000), rtt, ...(srv ? { srv } : {}) });
  },
  resync() { if (cur) { cur.resyncs++; this.ev('net:resync'); } },
  simBehind(ticks) { if (cur) { cur.simBehind += ticks; this.ev('sim:behind'); } },
  resChange(from, to) { if (cur) { cur.resChanges.push({ t: r2((now() - cur.t0) / 1000), from: r2(from), to: r2(to) }); this.ev('res:change'); } },
  note(text) { if (cur && cur.notes.length < 50) cur.notes.push({ t: r1((now() - cur.t0) / 1000), text }); },

  download(rep = lastReport) { if (rep) download(fileName(rep), JSON.stringify(rep, null, 1)); },
};

// Long Animation Frames (Chrome 123+): which scripts ran in a frame that blocked for 50 ms or more.
function startLoaf() {
  stopLoaf();
  const types = PerformanceObserver.supportedEntryTypes || [];
  const type = types.includes('long-animation-frame') ? 'long-animation-frame' : types.includes('longtask') ? 'longtask' : null;
  if (!type) return;
  try {
    loafObs = new PerformanceObserver((list) => {
      const c = cur;
      if (!c) return;
      for (const e of list.getEntries()) {
        if (c.loaf.length >= 300) break;
        const row = { t: r2((e.startTime - c.t0) / 1000), ms: r1(e.duration), type };
        if (e.blockingDuration != null) row.blocking = r1(e.blockingDuration);
        if (e.renderStart) row.renderAt = r1(e.renderStart - e.startTime);
        if (e.styleAndLayoutStart) row.layoutAt = r1(e.styleAndLayoutStart - e.startTime);
        if (e.scripts?.length) {
          row.scripts = [...e.scripts].sort((a, b) => b.duration - a.duration).slice(0, 4).map((s) => ({
            ms: r1(s.duration), fn: s.sourceFunctionName || s.invoker || '', src: (s.sourceURL || '').replace(location.origin, '') + (s.sourceCharPosition >= 0 ? `@${s.sourceCharPosition}` : ''),
            type: s.invokerType, layout: s.forcedStyleAndLayoutDuration ? r1(s.forcedStyleAndLayoutDuration) : undefined,
          }));
        }
        c.loaf.push(row);
      }
    });
    loafObs.observe({ type, buffered: false });
  } catch { loafObs = null; }
}
function stopLoaf() { try { loafObs?.disconnect(); } catch { /* gone */ } loafObs = null; }

// ---- the report -----------------------------------------------------------------------------------------------

function pct(sorted, p) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0; }
function stats(arr) {
  if (!arr.length) return null;
  const s = Float64Array.from(arr).sort();
  let sum = 0;
  for (const v of s) sum += v;
  return { mean: r2(sum / s.length), p50: r2(pct(s, 0.5)), p90: r2(pct(s, 0.9)), p95: r2(pct(s, 0.95)), p99: r2(pct(s, 0.99)), p999: r2(pct(s, 0.999)), max: r2(s[s.length - 1]) };
}
// The "1% low": the frame rate over the worst 1% of frames.
function low(arr, share) {
  if (!arr.length) return 0;
  const s = Float64Array.from(arr).sort().reverse();
  const n = Math.max(1, Math.floor(s.length * share));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += s[i];
  return r1(1000 / (sum / n));
}
function b64(u16, n) {
  const bytes = new Uint8Array(u16.buffer, 0, n * 2);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function env(c) {
  const out = {
    userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency, memoryGB: navigator.deviceMemory,
    dpr: devicePixelRatio, screen: `${screen.width}x${screen.height}`, window: `${innerWidth}x${innerHeight}`,
    settings: { quality: settings.get('quality'), killFx: settings.get('killFx'), nearMiss: settings.get('nearMiss'), hitboxes: settings.get('hitboxes'), viewZoom: settings.get('viewZoom'), volume: settings.get('volume') },
  };
  try {
    const gl = game?.renderer?.gl;
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      out.gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      out.canvas = `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`;
    }
    out.res = game?.__res;
  } catch { /* no GL */ }
  return out;
}

function build(c, reason) {
  const dur = (now() - c.t0) / 1000;
  const play = c.play, playS = play.length ? play.reduce((a, b) => a + b, 0) / 1000 : 0;
  const refresh = c.refresh || 1000 / 60;
  const baseRate = play.length ? c.playHitches / play.length : 0;
  const anyAfter = 1 - (1 - baseRate) ** AFTER;   // chance any window of AFTER frames holds a hitch

  const sections = {};
  for (const k in c.secs) {
    const arr = c.secs[k];
    // Frames the section did not run in count as 0 for its mean.
    const st = stats(arr);
    let sum = 0;
    for (const v of arr) sum += v;
    sections[k] = { meanPerFrame: r2(sum / Math.max(1, c.secFrames)), ranFrames: arr.length, p99: st.p99, max: st.max, overHalfFrame: arr.filter((v) => v > refresh * 0.5).length };
  }
  const outside = {};
  for (const k in c.outsideSum) outside[k] = { meanPerFrame: r2(c.outsideSum[k] / Math.max(1, c.secFrames)), max: r1(c.outsideMax[k]) };

  const effects = Object.entries(c.effects).map(([type, e]) => {
    const rate = e.frames ? e.hit / e.frames : 0;
    return {
      event: type, total: c.evTotals[type] ?? e.count, framesWithIt: e.frames,
      hitchAfter: r2(rate), lift: anyAfter > 0 ? r2(rate / anyAfter) : null,
      handlerMs: e.count ? { mean: r2(e.cost / e.count), max: r2(e.costMax), calls: e.count } : null,
    };
  }).sort((a, b) => (b.lift ?? 0) * Math.sqrt(b.framesWithIt) - (a.lift ?? 0) * Math.sqrt(a.framesWithIt));

  const rtts = c.pings.map((p) => p.rtt).filter((v) => v > 0);
  const snapExp = SNAP_MS;
  const iv = c.snapIntervals;
  let jitter = 0;
  if (iv.length > 1) { const m = iv.reduce((a, b) => a + b, 0) / iv.length; jitter = Math.sqrt(iv.reduce((a, b) => a + (b - m) ** 2, 0) / iv.length); }
  const srv = c.pings.filter((p) => p.srv).map((p) => p.srv);
  const server = srv.length ? {
    tickMsMean: r2(srv.reduce((a, s) => a + (s.mean || 0), 0) / srv.length),
    tickMsMax: r1(Math.max(...srv.map((s) => s.max || 0))),
    overBudgetTicks: srv.reduce((a, s) => a + (s.over || 0), 0),
    catchupTicks: srv.reduce((a, s) => a + (s.catchup || 0), 0),
    loopLateMax: r1(Math.max(...srv.map((s) => s.late || 0))),
  } : null;

  const hitches = [...c.hitches].sort((a, b) => a.t - b.t);
  // Long Animation Frames next to the hitches they explain.
  for (const h of hitches) {
    const l = c.loaf.find((e) => e.t <= h.t + 0.02 && e.t + e.ms / 1000 >= h.t - h.ms / 1000 - 0.02);
    if (l) h.loaf = l;
  }

  const summary = {
    durationS: r1(dur), playS: r1(playS), frames: c.n, playFrames: play.length,
    refreshHz: r1(1000 / refresh),
    unfocusedShare: play.length ? r2(c.unfocused / play.length) : 0,
    avgFps: playS ? r1(play.length / playS) : 0,
    lows: { '1%': low(play, 0.01), '0.1%': low(play, 0.001) },
    frameMs: stats(play),
    cpuMs: { total: stats(c.playCpu), update: stats(c.playUpdate), render: stats(c.playRender) },
    hitches: {
      count: c.hitchCount, inPlay: c.playHitches, droppedFrames: c.droppedTotal,
      perMinute: playS ? r1(c.playHitches / (playS / 60)) : 0,
      share: r2(baseRate * 100) + '%',
      bySeverity: c.bySev, byCause: c.byCause,
    },
    sections, outside,
    gc: c.heap ? { count: c.gcCount, freedMB: r1(c.gcBytes / 1048576), allocMBPerMin: dur ? r1(c.allocated / 1048576 / (dur / 60)) : 0, hitchesWithGc: hitches.filter((h) => h.gcMB > 0).length } : 'performance.memory not available (Chromium only)',
    net: {
      pingMs: stats(rtts), pingSamples: rtts.length,
      snapshots: { count: c.snapCount, expectedMs: r1(snapExp), interval: stats(iv), jitterMs: r1(jitter), gaps: c.snapGaps.length, kbPerSec: dur ? r1(c.snapBytes / 1024 / dur) : 0, handleMs: stats(c.snapMs) },
      clockResyncs: c.resyncs, predictionTicksDropped: c.simBehind,
      server,
    },
    resolutionChanges: c.resChanges,
  };
  return {
    kind: 'combantics-perf-report', v: VERSION, reason, startedAt: c.startedAt, endedAt: new Date().toISOString(),
    meta: c.meta, env: env(c), summary, findings: findings(summary, effects, hitches), effects,
    hitches, longFrames: c.loaf, snapshotGaps: c.snapGaps, pings: c.pings, notes: c.notes,
    timeline: c.secRows.filter(Boolean).map((r) => ({
      t: r.t, phase: r.phase, fps: r.sum ? r1(r.frames / (r.sum / 1000)) : 0, worstMs: r1(r.max), dropped: r.dropped, hitches: r.hitches,
      cpuMs: r.frames ? r1(r.cpu / r.frames) : 0, ping: r.ping, snaps: r.snaps, snapMaxMs: r1(r.snapMax),
      views: r.views, particles: r.particles, flashes: r.flashes, lights: r.lights, events: r.events,
    })),
    frames: { unit: '0.1ms', phases: PHASES, interval: b64(c.intervals, c.n), cpu: b64(c.cpus, c.n), phase: btoa(String.fromCharCode.apply(null, c.phases.subarray(0, Math.min(c.n, 0x8000)))) },
  };
}

// A few plain lines at the top of the report: what stands out.
function findings(s, effects, hitches) {
  const out = [];
  out.push(`${s.avgFps} fps average over ${s.playS}s of play at ${s.refreshHz} Hz; 1% low ${s.lows['1%']} fps, 0.1% low ${s.lows['0.1%']} fps.`);
  out.push(`${s.hitches.inPlay} hitches in play (${s.hitches.perMinute}/min, ${s.hitches.share} of frames), ${s.hitches.droppedFrames} frames dropped in all.`);
  if (s.unfocusedShare > 0.2) out.push(`The page did not have focus for ${Math.round(s.unfocusedShare * 100)}% of play: the browser may have throttled it, so these numbers may not be the game's.`);
  const causes = Object.entries(s.hitches.byCause).sort((a, b) => b[1] - a[1]);
  if (causes.length) out.push(`Likeliest causes: ${causes.slice(0, 4).map(([k, v]) => `${k} (${v})`).join(', ')}.`);
  const heavy = Object.entries(s.sections).sort((a, b) => b[1].p99 - a[1].p99).slice(0, 3);
  if (heavy.length) out.push(`Heaviest frame sections (p99): ${heavy.map(([k, v]) => `${k} ${v.p99} ms`).join(', ')}.`);
  for (const e of effects.filter((e) => e.framesWithIt >= 3 && e.lift >= 2).slice(0, 5)) {
    out.push(`'${e.event}' is followed by a hitch ${Math.round(e.hitchAfter * 100)}% of the time (${e.lift}x the usual)${e.handlerMs ? `; its handlers take ${e.handlerMs.mean} ms on average, ${e.handlerMs.max} ms at most` : ''}.`);
  }
  if (typeof s.gc === 'object' && s.gc.hitchesWithGc) out.push(`${s.gc.hitchesWithGc} of the detailed hitches had a garbage collection in them (${s.gc.allocMBPerMin} MB allocated a minute).`);
  const n = s.net;
  if (n.pingMs) out.push(`Ping ${n.pingMs.p50} ms typical, ${n.pingMs.max} ms worst; snapshots every ${n.snapshots.interval?.p50 ?? '?'} ms (expected ${n.snapshots.expectedMs}), jitter ${n.snapshots.jitterMs} ms, ${n.snapshots.gaps} gaps.`);
  if (n.server && (n.server.overBudgetTicks || n.server.catchupTicks)) out.push(`Server: ${n.server.overBudgetTicks} ticks over budget, ${n.server.catchupTicks} catch-up ticks, worst tick ${n.server.tickMsMax} ms.`);
  if (n.predictionTicksDropped) out.push(`Prediction dropped ${n.predictionTicksDropped} ticks to keep up (slow frames).`);
  if (s.resolutionChanges.length) out.push(`The render resolution changed ${s.resolutionChanges.length} time(s) (the auto step-down for slow frames).`);
  const worst = [...hitches].sort((a, b) => b.ms - a.ms)[0];
  if (worst) out.push(`Worst frame: ${worst.ms} ms at ${worst.t}s (${worst.cause}).`);
  return out;
}

// ---- export ---------------------------------------------------------------------------------------------------

function fileName(rep) {
  const d = new Date(rep.endedAt), p = (v) => String(v).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const where = String(rep.meta?.map || rep.meta?.lobby || 'match').replace(/[^a-z0-9-]+/gi, '-').slice(0, 24);
  return `perf-${stamp}-${where}.json`;
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

let onSaved = null;
/** fn(text) is told where each report went (main.js puts it in the chat). */
export function onPerfSaved(fn) { onSaved = fn; }

async function exportReport(rep) {
  const name = fileName(rep), text = JSON.stringify(rep, null, 1);
  if (LOCAL) {
    try {
      const res = await fetch('/api/dev/perf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, report: rep }) });
      if (res.ok) { const { path } = await res.json(); onSaved?.(`Performance report saved: ${path}`); return; }
    } catch { /* fall through to a download */ }
  }
  download(name, text);
  onSaved?.(`Performance report downloaded: ${name}`);
}
