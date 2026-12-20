// What the browser draws that only the Undercity has (shared/biomes/README.md), beyond its kinds: the railway's signals
// and the train's headlight, the steps of the escalators on the move, and the arcs off a live rail. Where the lines and
// the escalators are comes from the strip itself, so a signal stands there before its train has ever been seen.
// Graphics quality (README "Motion and graphics quality"): Low keeps every tell (the signals, the bell, a rail's charge
// creeping in and its feeder's lamp) at half the sparks; High adds brake sparks and the beam's pool on the floor; Ultra
// the dust a train drags, a second halo on a live rail, and more of every spray.
import { FX_TEX } from '../fx.js';

const SQ = 21, TAIL = 18;             // m: a square; the train's length (undercity.parts.js)
const ESC_W = 10.5, ESC_H = 6, ESC_SPEED = 3, PITCH = 0.75;   // an escalator, and how far apart its steps are drawn
const WHEELS = [-2.3, -1.2, 1.2, 2.3];   // m: the wheels under a car, from its middle
const RED = 0xff3a24, GREEN = 0x56e08a, LAMP = 0xffe2a8, ARC = 0xbfe6ff;
const BEAT = 0.36;                              // s between strokes of the bell, and flashes of the signals
const LEVEL = [0, 0.5, 1, 1.7];                 // particles by graphics tier, of High's
const FEED_LAMP = [0.27, -1.48];                // the lamp on a feeder box, from its foot (undercity.parts.js)

