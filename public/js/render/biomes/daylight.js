// What the browser draws that only the Daylight has (shared/biomes/README.md): the shaded foot of the rock behind the
// road, the ropes of its bridges, the streamers on its masts and the wind that lifts them, and the lightning: the charge
// gathering (hairs off whatever stands highest, then a stepped leader feeling its way down from the sky), the bolt and
// what it leaves (a flash, a scorch, smoke), and a struck rod alive for as long as it burns to touch.
// Graphics quality (README "Motion and graphics quality"): Low keeps the leader and the live rod, with fewer hairs and
// sparks; High branches the leader, flashes the sky and throws smoke; Ultra adds the streamer rising to meet it, a
// restrike, a second glow and more of everything.
import { FX_TEX } from '../fx.js';
import { SQ } from '/shared/driftmap.js';
import { ROCK, N, pass } from '/shared/drift.js';
import { driftLook } from '/shared/driftlooks.js';
import { gustAt, LIVE, ROD_H } from '/shared/biomes/daylight.parts.js';

const CELL_M = SQ / N;
const BACK_ROWS = 8;            // rock this close over the road comes down behind it
const RAIL = 0.95;              // m: the hand rope over the planks
const RIBBONS = [[-0.5, 0xa83a28, 2.6], [0.02, 0xd8cdb4, 2.1], [0.5, 0xd09a34, 2.5]];   // where on the yard, colour, length (m)
const BOLT_MS = 260, ARC_MS = 180, SCORCH_MS = 900;
const LEVEL = [0, 0.5, 1, 1.7];   // particles by graphics tier, of High's
const LEADER = 0.5;               // of the tell: from here on the leader comes down

