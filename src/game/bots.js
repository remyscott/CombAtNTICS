// Bots: AI players that fill the arena. game.js makes one BotBrain per bot player and calls think() once per tick
// while the bot's mech is alive; think() returns that tick's input { buttons, aimX, aimY } (aim relative to the core).
//
//   geometry    static map queries on convex polygons (clearance, "what is below this point")
//   MapInfo     per map: walkable surfaces, lifts, fall-safety columns, hazards, a coarse flight grid with A*
//   calibrate   per body+material+weight: a few simulated seconds in a private Sim measuring how this exact
//               loadout runs and jumps, which jump technique works best, and whether it can steer in the air
//   NavGraph    per calibration (+ module boost): platform nodes with walk / jump / drop / ride edges the body
//               can really make (walkers also kick off the side of a tier; rovers take every jump at a run)
//   BotBrain    throttled perception (targets, line of sight), per-body movement, an aim worked like a hand (below),
//               weapon technique per part, module use, energy and retreat decisions; every bot has its own skills and
//               personality (rollProfile)
//
// Aim goes through stages a person on the other end can read (_steer, _hold): it notices a target after its reaction
// time, swings over (eased, landing a little off), follows with some lag and wobble round a lead read off the target's
// velocity, and shoots only once it has held on it for a while: longer the more of a hull the gun takes at a shot. A
// dash or a jump throws it off, and breaking the line of sight does too: the hold starts over. Scoped guns are steadied
// for the whole of the hold, so their laser is on before the shot, and stay so while the target is about (_scope).
//
// Terrain: a one-way deck is ground to land on and no wall (jumped up through, dropped through with down held); a
// pool of any liquid is nowhere to stand (slag and rot also shut the air over them to fliers); a grate stops bodies
// and not the eye. The Drift (a map that moves on a square at a time): each new state of it is worked out as a job
// while the bots go by the one before, and everything they plan is kept ahead of the Scour (BotBrain._scour). Its rock
// is a mesh with rounded lips and slopes at any angle, and can be dug: its surfaces are chains of short edges
// (MapInfo._chains), and a dug state is taken up like a step, but at most once every DIG_GAP ticks, its graphs taking
// what still holds from the ones before (NavGraph._reuse).
//
// Everything expensive is cached or throttled and staggered across bots; calibration and graph building run as
// time-sliced jobs (about 1 ms a tick); the per-tick path is arithmetic.
// Options: new BotBrain(game, player, { difficulty: 0..1, seed, slot, spacing }); difficulty also falls back to
// game.botDifficulty; slot is a roster slot (rosterName), spacing scales how hard it keeps clear of other mechs.
// Env: BOTSYNC=1 measures at spawn instead (deterministic runs), BOTDEBUG=1 logs jump failures.

import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import { PARTS, CATALOG, BUDGET, MODULE_SLOTS, normalizeLoadout, loadoutCost, rootOf, offersOf } from '../../shared/parts/index.js';
import { CHARGE as RAIL_CHARGE } from '../../shared/parts/weapons/railgun.js';
import { WALL_GRACE } from '../../shared/parts/bodies/rover.js';
import { KINDS } from '../../shared/kinds.js';
import { BTN, FLAG } from '../../shared/constants.js';
import { hiddenFrom } from '../../shared/parts/modules/cloak.js';
import { scourEdge, SQ } from '../../shared/driftmap.js';
import { TRAIL, PLAY, DRIFT } from '../../shared/drift.js';

// The roster's names, in slot order (the first sixteen are the bots that have been about longest: their ranks are
// kept under these names). Past the list come numbered units.
const NAMES = ['Rivet', 'Gasket', 'Sprocket', 'Flange', 'Piston', 'Camshaft', 'Ratchet', 'Solder', 'Bushing', 'Crank', 'Dowel', 'Ferrule', 'Grommet', 'Shim', 'Tappet', 'Widget',
  'Bearing', 'Cotter', 'Gimbal', 'Clevis', 'Spindle', 'Toggle', 'Axle', 'Pinion', 'Detent', 'Collet', 'Strut', 'Spline', 'Socket', 'Valve', 'Bellows', 'Damper',
  'Gudgeon', 'Washer', 'Linkage', 'Caliper', 'Turnbuckle', 'Rocker', 'Plunger', 'Coupler', 'Idler', 'Manifold', 'Yoke', 'Hasp', 'Lug', 'Sleeve', 'Bracket', 'Sprue'];

export function botName(taken) {
  const free = NAMES.filter((n) => !taken.has(n));
  if (free.length) return free[Math.floor(Math.random() * free.length)];
  // Out of names (more bots than the list): numbered units, never the same number twice.
  for (;;) { const name = `Unit-${Math.floor(Math.random() * 900 + 100)}`; if (!taken.has(name)) return name; }
}

// The roster (game.js): a fixed list of bot identities, slot 0 first. A slot is always the same bot: the same name,
// and from the name the same seed, so the same personality and the same build every time it comes back.
export const rosterName = (i) => (i < NAMES.length ? NAMES[i] : `Unit-${String(i - NAMES.length + 1).padStart(3, '0')}`);
// The slot a roster name is, or -1.
export function rosterSlot(name) {
  const i = NAMES.indexOf(name);
  if (i >= 0) return i;
  const m = /^Unit-(\d{3,})$/.exec(name);
  return m && Number(m[1]) > 0 ? NAMES.length + Number(m[1]) - 1 : -1;
}
// A bot's seed from its name (FNV-1a).
export function rosterSeed(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

const TAU = Math.PI * 2;
const BOT_MODS = new Set(['torque', 'bigWheels']);   // part mods a bot may fit, of those on offer (shared/parts/offers.js)
// With points to spare (a lobby that runs past 12): mods that work without being driven, the reactors and batteries a
// bot climbs to (no radiation, nothing that explodes), and second modules it may add.
const SPARE_MODS = new Set(['torque', 'bigWheels', 'suspension', 'rollCage', 'magBoots', 'counterweight', 'serrated', 'extMag', 'fastReload',
  'beltFed', 'apRounds', 'incendiary', 'focusLens', 'efficient', 'secondCharge', 'groundRecharge', 'emergencyPatch', 'fieldWeld', 'overplate',
  'capacitive', 'spiked',
  // bodies and modules
  'ramPlating', 'groundEffect', 'stiffSpring', 'leanJets', 'nitroTank', 'heavyLanding', 'barbed', 'quickReload', 'fastWinch',
  // blades
  'energized', 'heavyTip', 'cleaver', 'fastServo', 'firmGuard', 'heavyFist', 'thirdCut',
  // guns
  'tightBarrel', 'stabiliser', 'crossfire', 'choke', 'longerBarrels', 'recoilBrace', 'explosiveTips', 'concussive', 'longBarrel',
  'wideEmbers', 'hotLoad', 'thickFuel', 'skippingScrap', 'extraBounces', 'deepTeeth', 'keenReturn', 'proximityFuse',
  // energy
  'heavyBolts', 'tightFan', 'fourthBolt', 'hotRebound', 'thirdArc', 'longArcs', 'extraJumps', 'lingering', 'hotLens', 'narrowSplit',
  'igniter', 'deepDrain', 'strongPull', 'keenPoint', 'sealedCell', 'longWave',
  // actives
  'quickCycle', 'wideBurst', 'longCharge', 'deepPatch', 'longJam', 'fourthBlade', 'heavyImpact', 'longEcho']);
const SPARE_SYSTEMS = new Set(['plutonium', 'fusion', 'capacitor', 'supercap']);
// (A second module: the field and the nanobots, or one of the actives: shared/parts/modules/actives.js.)
const SPARE_MODULES = ['shield', 'shield', 'repair', 'repair', 'emergencyPatch', 'fieldBurst', 'overcharge', 'emp', 'sawRing'];
// Bodies and modules it grows into: the ones its movement and module code are known to drive.
const SPARE_PARTS = new Set(['hoverHO', 'hoverOver', 'jumpJets', 'springLegs', 'blinkDash', 'afterimage', 'slam', 'shieldHard', 'shieldFortress', 'repairSwarm', 'repairHive', 'harpoon']);
// A weapon that cannot be fed on what the build carries: Gargantua's charge leaks, and on a thorium reactor with a
// standard cell it never fills (shared/parts/weapons/energy.js), so it is never fielded on them.
const starved = (l, id) => id === 'plasmaGargantua' && (l.reactor || 'thorium') === 'thorium' && (l.battery || 'cell') === 'cell';
// A bot changes builds only when the build keeps failing: its last LOW_RUNS runs with it each under the lobby's
// average score per level, and together under LOW_RUN of it. With no average to go by, LOW_RUN_FLOOR is the average.
const LOW_RUNS = 3;
const LOW_RUN = 0.7;
const LOW_RUN_FLOOR = 0.3;
const G = 24;
// The archetype each roster slot leans to, slot 0 first and round again (BotBrain._slotArch): the field mixed from
// the first few bots in, so a roster of 23 or more fields every build (but the berserker, which only the most
// aggressive will play: its slot falls through to the next archetype). New archetypes go on the end, so the bots
// already on the roster keep theirs.
// Archetypes that fight with a blade, and those with a blade and a gun (the rest are guns): skills tilt the choice.
const BLADE_ARCH = new Set(['striker', 'berserker', 'skirmisher', 'runner', 'hookblade', 'paladin', 'colossus', 'reaver', 'samurai', 'assassin', 'juggernaut']);
const MIXED_ARCH = new Set(['tank', 'duelist']);
const SLOT_ORDER = ['trooper', 'samurai', 'railgunner', 'striker', 'colossus', 'energy', 'twinMinigun', 'gunner', 'reaver', 'duelist',
  'brawler', 'sniper', 'tank', 'hookblade', 'artillery', 'paladin', 'skirmisher', 'runner', 'berserker',
  'stormcaller', 'assassin', 'phantom', 'gargantua'];
const CROWD_COST = 4;       // metres added to a target's score for every other bot already after it
const SEP_R = 4;             // metres (at standard size): mechs that are not the target are kept at least this far off
const SEP_FLY = 5, SEP_GROUND = 3;   // metres the waypoint shifts away from a neighbour that is right on top of us
const MOVE = BTN.LEFT | BTN.RIGHT | BTN.UP | BTN.DOWN;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
  return d;
}
function mulberry32(a) {
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// About -1..1, bell-shaped (most rolls near 0).
const gauss = (r) => (r() + r() + r() - 1.5) / 1.5;

// A bot's skills (0..1 each) and personality. Every skill is rolled around the difficulty on its own, so one bot is a
// crack shot who cannot lead a moving target, another leads perfectly with shaky hands, a third is deadly with a
// blade and slow on the draw. Personality is the same at any difficulty: how it chooses fights, not how well.
//   skill.precision  spread between the point it means to hit and its actual aim
//   skill.lead       how well it reads a target's velocity to lead it
//   skill.reflex     reaction time, how fast the aim swings and follows, how short a hold it needs before firing
//   skill.blade      sword work: spin-up timing, fighting distance, lunges, catching the other blade
//   pers.aggression  closes in, fights hurt, picks melee over guns, uses dashes and techniques to engage
//   pers.focus       sticks with one opponent (high) or switches to whatever looks best right now (low)
//   pers.vengeance   turns on whoever just hit it
//   pers.opportunism goes for the wounded
//   pers.ambition    hunts the leaders
//   pers.caution     backs off hurt or outmatched
//   pers.patience    holds longer and waits to be lined up before firing (high) or sprays at a near miss (low)
export function rollProfile(r, d) {
  const sk = (spread) => clamp(d + gauss(r) * spread, 0, 1);
  const skill = { precision: sk(0.45), lead: sk(0.45), reflex: sk(0.35), blade: sk(0.4) };
  const trait = () => clamp(0.5 + gauss(r) * 0.75, 0, 1);
  const pers = {
    aggression: 0.2 + trait() * 0.8,
    focus: trait(), vengeance: trait(), opportunism: trait(), ambition: trait(), caution: trait(), patience: trait(),
    rangeJit: 0.8 + r() * 0.45,
    reaction: Math.round(lerp(30, 9, skill.reflex) * (0.9 + r() * 0.2)),   // ticks: about 330 ms at mid difficulty
    turn: lerp(0.05, 0.24, skill.reflex) * (0.85 + r() * 0.3),              // rad/tick: how fast a hand it has (_steer)
    burst: 0.6 + r() * 0.9,
    strafe: r() < 0.5 ? -1 : 1,
    speed: 0.8 + r() * 0.3,
  };
  return { skill, pers };
}

const ENV = (typeof process !== 'undefined' && process.env) || {};
const DEBUG = !!ENV.BOTDEBUG;
// BOTSYNC=1: measure capabilities at spawn instead of in time-sliced jobs (deterministic runs for tests/debugging).
const syncJobs = () => !!ENV.BOTSYNC;
const _logged = new Set();
function logOnce(key, ...args) {
  if (_logged.has(key) || _logged.size > 50) return;
  _logged.add(key);
  console.warn(...args);
}

// ================================================================================================================
// geometry
// ================================================================================================================

function toPoly(solid) {
  let pts;
  if (solid.t === 'circle') {
    pts = [];
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; pts.push([(solid.x || 0) + Math.cos(a) * solid.r, (solid.y || 0) + Math.sin(a) * solid.r]); }
  } else pts = solid.pts;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx = 0, cy = 0, area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); y0 = Math.min(y0, ay); y1 = Math.max(y1, ay);
    cx += ax; cy += ay; area += ax * by - bx * ay;
  }
  return {
    pts, x0, y0, x1, y1, cx: cx / pts.length, cy: cy / pts.length, sgn: area >= 0 ? 1 : -1, hazard: !!(solid.flat || (solid.dmg || 0) > 0.3),
    // a deck that is dropped through and jumped up through; shots pass a grate; soft ground slows
    oneWay: !!solid.oneWay, grate: !!solid.grate, soft: !!solid.soft, bulkhead: !!solid.bulkhead,
  };
}

function distToPoly(P, x, y) {
  const pts = P.pts, n = pts.length;
  let inside = true, best = Infinity;
  for (let i = 0; i < n; i++) {
    const ax = pts[i][0], ay = pts[i][1], bx = pts[(i + 1) % n][0], by = pts[(i + 1) % n][1];
    const ex = bx - ax, ey = by - ay;
    if ((ex * (y - ay) - ey * (x - ax)) * P.sgn < 0) inside = false;
    const l2 = ex * ex + ey * ey || 1e-9;
    const t = clamp(((x - ax) * ex + (y - ay) * ey) / l2, 0, 1);
    const dx = ax + ex * t - x, dy = ay + ey * t - y;
    const d = dx * dx + dy * dy;
    if (d < best) best = d;
  }
  return inside ? 0 : Math.sqrt(best);
}

// The height at x of a chain of points left to right (a surface of the Drift, MapInfo._chains): straight between its
// corners, and on along its end pieces past either end.
function chainAt(pts) {
  const n = pts.length;
  if (n === 2) { const [[ax, ay], [bx, by]] = pts; return (x) => ay + ((x - ax) / (bx - ax)) * (by - ay); }
  return (x) => {
    let lo = 0, hi = n - 1;
    if (x <= pts[1][0]) hi = 1;
    else if (x >= pts[n - 2][0]) lo = n - 2;
    else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m][0] <= x) lo = m; else hi = m; }
    const [ax, ay] = pts[lo], [bx, by] = pts[hi];
    return ay + ((x - ax) / (bx - ax)) * (by - ay);
  };
}

// Polygons in buckets (squares of S metres), so a clearance test looks at the few near the point and not at every
// solid of the map: the Drift's window has over 800 of them, and building its graph tests clearance a million times.
class PolyIndex {
  constructor(polys, S = 6) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    // (The frame and other giants would stretch the grid over empty space: it covers what is of ordinary size.)
    for (const P of polys) if (P.x1 - P.x0 < 60 && P.y1 - P.y0 < 60) { x0 = Math.min(x0, P.x0); y0 = Math.min(y0, P.y0); x1 = Math.max(x1, P.x1); y1 = Math.max(y1, P.y1); }
    if (!(x1 > x0)) { x0 = 0; y0 = 0; x1 = 1; y1 = 1; }
    this.S = S; this.x0 = x0; this.y0 = y0;
    this.nx = Math.max(1, Math.ceil((x1 - x0) / S)); this.ny = Math.max(1, Math.ceil((y1 - y0) / S));
    this.cells = Array.from({ length: this.nx * this.ny }, () => []);
    for (const P of polys) {
      const i0 = this._i(P.x0), i1 = this._i(P.x1), j0 = this._j(P.y0), j1 = this._j(P.y1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cells[j * this.nx + i].push(P);
    }
  }
  // (Clamped: what lies outside the grid is kept in its border cells, and looked for there.)
  _i(x) { const i = Math.floor((x - this.x0) / this.S); return i < 0 ? 0 : i >= this.nx ? this.nx - 1 : i; }
  _j(y) { const j = Math.floor((y - this.y0) / this.S); return j < 0 ? 0 : j >= this.ny ? this.ny - 1 : j; }
  clear(x, y, r) {
    const i0 = this._i(x - r), i1 = this._i(x + r), j0 = this._j(y - r), j1 = this._j(y + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cell = this.cells[j * this.nx + i];
      for (let k = 0; k < cell.length; k++) {
        const P = cell[k];
        if (x < P.x0 - r || x > P.x1 + r || y < P.y0 - r || y > P.y1 + r) continue;
        if (distToPoly(P, x, y) < r) return false;
      }
    }
    return true;
  }
}

// ================================================================================================================
// MapInfo
// ================================================================================================================

const MAPINFO = new Map();   // map key (keyOf) -> MapInfo
// The flight grid's tight cells (MapInfo._flightGrid): the room a flier needs round it there and the least it gets by
// with, the spots looked at in a cell (nearest the middle first), and the ways out of one (d and 7 - d are opposite).
const TIGHT_R = 0.95, FIT_R = 0.7;
const TIGHT_AT = [0, -0.375, 0.375, -0.7, 0.7].flatMap((x) => [0, -0.375, 0.375, -0.7, 0.7].map((y) => [x, y])).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
const DIRS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
// Liquids that hurt whatever stands in them; the others (water, coolant) only slow.
const HURTS = new Set(['slag', 'rot']);

class MapInfo {
  // What is read from the map and the sim is read here, at once; the working out is build(), which can be run a slice
  // at a time (a map that changes is worked out again while the game goes on).
  constructor(map, sim) {
    this.map = map;
    this.b = map.bounds;
    this.src = map.solids;   // (the very objects: a graph of a later state of the ground is told what changed by them)
    // Every solid; `polys` are the ones a body cannot pass (a one-way deck is ground to land on and nothing else),
    // `shots` the ones a shot cannot (a grate and a deck let them by).
    this.all = map.solids.map(toPoly);
    this.decks = this.all.filter((P) => P.oneWay);
    this.polys = this.decks.length ? this.all.filter((P) => !P.oneWay) : this.all;
    this.shots = this.all.some((P) => P.grate || P.oneWay) ? this.all.filter((P) => !P.grate && !P.oneWay) : this.all;
    this.liquids = (map.liquids || []).filter((L) => L && L.x1 > L.x0 && L.y1 > L.y0);
    this.hurts = this.liquids.filter((L) => HURTS.has(L.kind)).concat(map.danger || []);   // (danger: a biome's spikes and the like, shared/driftmap.js)
    // The Drift: the stretch a bot may walk is from the last square left behind to the bulkhead (what is built
    // ahead is shut away, what is further back is long gone under the Scour).
    this.navX0 = this.b.x0; this.navX1 = this.b.x1;
    if (map.drift) {
      this.drift = true;
      this.navX0 = this.b.x0 + (TRAIL - 1) * SQ;
      const wall = this.all.find((P) => P.bulkhead);
      this.navX1 = wall ? wall.x0 : this.b.x0 + (TRAIL + PLAY) * SQ;
    }
    // Kinematic things with damaging shapes (the spinner): keep clear of the circle they sweep.
    this.hazards = [];
    for (const ent of sim.ents.values()) {
      if (!ent.body.isKinematic()) continue;
      const shapes = ent.kind.shapes;
      if (!shapes.some((s) => s.flat || (s.dmg || 0) > 0.5)) continue;
      let r = 0;
      for (const s of shapes) {
        if (s.t === 'circle') r = Math.max(r, Math.hypot(s.x || 0, s.y || 0) + s.r);
        else for (const [px, py] of s.pts) r = Math.max(r, Math.hypot(px, py));
      }
      const p = ent.body.getPosition();
      this.hazards.push({ x: p.x, y: p.y, r: r * (ent.scale || 1) });
    }
    // Lifts: kinematic platforms moving straight up and down on a known sine (see the 'platform' kind).
    this.lifts = [];
    for (const ent of sim.ents.values()) {
      const d = ent.data;
      if (!ent.body.isKinematic() || !d || !d.period || !d.dy || d.dx || ent.kind.shapes.some((s) => s.flat || s.dmg)) continue;
      let hw = 0, top = 0;
      for (const sh of ent.kind.shapes) for (const [px, py] of sh.pts || []) { hw = Math.max(hw, Math.abs(px)); top = Math.min(top, py); }
      if (hw < 1) continue;
      this.lifts.push({ x: d.x, y: d.y, dy: d.dy, w: TAU / d.period, phase: d.phase || 0, hw, top });
    }
  }

  *build() {
    this.ix = new PolyIndex(this.polys);
    this.deckIx = this.decks.length ? new PolyIndex(this.decks) : null;
    this.shotIx = this.shots === this.polys ? this.ix : new PolyIndex(this.shots);
    this.hazPolys = this.polys.filter((P) => P.hazard);
    yield;
    yield* this._columns();
    yield* this._surfaces();
    this._liftSurfaces();
    yield* this._flightGrid();
    this.ready = true;
  }

  liftTop(lift, tick) { return lift.y + lift.dy * Math.sin(lift.w * (tick / 60 + lift.phase)) + lift.top; }

  // Each lift becomes three walkable surfaces (bottom, middle, top of its travel) joined by "ride" edges.
  _liftSurfaces() {
    this.liftSegs = [];
    for (const lift of this.lifts) {
      for (const k of [1, 0, -1]) {
        const h = lift.y + Math.abs(lift.dy) * k + lift.top;
        const seg = { id: 1000 + this.liftSegs.length, x0: lift.x - lift.hw, x1: lift.x + lift.hw, yAt: () => h, top: h, lift, level: k, sig: `lift|${lift.x}|${lift.hw}|${h}|${k}` };
        seg.lethal0 = !this.fallSafe(seg.x0 - 0.6, h - 0.3);
        seg.lethal1 = !this.fallSafe(seg.x1 + 0.6, h - 0.3);
        if (seg.lethal0 && seg.lethal1) continue;   // a lift over the furnace: one slip and it is over
        seg.sig += `|${+seg.lethal0}${+seg.lethal1}`;
        this.liftSegs.push(seg);
      }
    }
  }

  clear(x, y, r) { return this.ix.clear(x, y, r); }
  // A liquid that hurts, at this point (pad: that much round it too), or null; and any liquid at all.
  hurtAt(x, y, pad = 0) {
    for (const L of this.hurts) if (x > L.x0 - pad && x < L.x1 + pad && y > L.y0 - pad && y < L.y1 + pad) return L;
    return null;
  }
  liquidAt(x, y, pad = 0) {
    for (const L of this.liquids) if (x > L.x0 - pad && x < L.x1 + pad && y > L.y0 - pad && y < L.y1 + pad) return L;
    return null;
  }
  // (down: the body is coming down along this line, so a one-way deck in the way catches it.)
  segClear(x1, y1, x2, y2, r, step = 0.4, down = false) {
    const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.ceil(len / step));
    const decks = down ? this.deckIx : null;
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
      if (!this.ix.clear(x, y, r)) return false;
      if (decks && !decks.clear(x, y, r)) return false;
      for (const h of this.hazards) if (Math.hypot(x - h.x, y - h.y) < h.r + r + 0.6) return false;
      if (this.hurts.length && this.hurtAt(x, y, 0.2)) return false;
    }
    return true;
  }
  // Static line of sight (map only), sampled.
  sees(x1, y1, x2, y2) {
    const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.ceil(len / 0.6));
    for (let i = 1; i < n; i++) { const t = i / n; if (!this.shotIx.clear(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0.05)) return false; }
    return true;
  }
  inHazard(x, y, pad) {
    for (const h of this.hazards) if ((x - h.x) * (x - h.x) + (y - h.y) * (y - h.y) < (h.r + pad) * (h.r + pad)) return h;
    return null;
  }

  // Per 0.5 m column: every solid's top surface there, so "what is below me" is a short scan.
  // (The floor of a pool counts as a hazard, whatever is in it: nothing is to come down in one. Slag and rot hurt;
  // water and coolant only slow, but a body in them floats with no foot on the ground, where nothing a bot on foot
  // knows how to do works, and a rover's wheels find nothing to push on at all.)
  *_columns() {
    const { x0, x1 } = this.b;
    this.colX0 = x0 - 8; this.cols = [];
    for (let x = this.colX0; x <= x1 + 8; x += 0.5) this.cols.push([]);
    const nc = this.cols.length;
    let done = 0;
    for (const P of this.all) {
      const c0 = Math.max(0, Math.ceil((P.x0 - this.colX0 - 0.25) * 2)), c1 = Math.min(nc - 1, Math.floor((P.x1 - this.colX0 - 0.25) * 2));
      const pts = P.pts, n = pts.length;
      for (let c = c0; c <= c1; c++) {
        const cx = this.colX0 + c * 0.5 + 0.25;
        if (cx < P.x0 || cx > P.x1) continue;
        let top = Infinity;
        for (let i = 0; i < n; i++) {
          const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % n];
          if ((ax - cx) * (bx - cx) > 0 || ax === bx) continue;
          top = Math.min(top, ay + ((cx - ax) / (bx - ax)) * (by - ay));
        }
        if (top < Infinity) this.cols[c].push({ top, bot: P.y1, hazard: P.hazard || !!this.liquidAt(cx, top - 0.1, 0.05) || !!this.hurtAt(cx, top - 0.1, 0.05), oneWay: P.oneWay });
      }
      if ((done += c1 - c0 + 2) > 2000) { done = 0; yield; }
    }
    for (let c = 0; c < nc; c++) { if (this.cols[c].length > 1) this.cols[c].sort((a, b) => a.top - b.top); if ((c & 255) === 255) yield; }
  }
  groundBelow(x, y) {
    const col = this.cols[Math.floor((x - this.colX0) * 2)];
    if (!col) return null;
    for (const s of col) if (s.top >= y - 0.05) return s;
    return null;
  }
  // Would something dropping from here land on safe ground?
  fallSafe(x, y) {
    const g = this.groundBelow(x, y);
    return !!g && !g.hazard && g.top < this.b.killY - 1;
  }
  // Nearest x (within 16 m) at height y from which a fall is safe, or NaN.
  safeX(x, y) {
    for (let d = 0.5; d < 16; d += 0.5) {
      if (this.fallSafe(x - d, y)) return x - d;
      if (this.fallSafe(x + d, y)) return x + d;
    }
    return NaN;
  }

  // Would a body walking off the end of a surface at (x, y) (dir: -1 off its left end, 1 off its right) come down
  // somewhere safe? Most ends are a square lip, and 0.6 m out is over whatever is below. The Drift's lips are rounded,
  // and 0.6 m out can still be on the shoulder: there it looks on out until the ground falls away under it (or it
  // has gone 2 m and the ground has kept on near the same level, which is no drop at all).
  edgeSafe(x, y, dir) {
    if (!this.drift) return this.fallSafe(x + dir * 0.6, y - 0.3);
    for (let d = 0.6; d < 2.2; d += 0.5) {
      const g = this.groundBelow(x + dir * d, y - 0.3);
      if (!g || g.hazard || !(g.top < this.b.killY - 1)) return false;
      if (g.top > y + 1) return true;
    }
    return true;
  }

  // Walkable top edges of the solids.
  *_surfaces() {
    this.segs = [];
    const bx0 = Math.max(this.b.x0, this.navX0), bx1 = Math.min(this.b.x1, this.navX1);
    // One stretch [x0, x1] of a surface becomes a surface (or two, either side of a pool). yAt is its height at x and
    // range(a, b) the least and most of it over [a, b]: a straight line's ends, or a chain's ends and the corners between.
    const emit = (yAt, range, x0, x1, oneWay, soft, pts = null) => {
      // What of it lies under a liquid is no ground at all: the dry stretches either side are.
      let spans = [[Math.max(x0, bx0), Math.min(x1, bx1)]];
      for (const L of this.liquids) {
        const next = [];
        for (const [s0, s1] of spans) {
          const c0 = Math.max(s0, L.x0 - 0.3), c1 = Math.min(s1, L.x1 + 0.3), r = c1 > c0 ? range(c0, c1) : null;
          const wet = r && r[1] > L.y0 - 0.2 && r[0] < L.y1 + 0.3;
          if (!wet) { next.push([s0, s1]); continue; }
          if (c0 - s0 > 0) next.push([s0, c0]);
          if (s1 - c1 > 0) next.push([c1, s1]);
        }
        spans = next;
      }
      for (const [s0, s1] of spans) {
        if (s1 - s0 < 0.8) continue;
        const [lo, hi] = range(s0, s1);
        if (lo < this.b.y0 + 1 || hi > this.b.killY - 2) continue;
        const seg = { id: this.segs.length, x0: s0, x1: s1, yAt, top: lo };
        if (oneWay) seg.oneWay = true;
        if (soft) seg.soft = true;   // slow going
        seg.lethal0 = !this.edgeSafe(s0, yAt(s0), -1);
        seg.lethal1 = !this.edgeSafe(s1, yAt(s1), 1);
        // (what it is, all of it a graph goes by: the same in the state after a dig means its graph there still holds)
        if (pts) seg.pts = pts.filter((p) => p[0] > s0 && p[0] < s1);   // (the corners between its ends)
        seg.sig = `${s0}|${s1}|${yAt(s0)}|${yAt(s1)}|${+!!oneWay}${+!!soft}${+seg.lethal0}${+seg.lethal1}|${seg.pts ? seg.pts.join(';') : ''}`;
        this.segs.push(seg);
      }
    };
    if (this.drift) { yield* this._chains(emit, bx0, bx1); return; }
    let done = 0;
    for (const P of this.all) {
      if (P.hazard) continue;
      if (P.x1 < bx0 || P.x0 > bx1) continue;
      if ((++done & 63) === 0) yield;
      const pts = P.pts, n = pts.length;
      for (let i = 0; i < n; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % n];
        const ex = bx - ax, ey = by - ay, len = Math.hypot(ex, ey);
        if (len < 0.8) continue;
        let nx = ey / len, ny = -ex / len;
        if (nx * ((ax + bx) / 2 - P.cx) + ny * ((ay + by) / 2 - P.cy) < 0) { nx = -nx; ny = -ny; }
        if (ny > -0.75) continue;
        const l = ax < bx ? [ax, ay, bx, by] : [bx, by, ax, ay];
        const yAt = (x) => l[1] + ((x - l[0]) / (l[2] - l[0])) * (l[3] - l[1]);
        emit(yAt, (a, b) => { const ya = yAt(a), yb = yAt(b); return ya < yb ? [ya, yb] : [yb, ya]; }, l[0], l[2], P.oneWay, P.soft);
      }
    }
  }

  // The Drift's ground (shared/terrain/) is a mesh of small convex pieces: a floor is long tops end to end, but a
  // rounded lip, a crater's bowl or a slope dug at any angle is a run of short edges, each at its own slope and most
  // too short to be a surface alone. So the walkable edges (and lips low enough to roll over) that meet end to end
  // are chained, and a chain is one surface whose height follows its corners. A seam inside the rock (an edge two
  // pieces share) is no ground, and what of a chain lies buried under something else (a block built on the rock, the
  // bulkhead) is cut out of it.
  *_chains(emit, bx0, bx1) {
    const pk = (x, y) => Math.round(x * 64) * 131072 + Math.round(y * 64);   // (mesh points are on a 3/64 m grid)
    const ek = (ax, ay, bx, by) => { const a = pk(ax, ay), b = pk(bx, by); return a < b ? `${a}:${b}` : `${b}:${a}`; };
    const seams = new Map(), cand = [];
    let done = 0;
    for (const P of this.all) {
      if (P.x1 < bx0 - 1 || P.x0 > bx1 + 1) continue;
      if ((++done & 127) === 0) yield;
      const pts = P.pts, n = pts.length;
      for (let i = 0; i < n; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % n];
        if (!P.oneWay) { const k = ek(ax, ay, bx, by); seams.set(k, (seams.get(k) || 0) + 1); }
        if (P.hazard) continue;
        const ex = bx - ax, ey = by - ay, len = Math.hypot(ex, ey);
        if (len < 0.01 || Math.abs(ex) < 0.02) continue;
        let nx = ey / len, ny = -ex / len;
        if (nx * ((ax + bx) / 2 - P.cx) + ny * ((ay + by) / 2 - P.cy) < 0) { nx = -nx; ny = -ny; }
        if (ny > -0.75 && !(ny < -0.2 && Math.abs(ey) <= 0.3)) continue;
        const e = ax < bx ? { ax, ay, bx, by } : { ax: bx, ay: by, bx: ax, by: ay };
        e.f = (P.oneWay ? 1 : 0) | (P.soft ? 2 : 0); e.k = ek(ax, ay, bx, by);
        cand.push(e);
      }
    }
    // Each edge's left end, by point and kind; then each edge takes the highest edge that starts where it ends.
    const edges = cand.filter((e) => e.f & 1 || seams.get(e.k) < 2), from = new Map();
    for (const e of edges) { const k = pk(e.ax, e.ay) * 4 + e.f, l = from.get(k); if (l) l.push(e); else from.set(k, [e]); }
    for (const e of edges) {
      const l = from.get(pk(e.bx, e.by) * 4 + e.f);
      if (!l) continue;
      let best = null;
      for (const o of l) if (!o.prev && (!best || o.by < best.by)) best = o;
      if (best) { e.next = best; best.prev = e; }
    }
    yield;
    let chains = 0;
    for (const e of edges) {
      if (e.prev) continue;
      // (its corners: a floor is many tops end to end in a line, and only where the slope changes is a corner)
      const pts = [[e.ax, e.ay]];
      for (let c = e; c; c = c.next) {
        const [px, py] = pts[pts.length - 1], q = pts[pts.length - 2];
        if (q && Math.abs((px - q[0]) * (c.by - py) - (py - q[1]) * (c.bx - px)) < 1e-9) pts[pts.length - 1] = [c.bx, c.by];
        else pts.push([c.bx, c.by]);
      }
      const yAt = chainAt(pts), x0 = pts[0][0], x1 = pts[pts.length - 1][0];
      const range = (a, b) => {
        let lo = Math.min(yAt(a), yAt(b)), hi = Math.max(yAt(a), yAt(b));
        for (const p of pts) if (p[0] > a && p[0] < b) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
        return [lo, hi];
      };
      // The open stretches of the chain, sampled every quarter of a metre.
      let open = NaN;
      for (let x = x0; x < x1 + 0.25; x += 0.25) {
        const mid = x + 0.125, free = mid < x1 && this.ix.clear(mid, yAt(mid) - 0.2, 0.05);
        if (free && Number.isNaN(open)) open = x;
        if (!free && !Number.isNaN(open)) { emit(yAt, range, open, Math.min(x, x1), !!(e.f & 1), !!(e.f & 2), pts); open = NaN; }
      }
      if ((++chains & 15) === 0) yield;
    }
  }

  // Coarse grid for flying bodies. A cell is open when its middle has room all round. A passage too narrow for that
  // (two cavern cells, 3 m, and most of the caverns are joined by those) would cut the map into pockets no flier gets out
  // of: there a cell is tight (gBlock 2), entered at the spot in it with the most central room (gPx, gPy), at a higher
  // cost, and only from the neighbours there is a clear line to (gWays, a bit for each of DIRS).
  *_flightGrid() {
    const C = 1.5, { x0, y0, x1, killY } = this.b;
    this.gC = C; this.gx0 = x0; this.gy0 = y0;
    this.gw = Math.ceil((x1 - x0) / C); this.gh = Math.ceil((killY - y0) / C);
    const n = this.gw * this.gh;
    this.gBlock = new Uint8Array(n); this.gCost = new Float32Array(n); this.gWays = new Uint8Array(n);
    this.gPx = new Float32Array(n); this.gPy = new Float32Array(n);
    for (let j = 0; j < this.gh; j++) {
      for (let i = 0; i < this.gw; i++) {
        const x = x0 + (i + 0.5) * C, y = y0 + (j + 0.5) * C, k = j * this.gw + i;
        this.gPx[k] = x; this.gPy[k] = y;
        // (Nothing flies where nothing may walk: behind the Drift's bulkhead, or far back under the Scour.)
        if (x < this.navX0 || x > this.navX1) { this.gBlock[k] = 1; this.gCost[k] = 1; continue; }
        let blocked = !this.clear(x, y, 1.3) || !!this.inHazard(x, y, 1.6) || (y > killY - 10 && !this.fallSafe(x, y)) || !!this.hurtAt(x, y, 1.2);
        for (const P of this.hazPolys) if (distToPoly(P, x, y) < 2.2) blocked = true;
        this.gBlock[k] = blocked ? 1 : 0;
        this.gCost[k] = this.clear(x, y, 2.2) ? 1 : 1.6;
        if (!blocked && this.inHazard(x, y, 3.5)) this.gCost[k] += 3;
        if (blocked && this._tightSpot(x, y, k, killY)) { this.gBlock[k] = 2; this.gCost[k] = 3; }
      }
      yield;
    }
    for (let k = 0; k < n; k++) {
      if (this.gBlock[k] !== 2) continue;
      for (let d = 0; d < 8; d++) {
        const i = (k % this.gw) + DIRS[d][0], j = ((k / this.gw) | 0) + DIRS[d][1], m = j * this.gw + i;
        if (i < 0 || j < 0 || i >= this.gw || j >= this.gh || this.gBlock[m] === 1) continue;
        if (this.segClear(this.gPx[k], this.gPy[k], this.gPx[m], this.gPy[m], TIGHT_R - 0.1)) { this.gWays[k] |= 1 << d; this.gWays[m] |= 1 << (7 - d); }
      }
      if ((k & 7) === 0) yield;
    }
    this._heap = new Int32Array(n * 8); this._hf = new Float32Array(n * 8);
    this._g = new Float32Array(n); this._from = new Int32Array(n); this._seen = new Int32Array(n); this._shut = new Int32Array(n); this._stamp = 0;
  }
  // The spot nearest the middle of a cell where a flier just fits, taken down as the cell's own; false if there is none.
  _tightSpot(x, y, k, killY) {
    for (const [ox, oy] of TIGHT_AT) {
      const px = x + ox, py = y + oy;
      if (!this.clear(px, py, TIGHT_R) || this.inHazard(px, py, 1.6) || this.hurtAt(px, py, 1.2) || (py > killY - 10 && !this.fallSafe(px, py))) continue;
      if (this.hazPolys.some((P) => distToPoly(P, px, py) < 2.2)) continue;
      this.gPx[k] = px; this.gPy[k] = py;
      return true;
    }
    return false;
  }
  cellOf(x, y) {
    const i = clamp(Math.floor((x - this.gx0) / this.gC), 0, this.gw - 1), j = clamp(Math.floor((y - this.gy0) / this.gC), 0, this.gh - 1);
    return j * this.gw + i;
  }
  cellFree(x, y) {
    if (!(x >= this.gx0 && y >= this.gy0)) return false;
    const i = Math.floor((x - this.gx0) / this.gC), j = Math.floor((y - this.gy0) / this.gC);
    return i < this.gw && j < this.gh && !this.gBlock[j * this.gw + i];
  }
  gridLOS(x1, y1, x2, y2) {
    const len = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(len / (this.gC * 0.5));
    for (let i = 1; i < n; i++) { const t = i / n; if (!this.cellFree(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return false; }
    return true;
  }
  // The cell to start from or make for, for something at (x, y): its own, else the nearest one that is not shut, of
  // those one with a clear line to it if there is any (the nearest may be the other side of a wall).
  nearestFree(x, y) {
    const k = this.cellOf(x, y);
    if (this.gBlock[k] !== 1) return k;
    const ci = k % this.gw, cj = (k / this.gw) | 0;
    let any = -1;
    for (let r = 1; r < 8; r++) {
      let best = -1, bd = Infinity;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= this.gw || j >= this.gh) continue;
        const m = j * this.gw + i;
        if (this.gBlock[m] === 1) continue;
        if (any < 0) any = m;
        const d = Math.hypot(this.gPx[m] - x, this.gPy[m] - y);
        if (d < bd && this.sees(x, y, this.gPx[m], this.gPy[m])) { bd = d; best = m; }
      }
      if (best >= 0) return best;
      if (any >= 0 && r > 2) return any;
    }
    return any < 0 ? k : any;
  }
  // A* over the grid; returns string-pulled [x, y] waypoints (excluding the start). With no way there, the way to the
  // nearest it can get.
  flyPath(sx, sy, tx, ty) {
    const W = this.gw;
    const s = this.nearestFree(sx, sy), t = this.nearestFree(tx, ty);
    const g = this._g, from = this._from, seen = this._seen, shut = this._shut, heap = this._heap, hf = this._hf;
    const stamp = ++this._stamp;
    const ti = t % W, tj = (t / W) | 0;
    let hn = 0;
    const push = (k, f) => {
      if (hn >= heap.length) return;
      let i = hn++;
      while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; heap[i] = heap[p]; hf[i] = hf[p]; i = p; }
      heap[i] = k; hf[i] = f;
    };
    const pop = () => {
      const top = heap[0]; hn--;
      if (hn > 0) {
        const k = heap[hn], f = hf[hn];
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1; let m = -1, mf = f;
          if (l < hn && hf[l] < mf) { m = l; mf = hf[l]; }
          if (r < hn && hf[r] < mf) { m = r; }
          if (m < 0) break;
          heap[i] = heap[m]; hf[i] = hf[m]; i = m;
        }
        heap[i] = k; hf[i] = f;
      }
      return top;
    };
    const h = (k) => { const di = Math.abs((k % W) - ti), dj = Math.abs(((k / W) | 0) - tj); return (Math.max(di, dj) + 0.41 * Math.min(di, dj)) * 1.15; };   // (leans towards the goal: far fewer cells looked at, for a way that is hardly longer)
    seen[s] = stamp; g[s] = 0; from[s] = -1; push(s, h(s));
    let end = s, eh = h(s);
    while (hn > 0) {
      const k = pop();
      if (k === t) { end = t; break; }
      if (shut[k] === stamp) continue;   // (been here, by a shorter way)
      shut[k] = stamp;
      const hk = h(k), gk = g[k];
      if (hk < eh) { eh = hk; end = k; }
      const ki = k % W, kj = (k / W) | 0, tight = this.gBlock[k] === 2, ways = this.gWays[k];
      for (let d = 0; d < 8; d++) {
        const di = DIRS[d][0], dj = DIRS[d][1], i = ki + di, j = kj + dj;
        if (i < 0 || j < 0 || i >= W || j >= this.gh) continue;
        const n = j * W + i;
        if (this.gBlock[n] === 1 || shut[n] === stamp) continue;
        if (tight || this.gBlock[n] === 2) { if (!(ways & (1 << d))) continue; }
        else if (di && dj && (this.gBlock[kj * W + i] || this.gBlock[j * W + ki])) continue;
        const ng = gk + (di && dj ? 1.414 : 1) * this.gCost[n];
        if (seen[n] === stamp && ng >= g[n]) continue;
        seen[n] = stamp; g[n] = ng; from[n] = k;
        push(n, ng + h(n));
      }
    }
    const cells = [];
    for (let k = end; k !== -1; k = from[k]) cells.push(k);
    cells.reverse();
    const pt = (k) => [this.gPx[k], this.gPy[k]];
    if (this.gBlock[s] && !this.gridLOS(sx, sy, ...pt(s))) cells.unshift(s);   // (out to the way first)
    const out = [];
    let ax = sx, ay = sy, i = 0;
    while (i < cells.length - 1) {
      let j = cells.length - 1;
      for (; j > i + 1; j--) { const [px, py] = pt(cells[j]); if (this.gridLOS(ax, ay, px, py)) break; }
      // (Through a tight stretch, as far along as there is a clear line for the body.)
      if (j === i + 1 && this.gBlock[cells[j]] === 2) while (j < cells.length - 1 && j < i + 6 && this.segClear(ax, ay, ...pt(cells[j + 1]), TIGHT_R - 0.1)) j++;
      const p = pt(cells[j]);
      out.push(p); ax = p[0]; ay = p[1]; i = j;
    }
    if (end === t && (this.gridLOS(ax, ay, tx, ty) || this.segClear(ax, ay, tx, ty, FIT_R))) out.push([tx, ty]);
    return out;
  }
}

