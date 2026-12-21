// What only the Mycelium has standing in it (shared/biomes/README.md): its kinds, and how each of its features is put
// into the sim. All of it is alive, so what is cut or burst grows back from its root:
//   springcap   a cap on a short stalk that sinks under what stands on it and throws it. Hold down to stay sunk, and let
//               go to be thrown
//   puff        swells when a mech comes near it or it is hurt, and bursts into a cloud of spores that eats at
//               whatever mech stays in it
//   lasher      a tendril with a jaw at its tip. It rears back, jaw open, at what comes near, then strikes: a bite, and a yank
//               towards its root. Cut it and it has to grow back
//   rot sac     hangs from a roof until it is shot down; bursts on what it lands on, to the shooter's credit
//   bracket     a shelf to stand on
//   roots       what a giant mushroom stands on, over the road: only drawn, behind the rock (decor, not a kind)
import { Vec2 } from 'planck';
import { defineKind, box, circle, ngon, poly } from '../kinds.js';
import { BTN, CAT, GRAVITY, TICK_RATE } from '../constants.js';
import { ticks, loose, driveTo, fling, touching, hurtOnce } from './partkit.js';

const FLESH = { metal: 'fungus', rust: 0.15 }, PALE = { metal: 'fungus', tint: 0xd8c8a8, rust: 0.1 }, TEAL = { metal: 'fungus', tint: 0x3fae8c, rust: 0.05 };
const DARK = { metal: 'fungus', tint: 0x5c3a48, rust: 0.2 }, ROTTEN = { metal: 'fungus', tint: 0x7d8a2e, rust: 0.25 }, ROOTY = { metal: 'fungus', tint: 0x7a6258, rust: 0.2 }, THORN = { metal: 'clay', tint: 0xe8dcc0, rust: 0.05 };
const say = (sim, k, x, y, more) => sim.emit({ t: 'biome', b: 'mycelium', k, x: +x.toFixed(2), y: +y.toFixed(2), ...more });
// Rock between two points (a deck's planks count): a plant neither smells nor poisons through it.
const seen = (sim, x, y, e) => { const p = e.body.getPosition(); return !sim.raycast(x, y, p.x, p.y, (o) => o.isGround); };
// The nearest mech alive within r of (x, y) that can be reached from there.
function prey(sim, x, y, r) {
  let best = null, near = r;
  for (const m of sim.mechs.values()) {
    if (!m.alive || !m.core || m.core.gone) continue;
    const p = m.core.body.getPosition(), d = Math.hypot(p.x - x, p.y - y);
    if (d < near && seen(sim, x, y, m.core)) { best = m; near = d; }
  }
  return best;
}

