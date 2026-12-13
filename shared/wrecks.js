// Wrecks: what is left of a destroyed mech. Every piece of it (hull, wheels, legs, blades, guns) stays in the arena
// as a loose, rusted prop that can be kicked about, shot and broken, until it is cleared away.
//
// Each part kind gets a wreck kind beside it (`<name>~wreck`): the same shapes as solid props, with nothing sharp
// left on them and no sensors. They are made eagerly, once every part is registered (shared/parts/index.js calls
// defineWrecks), so the server and the browser hold the same kinds; the browser finds them by name at join.
import { KINDS, KIND_LIST, defineKind } from './kinds.js';

export const WRECK_SUFFIX = '~wreck';
export const WRECK_LIFE = 50;      // seconds a wreck lies there before it is cleared
export const WRECK_MAX = 90;       // most wreck pieces in the arena at once; the oldest go first

export function defineWrecks() {
  for (const kind of [...KIND_LIST]) {
    if (kind.cat !== 'part' || kind.wreck || kind.mask === 0 || KINDS[kind.name + WRECK_SUFFIX]) continue;   // mask 0: touches nothing (the dash fin)
    const shapes = kind.shapes.filter((s) => !s.sensor && !kind.sensor).map(({ dmg, flat, sensor, finish, ...s }) => s);
    if (!shapes.length) continue;
    defineKind(kind.name + WRECK_SUFFIX, {
      cat: 'prop', wreck: kind.name,
      usesMaterial: !!kind.usesMaterial,
      density: Math.max(0.4, Math.min(kind.density ?? 1, 4)), friction: 0.7, restitution: 0.08,
      linearDamping: 0.05, angularDamping: 0.4,
      hp: 30, dmg: 0.05, ttl: WRECK_LIFE,
      shapes,
      ...(kind.look ? { look: kind.look.map(({ finish, ...sh }) => sh) } : {}),
      // The same look, gone to rust (the renderer turns the rust up further on a wreck: public/js/scene.js).
      finish: { ...kind.finish, rust: 0.9 },
    });
  }
}

// Deterministic noise (the same fight must leave the same wreck): 0..1 from two numbers.
const noise = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };

export const wreckKindOf = (kind) => KINDS[kind.name + WRECK_SUFFIX] || null;

// Server: leave a mech's pieces behind as wrecks, thrown apart from where its hull was. Called just before the
// mech's own entities are removed (their joints go with them, so the pieces are already separate).
export function leaveWreck(sim, mech) {
  const core = mech.core?.body;
  if (!core) return [];
  const c = core.getWorldCenter(), out = [];
  for (const ent of mech.ents) {
    if (ent.gone || ent.kind.cat !== 'part') continue;
    const kind = wreckKindOf(ent.kind);
    if (!kind) continue;
    const b = ent.body, p = b.getPosition(), v = b.getLinearVelocity();
    let dx = p.x - c.x, dy = p.y - c.y;
    const d = Math.hypot(dx, dy);
    const n = (k) => noise(ent.id + k * 0.37, sim.tick);
    if (d < 0.05) { const a = n(1) * Math.PI * 2; dx = Math.cos(a); dy = Math.sin(a); } else { dx /= d; dy /= d; }
    const kick = 4 + n(2) * 5;
    out.push(sim.spawn(kind, {
      x: p.x, y: p.y, angle: b.getAngle(), scale: ent.scale, mat: ent.mat,
      vx: v.x * 0.6 + dx * kick, vy: v.y * 0.6 + dy * kick - 3.5,
      w: b.getAngularVelocity() + (n(3) - 0.5) * 14,
    }));
  }
  // Too many lying about: clear the oldest.
  const wrecks = [...sim.ents.values()].filter((e) => e.kind.wreck && !e.gone);
  if (wrecks.length > WRECK_MAX) {
    wrecks.sort((a, b) => a.born - b.born);
    for (const e of wrecks.slice(0, wrecks.length - WRECK_MAX)) sim.despawn(e);
  }
  return out;
}