// A map that changes (the Drift) has a navId for each state it has been in, and every lobby's copy of it is worked
// out apart (two lobbies at the same square have different things standing in it). Its ground can also be dug, and
// each dig that changed rock counts on map.drift.rev: that is the part after the '~'.
const MAP_UID = new WeakMap();
let mapUids = 0;
function keyOf(map) {
  if (!map.navId) return map.id;
  let u = MAP_UID.get(map);
  if (!u) MAP_UID.set(map, u = ++mapUids);
  const rev = map.drift && map.drift.rev;
  return rev ? `${map.navId}#${u}~${rev}` : `${map.navId}#${u}`;
}
const stepOf = (key) => { const i = key.indexOf('~'); return i < 0 ? key : key.slice(0, i); };   // (the key less its digs)

// For a map that changes: what its bots go by now (`ready`: the newest state that has been worked out), the state
// before that (`prev`: graphs made for it serve until the new ones are done), and the job working out the next.
const LIVE = new WeakMap();   // map -> { ready, prev, job, at }
const STALE_MS = 10 * 60 * 1000;   // a changing map nobody has asked after for this long is forgotten (its lobby shut)
// Digging. A step of the Drift is taken up at once, but in a fight the ground may be dug several times a second, and
// each new state costs a MapInfo (about 10 ms) and a graph for every body (about 20 ms each from nothing, a few when
// most of it is taken from the graph before). So a dug state is taken up only DIG_GAP ticks after the one before it
// was, and once the graphs bots asked for of that one are done (or DIG_WAIT ticks have gone, whatever is still
// waiting), and the job working one out is never given up for a newer dig: it finishes, and the newer ground is next.
// Under digging that never stops the bots then go by ground at most a second or two old, and the jobs never stall a
// tick (they run in the usual JOB_BUDGET_MS a tick).
const DIG_GAP = 60, DIG_WAIT = 240;
const digDue = (live, tick) => !(tick - live.at < DIG_GAP) && (!(tick - live.at < DIG_WAIT) || !JOBS.some((j) => j.info === live.ready));

function purge(key) {
  const info = MAPINFO.get(key);
  if (info) { info.dead = true; info.kept = false; }
  MAPINFO.delete(key);
  for (const k of GRAPHS.keys()) if (k.startsWith(key + '|')) GRAPHS.delete(k);
}

function adopt(map, info, tick) {
  let live = LIVE.get(map);
  if (!live) LIVE.set(map, live = { ready: null, prev: null, job: null, at: -Infinity });
  const old = live.ready;
  if (old === info) return;
  live.ready = info; live.at = tick;
  if (!map.navId) return;
  info.kept = true; info.used = performance.now();
  if (old) {
    // One state back is kept (the ground it shares with the new one has not moved, so its graphs are still good
    // there); the one before that goes.
    old.old = true;
    if (live.prev) purge(live.prev.key);
    live.prev = old;
  }
}

// The map as it stands now, worked out on the spot if it has not been.
function mapInfo(game) {
  const key = keyOf(game.map);
  let info = MAPINFO.get(key);
  if (!info) {
    info = new MapInfo(game.map, game.sim); info.key = key;
    runToEnd(info.build());
    MAPINFO.set(key, info);
  }
  adopt(game.map, info, game.sim.tick);
  return info;
}

// The newest worked-out state of the game's map. When the map has moved on since, the new state is worked out as a
// job (a slice a tick) and the one before is returned until that is done: a step of the Drift never stalls a tick.
// A dig is taken up the same way, when it is due (DIG_GAP above).
function liveInfo(game) {
  const map = game.map, live = LIVE.get(map);
  if (!live || !live.ready) return mapInfo(game);
  if (!map.navId) return live.ready;
  const key = keyOf(map), now = performance.now(), tick = game.sim.tick;
  live.ready.used = now;
  if (live.prev) live.prev.used = now;
  if (live.ready.key === key) return live.ready;
  const stepped = stepOf(key) !== stepOf(live.ready.key);
  if (syncJobs()) return stepped || digDue(live, tick) ? mapInfo(game) : live.ready;
  if (live.job) {
    // (A job for ground the window has left is given up; one that is only behind on digs is let finish.)
    if (stepOf(live.job.mapKey) === stepOf(key)) return live.ready;
    live.job.cancelled = true; live.job = null;
  }
  if (!stepped && !digDue(live, tick)) return live.ready;
  const info = new MapInfo(map, game.sim);
  info.key = key;
  const job = {
    key: `map:${key}`, mapKey: key, gen: info.build(), cancelled: false,
    stale: () => job.cancelled,
    finish: () => { if (live.job === job) live.job = null; MAPINFO.set(key, info); adopt(map, info, game.sim.tick); },
  };
  live.job = job;
  JOBS.unshift(job);   // ahead of the graphs waiting to be built: those for the old state are not wanted now
  for (const [k, i] of MAPINFO) if (i.kept && now - i.used > STALE_MS) purge(k);
  return live.ready;
}

// What the bots know about a map is worked out once per map (about 100 ms on the caverns). An arena that will have
// bots does it when the lobby is made, at server start, rather than in the tick its first bot spawns.
export function prepareBotMap(game) { mapInfo(game); }
// A map that changes has moved on: what was worked out for the state it has left is dropped. (Not at once when bots
// are still going by it: they keep it until the new state has been worked out, see liveInfo.)
export function forgetBotMap(key) {
  for (const [k, info] of [...MAPINFO]) if ((k === key || k.startsWith(key + '#')) && !info.kept) purge(k);
}

// ================================================================================================================
// calibration
// ================================================================================================================

const CAPS = new Map();
const BODY_ENTS = new Map();   // body id -> how many entities the body part itself spawns

// Jump techniques. Both are also what calibration measures, so the envelope is what execution gets.
//   multi: hold jump to the apex, let go, press again for the air jump (jump jets, a second hop; without
//          an air jump the second press does nothing, or kicks off a wall the walker is touching)
//   pogo:  hold jump through every landing and slam (down) from each apex; the slam's rebound launches the ball
//   hold:  hold jump through every landing, no slam
// Calibration tries all three per loadout and keeps whichever climbs highest.
function jumpButtons(style, t, vy, st, needMore) {
  if (style === 'hold') return needMore || t < 3 ? BTN.JUMP : 0;
  if (style === 'pogo') {
    let b = needMore || t < 3 ? BTN.JUMP : 0;
    if (needMore && t > 8 && vy > -1.5) b |= BTN.DOWN;
    return b;
  }
  let b = needMore ? BTN.UP : 0;
  if (st.ph === 0) { b |= BTN.JUMP | BTN.UP; if (t > 3 && vy > -2) { st.ph = 1; st.t1 = t; } }
  else if (st.ph === 1) { if (t - st.t1 >= 2 && needMore) { st.ph = 2; st.t2 = t; b |= BTN.JUMP; } }
  else if (st.ph === 2) { b |= BTN.JUMP; if (t - st.t2 > 3 && vy > -2) st.ph = 3; }
  return b;
}

function calibSim() {
  const rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
  const map = { id: 'calibration', bounds: { x0: -400, y0: -300, x1: 400, y1: 100, killY: 400 }, solids: [rect(-400, 0, 0, 10)] };
  const sim = new Sim({ map });
  sim.onKill = () => {};
  return sim;
}

// How many entities the body part spawns (they come first in mech.ents) and how far it reaches sideways.
function bodyShape(bodyId) {
  let r = BODY_ENTS.get(bodyId);
  if (!r) {
    r = { n: 1, halfW: 0.6 };
    try {
      const m = new Mech(calibSim(), 1, { body: bodyId, material: 'steel', module: 'none', weapons: ['none', 'none'] }, -50, -2);
      r.n = m.ents.length;
      const cx = m.x;
      let w = 0.3;
      for (const ent of m.ents) {
        const p = ent.body.getPosition(), a = ent.body.getAngle(), c = Math.cos(a), sn = Math.sin(a);
        for (const sh of ent.kind.shapes) {
          if (sh.t === 'circle') w = Math.max(w, Math.abs(p.x + (sh.x || 0) * c - (sh.y || 0) * sn - cx) + sh.r);
          else for (const [px, py] of sh.pts) w = Math.max(w, Math.abs(p.x + px * c - py * sn - cx));
        }
      }
      r.halfW = w;
    } catch { /* keep defaults */ }
    BODY_ENTS.set(bodyId, r);
  }
  return r;
}

// Calibration and graph building run as jobs, a slice per tick (JOB_BUDGET_MS), so a bot spawning with a
// new loadout never stalls the server; until its job is done the bot borrows the nearest known capability.
const JOBS = [];
const JOB_BUDGET_MS = 1;
// What the budget is measured with. How far a job gets in a tick then depends on how busy the machine is, so a test that
// must come out the same every time puts a clock of its own here (_internals.setJobClock; no argument: the real one).
const wallClock = () => performance.now();
let jobClock = wallClock;
const setJobClock = (fn = wallClock) => { jobClock = fn; };
let pumpedSim = null, pumpedTick = -1;

function pumpJobs(sim) {
  if (pumpedSim === sim && pumpedTick === sim.tick) return;
  pumpedSim = sim; pumpedTick = sim.tick;
  const t0 = jobClock();
  while (JOBS.length && jobClock() - t0 < JOB_BUDGET_MS) {
    const job = JOBS[0];
    if (job.stale && job.stale()) { JOBS.shift(); continue; }   // (nobody wants it any more: a graph of ground that has gone)
    let done = true;
    try { done = job.gen.next().done; } catch (err) { logOnce(`job:${job.key}`, `bots: ${job.key} failed:`, err && err.message); }
    if (done) { JOBS.shift(); job.finish(); }
  }
}
function runToEnd(gen) { while (!gen.next().done); }

function capKey(mech) {
  const lo = mech.loadout, meta = (PARTS[lo.body] && PARTS[lo.body].meta) || {};
  // Bodies that move on energy also depend on what the reactor lets them draw.
  const powered = meta.power || meta.energy ? `|${lo.reactor || ''}` : '';
  // Body mods change how it drives and hops (Hydraulics, Bigger Wheels...): measured separately.
  const mods = lo.mods && lo.mods.body && lo.mods.body.length ? `|${[...lo.mods.body].sort().join('+')}` : '';
  // Mass in steps of 4%: a step of 12% put a walker with a cannon (jumps 4.7 m) and one with a sword (5.0 m) under
  // one measurement, and whichever was measured second planned with the other's jump.
  return `${lo.body}|${lo.material}|${Math.round(Math.log(mech.mass()) / Math.log(1.04))}${powered}${mods}`;
}

function newCap(mech, key) {
  const lo = mech.loadout, meta = (PARTS[lo.body] && PARTS[lo.body].meta) || {};
  const cap = {
    key, body: lo.body, floats: !!meta.floats, thrust: false, vRun: 6, H: 2.5, Hstand: 2.5, coreOff: 0.6, style: 'multi',
    h1: 2.5, noAir: false, wallKick: resolveId(meta, { walker: 1 }) === 'walker', jumpEnergy: 0, nBody: bodyShape(lo.body).n, halfW: bodyShape(lo.body).halfW, reach: new Float32Array(61).fill(1.5), provisional: false,
  };
  cap.reachAt = (r) => cap.reach[clamp(Math.round(r * 2) + 30, 0, 60)];
  return cap;
}

// The capability of this mech's body with its actual weight. sync: measure now (tests, tools).
function calibrate(mech, sync = true) {
  const key = capKey(mech);
  let cap = CAPS.get(key);
  if (cap) return cap;
  const job = JOBS.find((j) => j.key === key);
  if (!sync && job) return job.provisional;
  cap = newCap(mech, key);
  const lo = mech.loadout, tags = (PARTS[lo.body] && PARTS[lo.body].meta.tags) || [];
  const gen = calibrateGen({ ...lo, weapons: [...lo.weapons] }, cap, tags);
  const finish = () => { CAPS.set(key, cap); if (DEBUG) console.log('calibrated', key, JSON.stringify({ ...lo, power: undefined }), 'thrust', cap.thrust, 'vRun', cap.vRun.toFixed(1), 'H', cap.H.toFixed(1)); };
  if (sync) { try { runToEnd(gen); } catch (err) { logOnce(`cal:${key}`, `bots: calibrating ${key} failed:`, err && err.message); } finish(); return cap; }
  // Meanwhile: the same body at the nearest weight we know, or cautious defaults.
  let near = null, nd = Infinity;
  const bucket = +key.split('|')[2];
  for (const c of CAPS.values()) {
    if (c.body !== lo.body) continue;
    const d = Math.abs(+c.key.split('|')[2] - bucket) + (c.key.split('|')[1] === lo.material ? 0 : 0.5);
    if (d < nd) { nd = d; near = c; }
  }
  const provisional = near ? { ...near, provisional: true, nBody: cap.nBody } : { ...newCap(mech, key), provisional: true };
  if (!near && provisional.floats) provisional.vRun = 10;
  if (!near && tags.includes('flying')) provisional.thrust = true;
  provisional.reachAt = (r) => provisional.reach[clamp(Math.round(r * 2) + 30, 0, 60)];
  JOBS.push({ key, gen, finish, provisional });
  return provisional;
}

function* calibrateGen(loadout, cap, tags) {
  if (cap.floats) { cap.vRun = yield* measureRun(loadout, cap, true); return; }
  if (tags.includes('flying')) yield* measureThrust(loadout, cap);
  if (cap.thrust) { cap.vRun = yield* measureRun(loadout, cap, true); return; }
  yield* measureGround(loadout, cap);
}

// Calibration holds BRAKE throughout: a bot carries its sword braked while travelling (and BRAKE moves no other
// body). Not on a rover with no blade, where the key steadies the guns and hits the brakes.
const calibKeys = (lo) => (PARTS[lo.body] && rootOf(lo.body) === 'rover' && !lo.weapons.some((id) => PARTS[id] && (PARTS[id].meta.class || 'melee') === 'melee') ? 0 : BTN.BRAKE);
function* spawnCalib(sim, loadout, x) {
  const mech = new Mech(sim, 1, loadout, x, -2.5);
  mech.input = { buttons: calibKeys(loadout), aimX: -1, aimY: -0.35 };
  for (let i = 0; i < 40; i++) { sim.step(); if ((i & 3) === 3) yield; }
  return mech;
}

function* measureRun(loadout, cap, fly) {
  const sim = calibSim(), mech = yield* spawnCalib(sim, loadout, -200);
  if (!fly) cap.coreOff = clamp(-mech.y, 0.2, 3);
  mech.input = { buttons: calibKeys(loadout) | BTN.RIGHT | (fly && !cap.floats ? BTN.UP : 0), aimX: -1, aimY: -0.35 };
  let vs = 0, n = 0;
  for (let i = 0; i < 90; i++) {
    sim.step();
    if (i >= 65) { vs += mech.core.body.getLinearVelocity().x; n++; }
    if ((i & 3) === 3) yield;
  }
  return Math.max(1, vs / n);
}

function* measureThrust(loadout, cap) {
  const sim = calibSim(), mech = yield* spawnCalib(sim, loadout, -200);
  const y0 = mech.y;
  mech.input = { buttons: calibKeys(loadout) | BTN.UP, aimX: -1, aimY: -0.35 };
  let minY = y0;
  for (let i = 0; i < 60; i++) { sim.step(); minY = Math.min(minY, mech.y); if ((i & 3) === 3) yield; }
  cap.thrust = y0 - minY > 2;
}

function* jumpTrial(loadout, style, run) {
  const sim = calibSim();
  const mech = yield* spawnCalib(sim, loadout, run ? -34 : -200);
  if (run) {
    for (let i = 0; i < 160 && mech.x < -5; i++) {
      mech.input = { buttons: calibKeys(loadout) | BTN.RIGHT, aimX: -1, aimY: -0.35 };
      sim.step();
      if ((i & 3) === 3) yield;
      if (i > 60 && mech.x > -12) break;
    }
  }
  const e0 = mech.energy, tx = mech.x, ty = mech.y;
  const st = { ph: 0 }, traj = [];
  let best = 0, first = 0;
  for (let t = 0; t < (style === 'multi' ? 200 : 160); t++) {
    const vy = mech.core.body.getLinearVelocity().y;
    mech.input = { buttons: calibKeys(loadout) | (run ? BTN.RIGHT : 0) | jumpButtons(style, t, vy, st, true), aimX: -1, aimY: -0.35 };
    sim.step();
    if ((t & 3) === 3) yield;
    const h = ty - mech.y;
    best = Math.max(best, h);
    if (st.ph === 0) first = best;   // height of the first hop alone (before any air jump)
    traj.push([mech.x - tx, h]);
    if (run ? h < -25 : style === 'multi' && t > 20 && h < 0.3 && vy >= 0) break;
  }
  return { best, first: style === 'multi' ? first : best, traj, energy: Math.max(0, e0 - mech.energy) };
}

// Can it steer in the air? (A rover off its wheels only tilts.) Hop on the spot, hold RIGHT, see if it drifts.
function* measureAir(loadout) {
  const sim = calibSim(), mech = yield* spawnCalib(sim, loadout, -200);
  let x6 = mech.x;
  for (let t = 0; t < 34; t++) {
    mech.input = { buttons: calibKeys(loadout) | (t < 5 ? BTN.JUMP : BTN.RIGHT), aimX: -1, aimY: -0.35 };
    sim.step();
    if (t === 5) x6 = mech.x;
    if ((t & 3) === 3) yield;
  }
  return mech.x - x6 > 0.8;
}

function* measureGround(loadout, cap) {
  cap.vRun = yield* measureRun(loadout, cap, false);
  let best = null;
  for (const style of ['multi', 'pogo', 'hold']) {
    const r = yield* jumpTrial(loadout, style, false);
    if (!best || r.best > best.best + 0.5) { best = r; best.style = style; }
  }
  cap.style = best.style;
  cap.Hstand = best.best;
  cap.h1 = Math.max(0.5, best.first);
  cap.noAir = !(yield* measureAir(loadout));
  cap.jumpEnergy = best.energy;
  const run = yield* jumpTrial(loadout, cap.style, true);
  cap.H = Math.max(cap.Hstand, ...run.traj.map((p) => p[1]));
  for (let i = 0; i <= 60; i++) {
    const r = (i - 30) * 0.5;
    let far = 0;
    for (const [dx, h] of run.traj) if (h >= r && dx > far) far = dx;
    cap.reach[i] = far;
  }
  // A body that cannot steer in the air flies its running hops by these (see hopLands).
  if (cap.noAir) {
    cap.prof = yield* hopProfile(loadout, 4);
    const meta = (PARTS[loadout.body] && PARTS[loadout.body].meta) || {};
    const hydro = loadout.mods && loadout.mods.body && loadout.mods.body.includes('hydraulics') && (meta.mods || []).some((m) => m.id === 'hydraulics');
    if (hydro) cap.profH = yield* hopProfile(loadout, HYDRO_HOLD);
  }
}

// The rise of the core, tick by tick, of a hop taken at full speed after `hold` ticks of jump (Hydraulics hop on
// the release, harder the longer it was held): prof[t] is t ticks after the tick the hop is pressed (or let go),
// measured up to the top and continued as a free fall. Null if it never left the ground.
const HYDRO_HOLD = 32;
function* hopProfile(loadout, hold) {
  const sim = calibSim(), mech = yield* spawnCalib(sim, loadout, -40);
  for (let i = 0; i < 160 && mech.x < -18; i++) {
    mech.input = { buttons: calibKeys(loadout) | BTN.RIGHT, aimX: -1, aimY: -0.35 };
    sim.step();
    if ((i & 3) === 3) yield;
  }
  const prof = [0];
  let y0 = mech.y, hopT = -1;
  for (let t = 0; t < 160; t++) {
    mech.input = { buttons: calibKeys(loadout) | BTN.RIGHT | (t < hold ? BTN.JUMP : 0), aimX: -1, aimY: -0.35 };
    const before = mech.y;
    sim.step();
    if ((t & 3) === 3) yield;
    if (hopT < 0) {
      if (mech.core.body.getLinearVelocity().y > -4) continue;
      hopT = t; y0 = before;
    }
    const h = y0 - mech.y;
    if (h < prof[prof.length - 1]) break;
    prof.push(h);
  }
  if (hopT < 0 || prof.length < 4) return null;
  const top = prof[prof.length - 1];
  for (let k = 1; k < 90; k++) prof.push(top - 0.5 * G * (k / 60) * (k / 60));
  return Float32Array.from(prof);
}

// Would a hop taken now, feet at feet0 and x0 moving at vx, come down on `seg` without clipping anything on the
// way? The body is two wheels (balls at its ends) under a chassis ball; each wheel starts on the ground under it
// (a slope tilts the body) and the tilt evens out as it flies. Ticks to touchdown, or 0.
// (`near`: nearSolids() around the flight, or the MapInfo itself.)
const HOP_V0 = 2.5, HOP_DV = 0.5;   // run-up speeds a hop is planned for (m/s): the slowest, the step
const SCALE_WALL = 4, SCALE_HOLD = 12, SCALE_TICKS = 100, SCALE_WAIT = 45;   // a rover climbing out of a hole (BotBrain._tryScale)
const HOP_LAND = 0.3;   // the centre must come down this far in from the lip, or it hangs on it and falls back
const HOP_SAG = 0.25;   // airborne, the springs let the wheels down and the body pitches: keep this much spare
function hopLands(near, cap, x0, feet0, vx, seg, prof, land = HOP_LAND) {
  const hw = cap.halfW || 0.6, rr = clamp(hw * 0.4, 0.3, 0.66), wx = Math.max(0, hw - rr), top = cap.coreOff || 0.6;
  const wheel0 = (x) => { const g = near.groundBelow(x, feet0 - 0.9); return g && Math.abs(g.top - feet0) < 0.9 ? g.top - feet0 : 0; };
  const offL = wheel0(x0 - wx), offR = wheel0(x0 + wx);
  let prev = feet0;
  for (let t = 1; t < prof.length; t++) {
    const cx = x0 + vx * t / 60, f = feet0 - prof[t], down = f > prev, sag = HOP_SAG * Math.min(1, t / 8);
    prev = f;
    if (down && cx > seg.x0 + land && cx < seg.x1 - land) {
      const sy = seg.yAt(cx);
      if (f + sag >= sy - 0.05) return f < sy + 0.6 ? t : 0;
    }
    const k = Math.max(0, 1 - t / 30), wy = f - rr + sag;
    if (!near.clear(cx - wx, wy + offL * k, rr - 0.04) || !near.clear(cx + wx, wy + offR * k, rr - 0.04) || !near.clear(cx, f - top, 0.3)) return 0;
    if (down && f > feet0 + 8) return 0;
  }
  return 0;
}

// The map's solids inside a box, with the two MapInfo queries hopLands uses: planning a hop tries hundreds.
function nearSolids(info, x0, y0, x1, y1) {
  const polys = info.polys.filter((P) => P.x1 > x0 && P.x0 < x1 && P.y1 > y0 && P.y0 < y1);
  return {
    groundBelow: (x, y) => info.groundBelow(x, y),
    clear(x, y, r) {
      for (const P of polys) {
        if (x < P.x0 - r || x > P.x1 + r || y < P.y0 - r || y > P.y1 + r) continue;
        if (distToPoly(P, x, y) < r) return false;
      }
      return true;
    },
  };
}

// ================================================================================================================
// NavGraph
// ================================================================================================================

const GRAPHS = new Map();
// Every body at every weight on every map has a graph of its own (about 0.2 MB), and the builds the bots come up with
// never quite run out. Past this many, the ones longest out of use go (trimGraphs); one that is wanted again is built
// again, a slice a tick like any other. What a bot has gone by in the last GRAPH_IDLE_MS is never dropped.
const GRAPHS_MAX = 160, GRAPH_IDLE_MS = 60 * 1000;
function trimGraphs(max = GRAPHS_MAX, now = performance.now()) {
  if (GRAPHS.size <= max) return;
  const idle = [...GRAPHS].filter(([, g]) => now - g.used > GRAPH_IDLE_MS).sort((a, b) => a[1].used - b[1].used);
  for (const [k] of idle.slice(0, GRAPHS.size - max)) GRAPHS.delete(k);
}
// (THRU: down through a one-way deck, by holding down. A jump up through one is a JUMP marked `thru`.)
const WALK = 0, JUMP = 1, DROP = 2, RIDE = 3, THRU = 4;
const ESCAPE_PACE = 2.5;   // metres of route a second a bot can count on, hops and all, when it has to get out
const THRU_MAX = 14;   // metres: the longest fall a bot lets itself in for through a deck

class NavGraph {
  // Nothing is placed here: placing the nodes (clearance checks along every platform, takeoff spots for every pair
  // of them) is part of the time-sliced build. Done in the constructor, it stalled the whole tick for tens of ms on
  // the cavern maps every time a bot spawned with a build of a new weight.
  // from: a graph of the same body for an earlier state of the same window (the Drift, before a dig), to take what
  // still holds from (_reuse).
  constructor(info, cap, from = null) {
    this.info = info; this.cap = cap; this.from = from;
    this.nodes = []; this.N = 0; this.margin = 0;
  }