// ---- springcap -------------------------------------------------------------------------------------------------
export const SPRING_UP = 12, SPRING_SINK = 0.55, SPRING_WAIT = 0.28;   // m it throws; m it sinks; s it takes to sink
defineKind('myceliumSpring', {
  type: 'kinematic', friction: 0.9, restitution: 0, dmg: 0, sound: 'rubber',
  shapes: [poly([[-1.45, 0.12], [-1.25, -0.2], [-0.7, -0.42], [0, -0.5], [0.7, -0.42], [1.25, -0.2], [1.45, 0.12], [0, 0.3]])],
  look: [
    poly([[-1.2, 0.06], [1.2, 0.06], [0.75, 0.36], [-0.75, 0.36]], { finish: PALE }),
    poly([[-1.45, 0.12], [-1.25, -0.2], [-0.7, -0.42], [0, -0.5], [0.7, -0.42], [1.25, -0.2], [1.45, 0.12], [0, 0.16]], { finish: { ...TEAL, detail: 'dome' } }),
    circle(0.14, -0.72, -0.2, { finish: PALE }), circle(0.2, -0.1, -0.27, { finish: PALE }), circle(0.12, 0.5, -0.24, { finish: PALE }), circle(0.09, 0.98, -0.08, { finish: PALE }),
  ],
  finish: TEAL, glow: { color: 0x54e2ae, radius: 2, intensity: 0.4, light: false },
  tick(sim, ent) {
    const d = ent.data, on = [];
    let held = false;
    for (const [e] of touching(ent)) {
      if (!loose(e) || (e.mech && !(e.kind.vital || e.kind.hull)) || e.body.getPosition().y > ent.body.getPosition().y - 0.2) continue;
      on.push(e);
      if (e.mech && e.mech.input.buttons & BTN.DOWN) held = true;
    }
    const rate = 1 / ticks(SPRING_WAIT);
    if (d.up > 0) { d.up--; d.sunk = Math.max(0, d.sunk - 0.34); }            // on its way back up
    else if (on.length) d.sunk = Math.min(1, d.sunk + rate);
    else d.sunk = Math.max(0, d.sunk - rate * 0.5);
    if (on.length && d.sunk >= 1 && !held) {
      const v = Math.sqrt(2 * GRAVITY * SPRING_UP), done = new Set();
      for (const e of on) { const key = e.mech || e; if (!done.has(key)) { done.add(key); fling(e, null, -v); } }
      d.up = ticks(0.3);
      say(sim, 'spring', d.x, d.y);
      sim.emit({ t: 'clang', x: d.x, y: d.y, f: 45, m: 'rubber' });
    }
    driveTo(ent.body, d.x, d.y + SPRING_SINK * d.sunk);
  },
});
defineKind('myceliumStalk', {
  type: 'static', sensor: true, mask: 0,
  shapes: [poly([[-0.34, -0.75], [0.34, -0.75], [0.42, 0], [-0.42, 0]])],
  look: [poly([[-0.3, -0.75], [0.3, -0.75], [0.36, -0.1], [0.62, 0.06], [-0.62, 0.06], [-0.36, -0.1]], { finish: PALE }), box(0.46, 0.06, 0, -0.5, 0, { finish: FLESH }), box(0.5, 0.06, 0, -0.26, 0, { finish: FLESH })],
  finish: PALE,
});

// ---- what grows back -------------------------------------------------------------------------------------------
// The root of a puff or a sac: for good, whatever becomes of what hangs on it. Gone `back` seconds, it starts again as a
// bud and takes GROW steps to full size. data: { of (the kind it bears), lift (m from the root to its middle at full size), back, born }
const GROW = [0.35, 0.55, 0.78, 1];
function growth(sim, ent) {
  const d = ent.data;
  if (d.fruit && !d.fruit.gone && d.step >= GROW.length - 1) return;
  if (d.fruit?.gone) { d.fruit = null; d.step = -1; d.at = sim.tick + ticks(d.back); return; }
  if (sim.tick < d.at) return;
  const p = ent.body.getPosition(), step = d.step + 1, s = GROW[step], was = d.fruit;
  // (not into somebody standing there)
  if (step && sim.entsInCircle(p.x, p.y + d.lift, 0.6).some((e) => e.mech)) { d.at = sim.tick + ticks(1); return; }
  if (was) sim.despawn(was);
  d.fruit = sim.spawn(d.of, { x: p.x, y: p.y + d.lift * s, scale: s, data: { root: ent, size: s, lift: d.lift } });
  d.step = step; d.at = sim.tick + ticks(1.4);
}
const bearing = (sim, ent) => { const d = ent.data; d.step = GROW.length - 1; d.fruit = sim.spawn(d.of, { x: ent.body.getPosition().x, y: ent.body.getPosition().y + d.lift, data: { root: ent, size: 1, lift: d.lift } }); return [ent, d.fruit]; };

