// What only the Daylight has standing in it (shared/biomes/README.md): lightning rods and what the storm does about them,
// the wind, rope bridges, and trees to fell. All of it runs on the server's tick; the bolts, the ropes and the streamers
// are drawn by public/js/render/biomes/daylight.js.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, circle, poly } from '../kinds.js';
import { DT, TICK_RATE } from '../constants.js';
import { ticks, loose, driveTo, touching, hurtOnce, fling } from './partkit.js';

const IRON = { metal: 'tungsten', rust: 0.45 }, COPPER = { metal: 'copper', rust: 0.35 }, STONE = { metal: 'rock', tint: 0x8a7c5c, rust: 0.3, moss: 0.3 };
const BARK = { metal: 'wood', rust: 0.45 }, PLANK = { metal: 'wood', rust: 0.25, moss: 0.15 }, NEEDLES = { metal: 'fungus', tint: 0x53702e, rust: 0.3 };
const alive = (e) => e && !e.gone;

// ---- lightning ---------------------------------------------------------------------------------------------------
// Every rod has a patch of the storm over it. Once a period the charge gathers for TELL seconds on whatever stands
// highest under open sky within REACH metres: the tip of the rod, unless a mech has gone higher. A mech it has sat on
// for LOCK seconds is struck; get below the rod's tip, or under rock, and the rod takes it. The rod is live for LIVE
// seconds after (touch it and it burns), and broken while live it goes off. Breaking it does not stop the storm: the
// stump left is only a metre high, so the next bolt is for whoever is up there, or for a tree, which burns.
export const TELL = 1.5, LOCK = 0.8, LIVE = 3, REACH = 15, ROD_H = 6.4, BOLT_DMG = 34, ARC_DMG = 22, ARC_R = 3, LIVE_DMG = 12;
defineKind('daylightCorona', {
  type: 'kinematic', sensor: true, mask: 0, dmg: 0,
  shapes: [poly([[-0.16, 0], [0, -0.5], [0.16, 0], [0, 0.5]]), poly([[-0.5, 0], [0, -0.14], [0.5, 0], [0, 0.14]])],
  finish: { metal: 'enamel', tint: 0xdcecff, detail: 'plain', rust: 0 },
  glow: { color: 0xa8ccff, radius: 5, intensity: 1.2 },
  // (it goes with what made it: a rod broken or gone, a square left behind)
  tick(sim, ent) { if (!alive(ent.data.src)) sim.despawn(ent); },
});
const underSky = (sim, x, y) => !sim.raycast(x, 0.3, x, y, (e) => e.isGround);