  // After a dig most of the window is as it was, and so is most of the graph: what a node's moves onto a surface come
  // to depends only on the ground between the node and that surface's far end, and on the two being where they were.
  // So with a graph of the state before (this.from), a node that is where one of its nodes was takes that node's
  // moves onto every surface that is as it was, has the same nodes, and lies clear of what changed with the node;
  // the rest is worked out afresh. The result is the graph a build from nothing would give (test/driftbots.test.js).
  // Null when there is nothing to take (no graph before, another window, too much changed).
  *_reuse() {
    const old = this.from, info = this.info;
    this.from = null;   // (not kept: it would hold every state before it)
    if (!old || !old.N || !info.drift || !old.info.src || old.info.map !== info.map) return null;
    const a = old.info, b = info;
    if (a.b.x0 !== b.b.x0 || a.b.x1 !== b.b.x1 || a.b.killY !== b.b.killY || a.navX0 !== b.navX0 || a.navX1 !== b.navX1) return null;
    const same = (p, q, eq) => p.length === q.length && p.every((v, i) => eq(v, q[i]));
    if (!same(a.liquids, b.liquids, (p, q) => p === q) || !same(a.hurts, b.hurts, (p, q) => p === q)) return null;
    if (!same(a.lifts, b.lifts, (p, q) => p.x === q.x && p.y === q.y && p.dy === q.dy && p.w === q.w && p.phase === q.phase && p.hw === q.hw && p.top === q.top)) return null;
    // What changed: the x-range of every solid in one state and not the other, and round every hazard that moved.
    const zone = [], had = new Set(a.src), has = new Set(b.src);
    for (const s of b.src) if (!had.has(s)) { const P = toPoly(s); zone.push([P.x0, P.x1]); }
    for (const s of a.src) if (!has.has(s)) { const P = toPoly(s); zone.push([P.x0, P.x1]); }
    const hk = (h) => `${h.x},${h.y},${h.r}`, ha = new Set(a.hazards.map(hk)), hb = new Set(b.hazards.map(hk));
    for (const h of a.hazards.concat(b.hazards)) if (!ha.has(hk(h)) || !hb.has(hk(h))) zone.push([h.x - h.r - 1.2, h.x + h.r + 1.2]);
    yield;
    zone.sort((p, q) => p[0] - q[0]);
    const Z = [];
    for (const [x0, x1] of zone) { const l = Z[Z.length - 1]; if (l && x0 <= l[1] + 1) l[1] = Math.max(l[1], x1); else Z.push([x0, x1]); }
    let width = 0;
    for (const [x0, x1] of Z) width += x1 - x0;
    if (width > (b.navX1 - b.navX0) * 0.5) return null;
    const touches = (x0, x1) => { for (const z of Z) if (z[0] < x1 + 0.5 && z[1] > x0 - 0.5) return true; return false; };
    // The old nodes by surface and spot; a new node is the old one where its surface is the same and it stands there.
    // (Two surfaces just alike would make that ambiguous: then nothing is taken.)
    const twice = (segs) => new Set(segs.map((s) => s.sig)).size !== segs.length;
    if (twice(a.segs.concat(a.liftSegs)) || twice(b.segs.concat(b.liftSegs))) return null;
    const was = new Map(), segOf = new Map(), oldOn = new Map();
    for (const n of old.nodes) { was.set(`${n.seg.sig}@${n.x}`, n); segOf.set(n.seg.sig, n.seg); oldOn.set(n.seg.sig, (oldOn.get(n.seg.sig) || 0) + 1); }
    const of = new Array(this.N).fill(null), to = new Array(old.N).fill(null), newOn = new Map(), bad = new Set();
    for (const n of this.nodes) {
      const o = was.get(`${n.seg.sig}@${n.x}`);
      newOn.set(n.seg, (newOn.get(n.seg) || 0) + 1);
      if (o) { of[n.i] = o; to[o.i] = n; } else bad.add(n.seg);
    }
    yield;
    // A surface is as it was if it is the same and has the same nodes on it, all of them where they were.
    const kept = new Set();
    for (const [seg, c] of newOn) if (!bad.has(seg) && segOf.has(seg.sig) && oldOn.get(seg.sig) === c) kept.add(seg);
    return { of, to, clean: (seg, x) => kept.has(seg) && !touches(Math.min(x, seg.x0), Math.max(x, seg.x1)) };
  }

  *_place() {
    const { info, cap } = this;
    const nodes = [];
    const add = (seg, x) => {
      x = clamp(x, seg.x0 + 0.5, seg.x1 - 0.5);
      const y = seg.yAt(x);
      if (!info.clear(x, y - 0.7, 0.45) || !info.clear(x, y - 1.5, 0.45)) return;
      if (info.liquids.length && info.liquidAt(x, y - 0.3, 0.3)) return;
      // A lift node must stay clear for the whole ride, or the rider is crushed under a ledge at the top.
      if (seg.lift) {
        const L = seg.lift, top = L.y - Math.abs(L.dy) + L.top;
        for (let h = top; h < y; h += 0.5) if (!info.clear(x, h - 0.9, 0.6) || !info.clear(x, h - 1.6, 0.6)) return;
      }
      for (const n of nodes) if (n.seg === seg && Math.abs(n.x - x) < 0.9) return;
      nodes.push({ i: 0, x, y, seg, out: [] });
    };
    const segs = info.segs.concat(info.liftSegs);
    for (const seg of segs) {
      const len = seg.x1 - seg.x0, k = Math.max(1, Math.ceil((len - 1) / 2.5));
      for (let i = 0; i <= k; i++) add(seg, seg.x0 + 0.5 + ((len - 1) * i) / k);
      yield;
    }
    // Takeoff spots just outside the ends of every platform above.
    let pairs = 0;
    for (const up of segs) {
      for (const seg of segs) {
        if ((++pairs & 15) === 0) yield;
        if (seg === up) continue;
        if (seg.x1 < up.x0 - 1.7 || seg.x0 > up.x1 + 1.7) continue;
        // (A one-way deck is jumped up through as well: a spot right under its middle.)
        for (const x of up.oneWay ? [up.x0 - 1.2, up.x1 + 1.2, (up.x0 + up.x1) / 2] : [up.x0 - 1.2, up.x1 + 1.2]) {
          if (x < seg.x0 + 0.5 || x > seg.x1 - 0.5) continue;
          const rise = seg.yAt(x) - up.yAt(clamp(x, up.x0, up.x1));
          if (rise > 0.5 && rise < cap.H + 1) add(seg, x);
        }
      }
      yield;
    }
    // Keep away from ends that drop into a kill zone; momentum bodies need more room.
    const margin = 1.6 + cap.vRun * 0.12;
    this.margin = margin;
    this.nodes = nodes.filter((n) => !((n.seg.lethal0 && n.x - n.seg.x0 < margin) || (n.seg.lethal1 && n.seg.x1 - n.x < margin)));
    this.nodes.forEach((n, i) => { n.i = i; });
    this.N = this.nodes.length;
    this._dist = new Float32Array(this.N); this._prev = new Int32Array(this.N); this._done = new Uint8Array(this.N);
  }

  *build() {
    yield* this._place();
    const reuse = yield* this._reuse();
    const { info, cap } = this, nodes = this.nodes, r = 0.45;
    const H = cap.H - 0.15, Hs = cap.Hstand - 0.15;   // tiers are 4.5 m apart and a single jump is about 4.9: little to spare
    // The Drift: a hop onto a rung or a ledge barely wider than the body costs a little more than one onto a floor,
    // so a route keeps to the road and the halls where it can and a ladder is not everybody's first choice. (A ledge of
    // two cells is 3 m; one of three is 4.5, or 3.75 with a corner rounded off, and is no rung.)
    const narrow = (seg) => info.drift && seg.x1 - seg.x0 < 3.5;
    // ...and a leap past a rung to the one above it costs more than taking them one at a time (it lands on the first).
    const tall = (rise) => (info.drift ? Math.max(0, rise - 5) * 2 : 0);
    // A walk keeps clear along the ground. Along one surface of the Drift that is from corner to corner: straight from
    // one node to the next, it would cut through a hump between them (a ridge left between two craters).
    const walkClear = (a, b) => {
      const pts = a.seg === b.seg && a.seg.pts, x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
      if (!pts || !pts.some((p) => p[0] > x0 && p[0] < x1)) return info.segClear(a.x, a.y - 0.7, b.x, b.y - 0.7, r);
      let px = x0, py = a.seg.yAt(x0) - 0.7;
      for (const p of pts) {
        if (p[0] <= x0 || p[0] >= x1) continue;
        if (!info.segClear(px, py, p[0], p[1] - 0.7, r)) return false;
        px = p[0]; py = p[1] - 0.7;
      }
      return info.segClear(px, py, x1, a.seg.yAt(x1) - 0.7, r);
    };
    // (The nodes by surface, in order, for a node that has only the surfaces that changed to look at.)
    const groups = new Map();
    if (reuse) for (const n of nodes) { const l = groups.get(n.seg); if (l) l.push(n); else groups.set(n.seg, [n]); }
    for (const a of nodes) {
      // Walks are checked as found; jumps and drops are collected per landing surface, cheapest first, and
      // only the first one whose flight path is clear is kept (clearance tests are the expensive part).
      const perSeg = new Map(), down = a.seg.oneWay && !a.seg.lift ? this._thru(a, r) : null;
      // A node that was there before takes its moves onto the surfaces that are as they were. (The way down through a
      // deck is cheap and worked out again whatever; it can stand in for a move onto its surface, so the surface it
      // lands on, and the one it landed on before, are worked out again too.)
      const was = reuse && reuse.of[a.i], wasDown = was && was.out.find((e) => e.type === THRU);
      const drop0 = wasDown && reuse.to[wasDown.to], keep = was && ((seg) => seg !== (down && nodes[down.to].seg) && seg !== (drop0 && drop0.seg) && reuse.clean(seg, a.x));
      let scan = nodes, scanned = 0;
      if (was) {
        for (const e of was.out) {
          const b = e.type !== THRU && reuse.to[e.to];
          if (b && keep(b.seg)) a.out.push({ ...e, to: b.i });
        }
        scan = [];
        for (const [seg, l] of groups) if (seg.x0 < a.x + 25 && seg.x1 > a.x - 25 && !keep(seg)) for (const n of l) scan.push(n);
      }
      for (const b of scan) {
        if ((++scanned & 63) === 0) yield;
        if (a === b) continue;
        const dx = Math.abs(b.x - a.x), rise = a.y - b.y;
        if (a.seg.lift && a.seg.lift === b.seg.lift) {
          // Same lift: ride between neighbouring levels, standing still.
          if (dx < 0.3 && Math.abs(a.seg.level - b.seg.level) === 1) a.out.push({ to: b.i, type: RIDE, cost: Math.abs(rise) + 3 });
          continue;
        }
        if (dx > 24 || rise > H + 1.2) continue;
        // (Onto a lift from beside it: whoever waits for one right under it is squashed when it comes.)
        if (b.seg.lift && !a.seg.lift && a.y > b.y && Math.abs(a.x - b.seg.lift.x) < b.seg.lift.hw + 0.6) continue;
        if (dx <= 3.2 && Math.abs(rise) <= 1.4 && (a.seg === b.seg || Math.hypot(dx, rise) < 2.2)) {
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const g = info.groundBelow(mx, my - 0.6);
          if (g && g.top - my < 0.9 && !g.hazard && walkClear(a, b)) {
            a.out.push({ to: b.i, type: WALK, cost: Math.hypot(dx, rise) * (a.seg.soft || b.seg.soft ? 1.7 : 1) });
            continue;
          }
        }
        if (a.seg === b.seg) continue;
        let c;
        if (rise > 0.4) {
          const under = b.seg.x0 - 0.6 <= a.x && a.x <= b.seg.x1 + 0.6;
          if (under) {
            // Under a one-way deck: straight up through it. (Anything else overhead is a roof.)
            // (A body that cannot steer in the air hops on the spot, and comes down where it went up.)
            if (!b.seg.oneWay || dx > (cap.noAir ? 1.5 : 2.5) || rise > (cap.noAir ? Hs - 0.3 : H)) continue;
            if (cap.noAir && (a.x < b.seg.x0 + 0.9 || a.x > b.seg.x1 - 0.9)) continue;
            const boost = rise > Math.max(cap.baseHs, cap.baseH) - 0.15;
            c = { b, type: JUMP, thru: true, cost: dx + rise * 1.6 + 3 + (boost ? 6 : 0) + (narrow(b.seg) ? 2 : 0) + tall(rise), boost, path: [a.x, a.y - 0.7, a.x, b.y - 1.3, b.x, b.y - 0.7] };
            let list = perSeg.get(b.seg);
            if (!list) perSeg.set(b.seg, list = []);
            list.push(c);
            continue;
          }
          const edgeX = a.x < b.seg.x0 ? b.seg.x0 : b.seg.x1;
          const gap = Math.abs(edgeX - a.x);
          // A walker that meets the side of the landing tier kicks off it (a wall jump) and comes down on top:
          // a running jump only has to reach the tier's edge, not clear it.
          const kick = cap.wallKick && rise <= H + 1.2 && gap <= 6 && cap.reachAt(Math.max(0, rise - 1.5)) * 0.65 >= gap + 0.6;
          const ok = (gap <= 2.6 && rise <= Hs) || (rise <= H && gap <= 8 && cap.reachAt(rise + 0.6) * 0.65 >= gap + 0.6) || kick;
          if (!ok) continue;
          const topY = b.y - 1.3;
          const boost = !kick && rise > (gap <= 2.6 ? Math.max(cap.baseHs, cap.baseH) : cap.baseH) - 0.15;
          c = { b, type: JUMP, cost: dx + rise * 1.6 + 3 + (boost ? 6 : 0) + (narrow(b.seg) ? 2 : 0) + tall(rise), boost, path: [a.x, a.y - 0.7, a.x, topY, edgeX, topY, b.x, b.y - 0.7] };
        } else {
          const edgeX = a.x < b.x ? Math.max(a.x, b.seg.x0) : Math.min(a.x, b.seg.x1);
          const gap = Math.abs(edgeX - a.x);
          const drop = -rise;
          if (gap > Math.min(10, cap.reachAt(-drop - 0.3) * 0.65)) continue;
          const leaveX = a.x < b.x ? a.seg.x1 : a.seg.x0;
          if (Math.abs(leaveX - a.x) > Math.max(2.6, this.margin + 0.4) && gap > 0.6) continue;
          // A hop over a kill zone needs margin; a plain walk-off over one is never planned.
          const midX = (a.x + b.x) / 2, midY = Math.min(a.y, b.y) - 1.4;
          const overPit = !info.fallSafe(midX, a.y - 0.5);
          if (overPit && gap > cap.reachAt(-drop - 0.3) * 0.55) continue;
          c = { b, type: drop > 1.5 && gap < 2.5 && !overPit ? DROP : JUMP, cost: dx + 2 + Math.max(0, drop) * 0.25 + (overPit ? 6 : 0), path: [a.x, a.y - 0.7, midX, midY, b.x, b.y - 0.7] };
        }
        let list = perSeg.get(b.seg);
        if (!list) perSeg.set(b.seg, list = []);
        list.push(c);
      }
      for (const list of perSeg.values()) {
        list.sort((p, q) => p.cost - q.cost);
        for (let k = 0; k < list.length && k < 6; k++) {
          const c = list[k], p = c.path;
          let clear = true;
          for (let s = 0; s + 3 < p.length && clear; s += 2) {
            // (On the way down a one-way deck is a floor like any other; the last leg of a hop up comes down on its own.)
            clear = info.segClear(p[s], p[s + 1], p[s + 2], p[s + 3], r, 0.5, p[s + 3] > p[s + 1] + 0.65);
            // ...and out of the column a lift sweeps, unless the move is onto or off that lift.
            for (const L of info.lifts) {
              if (!clear || a.seg.lift === L || c.b.seg.lift === L) continue;
              const x0 = L.x - L.hw - 0.6, x1 = L.x + L.hw + 0.6, y0 = L.y - Math.abs(L.dy) + L.top - 1.2, y1 = L.y + Math.abs(L.dy) + 0.8;
              for (let q = 0; q <= 8 && clear; q++) {
                const x = p[s] + (p[s + 2] - p[s]) * q / 8, y = p[s + 1] + (p[s + 3] - p[s + 1]) * q / 8;
                if (x > x0 && x < x1 && y > y0 && y < y1) clear = false;
              }
            }
          }
          if (clear) { a.out.push(c.thru ? { to: c.b.i, type: c.type, cost: c.cost, boost: !!c.boost, thru: true } : { to: c.b.i, type: c.type, cost: c.cost, boost: !!c.boost }); break; }
        }
        yield;
      }
      if (down) {
        const at = a.out.findIndex((o) => o.to === down.to);
        if (at < 0) a.out.push(down); else if (a.out[at].cost > down.cost) a.out[at] = down;
      }
      yield;   // one node at a time: a node's jumps and drops each test clearance along a whole flight path
    }
  }

  // Standing on a one-way deck: down through it (hold down) onto whatever is right below. The edge, or null.
  _thru(a, r) {
    const info = this.info, g = info.groundBelow(a.x, a.y + 0.3), drop = g ? g.top - a.y : 0;
    if (!g || g.hazard || !(drop > 1.2 && drop < THRU_MAX) || !(g.top < info.b.killY - 2)) return null;
    let b = null, bd = 2.6;
    for (const n of this.nodes) {
      const d = Math.abs(n.x - a.x);
      if (d < bd && !n.seg.lift && a.x > n.seg.x0 - 0.3 && a.x < n.seg.x1 + 0.3 && Math.abs(n.seg.yAt(clamp(a.x, n.seg.x0, n.seg.x1)) - g.top) < 0.3) { bd = d; b = n; }
    }
    if (!b || !info.segClear(a.x, a.y + 0.9, a.x, b.y - 0.7, r, 0.5) || !info.segClear(a.x, b.y - 0.7, b.x, b.y - 0.7, r, 0.5)) return null;
    return { to: b.i, type: THRU, cost: 1.5 + bd + drop * 0.25 };
  }

  // The node under a standing body, or -1.
  locate(x, feetY) {
    let best = -1, bd = 1e9;
    for (const n of this.nodes) {
      const dy = n.y - feetY;
      if (dy < -1.2 || dy > 2.5 || x < n.seg.x0 - 0.8 || x > n.seg.x1 + 0.8) continue;
      const d = Math.abs(n.x - x) + Math.abs(dy) * 2;
      if (d < bd) { bd = d; best = n.i; }
    }
    if (best < 0) for (const n of this.nodes) { const d = Math.abs(n.x - x) + Math.abs(n.y - feetY) * 2; if (d < bd && d < 6) { bd = d; best = n.i; } }
    return best;
  }

  // Dijkstra with a binary heap (lazy deletion): the foundry's graph has about 400 nodes and bots replan often.
  search(from, penalty) {
    const N = this.N, dist = this._dist, prev = this._prev, done = this._done, nodes = this.nodes;
    dist.fill(Infinity); prev.fill(-1); done.fill(0);
    let hk = this._hk, hn = this._hn;
    if (!hk) {
      let E = 0;
      for (const n of nodes) E += n.out.length;
      hk = this._hk = new Float32Array(E + N + 8); hn = this._hn = new Int32Array(E + N + 8);
    }
    let size = 0;
    const push = (k, n) => {
      if (size >= hk.length) return;
      let i = size++;
      while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hn[i] = hn[p]; i = p; }
      hk[i] = k; hn[i] = n;
    };
    dist[from] = 0; push(0, from);
    while (size > 0) {
      const u = hn[0], du = hk[0];
      size--;
      if (size > 0) {
        const k = hk[size], n = hn[size];
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = -1, mk = k;
          if (l < size && hk[l] < mk) { m = l; mk = hk[l]; }
          if (r < size && hk[r] < mk) m = r;
          if (m < 0) break;
          hk[i] = hk[m]; hn[i] = hn[m]; i = m;
        }
        hk[i] = k; hn[i] = n;
      }
      if (done[u]) continue;
      done[u] = 1;
      for (const e of nodes[u].out) {
        if (done[e.to]) continue;
        const nd = du + e.cost + (penalty ? penalty(u, e.to, e) : 0);
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; push(nd, e.to); }
      }
    }
    return dist;
  }
  // How far (route cost) it is from every node to the nearest node at or past x: the way out ahead of the Scour.
  // Worked out at most once a second per graph, whichever bot asks.
  escape(x, tick) {
    if (this._esc && tick - this._escTick < 60 && tick >= this._escTick && Math.abs(x - this._escX) < 12) return this._esc;
    const N = this.N, nodes = this.nodes;
    if (!this._rev) {
      this._rev = nodes.map(() => []);
      let E = 0;
      // (A way out is not to hang on a leap that needs the module's help, and every hop takes its time.)
      for (const n of nodes) for (const e of n.out) { this._rev[e.to].push(n.i, e.cost + (e.boost ? 30 : 0) + (e.type === JUMP ? 3 : 0)); E++; }
      this._esc = new Float32Array(N); this._ek = new Float32Array(E + N + 8); this._en = new Int32Array(E + N + 8);
    }
    const esc = this._esc, hk = this._ek, hn = this._en;
    esc.fill(Infinity);
    let size = 0;
    const push = (k, n) => {
      if (size >= hk.length) return;
      let i = size++;
      while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hn[i] = hn[p]; i = p; }
      hk[i] = k; hn[i] = n;
    };
    for (const n of nodes) if (n.x >= x) { esc[n.i] = 0; push(0, n.i); }
    while (size > 0) {
      const u = hn[0], du = hk[0];
      size--;
      if (size > 0) {
        const k = hk[size], n = hn[size];
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = -1, mk = k;
          if (l < size && hk[l] < mk) { m = l; mk = hk[l]; }
          if (r < size && hk[r] < mk) m = r;
          if (m < 0) break;
          hk[i] = hk[m]; hn[i] = hn[m]; i = m;
        }
        hk[i] = k; hn[i] = n;
      }
      if (du > esc[u]) continue;
      const rv = this._rev[u];
      for (let i = 0; i < rv.length; i += 2) {
        const nd = du + rv[i + 1];
        if (nd < esc[rv[i]]) { esc[rv[i]] = nd; push(nd, rv[i]); }
      }
    }
    this._escTick = tick; this._escX = x;
    return esc;
  }

  pathTo(to) {
    const out = [];
    for (let k = to; k !== -1; k = this._prev[k]) out.push(k);
    return out.reverse();
  }
  edge(a, b) {
    if (a < 0) return null;
    for (const e of this.nodes[a].out) if (e.to === b) return e;
    return null;
  }
}

// Graphs are shared between capabilities that round (conservatively) to the same numbers.
// boost: extra height (m) the module can add at the top of a jump (dash, afterburner, grapple).
function graphKey(info, cap, boost = 0) {
  const at = (r) => cap.reach[clamp(Math.round(r * 2) + 30, 0, 60)];
  const q = {
    H: Math.floor((cap.H + boost) * 4) / 4, Hstand: Math.floor((cap.Hstand + boost) * 4) / 4, vRun: Math.round(cap.vRun),
    baseH: Math.floor(cap.H * 4) / 4, baseHs: Math.floor(cap.Hstand * 4) / 4, wallKick: !!cap.wallKick, noAir: !!cap.noAir,
    reach: Float32Array.from({ length: 61 }, (_, i) => { const r = (i - 30) * 0.5; return Math.floor(at(r > 0 ? Math.max(0, r - boost) : r) / 1.5) * 1.5; }),
  };
  q.reachAt = (r) => q.reach[clamp(Math.round(r * 2) + 30, 0, 60)];
  return { q, key: `${info.key || info.map.id}|${q.H}|${q.Hstand}|${q.baseH}|${q.baseHs}|${q.vRun}|${q.wallKick ? 'k' : ''}${q.noAir ? 'n' : ''}|${q.reach.join(',')}` };
}
// from: the graph the asking bot goes by now, which the new one takes what still holds from (NavGraph._reuse) when
// it is of the same body and an earlier state of the same ground.
function navGraph(info, cap, sync = true, boost = 0, from = null) {
  const { q, key } = graphKey(info, cap, boost);
  let g = GRAPHS.get(key);
  if (g) { g.used = performance.now(); return g; }
  if (!sync && (info.dead || info.old || JOBS.some((j) => j.key === key))) return null;
  const qk = key.slice((info.key || info.map.id).length);
  g = new NavGraph(info, q, from && from.qk === qk && from.info !== info ? from : null);
  g.qk = qk;
  const finish = () => { if (info.dead) return; g.used = performance.now(); GRAPHS.set(key, g); trimGraphs(); };
  if (sync) { runToEnd(g.build()); finish(); return g; }
  JOBS.push({ key, info, gen: g.build(), finish, stale: () => info.dead || info.old });
  return null;
}

// ================================================================================================================
// parts: technique per weapon and module. Unknown parts fall back on meta.tags.
// ================================================================================================================

// mode: spin (the sword), auto (hold the trigger while lined up), beam (hold while lined up and in reach),
//       charge (hold, release when charged), rail (hold until it fires by itself), and for parked parts: chop (sweep from above down through the target; damage is impulse, so the blade must be moving),
//       yank (fire throws the head at the aim point), punch (fire when lined up), auto (hold to fire),
//       tap (one shot per press), charge (hold, release when charged), mine (drop traps).
// foot: fix (hold a distance) | reap (step in and out, which drags hooked and heavy heads through the target)
// Height a module can add at the top of a jump, and the energy it needs to do it.
// (Dash: a 20-26 m/s kick, about 8 m of extra height straight up; planned with margin.)
const MODULE_BOOST = { dash: 5.5, afterburner: 5, grapple: 8 };
const MODULE_BOOST_ENERGY = { dash: 30, afterburner: 75, grapple: 45 };   // dash: its price (20-25) and a margin
// Module families on keys of their own that the bots drive (_utility), by root id.
const UTILITY = new Set(['grapple', 'aegis', 'magnet', 'afterburner', 'cloak']);
// Cloak: switched on only with at least this share of the battery (it stops the reactor and drains while up), and
// off again by hand below the second share, so a bot is not left with nothing to fight with when it is found.
const CLOAK_ON_AT = 0.7, CLOAK_OFF_AT = 0.25;

const WEAPON_HINTS = {
  // The sword is a free-spinning blade on a pin: SPIN_CW / SPIN_CCW torque it, BRAKE locks it. It ignores aim.
  sword: { mode: 'spin', foot: 'fix', dist: 2.6 },
  greatsword: { mode: 'spin', foot: 'fix', dist: 3.2 },   // the registered blades all spin on the pin, like the sword
  // The Meteor Blade's fire key lights its rocket (burn): pressed now and then with the target inside the blade's sweep.
  meteorBlade: { mode: 'spin', foot: 'fix', dist: 3.4, burn: true },
  // Katanas spin like the sword, and their fire key has techniques (tech): tap Iaido in reach, brake + fire for a
  // Flash Cut from further out, now and then hold for a Whirlwind to close the distance.
  katana: { mode: 'spin', foot: 'fix', dist: 2.8, tech: true },
  nodachi: { mode: 'spin', foot: 'fix', dist: 3.4, tech: true },
  twinKatana: { mode: 'spin', foot: 'fix', dist: 2.8, tech: true },
  thousandCuts: { mode: 'spin', foot: 'fix', dist: 3.2, tech: true },   // its Flash Cut chains on by itself
  // The Arm Blade does not spin on a pin: its hand follows the aim, so it is chopped like a hand weapon. The chop's
  // sweep swings the arm through the target, the aim distance (the target's) sets the reach, and holding fire is
  // its power stroke.
  armBlade: { mode: 'chop', foot: 'fix', dist: 2.6 },
  armTitan: { mode: 'chop', foot: 'fix', dist: 3.4 },   // the same, reaching out to 5 m
  armPiston: { mode: 'chop', foot: 'fix', dist: 3.9 },  // letting go of its power stroke is the piston's thrust
  ram: { mode: 'punch', foot: 'reap', dist: 2.3 },
  // Ballistic guns: no energy, a magazine, automatic fire while the trigger is held. Rounds drop a little
  // (gravityScale 0.3); muzzle speed comes from meta.gun.speed. pref: fighting distance as a share of range.
  // tol: how well lined up before firing (x the angle the target subtends).
  gun: { mode: 'auto', grav: 0.3, minDist: 0 },
  smg: { mode: 'auto', grav: 0.3, minDist: 0, tol: 2.5, pref: 0.55 },
  minigun: { mode: 'auto', grav: 0.3, minDist: 0, tol: 2.5, pref: 0.6 },
  shotgun: { mode: 'auto', grav: 0.3, minDist: 0, tol: 3, pref: 0.55 },
  sawedOff: { mode: 'auto', grav: 0.3, minDist: 0, tol: 4, pref: 0.6 },
  heavy: { mode: 'auto', grav: 0.3, minDist: 0, tol: 1.2 },
  cannon: { mode: 'auto', grav: 0.3, minDist: 0, tol: 1.2 },
  sniper: { mode: 'auto', grav: 0.3, minDist: 0, tol: 0.8, pref: 0.75 },   // keeps its distance
  vulcan: { mode: 'auto', grav: 0.3, minDist: 0, tol: 2.5, pref: 0.6 },
  twinMiniguns: { mode: 'auto', grav: 0.3, minDist: 0, tol: 3.5, pref: 0.55 },   // wide, and it must be held to spin up
  ultraShotgun: { mode: 'auto', grav: 0.3, minDist: 0, tol: 3, pref: 0.55 },
  ultraUltraShotgun: { mode: 'auto', grav: 0.3, minDist: 0, tol: 4, pref: 0.55 },
  // Scrap falls twice as fast as a round (SCRAP_GRAVITY) and slows hard, so it is fought from close in.
  scrapCannon: { mode: 'auto', grav: 0.6, minDist: 0, tol: 3, pref: 0.45 },
  howitzer: { mode: 'auto', grav: 0.3, minDist: 6, tol: 1.2, pref: 0.7 },   // never point-blank: the blast is its own
  amr: { mode: 'auto', grav: 0.3, minDist: 0, tol: 0.8, pref: 0.75 },
  // The Flamethrower's jet flies flat and slows hard, but it is wide: hosed from inside its reach (about 10 m).
  napalm: { mode: 'auto', grav: 0, minDist: 0, speed: 22, tol: 4, pref: 0.5 },
  infernoLance: { mode: 'auto', grav: 0, minDist: 0, speed: 40, tol: 3, pref: 0.7 },
  // Saw blades fall at full gravity and ricochet, so a near miss can still come back round.
  buzzsaw: { mode: 'auto', grav: 1, minDist: 0, tol: 2, pref: 0.55 },
  ripper: { mode: 'auto', grav: 0.05, minDist: 0, tol: 2.5, pref: 0.5 },   // one big saw out and back
  // Energy guns: bolts fly straight. The beam is a ray: no lead at all.
  plasma: { mode: 'auto', grav: 0, minDist: 0 },
  plasmaBall: { mode: 'charge', grav: 0, minDist: 3, tol: 2, pref: 0.6, minC: 1 },   // let go only when full (early fizzles); slow, so it leads far
  // Storm Cell: the ball stops at the aim point (4-26 m off: the aim is the led target, so it parks in its path) and
  // hangs there zapping 6 m round, so near misses still pay.
  plasmaStorm: { mode: 'charge', grav: 0, minDist: 4, tol: 3, pref: 0.55, minC: 1 },
  // Gargantua: 140 energy that leaks while it fills, 1.6 s at the least and several seconds on a weak reactor, so it
  // is started only on a near-full battery (startE: that share of it, or 120) and held as long as the charge keeps
  // climbing. The ball crawls (5 m/s) and zaps 12 m round, so it is thrown from the middle distance.
  plasmaGargantua: { mode: 'charge', grav: 0, minDist: 3, tol: 3, pref: 0.45, minC: 1, startE: 0.9, holdMax: 600 },
  // The Sine Wave's orb is slow and weaves, and goes through walls (pierce): a target known to be behind one,
  // within the gun's range, is worth a shot without seeing it.
  plasmaSine: { mode: 'auto', grav: 0, minDist: 0, speed: 14, tol: 2.5, pierce: true },
  beam: { mode: 'beam', grav: 0, speed: 1e4, minDist: 0, pref: 0.7 },
  // latch: ticks the trigger stays down through a wobble off the target once it is firing (in sight and in reach), for
  // guns that lose something when it is let go: the Annihilator's build, the Gatling's spin, the Repeater's chambers.
  beamAnnihilator: { mode: 'beam', grav: 0, speed: 1e4, minDist: 0, pref: 0.75, latch: 24 },   // held on: it builds
  plasmaGatling: { mode: 'auto', grav: 0, minDist: 0, tol: 2.5, pref: 0.6, latch: 30 },
  pulse: { mode: 'charge', grav: 0, speed: 1e4, minDist: 0 },   // a lance: instant
  // The Repeater's chambers empty when it is let go, and the first takes 0.8 s to fill: held, no bursts.
  pulseAuto: { mode: 'auto', grav: 0, speed: 1e4, minDist: 0, tol: 2, latch: 50 },
  // The Nova has no barrel (it spins) and bursts all round: charged from close in, let go whichever way it points.
  // It goes as soon as the target is inside the burst, with the one charge it needs at the least.
  pulseNova: { mode: 'charge', grav: 0, speed: 1e4, minDist: 0, pref: 0.5, minC: 0.2, noAim: true },
  shuriken: { mode: 'tap', speed: 36, grav: 0 },
  // The railgun charges while held and fires by itself when full; letting go throws the charge away. So: hold from
  // the moment it is lined up until the volley is gone (rail). Slugs fly at the gun's own 120 m/s and barely drop.
  railgun: { mode: 'rail', grav: 0.05, minDist: 0, tol: 1.2, pref: 0.75 },
  sticky: { mode: 'tap', speed: 27, grav: 1, minDist: 6.5 },
  mines: { mode: 'mine' },
};

// Upgrades are parts with meta.parent: they inherit their ancestor's technique unless they have their own.
function resolveId(meta, table) {
  for (let m = meta, guard = 0; m && guard < 8; m = m.parent ? PARTS[m.parent] && PARTS[m.parent].meta : null, guard++) if (table[m.id]) return m.id;
  return meta && meta.id;
}

// About how much of a hull a pull of the trigger takes when all of it lands, read off the weapon's own numbers: a round's
// weight, speed and multiplier (shared/parts/weapons/guns.js), or the energy a shot costs. Never under what the wait for
// the next shot says: a gun that takes a second to come round hits hard, whatever its round does (a shell that bursts).
function biteOf(part, cycle) {
  const meta = part.meta || {}, g = part.gun || meta.gun;
  if (g) {
    const kind = KINDS[g.round], sh = kind && kind.shapes && kind.shapes[0];
    let hit = 0;
    if (sh && sh.pts && sh.dmg) {
      let area = 0;
      for (let i = 0; i < sh.pts.length; i++) { const [ax, ay] = sh.pts[i], [bx, by] = sh.pts[(i + 1) % sh.pts.length]; area += (ax * by - bx * ay) / 2; }
      hit = Math.abs(area) * kind.density * g.speed * sh.dmg * (g.pellets || 1);
    }
    return Math.max(hit, cycle * 60);
  }
  if (!meta.energy) return 25;                                          // a ray: a steady burn
  return meta.energy * (typeof part.charge === 'function' && !meta.chargeMax ? 1 : 2.5);   // (the Pulse Repeater's is per second)
}

// Seconds the aim is held on a target before the first shot, for a bot of middling reflexes and patience: from the light
// guns (a bite of 10 hull) to the ones that take most of a mech at once (100).
const HOLD = [0.2, 0.75];
const holdFor = (bite) => lerp(HOLD[0], HOLD[1], clamp((bite - 10) / 90, 0, 1));
const STEADIED = 0.35;     // the wobble at the end of a hold, as a share of the wobble while following
const HOOK_SPEED = 62;     // m/s, the hook's
const HOOK_HOLD = 15;      // ticks the same, for aimed techniques (a Flash Cut, a hook or harpoon)
const SWING_AT = 0.35;     // rad off the target at which the aim is brought over in a swing, not just followed along
// The scope, once up, stays up (_scope): at least SCOPE_MIN ticks, SCOPE_CATCH with the gun off the target before it gives
// up creeping after it, SCOPE_LINGER on the corner a target went behind.
const SCOPE_MIN = 30, SCOPE_CATCH = 24, SCOPE_LINGER = 45;
const SCOPE_CRATE = 20;    // ticks of laser before a scoped gun shoots a crate out of the way
const LOST_AFTER = 40;     // ticks out of sight after which a target coming back has to be noticed afresh

