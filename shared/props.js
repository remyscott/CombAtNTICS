// Arena furniture: things that are not part of any mech. Maps place them; the server keeps the crates stocked.
import { Vec2 } from 'planck';
import { defineKind, box, circle, ngon, poly } from './kinds.js';
import { CAT, TICK_RATE } from './constants.js';

defineKind('crate', {
  hp: 45, density: 0.55, friction: 0.6, restitution: 0.1,
  shapes: [box(0.78, 0.78)],
  // 'crate' draws a frame and an X brace over a sunken panel (the shape is still the plain box): it looks light.
  finish: { metal: 'wood', detail: 'crate', rust: 0.25 },
  flammable: true, sound: 'wood',
});

// Wood burns. Fire damage to a thing whose kind says `flammable` (sim.damage calls kindle) heats it, and WOOD_CATCH of
// it sets it alight: a server-only marker rides on it and burns it for WOOD_BURN hp a second until it breaks. After
// WOOD_SPREAD_AFTER s it heats every flammable thing within WOOD_SPREAD_R m of its middle, so a stack goes up crate by
// crate. The browser draws the flames from 'propFire' (modfx.js), sent on every pulse.
export const WOOD_CATCH = 4, WOOD_BURN = 7, WOOD_SPREAD_AFTER = 1.2, WOOD_SPREAD_R = 1.3, WOOD_SPREAD_HEAT = 1.5;
const WOOD_EVERY = 10, WOOD_SHOWS = 30;   // ticks between pulses; how hard it is drawn to burn (as a mech's damage a second)
const alight = new WeakMap();   // sim -> Map(ent id -> [fire ent, the thing it burns])
defineKind('propFire', {
  elem: 'fire', interp: true, predict: false, fx: true, fixedShape: true, mask: 0, sensor: true, gravityScale: 0, density: 0.1, dmg: 0,
  shapes: [circle(0.07)],
  finish: { metal: 'copper', detail: 'plain', rust: 0 },
  tick(sim, ent) {
    const d = ent.data, on = alight.get(sim)?.get(d.id)?.[1];
    if (!on || on.gone || on.hp == null) { alight.get(sim)?.delete(d.id); sim.despawn(ent); return; }
    const p = on.body.getWorldCenter();
    ent.body.setTransform(p, 0);
    ent.body.setLinearVelocity(on.body.getLinearVelocity());
    const age = sim.tick - d.t0;
    if (age <= 0 || age % WOOD_EVERY) return;
    sim.emit({ t: 'propFire', id: on.id, x: p.x, y: p.y, r: WOOD_SHOWS });   // (x, y: the browser drops an fx with no place)
    if (age >= WOOD_SPREAD_AFTER * TICK_RATE) {
      for (const o of sim.entsInCircle(p.x, p.y, WOOD_SPREAD_R)) if (o !== on && o.kind.flammable) kindle(sim, o, WOOD_SPREAD_HEAT, d.by);
    }
    // Its own burning does not feed it.
    sim.noKindle = true;
    sim.damage(on, WOOD_BURN * WOOD_EVERY / TICK_RATE, d.by, 'energy', p.x, p.y);
    sim.noKindle = false;
  },
});
/** `amount` of fire damage has touched `ent`, a flammable thing: heat it, and set it alight once it has had enough (server only). */
export function kindle(sim, ent, amount, by = 0) {
  if (!sim.auth || sim.noKindle || !(amount > 0) || ent.hp == null || ent.gone || !ent.kind.flammable) return;
  let map = alight.get(sim);
  if (!map) alight.set(sim, map = new Map());
  const old = map.get(ent.id);
  if (old && !old[0].gone) { if (by) old[0].data.by = old[0].owner = by; return; }
  const d = ent.data ||= {};
  d.heat = (d.heat || 0) + amount;
  if (d.heat < WOOD_CATCH) return;
  const p = ent.body.getWorldCenter();
  map.set(ent.id, [sim.spawn('propFire', { x: p.x, y: p.y, owner: by, data: { id: ent.id, by, t0: sim.tick } }), ent]);
}
/** Whether `ent` is burning. */
export const isAlight = (sim, ent) => { const f = alight.get(sim)?.get(ent.id); return !!f && !f[0].gone; };

// The same box in rusty steel: twice as heavy and twice as hard to break. Maps place them; they are not restocked.
defineKind('crateSteel', {
  hp: 90, density: 1.1, friction: 0.6, restitution: 0.1,
  shapes: [box(0.78, 0.78)],
  finish: { metal: 'steel', detail: 'crate', rust: 0.6 },
});

defineKind('girder', {
  hp: 90, density: 0.8, friction: 0.6,
  shapes: [box(2.2, 0.22)],
  finish: { metal: 'painted', tint: 0x9a3b2a, detail: 'plate', rust: 0.45 },   // red oxide primer
});