function storm(sim, ent, tall) {
  const d = ent.data, p = ent.body.getPosition(), P = ticks(d.period || 12), t = (sim.tick + Math.round((d.phase || 0) * TICK_RATE)) % P, left = P - t;
  const tip = { x: p.x, y: p.y - tall };
  d.live = !!d.struck && sim.tick - d.struck < ticks(LIVE);
  if (d.live && tall > 3) for (const [e] of touching(ent)) if (hurtOnce(sim, ent, e, { dmg: LIVE_DMG, type: 'energy', every: 0.6 })) fling(e.mech ? e.mech.core : e, Math.sign(e.body.getPosition().x - p.x || 1) * 9, -5);
  if (left > ticks(TELL)) { if (!d.live && alive(d.corona)) { sim.despawn(d.corona); d.corona = null; } d.on = null; return; }
  // the highest thing: the tip, a mech over it, or (with no rod to take it) a tree
  let at = tip, who = null, what = null;
  for (const m of sim.mechs.values()) {
    if (!m.alive) continue;
    const c = m.core.body.getPosition();
    if (c.y - 0.8 < at.y && Math.abs(c.x - p.x) < REACH && c.y > 0 && underSky(sim, c.x, c.y - 0.4)) { at = { x: c.x, y: c.y - 0.8 }; who = m; }
  }
  if (tall < 3 && !who) for (const e of sim.entsInRect(p.x - REACH, 0, p.x + REACH, p.y + 6)) {
    if (e.kind.name !== 'daylightTree') continue;
    const c = e.body.getPosition();
    if (c.y - TREE_H < at.y && underSky(sim, c.x, c.y - TREE_H - 0.5)) { at = { x: c.x, y: c.y - TREE_H }; what = e; }
  }
  d.held = who && d.on === who ? d.held + 1 : 0;
  d.on = who;
  if (!alive(d.corona)) d.corona = sim.spawn('daylightCorona', { x: at.x, y: at.y, data: { src: ent } });
  driveTo(d.corona.body, at.x, at.y);
  if (left % 9 === 0) sim.emit({ t: 'biome', b: 'daylight', k: 'tell', x: +at.x.toFixed(2), y: +at.y.toFixed(2), u: +(1 - left / ticks(TELL)).toFixed(2), ...(who && { pid: who.pid }) });
  if (left > 1) return;
  // the bolt
  if (who && d.held < ticks(LOCK)) { who = null; at = tip; }
  sim.emit({ t: 'biome', b: 'daylight', k: 'bolt', x: +at.x.toFixed(2), y: +at.y.toFixed(2) });
  if (who) {
    const v = who.core.body.getLinearVelocity();
    fling(who.core, v.x * 0.5, Math.max(v.y, 0) + 7);
    sim.damage(who.core, BOLT_DMG, 0, 'energy', at.x, at.y);
    if (alive(d.corona)) sim.despawn(d.corona);
    d.corona = null;
    return;
  }
  if (what) { sim.elem = 'fire'; sim.damage(what, 30, 0, 'energy', at.x, at.y); sim.elem = ent.kind.elem; }
  d.struck = sim.tick;
  if (alive(d.corona)) driveTo(d.corona.body, tip.x, tip.y);
  // it jumps from the mast to whoever stands by it, rock allowing
  for (const m of sim.mechs.values()) {
    if (!m.alive) continue;
    const c = m.core.body.getPosition(), y = Math.max(tip.y, Math.min(p.y - 0.5, c.y));
    if (Math.hypot(c.x - p.x, c.y - y) > ARC_R + 0.4 || sim.raycast(p.x, y, c.x, c.y, (e) => e.isGround)) continue;
    if (hurtOnce(sim, ent, m.core, { dmg: ARC_DMG, type: 'energy', every: 0.6, x: c.x, y: c.y })) fling(m.core, Math.sign(c.x - p.x || 1) * 8, -6);
    sim.emit({ t: 'biome', b: 'daylight', k: 'arc', x: +p.x.toFixed(2), y: +y.toFixed(2), x1: +c.x.toFixed(2), y1: +c.y.toFixed(2) });
  }
}
const CAIRN = [poly([[-0.75, 0], [-0.5, -0.5], [0.5, -0.5], [0.75, 0]], { finish: STONE }), poly([[-0.45, -0.5], [-0.28, -0.85], [0.3, -0.85], [0.45, -0.5]], { finish: STONE })];
defineKind('daylightRod', {
  elem: 'shock', type: 'static', hp: 60, friction: 0.4,
  shapes: [box(0.1, ROD_H / 2 - 0.2, 0, -ROD_H / 2 + 0.1), ...CAIRN],
  look: [
    ...CAIRN,
    poly([[-0.13, -0.8], [-0.07, -ROD_H + 0.5], [0.07, -ROD_H + 0.5], [0.13, -0.8]]),
    box(0.75, 0.06, 0, -ROD_H + 1.7), box(0.45, 0.05, 0, -ROD_H + 1.05),                         // the arms
    ...[-0.7, 0.7].map((x) => box(0.1, 0.2, x, -ROD_H + 1.5, 0, { finish: COPPER })), ...[-0.4, 0.4].map((x) => box(0.08, 0.15, x, -ROD_H + 0.9, 0, { finish: COPPER })),
    circle(0.2, 0, -ROD_H + 0.55, { finish: COPPER }), poly([[-0.07, -ROD_H + 0.5], [0, -ROD_H], [0.07, -ROD_H + 0.5]], { finish: COPPER }),
    poly([[0.14, -0.9], [0.2, -3.2], [0.26, -3.2], [0.5, -0.4], [0.4, -0.3]], { finish: COPPER }),   // the strap to ground
  ],
  finish: IRON,
  tick(sim, ent) { storm(sim, ent, ROD_H); },
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition(), d = ent.data;
    sim.spawn('daylightStump', { x: p.x, y: p.y, data: { period: d.period, phase: d.phase } });
    if (d.live) { sim.emit({ t: 'biome', b: 'daylight', k: 'burst', x: p.x, y: p.y - 3 }); sim.explode(p.x, p.y - 3, 5.5, 34, 12, killerPid || 0); }
  },
});
defineKind('daylightStump', {
  elem: 'shock', type: 'static', friction: 0.5,
  shapes: [...CAIRN, poly([[-0.13, -0.8], [-0.1, -1.5], [0.02, -1.25], [0.13, -0.8]])],
  finish: IRON,
  tick(sim, ent) { storm(sim, ent, 1.5); },
});