function weaponInfo(part) {
  const meta = part.meta || {}, tags = meta.tags || [], hint = WEAPON_HINTS[resolveId(meta, WEAPON_HINTS)] || {};
  const melee = tags.includes('melee'), trap = tags.includes('trap');
  const hasCd = typeof part.cooldown === 'function', hasCharge = typeof part.charge === 'function';
  let mode = hint.mode;
  if (!mode) {
    if (trap) mode = 'mine';
    else if (melee) mode = hasCd ? 'punch' : 'chop';
    else if (hasCharge) mode = 'charge';
    else mode = hasCd ? 'tap' : 'auto';
  }
  const range = meta.range || (melee ? 3 : trap ? 5 : 15);
  const heavy = tags.includes('heavy');
  // Seconds from one shot to the next (a one-round gun's reload).
  const g = part.gun || meta.gun, cycle = g ? (g.mag === 1 ? Math.max(g.rate, g.reload) : g.rate) : meta.rate || 0;
  const tol = hint.tol || 1.5;
  return {
    part, btn: part.btn, id: meta.id, mode, melee: melee || mode === 'chop' || mode === 'yank' || mode === 'punch' || mode === 'spin',
    ranged: mode === 'auto' || mode === 'tap' || mode === 'charge' || mode === 'rail' || mode === 'beam', range,
    free: meta.class === 'ballistic', inherit: meta.class === 'ballistic' ? 0 : 0.5, ammo: typeof part.ammo === 'function' ? () => part.ammo() : null, tol, rapid: !meta.gun || meta.gun.rate < 0.2, pref: hint.pref || 0,
    pierce: !!hint.pierce, foot: hint.foot || 'fix', dist: hint.dist || Math.max(1.6, range * 0.75), cw: !!hint.cw, tech: !!hint.tech, burn: !!hint.burn, heavy,
    speed: hint.speed || (meta.gun && meta.gun.speed) || meta.speed || (heavy ? 32 : 45), grav: hint.grav ?? (heavy ? 0.5 : 0.1), minDist: hint.minDist ?? (heavy && !melee ? 5 : 0),
    cd: hasCd ? () => part.cooldown() : () => 0, charge: hasCharge ? () => part.charge() : null, minC: hint.minC ?? 0.3,
    startE: hint.startE || 0, holdMax: hint.holdMax || 260, peak: 0, peakT: 0, latch: hint.latch || 0, noAim: !!hint.noAim, lastOn: -1e9,
    hold: 0, burst: 0, rest: 0, last: -1e9,
    // The hold (_hold): ticks on target so far, ticks wanted before a shot (_onSpawn), how far off still counts as on
    // (x the angle the target subtends), whether it is steadied with the laser, and what tells that it has just fired.
    lookAt: 0, barred: false, barredAt: 0,   // whether the ground is in the way of the muzzle (_barred)
    held: 0, need: 0, bite: biteOf(part, cycle), cycle: cycle * 60, scope: false, slack: mode === 'auto' || mode === 'rail' ? tol : mode === 'tap' ? 1.6 : 1.5, n0: 0, cd0: 0,
  };
}

// ================================================================================================================
// BotBrain
// ================================================================================================================

const HIST = 64;

const CHARGERS = new WeakMap();   // mech -> its weapons that charge (_scanCharges)

export class BotBrain {
  // opts: { difficulty 0..1 (default 0.5, or game.botDifficulty), seed }
  constructor(game, player, opts = {}) {
    this.game = game;
    this.player = player;
    this.sim = game.sim;
    const seed = (opts.seed ?? (player.pid * 7919 + Math.floor(Math.random() * 1e9))) >>> 0;
    this.rng = mulberry32(seed);
    // A roster slot (game.js): the archetype this bot leans to, so that a roster fields every build (see _slotArch).
    this.slot = Number.isInteger(opts.slot) && opts.slot >= 0 ? opts.slot : null;
    this.spacing = opts.spacing ?? 1;   // how hard it keeps clear of mechs that are not its target (0: not at all)
    const r = this.rng;
    this.difficulty = clamp(opts.difficulty ?? game.botDifficulty ?? 0.5, 0, 1);
    const d = this.difficulty;
    // Skills and personality, rolled once: every bot plays its own way all game (rollProfile).
    const prof = rollProfile(r, d);
    this.skill = prof.skill;
    this.pers = prof.pers;
    this.noiseA = r() * TAU; this.noiseB = r() * TAU; this.noiseC = r() * TAU; this.noiseD = r() * TAU;
    // Aim, two errors. Spread: a wobble of so many metres between the point it means to hit and where the aim
    // actually is (bullets are small and fast: an error in radians that suits a blade misses everything at range).
    this.spreadM = 0.1 + 3 * (1 - this.skill.precision) ** 1.5;   // metres, about 1.2 at mid skill: a mech is 1 m across
    // Lead: how well it reads the target's velocity. The lead it gives is the right one times a gain that is off by
    // a bias of its own (a habit of leading too much or too little) plus a slow drift (misjudging this second's
    // speed), each axis apart.
    const sloppy = 1 - this.skill.lead;
    this.leadBias = gauss(r) * sloppy * 0.55;
    this.leadDrift = sloppy * 0.5;
    this.leadF = [0.011 + r() * 0.012, 0.009 + r() * 0.012];
    this.steady = 0;         // 0..1: how far into a hold it is; the wobble calms with it
    this.phase = Math.floor(r() * 60);
    this.out = { buttons: 0, aimX: 1, aimY: 0 };
    this.hist = new Float32Array(HIST * 4);
    this.mech = null;
    this.info = null;
    this.dz = -Infinity;     // the Drift: the line it keeps ahead of (_scour)
    this.still = 0; this.trapUntil = 0; this.evacX = 0;
    this.stats = { ticks: 0, dist: 0, stuckTicks: 0, fireTicks: 0, shots: 0, jumps: 0, jumpFails: 0, replans: 0, unstick: 0, module: 0, rescues: 0, fired: {}, modules: {} };
  }

  think() {
    try {
      const out = this._think();
      if (!Number.isFinite(out.aimX) || !Number.isFinite(out.aimY)) { out.aimX = 1; out.aimY = 0; }
      return out;
    } catch (err) {
      logOnce(`think:${err && err.message}`, `bots: ${this.player.name} think failed:`, err);
      this.out.buttons = 0; this.out.aimX = 1; this.out.aimY = 0;
      return this.out;
    }
  }

  // ---- lifecycle -----------------------------------------------------------------------------------------

  _onSpawn(me) {
    this.mech = me;
    this.info = liveInfo(this.game);
    this.cap = calibrate(me, syncJobs());
    this.flier = this.cap.floats || this.cap.thrust;
    this.rover = rootOf(me.loadout.body) === 'rover';
    // (An active's cooldown is too long to count on for a jump: an Afterimage helps with one when it happens to be ready.)
    this.boost = MODULE_BOOST[me.module && !me.module.meta.active ? resolveId(me.module.meta, MODULE_BOOST) : ''] || 0;
    this.graph = this.flier ? null : navGraph(this.info, this.cap, syncJobs(), this.boost, this.graph || this._olderGraph()) || this._olderGraph();
    this.bodyEnts = me.ents.slice(0, Math.max(1, this.cap.nBody));
    this.weapons = me.parts.filter((p) => p.slot === 'weapon').map(weaponInfo);
    // A bigger frame (loadout.size) carries bigger blades: their reach and the distance to fight at grow with it.
    const sc = me.scale || 1;
    if (sc !== 1) for (const w of this.weapons) if (w.melee) { w.dist *= sc; w.range *= sc; }
    // How long it holds its aim before each gun's first shot: less for quick hands, more for patient ones, never nothing.
    // A railgun's charge, which shows, is most of its wait: it is started after a shorter one. A slow shot (a ball of
    // lightning, scrap) can be seen coming and stepped out of, so it needs less of a warning too.
    const hand = lerp(1.15, 0.85, this.skill.reflex) * lerp(0.9, 1.1, this.pers.patience);
    for (const w of this.weapons) { w.need = Math.round(holdFor(w.bite) * 60 * hand * (w.mode === 'rail' ? 0.5 : lerp(0.5, 1, clamp(w.speed / 40, 0, 1)))); w.scope = !!me.scopes && me.scopes.includes(w.part); }
    this.mod = me.module && me.module.takesSteering ? me.module : null;   // the dash family
    const mods = me.modules || [];
    this.shield = mods.find((m) => typeof m.absorb === 'function' && typeof m.active === 'function') || null;
    this.repair = mods.find((m) => m.meta && m.meta.heal) || null;
    this.shieldAt = 0;
    this.modId = this.mod ? resolveId(this.mod.meta, MODULE_BOOST) : null;
    // The module the jump planner counted on (mech.module: the dash, or with none the first module with a key).
    this.boostId = me.module ? resolveId(me.module.meta, MODULE_BOOST) : null;
    // The other keyed modules (grapple, Aegis Plate, electromagnet, rocket booster), each on its own key.
    this.utils = mods.filter((m) => !m.meta.passive && !m.takesSteering && UTILITY.has(rootOf(m.meta.id)))
      .map((part) => ({ part, id: rootOf(part.meta.id), hold: 0, next: 0, mode: null, until: 0, tap: 0 }));
    this.hook = this.utils.some((u) => u.id === 'grapple');
    // The actives on a cooldown with no steering (Slam, Recall, and the module actives): _active.
    this.actives = mods.filter((m) => m.meta.active && !m.takesSteering).map((part) => ({ part, id: part.meta.id, next: 0, hp: [] }));
    this.dashCost = this.mod && this.mod.meta.energy ? this.mod.meta.energy : 0;   // dashes cost energy now
    // Reactor, battery and armor traits that change how to play.
    const R = me.reactor || {};
    this.sys = { rads: !!R.rads, heavy: me.coreSystem?.mass >= 1 };
    // Personality for this life: radiation eats a cesium hull over time, so it fights now; a
    // heavily plated mech hits hard and barely moves when hit, so it can afford to brawl.
    const base = this.basePers || (this.basePers = this.pers);
    this.pers = { ...base, aggression: this.sys.rads ? Math.max(0.85, base.aggression) : this.sys.heavy ? Math.min(1, base.aggression + 0.15) : base.aggression };
    this.modTags = this.mod ? this.mod.meta.tags || [] : [];
    this.modNext = 0; this.modHold = 0;
    const melee = this.weapons.filter((w) => w.melee), ranged = this.weapons.filter((w) => w.ranged);
    this.meleeW = melee.length ? melee.reduce((a, b) => (b.range > a.range ? b : a)) : null;
    this.meleeRange = this.meleeW ? this.meleeW.range : 0;
    this.rangedRange = ranged.length ? Math.max(...ranged.map((w) => w.range)) : 0;
    this.trap = this.weapons.find((w) => w.mode === 'mine') || null;
    this.spinW = this.weapons.find((w) => w.mode === 'spin' && w.part.ent) || null;
    this.spinS = { dir: 0, stall: 0, brakeUntil: 0, target: null, lastRev: -1e9, unjam: 0, jams: 0, poseT: 0, poseRest: 0 };
    // Fighting distance: melee bots close in, gunners hold back (the aggressive ones less so).
    this.meleeFirst = !!this.meleeW && (!ranged.length || this.pers.aggression > 0.5);
    // A hover whirls round its centre of mass with a heavy blade on: close in tighter.
    if (this.meleeW && this.meleeW.heavy && this.cap.floats) this.meleeW.dist *= 0.75;
    if (this.meleeFirst) this.prefRange = this.meleeW.dist;
    else if (ranged.length) {
      const far = ranged.reduce((a, b) => (b.range > a.range ? b : a));
      this.prefRange = clamp(far.range * (far.pref || lerp(0.75, 0.4, this.pers.aggression)) * this.pers.rangeJit, Math.min(5, far.range * 0.5), 24);
    }
    else this.prefRange = 6;
    this.target = null; this.tgt = null; this.los = false; this.losTick = -1e9;
    this.aimAng = -Math.PI / 2; this.aimDist = 4;
    // The hand on the aim (_steer): speed (rad/tick), the target's own (rad/tick, as followed), the last angle wanted, and
    // the swing under way: t of T ticks (T 0: none), from an angle, over a span, with a miss at the end of it.
    this.hand = { vel: 0, ff: 0, last: null, t: 0, T: 0, from: 0, span: 0, miss: 0 };
    this.noticeAt = 0; this.seenTick = -1e9; this.onT = 0; this.steady = 0; this.braced = false; this.scopeT = 0; this.scopeOff = 0; this.scopeLost = 0;
    this.path = null; this.pathI = 0; this.planTick = -1e9; this.planGX = NaN; this.planGY = NaN; this.here = -1;
    this.jump = null; this.edgeFail = new Map();
    this.progWX = NaN; this.progWY = NaN; this.progBest = Infinity; this.progTick = this.sim.tick; this.stuck = 0; this.unstickUntil = 0; this.riding = false; this.blocked = 0; this.hurdle = null; this.scale = null; this.holeT = 0; this.smash = null; this.charge = null; this.dodge = null; this.run = null; this.slow = 0; this.hopUntil = 0; this.lineUp = 0; this.unmask = 0; this.smashEnd = 0; this.smashNext = 0;
    this.retreatUntil = 0; this.perch = null; this.drained = false;
    this.nerve = null; this.panicking = false;   // how it breaks when badly hurt (_nerve), new each life
    this.wander = null; this.lastX = me.x; this.lastY = me.y;
    this.wedge = { x: me.x, y: me.y, at: this.sim.tick, n: 0, until: 0, b: 0 };   // where it last got anywhere (_unwedge)
    this.loaf = { x: me.x, y: me.y, at: this.sim.tick };   // ...and where it has kept to
    this.stowSide = { until: 0, dir: 1 };   // which side the guns are stowed on, while it matters
    this.histN = 0; this.sweepT = 0; this.grounded = false; this.ignore = null; this.ignoreUntil = 0;
    this.override = null;    // aim override for one tick (module needs)
  }

  _think() {
    const me = this.player.mech;
    const sim = this.sim, tick = sim.tick, st = this.stats;
    pumpJobs(sim);
    if (me !== this.mech) this._onSpawn(me);
    else if ((tick + this.phase) % 15 === 0 && !this.jump) this._refreshCaps();
    const core = me.core.body, p = core.getPosition(), v = core.getLinearVelocity();
    this.x = p.x; this.y = p.y; this.vx = v.x; this.vy = v.y;
    st.ticks++;
    st.dist += Math.hypot(p.x - this.lastX, p.y - this.lastY); this.lastX = p.x; this.lastY = p.y;
    this._scour(tick);

    const k = tick + this.phase;
    // A fickle bot looks round for a better opponent several times a second, a focused one about twice.
    const every = this.rethink || (this.rethink = Math.round(lerp(8, 30, this.pers.focus) / 2) * 2);
    // A target that has cloaked out of sight (shared/parts/modules/cloak.js hiddenFrom) is lost at once.
    if (k % every === 0 || (this.target && (!this.target.alive || hiddenFrom(this.target, this.x, this.y, tick)))) this._chooseTarget();
    else if (k % 6 === 3 && this.target) this._checkLOS();
    if (!this.flier && (k % 3 === 0 || this.jump)) this.grounded = this._groundedNow();
    // Hung up on something with no foot down (a lip, a deck's end, a wreck) and not moving: that is where it stands,
    // or the jump it was making never ends and nothing is planned from there.
    if (!this.flier) {
      if (!this.grounded && Math.abs(v.x) < 0.4 && Math.abs(v.y) < 0.4) { if (++this.still > 20) this.grounded = true; } else if (Math.abs(v.x) >= 0.4 || Math.abs(v.y) >= 0.4) this.still = 0;
    }

    this._perceive();
    this._scanCharges();
    this.override = null; this.saveEnergy = false; this.dashUp = false; this.nitro = null; this.hydroHold = false;
    let b = this._move();
    // Routed on foot: a hop now and then as it runs, so it is harder to finish off.
    if (this.nerve === 'rout' && this.retreating && !this.flier && !this.jump && this.grounded && this.rng() < 0.025) b |= BTN.JUMP;
    // Hydraulics: jump held on the ground loads the springs (the hop comes when it is let go). A load in hand is
    // kept through a tick or two of replanning: letting go would hop on the spot.
    if (!this.hydroHold && this.hydroT > 0 && !this.jump && this.run && tick - this.run.tick < 20) this.hydroHold = true;
    if (this.hydroHold) b |= BTN.JUMP;
    this.hydroT = b & BTN.JUMP && (this.grounded || this.hydroT > 0) ? (this.hydroT || 0) + 1 : 0;
    b |= this._weapons();
    if (this.railHold) b &= ~MOVE;
    b |= this._module(b);
    if (this.dashUp) b = (b & ~(BTN.LEFT | BTN.RIGHT | BTN.DOWN)) | BTN.UP;
    b |= this._powerKeys((tick + this.phase) % 6 === 0);
    // Nitro (a rover's overclock): _walk may want it (a long chase on the flat) or forbid it (a timed run-up).
    if (this.nitro === false) b &= ~BTN.OVERCLOCK; else if (this.nitro) b |= BTN.OVERCLOCK;
    this.out.buttons = b;
    let a = this.aimAng, dist = this.aimDist;
    if (this.override) { a = this.override.a; dist = this.override.d; }
    this.out.aimX = clamp(Math.cos(a) * dist, -300, 300);
    this.out.aimY = clamp(Math.sin(a) * dist, -300, 300);
    return this.out;
  }

  // A map that has moved on (the Drift): the graph this body had for the state before, while the one for the new
  // state is being built. The ground the two share is where it was, so the old graph is good for all of it.
  _olderGraph() {
    const live = LIVE.get(this.game.map), prev = live && live.prev;
    if (!prev || prev.dead || prev === this.info) return null;
    return GRAPHS.get(graphKey(prev, this.cap, this.boost).key) || null;
  }

  // Swap in the measured capability and its graph once their jobs are done, and the map's new state once that is.
  _refreshCaps() {
    if (this.cap.provisional) {
      const real = CAPS.get(this.cap.key);
      if (real) { this.cap = real; this.flier = real.floats || real.thrust; this.graph = null; this.path = null; }
      else if (!JOBS.some((j) => j.key === this.cap.key)) this.cap = calibrate(this.mech, false);
    }
    const info = liveInfo(this.game);
    if (info !== this.info) {
      this.info = info;
      if (this.flier) this.path = null;
    }
    if (this.flier) return;
    if (this.graph) this.graph.used = performance.now();   // (in use: trimGraphs)
    if (!this.graph) { this.graph = navGraph(this.info, this.cap, false, this.boost, this._olderGraph()) || this._olderGraph(); this.path = null; }
    else if (this.graph.info !== this.info && !this.run) {
      const g = navGraph(this.info, this.cap, false, this.boost, this.graph);
      if (g) { this.graph = g; this.path = null; this.here = -1; this.edgeFail = new Map(); }
    }
  }

  // The Drift. The Scour comes on behind the arena and kills what it has passed, so everything a bot plans is kept
  // ahead of a line: the Scour's edge and a margin (wider the faster the arena drifts). The square the edge is
  // sweeping now is condemned: somewhere to leave, more so the further through it the edge has come.
  _scour(tick) {
    const map = this.game.map, d = map.drift;
    if (!d) { this.dz = -Infinity; return; }
    const v = DRIFT * (d.speed || 1);
    this.scourV = v;
    this.edgeX = scourEdge(map, tick);
    this.dz = this.edgeX + 4 + v * 8;
    this.sqEnd = (d.k0 + TRAIL + 1) * SQ;                     // the far side of the condemned square
    this.sweep = clamp(1 - (this.sqEnd - this.edgeX) / SQ, 0, 1);
    this.farX = (d.k0 + TRAIL + PLAY) * SQ - 1.5;             // the bulkhead
  }

  // What standing at x costs (metres of route): out of the question behind the line, dear where the edge will be
  // within the minute, and a little more all over the condemned square as the edge works through it.
  // (esc: the graph's escape costs, and i the node at x. A spot whose way out takes longer than the edge takes to
  // reach it is as good as behind the line: a pocket that opens only backwards.)
  _doom(x, esc = null, i = -1) {
    if (x < this.dz) return 400;
    const ttl = this.scourV > 0 ? (x - this.edgeX) / this.scourV : Infinity;
    if (esc && esc[i] < Infinity && esc[i] / ESCAPE_PACE + 4 > ttl) return 400;
    return (ttl < 60 ? Math.min(40, 60 / ttl) : 0) + (x < this.sqEnd ? 2 + 8 * this.sweep : 0);
  }
  _escape() { return this.graph && this.graph.N ? this.graph.escape(this.dz + 25, this.sim.tick) : null; }

  // Graph nodes other mechs (not the target) are standing at: a hop or a drop onto one of them costs more, so a
  // pack does not queue up one ladder rung by rung when there is another way round.
  _crowd(g) {
    const me = this.mech, t = this.target;
    let occ = null;
    for (const m of this.sim.mechs.values()) {
      if (m === me || m === t || !m.alive || !m.core) continue;
      const p = m.core.body.getPosition();
      if (Math.abs(p.x - this.x) > 45) continue;
      for (const n of g.nodes) {
        const dy = n.y - p.y;
        if (Math.abs(n.x - p.x) > 2 || dy < -1 || dy > 3) continue;
        if (!occ) { occ = g._occ && g._occ.length === g.N ? g._occ : (g._occ = new Uint8Array(g.N)); occ.fill(0); }
        occ[n.i]++;
      }
    }
    return occ;
  }

  _groundedNow() {
    for (const ent of this.bodyEnts) if (!ent.gone && this.sim.grounded(ent.body, 0.3)) return true;
    return false;
  }

  // ---- perception ----------------------------------------------------------------------------------------

  _chooseTarget() {
    const me = this.mech, sim = this.sim, tick = sim.tick;
    // Go for the unusually good: a player's score and score per level against the field's average.
    const players = this.game.players, field = [], P = this.pers;
    if (players) for (const q of players.values()) if (q !== this.player) field.push(q);
    let meanS = 0, meanR = 0;
    for (const q of field) { meanS += q.score || 0; meanR += (q.score || 0) / Math.max(1, q.level || 1); }
    if (field.length) { meanS /= field.length; meanR /= field.length; }
    const threat = (q) => {
      if (!q) return 0;
      const sc = q.score || 0, r = sc / Math.max(1, q.level || 1);
      // +1 on both sides: a field of near-zero scores should not make one early kill look like a star.
      const ex = (sc + 1) / (meanS + 1) - 1 + ((r + 1) / (meanR + 1) - 1) * 1.5;
      return clamp(ex * 10, 0, 22) * lerp(0.2, 1.6, P.ambition);   // metres; only above-average players draw fire
    };
    // Spread out over the targets: every other bot already after a mech makes it a little less attractive, so a pack
    // does not all pile onto the same one (the hysteresis below still keeps a bot on its own choice).
    const crowd = new Map();
    if (players) for (const q of players.values()) {
      const t = q !== this.player && q.bot && q.brain ? q.brain.target : null;
      if (t) crowd.set(t, (crowd.get(t) || 0) + 1);
    }
    let best = null, bestS = Infinity;
    const about = [], near = this.rangedRange ? Math.min(20, this.rangedRange) : 10;
    for (const m of sim.mechs.values()) {
      if (m === me || !m.alive || !m.core || m.invuln > 20) continue;
      if (m === this.ignore && tick < this.ignoreUntil) continue;
      if (hiddenFrom(m, this.x, this.y, tick)) continue;           // cloaked and out of sight: not there at all
      const p = m.core.body.getPosition();
      const dx = p.x - this.x, dy = p.y - this.y;
      let s = Math.hypot(dx, dy);
      if (p.x < this.dz) s += 30;                                  // behind the line: the Scour's, and not followed
      if (!this.flier && dy < -3) s += -dy * 0.5;                   // above us costs a climb
      s -= (1 - m.hp / m.maxHp) * lerp(3, 22, P.opportunism);       // finish off the wounded
      s -= threat(players?.get(m.pid));                            // hunt the leaders
      s += (crowd.get(m) || 0) * CROWD_COST;                       // someone else's already
      if (m === this.target) s -= lerp(0.5, 14, P.focus);            // hysteresis: the focused ones stay on it
      if (me.lastHitBy === m.pid && tick - me.lastHitTick < 180) s -= lerp(0, 18, P.vengeance);   // hit back
      if (s < bestS) { bestS = s; best = m; }
      if (Math.abs(dx) < near && Math.abs(dy) < near && m !== this.target) about.push([s, m]);
    }
    // Its choice is behind a wall and somebody else is standing in front of it: whoever it can see comes first, unless
    // it is set on that one (focus). (Looked at only then, and only the two likeliest: each look is a ray.)
    if (best === this.target && best && !this.los && about.length) {
      about.sort((a, b) => a[0] - b[0]);
      for (const [s, m] of about.slice(0, 2)) {
        if (s > bestS + lerp(28, 12, P.focus)) break;
        const q = m.core.body.getPosition();
        if (!sim.raycast(this.x, this.y, q.x, q.y, (e) => e.isGround)) { best = m; break; }
      }
    }
    if (best !== this.target) {
      this.target = best; this.histN = 0; this.los = false;
      // Someone new (whoever just shot it too) takes a reaction time to register before the aim goes to them.
      this.noticeAt = tick + this.pers.reaction; this.seenTick = -1e9;
      if (best) this._checkLOS();
    }
  }

  _checkLOS() {
    const t = this.target;
    if (!t || !t.alive) { this.los = false; return; }
    const me = this.mech, tp = t.core.body.getPosition();
    // (Another mech in the way does not count: it is fair game too, and a bot that dives in for a clear line is how
    // a pack ends up piled on one target.)
    const hit = this.sim.raycast(this.x, this.y, tp.x, tp.y, (ent) => (!ent.mech || ent.mech === t) && ent.mech !== me && ent.kind.cat !== 'proj');
    this.los = !hit || hit.ent.mech === t;
    const tick = this.losTick = this.sim.tick;
    if (!this.los) return;
    // Back in sight after a while out of it: noticed afresh, if sooner than a stranger would be (it was expected).
    if (tick - this.seenTick > LOST_AFTER) this.noticeAt = Math.max(this.noticeAt, tick + Math.round(this.pers.reaction * 0.5));
    this.seenTick = tick;
  }

  // Record the target every tick and act on what was seen `reaction` ticks ago, extrapolated like a person would.
  _perceive() {
    const t = this.target;
    if (!t || !t.alive) { this.tgt = null; return; }
    const b = t.core.body, p = b.getPosition(), v = b.getLinearVelocity();
    const h = this.hist, i = (this.histN % HIST) * 4;
    h[i] = p.x; h[i + 1] = p.y; h[i + 2] = v.x; h[i + 3] = v.y;
    this.histN++;
    const lag = Math.min(this.pers.reaction, this.histN - 1), j = ((this.histN - 1 - lag) % HIST) * 4;
    const k = lag / 60;
    const tg = this.tgt || (this.tgt = {});
    tg.x = h[j] + h[j + 2] * k; tg.y = h[j + 1] + h[j + 3] * k; tg.vx = h[j + 2]; tg.vy = h[j + 3];
    // An Afterimage's decoy (shared/parts/modules/dashactives.js): fallen for or not once, when it appears (the quicker
    // the reflexes the likelier to see through it), and while it stands, aimed at instead of the mech.
    const dec = t.decoy;
    if (dec && !dec.gone) {
      if (this.decoySeen !== dec) { this.decoySeen = dec; this.fooled = this.rng() < lerp(0.95, 0.55, this.skill.reflex); }
      if (this.fooled) { const q = dec.body.getPosition(); tg.x = q.x; tg.y = q.y; tg.vx = 0; tg.vy = 0; }
    }
    tg.dx = tg.x - this.x; tg.dy = tg.y - this.y; tg.d = Math.hypot(tg.dx, tg.dy) || 0.01;
    tg.mech = t;
  }

  // ---- strategy + movement -------------------------------------------------------------------------------

  _move() {
    const me = this.mech, tick = this.sim.tick, tg = this.tgt;
    const hpFrac = me.hp / me.maxHp;
    // Energy: blades and the hover's thrust run on it. Drained below 12%, fight on reserves only after it is
    // back over 45%; grounded bodies (whose legs and wheels are free) step back out of reach to recover.
    const ef = me.energy / me.maxEnergy;
    const lo = 0.12, hi = 0.45;
    if (ef < lo) this.drained = true; else if (ef > hi) this.drained = false;
    if (tg && this.drained && !this.cap.floats && !this.cap.thrust && tg.d < 6 && tick > this.retreatUntil + 60) this.retreatUntil = tick + 60;
    // A brief retreat when badly hurt and losing; cautious, timid bots do it sooner and more often.
    const P = this.pers, hurt = lerp(0.12, 0.45, P.caution);
    if (tg && hpFrac < hurt && tick > this.retreatUntil + lerp(1200, 500, P.caution) && tg.mech.hp / tg.mech.maxHp > hpFrac + 0.2 && this.rng() < (1.1 - P.aggression) * lerp(0.03, 0.2, P.caution)) {
      this.retreatUntil = tick + 90 + Math.floor(this.rng() * 120);
    }
    this._nerve(tick, hpFrac, tg);
    this.retreating = !!tg && tick < this.retreatUntil;

    let gx, gy, want = 'go';
    if (!tg) {
      if (!this.wander || tick > this.wander.until || Math.hypot(this.wander.x - this.x, this.wander.y - this.y) < 3 || this.wander.x < this.dz + 4) this._pickWander();
      gx = this.wander.x; gy = this.wander.y;
    } else if (this.retreating) {
      const k = 12 / tg.d;
      gx = this.x - tg.dx * k; gy = this.y - tg.dy * k - 3; want = 'flee';
      // Routed: it weaves as it runs (up and down in the air; on foot, _think throws in hops).
      if (this.nerve === 'rout' && this.flier) gy += Math.sin(tick * 0.09 + this.noiseB) * 5;
    } else if (this.nerve === 'berserk') {
      gx = tg.x; gy = tg.y; want = tg.d < 4 ? 'close' : 'go';   // straight at it, wherever it would rather fight from
    } else {
      gx = tg.x; gy = tg.y;
      const losFresh = this.los && tick - this.losTick < 30 && tick >= this.unmask;
      if (this.meleeFirst) want = tg.d < this.prefRange + 2.5 ? 'close' : 'go';
      else if (this.rangedRange && losFresh) {
        if (tg.d < this.prefRange * 0.5) want = 'back';
        else if (tg.d < this.prefRange * 1.15) want = 'hold';
      } else if (tg.d < 3) want = 'close';
    }
    // The Drift: caught behind the line, forward at once and nothing else; otherwise nowhere behind it, whoever
    // is there (a target that has gone back into the Scour is shot at from here, or left to it).
    if (this.dz > -Infinity) {
      // (In a pocket the edge will reach before the way out of it is walked: the same as behind the line.)
      if (!this.flier && (tick + this.phase) % 30 === 0 && this.x >= this.dz && this.x < this.dz + 60 && this.grounded && !this.jump) {
        const esc = this._escape(), here = esc ? this.graph.locate(this.x, this.y + this.cap.coreOff) : -1;
        if (here >= 0 && this._doom(this.x, esc, here) >= 400) this.trapUntil = tick + 45;
      }
      if (this.x < this.dz || tick < this.trapUntil) {
        // (One place to make for, well ahead, kept until the line is nearly on it: a goal that moved with the line
        // would have the route change its mind between two ways out.)
        if (!(this.evacX > this.dz + 8)) { this.evacX = this.dz + 25; this.planTick = -1e9; }
        gx = this.evacX; gy = this.y; want = 'evac';
      } else {
        this.evacX = 0;
        if (gx < this.dz + 2) gx = this.dz + 2;
      }
    }
    this.want = want;
    this.waiting = false;   // (_walk: standing still on purpose, for a lift or for the charge a jump takes)
    const b = this._unwedge(this.flier ? this._fly(gx, gy, want) : this._walk(gx, gy, want), want);
    return this.info.lifts.length ? this._mindLift(b) : b;
  }

  // Not moving at all with somewhere to be, whatever the reason: a barrel jammed in a corner, a crate or a wreck in the
  // way that is a step short of what counts as an obstacle, a target there is no way to. (_progress watches the way to
  // one waypoint, and starts again with every new one.) Two seconds on one spot and it works itself loose, the gun over to
  // the other side and off the way it was not pressing, then once more the other way; six, and it goes somewhere else.
  // So it does after ten seconds of going back and forth within a few metres (a hop that never makes it, a floor under a
  // target there is no way up to), with that target left alone for longer.
  _unwedge(b, want) {
    const tick = this.sim.tick, w = this.wedge, tg = this.tgt;
    const l = this.loaf, wait = this.waiting ? 600 : 0;   // (a lift is round again in ten seconds)
    const fight = want === 'hold' || want === 'back' || want === 'close' || this.perch || (tg && this.los && tg.d < (this.meleeFirst ? 6 : this.rangedRange * 1.1)), busy = fight || this.riding || this.jump;
    if (fight || Math.hypot(this.x - l.x, this.y - l.y) > 5) { l.x = this.x; l.y = this.y; l.at = tick; }
    if (tick - l.at > 600 + wait && tg && !this.jump) { l.at = tick; this._giveUp(); this.ignoreUntil = tick + 900; return b; }
    if (busy || Math.hypot(this.x - w.x, this.y - w.y) > 1.5) { w.x = this.x; w.y = this.y; w.at = tick; w.n = 0; }
    const edge = this.x < this.dz + 8;   // (the Scour is right behind: it works itself loose away from that)
    if (tick < w.until && !(edge && w.b & BTN.LEFT)) return (b & ~MOVE) | w.b;
    const t = tick - w.at;
    if (t > wait + 360) { w.at = tick; w.n = 0; this.stats.stuckTicks += t; this._giveUp(); return b; }
    if (t < wait + 120 * (w.n + 1)) return b;
    w.n++; w.until = tick + 30;
    const off = b & BTN.LEFT ? 1 : b & BTN.RIGHT ? -1 : this.rng() < 0.5 ? 1 : -1, s = edge || (w.n & 1 ? off : -off) > 0 ? 1 : -1;
    w.b = s > 0 ? BTN.RIGHT : BTN.LEFT;
    this.stowSide = { until: tick + 90, dir: Math.cos(this.aimAng) >= 0 ? -1 : 1 };
    if (this.flier) w.b |= this.info.clear(this.x, this.y - 1.5, 0.6) && !(b & BTN.UP) ? BTN.UP : BTN.DOWN;
    else {
      if (this.path && this.pathI < this.path.length) this._failEdge(this.pathI > 0 ? this.path[this.pathI - 1] : this.here, this.path[this.pathI]);
      if (this._headroom() > 1.5) this.hopUntil = Math.max(this.hopUntil, tick + 12);
      w.b |= BTN.JUMP;
    }
    this.path = null;
    return (b & ~MOVE) | w.b;
  }

  // A lift that comes down to the floor squashes whatever is under it. Under one on its way down: out by the nearer open
  // side. About to walk in under it: wait until it is down, or has gone up again.
  _mindLift(b) {
    const info = this.info, tick = this.sim.tick, r = (this.mech.scale || 1) * 0.9, feet = this.y + (this.flier ? r : this.cap.coreOff);
    for (const L of info.lifts) {
      const dx = this.x - L.x, hw = L.hw + r;
      if (Math.abs(dx) > hw + 1.5) continue;
      if (info.liftTop(L, tick) + 0.6 > feet - 0.5 || L.y + Math.abs(L.dy) + L.top + 0.6 < this.y - r) continue;   // (it is down, or we are on it; it stops over our head)
      let due = false;
      for (let t = 0; t <= 80 && !due; t += 10) due = info.liftTop(L, tick + t) + 0.6 > this.y - r - 0.3;
      if (!due) continue;
      if (Math.abs(dx) >= hw) { if (!this.jump && b & (dx > 0 ? BTN.LEFT : BTN.RIGHT)) b &= ~MOVE; continue; }
      const open = (s) => info.clear(L.x + s * hw, this.y, 0.4), near = dx >= 0 ? 1 : -1;
      this.jump = null; this.path = null;
      return open(near) || !open(-near) ? (near > 0 ? BTN.RIGHT : BTN.LEFT) : near > 0 ? BTN.LEFT : BTN.RIGHT;
    }
    return b;
  }