// ---- puff ------------------------------------------------------------------------------------------------------
export const PUFF_NEAR = 3.4, PUFF_FUSE = 0.9, PUFF_BACK = 14;          // m a mech sets it off from; s it swells; s to its next bud
export const CLOUD_R = 3.6, CLOUD_SECONDS = 6, CLOUD_DMG = 5, CLOUD_EVERY = 0.5;   // 10 hull a second to what stays in it
defineKind('myceliumPuffRoot', {
  type: 'static', sensor: true, mask: 0,
  shapes: [poly([[-0.6, 0.05], [-0.42, -0.22], [0.42, -0.22], [0.6, 0.05]])],
  look: [poly([[-0.75, 0.06], [-0.5, -0.16], [0.5, -0.16], [0.75, 0.06]], { finish: DARK }), poly([[-0.55, -0.1], [-0.78, -0.42], [-0.3, -0.14]], { finish: FLESH }), poly([[0.3, -0.14], [0.78, -0.42], [0.55, -0.1]], { finish: FLESH }), poly([[-0.2, -0.12], [0, -0.36], [0.2, -0.12]], { finish: FLESH })],
  finish: DARK, tick: growth,
});
const burst = (sim, ent, pid) => {
  const p = ent.body.getPosition(), big = (ent.data.size ?? 1) > 0.7;
  if (!big) return;   // a bud has nothing in it yet
  sim.spawn('myceliumCloud', { x: p.x, y: p.y, owner: pid || 0, data: { from: sim.tick } });
  say(sim, 'burst', p.x, p.y, { r: CLOUD_R });
  sim.emit({ t: 'clang', x: p.x, y: p.y, f: 50, m: 'rubber' });
};
defineKind('myceliumPuff', {
  type: 'static', hp: 24, friction: 0.7, restitution: 0.3, sound: 'rubber',
  shapes: [ngon(8, 0.82, 0, 0, Math.PI / 8)],
  look: [
    circle(0.85, 0, 0, { finish: { ...PALE, detail: 'dome' } }), poly([[-0.2, -0.78], [-0.28, -1.02], [0, -0.9], [0.28, -1.02], [0.2, -0.78], [0, -0.7]], { finish: DARK }),
    circle(0.13, -0.42, -0.34, { finish: ROTTEN }), circle(0.17, 0.36, -0.2, { finish: ROTTEN }), circle(0.12, -0.18, 0.12, { finish: ROTTEN }), circle(0.1, 0.48, 0.28, { finish: ROTTEN }), circle(0.11, -0.55, 0.22, { finish: ROTTEN }),
  ],
  finish: PALE, glow: { color: 0xb6d84a, radius: 1.8, intensity: 0.4, light: false },
  tick(sim, ent) {
    const d = ent.data, p = ent.body.getPosition();
    if (d.size < 1) return;
    if (!d.fuse) {
      if (ent.hp < ent.maxHp || (sim.tick + ent.id) % 6 === 0 && prey(sim, p.x, p.y - 0.3, PUFF_NEAR)) { d.fuse = 1; d.n = 0; say(sim, 'swell', p.x, p.y); }
      return;
    }
    // it swells in steps, each a size up, then goes
    const step = Math.floor((d.fuse++ / ticks(PUFF_FUSE)) * 4);
    if (step >= 4) { burst(sim, ent, 0); sim.despawn(ent); return; }
    if (step <= d.n) return;
    const root = d.root, s = 1 + step * 0.12, lift = d.lift * (0.4 + 0.6 * s), r = root.body.getPosition();
    const next = sim.spawn('myceliumPuff', { x: r.x, y: r.y + lift, scale: s, data: { ...d, n: step } });
    next.hp = ent.hp;
    root.data.fruit = next;
    sim.despawn(ent);
  },
  death(sim, ent, pid) { burst(sim, ent, pid); },
});
// The cloud itself: how far it reaches is marked by the motes it is drawn with (the browser adds the haze).
const motes = [];
for (let i = 0; i < 26; i++) { const a = i * 2.4, r = CLOUD_R * 0.96 * Math.sqrt((i + 0.5) / 26); motes.push(circle(0.07 + 0.05 * (i % 3), Math.cos(a) * r, Math.sin(a) * r, { finish: i % 2 ? ROTTEN : PALE })); }
defineKind('myceliumCloud', {
  type: 'static', sensor: true, mask: 0, ttl: CLOUD_SECONDS,
  shapes: [circle(0.12)], look: motes, finish: ROTTEN, glow: { color: 0xa8c83a, radius: CLOUD_R, intensity: 0.5, light: false },
  tick(sim, ent) {
    const age = sim.tick - ent.data.from;
    if (age < ticks(0.35) || age % 6) return;   // (it has to spread first)
    const p = ent.body.getPosition();
    for (const m of sim.mechs.values()) {
      if (!m.alive || m.core.gone) continue;
      const q = m.core.body.getPosition();
      if (Math.hypot(q.x - p.x, q.y - p.y) > CLOUD_R + 0.4) continue;
      const cd = ent.data.cd ||= new Map();
      if (cd.get(m.pid) > sim.tick || !seen(sim, p.x, p.y, m.core)) continue;
      cd.set(m.pid, sim.tick + ticks(CLOUD_EVERY));
      if (sim.damage(m.core, CLOUD_DMG, ent.owner, 'rads', q.x, q.y) > 0) say(sim, 'choke', q.x, q.y);
    }
  },
});