// ---- wind --------------------------------------------------------------------------------------------------------
// The wind comes over the high ground in gusts, all one way along a few squares of the strip, the front of it passing
// from mast to mast. The streamers lift GUST_TELL seconds before it blows. It carries what is in the air, leans on what
// stands (GROUNDED of it), moves light things more than heavy ones, and there is none in the lee of rock.
export const GUST_TELL = 1.2, GUST_BLOW = 3.5, GUST_FORCE = 34, GUST_TOP = 14, GROUNDED = 0.25, LEE = 5;
/** How hard it blows `tick` ticks in, 0..1; under 0.2 is the streamers stirring, which moves nothing. */
export function gustAt(d, tick) {
  const s = (tick / TICK_RATE + (d.phase || 0)) % (d.period || 10);
  if (s < GUST_TELL) return (0.19 * s) / GUST_TELL;
  const b = s - GUST_TELL;
  return b > GUST_BLOW ? 0 : Math.max(0.2, Math.min(1, b / 0.4, (GUST_BLOW - b) / 0.6));
}
defineKind('daylightMast', {
  type: 'static', sensor: true,
  shapes: [box(0.09, 2.4, 0, -2.4)],
  look: [poly([[-0.6, 0], [-0.35, -0.45], [0.35, -0.45], [0.6, 0]], { finish: STONE }), box(0.1, 2.35, 0, -2.55, 0, { finish: BARK }), box(0.55, 0.06, 0, -4.6, 0, { finish: BARK }), circle(0.14, 0, -4.95, { finish: COPPER })],
  finish: BARK,
  tick(sim, ent) {
    const d = ent.data, g = gustAt(d, sim.tick);
    if (g < 0.2) return;
    const seen = new Map();   // a mech is in the wind, or out of it, as one
    for (const e of sim.entsInRect(d.x0, d.y0, d.x1, d.y1)) {
      if (!loose(e)) continue;
      const lead = e.mech ? e.mech.core : e;
      let k = seen.get(lead);
      if (k === undefined) {
        const c = lead.body.getWorldCenter();
        k = c.x < d.x0 || c.x > d.x1 || c.y < d.y0 || c.y > d.y1 || sim.raycast(c.x, c.y, c.x - d.dir * LEE, c.y, (o) => o.isGround) ? 0
          : e.mech ? (sim.grounded(lead.body) || e.mech.ents.some((o) => o.kind.hull && sim.grounded(o.body)) ? GROUNDED : 1) : Math.min(1, 0.7 / (e.kind.density || 1));
        seen.set(lead, k);
      }
      if (!k) continue;
      const v = e.body.getLinearVelocity(), lag = Math.min(1.5, 1 - (v.x * d.dir) / GUST_TOP);
      if (lag <= 0) continue;
      e.body.setLinearVelocity(Vec2(v.x + d.dir * GUST_FORCE * g * k * lag * DT, v.y));
      e.body.setAwake(true);
    }
  },
});

// ---- rope bridges --------------------------------------------------------------------------------------------------
// Planks on two ropes between a post at either rim. Cut a post and that end drops; break a plank and both halves do,
// with whoever is on them. The joints are the server's, so the browser draws the planks where snapshots say.
export const POST_HP = 45, PLANK_HP = 55, SAG = 0.8;
defineKind('daylightPost', {
  type: 'static', hp: POST_HP, friction: 0.6, sound: 'wood', flammable: true,
  shapes: [box(0.2, 0.95, 0, -0.95)],
  look: [box(0.2, 0.95, 0, -0.95), box(0.28, 0.13, 0, -1.55, 0, { finish: { metal: 'sand', rust: 0.4 } }), box(0.28, 0.11, 0, -0.3, 0, { finish: { metal: 'sand', rust: 0.4 } }), poly([[-0.26, -1.85], [-0.12, -2.1], [0.12, -2.1], [0.26, -1.85]])],
  finish: BARK,
});
defineKind('daylightPlank', {
  interp: true, hp: PLANK_HP, density: 1.5, friction: 0.9, restitution: 0, linearDamping: 0.3, angularDamping: 1.5, sound: 'wood', flammable: true,
  shapes: [box(0.7, 0.15)],
  look: [box(0.33, 0.15, -0.37, 0), box(0.33, 0.15, 0.37, 0), box(0.06, 0.2, 0, 0, 0, { finish: { metal: 'sand', rust: 0.4 } })],
  finish: PLANK,
});
function bridge(sim, f) {
  const n = Math.max(3, Math.round((f.x1 - f.x) / 1.5)), at = (i) => { const u = i / n; return [f.x + (f.x1 - f.x) * u, f.y + 0.2 + SAG * 4 * u * (1 - u)]; };
  const a = sim.spawn('daylightPost', { x: f.x - 0.45, y: f.y }), b = sim.spawn('daylightPost', { x: f.x1 + 0.45, y: f.y }), out = [a];
  let prev = a;
  for (let i = 0; i <= n; i++) {
    const [jx, jy] = at(i), next = i < n ? at(i + 1) : null;
    const e = next ? sim.spawn('daylightPlank', { x: (jx + next[0]) / 2, y: (jy + next[1]) / 2, angle: Math.atan2(next[1] - jy, next[0] - jx) }) : b;
    sim.world.createJoint(new RevoluteJoint({}, prev.body, e.body, Vec2(jx, jy)));
    out.push(prev = e);
  }
  return out;
}