  // Nerve. Badly hurt and under fire, a bot breaks the way its personality leans, once a life: a berserker charges in
  // with everything going, a coward runs for it in spells whenever the target comes near or lands a hit (shooting back
  // over its shoulder), and the rest panic: trigger down, aim all over, no waiting to line up, battery emptied. Patched
  // back up well over the line, it steadies again. this.panicking: the guns are sprayed this tick (_weapons, _spread).
  _nerve(tick, hpFrac, tg) {
    const P = this.pers, me = this.mech, low = lerp(0.18, 0.38, P.caution), hit = tick - me.lastHitTick;
    if (this.nerve && hpFrac > low + 0.2) this.nerve = null;
    if (!this.nerve && tg && hpFrac < low && hit < 60) {
      const berserk = P.aggression ** 2 * 1.2, rout = P.caution * (1.2 - P.aggression), panic = 0.25 + (1 - P.patience) * 0.8;
      const r = this.rng() * (berserk + rout + panic);
      this.nerve = r < berserk ? 'berserk' : r < berserk + rout ? 'rout' : 'panic';
      this.stats.nerve = this.nerve;
    }
    const n = this.nerve;
    if (n === 'berserk') this.retreatUntil = 0;
    else if (n === 'rout' && tg && (tg.d < 14 || hit < 30) && tick > this.retreatUntil - 30) this.retreatUntil = tick + 150 + Math.floor(this.rng() * 150);
    this.panicking = !!tg && (n === 'berserk' || (n === 'rout' && tick < this.retreatUntil) || (n === 'panic' && (hit < 150 || tg.d < 12)));
  }

  // Somewhere solid to land and refuel: the nearest surface, leaning towards where we are going.
  _perchSpot(gx, gy) {
    const info = this.info;
    let best = null, bs = Infinity;
    for (const seg of info.segs) {
      const x = clamp(this.x, seg.x0 + 1, seg.x1 - 1), y = seg.yAt(x) - 1.2;
      if ((seg.lethal0 && x - seg.x0 < 2.5) || (seg.lethal1 && seg.x1 - x < 2.5) || info.inHazard(x, y, 2) || x < this.dz + 3) continue;
      const s = Math.hypot(x - this.x, y - this.y) * (y < this.y - 2 ? 2.5 : 1) + Math.hypot(gx - x, gy - y) * (info.fallSafe(this.x, this.y) ? 0.25 : 0.05);
      if (s < bs) { bs = s; best = { x, y }; }
    }
    return best || { x: this.x, y: this.y + 5 };
  }

  _pickWander() {
    const info = this.info, r = this.rng;
    let x = (info.b.x0 + info.b.x1) / 2, y = (info.b.y0 + info.b.killY) / 2;
    if (this.dz > -Infinity) {
      // The Drift: somewhere ahead of the condemned square; of a few picks the one on the widest floor (the road, a
      // hall) with the fewest mechs about, so idle bots spread out over the arena.
      const lo = Math.max(this.dz + 8, this.sqEnd), hi = Math.max(lo + 4, this.farX - 2), g = this.graph;
      x = lo + r() * (hi - lo); y = this.y;
      let bs = -Infinity;
      for (let i = 0; i < 8; i++) {
        let px, py, wide = 0;
        if (g && g.N) { const n = g.nodes[Math.floor(r() * g.N)]; px = n.x; py = n.y - 1; wide = Math.min(12, n.seg.x1 - n.seg.x0); }
        else { px = lo + r() * (hi - lo); py = info.b.y0 + 5 + r() * (info.b.killY - info.b.y0 - 20); if (!info.cellFree(px, py)) continue; }
        if (px < lo || px > hi) continue;
        let near = 0;
        for (const m of this.sim.mechs.values()) if (m !== this.mech && m.alive && Math.abs(m.x - px) < 12 && Math.abs(m.y - py) < 10) near++;
        const sc = wide - near * 5 + r() * 4;
        if (sc > bs) { bs = sc; x = px; y = py; }
      }
    } else if (this.graph && this.graph.N) { const n = this.graph.nodes[Math.floor(r() * this.graph.N)]; x = n.x; y = n.y - 1; }
    else for (let i = 0; i < 30; i++) {
      x = info.b.x0 + 5 + r() * (info.b.x1 - info.b.x0 - 10); y = info.b.y0 + 5 + r() * (info.b.killY - info.b.y0 - 20);
      if (info.cellFree(x, y)) break;
    }
    this.wander = { x, y, until: this.sim.tick + 480 };
  }

  // Stuck detection: true when the distance to the current waypoint has not improved by a metre in 80 ticks.
  _progress(wantsToMove, wx, wy) {
    const tick = this.sim.tick, d = Math.hypot(wx - this.x, wy - this.y);
    const moved = Math.hypot(wx - this.progWX, wy - this.progWY) > 2;
    if (!wantsToMove || moved || d < this.progBest - 1) {
      if (moved) this.stuck = 0;
      this.progWX = wx; this.progWY = wy; this.progBest = d; this.progTick = tick;
      return false;
    }
    if (tick - this.progTick > 80) { this.stats.stuckTicks += 80; this.progTick = tick; this.progBest = d; this.stuck++; return true; }
    return false;
  }

  _giveUp() {
    // Cannot reach this one: someone else for a while, or wander.
    this.stats.unstick++;
    this._pickWander();
    if (this.target) { this.ignore = this.target; this.ignoreUntil = this.sim.tick + 360; this.target = null; this.tgt = null; }
    this.path = null; this.stuck = 0;
  }

  static axis(err, vel, vmax, gain, dead) {
    const want = clamp(err * gain, -vmax, vmax);
    const e = want - vel;
    return e > dead ? 1 : e < -dead ? -1 : 0;
  }

  // Melee footwork: hold a distance, or step in and out on a 50-tick cycle.
  _meleeDist() {
    const w = this.meleeW;
    if (!w) return 2.4;
    // A spinning blade on a grounded body swings in arcs: step in and out so it never wedges against the target.
    if (w.mode === 'spin' && !this.cap.floats) return ((this.sim.tick + this.phase) % 60 < 30 ? 2.0 : 3.4) * (this.mech.scale || 1);
    return w.foot === 'reap' ? ((this.sim.tick + this.phase) % 50 < 25 ? 1.4 : 3.6) : w.dist;
  }

  // Keeping clear of the pack: a push away from every living mech that is not the target and is within SEP_R
  // (scaled to the two sizes), from nothing at the edge of that radius to a full unit when touching; summed and
  // capped at a unit, times this.spacing. { x, y }. Worked out every third tick (_sep caches it).
  _separation() {
    const me = this.mech, t = this.target, out = { x: 0, y: 0 };
    if (!(this.spacing > 0) || !me) return out;
    const s0 = me.scale || 1;
    for (const m of this.sim.mechs.values()) {
      if (m === me || m === t || !m.alive || !m.core) continue;
      const p = m.core.body.getPosition(), dx = this.x - p.x, dy = this.y - p.y;
      const R = SEP_R * (s0 + (m.scale || 1)) / 2;
      if (Math.abs(dx) >= R || Math.abs(dy) >= R) continue;
      const d = Math.hypot(dx, dy);
      if (d >= R) continue;
      if (d < 0.05) { out.x += this.pers.strafe; continue; }   // right on top of each other: pick a side
      const k = (1 - d / R) / d;
      out.x += dx * k; out.y += dy * k;
    }
    const n = Math.hypot(out.x, out.y);
    if (n > 1) { out.x /= n; out.y /= n; }
    out.x *= this.spacing; out.y *= this.spacing;
    return out;
  }

  _sep() {
    const tick = this.sim.tick;
    if (!this.sepV || tick - this.sepTick >= 3 || tick < this.sepTick) { this.sepV = this._separation(); this.sepTick = tick; }
    return this.sepV;
  }

  // ---- flying bodies (hover, thruster) -------------------------------------------------------------------

  _fly(gx, gy, want) {
    const info = this.info, tick = this.sim.tick, cap = this.cap, me = this.mech, tg = this.tgt;
    // Thrusters run on energy: perch on solid ground to refuel before the engine flames out.
    if (cap.thrust) {
      const dGoal = Math.hypot(gx - this.x, gy - this.y), close = dGoal < 8;
      // Over the furnace a flame-out is fatal: head for solid ground with plenty in the tank, unless the
      // destination is solid and within reach of what is left.
      const overPit = !info.fallSafe(this.x, this.y) && !(info.fallSafe(gx, gy) && me.energy > 15 + dGoal * 3.5);
      if (!this.perch && me.energy < (overPit ? 55 : close ? 12 : 30)) { this.perch = this._perchSpot(gx, gy); }
      else if (this.perch && (tick + this.phase) % 20 === 0 && !this._groundedNow()) this.perch = this._perchSpot(gx, gy);
      else if (this.perch && me.energy > 72) this.perch = null;
    }
    let tx = gx, ty = gy;
    if (this.perch) {
      tx = this.perch.x; ty = this.perch.y;
      // Landed (or propped on its blade just above the spot, nearly still): rest and let the tank refill.
      const still = Math.abs(this.vy) < 0.8 && Math.abs(this.vx) < 0.8 && this.y > ty - 1.5;
      if ((this._groundedNow() || still) && Math.abs(this.x - tx) < 2.5) return 0;
    } else if (tg && (want === 'hold' || want === 'back')) {
      // Orbit at range: drift round the target, staying above it where possible.
      const R = this.prefRange, base = Math.atan2(this.y - tg.y, this.x - tg.x);
      const a = base + this.pers.strafe * 0.35 + Math.sin(tick * 0.013 + this.noiseA) * 0.3;
      tx = tg.x + Math.cos(a) * R; ty = tg.y + Math.min(Math.sin(a) * R, -2);
      if (!info.cellFree(tx, ty)) { tx = gx; ty = gy; }
    } else if (want === 'close' && tg) {
      const D = this._meleeDist(), k = D / tg.d;
      tx = tg.x - tg.dx * k; ty = tg.y - tg.dy * k;
      // Hit from slightly above: chops then drive down through the target.
      if (tg.d < 5) ty -= 0.8;
    }
    // A spinning blade must clear the floor: hover high enough that it never grinds the ground below.
    if (this.spinW && cap.floats && (want === 'close' || want === 'go') && tg) {
      if (want === 'go' && tg.d < 9) { const k = this._meleeDist() / tg.d; tx = tg.x - tg.dx * k; ty = tg.y - tg.dy * k; }
      const lift = 3.15 * (me.scale || 1);   // (the tip is 3.05 m out on a standard frame)
      const g = info.groundBelow(tx, ty - lift - 0.35);
      if (g && ty > g.top - lift) {
        ty = g.top - lift;
        // Over a floor target, strike from above and to the side so the tip reaches its head.
        const side = Math.sign(this.x - tg.x) || 1;
        if (Math.abs(tx - tg.x) < 1.2) tx = tg.x + side * 1.2;
      }
    }
    // (Close to it in a narrow place, where the grid is no judge: room for the body itself.)
    const open = info.gridLOS(this.x, this.y, tx, ty);
    if (open) this.fits = false;
    else if ((tick + this.phase) % 6 === 0) this.fits = Math.hypot(tx - this.x, ty - this.y) < 6 && info.segClear(this.x, this.y, tx, ty, FIT_R);
    const direct = open || this.fits;
    let wx = tx, wy = ty;
    if (!direct) {
      // (A way to somewhere that has hardly moved is as good as it was: it is worked out again less often.)
      const moved = Math.hypot(tx - this.planGX, ty - this.planGY), age = tick - this.planTick;
      if (!this.path || moved > 4 || age > (moved < 1.5 ? 120 : 40)) {
        // (An empty path: already as near as it gets. The search is retried on the usual schedule and not every tick.)
        this.path = info.flyPath(this.x, this.y, tx, ty); this.pathI = 0; this.planTick = tick; this.planGX = tx; this.planGY = ty;
        this.stats.replans++;
      }
      if (this.path && this.path.length) {
        const near = info.cellFree(this.x, this.y) ? 1.6 : 1;   // (in a tight stretch corners are not cut)
        while (this.pathI < this.path.length - 1 && (Math.hypot(this.path[this.pathI][0] - this.x, this.path[this.pathI][1] - this.y) < near
          || ((tick & 7) === 0 && info.gridLOS(this.x, this.y, this.path[this.pathI + 1][0], this.path[this.pathI + 1][1])))) this.pathI++;
        [wx, wy] = this.path[this.pathI];
      }
    } else this.path = null;

    // Keep clear of the mechs that are not the target: the waypoint moves away from them, by as much of the push as
    // has open air at the far end (both axes, else the one that does), checked every third tick. The hazard and pit
    // checks below still have the last word. Less of it closing in for a cut.
    if (!this.perch) {
      const sp = this._sep();
      if ((sp.x || sp.y) && (!this.sepOff || this.sepOff.v !== sp || this.sepOff.want !== want)) {
        const k = want === 'close' ? SEP_FLY * 0.5 : SEP_FLY, dx = sp.x * k, dy = sp.y * k;
        const ok = (ax, ay) => info.clear(wx + ax, wy + ay, 0.9) && info.clear(wx + ax * 0.5, wy + ay * 0.5, 0.9);
        const [ox, oy] = ok(dx, dy) ? [dx, dy] : Math.abs(dx) >= Math.abs(dy) && ok(dx, 0) ? [dx, 0] : ok(0, dy) ? [0, dy] : ok(dx, 0) ? [dx, 0] : [0, 0];
        this.sepOff = { v: sp, want, x: ox, y: oy };
      }
      if ((sp.x || sp.y) && this.sepOff) { wx += this.sepOff.x; wy += this.sepOff.y; }
    }

    // Closing on a gun with a blade: weave across the line of fire instead of flying straight down it. How wide and
    // how often is blade craft (skill.blade).
    if (!this.perch && tg && this.meleeFirst && want === 'go' && tg.d > 5 && tg.d < 30 && this.los && this._shooting(tg.mech)) {
      const amp = lerp(0, 4, this.skill.blade), dx = wx - this.x, dy = wy - this.y, n = Math.hypot(dx, dy) || 1;
      const sw = Math.sin(tick * 0.09 + this.noiseB) * amp * Math.min(1, (tg.d - 5) / 4);
      const ox = (-dy / n) * sw, oy = (dx / n) * sw;
      if (info.cellFree(wx + ox, wy + oy) && info.gridLOS(this.x, this.y, wx + ox, wy + oy)) { wx += ox; wy += oy; }
    }
    // A charged shot lined up on us: slide off the line of fire, across it (the side picked when it was noticed; the
    // other if that one is walled in).
    const dg = this._dodgeNow();
    if (dg && !this.perch) {
      const amp = lerp(3, 5.5, this.skill.reflex) * (me.scale || 1);
      for (const s of [dg.side, -dg.side]) {
        const ox = -dg.uy * s * amp, oy = dg.ux * s * amp;
        if (info.cellFree(this.x + ox, this.y + oy) && info.gridLOS(this.x, this.y, this.x + ox, this.y + oy)) { wx = this.x + ox; wy = this.y + oy; dg.side = dg.e.side = s; break; }
      }
    }
    // The Drift: no waypoint behind the line (caught behind it, the way out is forward).
    if (this.dz > -Infinity && wx < this.dz + 0.5 && (this.x >= this.dz || !this.path || !this.path.length)) wx = Math.max(this.dz + 0.5, this.x + 4);
    const hz = info.inHazard(this.x, this.y, 2.5);
    if (hz) { const d = Math.hypot(this.x - hz.x, this.y - hz.y) || 1; wx = this.x + ((this.x - hz.x) / d) * 6; wy = this.y + ((this.y - hz.y) / d) * 6; }
    if (wy > info.b.killY - 11 && !info.fallSafe(wx, wy)) wy = info.b.killY - 13;

    const dist = Math.hypot(wx - this.x, wy - this.y);
    const vmax = clamp(cap.vRun * 0.75, 4, 13) * this.pers.speed * (want === 'close' ? 1.2 : 1);
    let b = 0;
    let sx, sy;
    if (cap.thrust) {
      // Every thrusting tick burns fuel: wide deadbands, and let gravity do the descending.
      sx = BotBrain.axis(wx - this.x, this.vx, vmax, 2, 1.6);
      const vyWant = clamp((wy - this.y) * 2, -vmax, vmax * 0.8);
      sy = this.vy > vyWant + 0.6 ? -1 : this.vy < vyWant - 4 ? 1 : 0;
      // Fuel burns per tick whatever is held, so once one axis fires the other comes along for free.
      if (sx && !sy) sy = this.vy > vyWant + 0.2 ? -1 : this.vy < vyWant - 1 ? 1 : 0;
      if (sy && !sx) sx = BotBrain.axis(wx - this.x, this.vx, vmax, 2, 0.4);
    } else {
      // Hover thrust costs energy: sparser corrections when the tank is low.
      const dead = this.drained ? 2.5 : 0.7;
      sx = BotBrain.axis(wx - this.x, this.vx, vmax, 2.2, dead);
      sy = BotBrain.axis(wy - this.y, this.vy, vmax, 2.2, dead);
    }
    if (sx > 0) b |= BTN.RIGHT; else if (sx < 0) b |= BTN.LEFT;
    if (sy > 0) b |= BTN.DOWN; else if (sy < 0) b |= BTN.UP;
    // Resting on a one-way deck with somewhere to be below it: down is held to go through.
    if (wy > this.y + 1.5 && info.decks.length) {
      const g = info.groundBelow(this.x, this.y);
      if (g && g.oneWay && g.top - this.y < 2.5 && g.top < wy) b = (b & ~BTN.UP) | BTN.DOWN;
    }
    // Stuck on a corner: back off upwards for a moment, then replan.
    if (this._progress(dist > 2.5 && !this.perch, wx, wy)) {
      this.path = null; this.planTick = -1e9;
      this.flyOff = { until: tick + 35, sx: Math.sign(this.x - wx) || 1 };
      if (this.stuck > 2) this._giveUp();
    }
    if (this.flyOff && tick < this.flyOff.until) b = (this.flyOff.sx > 0 ? BTN.RIGHT : BTN.LEFT) | BTN.UP;
    return b;
  }

  // ---- gravity bodies (walker, ball, rover) --------------------------------------------------------------

  // Height of a node's surface now (lift nodes move).
  _nodeY(n) { return n.seg.lift ? this.info.liftTop(n.seg.lift, this.sim.tick) : n.y; }

  // Standing at (or on top of something above) a node.
  _at(n, feet) {
    if (n.seg.lift) {
      const ly = this._nodeY(n);
      return Math.abs(n.x - this.x) < 1.0 && Math.abs(ly - n.y) < 0.7 && Math.abs(feet - ly) < 1.0;
    }
    const dy = n.y - feet;
    if (!(Math.abs(n.x - this.x) < 0.9 && dy > -1.2 && dy < 3.5)) return false;
    // (On a one-way deck over the node is not at it: the way there is down through the deck.)
    if (dy > 1 && this.info.decks.length) { const g = this.info.groundBelow(this.x, feet - 0.4); if (g && g.oneWay && g.top < n.y - 0.8) return false; }
    return true;
  }

  _walk(gx, gy, want) {
    const g = this.graph, info = this.info, cap = this.cap, tick = this.sim.tick, tg = this.tgt;
    const feet = this.y + cap.coreOff;
    if (this.jump) return this._doJump(feet);

    // Falling towards a kill zone: steer for safety and use everything that helps.
    if (!this.grounded && !info.fallSafe(this.x + this.vx * 0.3, this.y)) return this._rescue();
    // In a pool (knocked in, or a jump that fell short): out by the nearer bank, kicking. Ahead when the Scour is
    // close behind, and the far bank when the near one is a wall.
    const pool = info.liquids.length ? info.liquidAt(this.x, this.y, 0.1) || info.liquidAt(this.x, feet - 0.2, 0.1) : null;
    if (pool) {
      let x0 = pool.x0, x1 = pool.x1;
      for (let q = info.liquidAt(x0 - 0.5, pool.y0 + 0.3); q && q.x0 < x0; q = info.liquidAt(x0 - 0.5, pool.y0 + 0.3)) x0 = q.x0;
      for (let q = info.liquidAt(x1 + 0.5, pool.y0 + 0.3); q && q.x1 > x1; q = info.liquidAt(x1 + 0.5, pool.y0 + 0.3)) x1 = q.x1;
      const bank = (x, d) => (info.clear(x + d * 1.2, pool.y0 - 1.2, 0.5) ? Math.abs(x - this.x) : 100 + Math.abs(x - this.x));
      const left = bank(x0, -1) + (this.dz > -Infinity && x0 < this.dz + 6 ? 200 : 0), right = bank(x1, 1);
      this.path = null; this.assist = null;
      return (left < right ? BTN.LEFT : BTN.RIGHT) | ((tick + this.phase) % 30 < 15 ? BTN.JUMP | BTN.UP : 0);
    }
    this.assist = null;
    // Hurdling something in the way (a crate stack, a body): a full jump while pushing on.
    if (this.hurdle) {
      const h = this.hurdle;
      h.t++;
      const b = (h.short ? (h.t < 8 ? BTN.JUMP : 0) : jumpButtons(cap.style, h.t - 1, this.vy, h.st, h.t < 40)) | h.dir;
      if (h.t > 60 || (h.t > 12 && this.grounded)) this.hurdle = null;
      return b;
    }

    // Up a wall and off it, out of a hole (_tryScale). A rover that has been down in one a while, with where it is
    // going outside it, starts up: rocking about on the floor of a bowl for a run-up there is no room for gets it
    // nowhere. (Looked at every few ticks: it is a dozen probes of the map.)
    if (this.scale) return this._scale();
    if (this.mech.body.climbMax > 0 && (tick + this.phase) % 5 === 0) {
      const hole = this.grounded && (Math.abs(gx - this.x) > 3 || gy < this.y - 2) && this._wallOff(1, feet) < SCALE_WALL && this._wallOff(-1, feet) < SCALE_WALL;
      this.holeT = hole ? this.holeT + 5 : 0;
      if (this.holeT >= SCALE_WAIT) { this.holeT = 0; if (this._tryScale(Math.sign(gx - this.x) || 1, feet)) { this.path = null; return this._scale(); } }
    }

    const replan = !this.path || tick - this.planTick > 50 || Math.hypot(gx - this.planGX, gy - this.planGY) > 5 || this.pathI >= this.path.length;
    // A gunner with its target in view at a good distance stays where it is and shoots: no trek to a
    // marginally better spot (and out of sight on the way).
    const posted = want === 'hold' || want === 'back';
    if (!g || !g.N || posted) this.path = null;
    else if (replan && this.grounded && (tick + this.phase) % 3 === 0 && !this.riding) this._plan(feet, gx, gy, want);

    let tx = gx, wy = this.y, steer = true, next = null, edge = null, runV = 0;
    this.riding = false;
    if (this.path && this.pathI < this.path.length) {
      while (this.pathI < this.path.length && this._at(g.nodes[this.path[this.pathI]], feet)) this.pathI++;
      if (this.pathI < this.path.length) {
        next = g.nodes[this.path[this.pathI]];
        const prevI = this.pathI > 0 ? this.path[this.pathI - 1] : this.here;
        edge = g.edge(prevI, next.i);
        tx = next.x; wy = next.y - cap.coreOff;
        const from = prevI >= 0 ? g.nodes[prevI] : null;
        // No steering in the air (rover): every jump is a running jump, so look past the walk to the next
        // jump on the path and take it on the move, timed from the speed it has.
        let onRun = false;
        if (cap.noAir) {
          let k = this.pathI, e = edge, a = prevI;
          // (Just replanned from the node it is leaving: the path starts at it.)
          if (!e && a >= 0 && a === this.path[k] && k + 1 < this.path.length) { k++; e = g.edge(a, this.path[k]); }
          while (e && e.type === WALK && k + 1 < this.path.length && k < this.pathI + 6) { a = this.path[k]; k++; e = g.edge(a, this.path[k]); }
          // (Up through a one-way deck is a hop on the spot from right under it: no run-up, see below.)
          const f = e && e.type === JUMP && !e.thru && a >= 0 ? g.nodes[a] : null, t = f ? g.nodes[this.path[k]] : null;
          // (A hop up onto a tier is planned from further out: its run-up can start well back.)
          const look = t && cap.prof && t.y < f.y - 0.4 && !f.seg.lift ? 16 : 9;
          if (f && !t.seg.lift && Math.abs(f.x - this.x) < look && Math.abs(this._nodeY(f) - feet) < 3.5) {
            onRun = true;
            this.nitro = false;   // the run-up speed is the plan: no nitro surging through it
            const need = cap.jumpEnergy > 8 ? cap.jumpEnergy + 6 : 0;
            const r = this._runUp(f, t, feet);
            if (r.fail) {
              // No run-up speed gets this body up there: never plan it again.
              this.edgeFail.set(f.i * 4096 + t.i, { n: 100, until: Infinity });
              this.path = null; this.planTick = -1e9;
              tx = this.x; steer = false;
            } else if (this.mech.energy < need) { tx = this.x; steer = false; this.saveEnergy = this.waiting = true; }
            else if (r.jump) { this.pathI = k; this._startJump(f, t, e); this.jump.noJet = true; this.jump.hydro = !!r.hydro; return this._doJump(feet); }
            else { tx = r.tx; runV = r.v || cap.vRun; if (r.charge) this.hydroHold = true; }
          }
        }
        if (onRun) { /* handled above */ } else if (edge && edge.type === WALK) {
          // Look ahead along a straight run of walks, so we run through nodes instead of stopping at each.
          const dir = Math.sign(next.x - this.x);
          for (let k = this.pathI + 1; k < this.path.length && k < this.pathI + 5; k++) {
            const n = g.nodes[this.path[k]], e = g.edge(this.path[k - 1], n.i);
            if (!e || e.type !== WALK || Math.sign(n.x - this.x) !== dir || Math.abs(n.x - this.x) > 9) break;
            tx = n.x;
          }
        } else if (edge && edge.type === RIDE) {
          // Stand still on the lift until it reaches the next level.
          this.riding = true; tx = next.x;
        } else if (edge && edge.type === THRU && from) {
          // Down through the deck we stand on: over the spot, then hold down (_doThru).
          if (this.grounded && Math.abs(this.x - from.x) < 0.7 && Math.abs(from.y - feet) < 1.2) { this._startJump(from, next, edge); return this._doJump(feet); }
          tx = from.x;
        } else if (edge && from) {
          // (At the takeoff also when stood on something that lies on it, a crate or a wreck: waiting to be let
          // down onto the node itself is waiting for ever.)
          const dyF = this._nodeY(from) - feet;
          const atFrom = Math.abs(this.x - from.x) < 0.9 && dyF > -1.2 && dyF < (from.seg.lift ? 1.2 : 2.4);
          // Onto a lift: wait at the takeoff until it is (about to be) level.
          let wait = false;
          if (next.seg.lift) {
            const lead = edge.type === JUMP ? 20 : 6;
            wait = Math.abs(info.liftTop(next.seg.lift, tick + lead) - next.y) > 0.6;
          }
          if (wait) { this.waiting = true; tx = from.x; if (atFrom && edge.type !== WALK) steer = false; }
          else if (edge.type === JUMP) {
            // Rising beside a platform overhead: arrive slowly, or momentum carries us under its lip.
            const tight = !edge.thru && from.y - next.y > 1.5 && Math.min(Math.abs(from.x - next.seg.x0), Math.abs(from.x - next.seg.x1)) < 3 + (cap.halfW || 0.6);
            const back = tight ? Math.sign(from.x - (next.x)) * 0.5 : 0;   // take off a little further from the lip
            // (Not for ever: a wall, or its own blade against one, can keep it off that very spot.)
            if (atFrom && this.grounded && tight && (Math.abs(this.vx) > 1.2 || Math.abs(this.x - from.x - back) > 0.6) && ++this.lineUp < 60) tx = clamp(from.x + back, from.seg.x0 + 0.4, from.seg.x1 - 0.4);
            else if (atFrom && this.grounded) {
              const need = (cap.jumpEnergy > 8 ? cap.jumpEnergy + 6 : 0) + (edge.boost && this.boost ? MODULE_BOOST_ENERGY[this.boostId] || 30 : 0);
              if (this.mech.energy < need) { tx = this.x; steer = false; this.saveEnergy = this.waiting = true; }
              else { this._startJump(from, next, edge); return this._doJump(feet); }
            } else tx = from.x;
          }
        }
      }
    }
    // Close-quarters footwork when the path has run out near the target.
    const near = tg && (posted || ((!this.path || this.pathI >= this.path.length - 1) && Math.abs(tg.dy) < 3.5));
    if (near && !this.riding && !runV) {
      const s = Math.sign(tg.dx) || 1;
      if (want === 'close') tx = tg.x - s * this._meleeDist();
      else if (want === 'back') tx = this.x - s * 4;
      else if (want === 'hold') tx = this.x + Math.sin(tick * 0.02 + this.noiseB) * 2;
      else if (want === 'go' && this.meleeFirst) tx = tg.x - s * this._meleeDist();
      // Backing off or shuffling at range: not off the edge of whatever we stand on.
      if (want === 'back' || want === 'hold') {
        const sd = Math.sign(tx - this.x), gnd = sd ? info.groundBelow(this.x + sd * 1.6, feet - 1.2) : null;
        if (sd && (!gnd || gnd.hazard || gnd.top > feet + 1.5)) tx = this.x;
      }
    }
    // Keep clear of the mechs that are not the target, along the floor. Only at close quarters or with no route to
    // follow, so it never pulls a bot off a path; never towards a drop (and the pit guard below still checks).
    if (!this.riding && !runV && (near || !this.path) && want !== 'evac') {
      const sp = this._sep();
      if (sp.x) {
        const nx = tx + sp.x * (want === 'close' ? SEP_GROUND * 0.6 : SEP_GROUND);
        if (info.fallSafe(nx, feet - 0.4)) tx = nx;
      }
    }
    // A charged shot lined up on us from well above or below: step aside along the floor (a level shot is jumped
    // over below). Not towards a drop; the pit guard still checks.
    const dg = !this.riding && !runV && this.grounded ? this._dodgeNow() : null;
    if (dg && Math.abs(dg.uy) > 0.55 && (steer || !edge || edge.type === WALK)) {
      for (const s of [dg.side, -dg.side]) {
        const nx = this.x + s * 3;
        if (info.fallSafe(nx, feet - 0.4) && info.fallSafe(this.x + s * 1.5, feet - 0.4)) { tx = nx; steer = true; dg.side = dg.e.side = s; break; }
      }
    }
    // Riding a lift: stand where the whole ride has headroom, or the lift crushes us under a ledge at the top.
    for (const L of info.lifts) {
      if (Math.abs(this.x - L.x) > L.hw + 0.4 || Math.abs(feet - info.liftTop(L, tick)) > 1.2) continue;
      const top = L.y - Math.abs(L.dy) + L.top;
      const ok = (x) => info.clear(x, top - 1.0, 0.7) && info.clear(x, top - 1.8, 0.7);
      if (ok(this.x)) break;
      for (let dx = 0.5; dx < L.hw * 2; dx += 0.5) {
        if (ok(this.x + dx) && this.x + dx < L.x + L.hw - 0.4) { tx = this.x + dx + 0.5; break; }
        if (ok(this.x - dx) && this.x - dx > L.x - L.hw + 0.4) { tx = this.x - dx - 0.5; break; }
      }
      break;
    }
    // Freeing a wedged blade: step back from the target with a hop.
    const unjam = this.spinS && tick < this.spinS.unjam && tg;
    if (unjam && !this.riding) tx = this.x - (Math.sign(tg.dx) || 1) * 3;
    // The Drift: nothing above takes a step behind the line; and caught behind it with no route out, forward.
    if (this.dz > -Infinity && !this.riding) {
      if (want === 'evac') { if (!next) { tx = this.x + 8; steer = true; } }
      else if (tx < this.dz + 0.5) tx = this.dz + 0.5;
    }
    let b = 0;
    if (unjam && this.spinS.unjam - tick > 22 && this.grounded && this._headroom() > 2) b |= BTN.JUMP;
    if (steer) {
      const vmax = runV || Math.max(2, cap.vRun) * (want === 'hold' ? 0.5 : 1);
      const s = BotBrain.axis(tx - this.x, this.vx, vmax, 3, 0.5);
      if (s > 0) b |= BTN.RIGHT; else if (s < 0) b |= BTN.LEFT;
    }
    // Pit guard: never step towards a drop with nothing safe below (a lift under us counts as ground).
    const dir = b & BTN.RIGHT ? 1 : b & BTN.LEFT ? -1 : 0;
    const look = this.x + (dir || Math.sign(this.vx)) * 1.2 + this.vx * 0.3;
    const onLift = edge && (next.seg.lift || edge.type === RIDE);
    if ((dir || Math.abs(this.vx) > 1) && !onLift && !info.fallSafe(look, feet - 0.4) && !(edge && edge.type === JUMP)) {
      b &= ~(BTN.LEFT | BTN.RIGHT);
      if (Math.abs(this.vx) > 0.3) b |= this.vx > 0 ? BTN.LEFT : BTN.RIGHT;
    }
    // A level charged shot about to go: jump it, timed to be off the line when it fires (or, for a pulse that can go
    // any moment, now and then while it stays on us).
    if (dg && Math.abs(dg.uy) <= 0.55 && !this.jump && !this.run && this._headroom() >= cap.Hstand
      && (dg.left > 0 ? dg.left <= 14 : (tick + this.phase) % 24 === 0 && this.rng() < lerp(0.3, 0.8, this.skill.reflex))) b |= BTN.JUMP;
    // Closing on a gun with a blade: hop now and then, so the gunner has to track a moving target (blade craft).
    if (tg && this.meleeFirst && want === 'go' && this.grounded && !this.jump && !this.run && !this.riding && !edge && tg.d > 6 && tg.d < 20 && this.los
      && Math.abs(tg.dy) < 4 && (tick + this.phase) % 20 === 0 && this.rng() < this.skill.blade && this._shooting(tg.mech) && this._headroom() >= cap.Hstand) b |= BTN.JUMP;
    // Hop at a target just above (melee), unless the spinner is overhead.
    if (tg && want === 'close' && this.grounded && tg.dy < -1.5 && tg.dy > -cap.H && Math.abs(tg.dx) < 3.5 && (tick + this.phase) % 20 === 0
      && this._headroom() >= cap.Hstand) b |= BTN.JUMP | BTN.UP;
    // Pushing against something without moving: hurdle it.
    if (steer && this.grounded && (b & (BTN.LEFT | BTN.RIGHT)) && Math.abs(this.vx) < Math.min(2, cap.vRun * 0.25) && !this.riding && Math.abs(tx - this.x) > 1.5) {
      if (++this.blocked > (cap.noAir ? 50 : 18)) {   // (a rover takes most of a second to get rolling)
        const room = this._headroom();
        this.blocked = 0;
        // A rover cannot steer a standing hop anywhere: reverse, then charge the obstacle (or slope) and hop
        // it at speed.
        // In a hole it climbs out instead (there is no run-up to back off for).
        if (cap.noAir) { if (!this._tryScale(b & BTN.RIGHT ? 1 : -1, feet)) this.charge = { x: this.x, dir: b & BTN.RIGHT ? 1 : -1, back: tick + 40, until: tick + 150 }; }
        else if (room > 1.5) { this.hurdle = { t: 0, st: { ph: 0 }, short: room < cap.Hstand, dir: b & (BTN.LEFT | BTN.RIGHT) }; this.stats.jumps++; }
        // And break whatever it is, if it keeps blocking.
        // (For five seconds at the most, and not again at once: some things take more than it has got.)
        const s = b & BTN.RIGHT ? 1 : -1, ent = tick > this.smashNext && this._breakable(s);
        if (ent) { this.smash = { until: tick + 150, dir: s, ent }; this.smashEnd ||= tick + 300; }
      }
    } else if (this.blocked > 0) this.blocked--;
    // A rover shoving a barrel or a crate along (throttle down, well under its speed): hop over it on the move.
    if (cap.noAir) {
      const d2 = b & BTN.RIGHT ? 1 : b & BTN.LEFT ? -1 : 0, v = this.vx * d2;
      const uphill = d2 && (info.groundBelow(this.x + d2 * 1.5, feet - 3) || { top: feet }).top < feet - 0.5;
      if (d2 && steer && this.grounded && !this.riding && !runV && !uphill && v > 2.5 && v < cap.vRun * 0.5) {
        if (++this.slow > 36) {
          this.slow = 0;
          if (this._headroom() > 2 && info.fallSafe(this.x + d2 * 4, feet - 0.4) && info.fallSafe(this.x + d2 * 7, feet - 0.4)) { this.hopUntil = tick + 12; this.stats.jumps++; }
        }
      } else if (this.slow > 0) this.slow--;
      if (tick < this.hopUntil) b |= BTN.JUMP;
    }
    const ch = this.charge;
    if (ch && tick < ch.until && !this.riding) {
      if (tick < ch.back) {
        // Back off, as long as there is ground behind.
        b &= ~(BTN.LEFT | BTN.RIGHT | BTN.JUMP);
        if (info.fallSafe(this.x - ch.dir * 2.5, feet - 0.4)) b |= ch.dir > 0 ? BTN.LEFT : BTN.RIGHT;
      } else if (b & (ch.dir > 0 ? BTN.RIGHT : BTN.LEFT)) {
        const ahead = (ch.x - this.x) * ch.dir, v = this.vx * ch.dir;
        if (!ch.hopped && this.grounded && v > 4 && ahead < 0.25 * v + 1.2 && this._headroom() > 2) { ch.hopped = tick; this.stats.jumps++; }
        if (ch.hopped && tick - ch.hopped < 14) b |= BTN.JUMP;
      }
    } else if (ch) this.charge = null;
    // Stuck (no progress towards the waypoint): hop; then blame the edge; then give up on this goal.
    const moving = steer && !this.riding && Math.abs(tx - this.x) > 1.2;
    if (this._progress(moving, tx, wy)) {
      if (!cap.noAir) this.unstickUntil = tick + 16;
      else if (!this.charge && !this._tryScale(Math.sign(tx - this.x) || 1, feet)) this.charge = { x: this.x + (Math.sign(tx - this.x) || 1) * 1.5, dir: Math.sign(tx - this.x) || 1, back: tick + 40, until: tick + 150 };
      if (next && edge && this.pathI > 0) this._failEdge(this.path[this.pathI - 1], next.i);
      this.path = null;
      if (this.stuck > 2) this._giveUp();
    }
    if (tick < this.unstickUntil && this._headroom() >= cap.Hstand) b |= BTN.JUMP | BTN.UP;
    return b;
  }

