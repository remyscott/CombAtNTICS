// What the browser draws that only the Reactor Hall has (shared/biomes/README.md): the drive stems the control rods
// hang from and the lamps that flash before they fall, the arc and the sparks that climb the terminals before it, the
// core running critical and the ring it throws out, and the pulse of an accelerator. Where each thing stands is read off
// the strip and when off the server's tick, as the sim does it; what only the sim knows comes as 'biome' events.
import { ROD_LATCH, ROD_FALL, ROD_DROP, rodTime, ARC_PERIOD, ARC_CHARGE, ARC_TIP, arcTime, CORE_FUSE } from '/shared/biomes/reactor.parts.js';

const COOL = 0x46deff, PALE = 0xeaf6ff, ARC = 0x9fc4ff, HEAT = 0xff7a2a, WARN = 0xffb020;
const HALF = 3.75;   // m: half a control rod

export default function create({ scene, client, PPM, DEPTH, still, quality, cue, shake, map, view, squares, things }) {
  const steel = scene.add.graphics().setDepth(DEPTH.prop - 1);                          // what is solid: the stems
  const light = scene.add.graphics().setDepth(DEPTH.fx).setBlendMode('ADD');            // what is light
  let rods = [], arcs = [];
  const bolts = [], cores = [], pulses = [];   // live effects, each with the time it ends
  const P = (m) => m * PPM;
  const seen = (x, y, r) => { const v = view(); return P(x + r) > v.x && P(x - r) < v.right && P(y + r) > v.y && P(y - r) < v.bottom; };
  const near = (list, x, y) => list.find((v) => Math.abs(v.x - x) < 0.5 && Math.abs(v.y - y) < 0.5);

  // A jagged line from (x0, y0) to (x1, y1), `amp` m off true at most, the same for the same seed.
  const jag = (x0, y0, x1, y1, amp, seed, width, colour, alpha) => {
    const len = Math.hypot(x1 - x0, y1 - y0) || 1, n = Math.max(3, Math.round(len / 0.45)), nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    light.lineStyle(P(width), colour, alpha).beginPath().moveTo(P(x0), P(y0));
    for (let i = 1; i < n; i++) {
      const s = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453, o = (s - Math.floor(s) - 0.5) * 2 * amp, t = i / n;
      light.lineTo(P(x0 + (x1 - x0) * t + nx * o), P(y0 + (y1 - y0) * t + ny * o));
    }
    light.lineTo(P(x1), P(y1)).strokePath();
  };
  const bolt = (x0, y0, x1, y1, seed, k) => {
    jag(x0, y0, x1, y1, 0.34, seed, 0.5, 0x3a62ff, 0.22 * k);
    jag(x0, y0, x1, y1, 0.34, seed, 0.2, ARC, 0.65 * k);
    jag(x0, y0, x1, y1, 0.34, seed, 0.07, 0xffffff, k);
    if (quality() >= 1) jag(x0, y0, x1, y1, 0.75, seed + 7, 0.05, ARC, 0.5 * k);
  };

  return {
    stand(m) {
      rods = []; arcs = [];
      for (const k of squares()) for (const f of m.drift.strip.features(k)) { if (f.type === 'reactorRod') rods.push(f); else if (f.type === 'reactorArc') arcs.push(f); }
    },
    event(ev) {
      const now = performance.now();
      if (ev.k === 'arc') {
        bolts.push({ x: ev.x, y: ev.y, x2: ev.x2, y2: ev.y2, end: now + 100, seed: now % 997 });
        if (ev.first) cue('zap', (ev.x + ev.x2) / 2, (ev.y + ev.y2) / 2, 0.7);
      } else if (ev.k === 'critical') {
        cores.push({ x: ev.x, y: ev.y, r: ev.r, at: now, vent: 0, beat: -1 });
        cue('shieldBreak', ev.x, ev.y, 0.8);
      } else if (ev.k === 'vent') {
        let c = cores.find((o) => Math.abs(o.x - ev.x) < 1 && Math.abs(o.y - ev.y) < 1);
        if (!c) cores.push(c = { x: ev.x, y: ev.y, r: ev.r, at: now - CORE_FUSE * 1000, beat: 99 });
        c.vent = now; c.dur = ev.dur * 1000;
        cue('railBlast', ev.x, ev.y, 1);
        if (!still() && seen(ev.x, ev.y, ev.r)) shake(10);
      } else if (ev.k === 'ring') {
        pulses.push({ x: ev.x, y: ev.y, at: ev.at, dir: ev.dir, t: now });
        cue('rail', ev.x, ev.at, 0.35);
      }
    },
    update() {
      steel.clear(); light.clear();
      if (!map()) return;
      const tick = client.serverTick || 0, t0 = performance.now();

      // control rods: the stem down from the socket's roof, and the lamps at its tip while it is off its latch
      const hung = things('reactorRod');
      for (const f of rods) {
        if (!seen(f.x, f.y + HALF + f.drop / 2, HALF + f.drop)) continue;
        const v = hung.find((o) => Math.abs(o.x - f.x) < 0.3 && Math.abs(o.y - f.y - HALF - f.drop / 2) < f.drop / 2 + 1.5);
        if (!v) continue;
        const top = v.y - HALF;
        if (top > f.y + 0.05) {
          steel.fillStyle(0x3c434c, 1).fillRect(P(f.x - 0.17), P(f.y), P(0.34), P(top - f.y));
          steel.fillStyle(0xb9c4cc, 1).fillRect(P(f.x - 0.09), P(f.y), P(0.1), P(top - f.y));
        }
        const t = rodTime(Math.floor(tick), f.phase), tip = v.y + HALF;
        if (t > ROD_LATCH && t < ROD_FALL) {
          const k = (t - ROD_LATCH) / (ROD_FALL - ROD_LATCH), on = still() ? 0.7 : Math.sin(t * 38) > 0 ? 1 : 0.25;
          light.fillStyle(WARN, 0.85 * on).fillRect(P(f.x - 0.5), P(tip - 1.5), P(1), P(0.72));
          light.fillStyle(WARN, 0.1 + 0.14 * k * on).fillRect(P(f.x - 0.5), P(tip), P(1), P(f.drop - 0.6));   // the way it is about to come
        } else if (t >= ROD_FALL && t < ROD_FALL + ROD_DROP + 0.1 && top > f.y) {
          light.fillStyle(PALE, 0.22).fillRect(P(f.x - 0.32), P(f.y + 0.3), P(0.64), P(Math.max(0, top - f.y)));
        }
      }

      // electrodes: sparks climb both terminals and reach for each other, then the arc itself (from its event)
      const posts = arcs.length ? things('reactorElectrode') : [];
      for (const f of arcs) {
        if (!seen((f.x + f.x2) / 2, (f.y + f.y2) / 2, 8)) continue;
        const t = arcTime(Math.floor(tick), f.phase) - (ARC_PERIOD - ARC_CHARGE);
        if (t < 0 || !near(posts, f.x, f.y) || !near(posts, f.x2, f.y2)) continue;
        const k = Math.min(1, t / ARC_CHARGE), len = Math.hypot(f.x2 - f.x, f.y2 - f.y), ux = (f.x2 - f.x) / len, uy = (f.y2 - f.y) / len;
        const reach = 0.3 + k * k * (len / 2 - ARC_TIP) * 0.7, beat = still() ? 0 : Math.floor(t0 / 55);
        for (const [x, y, s] of [[f.x, f.y, 1], [f.x2, f.y2, -1]]) {
          const tx = x + ux * s * ARC_TIP, ty = y + uy * s * ARC_TIP;
          light.fillStyle(ARC, 0.2 + 0.35 * k).fillCircle(P(tx), P(ty), P(0.25 + 0.45 * k));
          light.fillStyle(0xffffff, 0.5 * k).fillCircle(P(tx), P(ty), P(0.12 + 0.16 * k));
          jag(tx, ty, tx + ux * s * reach, ty + uy * s * reach, 0.28, beat + x, 0.06, ARC, 0.35 + 0.5 * k);
          if (quality() >= 1) jag(tx, ty, tx + ux * s * reach * 0.7 - uy * 0.5 * k, ty + uy * s * reach * 0.7 + ux * 0.5 * k, 0.2, beat + y + 3, 0.05, ARC, 0.5 * k);
        }
      }
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i], k = (b.end - t0) / 100;
        if (k <= 0) { bolts.splice(i, 1); continue; }
        bolt(b.x, b.y, b.x2, b.y2, b.seed, Math.min(1, k * 1.5));
        light.fillStyle(ARC, 0.5 * k).fillCircle(P(b.x2), P(b.y2), P(0.7));
      }

      // the core: the reach of the ring marked out, a second ring closing on the core as its time runs down, then the heat
      for (let i = cores.length - 1; i >= 0; i--) {
        const c = cores[i], t = (t0 - c.at) / 1000;
        if (c.vent ? t0 - c.vent > c.dur + 450 : t > CORE_FUSE + 1) { cores.splice(i, 1); continue; }
        if (!c.vent) {
          const k = Math.min(1, t / CORE_FUSE), rate = 2 + 6 * k * k, flash = still() ? 0.6 : 0.5 + 0.5 * Math.cos(t * rate * Math.PI * 2 * 0.6);
          if (Math.floor(t * (1.5 + 2.5 * k)) !== c.beat) { c.beat = Math.floor(t * (1.5 + 2.5 * k)); cue('lowHull', c.x, c.y, 0.45); }
          if (!seen(c.x, c.y, c.r)) continue;
          light.lineStyle(P(0.07), HEAT, 0.35 + 0.4 * k);
          for (let a = 0; a < 24; a++) light.beginPath().arc(P(c.x), P(c.y), P(c.r), (a / 24) * Math.PI * 2, ((a + 0.5) / 24) * Math.PI * 2).strokePath();
          light.lineStyle(P(0.12 + 0.12 * k), WARN, 0.75).strokeCircle(P(c.x), P(c.y), P(c.r + (2.3 - c.r) * k));
          for (const [r, a] of [[4.2, 0.08], [3.2, 0.14], [2.5, 0.22]]) light.fillStyle(HEAT, a * (0.5 + flash * (0.5 + k))).fillCircle(P(c.x), P(c.y), P(r));
        } else if (seen(c.x, c.y, c.r)) {
          const u = (t0 - c.vent) / c.dur, r = 2.3 + (c.r - 2.3) * Math.min(1, u), fade = u < 1 ? 1 : Math.max(0, 1 - (t0 - c.vent - c.dur) / 450);
          for (const [w, colour, a] of [[2.2, 0xb8300c, 0.28], [1.1, HEAT, 0.5], [0.35, 0xfff0c8, 0.9]]) light.lineStyle(P(w), colour, a * fade).strokeCircle(P(c.x), P(c.y), P(Math.max(0.1, r - w / 2)));
          light.fillStyle(HEAT, 0.12 * fade).fillCircle(P(c.x), P(c.y), P(r));
        }
      }

      // the accelerator: hoops of light thrown out of the side the thing left by
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i], k = (t0 - p.t) / 350;
        if (k >= 1) { pulses.splice(i, 1); continue; }
        for (let n = 0; n < 3; n++) {
          const at = k * (3 + n * 2.2);
          light.lineStyle(P(0.16 * (1 - k) + 0.03), COOL, (1 - k) * (0.85 - n * 0.2)).strokeEllipse(P(p.x + p.dir * at), P(p.y), P(2.2 * (1 - k * 0.4)), P(7.2 * (1 - k * 0.5)));
        }
        light.fillStyle(PALE, 0.4 * (1 - k)).fillEllipse(P(p.x), P(p.at), P(2.4), P(1.1));
      }
    },
    setVisible(v) { steel.setVisible(v); light.setVisible(v); },
    destroy() { steel.destroy(); light.destroy(); bolts.length = cores.length = pulses.length = 0; },
  };
}