export default function create(ctx) {
  const { scene, metal, PPM, DEPTH, quality, flat, still, cue, shake, view, things, part } = ctx;
  const tier = ctx.tier || (() => (flat() ? 0 : quality() < 1 ? 1 : 2));
  const behind = scene.add.graphics().setDepth(DEPTH.prop - 1).setBlendMode('ADD');   // the headlight's beam, under what it falls on
  const fit = scene.add.graphics().setDepth(DEPTH.prop + 2);                          // signal heads, steps
  const lit = scene.add.graphics().setDepth(DEPTH.prop + 3).setBlendMode('ADD');      // what glows
  const sparks = part(FX_TEX.ember, { speed: { min: 50, max: 300 }, angle: { min: 190, max: 350 }, gravityY: 760, lifespan: { min: 200, max: 620 }, scale: { start: 0.3, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xffffff, ARC, 0xffe0a0], blendMode: 'ADD' }, DEPTH.fx);
  const smoke = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -30, max: 30 }, speedY: { min: -70, max: -20 }, lifespan: { min: 700, max: 1500 }, scale: { start: 0.25, end: 0.9 }, alpha: { start: 0.4, end: 0 }, tint: 0x4a4a50 }, DEPTH.prop + 1);
  // the glass and the fizz out of a vendor that bursts; the grit a train drags along its bed (Ultra)
  const glass = part(FX_TEX.ember, { speed: { min: 80, max: 320 }, angle: { min: 200, max: 340 }, gravityY: 900, lifespan: { min: 400, max: 900 }, scale: { min: 0.1, max: 0.22 }, alpha: { start: 1, end: 0.3 }, tint: [0xdff2ff, 0xa8d8ff, 0xffffff], blendMode: 'ADD' }, DEPTH.fx);
  const grit = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -40, max: 40 }, speedY: { min: -30, max: -4 }, lifespan: { min: 600, max: 1300 }, scale: { start: 0.3, end: 1.2 }, alpha: { start: 0.28, end: 0 }, tint: [0x5a524a, 0x6a6058] }, DEPTH.prop + 1);
  const caps = [[sparks, 140], [smoke, 30], [glass, 50], [grit, 30]];
  let T = -1;
  // the caps follow the setting as it changes
  const retier = () => { const t = tier(); if (t === T) return; T = t; for (const [e, c] of caps) e.maxAliveParticles = Math.max(1, Math.round(c * (LEVEL[t] || 0.5))); };
  retier();
  const lamp = metal.glow(LAMP, 9, { light: true, intensity: 1 });
  lamp.setVisible(false);

  let lines = [], stairs = [], feeders = [], rails = new Map(), clock = 0, acc = 0, shown = true;
  // what is known of a line from one window to the next, by where its track starts
  const known = new Map();
  const near = (x, y, m) => { const v = view(); return x * PPM > v.x - m * PPM && x * PPM < v.right + m * PPM && y * PPM > v.y - m * PPM && y * PPM < v.bottom + m * PPM; };
  // n at High; fewer at Low, more at Ultra (a fraction is a chance, so a thin spray still comes at Low)
  const spray = (e, x, y, n) => { const w = n * (LEVEL[T] || 0.5) * (still() ? 0.4 : 1), c = Math.floor(w) + (Math.random() < w % 1 ? 1 : 0); if (c > 0) e.emitParticleAt(x * PPM, y * PPM, c); };
  // the place on a line nearest the middle of the view: where its bell and its wheels are heard from
  const ear = (l) => { const v = view(); return Math.max(l.x0, Math.min(l.x1, (v.x + v.width / 2) / PPM)); };

  function signal(x, y, red) {
    const px = x * PPM, py = y * PPM, u = PPM;
    fit.fillStyle(0x23262b, 1).fillRect(px - 0.06 * u, py - 1.1 * u, 0.12 * u, 0.7 * u);
    fit.fillStyle(0x15171b, 1).fillRoundedRect(px - 0.3 * u, py - 0.5 * u, 0.6 * u, 1.1 * u, 0.12 * u);
    fit.lineStyle(0.05 * u, 0x6d5a34, 1).strokeRoundedRect(px - 0.3 * u, py - 0.5 * u, 0.6 * u, 1.1 * u, 0.12 * u);
    for (const [dy, on, c, off] of [[-0.2, red === true, RED, 0x4a1612], [0.3, red === false, GREEN, 0x143a24]]) {
      fit.fillStyle(on ? c : off, 1).fillCircle(px, py + dy * u, 0.18 * u);
      if (!on) continue;
      lit.fillStyle(c, 0.3).fillCircle(px, py + dy * u, 0.42 * u).fillStyle(c, c === RED ? 0.16 : 0.07).fillCircle(px, py + dy * u, 0.95 * u);
    }
  }

  // the beam from the cab at nose x: a cone laid in bands, each shorter and brighter than the last
  function beam(x, y, dir, k) {
    for (const [len, a] of [[21, 0.05], [14, 0.07], [8, 0.09], [3.5, 0.12]]) {
      const far = x + dir * len;
      behind.fillStyle(LAMP, a * k).fillPoints([{ x: x * PPM, y: (y - 0.15) * PPM }, { x: far * PPM, y: (y - 0.15 - len * 0.09) * PPM }, { x: far * PPM, y: Math.min(y + 0.15 + len * 0.16, y + 1.3) * PPM }, { x: x * PPM, y: (y + 0.15) * PPM }], true);
    }
    lit.fillStyle(0xffffff, 0.9 * k).fillCircle(x * PPM, y * PPM, 0.15 * PPM).fillStyle(LAMP, 0.35 * k).fillCircle(x * PPM, y * PPM, 0.5 * PPM);
    // where it falls on the bed ahead (High up), and a second halo round the lamp (Ultra)
    if (T >= 2) for (const [at, w, a] of [[5, 4.5, 0.07], [9, 7, 0.04]]) behind.fillStyle(LAMP, a * k).fillEllipse((x + dir * at) * PPM, (y + 1.3) * PPM, w * PPM, 0.55 * PPM);
    if (T >= 3) lit.fillStyle(LAMP, 0.1 * k).fillCircle(x * PPM, y * PPM, 1.3 * PPM);
  }

  function trains(dt) {
    let best = null;
    const cabs = things('undercityCabLeft');
    for (const l of lines) {
      const cab = cabs.find((c) => Math.abs(c.y - l.y) < 1 && c.x > l.x0 - 2 && c.x < l.x1 + 2), s = l.s;
      let dir = 0, tail = 0;
      if (cab) {
        tail = cab.x - 3;
        // (smoothed: a drawn position comes in steps)
        if (s.was != null && dt > 0) { const was = s.v; s.v += ((tail - s.was) / dt - s.v) * Math.min(1, dt * 8); s.a += ((s.v - was) / dt - s.a) * Math.min(1, dt * 4); }
        s.was = tail;
        dir = Math.abs(s.v) > 0.6 ? Math.sign(s.v) : 0;
      }
      const warn = s.bell > clock, flash = Math.floor((s.bell - clock) / BEAT) % 2 === 0;
      if (warn && clock >= s.stroke) { s.stroke = clock + BEAT; const x = ear(l); if (near(x, l.y, 4)) cue('chargeFull', x, l.y - 3, 0.55); }
      for (const x of l.signals) if (near(x, l.y - 5.6, 2)) signal(x, l.y - 5.6, warn ? (flash ? true : null) : !!dir);
      if (!cab || !(dir || warn)) continue;
      const d = dir || s.dir, nose = d > 0 ? tail + TAIL : tail, y = l.y - 1.35;
      if (near(nose + d * 8, y, 16)) {
        beam(nose, y, d, dir ? 1 : 0.6);
        const v = view(), far = Math.hypot(nose * PPM - v.centerX, y * PPM - v.centerY);
        if (!best || far < best.far) best = { far, x: nose + d * 2.5, y };
      }
      if (!dir) continue;
      const pace = Math.min(1, Math.abs(s.v) / 22);
      if (clock >= s.clack && pace > 0.2) { s.clack = clock + 0.16 + 0.2 * (1 - pace); const x = Math.max(tail, Math.min(tail + TAIL, ear(l))); if (near(x, y, 6)) { cue('step', x, y, 0.5 * pace); if (!still()) shake(1.4 * pace); } }
      if (Math.random() < dt * 22 * pace) { const x = tail + 0.6 + Math.random() * (TAIL - 1.2); if (near(x, l.y, 2)) spray(sparks, x, l.y - 0.08, 2); }
      // braking into the end of the line: the wheels throw sparks off the rail at every bogie (High up)
      if (T >= 2 && s.v * s.a < -3 && pace > 0.08) {
        const want = dt * 70 * Math.min(1, -s.v * s.a / 120);
        for (let i = 0, n = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0); i < n; i++) {
          const x = tail + TAIL / 2 + (Math.floor(Math.random() * 3) - 1) * 6 + WHEELS[Math.floor(Math.random() * 4)];
          if (near(x, l.y, 2)) spray(sparks, x, l.y - 0.1, 2.5);
        }
      }
      // and the dust it drags along its bed (Ultra)
      if (T >= 3 && pace > 0.35 && Math.random() < dt * 12 * pace) { const x = d > 0 ? tail : tail + TAIL; if (near(x, l.y, 3)) spray(grit, x - d * Math.random() * 2, l.y - 0.3, 1); }
    }
    lamp.setVisible(!!best);
    if (best) lamp.setPosition(best.x * PPM, best.y * PPM);
  }

  function steps() {
    for (const e of stairs) {
      if (!near(e.x, e.y - 3, 7)) continue;
      const slope = Math.hypot(ESC_W, ESC_H), n = Math.floor(slope / PITCH), s = e.left ? -1 : 1, at = still() ? 0 : ((clock * ESC_SPEED * (e.up ? 1 : -1)) % PITCH + PITCH) % PITCH;
      for (let i = 0; i <= n; i++) {
        const t = (i * PITCH + at) / slope;
        if (t > 0.985) continue;
        const x = (e.x + s * (-ESC_W / 2 + ESC_W * t)) * PPM, y = (e.y - ESC_H * t) * PPM, w = 0.62 * PPM * s;
        fit.fillStyle(0x1b1d22, 1).fillTriangle(x, y + 0.02 * PPM, x + w, y + 0.02 * PPM, x + w, y - 0.33 * PPM);
        fit.lineStyle(0.06 * PPM, 0xd8b45a, 0.9).lineBetween(x, y, x + w, y);   // the yellow nosing of the step
      }
    }
  }

  // A rail: in its tell the charge creeps along it (a glow that grows, the insulators flashing, a few arcs, more each
  // moment), and the lamp on its feeder blinks; live, it is lit end to end and arcs all over; its feeder's lamp burns.
  function arcs() {
    for (const [id, r] of rails) {
      if (r.till < clock) { rails.delete(id); continue; }
      if (!near(r.x, r.y, 4)) continue;
      const live = r.k === 'live', u = Math.max(0, Math.min(1, (clock - r.from) / r.s));
      // (redrawn a dozen times a second, held still under reduced motion)
      const beat = still() ? 1 : Math.floor(clock * 14), rnd = (i) => { const v = Math.sin((beat + r.x) * 12.9898 + i * 78.233) * 43758.5453; return v - Math.floor(v); };
      const f = feeders.find((q) => Math.abs(q.x - r.x) < 0.2 && Math.abs(q.y - 0.6 - r.y) < 0.3);
      if (f) {
        const on = live || still() || Math.floor(clock * 8) % 2 === 0, lx = (f.feed + FEED_LAMP[0]) * PPM, ly = (f.y + FEED_LAMP[1]) * PPM;
        if (on) { lit.fillStyle(0xff7a4a, 0.95).fillCircle(lx, ly, 0.09 * PPM).fillStyle(0xff5a3a, live ? 0.3 : 0.22).fillCircle(lx, ly, 0.36 * PPM); if (T >= 3) lit.fillStyle(0xff5a3a, 0.08).fillCircle(lx, ly, 0.9 * PPM); }
        // the feed running to the rail along the floor: pulses, slow while it charges, fast when it is live (High up)
        if (T >= 2) {
          const end = r.x + Math.sign(f.feed - r.x) * 2.7, len = Math.abs(f.feed - end), y = f.y - 0.06;
          for (let i = 0; i < 3; i++) { const t = still() ? (i + 0.5) / 3 : ((clock * (live ? 2.2 : 0.8)) + i / 3) % 1, x = f.feed + (end - f.feed) * t; if (len > 0.3) lit.fillStyle(ARC, live ? 0.7 : 0.35).fillCircle(x * PPM, y * PPM, 0.06 * PPM); }
        }
      }
      if (live) {
        const a = still() ? 0.2 : 0.16 + 0.1 * rnd(77);
        lit.fillStyle(ARC, a).fillRect((r.x - 2.7) * PPM, (r.y - 0.28) * PPM, 5.4 * PPM, 0.55 * PPM).fillStyle(0xffffff, 0.55).fillRect((r.x - 2.7) * PPM, (r.y - 0.08) * PPM, 5.4 * PPM, 0.07 * PPM);
        if (T >= 3) lit.fillStyle(ARC, 0.06).fillRect((r.x - 3.1) * PPM, (r.y - 0.9) * PPM, 6.2 * PPM, 1.5 * PPM);
      } else {
        lit.fillStyle(ARC, 0.05 + 0.22 * u * u).fillRect((r.x - 2.7) * PPM, (r.y - 0.16) * PPM, 5.4 * PPM, 0.3 * PPM);
        for (let i = 0; i < 3; i++) if (rnd(40 + i) < 0.25 + 0.6 * u) lit.fillStyle(ARC, 0.5).fillCircle((r.x - 2.1 + i * 2.1) * PPM, (r.y + 0.32) * PPM, (0.12 + 0.1 * u) * PPM);
      }
      const n = live ? [0, 2, 4, 6][T] : Math.round(1 + u * (T >= 2 ? 3 : 2));
      for (let k = 0; k < n; k++) {
        if (!live && rnd(90 + k) > 0.35 + 0.6 * u) continue;
        const x = r.x - 2.5 + rnd(k) * 4, y = r.y - 0.05, h = live ? 0.75 : 0.2 + 0.4 * u;
        lit.lineStyle(0.07 * PPM, k % 2 ? ARC : 0xffffff, live ? 0.95 : 0.55 + 0.35 * u).beginPath().moveTo(x * PPM, y * PPM);
        for (let j = 1; j <= 5; j++) lit.lineTo((x + j * 0.26) * PPM, (y - Math.sin((j / 5) * Math.PI) * h - (j < 5 ? (rnd(k * 9 + j) - 0.5) * 0.4 : 0)) * PPM);
        lit.strokePath();
      }
    }
  }

  return {
    stand(map) {
      lines = []; stairs = []; feeders = [];
      const k0 = map.drift.k0, seen = new Set();
      for (let k = Math.max(0, k0 - 1); k < k0 + 15; k++) {
        if (map.drift.strip.biomeAt(k).id !== 'undercity') continue;
        for (const f of map.drift.strip.features(k)) {
          if (f.type === 'undercityEscalator') stairs.push({ x: f.x, y: f.y, left: f.left, up: f.up });
          if (f.type === 'undercityRail') feeders.push({ x: f.x, y: f.y, feed: f.feed });
          if (f.type !== 'undercityTrain') continue;
          const key = Math.round(f.x) + ',' + Math.round(f.y), [x0, , x1] = f.danger, signals = [];
          for (let x = x0 + 0.8; x < x1; x += SQ) signals.push(x);
          signals.push(x1 - 0.8);
          if (!known.has(key)) known.set(key, { bell: 0, stroke: 0, clack: 0, v: 0, a: 0, was: null, dir: 1 });
          seen.add(key);
          lines.push({ x0, x1, y: f.y, signals, s: known.get(key) });
        }
      }
      for (const key of known.keys()) if (!seen.has(key)) known.delete(key);
    },
    event(ev) {
      if (ev.k === 'bell') { const l = lines.find((q) => Math.abs(q.y - ev.y - 2) < 1 && Math.abs(q.x0 - ev.x0) < 2); if (l) { l.s.bell = clock + ev.s; l.s.stroke = clock; l.s.dir = ev.dir; } return; }
      if (ev.k === 'tell' || ev.k === 'live') { rails.set(ev.id, { k: ev.k, x: ev.x, y: ev.y, from: clock, s: ev.s || 1, till: clock + ev.s }); if (near(ev.x, ev.y, 4)) cue(ev.k === 'live' ? 'zap' : 'crackle', ev.x, ev.y, ev.k === 'live' ? 0.35 : 0.5); return; }
      if (ev.k === 'dead') { rails.delete(ev.id); if (near(ev.x, ev.y, 4)) { spray(sparks, ev.x, ev.y, 14); spray(smoke, ev.x, ev.y - 0.2, 3); } return; }
      if (!near(ev.x, ev.y, 8)) return;
      if (ev.k === 'go') cue('gate', ev.x, ev.y, 0.5);
      else if (ev.k === 'struck') { spray(sparks, ev.x, ev.y, 22); if (near(ev.x, ev.y, -3) && !still()) shake(6); }
      else if (ev.k === 'blown') { spray(sparks, ev.x, ev.y, 30); spray(smoke, ev.x, ev.y, 6); cue('crackle', ev.x, ev.y, 0.8); }
      else if (ev.k === 'cans') { spray(glass, ev.x - 0.18, ev.y - 0.1, 16); spray(sparks, ev.x, ev.y - 0.6, 10); spray(smoke, ev.x, ev.y - 0.4, 3); }
    },
    update(now, dt) {
      if (!shown) return;
      dt = Math.min(dt, 0.1);
      clock += dt; acc += dt;
      retier();
      behind.clear(); fit.clear(); lit.clear();
      trains(dt); steps(); arcs();
      for (; acc >= 0.06; acc -= 0.06) for (const r of rails.values()) {
        if (!near(r.x, r.y, 3)) continue;
        const u = Math.min(1, (clock - r.from) / r.s);
        if (Math.random() < (r.k === 'live' ? 0.6 : 0.15 + 0.35 * u)) spray(sparks, r.x + (Math.random() - 0.5) * 5.2, r.y, r.k === 'live' ? 3 : 2);
      }
    },
    setVisible(v) { shown = v; for (const o of [behind, fit, lit, sparks, smoke, glass, grit]) o.setVisible(v); if (!v) { lamp.setVisible(false); rails.clear(); for (const [e] of caps) e.killAll?.(); } },
    destroy() { for (const o of [behind, fit, lit, sparks, smoke, glass, grit, lamp]) o.destroy(); rails.clear(); known.clear(); lines = []; stairs = []; feeders = []; },
  };
}