  // What is in the way on that side, if it can be broken: rock is not shot at.
  _breakable(s) {
    const me = this.mech, r = 3 * (me.scale || 1);
    for (const h of [0, 0.4]) {
      const hit = this.sim.raycast(this.x, this.y + h, this.x + s * r, this.y + h, (e) => e.isGround || (e.mech !== me && e.kind.cat !== 'proj'));
      if (hit && !hit.ent.isGround && !hit.ent.mech && hit.ent.hp != null) return hit.ent;
    }
    return null;
  }

  // A rover in a hole it cannot drive or hop out of (bodies/rover.js: every rover climbs a little way up a wall and
  // can kick off it). With a wall behind it as well as ahead, it drives up the one behind and kicks off it towards
  // where it is going, which carries it over the far lip; with only a wall ahead, or with no hop (Treads), it climbs
  // the one ahead. A wall is rock 1.2 m or 2.2 m over its feet within SCALE_WALL m. True if it starts.
  _tryScale(dir, feet) {
    const body = this.mech.body;
    if (!(body.climbMax > 0) || !this.grounded || body.v[4] < body.climbMax * 0.5) return false;
    const ahead = this._wallOff(dir, feet), back = this._wallOff(-dir, feet), kick = body.spec.jump !== 0 && back < SCALE_WALL;
    if (ahead >= SCALE_WALL && !kick) return false;
    const key = (d) => (d > 0 ? BTN.RIGHT : BTN.LEFT);
    this.scale = { climb: key(kick ? -dir : dir), kick: kick ? key(dir) : 0, held: 0, kicked: -1, until: this.sim.tick + SCALE_TICKS };
    this.charge = null; this.stats.jumps++;
    return true;
  }
  _wallOff(s, feet) {
    for (let d = 0.6; d < SCALE_WALL; d += 0.4) if (!this.info.clear(this.x + s * d, feet - 1.2, 0.2) || !this.info.clear(this.x + s * d, feet - 2.2, 0.2)) return d;
    return Infinity;
  }
  // Driving into the wall until its wheels have held it SCALE_HOLD ticks (partway up) or the grip is nearly spent, then
  // the kick, and leaning the way it kicked until it is down. A climb that never takes hold is given up.
  _scale() {
    const sc = this.scale, tick = this.sim.tick, v = this.mech.body.v;
    if (sc.kicked < 0) {
      const holding = Math.abs(v[9]) === WALL_GRACE;
      if (holding) sc.held++;
      // (Letting go, in the air, before it has held long enough: kick now, while the wall still counts.)
      const slipping = sc.held > 0 && !holding && v[9] !== 0 && !this.grounded;
      if (sc.kick && sc.held > 0 && (sc.held >= SCALE_HOLD || v[4] <= 3 || slipping)) { sc.kicked = tick; return sc.kick | BTN.JUMP; }
      // Over the top, or down again with the grip spent, or it never took hold: done.
      if (tick > sc.until || (sc.held > 0 && v[9] === 0 && (this.grounded || v[4] <= 0))) { this.scale = null; this.planTick = -1e9; }
      return sc.climb;
    }
    if ((this.grounded && tick - sc.kicked > 10) || tick - sc.kicked > 90) { this.scale = null; this.planTick = -1e9; }
    return sc.kick | (tick - sc.kicked < 4 ? BTN.JUMP : 0);
  }

  // Seconds from take-off until the feet are `rise` m up (the air jump fires at the first apex if it is needed).
  _tClear(rise) {
    const h1 = this.cap.h1 || this.cap.Hstand, v0 = Math.sqrt(2 * G * h1);
    if (rise < h1 - 0.05) return (v0 - Math.sqrt(v0 * v0 - 2 * G * rise)) / G;
    const r2 = Math.min(rise - h1, h1 - 0.05);
    return v0 / G + 0.07 + (v0 - Math.sqrt(v0 * v0 - 2 * G * Math.max(0, r2))) / G;
  }

  // A hop up onto a tier for a body that cannot steer in the air, worked out from its measured hop (hopLands):
  // for each run-up speed, the stretch of the approach it can take off from and come down on the tier. Kept is
  // the speed whose stretch is widest also at the speeds either side (the throttle holds a speed only roughly).
  // Positions are u = dir * x (increasing towards the tier). Null if no speed makes it. Cached per graph edge.
  _hopPlan(from, next, dir) {
    const cap = this.cap, g = this.graph, key = `${cap.key}|${from.i}|${next.i}`;
    const cache = g._hops || (g._hops = new Map());
    if (cache.has(key)) return cache.get(key);
    const info = this.info, fs = from.seg, seg = next.seg, hydro = !!cap.profH, prof = hydro ? cap.profH : cap.prof;
    // The approach: this surface, from its end towards the tier back 12 m at most (and never under the tier).
    const uEnd = Math.min(dir > 0 ? fs.x1 : -fs.x0, dir * (dir > 0 ? seg.x0 : seg.x1) - 0.3), uBack = Math.max(dir > 0 ? fs.x0 : -fs.x1, uEnd - 12);
    let plan = null;
    if (uEnd - uBack > 0.5) {
      const xa = Math.min(dir * uEnd, dir * uBack), xb = Math.max(dir * uEnd, dir * uBack);
      const near = nearSolids(info, Math.min(xa, seg.x0) - 3, seg.top - 9, Math.max(xb, seg.x1) + 3, Math.max(fs.yAt(xa), fs.yAt(xb)) + 2);
      // Planned to come down well in from the lip (whatever stands on it, the run-up speed it really has); the
      // takeoff itself only needs the usual margin.
      const wins = [], vmax = Math.max(HOP_V0, cap.vRun), land = clamp((seg.x1 - seg.x0) / 4, HOP_LAND, 1.4);
      for (let v = HOP_V0; v <= vmax + 1e-6; v += HOP_DV) {
        let best = null, a = NaN;
        // A takeoff further back than the whole flight carries cannot reach the tier: start the scan there.
        const reach = v * (prof.length / 60) + 1;
        for (let u = Math.max(uBack, uEnd - reach); u <= uEnd + 1e-6; u += 0.1) {
          const x = dir * u, ok = hopLands(near, cap, x, fs.yAt(x), dir * v, seg, prof, land) > 0;
          if (ok && Number.isNaN(a)) a = u;
          if ((!ok || u + 0.1 > uEnd + 1e-6) && !Number.isNaN(a)) {
            const b = ok ? u : u - 0.1;
            if (!best || b - a > best.b - best.a) best = { a, b, c: (a + b) / 2 };
            a = NaN;
          }
        }
        wins.push(best);
      }
      // Robustness: the stretch shared with the neighbouring speeds. The slowest speed with a good one wins (a
      // short run-up close to the lip, less to go wrong on the way, crates and all); failing that the best.
      let bi = -1, bs = 0.15;
      for (let i = 0; i < wins.length; i++) {
        if (!wins[i]) continue;
        let a = wins[i].a, b = wins[i].b;
        for (const j of [i - 1, i + 1]) if (wins[j]) { a = Math.max(a, wins[j].a); b = Math.min(b, wins[j].b); } else if (j >= 0 && j < wins.length) b = a;
        const s = (b - a) + (wins[i].b - wins[i].a) * 0.25;
        if (s > 0.5) { bi = i; break; }
        if (s > bs) { bs = s; bi = i; }
      }
      if (bi >= 0) {
        const v = HOP_V0 + bi * HOP_DV, w = wins[bi];
        const run = clamp(v * v / 16 + 1.5, 2.5, 10);
        plan = { dir, v, wins, u0: w.a, u1: w.b, uc: w.c, uS: Math.max(uBack + 0.7, w.a - run), hydro };
      }
      if (DEBUG) console.log('hop plan', from.x.toFixed(1), from.y.toFixed(1), '->', next.x.toFixed(1), next.y.toFixed(1), plan ? `v ${plan.v} takeoff ${(dir * plan.u0).toFixed(1)}..${(dir * plan.u1).toFixed(1)} start ${(dir * plan.uS).toFixed(1)}` : 'impossible');
    }
    cache.set(key, plan);
    return plan;
  }

  // A blade still swinging round to its trailing pose at takeoff kicks the hop short (the pose is a swing of a few
  // tenths of a second from wherever it was left): wait for it to settle, round again if the stretch runs out.
  _bladeTrailing(dir) {
    const w = this.spinW;
    if (!w || this.cap.floats) return true;
    const blade = w.part.ent.body;
    return Math.abs(angDiff(Math.atan2(-0.15, -dir), blade.getAngle())) < 0.7 && Math.abs(blade.getAngularVelocity()) < 2.5;
  }

  // Drive the plan: back to the start of the run-up, then at the planned speed into the stretch, and hop at the
  // middle of the stretch for the speed it actually has if a hop from exactly here still comes down on the tier.
  // Too far along or too fast for it: round again. Hydraulics: start loading the springs half a second out and
  // let go (that is the hop) at the same moment.
  _hopRun(from, next, feet, dir, run) {
    const cap = this.cap, p = this._hopPlan(from, next, dir);
    if (!p) return { jump: false, fail: true };
    const u = dir * this.x, v = this.vx * dir;
    const w = p.wins[clamp(Math.round((v - HOP_V0) / HOP_DV), 0, p.wins.length - 1)];
    // A load cannot be called off (letting go is a hop), so it starts only on a run-up that looks right, about
    // when it will be full at the takeoff, and is held from then on, round again if need be.
    const t2c = (p.uc - u) / Math.max(1, v);
    const go = () => ({ jump: false, tx: this.x + dir * 6, v: p.v, charge: p.hydro && (this.hydroT > 0 || (Math.abs(v - p.v) < 0.8 && t2c < HYDRO_HOLD / 60 + 0.08)) });
    if (!run.go) {
      if (u <= p.uS + 0.5) run.go = true;
      else return { jump: false, tx: dir * p.uS, v: 0, charge: p.hydro && this.hydroT > 0 };
    }
    const charged = !p.hydro || this.hydroT >= HYDRO_HOLD - 2;
    if (this.grounded && w && u >= w.c - 0.05 && u <= w.b + 0.05 && v > HOP_V0 - 0.4 && charged && this.mech.energy >= 4 && this._bladeTrailing(dir)
      && hopLands(this.info, cap, this.x, feet, this.vx, next.seg, p.hydro ? cap.profH : cap.prof)) {
      this.run = null;
      return { jump: true, single: true, hydro: p.hydro };
    }
    if (u > (w ? Math.max(w.b, p.u1) : p.u1) + 0.15) { run.go = false; return { jump: false, tx: dir * p.uS, v: 0, charge: p.hydro && this.hydroT > 0 }; }
    return go();
  }

  // Running jump for a body that cannot steer in the air: drive at the landing and say when to take off; back
  // off for a run-up when the moment has passed. Up: the wheels must not reach the lip before they are above
  // it, and the flight must come down on the tier (one hop when that carries, hop and jet when it does not).
  // Across or down: from the takeoff node, at the speed that carries to the landing node.
  _runUp(from, next, feet) {
    const cap = this.cap, info = this.info, seg = next.seg, fs = from.seg, up = next.y < from.y - 0.4;
    const dir = up ? (from.x < seg.x0 ? 1 : -1) : next.x >= from.x ? 1 : -1;
    const v = this.vx * dir, key = from.i * 4096 + next.i;
    let run = this.run;
    if (!run || run.key !== key || this.sim.tick - run.tick > 30) run = this.run = { key, go: false, tick: 0 };
    run.tick = this.sim.tick;
    if (up && cap.prof && !fs.lift) return this._hopRun(from, next, feet, dir, run);
    const h1 = cap.h1 || cap.Hstand, v0 = Math.sqrt(2 * G * h1);
    let startX, vA, ok = false, late = false, single = false;
    if (up) {
      const edgeX = dir > 0 ? seg.x0 : seg.x1, len = seg.x1 - seg.x0, D0 = cap.halfW + 0.3;
      const rise = Math.max(0.5, feet - next.y), r = rise + 0.15;
      single = r + 0.25 < h1;
      const tc = this._tClear(r);
      const tLand = single ? (v0 + Math.sqrt(v0 * v0 - 2 * G * rise)) / G : 2 * v0 / G + 0.07 + Math.sqrt(2 * Math.max(0.2, 2 * h1 - rise) / G);
      vA = clamp((D0 + Math.min(4, len * 0.4)) / (tLand - tc), 3.5, Math.max(3.5, cap.vRun));
      const dEdge = dir * (edgeX - this.x), lo = D0 + tc * v, hi = Math.min(v * tLand - 1, lo + len - 3);
      ok = v > 2.5 && dEdge >= lo && dEdge <= (lo + hi) / 2 && hi > lo + 0.3 && dEdge >= v * tLand - len + 2;
      late = dEdge < lo;
      startX = edgeX - dir * (D0 + tc * vA + 5);
    } else {
      const drop = Math.max(0, next.y - from.y), T = (v0 + Math.sqrt(v0 * v0 + 2 * G * drop)) / G;
      vA = clamp(Math.abs(next.x - from.x) / T, 3, Math.max(3, cap.vRun));
      const ahead = dir * (from.x - this.x);
      ok = ahead <= 0 && ahead > -0.7 && v >= vA * 0.8;
      late = ahead <= 0;
      startX = from.x - dir * (2 + vA * 0.6);
    }
    // The run-up may spill off this surface onto ground that carries on at the same level (a ramp's foot).
    if (!fs.lift && (startX < fs.x0 + 0.7 || startX > fs.x1 - 0.7)) {
      const end = startX < fs.x0 ? fs.x0 : fs.x1, g = info.groundBelow(startX, fs.yAt(end) - 2);
      if (!g || g.hazard || Math.abs(g.top - fs.yAt(end)) > 1.2) startX = clamp(startX, fs.x0 + 0.7, fs.x1 - 0.7);
    }
    if (!run.go) {
      if (dir * (this.x - startX) < 0.6 || (!late && !ok && v > 0)) run.go = true;
      else return { jump: false, tx: startX, v: 0 };
    }
    if (ok && this.grounded) { this.run = null; return { jump: true, single }; }
    if (late) { run.go = false; return { jump: false, tx: startX, v: 0 }; }   // too slow or too late: round again
    return { jump: false, tx: this.x + dir * 6, v: vA * 1.1 };
  }

  // How high we can jump here without meeting a hazard (the spinner over the centre deck).
  _headroom() {
    const H = this.cap.Hstand;
    for (const h of [H, 5, 2.6]) if (h <= H + 0.01 && !this.info.inHazard(this.x, this.y - h, 1)) return h;
    return 0;
  }

  _plan(feet, gx, gy, want) {
    const g = this.graph, tick = this.sim.tick, info = this.info;
    const here = g.locate(this.x, feet);
    this.planTick = tick; this.planGX = gx; this.planGY = gy; this.here = here;
    if (here < 0) { this.path = null; return; }
    this.stats.replans++;
    const fail = this.edgeFail, doomed = this.dz > -Infinity, evac = want === 'evac', nodes = g.nodes;
    const occ = this.spacing > 0 ? this._crowd(g) : null, esc = doomed ? this._escape() : null;
    const dist = g.search(here, fail.size || doomed || occ ? (a, b, e) => {
      let p = 0;
      if (fail.size) { const f = fail.get(a * 4096 + b); if (f && f.until > tick) p += 30 * f.n; }
      if (doomed) p += this._doom(nodes[b].x, evac ? null : esc, b) * 0.5;
      if (occ && occ[b] && e.type !== WALK) p += 10 * occ[b];
      return p;
    } : null);
    // Goal: near the target (or at preferred range from it with a clear view), weighed against the walk.
    const R = want === 'flee' || !this.tgt || this.nerve === 'berserk' ? 0 : this.meleeFirst ? 0 : Math.min(this.prefRange, 14);
    let best = here, bs = Infinity;
    const cands = [];
    for (const n of g.nodes) {
      if (dist[n.i] === Infinity) continue;
      // Caught behind the line: the nearest way out, whatever else. Otherwise nowhere behind it, and the
      // condemned square only for good reason.
      if (evac) { if (n.x >= gx && dist[n.i] < bs) { bs = dist[n.i]; best = n.i; } continue; }
      if (doomed && (n.x < this.dz + 1 || this._doom(n.x, esc, n.i) >= 400)) continue;
      const d = Math.hypot(n.x - gx, (n.y - 1 - gy) * 1.2);
      const s = Math.abs(d - R) + dist[n.i] * 0.08 + (doomed ? this._doom(n.x) : 0);
      if (R > 0) cands.push([s, n]);
      else if (s < bs) { bs = s; best = n.i; }
    }
    if (R > 0 && cands.length) {
      cands.sort((a, b) => a[0] - b[0]);
      bs = Infinity;
      for (let i = 0; i < Math.min(5, cands.length); i++) {
        const [s, n] = cands[i];
        const v = s + (info.sees(n.x, n.y - 1, gx, gy) ? 0 : 10);
        if (v < bs) { bs = v; best = n.i; }
      }
    }
    this.path = g.pathTo(best);
    this.pathI = 0;
    // Already past the first node towards the second (it is just the nearest one): do not turn back for it.
    if (this.path.length > 1) {
      const n0 = g.nodes[this.path[0]], n1 = g.nodes[this.path[1]], e = g.edge(n0.i, n1.i);
      if (e && e.type === WALK && Math.abs(this.x - n1.x) < Math.abs(n0.x - n1.x) + 0.3) this.pathI = 1;
    }
  }

  _failEdge(a, b) {
    if (a < 0) return;
    this.stats.jumpFails++;
    const k = a * 4096 + b, f = this.edgeFail.get(k) || { n: 0, until: 0 };
    f.n++; f.until = this.sim.tick + 900;
    this.edgeFail.set(k, f);
  }

  _startJump(from, to, edge) {
    this.jump = { from, to, up: to.y < from.y - 0.4, gap: edge.type === JUMP && to.y >= from.y - 0.4, t: 0, st: { ph: 0 }, air: 0, boost: !!edge.boost, thru: !!edge.thru, down: edge.type === THRU };
    this.lineUp = 0;
    this.stats.jumps++;
  }

  // Execute a jump edge: the calibrated script vertically, and horizontally wait outside the landing surface
  // until above it, then go over. Modules help when it is falling short.
  _doJump(feet) {
    const j = this.jump, cap = this.cap, to = j.to, seg = to.seg, info = this.info;
    if (j.down) return this._doThru(feet);
    j.t++;
    if (!this.grounded) j.air++;
    const toY = this._nodeY(to);
    const surf = seg.lift ? toY : seg.yAt(clamp(this.x, seg.x0, seg.x1));
    const below = feet > surf + (this.vy < -3 ? 0.4 : -0.2);
    const needMore = j.noJet ? j.t < 6 : j.up ? feet > toY - 0.6 : j.gap ? Math.abs(to.x - this.x) > 1.5 && feet > toY - 2.5 : j.t < 6;
    let b = jumpButtons(cap.style, j.t - 1, this.vy, j.st, needMore);
    // Hydraulics: the hop was the letting go of jump; pressing it again would only load the springs for another.
    if (j.hydro) b &= ~BTN.JUMP;
    // Land well inside the surface, not on its lip.
    const inset = Math.min(1.6, (seg.x1 - seg.x0) / 2);
    let tx = clamp(to.x, seg.x0 + inset, seg.x1 - inset);
    // Coming up short beside the tier (a walker): lean into its side instead, to kick off it.
    const lean = cap.wallKick && !j.thru && j.up && below && j.t > 10 && this.vy > -6 && feet < toY + 1.9;
    if (below && j.up && !lean && !j.thru) {
      // Rise beside the landing surface (over our own, where there is one), then go over.
      const nx = this.x + this.vx * 0.15;
      if (nx > seg.x0 - 0.7 && nx < seg.x1 + 0.7) {
        const off = (cap.halfW || 0.6) + 0.55;
        tx = j.from.x < seg.x0 ? seg.x0 - off : seg.x1 + off;
        const fs = j.from.seg;
        if (!fs.lift && fs.x1 - fs.x0 > 1.2) tx = clamp(tx, fs.x0 + 0.5, fs.x1 - 0.5);
      }
    }
    const s = BotBrain.axis(tx - this.x, this.vx, Math.max(2, cap.vRun), 4, 0.25);
    if (cap.noAir) {
      // Off its wheels a rover only tilts: keep the throttle through the take-off, hands off while it rises (it
      // levels out, the front wheel up), and from the top on lean towards the landing and drive as it touches.
      if (j.thru) { if (this.grounded && j.t > 12 && Math.abs(to.x - this.x) > 0.4) b |= to.x > this.x ? BTN.RIGHT : BTN.LEFT; }
      else if (j.t < 4 || this.grounded || this.vy > 0) b |= j.to.x > j.from.x ? BTN.RIGHT : BTN.LEFT;
      this.nitro = false;
    } else if (s > 0) b |= BTN.RIGHT; else if (s < 0) b |= BTN.LEFT;
    if (cap.wallKick && j.up && !j.thru) {
      // Wall kick: touching the side of the landing tier (the walker remembers a wall for a few ticks), press
      // jump afresh, then hold it while rising (letting go cuts a jump short).
      const bv = this.mech.body && this.mech.body.v, side = j.from.x < seg.x0 ? 1 : -1;
      if (j.kick && this.vy < -2) b |= BTN.JUMP;
      else if (bv && Math.sign(bv[2]) === side && !this.grounded && j.t > 10 && below && this.vy > -5) {
        if (this.mech.prev & BTN.JUMP) b &= ~BTN.JUMP; else { b |= BTN.JUMP; j.kick = true; }
      }
    }
    // Falling short once the jump script is spent: the module helps (dash up, afterburner, grapple the edge).
    const spent = cap.style === 'multi' ? j.st.ph === 3 : j.t > 30;
    if (needMore && spent && this.vy > -2 && j.up) this.assist = { x: j.from.x < seg.x0 ? seg.x0 + 0.3 : seg.x1 - 0.3, y: toY - 0.3, up: true };
    else this.assist = null;
    // (Brushing a wall on the way down reads as ground under a foot: not landed while still falling fast.)
    if (j.t > 12 && this.grounded && this.vy < 5) {
      const ok = Math.abs(feet - toY) < 1.2 && this.x > seg.x0 - 0.8 && this.x < seg.x1 + 0.8;
      const backOnStart = Math.abs(feet - j.from.y) < 1.0;
      if (ok) { this.jump = null; this.pathI++; this.assist = null; }
      else if (!(cap.style !== 'multi' && backOnStart && j.t < 200)) { if (DEBUG) console.log('jumpfail landed', j.t, this.x.toFixed(1), feet.toFixed(1), 'to', to.x.toFixed(1), toY.toFixed(1)); this.jump = null; this._failEdge(j.from.i, to.i); this.path = null; this.assist = null; }
    } else if (j.t > 240) { this.jump = null; this.path = null; this.assist = null; }
    if (!this.grounded && this.vy > 1 && feet > toY + 0.3 && j.t > 20 && !info.fallSafe(this.x + this.vx * 0.3, this.y) && !seg.lift) {
      // A jump going wrong over the pit.
      if (DEBUG) console.log('jump abort pit', j.t, this.x.toFixed(1), feet.toFixed(1), 'to', to.x.toFixed(1), toY.toFixed(1));
      this.jump = null; this.path = null;
      return this._rescue();
    }
    return b;
  }

  // Down through a one-way deck: over the spot, down held until the feet are under the deck, then on to the landing.
  _doThru(feet) {
    const j = this.jump, to = j.to, cap = this.cap;
    j.t++;
    this.assist = null;
    const under = feet > j.from.y + 0.5;
    let b = under ? 0 : BTN.DOWN;
    const s = BotBrain.axis((under ? to.x : j.from.x) - this.x, this.vx, Math.max(2, cap.vRun) * 0.6, 4, 0.3);
    if (!cap.noAir || this.grounded) { if (s > 0) b |= BTN.RIGHT; else if (s < 0) b |= BTN.LEFT; }
    if (under && this.grounded && j.t > 6) {
      // Down: on the landing, or on something that was in the way (plan again from wherever this is).
      this.jump = null;
      if (Math.abs(feet - to.seg.yAt(clamp(this.x, to.seg.x0, to.seg.x1))) < 1.2) this.pathI++; else this.path = null;
    } else if (j.t > (under ? 240 : 50)) {
      // (Never went through: not a deck that lets a body by after all.)
      this.jump = null; this._failEdge(j.from.i, to.i); this.path = null;
    }
    return b;
  }

  // Airborne over a kill zone: steer for the nearest safe column, use any air jump and the module.
  _rescue() {
    const info = this.info, cap = this.cap;
    this.stats.rescues++;
    const sx = info.safeX(this.x, this.y);
    const tx = Number.isNaN(sx) ? this.x : sx + Math.sign(sx - this.x) * 1.5;
    let b = 0;
    const s = BotBrain.axis(tx - this.x, this.vx, Math.max(4, cap.vRun), 3, 0.3);
    if (s > 0) b |= BTN.RIGHT; else if (s < 0) b |= BTN.LEFT;
    b |= BTN.UP;
    if (cap.style === 'multi' && this.vy > 1 && (this.sim.tick & 7) < 3) b |= BTN.JUMP;   // air jump if one is left
    this.assist = { x: tx, y: this.y - 4 };
    return b;
  }

  // ---- aim and weapons -----------------------------------------------------------------------------------