// ---- lasher ----------------------------------------------------------------------------------------------------
export const LASH_REACH = 5.6, LASH_REAR = 0.7, LASH_DMG = 18, LASH_REST = 1.3, LASH_BACK = 6, LASH_YANK = 11;
const LINKS = 5, LINK = 1.15;   // pieces of tendril, the last the jaw; m each
const STRIKE = 0.14, HOLD = 0.16, DRAW = 0.8;
// Light, weightless pieces steered to where the plant holds them, so a mech shoulders through them and a blade cuts them.
const limb = { hp: 34, density: 0.12, gravityScale: 0, friction: 0.2, restitution: 0, dmg: 0, sound: 'rubber', mask: CAT.MECH | CAT.PROJ, linearDamping: 0.2,
  tick(sim, ent) { if (ent.data.root.gone) sim.despawn(ent); } };
const cutOff = (sim, ent) => { const r = ent.data.root; if (r && !r.gone) r.data.cut = Math.min(r.data.cut ?? LINKS, ent.data.i); };
defineKind('myceliumTendril', {
  ...limb, shapes: [box(LINK / 2 + 0.08, 0.17)],
  look: [poly([[-0.66, -0.2], [0.6, -0.15], [0.68, 0], [0.6, 0.15], [-0.66, 0.2], [-0.72, 0]], { finish: DARK }), poly([[-0.4, -0.18], [-0.26, -0.4], [-0.12, -0.16]], { finish: THORN }), poly([[0.1, 0.15], [0.24, 0.38], [0.38, 0.14]], { finish: THORN }), box(0.5, 0.05, 0, 0, 0, { finish: FLESH })],
  finish: DARK, death: cutOff,
});
const jaw = (gape) => {
  const turn = (s, [x, y]) => { const a = gape * s, c = Math.cos(a), n = Math.sin(a); return [-0.45 + (x + 0.45) * c - y * n, (x + 0.45) * n + y * c]; };
  const half = (s) => [
    ...[-0.02, 0.28, 0.56].map((x) => poly([[x, 0.04 * s], [x + 0.2, 0.02 * s], [x + 0.14, -0.26 * s]].map((p) => turn(s, p)), { finish: THORN })),
    poly([[-0.45, 0], [0.82, 0], [0.7, 0.24 * s], [0.2, 0.44 * s], [-0.3, 0.34 * s]].map((p) => turn(s, p)), { finish: gape > 0.2 ? { metal: 'fungus', tint: 0xe05a50, rust: 0 } : FLESH }),
  ];
  return [box(0.3, 0.16, -0.5, 0, 0, { finish: DARK }), ...half(1), ...half(-1)];
};
const bud = { ...limb, hp: 30, shapes: [poly([[-0.7, -0.15], [0, -0.36], [0.7, 0], [0, 0.36], [-0.7, 0.15]])], finish: FLESH, death: cutOff };
defineKind('myceliumJaw', { ...bud, look: jaw(0.1) });
// the same, gaping: what it wears from the moment it rears until it has struck
defineKind('myceliumJawOpen', { ...bud, look: jaw(0.62), glow: { color: 0xff6a4a, radius: 2.2, intensity: 0.9, light: false } });
defineKind('myceliumLasher', {
  type: 'static', friction: 0.6, sound: 'rubber',
  shapes: [ngon(8, 0.55, 0, 0, Math.PI / 8)],
  look: [poly([[-1, 0.1], [-0.7, -0.28], [0.7, -0.28], [1, 0.1], [0, 0.3]], { finish: FLESH }), circle(0.56, 0, 0, { finish: { ...DARK, detail: 'dome' } }), circle(0.12, -0.3, -0.28, { finish: ROTTEN }), circle(0.14, 0.26, -0.32, { finish: ROTTEN }), circle(0.1, 0, -0.1, { finish: ROTTEN })],
  finish: DARK,
  tick(sim, ent) {
    const d = ent.data, limbs = d.limbs, t = sim.tick, bx = d.x, by = d.y, n = d.dir;   // n: -1 grows up, 1 hangs down
    // cut: everything past the cut falls with it, and grows back a piece at a time, the jaw last
    if (d.cut != null) {
      for (let i = d.cut + 1; i < limbs.length; i++) if (!limbs[i].gone) { const p = limbs[i].body.getPosition(); sim.emit({ t: 'break', id: limbs[i].id, x: p.x, y: p.y, kind: limbs[i].kind.id, s: 1, m: 'rubber' }); sim.despawn(limbs[i]); }
      limbs.length = Math.min(limbs.length, d.cut);
      d.cut = null; d.mode = 'idle'; d.t = t; d.grow = t + ticks(LASH_BACK);
      const c = limbs.length ? limbs[limbs.length - 1].body.getPosition() : ent.body.getPosition();
      say(sim, 'cut', c.x, c.y);
    } else if (limbs.length < LINKS && t >= d.grow) {
      const last = limbs[limbs.length - 1]?.body.getPosition() || { x: bx, y: by };
      limbs.push(sprout(sim, ent, limbs.length, last.x, last.y));
      d.grow = t + ticks(1.2); d.t = t;
    }
    const whole = limbs.length === LINKS;
    // with nobody near enough to see it, it hangs still (and nobody need be told where it is)
    if ((t + ent.id) % 15 === 0) d.near = [...sim.mechs.values()].some((m) => m.alive && Math.abs(m.x - bx) < 45 && Math.abs(m.y - by) < 30);
    if (!d.near && whole && d.mode === 'idle' && t > d.t + TICK_RATE) {
      if (!d.still) for (const e of limbs) { e.body.setLinearVelocity(Vec2(0, 0)); e.body.setAngularVelocity(0); }
      d.still = true;
      return;
    }
    d.still = false;
    const since = (t - d.t) * (1 / TICK_RATE), share = limbs.length / LINKS;
    let tip = d.tip;
    const rest = (time) => ({ x: bx + Math.sin(time * 0.9 + d.phase) * 1.5 * share, y: by + n * (2.5 + 0.35 * Math.sin(time * 0.63 + d.phase * 2)) * share });
    const ease = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    const wear = (kind) => {   // the jaw, open or shut
      const was = limbs[LINKS - 1], p = was.body.getPosition(), v = was.body.getLinearVelocity();
      const now = sim.spawn(kind, { x: p.x, y: p.y, angle: was.body.getAngle(), vx: v.x, vy: v.y, data: was.data });
      now.hp = was.hp; limbs[LINKS - 1] = now; sim.despawn(was);
    };
    if (d.mode === 'idle') {
      const to = rest(t / TICK_RATE);
      tip = ease(tip, to, 0.06);
      if (whole && since > LASH_REST && (t + ent.id) % 5 === 0) {
        const m = prey(sim, bx, by + n * 0.8, LASH_REACH + 0.4);
        if (m) { d.mode = 'rear'; d.t = t; d.pid = m.pid; d.from = { ...tip }; wear('myceliumJawOpen'); say(sim, 'rear', tip.x, tip.y, { x1: +bx.toFixed(2), y1: +by.toFixed(2) }); }
      }
    } else if (d.mode === 'rear') {
      // drawn back, away from it; where it is when the rear ends is where the jaw goes, so a dodge in time is a miss
      const m = sim.mechs.get(d.pid), q = m?.alive && !m.core.gone ? m.core.body.getPosition() : d.aim || rest(t / TICK_RATE);
      d.aim = { x: q.x, y: q.y };
      const dx = q.x - bx, dy = q.y - by, l = Math.hypot(dx, dy) || 1, k = Math.min(1, since / (LASH_REAR * 0.6)), shake = k >= 1 ? Math.sin(t * 1.9) * 0.1 : 0;
      tip = ease(d.from, { x: bx - (dx / l) * 1.3 + shake, y: by + n * 2.2 - (dy / l) * 0.5 }, 1 - (1 - k) * (1 - k));
      if (since >= LASH_REAR) {
        const far = Math.min(LASH_REACH, l + 0.5);
        d.mode = 'strike'; d.t = t; d.from = { ...tip }; d.aim = { x: bx + (dx / l) * far, y: by + (dy / l) * far }; d.bit = null;
        say(sim, 'strike', d.aim.x, d.aim.y);
      }
    } else if (d.mode === 'strike') {
      const was = tip;
      tip = ease(d.from, d.aim, Math.min(1, since / STRIKE));
      bite(sim, ent, was, tip);
      if (since >= STRIKE + HOLD || d.bit) { d.mode = 'draw'; d.t = t; d.from = { ...tip }; wear('myceliumJaw'); }
    } else {
      const k = Math.min(1, since / DRAW);
      tip = ease(d.from, rest(t / TICK_RATE), k * k * (3 - 2 * k));
      if (k >= 1) { d.mode = 'idle'; d.t = t; }
    }
    d.tip = tip;
    // the pieces lie along a bow from the bulb to the tip
    const cx = bx + (tip.x - bx) * 0.1, cy = by + n * 2.1 * share + (tip.y - by) * 0.15, at = (u) => [(1 - u) * (1 - u) * bx + 2 * u * (1 - u) * cx + u * u * tip.x, (1 - u) * (1 - u) * by + 2 * u * (1 - u) * cy + u * u * tip.y];
    for (let i = 0; i < limbs.length; i++) {
      const e = limbs[i];
      if (e.gone) continue;
      const a = at(i / limbs.length), b = at((i + 1) / limbs.length);
      driveTo(e.body, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      let turn = Math.atan2(b[1] - a[1], b[0] - a[0]) - e.body.getAngle();
      turn -= Math.PI * 2 * Math.round(turn / (Math.PI * 2));
      e.body.setAngularVelocity(turn * 24);
      e.body.setAwake(true);
    }
  },
});
const sprout = (sim, root, i, x, y) => sim.spawn(i === LINKS - 1 ? 'myceliumJaw' : 'myceliumTendril', { x, y, angle: (root.data.dir * Math.PI) / 2, data: { root, i } });
// What the jaw met between two ticks: the first mech within its gape is bitten once and pulled in.
function bite(sim, ent, a, b) {
  const d = ent.data, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  for (const m of sim.mechs.values()) {
    if (!m.alive || m.core.gone) continue;
    const q = m.core.body.getPosition(), u = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)), px = a.x + dx * u, py = a.y + dy * u;
    if (Math.hypot(q.x - px, q.y - py) > 1.25 || !seen(sim, d.x, d.y + d.dir * 0.8, m.core)) continue;
    d.bit = m;
    if (!hurtOnce(sim, ent, m.core, { dmg: LASH_DMG, every: 1, x: px, y: py })) return;
    say(sim, 'bite', px, py);
    if (m.alive) { const bx = d.x - q.x, by = d.y - q.y, l = Math.hypot(bx, by) || 1; fling(m.core, (bx / l) * LASH_YANK, (by / l) * LASH_YANK); }
    return;
  }
}