// Explosive barrel: breaks easily and takes the neighbourhood with it.
defineKind('barrel', {
  hp: 22, density: 0.6, friction: 0.5, restitution: 0.2,
  shapes: [ngon(8, 0.6, 0, 0, Math.PI / 8)],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.25 },
  glow: { color: 0xff5a1e, radius: 1.2, intensity: 0.5 },
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition();
    sim.explode(p.x, p.y, 5.5, 55, 26, killerPid || sim.creditOf(ent));
  },
});

// Moving platform. data: { x, y, dx, dy, period (s), phase } - slides between (x,y) -/+ (dx,dy).
defineKind('platform', {
  type: 'kinematic', friction: 0.9,
  shapes: [box(3, 0.3)],
  finish: { metal: 'galvanised', detail: 'plate', rust: 0.12 },
  tick(sim, ent) {
    const d = ent.data, w = (Math.PI * 2) / d.period, t = sim.tick / 60 + (d.phase || 0);
    const s = Math.sin(w * t), c = Math.cos(w * t) * w;
    const p = ent.body.getPosition();
    // Velocity of the ideal path plus a pull back onto it, so rounding never accumulates.
    ent.body.setLinearVelocity(Vec2(d.dx * c + (d.x + d.dx * s - p.x) * 4, d.dy * c + (d.y + d.dy * s - p.y) * 4));
  },
});

// Spinner: a spiked bar turning at a constant rate. data: { w } rad/s.
const SPIKE = { dmg: 1.2, flat: 14, finish: { metal: 'steel', detail: 'blade' } };
defineKind('spinner', {
  type: 'kinematic', friction: 0.3,
  shapes: [
    box(5.2, 0.28),
    circle(0.8),
    poly([[5.2, -0.6], [6.3, 0], [5.2, 0.6]], SPIKE),
    poly([[-5.2, -0.6], [-6.3, 0], [-5.2, 0.6]], SPIKE),
  ],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.2 },
  glow: { color: 0xff3b30, radius: 2.2, intensity: 0.7 },
  tick(sim, ent) { ent.body.setAngularVelocity(ent.data.w); },
});

// interp: their joints are made by the map on the server only, so the browser draws them from snapshots.
defineKind('chainLink', {
  interp: true,
  density: 5, friction: 0.3, angularDamping: 0.2,
  shapes: [box(0.38, 0.1)],
  finish: { metal: 'dark', detail: 'plain', rust: 0.5 },
});

defineKind('wreckingBall', {
  interp: true,
  density: 3.2, friction: 0.4, restitution: 0.25, dmg: 0.5,
  shapes: [circle(1.3)],
  finish: { metal: 'tungsten', detail: 'plate', rust: 0.45 },
});

// Sparks, as in the original game: every point of damage throws real, bouncing sparks from where it landed
// (Sim._sparks). Server-made and drawn from snapshots like rounds. They touch the map and props, nothing else.
// A spark's scale is the damage it stands for, and only how big it is drawn: the body is always this speck.
defineKind('spark', {
  interp: true, predict: false, fx: true, fixedShape: true, mask: CAT.MAP | CAT.PROP,
  density: 1, friction: 0.5, restitution: 0.9, dmg: 0, ttl: 0.5,
  shapes: [circle(0.045)],
  finish: { metal: 'brass', detail: 'plain', rust: 0 },
  glow: { color: 0xffc860, radius: 0.9, intensity: 1.3, light: false },
});

// ---- Foundry furniture ---------------------------------------------------------------------------------------

// A spare tyre: light, round and bouncy. It rolls a long way.
defineKind('tire', {
  hp: 60, density: 0.45, friction: 0.9, restitution: 0.72, angularDamping: 0.05, sound: 'rubber',
  shapes: [ngon(10, 0.55)],
  finish: { metal: 'silicone', detail: 'grip', rust: 0.3 },
});

// A cast ingot: small, very heavy and nearly unbreakable. Knocked off a ledge, it hits like a hammer.
defineKind('ingot', {
  hp: 220, density: 5, friction: 0.7, restitution: 0.05,
  shapes: [poly([[-0.55, 0.22], [-0.42, -0.22], [0.42, -0.22], [0.55, 0.22]])],
  finish: { metal: 'copper', detail: 'plain', rust: 0.35 },
});

// A loose length of pipe.
defineKind('pipe', {
  hp: 70, density: 0.9, friction: 0.5, restitution: 0.15,
  shapes: [box(1.6, 0.17), box(0.12, 0.24, -1.5), box(0.12, 0.24, 1.5)],
  finish: { metal: 'copper', detail: 'plain', rust: 0.55 },
});

// A gas bottle: a smaller, sharper blast than a barrel, and a green pilot light to warn you.
defineKind('gasCanister', {
  hp: 16, density: 0.5, friction: 0.5, restitution: 0.25,
  shapes: [poly([[-0.28, -0.6], [0.28, -0.6], [0.34, -0.45], [0.34, 0.6], [-0.34, 0.6], [-0.34, -0.45]]), box(0.12, 0.1, 0, -0.68)],
  finish: { metal: 'painted', tint: 0x3d7a46, detail: 'plate', rust: 0.3 },
  glow: { color: 0x7cffb0, radius: 0.9, intensity: 0.45, light: false },
  death(sim, ent, killerPid) {
    const p = ent.body.getPosition();
    sim.explode(p.x, p.y, 3.8, 38, 22, killerPid || sim.creditOf(ent));
  },
});