  _weapons() {
    this.railHold = false;
    const braced = this.braced; this.braced = false;   // (the steady key, as of the last tick)
    if (!braced) this.scopeT = this.scopeOff = this.scopeLost = 0;
    const tg = this.tgt, me = this.mech, tick = this.sim.tick, pers = this.pers;
    // Stowed: blades trail behind, a little up, so they neither drag on floors nor snag platform edges.
    const stow = () => {
      const dir = this.jump ? Math.sign(this.jump.from.x - this.jump.to.x) || 1 : tick < this.stowSide.until ? this.stowSide.dir : this.vx > 0.5 ? -1 : this.vx < -0.5 ? 1 : Math.cos(this.aimAng) >= 0 ? 1 : -1;
      // (A rover hopping up a tier trails it level instead: tipped up it catches the underside of the tier above.)
      const want = Math.atan2(this.cap.noAir && (this.jump || this.run) ? 0 : -0.35, dir);
      const rate = pers.turn * (this.meleeW ? 2 : 1);
      const turn = clamp(angDiff(want, this.aimAng) * 0.3, -rate, rate);   // (easing into it)
      this.aimAng += turn;
      this.aimDist = 4;
      this._letGo();
      this.hand.vel = turn;   // (stopped half way by a target coming into sight, it runs down: _steer)
    };
    // Clearing a blocking crate: chop or shoot at it.
    if (this.smash) {
      const e = this.smash.ent, q = !e.gone && e.body.getPosition();
      if (!q || Math.hypot(q.x - this.x, q.y - this.y) > 5 * (me.scale || 1)) this.smash = null;   // (broken, or left behind)
      else if (tick > this.smashEnd) { this.smash = null; this.smashNext = tick + 600; }
      else this.smash.at = Math.atan2(q.y - this.y, q.x - this.x);
      if (!this.smash) this.smashEnd = 0;
    }
    if (this.smash && tick < this.smash.until && (!tg || tg.d > (this.spinW ? 4 : 8))) {
      this.sweepT++;
      const dir = this.smash.dir, ph = (this.sweepT % 24) / 24 - 0.5;
      const base = this.smash.at, want = this.meleeW ? base + dir * ph * 3 : base;
      this.aimAng += clamp(angDiff(want, this.aimAng), -pers.turn * 3, pers.turn * 3);
      this.aimDist = 2.5;
      this._letGo();
      let b = this.spinW ? this._spinAt(this.x + this.smash.dir * 2.5, this.y) : 0;
      for (const w of this.weapons) {
        if (w.scope) {   // (its laser goes on the crate first, as on anyone)
          if (braced || Math.abs(angDiff(base, w.part.ent.body.getAngle())) < 0.3) { this.braced = true; b |= BTN.BRAKE; }
          if (!this.braced || ++this.scopeT < SCOPE_CRATE) continue;
        }
        if (w.mode === 'chop' && me.energy > 20) b |= w.btn;
        else if ((w.mode === 'yank' || w.mode === 'punch' || w.mode === 'tap') && w.cd() === 0 && !(me.prev & w.btn) && w.minDist < 2) b |= w.btn;
        else if ((w.mode === 'auto' || w.mode === 'beam') && (w.free || me.energy > 20)) b |= w.btn;
      }
      return b;
    }
    // The blade runs itself (it ignores aim); a gun beside it gets the aim.
    const b0 = this.spinW ? this._spin(tg) : 0;
    if (this.spinW && this.weapons.length === 1) {
      // (But a hook or a harpoon is aimed: follow the target with it, so that it is not thrown out of nowhere.)
      if (this.hook) {
        if (tg && this.los) { this._steer(Math.atan2(tg.dy + tg.vy * tg.d / HOOK_SPEED, tg.dx + tg.vx * tg.d / HOOK_SPEED), tg.d); this.aimDist = clamp(tg.d, 1.5, 60); } else this._letGo();
      }
      return b0;
    }
    // Top up a half-empty magazine whenever nobody is in the sights.
    const quiet = !tg || !(this.los && tick - this.losTick < 30);
    let reload = 0;
    for (const w of this.weapons) {
      if (!w.ammo) continue;
      const am = w.ammo();
      if (quiet && !am.reload && am.n < am.max * 0.5 && !(me.prev & BTN.RELOAD)) reload = BTN.RELOAD;
    }
    if (reload) this.stats.fired.reloads = (this.stats.fired.reloads || 0) + 1;
    if (!tg) { stow(); return b0 | reload; }
    const d = tg.d, energy = me.energy;
    if (energy < 8) this.lowEnergy = true; else if (energy > 35) this.lowEnergy = false;
    // Thrusters keep fuel to stay airborne; a bot about to make a module-boosted jump saves up for it.
    const reserve = this.saveEnergy ? 1e9 : this.cap.thrust && !this.grounded ? 40 : 0;
    const losFresh = this.los && this.sim.tick - this.losTick < 30;
    const inMelee = this.meleeW && d < this.meleeW.range + 2.2;

    // Aim at where it reckons the shot will meet the target (perceived state), with gravity drop for lobbed shots.
    // The reckoning is only as good as its read of the target's velocity (_leadGain), and the aim then wobbles
    // round that point by its spread (_spread).
    const gun = this.weapons.find((w) => w.ranged && d < w.range * 1.6 && d > w.minDist) || null;
    let ax = tg.dx, ay = tg.dy;
    if (gun && !inMelee) {
      const [gx, gy] = this._leadGain(tick);
      // (A bullet leaves faster by the shooter's speed towards the target, Part.muzzleCarry; a bolt with half its velocity.)
      const speed = gun.speed + (gun.free ? gun.part.muzzleCarry(tg.dx / (d || 1), tg.dy / (d || 1), this.vx, this.vy) : 0);
      let t = d / speed;
      for (let i = 0; i < 2; i++) {
        const lx = tg.dx + (tg.vx - this.vx * gun.inherit) * t * gx, ly = tg.dy + (tg.vy - this.vy * gun.inherit) * t * gy;
        t = Math.hypot(lx, ly) / speed;
        ax = lx; ay = ly - 0.5 * G * gun.grav * t * t;
      }
      const [ox, oy] = this._spread(tick, Math.hypot(ax, ay));
      ax += ox; ay += oy;
    }
    const losNow = this.los && tick - this.losTick < 30;
    const ang = Math.atan2(ay, ax);
    let want;
    // (Nothing but guns: out of sight it keeps them pointed the way the target will come from, but for jumps.)
    const ready = !this.meleeW && !this.jump && !this.run && d < 40;
    const stowed = !inMelee && !ready && !(gun && (losNow || (gun.pierce && d < gun.range))) && !(this.trap && d < 12) && !(this.hook && this.meleeFirst && losNow && d < 24 && !this.jump) && (tg.d > 9 || this.jump);
    if (stowed) stow();
    else if (inMelee) {
      // Chop: sweep from above the target down through it, 24 ticks a stroke. Impulse is damage.
      this.sweepT++;
      // (A blade that only cuts one way (hint cw) always sweeps clockwise.)
      const s = this.meleeW && this.meleeW.cw ? 1 : tg.dx >= 0 ? 1 : -1, ph = (this.sweepT % 24) / 24 - 0.5;
      want = Math.atan2(tg.dy, tg.dx) + s * ph * 3;
      // (A blade in the hand is swung, not aimed: straight there.)
      this.aimAng += clamp(angDiff(want, this.aimAng), -pers.turn * 3, pers.turn * 3);
      this._letGo();
    } else this._steer(ang, d);
    if (!stowed) {
      this.aimDist = clamp(inMelee ? d : Math.hypot(ax, ay), 1.5, 60);
    }
    // About the angle the target subtends; patient bots wait until they are lined up, impatient ones fire early.
    // (Panicking: anywhere near will do.)
    const panic = this.panicking;
    const tol = (Math.atan2(0.6, Math.max(d, 1)) + 0.02) * lerp(1.6, 0.75, pers.patience) * (panic ? 3 : 1);

    let b = b0 | reload;
    if (tg.mech.invuln > 0) { this._loosen(); return b; }   // spawn-protected: line up, do not waste anything on it
    const following = !stowed && !inMelee && this.hand.T === 0 && tick >= this.noticeAt;
    this.steady = 0;
    // (The steady key stops a rover: not in a jump or its run-up, nor with the Scour close behind.)
    const rolling = this.rover && (this.jump || this.run || this.x < this.dz + 8);
    if (!stowed && !inMelee && !panic && !rolling && this._scope(ang, d, tol, following, losNow, braced)) { this.braced = true; b |= BTN.BRAKE; }
    for (const w of this.weapons) {
      let fire = false;
      if (stowed && w.mode !== 'mine') {   // only traps get dropped on the move
        if (w.mode === 'charge') w.hold = 0;   // (the trigger is up: a charge under way is gone, start afresh)
        w.held = 0;
        continue;
      }
      // Turreted weapons fire along the barrel, which lags the aim: judge the barrel when there is one.
      const barrel = w.noAim ? ang : w.part.ent && w.part.ent.body ? w.part.ent.body.getAngle() : this.aimAng;
      const err = Math.abs(angDiff(ang, barrel));
      const settled = !w.ranged || (panic && losNow) || this._hold(w, err, d, tol, following && (losFresh || (w.pierce && d < w.range)), braced && this.braced);
      switch (w.mode) {
        case 'spin': {
          if (w.burn) { fire = d < w.part.meta.range * me.scale + 2 && w.part.burnReady() && energy > 45 + reserve && !(me.prev & w.btn) && this.rng() < 0.08; break; }
          if (!w.tech) break;
          const p = w.part, ir = p.meta.iaido.r * me.scale, sr = p.meta.strike.range * me.scale;
          if (w.hold > 0) { fire = --w.hold > 0; break; }   // a Whirlwind under way
          if (!losFresh || me.prev & w.btn) break;          // a tap is let go the tick after
          if (d < ir * 0.85 && p.iaidoReady() && energy > p.meta.iaido.energy + 5 + reserve) fire = true;
          else if (d > ir && d < sr * 0.9 && p.strikeReady() && this.onT >= HOOK_HOLD && energy > p.meta.strike.energy + 10 + reserve && this.rng() < (0.03 + 0.05 * pers.aggression) * lerp(0.5, 1.5, this.skill.blade)) {
            fire = true;
            b = (b | BTN.BRAKE) & ~(BTN.SPIN_CW | BTN.SPIN_CCW);
          } else if (d > ir + 1 && d < 14 && energy > 60 + reserve && this.rng() < 0.01 * pers.aggression) { w.hold = 45; fire = true; }
          break;
        }
        case 'beam':
          // A ray: hold it on the target while it is in reach and there is charge to burn.
          fire = settled && losFresh && err < tol * 1.5 && d < w.range + 1.5 && (!this.lowEnergy || panic) && energy > 10 + reserve && !this._barred(w, d);
          if (fire) this.stats.fireTicks++;
          break;
        case 'chop':
          fire = d < w.range + 1.6 && !this.lowEnergy && energy > 15 + reserve;
          break;
        case 'yank': case 'punch':
          fire = d < w.range + 0.8 && w.cd() === 0 && energy > 14 + reserve && !(me.prev & w.btn) && (w.mode === 'yank' || err < 0.6);
          break;
        case 'mine': {
          // Drop mines when someone is closing in or chasing, and now and then where fights happen.
          const closing = tg.dx * (tg.vx - this.vx) + tg.dy * (tg.vy - this.vy) < -2;
          const ok = w.cd() === 0 && energy > 25 + reserve && !(me.prev & w.btn) && d > 3.2;
          // Takeoff spots are the chokepoints of this map: leave a mine behind when jumping from one.
          const choke = this.jump && this.jump.t < 3 && d < 30 && tick - w.last > 300;
          fire = ok && ((d < 9 && closing) || (this.retreating && d < 14) || choke || (d < 22 && tick - w.last > 480 && this.rng() < 0.03));
          if (fire) w.last = tick;
          break;
        }
        case 'charge': {
          const c = w.charge();
          // (A burst all round, the Nova's: let go once the target is well inside what it would reach now.)
          const reach = w.noAim && w.part.novaRadius ? w.part.novaRadius(c * w.part.most()) * 0.8 : w.range * 1.4;
          const aimed = losFresh && err < tol * 1.5 && d < reach;
          if (w.hold > 0) {
            // It charges while it follows the target, and lets go only with the aim held on it: once charged, or with
            // what there is after holding for too long or when a leaking charge has stopped climbing short of full. With
            // the target long out of sight, the charge is thrown away.
            if (c > w.peak + 0.005) { w.peak = c; w.peakT = tick; }
            const stalled = c < w.minC && w.hold > 60 && tick - w.peakT > 60;
            const release = (settled && aimed && (c >= w.minC || w.hold > w.holdMax || stalled) && !this._barred(w, d)) || (!losFresh && w.hold > 150);
            fire = !release;
            w.hold = fire ? w.hold + 1 : 0;
            if (release) { this.stats.shots++; w.held = 0; }
          } else {
            const need = w.startE ? Math.min(w.startE * me.maxEnergy, 120) : 45;
            if (losFresh && tick >= this.noticeAt && d < w.range * 1.4 && w.cd() === 0 && energy > need + reserve && !this.lowEnergy) { fire = true; w.hold = 1; w.peak = c; w.peakT = tick; }
          }
          break;
        }
        case 'rail': {
          // Every tick of charge is paid for and letting go throws it away, and full, the gun fires by itself. So:
          // start only with the aim held, in range, with the charge in the tank and a margin, and no pit behind to be kicked
          // into; then keep the trigger down until the round is gone (the aim tracks the target meanwhile), giving up
          // only on a stall (an empty battery), a target long out of sight, or an aim that was thrown off and is not
          // back by the time the gun is about to go off.
          const am = w.ammo ? w.ammo() : null, loaded = !am || (am.n > 0 && !am.reload);
          if (w.hold > 0) {
            if (!loaded) { w.hold = 0; w.held = 0; this.stats.shots++; break; }
            fire = w.hold < 150 && (losFresh || w.hold < 60) && (w.held > w.need / 2 || w.charge() < 0.85);
            w.hold = fire ? w.hold + 1 : 0;
            break;
          }
          const cost = w.part.meta.energy || 30, kick = w.part.meta.gun?.recoil || 0;
          const thrown = kick >= 12 && this.info && !this.info.fallSafe(this.x - Math.sign(Math.cos(barrel)) * (3 + kick * 0.4), this.y);
          if (loaded && w.cd() === 0 && losFresh && !thrown && settled && err < tol * w.tol * 3 && d < w.range * 1.3 && d > w.minDist
            && energy > cost + 10 + reserve && !this.lowEnergy && !this._barred(w, d)) { fire = true; w.hold = 1; }
          break;
        }
        case 'tap': {
          const aimed = settled && losFresh && err < tol * 1.6 && d < w.range * 1.4 && d > w.minDist;
          fire = aimed && w.cd() === 0 && (!this.lowEnergy || panic) && energy > 8 + reserve && !(me.prev & w.btn) && (w.rest <= 0 || panic) && !this._barred(w, d);
          if (w.rest > 0) w.rest--;
          if (fire) { this.stats.shots++; if (++w.burst > 3 + 4 * pers.burst && !panic) { w.burst = 0; w.rest = 20 + Math.floor(this.rng() * 40); } }
          break;
        }
        default: {   // auto
          // A hard-kicking gun (a Sawed-Off throws a hover ten m/s) is not fired with a kill zone behind the bot.
          const kick = w.part.meta.gun?.recoil || 0;
          const backX = this.x - Math.sign(Math.cos(barrel)) * (3 + kick * 0.4);
          const thrown = kick >= 12 && this.info && !this.info.fallSafe(backX, this.y);
          const aimed = settled && (losFresh || (w.pierce && d < w.range)) && !thrown && err < tol * w.tol && d < w.range * 1.4 && d > w.minDist;
          if (w.rest > 0) w.rest--;
          else if (aimed && (w.free || ((!this.lowEnergy || panic) && energy > 5 + reserve)) && !this._barred(w, d)) {
            fire = true;
            // Bursts, for guns that spray; a slow gun just keeps its trigger down.
            if (w.rapid && !w.latch && !panic && ++w.burst > 40 * pers.burst) { w.burst = 0; w.rest = 8 + Math.floor(this.rng() * 20); }
          } else w.burst = 0;
          if (fire) this.stats.fireTicks++;
        }
      }
      // A latched gun keeps its trigger down through a short wobble (WEAPON_HINTS latch) while the target is in sight and reach.
      if (w.latch) {
        if (fire) w.lastOn = tick;
        else if (tick - w.lastOn <= w.latch && losFresh && d < w.range * 1.5 && !this.lowEnergy && (w.free || energy > 5 + reserve)) fire = true;
      }
      if (fire) { b |= w.btn; if (!(me.prev & w.btn)) this.stats.fired[w.mode] = (this.stats.fired[w.mode] || 0) + 1; }
      // Charging a railgun (most of a second): stand still and let the barrel settle, or the volley goes wide.
      if (fire && w.mode === 'rail' && w.hold > 1) this.railHold = true;
    }
    return b;
  }

  // ---- the hand on the aim -------------------------------------------------------------------------------

  // One tick of bringing the aim to `want` (d: metres to the target). Nothing until the target has been noticed. Then,
  // far off it, a swing: it speeds up and slows down into the target, longer for a larger angle, and lands short or past
  // by a share of the way, which a second, smaller one puts right. On it, the aim follows on a spring that knows the
  // target's pace only as it has been lately, so a steady runner is tracked and a sudden turn is not.
  _steer(want, d) {
    const h = this.hand, tick = this.sim.tick, sk = this.skill;
    if (tick < this.noticeAt) { h.T = 0; h.last = null; h.ff = 0; h.vel *= 0.8; this.aimAng += h.vel; this.onT = 0; return; }
    const moved = h.last === null ? 0 : clamp(angDiff(want, h.last), -0.12, 0.12);   // (7 rad/s: past that the eye loses it)
    h.last = want;
    const err = angDiff(want, this.aimAng);
    if (h.T === 0 && Math.abs(err) > Math.max(SWING_AT, 2.4 / Math.max(d, 1))) {
      const quick = 0.13 + 0.014 / this.pers.turn, part = Math.sqrt(Math.abs(err) / Math.PI);   // about 0.23 s at mid skill
      h.t = 0; h.T = Math.max(6, Math.round(60 * quick * (0.5 + 1.3 * part)));
      h.from = this.aimAng; h.span = err;
      h.miss = clamp(err * lerp(0.16, 0.04, sk.precision) * (0.4 + 0.6 * this.rng()) * (this.rng() < 0.65 ? -1 : 1), -0.3, 0.3);
    }
    if (h.T > 0) {
      h.span += moved;
      const s = ++h.t / h.T, at = h.from + (h.span + h.miss) * s * s * s * (10 + s * (6 * s - 15));
      h.vel = at - this.aimAng; this.aimAng = at;
      if (h.t >= h.T) { h.T = 0; h.vel = 0; h.ff = moved * 0.6; }
      this.onT = 0;
      return;
    }
    h.ff += (moved - h.ff) * lerp(0.1, 0.25, sk.reflex);
    const w = lerp(13, 24, sk.reflex) / 60;
    h.vel += w * w * err + 2 * w * (h.ff - h.vel);
    this.aimAng += h.vel;
    if (this.los && Math.abs(err) < 0.8 / Math.max(d, 1) + 0.05) this.onT++; else this.onT = 0;
  }

  // The aim is being used for something else (stowed, chopping): it comes back to a target with a swing.
  _letGo() { const h = this.hand; h.T = 0; h.last = null; h.vel = 0; h.ff = 0; this._loosen(); }
  _loosen() { for (const w of this.weapons) w.held = 0; this.onT = 0; this.steady = 0; }

  // Whether the scope is up this tick (the steady key: the laser comes on, for the other side to see, and the gun creeps).
  // It goes up once the barrel has come to rest roughly on a target in sight and in reach, and then it stays up, through
  // shots, reloads and a target that slips off it for a moment. It comes down when the target outruns the creep (it
  // would never catch up), has been out of sight for a while, or is somewhere that takes a swing to get to.
  _scope(ang, d, tol, following, losNow, braced) {
    const w = this.weapons.find((x) => x.scope && d <= x.range * (braced ? 1.5 : 1.4) && d >= x.minDist * (braced ? 0.8 : 1));
    if (!w) return false;
    const body = w.part.ent.body, off = Math.abs(angDiff(ang, body.getAngle())), grip = this._grip(w, d, tol);
    if (!braced) {
      const am = w.ammo ? w.ammo() : null;
      if (am && am.reload && am.reload < 0.5) return false;
      return following && losNow && off < grip && Math.abs(body.getAngularVelocity()) < 2;
    }
    this.scopeT++;
    this.scopeOff = off < grip * 2.5 ? 0 : this.scopeOff + 1;
    this.scopeLost = losNow ? 0 : this.scopeLost + 1;
    if (this.scopeT < SCOPE_MIN) return true;
    return this.hand.T === 0 && this.scopeOff < SCOPE_CATCH && this.scopeLost < SCOPE_LINGER;
  }

  // Whether the ground is right in front of the muzzle on the line it points along (the core sees over a lip, the gun under
  // it does not; a long barrel propped on the floor). Looked at every few ticks, and only by a gun about to fire. Barred
  // for a third of a second, it stops holding its ground and goes for a clear line (_move).
  _barred(w, d) {
    const tick = this.sim.tick;
    if (w.pierce || w.noAim || !w.part.ent || !w.part.ent.body) return false;
    if (tick >= w.lookAt || tick < w.lookAt - 6) {
      const body = w.part.ent.body, p = body.getPosition(), a = body.getAngle(), r = Math.min(d * 0.6, 10);
      const was = w.barred;
      w.lookAt = tick + 6;
      w.barred = !!this.sim.raycast(p.x, p.y, p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, (e) => e.isGround);
      if (!w.barred) w.barredAt = tick;
      else if (!was) w.barredAt = Math.max(w.barredAt, tick - 6);
      if (w.barred && tick - w.barredAt > 20) this.unmask = tick + 60;
    }
    return w.barred;
  }

  // How far off the barrel may be and still count as on the target (about a metre, more for a wide gun), and how far
  // before the hold is gone.
  _grip(w, d, tol) { return Math.max(tol * w.slack * 0.7, Math.atan2(1, Math.max(d, 1)) + 0.03); }
  _lose(w, d, tol) { return Math.max(tol * w.slack * 1.2, this._grip(w, d, tol) * 3); }

  // Whether the aim has been held on the target long enough for this gun to fire. The hold builds while the barrel is on
  // it (a scoped gun's only while it is steadied, so the laser is on for all of it), runs down while it is a little off
  // and is gone when it is thrown off or the target is out of sight (following false). A gun that sprays
  // goes on, once it has started, as long as it is roughly there. After a shot that takes a while to come round, it settles again meanwhile.
  _hold(w, err, d, tol, following, braced) {
    const n = w.ammo ? w.ammo().n : 0, cd = w.cd();
    // (Within a few metres the target fills the view, and a gun with no scope is up on it sooner.)
    const need = w.scope ? w.need : w.need * lerp(0.6, 1, clamp((d - 3) / 5, 0, 1));
    if (w.cycle >= 15 && w.mode !== 'charge' && (n < w.n0 || cd > w.cd0 + 0.3)) w.held = Math.min(w.held, Math.max(0, need - w.cycle * 0.8));
    w.n0 = n; w.cd0 = cd;
    if (!following || err > this._lose(w, d, tol) || (w.scope && !braced)) w.held = 0;
    else if (err < this._grip(w, d, tol)) w.held = Math.min(w.held + 1, w.need);
    else if (w.held < need || !(w.mode === 'beam' || (w.rapid && w.mode === 'auto'))) w.held = Math.max(0, w.held - 0.5);
    this.steady = Math.max(this.steady, Math.min(1, w.held / need), w.scope && braced && err <= this._lose(w, d, tol) ? 0.7 : 0);
    return w.held >= need;
  }

  // How much of the true lead it gives on each axis this tick: 1 is perfect. A habit of its own (leadBias) plus a
  // slow drift, both smaller the better it reads velocity (skill.lead) and the longer it has watched (steady).
  _leadGain(tick) {
    const f = this.leadF, calm = lerp(1, 0.5, this.steady), a = this.leadDrift * calm, b = 1 + this.leadBias * calm;
    return [
      Math.max(0, b + Math.sin(tick * f[0] + this.noiseC) * a),
      Math.max(0, b + Math.sin(tick * f[1] + this.noiseD) * a),
    ];
  }

  // Where its aim actually is against the point it means to hit: an offset of up to about spreadM metres, a slow
  // sway with a faster tremor on top, calmer the longer it has held the aim there, never more than a third of the way to the target (close up it is the
  // blade's job, and an aim flipped round is no aim at all).
  _spread(tick, dist) {
    const A = this.noiseA, B = this.noiseB, C = this.noiseC, D = this.noiseD;
    const k = Math.min(this.spreadM * lerp(1, STEADIED, this.steady), dist / 3) / 1.9 * (this.panicking ? 2.5 : 1);
    return [
      (Math.sin(tick * 0.061 + A) + Math.sin(tick * 0.023 + B) * 0.6 + Math.sin(tick * 0.21 + C) * 0.3) * k,
      (Math.sin(tick * 0.053 + D) + Math.sin(tick * 0.029 + A) * 0.6 + Math.sin(tick * 0.19 + B) * 0.3) * k,
    ];
  }

  // ---- power ---------------------------------------------------------------------------------------------
  //
  // Nothing to press: every powered part follows the charge (shared/upgrades.js).
  _powerKeys() { return 0; }

  // The build this bot fields with `budget` points: the same archetype and the same picks every time it is asked,
  // so a bot grows one build over its lives (game.js asks whenever its points change).
  buildFor(budget) {
    this._buildSeed ??= Math.floor(this.rng() * 4294967296) >>> 0;
    return this.chooseLoadout(mulberry32(this._buildSeed), budget);
  }

  // A run is over (game.js): `rate` is its score per level (the run's score over the lobby's lives), `avg` the
  // lobby's average score per level (null: none yet), `taken` the builds the other bots are growing. One bad run is
  // bad luck; LOW_RUNS in a row under the average, well under it together, means the idea is not working: drop it
  // for one nobody else is trying (the next spawn grows that one from the start). Returns the new archetype, or null.
  runOver(rate, avg, taken) {
    const runs = (this.runRates ||= []);
    runs.push(Number(rate) || 0);
    if (runs.length > LOW_RUNS) runs.shift();
    const bar = avg != null && avg > 0 ? avg : LOW_RUN_FLOOR;
    if (runs.length < LOW_RUNS || runs.some((r) => r >= bar) || runs.reduce((t, r) => t + r, 0) / runs.length >= bar * LOW_RUN) return null;
    const next = this.switchBuild(taken);
    if (next) this.runRates = [];   // the new build starts with a clean record
    return next;
  }

  // Swap to another archetype that suits this personality and is not in `taken` (nor the current one), with
  // fresh picks inside it. Null when there is none to go to.
  switchBuild(taken = new Set()) {
    const options = this._archetypes(() => 0.5).filter(([name, w]) => w > 0 && name !== this.archetype && !taken.has(name));
    if (!options.length) return null;
    let r = this.rng() * options.reduce((t, x) => t + x[1], 0), next = options[0][0];
    for (const [name, w] of options) { r -= w; if (r <= 0) { next = name; break; } }
    this._archPick = next;
    this.archetype = next;                                  // claimed now, so another bot ending a run does not pick it too
    this._buildSeed = Math.floor(this.rng() * 4294967296) >>> 0;
    return next;
  }

  // [name, weight for this personality, build] for every archetype. The first fourteen fit 12 points with room
  // for a material, the other nine want up to 15 (a run's last lives); costs in the margin (body upgrades add 2,
  // materials 0-2). A build may give a frame size (size), and the order to buy it in when short of points (order).
  _archetypes(rand) {
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const a = this.basePers ? this.basePers.aggression : this.pers.aggression;
    // Big blades go on legs (a hover has to hang 3 m up to swing one, out of reach of anything on the ground);
    // a rover (low, tilting, no drive in the air) gets guns. Ballast cores are left out: they cut a walker's 5 m jump below the 4.5 m between tiers.
    const blade = ['jumpJets', 'springLegs'], legs = ['walker', 'jumpJets', 'springLegs'];
    const wheels = ['rover'], any = ['hover', ...legs, ...wheels];
    const ARCH = [
      // Striker: the big blade and a hot reactor to spin it.
      ['striker', a, () => ({ body: pick(blade), modules: ['dash'], weapons: ['bigSword'], reactor: 'plutonium', battery: 'capacitor' })],        // 3+1+3+2 = 9
      // Berserker: cesium burns the hull over time, so it is only for those who close fast and never let go.
      ['berserker', a > 0.75 ? a * 0.6 : 0, () => ({ body: pick(['hover', 'walker']), modules: ['dash'], weapons: ['sword'], reactor: 'cesium', battery: 'capacitor' })], // 1+1+6+2 = 10
      // Tank: a hover behind a hardened field, with the battery to feed it.
      ['tank', (1 - a) * 0.7, () => ({ body: 'hover', modules: ['dash', 'shieldHard'], weapons: ['sword', 'gun'], battery: 'capacitor', material: 'titanium' })], // 1+1+1+4+2+2 = 11
      // Skirmisher: fast repulsors and blink dashes; hit and get out.
      ['skirmisher', 0.3 + (1 - a) * 0.3, () => ({ body: 'hoverHO', modules: ['blinkDash'], weapons: ['sword'], reactor: 'plutonium' })], // 2+3+1+3 = 9
      // Runner: springy legs and a big blade, fed by a tank that drinks the hits it takes.
      ['runner', 0.4, () => ({ body: pick(['jumpJets', 'springLegs']), modules: ['dash'], weapons: ['bigSword'], reactor: 'astrophage', battery: 'capacitor' })], // 2+1+3+2+2 = 10
      // Hookblade: a grappling hook drags the target onto the blade and holds it there.
      // Half of them carry the Harpoon (the hook's upgrade): it spears the target and yanks it in by itself.
      ['hookblade', 0.2 + a * 0.4, () => (rand() < 0.5
        ? { body: pick(['hover', 'walker']), modules: [pick(['grapple', 'harpoon']), 'dash'], weapons: ['sword'], battery: 'capacitor' }       // 2-4+1+1+2 = 6-8
        : { body: pick(blade), modules: [pick(['grapple', 'harpoon']), 'dash'], weapons: ['bigSword'], battery: 'capacitor' })],               // 2+2-4+1+3+2 = 10-12
      // Paladin: walks a blade in behind an Aegis Plate turned to whoever is shooting.
      ['paladin', 0.35, () => (rand() < 0.5
        ? { body: pick(['hover', 'walker']), modules: ['aegis', 'dash'], weapons: ['sword'], battery: 'capacitor' }         // 2+1+1+2 = 6
        : { body: pick(blade), modules: ['aegis', 'dash'], weapons: ['bigSword'], battery: 'capacitor' })],                 // 2+2+1+3+2 = 10
      // Duelist: a blade for close work, a sidearm for the approach, a field for the trade.
      ['duelist', 0.5, () => ({ body: pick(['hover', 'jumpJets']), modules: ['dash', 'shield'], weapons: ['sword', pick(['gun', 'plasma'])], battery: 'capacitor' })], // 1+1+3+2 (+2) = 9
      // Gunner: a hose of small rounds (no energy needed), a field to stand behind. On a hover only: the SMG's
      // stick and the minigun's drum hang below a walker's or rover's hull and prop the barrel up off the floor,
      // so on the ground they cannot be levelled at a target standing on the same floor (the cannon likewise).
      ['gunner', 0.8, () => (rand() < 0.5
        ? { body: pick(['hover', 'hoverHO']), modules: ['dash', 'shield'], weapons: ['smg', 'none'] }                           // 2+3 (+2) = 7
        : { body: 'hover', modules: ['dash', 'shield'], weapons: ['minigun', 'none'], battery: 'capacitor' })],                 // 4+3+2 = 9
      // Trooper: the plain gun on anything that moves, with a field and nanobots.
      // (Short of points the field comes before better legs: it is half the idea.)
      ['trooper', 0.6, () => ({ body: pick(any), modules: ['dash', 'shield'], weapons: [pick(['gun', 'gun', 'buzzsaw']), 'none'], order: ['w0', 'm0', 'm1'] })], // 1-5+3 (+2) = 6-10
      // Brawler: a shotgun wants to be in your face; nanobots patch it up between rushes.
      ['brawler', 0.3 + a * 0.6, () => ({ body: pick([...legs, ...wheels]), modules: ['dash', 'repair'], weapons: [pick(['shotgun', 'shotgun', 'sawedOff', 'scrapCannon'])] })], // 3-6+3 (+2) = 6-11
      // Sniper: three heavy rounds from as far away as it can get; a sidearm for whoever gets close.
      ['sniper', 0.3 + (1 - a) * 0.6, () => ({ body: pick(['hover', 'jumpJets', 'walker', 'rover']), modules: ['dash'], weapons: ['sniper', 'gun'] })], // 3+1+1 (+2) = 7
      // Artillery: slugs and shells that shove what they hit.
      ['artillery', 0.4, () => (rand() < 0.5
        ? { body: pick(['rover', 'walker', 'jumpJets']), modules: ['dash', 'shield'], weapons: ['heavy', 'none'] }   // 2+3 (+2) = 7
        : { body: 'hover', modules: ['dash'], weapons: ['cannon', 'none'], battery: 'capacitor' })],                              // 4+1+2 = 7
      // Energy: a beam or a pulse gun, and the reactor and battery it takes to feed one.
      ['energy', 0.7, () => ({ body: pick(['hover', 'walker', 'jumpJets', 'rover']), modules: ['dash'], weapons: [pick(['beam', 'pulse', 'plasma', 'plasmaBall'])], reactor: 'plutonium', battery: 'capacitor' })], // 1-4+1+3+2 (+2) = 7-12
      // The builds below want more than 12 points: short of them they are bought piece by piece (chooseLoadout), in
      // their `order` where they give one, and they grow into themselves over a run.
      // Twin miniguns: a minigun in each hand on a hover. Short of points the second gun comes before the battery,
      // each as far up the tree as the points reach (one SMG, then a plain gun beside it, ...).
      ['twinMinigun', 0.5, () => ({ body: 'hover', modules: ['dash'], weapons: ['minigun', 'minigun'], battery: 'capacitor', order: ['w0', 'm0', 'w1', 'body', 'battery'] })], // 6+1+6+2 = 15
      // Colossus: a hover on the Colossus frame with a sword to match it, a titanium hull and the reactor to spin it.
      // The frame is the idea, so it comes right after the blade and the dash, a step at a time.
      ['colossus', 0.5, () => ({ body: 'hover', size: 2, modules: ['dash'], weapons: ['sword'], material: 'titanium', battery: 'capacitor', reactor: 'plutonium', order: ['w0', 'm0', 'size', 'battery', 'reactor'] })], // 1+1+4+2+3 (+2) = 13
      // Railgunner: holds the trigger through the charge from as far off as it can see. Short of points it is a
      // sniper (the railgun's ancestors) with the battery and the reactor still to come.
      ['railgunner', 0.3 + (1 - a) * 0.5, () => ({ body: pick(['hover', 'walker']), modules: ['dash'], weapons: ['railgun', 'none'], reactor: 'plutonium', battery: 'capacitor' })], // 9+1+3+2 = 15
      // Reaver: the greatsword, on legs that jump, with a hot reactor to spin it.
      ['reaver', 0.2 + a * 0.5, () => ({ body: pick(blade), modules: ['dash'], weapons: ['greatsword'], reactor: 'plutonium', battery: 'capacitor' })], // 2+1+5+3+2 = 13
      // Samurai: a katana (or the nodachi on legs, or a pair) and the techniques on its key; the battery pays for them.
      ['samurai', 0.5, () => {
        const k = pick(['katana', 'twinKatana', 'nodachi']);
        return { body: k === 'nodachi' ? pick(blade) : pick(['hover', 'hoverHO', 'jumpJets']), modules: ['dash'], weapons: [k], battery: 'capacitor', reactor: 'plutonium' };
      }],                                                                                                                       // 0-2+1+3-5+2+3 = 9-13
      // Stormcaller: Ball Lightning's two lighter upgrades: a Storm Cell parked in the target's path, or Chain
      // Lightning for a crowd. Short of points, a plain Ball Lightning (then the pistol).
      ['stormcaller', 0.5, () => ({ body: pick(['hover', 'walker', 'jumpJets']), modules: ['dash'], weapons: [pick(['plasmaStorm', 'plasmaChain'])], reactor: 'plutonium', battery: 'capacitor', order: ['w0', 'm0', 'battery', 'reactor'] })], // 6+1+3+2 (+2) = 12-14
      // Assassin: a cloak to close in unseen and an Arm Blade (or the Titan Arm) for when it gets there; the battery
      // pays for the cloak's drain and the power strokes. Short of points the cloak comes first: it is the idea.
      ['assassin', 0.2 + a * 0.5, () => ({ body: pick(['hover', 'hoverHO', 'jumpJets']), modules: ['cloak', 'dash'], weapons: [pick(['armBlade', 'armBlade', 'armTitan'])], battery: 'capacitor', order: ['m0', 'w0', 'm1', 'battery'] })], // 3-6+2+1+2 (+2) = 8-13
      // Phantom: a Sine Wave that shoots through walls, a cloak to slip out of sight, and the reactor to feed both.
      ['phantom', 0.3 + (1 - a) * 0.3, () => ({ body: pick(['hover', 'hoverHO']), modules: ['cloak', 'dash'], weapons: ['plasmaSine', 'none'], reactor: 'plutonium', battery: 'capacitor', order: ['w0', 'm0', 'reactor', 'm1', 'battery'] })], // 3+2+1+3+2 (+2) = 11-13
      // Gargantua: the enormous ball on a hover, and the reactor and battery it takes to fill one (short of them it
      // is never bought: the reactor and battery come first, then the gun as far up its tree as the rest reaches).
      ['gargantua', 0.3 + (1 - a) * 0.3, () => ({ body: 'hover', modules: ['dash'], weapons: ['plasmaGargantua', 'none'], reactor: 'plutonium', battery: 'capacitor', order: ['reactor', 'battery', 'w0', 'm0'] })], // 8+1+3+2 = 14
      // The actives (shared/parts/modules/actives.js, dashactives.js): no energy, a cooldown each.
      // Juggernaut: jumps on the target with a Slam and grinds it with a Saw Ring and a big blade. (No dash: the legs first.)
      ['juggernaut', 0.2 + a * 0.4, () => ({ body: pick(blade), modules: ['slam', 'sawRing'], weapons: ['bigSword'], battery: 'capacitor', order: ['body', 'w0', 'm0', 'm1', 'battery'] })], // 2+2+3+3+2 = 12
      // Saboteur: an EMP to strip fields, cloaks and charges, and an Afterimage to slip the reply.
      ['saboteur', 0.4, () => ({ body: pick(['hover', 'hoverHO', 'jumpJets']), modules: ['afterimage', 'emp'], weapons: [pick(['plasma', 'smg', 'gun', 'shotgun'])], order: ['w0', 'm1', 'm0'] })], // 0-2+2+2+1-3 = 5-9
      // Bulwark: a shotgun or a heavy gun up close, a Recall out of a bad trade and a patch for after.
      ['bulwark', 0.3 + (1 - a) * 0.3, () => ({ body: pick([...legs, 'rover']), modules: ['recall', 'emergencyPatch'], weapons: [pick(['shotgun', 'heavy', 'scrapCannon'])], material: 'titanium', order: ['w0', 'm1', 'm0'] })], // 0-2+3+2+3-6 (+2) = 8-15
      // Marksman: one heavy round, made heavier by an Overcharge, with a dash to keep the range.
      ['marksman', 0.3 + (1 - a) * 0.4, () => ({ body: pick(['hover', 'walker', 'jumpJets']), modules: ['dash', 'overcharge'], weapons: [pick(['sniper', 'heavy', 'cannon']), 'none'], order: ['w0', 'm1', 'm0'] })], // 0-2+1+3+3-4 = 7-10
      // Warden: a hose of rounds and a Field Burst that throws back whoever closes in, and whatever they shot.
      ['warden', 0.4, () => ({ body: pick(['hover', 'walker', 'rover']), modules: ['dash', 'fieldBurst'], weapons: [pick(['smg', 'gun', 'buzzsaw', 'plasmaScatter']), 'none'], order: ['w0', 'm1', 'm0'] })], // 0+1+2+1-4 = 4-7
    ];
    // Skills tilt the choice: a good swordsman leans to the blades, a good shot to the guns.
    const sk = this.skill, blades = lerp(0.5, 1.6, sk.blade), guns = lerp(0.5, 1.6, (sk.precision + sk.lead) / 2);
    for (const x of ARCH) x[1] *= BLADE_ARCH.has(x[0]) ? blades : MIXED_ARCH.has(x[0]) ? (blades + guns) / 2 : guns;
    return ARCH;
  }

  // The archetype a roster slot leans to: slot n takes the n-th of SLOT_ORDER (round and round), or the next one
  // after it that this personality will play (a weight above 0). Null for a bot with no slot.
  _slotArch(ARCH) {
    if (this.slot == null) return null;
    const order = [...SLOT_ORDER.filter((n) => ARCH.some((x) => x[0] === n)), ...ARCH.map((x) => x[0]).filter((n) => !SLOT_ORDER.includes(n))];
    for (let i = 0; i < order.length; i++) {
      const name = order[(this.slot + i) % order.length], x = ARCH.find((y) => y[0] === name);
      if (x && x[1] > 0) return x;
    }
    return null;
  }