// ---- rot sac ---------------------------------------------------------------------------------------------------
export const SAC_DMG = 26, SAC_PROP = 60, SAC_R = 2.8, SAC_BACK = 18;
defineKind('myceliumSacRoot', {
  type: 'static', sensor: true, mask: 0,
  shapes: [poly([[-0.5, -0.05], [0.5, -0.05], [0.14, 0.4], [-0.14, 0.4]])],
  look: [poly([[-0.8, -0.06], [0.8, -0.06], [0.3, 0.2], [0.1, 0.75], [-0.1, 0.75], [-0.3, 0.2]], { finish: FLESH }), poly([[-0.62, 0.02], [-0.38, 0.04], [-0.46, 0.5]], { finish: DARK }), poly([[0.4, 0.04], [0.64, 0.02], [0.52, 0.42]], { finish: DARK })],
  finish: FLESH, tick: growth,
});
const sacLook = [
  poly([[-0.14, -0.95], [0.14, -0.95], [0.45, -0.4], [-0.45, -0.4]], { finish: FLESH }), circle(0.72, 0, 0.05, { finish: { ...ROTTEN, detail: 'dome' } }),
  poly([[-0.2, 0.72], [0.2, 0.72], [0, 1]], { finish: ROTTEN }), circle(0.16, -0.3, -0.1, { finish: DARK }), circle(0.12, 0.28, 0.2, { finish: DARK }), circle(0.1, 0.1, -0.32, { finish: DARK }),
];
const sacShape = [ngon(8, 0.74, 0, 0.05, Math.PI / 8)];
const sacGlow = { color: 0xb4c83a, radius: 2, intensity: 0.5, light: false };
defineKind('myceliumSac', {
  type: 'static', hp: 12, friction: 0.5, restitution: 0.2, sound: 'rubber', shapes: sacShape, look: sacLook, finish: ROTTEN, glow: sacGlow,
  death(sim, ent, pid) {
    const p = ent.body.getPosition();
    if (ent.data.size < 1) return;
    sim.spawn('myceliumSacFall', { x: p.x, y: p.y, vy: 3, owner: pid || 0, data: { by: pid || 0 } });
    say(sim, 'drop', p.x, p.y);
  },
});
defineKind('myceliumSacFall', {
  density: 0.9, friction: 0.5, restitution: 0, dmg: 0, ttl: 8, sound: 'rubber', shapes: sacShape, look: sacLook, finish: ROTTEN, glow: sacGlow,
  hit(sim, ent, other) {
    if (ent.gone || ent.data.done || other && (other.kind.fx || other.kind.cat === 'proj' || other.kind.name === 'myceliumSac')) return;   // (the rounds that cut it down do not burst it)
    ent.data.done = true;
    const p = ent.body.getPosition(), by = ent.data.by, hit = new Set();
    say(sim, 'splash', p.x, p.y, { r: SAC_R });
    sim.emit({ t: 'clang', x: p.x, y: p.y, f: 55, m: 'rubber' });
    for (const e of sim.entsInCircle(p.x, p.y, SAC_R)) {
      const t = e.mech ? e.mech.core : e;
      if (e === ent || e.gone || hit.has(t) || t.gone || e.kind.cat === 'proj' || e.kind.fx) continue;
      hit.add(t);
      if (!seen(sim, p.x, p.y, t)) continue;
      if (e.mech) sim.damage(t, SAC_DMG, by, 'energy', t.body.getPosition().x, t.body.getPosition().y);
      else if (e.hp != null) sim.damage(e, SAC_PROP, by, 'energy');
    }
    sim.despawn(ent);
  },
});