// A mine cart: a steel tub on two wheels (joined by the map on the server, so drawn from snapshots like chains).
defineKind('mineCart', {
  interp: true,
  hp: 160, density: 0.7, friction: 0.5, restitution: 0.05,
  shapes: [poly([[-1.15, -0.55], [1.15, -0.55], [0.95, 0.3], [-0.95, 0.3]])],
  finish: { metal: 'painted', tint: 0x8a5a2a, detail: 'plate', rust: 0.6 },
});
defineKind('cartWheel', {
  interp: true,
  hp: 50, density: 1.4, friction: 0.9, restitution: 0.05,
  shapes: [circle(0.3)],
  finish: { metal: 'dark', detail: 'dome', rust: 0.5 },
});

// A steam vent: a grate in the floor that every few seconds blasts a column of steam straight up, throwing
// whatever stands over it (mechs, crates, wrecks) high into the air. Server only; the browser sees the 'steam'
// event and the bodies flying. data: { h (column height, m), period, burst (s), phase (s), lift (m/s) }
defineKind('steamVent', {
  type: 'static', sensor: true,
  shapes: [box(0.95, 0.1)],
  finish: { metal: 'dark', detail: 'grip', rust: 0.5 },
  glow: { color: 0xff3b30, radius: 1.4, intensity: 0.5, light: false },
  tick(sim, ent) {
    const d = ent.data, period = Math.round((d.period || 3.6) * 60), burst = Math.round((d.burst || 1.1) * 60);
    const t = (sim.tick + Math.round((d.phase || 0) * 60)) % period;
    const p = ent.body.getPosition(), h = d.h || 18;
    if (t === 0) sim.emit({ t: 'steam', x: p.x, y: p.y, h, dur: burst / 60 });
    if (t >= burst) return;
    const lift = d.lift || 15;
    for (const e of sim.entsInRect(p.x - 0.95, p.y - h, p.x + 0.95, p.y + 0.2)) {
      const body = e.body;
      if (e.kind.cat === 'proj' || e.kind.fx || !body.isDynamic()) continue;
      const up = Math.max(0, Math.min(1, (p.y - body.getPosition().y) / h));
      const target = -lift * Math.sqrt(1 - up * 0.6);
      const v = body.getLinearVelocity();
      if (v.y > target) body.setLinearVelocity(Vec2(v.x * 0.96, v.y + (target - v.y) * 0.3));
      body.setAwake(true);
    }
  },
});

// A hopper: drops a crate onto whatever is under it every so often, unless the last one is still in the way.
// data: { every (s), clear (m) }
defineKind('crateHopper', {
  type: 'static', sensor: true,
  shapes: [box(0.9, 0.12)],
  finish: { metal: 'hazard', detail: 'plate', rust: 0.4 },
  tick(sim, ent) {
    const every = Math.round((ent.data.every || 2.6) * 60);
    if (sim.tick % every !== 0) return;
    const p = ent.body.getPosition();
    if (sim.entsInRect(p.x - 1, p.y, p.x + 1, p.y + (ent.data.clear || 2.5)).some((e) => e.kind.cat === 'prop' && e.kind !== ent.kind)) return;
    // No Math.random: the same inputs must give the same arena (test/parts.test.js).
    const r = (k) => { const v = Math.sin(sim.tick * 12.9898 + ent.id * 78.233 + k) * 43758.5453; return v - Math.floor(v); };
    sim.spawn('crate', { x: p.x + (r(1) - 0.5) * 0.3, y: p.y + 1, w: (r(2) - 0.5) * 1.5 });
    sim.emit({ t: 'hopper', x: p.x, y: p.y });   // its hatch, heard (sound.js)
  },
});

// The incinerator: a row of burners along the floor of a chamber that sear everything above them, a pulse every
// quarter second. data: { w } half-width of the chamber, { h } its height above the burners (m); { prop, mech }
// damage per pulse.
defineKind('incinerator', {
  elem: 'fire', type: 'static', sensor: true,
  shapes: [box(2.3, 0.1)],
  finish: { metal: 'dark', detail: 'grip', rust: 0.9 },
  glow: { color: 0xff6a1a, radius: 4.5, intensity: 1.4 },
  tick(sim, ent) {
    if (sim.tick % 15 !== 0) return;
    const d = ent.data, p = ent.body.getPosition(), w = d.w || 2.5, h = d.h || 2;
    for (const e of sim.entsInRect(p.x - w, p.y - h, p.x + w, p.y + 0.3)) {
      if (e.kind.cat === 'proj' || e.kind.fx || e === ent) continue;
      if (e.mech) { if (e.kind.vital) sim.damage(e, d.mech ?? 9, 0, 'energy'); continue; }
      if (e.hp != null) sim.damage(e, d.prop ?? 14, 0, 'energy');
      else if (!e.body.isStatic()) sim.despawn(e);   // what cannot burn is melted down
    }
  },
});