  // This bot's build, from an archetype that suits its personality; on fewer than 12 points it is bought in
  // order of what matters (see below). (normalizeLoadout trims anyway, so parts that are missing or parked
  // degrade gracefully.)
  chooseLoadout(rand = this.rng, budget = BUDGET) {
    const has = (id) => !!PARTS[id];
    const ARCH = this._archetypes(rand);
    const total = ARCH.reduce((t, x) => t + x[1], 0);
    let r = rand() * total, arch = ARCH[0];
    for (const x of ARCH) { r -= x[1]; if (r <= 0) { arch = x; break; } }
    // A build switched to after a poor run (switchBuild) overrides the draw; the draw still happens, so the
    // picks inside the build come out of the seed the same way.
    // A roster bot leans to its slot's archetype (the draw is still made, as above).
    if (this._archPick) arch = ARCH.find((x) => x[0] === this._archPick) ?? arch;
    else arch = this._slotArch(ARCH) ?? arch;
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const b = arch[2]();
    const body = has(b.body) ? b.body : 'hover';
    const weapons = [has(b.weapons[0]) ? b.weapons[0] : 'sword', has(b.weapons[1]) ? b.weapons[1] : 'none'];
    let build = {
      body, material: 'steel', modules: (b.modules || ['dash']).filter(has), weapons,
      reactor: b.reactor || 'thorium', battery: b.battery || 'cell', size: Math.max(0, b.size | 0),
    };
    // Short of points: buy what the archetype wants in order of what wins fights (the weapon, the dash, the legs,
    // then the rest, the frame size last), each as far up its tree (or down its sizes) as the points left reach.
    const short = loadoutCost(build) > budget;
    if (short) {
      const want = build;
      const rootBody = rootOf(want.body);
      build = { body: rootBody, material: 'steel', modules: [], weapons: ['none', 'none'], reactor: 'thorium', battery: 'cell', size: 0 };
      const sysParent = (slot) => (id) => CATALOG[slot].find((n) => n.id === id)?.parent;
      const partParent = (id) => PARTS[id]?.meta.parent;
      // Tries id, then each ancestor, until one fits.
      const buy = (id, parentOf, set) => {
        for (let guard = 0; id && id !== 'none' && guard < 16; id = parentOf(id), guard++) {
          const trial = { ...build, modules: [...build.modules], weapons: [...build.weapons] };
          set(trial, id);
          if (loadoutCost(trial) <= budget) { build = trial; return; }
        }
      };
      const steps = {
        w0: () => { buy(want.weapons[0], partParent, (l, id) => { l.weapons[0] = id; }); if (build.weapons[0] === 'none') build.weapons[0] = 'sword'; },
        m0: () => { if (want.modules[0]) buy(want.modules[0], partParent, (l, id) => { l.modules.unshift(id); }); },
        body: () => buy(want.body, (id) => (id === rootBody ? null : partParent(id)), (l, id) => { l.body = id; }),
        reactor: () => buy(want.reactor, sysParent('reactor'), (l, id) => { l.reactor = id; }),
        battery: () => buy(want.battery, sysParent('battery'), (l, id) => { l.battery = id; }),
        m1: () => { if (want.modules[1]) buy(want.modules[1], partParent, (l, id) => { l.modules.push(id); }); },
        w1: () => buy(want.weapons[1], partParent, (l, id) => { l.weapons[1] = id; }),
        // The frame: the size wanted, else a step smaller, down to the standard frame (0 ends the loop).
        size: () => buy(want.size, (n) => n - 1, (l, n) => { l.size = n; }),
      };
      const order = [...(b.order || []).filter((k) => steps[k])];
      // On plain legs with anything heavier than a starter weapon the dash comes first: a walker that carries a big
      // sword and no dash cannot hop up a tier (4.5 m), and spends that life under the fight.
      const dash = want.modules.indexOf('dash');
      if (rootBody === 'walker' && dash >= 0 && dash < 2 && PARTS[want.weapons[0]]?.meta.parent) order.unshift(`m${dash}`);
      for (const k of ['w0', 'm0', 'body', 'reactor', 'battery', 'm1', 'w1', 'size']) if (!order.includes(k)) order.push(k);
      for (const k of new Set(order)) steps[k]();
    }
    for (let i = 0; i < 2; i++) if (starved(build, build.weapons[i])) build.weapons[i] = PARTS[build.weapons[i]].meta.parent;
    // Material from what is left of the budget. Nothing heavier than steel on legs or wheels: weight costs a
    // walker its jump and a rover its climb.
    const left = budget - loadoutCost(build), light = !PARTS[body].meta.floats;
    const mats = CATALOG.materials.filter((m) => m.total <= left && !(light && m.density > 1));
    if (b.material && mats.some((m) => m.id === b.material)) build.material = b.material;
    else if (mats.length) build.material = pick(mats).id;
    // Mods with what is left after that: the ones that need no driving skill (a rover's motors and wheels).
    for (const m of offersOf(PARTS[body].meta)) {
      if (BOT_MODS.has(m.id) && rand() < 0.5 && loadoutCost(build) + m.cost <= budget) ((build.mods ??= {}).body ??= []).push(m.id);
    }
    // Points to spare once the whole archetype is bought (short of it, the points went where it wanted them).
    if (!short && loadoutCost(build) < budget) build = this._spend(build, budget, rand, b);
    this.archetype = arch[0];
    return normalizeLoadout(build, budget);
  }

  // Points left over once the archetype is bought (lobbies whose levels run up to 20): grow the build, the weapons up
  // their trees first (that wins fights), then the body, modules, reactor and battery, a second module, and last the
  // mods that need no driving. Each step is a random pick among the moves of that kind that still fit.
  _spend(build, budget, rand, want) {
    const fits = (l) => loadoutCost(l) <= budget;
    const copy = () => ({ ...build, modules: [...build.modules], weapons: [...build.weapons], mods: JSON.parse(JSON.stringify(build.mods || {})) });
    const kids = (id, slot) => (id && id !== 'none' ? Object.values(PARTS).filter((P) => P.meta.parent === id && P.meta.slot === slot).map((P) => P.meta) : []);
    const floats = (id) => !!PARTS[id]?.meta.floats;
    for (let guard = 0; guard < 40 && loadoutCost(build) < budget; guard++) {
      const groups = [[], [], [], []];
      // Weapons. (A hover keeps its blade light: heavy blades want legs, see _archetypes.)
      build.weapons.forEach((w, i) => {
        for (const m of kids(w, 'weapon')) {
          if (floats(build.body) && (m.tags || []).includes('heavy') && (m.tags || []).includes('melee')) continue;
          if (starved(build, m.id)) continue;
          const l = copy(); l.weapons[i] = m.id; groups[0].push(l);
        }
      });
      // The body, the modules, the reactor and battery up their trees.
      for (const m of kids(build.body, 'body')) if (SPARE_PARTS.has(m.id)) { const l = copy(); l.body = m.id; groups[1].push(l); }
      // (Legs keep the dash they jump with: a Slam or an Afterimage in its place does not get them up a tier.)
      build.modules.forEach((id, i) => { for (const m of kids(id, 'module')) if (SPARE_PARTS.has(m.id) && !(m.active && !floats(build.body))) { const l = copy(); l.modules[i] = m.id; groups[1].push(l); } });
      for (const slot of ['reactor', 'battery']) {
        if (slot === 'reactor' && want.reactor === 'cesium') continue;
        for (const n of CATALOG[slot]) if (n.parent === build[slot] && SPARE_SYSTEMS.has(n.id)) { const l = copy(); l[slot] = n.id; groups[1].push(l); }
      }
      // Armor Plating, a few steps, on a hover (weight costs legs their jump and wheels their climb).
      if (floats(build.body) && (build.armor | 0) < 3) { const l = copy(); l.armor = (build.armor | 0) + 1; groups[1].push(l); }
      // A second module.
      if (build.modules.length < MODULE_SLOTS) {
        for (const id of SPARE_MODULES) if (PARTS[id] && !build.modules.some((m) => rootOf(m) === id)) { const l = copy(); l.modules.push(id); groups[2].push(l); }
      }
      // Mods.
      const fitted = [['body', build.body], ['weapon0', build.weapons[0]], ['weapon1', build.weapons[1]], ...build.modules.map((id) => [rootOf(id), id])];
      for (const [key, id] of fitted) {
        const have = build.mods?.[key] || [];
        const offers = offersOf(PARTS[id]?.meta);
        for (const m of offers) {
          if (!SPARE_MODS.has(m.id) || have.includes(m.id) || have.some((h) => (m.excludes || []).includes(h))) continue;
          if (have.some((h) => (offers.find((x) => x.id === h)?.excludes || []).includes(m.id))) continue;
          const l = copy(); (l.mods[key] ??= []).push(m.id); groups[3].push(l);
        }
      }
      const g = groups.map((list) => list.filter(fits)).find((list) => list.length);
      if (!g) break;
      build = g[Math.floor(rand() * g.length)];
    }
    return build;
  }

  // ---- spinning blade ------------------------------------------------------------------------------------
  //
  // Hover (weightless blade): spin up while closing and keep it spinning, hold the tip just past the target.
  // Gravity bodies: a 3 m blade cannot turn full circles over a floor 0.6 m below the core, so carry it raised
  // (braked, it barely moves) and fight with pendulum swings that reverse whenever the blade stalls on the floor,
  // a wall or a body. Swings start in whichever direction reaches the target sooner.
  _spin(tg) {
    const b = this._spinButtons(tg), f = this.stats.fired;
    if (b & BTN.BRAKE) f.brakeTicks = (f.brakeTicks || 0) + 1;
    else if (b) f.spinTicks = (f.spinTicks || 0) + 1;
    return b;
  }

  _spinButtons(tg) {
    const w = this.spinW, blade = w.part.ent.body, om = blade.getAngularVelocity(), th = blade.getAngle();
    const tick = this.sim.tick, info = this.info, pers = this.pers, s = this.spinS;
    const floats = this.cap.floats;
    const d = tg ? tg.d : Infinity;
    // Stalled: pushing one way and the blade is not turning.
    if (s.dir && Math.abs(om) < 1.5) s.stall++; else s.stall = 0;
    if (s.brakeUntil > tick) return BTN.BRAKE;
    if (floats) {
      const engage = tg && d < 14 + 6 * pers.aggression;
      if (!engage) {
        s.dir = 0;
        return !info.clear(this.x, this.y, 3.3) ? BTN.BRAKE : 0;   // let it run down; stop it short of walls
      }
      if (!s.dir || s.target !== tg.mech) {
        // Against a spinning blade: aggressive bots match its direction (the blades clash and grind),
        // careful ones counter it (opposite spins lock like gears and nobody's edge gets through).
        const theirs = this._theirBlade(tg.mech);
        s.dir = theirs && Math.abs(theirs) > 6 ? (pers.aggression > 0.55 ? Math.sign(theirs) : -Math.sign(theirs)) : pers.strafe;
        s.target = tg.mech;
      }
      if (s.stall > 20) { s.dir = -s.dir; s.stall = 0; }
      // Careful bots catch an incoming spin on a braked blade now and then (the brake is free).
      const theirs = this._theirBlade(tg.mech);
      if (d < 3.4 && theirs && Math.abs(theirs) > 10 && Math.abs(om) < 6 && this.rng() < 0.06 * (1 - pers.aggression)) { s.brakeUntil = tick + 12; return BTN.BRAKE; }
      // Spin costs energy and the blade tops out near 14 rad/s on a hover: torque only below cruising speed,
      // coast above it, and save the tank once it runs low.
      if (this.drained || om * s.dir > 12) { s.stall = 0; return 0; }
      return s.dir > 0 ? BTN.SPIN_CW : BTN.SPIN_CCW;
    }
    const engage = tg && d < (s.engaged ? 7.5 : 6.5) && Math.abs(tg.dy) < 4;
    s.engaged = !!engage;
    if (!engage) {
      s.dir = 0;
      // A rover on a run-up to a hop trails the blade level behind, and swings it down behind in the hop: held up,
      // it catches the underside of the tier above as it rises past.
      if (this.cap.noAir && (this.jump || this.run)) {
        const go = this.jump ? Math.sign(this.jump.to.x - this.jump.from.x) || 1 : Math.sign(this.vx) || 1;
        return this._pose(th, om, Math.atan2(this.jump ? 0.8 : -0.15, -go));
      }
      return this._pose(th, om, -Math.PI / 2 - (this.vx > 0.5 ? 0.6 : this.vx < -0.5 ? -0.6 : 0));
    }
    const toTarget = Math.atan2(tg.dy, tg.dx);
    if (this.drained || this.mech.energy < this._reserve()) return BTN.BRAKE;   // out of energy: hold the blade still (free) while backing off
    if (!s.dir) s.dir = angDiff(toTarget, th) >= 0 ? 1 : -1;
    if (s.stall > 10) {
      // Reversing frees a blade stopped by the floor; stalling both ways means it is wedged: back off and hop.
      s.dir = -s.dir; s.stall = 0;
      if (tick - s.lastRev < 30) { s.unjam = tick + 30; s.jams++; }
      s.lastRev = tick;
    }
    return s.dir > 0 ? BTN.SPIN_CW : BTN.SPIN_CCW;
  }

  // Whether a mech carries a gun (any weapon that is not a blade).
  // ---- charge awareness ---------------------------------------------------------------------------------

  // Someone charging a railgun or a pulse with the barrel on us. Both strike all but at once when they go (a lance is
  // instant, slugs fly at 120 m/s), so the dodge has to start before the shot does. A railgun and the Pulse Repeater
  // fire by themselves when full, so the moment can be read off the charge and how fast it fills; a pulse goes when
  // its owner lets go, so any moment once it holds enough to fire. Noticed after the bot's reaction time, and then
  // not every time (skill.reflex). Every third tick. this.dodge: { mech, ux, uy (unit, shooter to us), eta (ticks
  // left, 0: could go any moment), side (+1/-1 across the line), at (tick worked out) } or null.
  _scanCharges() {
    const me = this.mech, tick = this.sim.tick;
    if ((tick + this.phase) % 3) return;
    const seen = this.chargeSeen || (this.chargeSeen = new Map());
    let best = null;
    for (const m of this.sim.mechs.values()) {
      if (m === me || !m.alive || !m.core || !m.parts) continue;
      let guns = CHARGERS.get(m);
      if (!guns) CHARGERS.set(m, guns = m.parts.filter((p) => p.slot === 'weapon' && typeof p.charge === 'function'));
      for (const p of guns) {
        if (!p.ent || !p.ent.body) continue;
        const c = p.charge();
        if (!(c > 0)) continue;
        const bp = p.ent.body.getPosition(), dx = this.x - bp.x, dy = this.y - bp.y, d = Math.hypot(dx, dy) || 0.01;
        const reach = Math.min(60, (typeof p.reach === 'function' && p.reach()) || (p.meta.range || 30) * 1.4);
        if (d > reach) continue;
        // On us: the barrel within a body's width (and a bit for the shooter's wobble) of the line to our core.
        const tol = Math.atan2(2.2 * (me.scale || 1), d) + 0.12;
        if (Math.abs(angDiff(Math.atan2(dy, dx), p.ent.body.getAngle())) > tol) continue;
        let e = seen.get(p);
        if (!e) {
          e = { since: tick, notice: tick + this.pers.reaction, will: this.rng() < lerp(0.35, 1, this.skill.reflex), c, t: tick, rate: 0, side: 0 };
          seen.set(p, e);
        }
        if (c > e.c && tick > e.t) e.rate = (c - e.c) / (tick - e.t);
        else if (c < e.c) e.rate = 0;   // fired and started again
        e.c = c; e.t = tick; e.last = tick;
        if (!e.will || tick < e.notice) continue;
        // Behind a wall it cannot hit us (a lance pierces bodies, not the map).
        if (this.sim.raycast(bp.x, bp.y, this.x, this.y, (ent) => ent.isGround)) continue;
        const auto = p.meta.id === 'pulseAuto' || rootOf(p.meta.id) === 'railgun';
        let eta;
        if (auto) eta = Math.max(1, (1 - c) / (e.rate || (p.meta.id === 'pulseAuto' ? 1 / 48 : 1 / RAIL_CHARGE)));
        else eta = c * (p.meta.chargeMax || 1) >= (p.meta.minCharge || 0) ? 0 : 30;
        const ux = dx / d, uy = dy / d;
        if (!e.side) {
          // Keep going the way we already drift across the line, else the bot's usual side.
          const across = -uy * this.vx + ux * this.vy;
          e.side = Math.abs(across) > 1 ? Math.sign(across) : this.pers.strafe;
        }
        if (!best || eta < best.eta) best = { mech: m, ux, uy, eta, e, d };
      }
    }
    for (const [p, e] of seen) if (e.last !== tick) seen.delete(p);
    if (best) {
            if (!this.dodge || this.dodge.e !== best.e) this.stats.dodges = (this.stats.dodges || 0) + 1;
      this.dodge = { mech: best.mech, ux: best.ux, uy: best.uy, eta: best.eta, d: best.d, e: best.e, side: best.e.side, at: tick, left: best.eta };
    } else this.dodge = null;
  }

  // The dodge in hand, if the shot is close enough to be worth it: due within about two thirds of a second, or a
  // pulse that could go any moment. dg.left: ticks to go (counting down between scans; 0: any moment).
  _dodgeNow() {
    const dg = this.dodge;
    if (!dg) return null;
    dg.left = dg.eta > 0 ? Math.max(1, dg.eta - (this.sim.tick - dg.at)) : 0;
    return dg.left > 40 ? null : dg;
  }

  _shooting(mech) { return !!mech.parts?.some((p) => p.slot === 'weapon' && !(p.meta?.tags || []).includes('melee')); }

  // Swing the blade at a point (clearing a crate).
  _spinAt(x, y) {
    const s = this.spinS, blade = this.spinW.part.ent.body, om = blade.getAngularVelocity();
    if (!s.dir) s.dir = angDiff(Math.atan2(y - this.y, x - this.x), blade.getAngle()) >= 0 ? 1 : -1;
    if (Math.abs(om) < 1.5) s.stall++; else s.stall = 0;
    if (s.stall > 10) { s.dir = -s.dir; s.stall = 0; }
    return s.dir > 0 ? BTN.SPIN_CW : BTN.SPIN_CCW;
  }

  // Hold the blade at an angle: turn it there, then brake.
  // Lifting costs energy and the brake is free: never lift from a low tank, and give up for a while when the
  // blade will not come up (jammed against the ground).
  _pose(th, om, want) {
    const s = this.spinS, tick = this.sim.tick, e = angDiff(want, th);
    const me = this.mech;
    if (Math.abs(e) < 0.35 || this.drained || this.perch || tick < s.poseRest || me.energy < this._reserve() + me.maxEnergy * 0.35) { s.poseT = 0; return BTN.BRAKE; }
    if (e * om < 0 && Math.abs(om) > 4) return BTN.BRAKE;   // swinging the wrong way: stop first
    if (Math.abs(om) < 0.6) { if (++s.poseT > 25) { s.poseT = 0; s.poseRest = tick + 150; } } else s.poseT = 0;
    return e > 0 ? BTN.SPIN_CW : BTN.SPIN_CCW;
  }

  // Energy a body that flies on it must keep for flying.
  _reserve() { return this.cap.thrust ? 40 : 0; }

  // Angular velocity of the target's first spinning blade, or 0.
  _theirBlade(mech) {
    for (const p of mech.parts) if (p.slot === 'weapon' && p.ent && resolveId(p.meta, WEAPON_HINTS) === 'sword') return p.ent.body.getAngularVelocity();
    return 0;
  }

  // ---- module --------------------------------------------------------------------------------------------

  // Shield generator: a toggle. Up while under fire or with an enemy in reach and charge to spare (it drains
  // 4-5 a second and pays for every point it soaks); down again when things are quiet or the battery runs low.
  // Repair nanobots start by themselves above 60% charge; switch them on by hand when hurt and out of the fight.
  _defence() {
    const me = this.mech, tick = this.sim.tick, tg = this.tgt, ef = me.energy / me.maxEnergy;
    let b = 0;
    const s = this.shield;
    if (s) {
      // The deflector field is up by itself above its energy threshold (a small drain while up). Below that, hold it up
      // with the key while under fire and let it go when things are quiet.
      const up = s.active(), forced = s.v[0] === 1;
      const hot = tick - me.lastHitTick < 90 || (!!tg && tg.d < (this.los ? 14 : 5)) || !!this._dodgeNow();
      const want = forced ? hot && ef > 0.12 : hot && !up && ef > 0.12 && s.cooldown() === 0;
      if (want !== forced && !(me.prev & BTN.SHIELD)) b |= BTN.SHIELD;
      if (up && !this.shieldUp) this.stats.modules.shield = (this.stats.modules.shield || 0) + 1;
      this.shieldUp = up;
    }
    const r = this.repair;
    if (r && r.v && !r.v[0] && me.hp < me.maxHp * 0.6 && ef > 0.3 && (!tg || tg.d > 12 || this.retreating) && !(me.prev & BTN.REPAIR)) {
      b |= BTN.REPAIR;
      this.stats.modules.repair = (this.stats.modules.repair || 0) + 1;
    }
    return b;
  }

  _module(buttons) {
    let extra = this.shield || this.repair ? this._defence() : 0;
    for (const u of this.utils) extra |= this._utility(u, buttons);
    for (const a of this.actives) extra |= this._active(a);
    const m = this.mod;
    if (!m) return extra;
    const tg = this.tgt, tick = this.sim.tick, me = this.mech, e = me.energy, id = this.modId;
    const assist = !this.flier ? this.assist : null;
    const cd = typeof m.cooldown === 'function' ? m.cooldown() : 0;
    const held = (me.prev & BTN.ABILITY) !== 0;
    let use = false;
    switch (id) {
      case 'dash': {
        // Afterimage: free, but 8 s to come back. A jump that needs it, a timed shot, or when focused: hit just now with
        // more than one after us, or badly hurt. It goes the way we steer; the decoy left behind takes the fire.
        if (m.meta.active) {
          if (cd > 0 || held || tick < this.modNext) break;
          const dg = this._dodgeNow(), steering = (buttons & MOVE) !== 0;
          const focused = tick - me.lastHitTick < 40 && (this._hunters() >= 2 || me.hp < me.maxHp * 0.5);
          if (assist) { use = true; this.dashUp = !!assist.up; }
          else if (dg && dg.left > 0 && dg.left <= 9 && steering) use = true;
          else if (focused && steering && tg) use = true;
          if (use) { this.modNext = tick + 30; this.stats.module++; }
          break;
        }
        // Close on a melee target, escape when retreating, and save jumps or falls.
        // The kick goes the way we last steered (not the aim) and costs nothing but its 1 s cooldown.
        if (cd > 0 || held || tick < this.modNext) break;
        // A dash that cannot be paid for fizzles: keep its price, plus a fighting margin for optional dashes.
        if (e < this.dashCost + 1) break;
        const spare = e >= this.dashCost + 20;
        const blade = this.spinW ? Math.abs(this.spinW.part.ent.body.getAngularVelocity()) : 0;
        const steering = (buttons & MOVE) !== 0;
        const dg = this._dodgeNow();
        if (assist) { use = true; this.dashUp = !!assist.up; }
        // The kick off the line of fire, just before a timed shot (up, over a level one, for a walker), or now and
        // then against a pulse that could go any moment.
        else if (dg && (dg.left > 0 ? dg.left <= 9 : this.rng() < lerp(0.04, 0.12, this.skill.reflex)) && (steering || (!this.flier && Math.abs(dg.uy) <= 0.55))) {
          use = true;
          if (!this.flier && Math.abs(dg.uy) <= 0.55) this.dashUp = true;
        }
        else if (!steering || !tg) break;
        // Close in once the blade is up to speed (or with any melee weapon), and now and then dash right through.
        else if (spare && this.meleeFirst && tg.d > 3.5 && tg.d < 12 && (this.want === 'go' || this.want === 'close') && (!this.spinW || blade > 8 || !this.cap.floats)) use = this.rng() < (0.03 + 0.05 * this.pers.aggression) * (this.meleeW ? lerp(0.6, 1.8, this.skill.blade) : 1);
        else if (this.retreating && tg.d < 9) use = true;
        else if (this.nerve === 'berserk' && spare && tg.d > 4 && tg.d < 14) use = this.rng() < 0.06;   // charging in
        else if (!this.meleeFirst && tg.d < 3.5) use = this.rng() < 0.05;   // gunner: dodge out
        if (use) { this.modNext = tick + 30 + Math.floor(this.rng() * 50); this.stats.module++; }
        break;
      }
      default: {
        // Unknown module on the dash key: mobility helps jumps and chases, anything else fires when the target is close.
        if (cd > 0 || tick < this.modNext || e < 30) break;
        if (this.modTags.includes('mobility')) use = !!assist || (!!tg && this.meleeFirst && tg.d > 5 && tg.d < 12 && this.rng() < 0.05);
        else use = !!tg && tg.d < 4;
        if (use) { this.modNext = tick + (held ? 1 : 30); this.stats.module++; }
      }
    }
    if (use && !held) this.stats.modules[id] = (this.stats.modules[id] || 0) + 1;
    return (use ? BTN.ABILITY : 0) | extra;
  }

  // The modules on keys of their own. Each returns its key's bit when it should be down this tick. Only the module
  // the jump planner counted on (mech.module: here only when there is no dash) helps with jumps and falls.
  _utility(u, buttons) {
    const p = u.part, me = this.mech, tg = this.tgt, tick = this.sim.tick, e = me.energy;
    const held = (me.prev & p.btn) !== 0;
    const cd = typeof p.cooldown === 'function' ? p.cooldown() : 0;
    const assist = !this.flier && p === me.module ? this.assist : null;
    let use = false;
    switch (u.id) {
      case 'afterburner': {
        // Burns towards the aim: point it where we need to go for the few ticks it fires.
        if (cd > 0) break;
        let dir = null;
        if (assist) dir = Math.atan2(assist.y - this.y, assist.x - this.x);
        else if (tg && this.meleeFirst && tg.d > 6 && tg.d < 18 && e > 60 && this.los) dir = Math.atan2(tg.dy - 1, tg.dx);
        else if (this.retreating && tg && e > 40) dir = Math.atan2(-tg.dy - 4, -tg.dx);
        if (dir != null && (held || e > 35)) { use = true; this.override = { a: dir, d: 6 }; }
        break;
      }
      case 'grapple': use = this._grapple(u, assist, cd, held); break;
      case 'cloak': {
        // A toggle: one press. On to close in unseen (a blade) or to slip away out of sight (a gun with no line
        // on the target, or retreating); off again when the battery runs low. Firing drops it by itself.
        if (held) break;
        const ef = e / me.maxEnergy, on = p.active();
        if (on) { use = ef < CLOAK_OFF_AT; break; }
        if (cd > 0 || ef < CLOAK_ON_AT || !tg) break;
        // (A gun that shoots through walls, the Sine Wave, would only throw the cloak away firing at a target it
        // already has in reach behind one: it cloaks to get there, or to get away.)
        const through = this.weapons.some((w) => w.pierce && tg.d < w.range);
        use = this.meleeFirst ? tg.d > 6 && tg.d < 28 : this.retreating || (!this.los && tg.d > 8 && !through);
        break;
      }
      case 'magnet': {
        // Melee: haul the target into reach. Gunners: drag a target across the furnace.
        if (!tg || !this.los || e < 30) break;
        const lined = Math.abs(angDiff(Math.atan2(tg.dy, tg.dx), this.aimAng)) < 0.45;
        if (this.meleeFirst && tg.d > 4.5 && tg.d < 12 && lined) use = true;
        else if (!this.meleeFirst && tg.d < 13 && lined && !this.info.fallSafe((tg.x + this.x) / 2, Math.max(tg.y, this.y))) use = true;
        break;
      }
      case 'aegis': {
        // The plate faces the aim. A blade does not care where the aim is, so a melee bot turns it to whoever is
        // shooting at it (whoever hit it last, if they still can), or the target.
        const threat = this._threat();
        if (threat && !this.rangedRange && !this.override) this.override = { a: Math.atan2(threat.y - this.y, threat.x - this.x), d: 6 };
        // Brace against a gunner in view or a blade at close range, in spells of at least half a second.
        if (!threat || e < 30 + (this.cap.thrust ? 25 : 0)) break;
        const theirGun = threat.mech.parts.some((q) => q.slot === 'weapon' && (q.meta.tags || []).includes('ranged'));
        if ((theirGun && threat.los && threat.d < 22 && !(buttons & (BTN.FIRE1 | BTN.FIRE2))) || (threat.d < 4 && me.hp < me.maxHp * 0.5)) use = true;
        if (use && !held) u.hold = tick + 30;
        else if (!use && held && tick < u.hold) use = true;
        break;
      }
    }
    if (use && !held) { this.stats.module++; this.stats.modules[u.id] = (this.stats.modules[u.id] || 0) + 1; }
    return use ? p.btn : 0;
  }

  // How many are after us: bots with us as their target, and whoever hit us in the last second if not one of them.
  _hunters() {
    const me = this.mech, players = this.game.players;
    let n = 0, hitter = false;
    if (players) for (const q of players.values()) if (q !== this.player && q.bot && q.brain && q.brain.target === me) { n++; if (q.mech?.pid === me.lastHitBy) hitter = true; }
    if (!hitter && me.lastHitBy && this.sim.tick - me.lastHitTick < 60) n++;
    return n;
  }

  // The actives with no steering (shared/parts/modules/actives.js, dashactives.js): each pressed for a tick when it
  // would pay off, and only when its cooldown is up. They cost no energy, so the battery does not come into it.
  _active(a) {
    const p = a.part, me = this.mech, tg = this.tgt, tick = this.sim.tick;
    // The hull a second ago, for Recall: a sample every 20 ticks, the last three.
    if (tick % 20 === 0) { a.hp.push(me.hp); if (a.hp.length > 3) a.hp.shift(); }
    if ((me.prev & p.btn) || p.cooldown() > 0 || tick < a.next) return 0;
    const near = (r) => {   // enemies within r metres in sight: [{ m, d }]
      const out = [];
      for (const m of this.sim.mechs.values()) {
        if (m === me || !m.alive || !m.core || m.core.gone) continue;
        const q = m.core.body.getPosition(), d = Math.hypot(q.x - this.x, q.y - this.y);
        if (d < r && !hiddenFrom(m, this.x, this.y, tick) && !this.sim.raycast(this.x, this.y, q.x, q.y, (e) => !!e.isGround)) out.push({ m, d });
      }
      return out;
    };
    let use = false;
    switch (a.id) {
      case 'fieldBurst': {
        // Crowded (two in reach, or a blade on top of us), or rounds about to land.
        const R = p.reach * me.scale, close = near(R * 0.8);
        let incoming = 0;
        for (const e of this.sim.entsInCircle(this.x, this.y, 5)) {
          if (e.kind.cat !== 'proj' || e.owner === me.pid || e.gone) continue;
          const q = e.body.getPosition(), v = e.body.getLinearVelocity();
          if ((this.x - q.x) * v.x + (this.y - q.y) * v.y > 0) incoming++;
        }
        use = close.length >= 2 || close.some((c) => c.d < 2.6) || incoming >= 2;
        break;
      }
      case 'overcharge': {
        // Lined up on the target in reach and in sight: the next blows land harder.
        if (!tg || !this.los) break;
        const reach = this.meleeFirst ? this.meleeRange + 1 : this.rangedRange * 1.1;
        use = tg.d < reach && Math.abs(angDiff(Math.atan2(tg.dy, tg.dx), this.aimAng)) < 0.3;
        break;
      }
      case 'emergencyPatch': use = me.hp < me.maxHp * 0.45 || (me.hp < me.maxHp * 0.65 && tick - me.lastHitTick > 120); break;
      case 'emp': {
        // Someone in reach behind a field, cloaked, or charging a shot; or the target close, to stop its battery.
        const list = near(7.5 * me.scale);
        use = list.some(({ m }) => (m.flags() & (FLAG.SHIELD | FLAG.CHARGE | FLAG.CLOAK)) || m.cloak?.active?.()) || (!!tg && tg.d < 4 && list.some((c) => c.m === tg.mech));
        break;
      }
      case 'sawRing': {
        const list = near(3.4 * me.scale);
        use = list.length >= 2 || (!!tg && tg.d < 3.2 * me.scale && list.some((c) => c.m === tg.mech));
        break;
      }
      case 'slam': {
        // Over the target and in the air: dive on it. A ground pound when it is right beside us.
        if (!tg) break;
        use = (!this.grounded && tg.dy > 1.5 && Math.abs(tg.dx) < 2.5 + tg.dy * 0.3) || (this.grounded && tg.d < 2.2 && this.rng() < 0.1);
        break;
      }
      case 'recall': {
        // After a big hit (a fifth of the hull gone in the last second or so), or about to go down with someone close.
        const was = a.hp.length ? a.hp[0] : me.hp;
        use = was - me.hp > me.maxHp * 0.2 || (me.hp < me.maxHp * 0.2 && !!tg && tg.d < 6);
        break;
      }
    }
    if (!use) return 0;
    a.next = tick + 20;
    this.stats.module++; this.stats.modules[a.id] = (this.stats.modules[a.id] || 0) + 1;
    return p.btn;
  }

  // The enemy the Aegis Plate should face: the one that hit us in the last second and a half if it is still about
  // and in sight, else the target. { mech, x, y, d, los } or null.
  _threat() {
    const me = this.mech, tick = this.sim.tick, tg = this.tgt;
    // A charged shot on its way comes first.
    const dg = this.dodge;
    if (dg && dg.mech.alive && dg.mech !== me) { const p = dg.mech.core.body.getPosition(); return { mech: dg.mech, x: p.x, y: p.y, d: dg.d, los: true }; }
    const by = tick - me.lastHitTick < 90 ? this.sim.mechs.get(me.lastHitBy) : null;
    if (by && by.alive && by !== me && (!tg || by !== tg.mech)) {
      const p = by.core.body.getPosition(), d = Math.hypot(p.x - this.x, p.y - this.y);
      if (d < 25) {
        const hit = this.sim.raycast(this.x, this.y, p.x, p.y, (ent) => ent.isGround);
        if (!hit) return { mech: by, x: p.x, y: p.y, d, los: true };
      }
    }
    return tg ? { mech: tg.mech, x: tg.x, y: tg.y, d: tg.d, los: this.los } : null;
  }

  // Grapple: hook a ledge to make a jump (when it is the module the jumps were planned on), hook a target out of
  // reach to drag the two of us together (melee builds), then hold on: the rope keeps it in reach. Let go with a
  // short tap. The Harpoon (its upgrade) is fired the same way; on a mech it yanks it in by itself and lets go.
  // State is read off the part: v[0] 0 idle / 1 flying / 2 attached, v[1] entity id.
  _grapple(st, assist, cd, held) {
    const g = st.part, v = g.v, tick = this.sim.tick, tg = this.tgt, e = this.mech.energy;
    if (st.tap > 0) { st.tap--; return st.tap > 0 && st.tap < 4; }   // release: up, then a 3-tick press
    if (v[0] === 0) {
      st.mode = null;
      if (held || cd > 0 || e < 25) return false;
      if (assist) {
        st.mode = 'ledge'; st.until = tick + 90;
        this.override = { a: Math.atan2(assist.y - this.y, assist.x - this.x), d: 8 };
        return true;
      }
      // Out of blade reach, in sight, within the hook's range and followed with the aim for a moment: lead the target a
      // little and fire.
      if (tg && this.meleeFirst && this.los && tg.d > 5 && tg.d < 24 && tick >= st.next && this.onT >= HOOK_HOLD) {
        st.mode = 'pull'; st.until = tick + 150; st.next = tick + 45 + Math.floor(this.rng() * 60);
        const lead = tg.d / HOOK_SPEED;
        this.override = { a: Math.atan2(tg.dy + (tg.vy || 0) * lead, tg.dx + (tg.vx || 0) * lead), d: tg.d };
        return true;
      }
      return false;
    }
    if (v[0] === 1) {
      if (st.mode === 'ledge' && assist) this.override = { a: Math.atan2(assist.y - this.y, assist.x - this.x), d: 8 };
      return held;
    }
    // Attached.
    if (st.mode === 'ledge') {
      const done = tick > st.until || !this.jump || this.y + this.cap.coreOff < this.jump.to.y - 0.8;
      if (done) { st.tap = 6; return false; }
      return true;
    }
    if (st.mode === 'pull') {
      const onTarget = !!tg && v[1] > 0 && tg.mech.ents.some((ent) => ent.id === v[1]);
      // Missed the mech (caught the map or a crate), or the target is gone: let go at once.
      if (!onTarget) { st.tap = 6; return false; }
      // A Harpoon hauls a speared mech in by itself and lets go when it is close: hands off the key.
      if (g.yanking?.()) return false;
      // Reel in until within reach; then hold on without reeling, a leash that keeps it there.
      return tg.d > Math.max(2.5, this.prefRange || 3) && tick < st.until;
    }
    st.tap = 6;
    return false;
  }
}

// For tests and tools: the caches and builders behind the brain.
export const _internals = { calibrate, navGraph, mapInfo, liveInfo, keyOf, pumpJobs, setJobClock, trimGraphs, GRAPHS_MAX, GRAPH_IDLE_MS, DIG_GAP, DIG_WAIT, hopLands, nearSolids, JOBS, CAPS, GRAPHS, MAPINFO, LIVE, WEAPON_HINTS, MapInfo, NavGraph };