// ---- brackets and roots ----------------------------------------------------------------------------------------
// Two kinds, one for each side of a wall: a shape is never mirrored in play.
const bracketShapes = [poly([[-0.1, -0.22], [2.1, -0.28], [2.75, -0.1], [2.7, 0.12], [1.6, 0.42], [-0.1, 0.85]])];
const bracketLook = [
  poly([[-0.1, -0.5], [0.9, -0.42], [1.15, -0.24], [-0.1, -0.16]], { finish: FLESH }), poly([[-0.1, 0], [2.6, 0.06], [1.6, 0.42], [-0.1, 0.85]], { finish: PALE }),
  poly([[-0.1, -0.22], [2.1, -0.28], [2.75, -0.1], [2.7, 0.12], [1.4, 0.2], [-0.1, 0.24]], { finish: { ...FLESH, detail: 'dome' } }), poly([[2.2, -0.2], [2.72, -0.08], [2.66, 0.09], [2.15, 0.12]], { finish: TEAL }),
];
const flip = (s) => ({ ...s, pts: s.pts.map(([x, y]) => [-x, y]).reverse() });
for (const [name, side] of [['myceliumBracket', (s) => s], ['myceliumBracketL', flip]]) {
  defineKind(name, { type: 'static', friction: 0.8, restitution: 0.05, sound: 'wood', finish: FLESH, shapes: bracketShapes.map(side), look: bracketLook.map(side) });
}
// The roots under a giant's foot: strands from its bole down either side of the road, laid behind the rock as decor
// (shared/driftmap.js) and fitted to it where it stands: each runs from up inside the rock over the road to down inside the
// floor, and swells into a buttress where it meets either, so the rock's edge closes over a root that spreads into it.
// [top, middle, foot, half width, finish]: x in metres from the middle (times the giant's width), at the roof, 3 m up, the floor
const STRANDS = [[-0.5, -1, -0.72, 0.2, DARK], [0.6, 0.9, 1.24, 0.22, DARK], [-1.24, -1.9, -2.24, 0.4, ROOTY], [1.32, 1.96, 2.16, 0.42, ROOTY], [0.04, 0.24, -0.04, 0.3, ROOTY]];
const SINK = 0.7, FLARE = 1.1, BUTTRESS = 1.6, STEPS = 16;
// The decor of a giant's roots at f ({ x, y: the floor under its middle, big }): solid(x, y) says where the rock is.
// Each strand a run of four-cornered pieces, with `foot` the point in the floor it stands on.
function roots(f, solid) {
  const w = f.big ? 1.3 : 1, out = [], mid = f.y - 3;
  const edge = (x, from, dir, most) => { for (let d = 0; d <= most; d += 0.1) if (solid(x, from + dir * d)) return from + dir * d; return null; };
  for (const [top, bow, foot, hw, finish] of STRANDS) {
    const tx = f.x + top * w, mx = f.x + bow * w, fx = f.x + foot * w;
    if (solid(tx, mid) || solid(fx, mid)) continue;
    const roof = edge(tx, mid, -1, 12), floor = edge(fx, mid, 1, 4);
    if (roof === null || floor === null) continue;
    const span = floor - roof, half = hw * w, lean = mx - (tx + fx) / 2;
    // its middle line: down out of the roof, bowed out at the road, down into the floor
    const P = [[tx, roof - SINK], [tx + lean * 1.3, roof + span * 0.35], [fx + lean * 1.3, floor - span * 0.35], [fx, floor + SINK]];
    const at = (t) => { const u = 1 - t; return [0, 1].map((i) => u * u * u * P[0][i] + 3 * u * u * t * P[1][i] + 3 * u * t * t * P[2][i] + t * t * t * P[3][i]); };
    const sides = [];
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS, [x, y] = at(t), [ax, ay] = at(Math.max(0, t - 0.02)), [bx, by] = at(Math.min(1, t + 0.02));
      const len = Math.hypot(bx - ax, by - ay) || 1, nx = (by - ay) / len, ny = -(bx - ax) / len;
      // how far out in the open it is from the nearer of the two it joins, and how much it swells for that
      const open = Math.max(0, Math.min(y - roof, floor - y)), k = Math.max(0, 1 - open / FLARE), r = half * (1 + BUTTRESS * k * k * (3 - 2 * k));
      sides.push([[x - nx * r, y - ny * r], [x + nx * r, y + ny * r]]);
    }
    for (let i = 0; i < STEPS; i++) {
      const [a, b] = sides[i], [c, d] = sides[i + 1], r2 = (p) => [+p[0].toFixed(3), +p[1].toFixed(3)];
      out.push({ pts: [a, b, d, c].map(r2), finish, foot: [+fx.toFixed(3), +(floor + 0.2).toFixed(3)] });
    }
  }
  return out;
}
/** feature type -> (f, solid) => [{ pts, finish, foot }], decor fitted to the rock it stands in (shared/driftmap.js) */
export const decor = { myceliumRoots: roots };