export default function create(ctx) {
  const { scene, metal, client, PPM, DEPTH } = ctx;
  const tier = ctx.tier || (() => (ctx.flat() ? 0 : ctx.quality() < 1 ? 1 : 2));
  let on = true, gusts = [];
  const backs = new Map();      // square -> { shade, rock }: the foot of the rock
  const ropes = scene.add.graphics().setDepth(DEPTH.prop + 1), sparks = scene.add.graphics().setDepth(DEPTH.fx + 1).setBlendMode('ADD');
  const bolts = [];             // { x, y, x0, y0, t, ms, w, pts }
  let blow = 1;                 // which way the streaks go
  const wind = ctx.part(FX_TEX.streak, { speedX: { onEmit: () => blow * (520 + Math.random() * 260) }, speedY: { min: -12, max: 12 }, lifespan: { min: 420, max: 800 }, scaleX: { min: 0.7, max: 1.5 }, scaleY: 0.12, alpha: { start: 0.3, end: 0 }, tint: 0xf4ead0 }, DEPTH.terrain + 0.5);
  const dust = ctx.part(FX_TEX.ember, { speed: { min: 60, max: 300 }, angle: { min: 200, max: 340 }, gravityY: 620, lifespan: { min: 300, max: 800 }, scale: { start: 0.4, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xffffff, 0xbcd4ff, 0xffe2a8], blendMode: 'ADD' }, DEPTH.fx);
  const smoke = ctx.part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -30, max: 30 }, speedY: { min: -60, max: -18 }, lifespan: { min: 900, max: 2000 }, scale: { start: 0.4, end: 1.6 }, alpha: { start: 0.35, end: 0 }, tint: [0x4a4640, 0x5c564c] }, DEPTH.fx - 1);
  const caps = [[wind, 60], [dust, 60], [smoke, 24]];
  let T = -1;
  const retier = () => { const t = tier(); if (t === T) return; T = t; for (const [e, c] of caps) e.maxAliveParticles = Math.max(1, Math.round(c * (LEVEL[t] || 0.5))); };
  retier();
  // n at High, scaled by the tier (a fraction is a chance)
  const spray = (e, x, y, n) => { const w = n * (LEVEL[T] || 0.5) * (ctx.still() ? 0.4 : 1), c = Math.floor(w) + (Math.random() < w % 1 ? 1 : 0); if (c > 0) e.emitParticleAt(x * PPM, y * PPM, c); };
  const tells = [];               // { x, y, u, t }: the last word on each gathering charge
  const leaders = new Map();      // corona id -> { beat, pts: [[points]] }
  const scorches = [];            // { x, y, t }: where a bolt came down
  const liveRods = [];            // { x, top, foot, till (ms) }: a rod struck, and burning to touch

  // Where rock stands low over the road, its foot is drawn in shade behind the road, so a butte or a stack stands on
  // the ground it is part of and the road runs in front of it.
  function back(k, st) {
    const rects = [];
    let run = null;
    for (let x = k * N; x <= (k + 1) * N; x++) {
      let top = 0;
      const fl = st.floorAt(x);
      if (x < (k + 1) * N) { let y = fl - 1; while (y > 0 && fl - y <= BACK_ROWS && pass(st.cell(x, y))) y--; if (fl - y <= BACK_ROWS && st.cell(x, y) === ROCK) top = y; }
      if (run && (!top || top !== run.top || fl !== run.fl)) { rects.push(run); run = null; }
      if (top && !run) run = { x0: x, top, fl };
      if (run) run.x1 = x + 1;
    }
    if (!rects.length) return null;
    const polys = rects.map((r) => { const x0 = r.x0 * CELL_M, x1 = r.x1 * CELL_M, y0 = r.top * CELL_M, y1 = (r.fl + 0.9) * CELL_M; return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; });
    const shade = scene.add.graphics().setDepth(DEPTH.terrain - 1.2);
    shade.fillStyle(0x1b170f, 1);
    for (const p of polys) shade.fillRect(p[0][0] * PPM, p[0][1] * PPM, (p[1][0] - p[0][0]) * PPM, (p[2][1] - p[1][1]) * PPM);
    const rock = metal.terrainGroup([{ polys, finish: driftLook('daylight').rock.finish, opts: { trim: false } }], DEPTH.terrain - 1.1);   // (the ground's own tiles, baked already)
    rock.object.alpha = 0.42;
    if (!on) { shade.setVisible(false); rock.setVisible(false); }
    return { shade, rock };
  }
  const drop = (k) => { const b = backs.get(k); b?.shade.destroy(); b?.rock.destroy(); backs.delete(k); };

  function stand(map) {
    const here = new Set(ctx.squares()), st = map.drift.strip;
    for (const k of [...backs.keys()]) if (!here.has(k)) drop(k);
    gusts = [];
    for (const k of here) {
      if (!backs.has(k)) backs.set(k, back(k, st));
      for (const f of st.features(k)) if (f.type === 'daylightGust') gusts.push(f);
    }
  }

  // a forked line from one point to another, in world metres
  const fork = (x0, y0, x1, y1, n, wild) => {
    const L = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / L, ny = (x1 - x0) / L, pts = [];
    for (let i = 0; i <= n; i++) { const u = i / n, o = i && i < n ? (Math.random() - 0.5) * wild : 0; pts.push({ x: (x0 + (x1 - x0) * u + nx * o) * PPM, y: (y0 + (y1 - y0) * u + ny * o) * PPM }); }
    return pts;
  };
  const line = (pts, w, a) => {
    sparks.lineStyle(w * 4 * PPM, 0x6f9cff, 0.22 * a).strokePoints(pts, false);
    sparks.lineStyle(w * PPM, 0xf2f7ff, a).strokePoints(pts, false);
  };

  function update(now, dt) {
    const wv = ctx.view(), x0 = wv.x / PPM - 4, x1 = wv.right / PPM + 4, y0 = wv.y / PPM - 4, y1 = wv.bottom / PPM + 4, still = ctx.still(), low = ctx.quality() < 1;
    const seen = (x, y) => x > x0 && x < x1 && y > y0 && y < y1;
    retier();
    ropes.clear(); sparks.clear();
    // the ropes: a hand rope over the planks, hung from the posts, and a stay down to each plank's end
    const ends = [];
    for (const p of ctx.things('daylightPlank')) {
      if (!seen(p.x, p.y)) continue;
      const c = Math.cos(p.a), s = Math.sin(p.a), e = [-0.75, 0.75].map((d) => [p.x + c * d, p.y + s * d, p.x + c * d + s * RAIL, p.y + s * d - c * RAIL]);
      ropes.lineStyle(0.07 * PPM, 0x5a4a32, 1).lineBetween(e[0][2] * PPM, e[0][3] * PPM, e[1][2] * PPM, e[1][3] * PPM);
      ropes.lineStyle(0.045 * PPM, 0x7d6a48, 1);
      for (const q of e) ropes.lineBetween(q[0] * PPM, q[1] * PPM, q[2] * PPM, q[3] * PPM);
      ends.push(...e);
    }
    ropes.lineStyle(0.07 * PPM, 0x5a4a32, 1);
    if (ends.length) for (const p of ctx.things('daylightPost')) for (const q of ends) if (Math.abs(q[0] - p.x) < 1.1 && Math.abs(q[1] - p.y) < 1) ropes.lineBetween(p.x * PPM, (p.y - 1.6) * PPM, q[2] * PPM, q[3] * PPM);
    // the streamers: hanging, stirring, then straight out; and the wind itself, seen as streaks
    const tick = client.serverTick || 0, t = still ? 0 : now / 1000;
    for (const f of gusts) {
      const g = gustAt(f, tick), mid = f.y - 4.6, inView = f.x1 > x0 && f.x0 < x1 && f.y + f.down > y0 && f.y - f.up < y1;
      if (!inView) continue;
      if (seen(f.x, mid)) for (const [dx, color, len] of RIBBONS) {
        const lift = g < 0.2 ? g * 2.2 : 0.75 + 0.25 * g, flap = g < 0.2 ? 0.1 + g : 0.34, pts = [];
        let x = f.x + dx, y = mid;
        for (let i = 0; i <= 8; i++) {
          pts.push({ x: x * PPM, y: y * PPM });
          const a = Math.PI / 2 * (1 - lift) + Math.sin(t * (g < 0.2 ? 3 : 15) - i * 0.9 + dx * 5) * flap * (i / 8 + 0.2), st = len / 8;
          x += Math.cos(a) * st * f.dir; y += Math.sin(a) * st;
        }
        ropes.lineStyle(0.2 * PPM, 0x1a1510, 0.55).strokePoints(pts, false);
        ropes.lineStyle(0.15 * PPM, color, 1).strokePoints(pts, false);
      }
      if (g >= 0.2 && !still && dt < 0.25) {
        blow = f.dir;
        const want = [0, 7, 16, 26][T] * g * dt, n = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
        for (let i = 0; i < n; i++) wind.emitParticleAt((f.x0 + Math.random() * (f.x1 - f.x0)) * PPM, (f.y - f.up + Math.random() * (f.up + f.down)) * PPM, 1);
      }
    }
    // the charge, wherever it sits: hairs of it standing up off a rod's tip or a mech, more and longer as it gathers;
    // then the leader feeling its way down to it from the sky, step by step, so where it will land is plain
    for (let i = tells.length - 1; i >= 0; i--) if (now - tells[i].t > 400) tells.splice(i, 1);
    const beat = Math.floor(now / 70), skyY = wv.y / PPM - 1, ids = new Set();
    for (const c of ctx.things('daylightCorona')) {
      let u = 0, best = 2.5;
      for (const q of tells) { const d = Math.hypot(q.x - c.x, q.y - c.y); if (d < best) { best = d; u = q.u; } }
      ids.add(c.id);
      if (seen(c.x, c.y)) {
        const hairs = still ? 2 : Math.round([0, 3, 5, 7][T] * (0.6 + 0.8 * u));
        for (let i = 0; i < hairs; i++) {
          const a = still ? -Math.PI / 2 + (i - 0.5) : -Math.PI * Math.random(), L = still ? 1 : (0.6 + Math.random() * 1.1) * (0.7 + 0.6 * u);
          line(fork(c.x, c.y, c.x + Math.cos(a) * L, c.y + Math.sin(a) * L, 4, still ? 0 : 0.4), 0.045, 0.85);
        }
        if (T >= 3) sparks.fillStyle(0xa8ccff, 0.1 + 0.15 * u).fillCircle(c.x * PPM, c.y * PPM, (0.8 + 0.8 * u) * PPM);
      }
      if (u < LEADER || c.x < x0 || c.x > x1) { leaders.delete(c.id); continue; }
      const k = (u - LEADER) / (1 - LEADER), reach = skyY + (c.y - skyY) * (0.25 + 0.7 * k);
      let L = leaders.get(c.id);
      if (!L || (!still && L.beat !== beat)) {
        // (a new step every 70 ms; under reduced motion it is laid once and only grows)
        const n = Math.max(4, Math.min(16, Math.round((c.y - skyY) / 2)));
        L = { beat, pts: [fork(c.x + Math.sin(c.id * 3.7) * 3, skyY, c.x, c.y, n, 2.2)] };
        if (T >= 2) for (let j = 0; j < (T >= 3 ? 3 : 1); j++) { const p = L.pts[0][1 + Math.floor(Math.random() * (n - 2))], px = p.x / PPM, py = p.y / PPM; L.pts.push(fork(px, py, px + (Math.random() - 0.5) * 5, py + 1.5 + Math.random() * 3, 4, 1)); }
        leaders.set(c.id, L);
      }
      const cut = reach * PPM, a = 0.3 + 0.45 * k;
      L.pts.forEach((pts, j) => { const shown = pts.filter((p) => p.y <= cut); if (shown.length > 1) line(shown, j ? 0.03 : 0.05, j ? a * 0.6 : a); });
      // the cloud lit from inside over it (High up), and a streamer rising off the target to meet it (Ultra)
      if (T >= 2 && !still) sparks.fillStyle(0xbcd0ff, (0.04 + 0.06 * k) * (0.5 + 0.5 * Math.sin(now * 0.05))).fillEllipse(c.x * PPM, (skyY + 1) * PPM, 14 * PPM, 3 * PPM);
      if (T >= 3 && k > 0.5) line(fork(c.x, c.y, c.x + (Math.random() - 0.5) * 0.6, c.y - (k - 0.5) * 3, 4, still ? 0 : 0.5), 0.04, 0.7);
    }
    for (const id of leaders.keys()) if (!ids.has(id)) leaders.delete(id);
    // a struck rod, burning to touch for as long as it is live: it glows and crawls with arcs from tip to foot
    for (let i = liveRods.length - 1; i >= 0; i--) {
      const r = liveRods[i], left = (r.till - now) / (LIVE * 1000);
      if (left <= 0) { liveRods.splice(i, 1); continue; }
      if (!seen(r.x, r.foot)) continue;
      const fade = Math.min(1, left * 3), h = r.foot - r.top;
      sparks.fillStyle(0x8fb4ff, 0.22 * fade).fillRect((r.x - 0.2) * PPM, r.top * PPM, 0.4 * PPM, h * PPM);
      if (T >= 2) sparks.fillStyle(0x8fb4ff, 0.08 * fade).fillRect((r.x - 0.7) * PPM, r.top * PPM, 1.4 * PPM, h * PPM);
      for (let j = 0; j < (still ? 1 : [0, 2, 3, 5][T]); j++) {
        const y = still ? r.top + h / 2 : r.top + Math.random() * (h - 0.6), L = 0.6 + Math.random() * 0.8, s = Math.random() < 0.5 ? -1 : 1;
        line(fork(r.x, y, r.x + s * L * 0.6, y + L, 3, still ? 0 : 0.4), 0.035, 0.8 * fade);
      }
      if (!still && Math.random() < dt * 14) spray(dust, r.x, r.top + Math.random() * h, 1);
    }
    // where it came down: a white-hot spot cooling to a scorch
    for (let i = scorches.length - 1; i >= 0; i--) {
      const sc = scorches[i], u = (now - sc.t) / SCORCH_MS;
      if (u >= 1) { scorches.splice(i, 1); continue; }
      if (!seen(sc.x, sc.y)) continue;
      sparks.fillStyle(0xffe2a8, 0.5 * (1 - u) ** 2).fillEllipse(sc.x * PPM, sc.y * PPM, (1.4 + u) * PPM, 0.5 * PPM);
      if (T >= 3) sparks.fillStyle(0xbcd4ff, 0.18 * (1 - u)).fillCircle(sc.x * PPM, sc.y * PPM, 2.2 * PPM);
      if (u < 0.15 && T >= 2 && !still) sparks.fillStyle(0xdfe8ff, 0.14 * (1 - u / 0.15)).fillRect(wv.x - 8, wv.y - 8, wv.width + 16, wv.height + 16);
    }
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i], u = (now - (b.t ??= now)) / b.ms;
      if (u >= 1) { bolts.splice(i, 1); continue; }
      if (!b.pts || !still) {
        const n = Math.max(4, Math.min(22, Math.round(Math.hypot(b.x - b.x0, b.y - b.y0) / 1.6)));
        b.pts = [fork(b.x0, b.y0, b.x, b.y, n, b.w * 9)];
        if (b.big && !low) for (let j = 0; j < 3; j++) { const p = b.pts[0][2 + Math.floor(Math.random() * (n - 3))], px = p.x / PPM, py = p.y / PPM; b.pts.push(fork(px, py, px + (Math.random() - 0.5) * 7, py + 2 + Math.random() * 4, 5, 1)); }
      }
      // (High up it strokes twice, as lightning does: a dip, and it comes back down the same channel)
      const k = T >= 2 && b.big ? (u < 0.3 ? 1 : u < 0.45 ? 0.35 : 0.9) : 1;
      b.pts.forEach((p, j) => line(p, j ? b.w * 0.4 : b.w * (1.2 - u), (1 - u) * k));
    }
  }

  function event(ev) {
    if (ev.k === 'tell') {
      tells.push({ x: ev.x, y: ev.y, u: ev.u || 0, t: performance.now() });
      if (tells.length > 16) tells.shift();
      ctx.cue('crackle', ev.x, ev.y, 0.2 + 0.4 * (ev.u || 0));
      return;
    }
    if (ev.k === 'bolt') {
      const now = performance.now();
      bolts.push({ x: ev.x, y: ev.y, x0: ev.x + (Math.random() - 0.5) * 6, y0: -3, ms: BOLT_MS, w: 0.2, big: true });
      spray(dust, ev.x, ev.y, 18);
      if (T >= 2) spray(smoke, ev.x, ev.y, 4);
      scorches.push({ x: ev.x, y: ev.y, t: now });
      if (scorches.length > 8) scorches.shift();
      // a rod (or its stump) took it: it is live now
      for (const [kind, tall] of [['daylightRod', ROD_H], ['daylightStump', 1.5]]) for (const r of ctx.things(kind)) {
        if (Math.abs(r.x - ev.x) < 0.5 && Math.abs(r.y - tall - ev.y) < 0.8) { liveRods.push({ x: r.x, top: r.y - tall, foot: r.y - 0.8, till: now + LIVE * 1000 }); if (liveRods.length > 8) liveRods.shift(); }
      }
      ctx.cue('railBlast', ev.x, ev.y, 1);
      const wv = ctx.view();
      if (!ctx.still() && ev.x * PPM > wv.x && ev.x * PPM < wv.right) ctx.shake(14);
    } else if (ev.k === 'arc') bolts.push({ x0: ev.x, y0: ev.y, x: ev.x1, y: ev.y1, ms: ARC_MS, w: 0.1 });
    else if (ev.k === 'burst') for (let i = 0, n = [0, 5, 7, 11][T] || 5; i < n; i++) { const a = Math.random() * Math.PI * 2; bolts.push({ x0: ev.x, y0: ev.y, x: ev.x + Math.cos(a) * 4, y: ev.y + Math.sin(a) * 4, ms: ARC_MS * 1.5, w: 0.09 }); }
    if (bolts.length > 24) bolts.splice(0, bolts.length - 24);
  }

  return {
    stand, update, event,
    setVisible(v) {
      on = v;
      for (const g of [ropes, sparks, wind, dust, smoke]) g.setVisible(v);
      for (const b of backs.values()) { b?.shade.setVisible(v); b?.rock.setVisible(v); }
      if (!v) { wind.killAll?.(); dust.killAll?.(); smoke.killAll?.(); bolts.length = 0; tells.length = 0; leaders.clear(); scorches.length = 0; liveRods.length = 0; }
    },
    destroy() { for (const k of [...backs.keys()]) drop(k); for (const g of [ropes, sparks, wind, dust, smoke]) g.destroy(); bolts.length = 0; gusts = []; tells.length = 0; leaders.clear(); scorches.length = 0; liveRods.length = 0; },
  };
}
