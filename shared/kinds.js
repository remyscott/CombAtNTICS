// Entity kinds: one kind = one rigid body's shape, physics and look.
// Every physical thing in the arena (a mech core, a sword, a crate, a bolt) is an entity of some kind.
// Parts and maps register the kinds they need with defineKind(); the server and the browser import the same
// modules, and the server also sends the name table at join so ids never have to match by luck.
//
// Shapes are body-local metres, +y down:
//   { t:'circle', r, x?, y? }  |  { t:'poly', pts:[[x,y],...] }   (convex, at most 8 points)
// plus optional per-shape physics/damage overrides:
//   dmg      contact damage per unit of impulse above the threshold (blades high, handles 0)
//   flat     flat damage added on any damaging hit (spikes)
//   sensor   true = no collision response
//   density / friction / restitution
//   finish   per-shape override of the kind's finish (see below)
//
// Kind fields (all optional except shapes):
//   cat          'part' (mech piece) | 'prop' | 'proj' | 'map'      default 'prop'
//   density, friction, restitution, linearDamping, angularDamping, gravityScale, fixedRotation, bullet
//   type         'dynamic' | 'kinematic' | 'static'                  default 'dynamic'
//   hp           breakable when set (props); mech cores use the mech's hp instead
//   vital        true on the mech body that takes the mech's damage
//   noProj       true = projectiles and beams pass through it (guns, turrets: only blades and hulls stop a round)
//   hull         true = a mech part that is not the core but takes damage for the mech (wheels, feet)
//   fx           true = decoration with a body (sparks): rays, beams and shields ignore it
//   usesMaterial true = the owner's body material scales density/restitution and sets the metal
//   dmg          default contact damage multiplier for shapes that do not set one
//   objectDmg    multiplier on damage dealt to non-mech entities (axes chop crates)
//   finish       { metal, rust, detail, tint } for the renderer (a shape's own may add `over`: laid on top of the
//                shapes it covers)
//   look         shapes the renderer draws instead of `shapes` (same frame, no physics): a katana's curve over
//                its straight hitbox
//   mirrorLook   true = the renderer also bakes `look` mirrored (y -> -y) and shows whichever faces the way the
//                body turns relative to its mech's core (a single-edged blade leads with its edge either way)
//   glow         { color, radius, intensity } emissive light the renderer attaches
//   fixedShape   true = scale changes only how big it is drawn, not its body (sparks)
//   ttl          seconds before the server expires it
//   predict      false = the browser does not simulate it (projectiles); default true
//   hooks, server only:  tick(sim, ent)  hit(sim, ent, other|null, point, normal)  expire(sim, ent)
//                        death(sim, ent, killerPid)
//                        dealt(sim, ent, victim, amount, x, y)   after its contact damaged something

export const KINDS = {};        // name -> kind
export const KIND_LIST = [];    // id -> kind

export function defineKind(name, def) {
  if (KINDS[name]) throw new Error(`kind "${name}" defined twice`);
  const kind = { cat: 'prop', density: 1, friction: 0.5, restitution: 0.1, type: 'dynamic', predict: true, ...def, name, id: KIND_LIST.length };
  KINDS[name] = kind;
  KIND_LIST.push(kind);
  return kind;
}

// Shape helpers.
export const circle = (r, x = 0, y = 0, extra = {}) => ({ t: 'circle', r, x, y, ...extra });
export const poly = (pts, extra = {}) => ({ t: 'poly', pts, ...extra });
// Two more kinds from an aimed weapon's, for a mech carrying two of them: `nameA` sits `d` metres to one side of
// the aim line, `nameB` is its mirror image the same distance to the other side, so both can be seen.
export function dualKinds(name, d = 0.11) {
  const { name: _n, id: _i, ...def } = KINDS[name];
  const move = (s, f) => (s.t === 'circle' ? { ...s, y: f([0, s.y || 0])[1] } : { ...s, pts: s.pts.map(f) });
  const up = (s) => move(s, ([x, y]) => [x, y - d]), down = (s) => { const m = move(s, ([x, y]) => [x, d - y]); if (m.pts) m.pts.reverse(); return m; };
  // Hand-made mastery fittings (shared/masterylook.js) move with the shapes they are drawn on (a kind with its own
  // `look` is drawn from that, which does not move: nor do its fittings).
  const rest = (f) => (!def.look && Array.isArray(def.mastery?.fittings) ? { mastery: { ...def.mastery, fittings: def.mastery.fittings.map(f) } } : {});
  defineKind(name + 'A', { ...def, ...rest(up), shapes: def.shapes.map(up) });
  defineKind(name + 'B', { ...def, ...rest(down), shapes: def.shapes.map(down) });
}
export const DUAL_OFFSET = 0.11;

export function box(hw, hh, x = 0, y = 0, angle = 0, extra = {}) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const pts = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([px, py]) => [x + px * c - py * s, y + px * s + py * c]);
  return { t: 'poly', pts, ...extra };
}
export function ngon(n, r, x = 0, y = 0, rot = 0, extra = {}) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2; pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
  return { t: 'poly', pts, ...extra };
}

export function scaleShape(shape, k) {
  if (k === 1) return shape;
  if (shape.t === 'circle') return { ...shape, r: shape.r * k, x: (shape.x || 0) * k, y: (shape.y || 0) * k };
  return { ...shape, pts: shape.pts.map(([x, y]) => [x * k, y * k]) };
}