// One feature each (shared/biomes/mycelium.js features), in metres.
export const makers = {
  myceliumSpring: (sim, f) => {
    const y = f.y - 0.9;
    return [sim.spawn('myceliumStalk', { x: f.x, y: f.y }), sim.spawn('myceliumSpring', { x: f.x, y, data: { x: f.x, y, sunk: 0, up: 0 } })];
  },
  myceliumPuff: (sim, f) => bearing(sim, sim.spawn('myceliumPuffRoot', { x: f.x, y: f.y, data: { of: 'myceliumPuff', lift: -0.86, back: PUFF_BACK, at: 0 } })),
  myceliumSac: (sim, f) => bearing(sim, sim.spawn('myceliumSacRoot', { x: f.x, y: f.y, data: { of: 'myceliumSac', lift: 1.5, back: SAC_BACK, at: 0 } })),
  myceliumLasher: (sim, f) => {
    const root = sim.spawn('myceliumLasher', { x: f.x, y: f.y - f.dir * -0.2, data: { x: f.x, y: f.y, dir: f.dir, phase: f.phase || 0, limbs: [], mode: 'idle', t: sim.tick, tip: { x: f.x, y: f.y + f.dir * 2.5 }, grow: 0, cut: null } });
    for (let i = 0; i < LINKS; i++) root.data.limbs.push(sprout(sim, root, i, f.x, f.y + f.dir * (0.3 + 0.5 * i)));
    return [root, ...root.data.limbs];
  },
  myceliumBracket: (sim, f) => [sim.spawn(f.dir > 0 ? 'myceliumBracket' : 'myceliumBracketL', { x: f.x, y: f.y })],
};
export const props = [];