// ---- trees --------------------------------------------------------------------------------------------------------
// A wind-bent pine. Felled, it comes down away from whoever cut it, and what it lands on is hurt by how fast that part
// of it was going; a mech killed by it is theirs. The trunk lies where it fell: cover, or a way over.
export const TREE_H = 6.3, FELL_DMG = 34, FELL_SPEED = 4, FELL_SECONDS = 4;   // (s its fall is put down to who cut it, whoever it brushes)
const TRUNK = poly([[-0.3, 0], [-0.13, -5], [0.13, -5], [0.3, 0]]);
const PINE = [
  poly([[-0.34, 0], [-0.2, -2.6], [0.18, -2.6], [0.32, 0]]), poly([[-0.2, -2.6], [-0.1, -5.6], [0.1, -5.6], [0.18, -2.6]]),
  box(0.6, 0.07, 0.5, -2.5, -0.35),                                                     // a dead branch
  poly([[-1.5, -3], [-1, -3.75], [1.2, -3.9], [1.95, -3.3], [0.9, -2.95]], { finish: NEEDLES }),
  poly([[-1.1, -4.05], [-0.6, -4.75], [1, -4.9], [1.6, -4.4], [0.6, -3.95]], { finish: NEEDLES }),
  poly([[-0.7, -5], [0.15, -TREE_H], [1.1, -5.45], [0.5, -4.95]], { finish: NEEDLES }),
];
defineKind('daylightTree', {
  type: 'static', hp: 40, friction: 0.7, sound: 'wood', flammable: true,
  shapes: [TRUNK], look: PINE, finish: BARK,
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition(), by = sim.mechs.get(killerPid), dir = by ? Math.sign(p.x - by.core.body.getPosition().x) || 1 : ent.data.lean || 1;
    sim.spawn('daylightTimber', { x: p.x, y: p.y - 0.06, angle: ent.body.getAngle() + dir * 0.05, w: dir * 0.7, owner: killerPid || 0, data: { by: killerPid || 0 } });
  },
});
defineKind('daylightTimber', {
  hp: 110, density: 1.1, friction: 0.8, restitution: 0.02, angularDamping: 0.05, dmg: 0, sound: 'wood', flammable: true,
  shapes: [TRUNK, box(0.75, 1.1, 0.15, -4.5, 0, { density: 0.25 })], look: PINE, finish: BARK,
  tick(sim, ent) {
    const d = ent.data, b = ent.body, c = b.getWorldCenter(), was = d.was;
    if (was && Math.hypot(was.x, was.y) + Math.abs(was.w) * 3 > FELL_SPEED) for (const [e, ct] of touching(ent)) {
      const w = ct.getWorldManifold(null)?.points?.[0];
      if (!w || (e.mech ? !(e.kind.vital || e.kind.hull) : e.hp == null || e.kind.name === 'daylightPost')) continue;
      const speed = Math.hypot(was.x - was.w * (w.y - was.cy), was.y + was.w * (w.x - was.cx));   // of that part of it, before it hit
      const target = e.mech ? e.mech.core : e, hit = d.hit ||= new Map();
      if (speed < FELL_SPEED || hit.get(target.id) > sim.tick) continue;
      hit.set(target.id, sim.tick + ticks(1.5));
      sim.damage(target, FELL_DMG * Math.min(1, speed / 11), sim.tick - ent.born < ticks(FELL_SECONDS) ? d.by : sim.creditOf(ent), 'kinetic', w.x, w.y);
    }
    const v = b.getLinearVelocity();
    d.was = { x: v.x, y: v.y, w: b.getAngularVelocity(), cx: c.x, cy: c.y };
  },
});

export const makers = {
  daylightRod: (sim, f) => [sim.spawn('daylightRod', { x: f.x, y: f.y, data: { period: f.period, phase: f.phase } })],
  daylightGust: (sim, f) => [sim.spawn('daylightMast', { x: f.x, y: f.y, data: { x0: f.x0, x1: f.x1, y0: f.y - f.up, y1: f.y + f.down, dir: f.dir < 0 ? -1 : 1, period: f.period, phase: f.phase } })],
  daylightBridge: bridge,
  daylightTree: (sim, f) => [sim.spawn('daylightTree', { x: f.x, y: f.y, angle: (f.lean || 1) * 0.06, data: { lean: f.lean } })],
};
export const props = [];
