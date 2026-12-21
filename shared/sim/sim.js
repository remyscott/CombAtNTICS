// The simulation: a planck world plus the entity/mech bookkeeping and the damage rules.
// The server runs one authoritative Sim. Each browser runs a second, non-authoritative Sim holding the static
// map, its own mech (built by the same part code) and "ghost" copies of nearby entities, and uses it to predict
// the local player between snapshots. Anything that decides an outcome (damage, spawning, death, hooks) is
// guarded by `sim.auth` so prediction can never invent results.

import { World, Vec2, Circle, Polygon, AABB } from 'planck';
import { kindle } from '../props.js';   // the spark kind (Sim._sparks) lives with the other props
import { DT, GRAVITY, CAT, KILL_CREDIT_SECONDS, SNAPSHOT_EVERY, sec } from '../constants.js';
import { KINDS, scaleShape } from '../kinds.js';
import { MATERIALS } from '../materials.js';
import { leaveWreck } from '../wrecks.js';
import { deckRuns, holds } from './decks.js';
import { quantDig } from '../terrain/field.js';

const SPARK_MAX_SCALE = 120;  // the biggest flash one spark can be (x its 9 cm speck)
const SPARKS_PER_STEP = 14, SPARKS_LIVE = 90;
const SPARK_LIFE = 0.5;        // seconds a one-point spark lives: a spark of size s lives SPARK_LIFE / s
// How long a spark of this size lives, in ticks. Never shorter than a snapshot and a tick: a spark that dies
// between snapshots is never sent.
const SPARK_MIN_TICKS = SNAPSHOT_EVERY + 1;
const sparkTicks = (size) => Math.max(SPARK_MIN_TICKS, Math.round(sec(SPARK_LIFE) / size));
// A spark whose own life is this short or shorter is a flash: in the original it flew off at 25 m/s per point and
// was gone within a frame, so all anyone saw was a big X blink where the hit was. Here it barely moves instead.
const SPARK_FLASH_TICKS = SPARK_MIN_TICKS * 2;
const BLAST_PUSH = 2;          // how hard every explosion throws things, over each weapon's own impulse
// Cover from a blast (Sim.blastCover): three rays from the blast to the thing (at its centre and either side of it);
// the map stops a ray, each blade in its way lets BLADE_PASS through. The thing takes the average of the three.
const BLADE_PASS = 0.35;
const COVER_RAYS = [0, 1, -1];
// How far a blast is drawn going each way (Sim.blastReach): this many directions, each sent as tenths of its radius.
const BLAST_SECTORS = 16;
// What a blast digs out of ground that can be (Sim.dig): a disc of `r` times the blast's radius at its centre, of
// strength `s0` for the smallest pop and more with its damage, all rock cleared at `full` damage. Rock clears only past
// half strength, so an explosive tip (3-12) or a blade's burst (14-18) scuffs the surface, a mine (50) or a barrel (55)
// takes out a bite, and a shell (130) a clean hole. explodeLine digs a row of up to LINE_DIGS such discs.
const BLAST_DIG = { r: 0.45, s0: 0.25, full: 90 };
const blastDig = (radius, dmg) => [radius * BLAST_DIG.r, BLAST_DIG.s0 + (1 - BLAST_DIG.s0) * Math.min(1, Math.max(0, dmg || 0) / BLAST_DIG.full)];
const LINE_DIGS = 8;
const DIG_QUEUE_MAX = 64;      // digs one step may ask for (past it they are dropped: a hail of tips cannot stall the server)
const IMPACT_MIN = 0.6;       // impulses below this are ignored entirely
const DAMAGE_THRESHOLD = 1.6;  // impulse a hit must exceed before it hurts
const HIT_COOLDOWN = 7;        // ticks before the same pair can deal contact damage again
// The clang of two things meeting. By the speed they came together at, not the solver's impulse alone: a heavy prop
// at rest pushes back its own weight every tick, and a settling stack jitters, and both were clanging non-stop.
const CLANG_IMPULSE = 8;       // impulse a knock needs to be heard at all
const CLANG_SPEED = 2.5;       // m/s two surfaces must close at
const CLANG_COOLDOWN = 20;     // ticks before the same pair can clang again
// A round hurts by its closing speed, not by the solver's push along the surface normal (which falls with the cosine
// of the angle, so a hit near a round hull's edge did a fraction of a centre hit). Only a graze glances off: full
// damage down to GRAZE_FULL above the surface, none below GRAZE_NONE, smooth in between.
const GRAZE_NONE = Math.sin(8 * Math.PI / 180);
const GRAZE_FULL = Math.sin(20 * Math.PI / 180);
const DEFAULT_DMG = { part: 0.12, prop: 0.22, proj: 0, map: 0 };
const MASK = {
  part: CAT.MAP | CAT.MECH | CAT.PROP | CAT.PROJ,
  prop: CAT.MAP | CAT.MECH | CAT.PROP | CAT.PROJ,
  proj: CAT.MAP | CAT.MECH | CAT.PROP,
  map: CAT.MECH | CAT.PROP | CAT.PROJ,
};
const CATBITS = { part: CAT.MECH, prop: CAT.PROP, proj: CAT.PROJ, map: CAT.MAP };

// Ground that is more than a wall (a map solid's own fields, read from the fixture's userData; see Sim._groundTouch).
const BOUNCE_HEIGHT = 9;       // m a bounce cap throws things when its `bounce` does not say
// Soft ground of 1: a loose thing touching it loses SOFT_DRAG of its sideways speed a second; a mech standing on it
// gets only 1 - SOFT_SLIP as far as its speed says (its wheels or feet slip: see _softGround).
const SOFT_DRAG = 7, SOFT_SLIP = 0.55;
// Liquids (map.liquids). density: against a body's own (its mass over its area), what floats; drag: the share of its
// speed a second it loses; over: metres below the surface at which a body is counted as wholly under.
// hull: the share of a mech's full health a second it costs; prop: hp a second off a breakable thing.
export const LIQUIDS = {
  water:   { density: 1,   drag: 2.2 },
  coolant: { density: 1,   drag: 3.4, douse: true },
  slag:    { density: 2.6, drag: 6,   hull: 0.12, prop: 24, elem: 'fire', type: 'energy' },
  rot:     { density: 1.2, drag: 4.5, hull: 0.04, prop: 4, type: 'rads' },
};
const LIQUID_OVER = 0.6, LIQUID_EVERY = 15, MECH_FLOAT = 0.55;   // (ticks between a liquid's pulses of damage)
// A round in a liquid is dragged by the distance it travels, not the time: it loses e^(-PROJ_WADE * drag) of its
// speed a metre, so water (drag 2.2) about halves it each metre and slag stops it in a couple.
const PROJ_WADE = 0.32;

// Drawn a moment in the past by browsers (rounds, mines, map chains: see public/js/client.js). Whatever one of
// these does is marked `late`, and browsers hold it until the past they draw reaches the tick it happened at.
const isPast = (ent) => ent.kind.predict === false || !!ent.kind.interp;
// A round: a projectile whose hits use the impulse-minus-`min` rule (guns, the railgun). Blades keep the raw impulse.
const isRound = (ent, fixture) => ent.kind.cat === 'proj' && fixture.getUserData()?.min != null;
// A bigger mech's round is heavier in proportion (Part.shoot), so its `min` goes up with it: the hit is then exactly
// `scale` times the standard round's.
const roundK = (ent) => (ent.kind.cat === 'proj' ? ent.scale || 1 : 1);
// A contact's world manifold, or null when it has no points (as planck's getWorldManifold(null) gives it), filled into
// one shared object instead of a new one per call: pre-solve asks for it for every touching contact every step, and
// those were much of the sim's garbage (the browser replays the sim many times over). Read it before asking again.
let wmScratch = null;
function manifold(contact) {
  if (wmScratch) wmScratch.pointCount = 0;
  const wm = contact.getWorldManifold(wmScratch);
  if (!wm || !wm.pointCount) return null;
  return (wmScratch = wm);
}
// Velocity along normal (nx, ny) of body a's point (px, py) relative to body b's, with no Vec2 made for it.
function closingSpeed(a, b, px, py, nx, ny) {
  const ca = a.getWorldCenter(), cb = b.getWorldCenter(), va = a.getLinearVelocity(), vb = b.getLinearVelocity();
  const wa = a.getAngularVelocity(), wb = b.getAngularVelocity();
  const rx = (va.x - wa * (py - ca.y)) - (vb.x - wb * (py - cb.y));
  const ry = (va.y + wa * (px - ca.x)) - (vb.y + wb * (px - cb.x));
  return rx * nx + ry * ny;
}

// The area of an entity's solid shapes, m² (kept on it: a body's shapes never change).
function areaOf(ent) {
  if (ent._area != null) return ent._area;
  const md = { mass: 0, center: Vec2(0, 0), I: 0 };
  let a = 0;
  for (let f = ent.body.getFixtureList(); f; f = f.getNext()) if (!f.isSensor()) { f.getShape().computeMass(md, 1); a += md.mass; }
  return ent._area = a;
}

function toPlanckShape(s) {
  if (s.t === 'circle') return new Circle(Vec2(s.x || 0, s.y || 0), s.r);
  return new Polygon(s.pts.map(([x, y]) => Vec2(x, y)));
}

export class Sim {
  constructor({ map, authoritative = true }) {
    this.auth = authoritative;
    this.canHurt = null;      // (attackerPid, victimPid) => false rules a hit on a mech out (the sandbox lobby); null: all count
    this.map = map;
    this.world = new World({ gravity: Vec2(0, GRAVITY), allowSleep: true });
    this.tick = 0;
    this.ents = new Map();       // id -> ent
    this.mechs = new Map();      // pid -> Mech
    this.events = [];            // fx/gameplay events, drained by whoever owns the Sim
    this.spawned = [];           // ents created since the owner last drained (server -> spawn records)
    this.lateGone = [];          // ids a round destroyed (drawn until the round is seen to land)
    this.goneBy = [];            // [id, pid] of what a player destroyed (that player draws its own mech in the past too)
    this.despawned = [];         // ids removed since the owner last drained
    // Server: [id, x, y, angle] of projectiles at the moments that matter between snapshots (first impact, removal),
    // so a browser can draw a round all the way to what it hit. Drained with spawned/despawned.
    this.marks = [];
    this._sparkQueue = [];       // [x, y, damage] waiting for the end of the step
    this._sparkSeq = 0;
    this.replaying = false;      // browser: true while re-simulating old inputs (suppresses events)
    this.onKill = null;          // (mech, killerPid) => void
    this._nextId = 1;
    this._impacts = new Map();
    this._hits = [];
    this._pierced = [];   // [round, prop, damage, speed kept, x, y]: rounds going on through what they broke
    this._hitCd = new Map();
    this._clangCd = new Map();
    this._dead = [];
    this._deadMechs = [];
    this._tickers = new Set();
    this._timed = new Set();

    // The static map is one body. Its pseudo-entity has id 0 so contact code can treat it like any other.
    this.groundEnt = { id: 0, kind: { name: 'ground', cat: 'map', dmg: 0 }, isGround: true, owner: 0, mech: null, hp: null };
    this.ground = this.world.createBody({ type: 'static', userData: this.groundEnt });
    this.groundEnt.body = this.ground;
    this._soft = false;          // any soft ground in the solids (setSolids)
    this.decks = { runs: [], of: new Map() };   // the one-way decks among them (decks.js)
    this.setSolids(map.solids);
    this.gateOf = null;          // () => { solid } | null: a wall on its way out of the map, asked every step (the Drift)
    this.hullOf = null;          // () => solid | null: the front of a machine that creeps over the map (the Drift's Scour)
    this._gate = this._hull = null;   // their fixtures, each holding the solid it is of
    // (X, Y, R, S) => boolean: takes a dig (shared/terrain quantDig) out of the map's ground, true if any changed, the
    // map's solids being then what is left (the Drift's map.drift.dig). Null: ground that cannot be dug (Sim.dig).
    this.digOf = null;
    this._digQueue = [];         // [X, Y, R, S] asked for and waiting for the end of the step
    this.dug = [];               // X, Y, R, S, ... of the digs that changed the ground, drained by the owner (the 'dig' message)
    // What the ground does to a thing touching it, besides stopping it: conveyor belts, one-way decks and bounce
    // caps (_groundTouch). All from the map and the bodies alone, so the browser's sim does it too and prediction
    // agrees. (A map that changes may gain any of them later, so this listens whatever the first solids are.)
    this.solidRays = false;      // true while a mech's body or module steps: its rays stop at grates (Mech.step)
    this.rayMech = null;         // the mech whose body steps: its rays find only the one-way decks that hold it up
    this._softMechs = new Map(); // mech -> how soft what it stands on is, this tick
    this._wet = [];              // the bodies that could be in a liquid, this tick
    this.world.on('pre-solve', (contact) => {
      const a = contact.getFixtureA(), b = contact.getFixtureB();
      if (a.getBody() === this.ground) this._groundTouch(contact, a, b, 1);
      else if (b.getBody() === this.ground) this._groundTouch(contact, b, a, -1);
    });
    if (this.auth) this._listen();
  }

  // ---- entities ----------------------------------------------------------------------------------------

  // The ground's fixtures, from the map's solids. A map that changes (the Drift) calls this again with what it has
  // become; the server and each browser do it for the same step, so prediction goes on agreeing.
  // A solid may also be: `oneWay` (a deck things come up through and land on), `soft` 0..1 (sand, mud: slows what
  // touches it), `bounce` (a cap that throws what lands on it that many metres up; true: BOUNCE_HEIGHT), `grate`
  // (rounds, beams and blasts go through; bodies do not), `conveyor`. A deck is shot through as a grate is.
  // Two more pieces of ground, which move: the Drift's sector wall being hauled up, and the hull of the Scour coming on
  // behind (`slot`: the field its fixture is kept in). Remade only when it has moved.
  setGate(solid, slot = '_gate') {
    if ((this[slot]?.getUserData() || null) === (solid || null)) return;
    if (this[slot]) this.ground.destroyFixture(this[slot]);
    this[slot] = solid ? this.ground.createFixture({
      shape: toPlanckShape(solid), friction: solid.friction ?? 0.7, restitution: solid.restitution ?? 0.05,
      filterCategoryBits: CAT.MAP, filterMaskBits: MASK.map, userData: solid,
    }) : null;
  }

  setSolids(solids) {
    // (a solid that is there already keeps its fixture: the Drift hands back the same objects for every square that
    // has not changed, and what rests on them is not disturbed)
    const want = new Set(solids), have = new Set();
    for (let f = this.ground.getFixtureList(), next; f; f = next) {
      next = f.getNext();
      const solid = f.getUserData();
      if (f === this._gate || f === this._hull) continue;
      if (want.has(solid) && !have.has(solid)) have.add(solid); else this.ground.destroyFixture(f);
    }
    this._soft = false;
    this.decks = deckRuns(solids);
    for (const solid of solids) {
      if (solid.soft > 0) this._soft = true;
      if (have.has(solid)) continue;
      this.ground.createFixture({
        shape: toPlanckShape(solid), friction: solid.friction ?? 0.7, restitution: solid.restitution ?? 0.05,
        filterCategoryBits: CAT.MAP, filterMaskBits: solid.grate || solid.oneWay ? MASK.map & ~CAT.PROJ : MASK.map, userData: solid,
      });
    }
  }

  // One touch between the ground (fixture `gf`, of the map solid in its userData) and something else (`of`), before
  // it is solved. `side`: 1 when the ground is the contact's fixture A (its normal then points from the ground).
  _groundTouch(contact, gf, of, side) {
    const solid = gf.getUserData();
    if (!solid) return;
    if (solid.conveyor) contact.setTangentSpeed(-side * solid.conveyor);
    if (!solid.oneWay && !solid.bounce) return;
    const body = of.getBody(), ent = body.getUserData();
    if (!ent || !body.isDynamic() || ent.kind.cat === 'proj' || ent.kind.fx) return;
    if (solid.oneWay && !holds(this.decks.of.get(solid), ent)) { contact.setEnabled(false); return; }
    if (!solid.bounce) return;
    // A bounce cap: what comes down on its top leaves at the speed that carries it `bounce` metres up, however
    // fast it fell. A mech goes as one piece, by its hull (the core, wheels, feet).
    const mech = ent.mech;
    if (mech && !(ent.kind.vital || ent.kind.hull)) return;
    const wm = manifold(contact);
    if (!wm || !wm.pointCount || wm.normal.y * side > -0.7) return;   // not its top
    const up = -Math.sqrt(2 * GRAVITY * (solid.bounce === true ? BOUNCE_HEIGHT : solid.bounce));
    if (body.getLinearVelocity().y < up * 0.5) return;                // on its way up already
    for (const e of mech ? mech.ents : [ent]) {
      const v = e.body.getLinearVelocity();
      e.body.setLinearVelocity(Vec2(v.x, up));
      e.body.setAwake(true);
    }
    contact.setEnabled(false);
    if (this.auth) this.emit({ t: 'clang', x: wm.points[0].x, y: wm.points[0].y, f: 30, m: 'rubber', ...(mech && { pid: mech.pid }) });
  }

  // Soft ground: a loose thing touching it loses sideways speed, by how soft it is. A mech slips instead: it is set
  // back a share of the way it is about to go, speed untouched, so every body is slowed by the same share however
  // hard it drives (taking speed off would stop a rover dead and hardly trouble a walker), and its wheels spin and
  // its feet labour. All its pieces are set back alike, by the softest thing any of its hull stands on.
  _softGround() {
    const mechs = this._softMechs;
    for (let ce = this.ground.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching() || !c.isEnabled()) continue;
      const fa = c.getFixtureA(), ga = fa.getBody() === this.ground, soft = (ga ? fa : c.getFixtureB()).getUserData()?.soft;
      if (!(soft > 0)) continue;
      const body = (ga ? c.getFixtureB() : fa).getBody(), ent = body.getUserData();
      if (!ent || !body.isDynamic() || !body.isAwake() || ent.kind.cat === 'proj' || ent.kind.fx) continue;
      if (ent.mech) { if (ent.kind.vital || ent.kind.hull) mechs.set(ent.mech, Math.max(mechs.get(ent.mech) || 0, soft)); continue; }
      const k = Math.max(0, 1 - SOFT_DRAG * Math.min(1, soft) * DT), v = body.getLinearVelocity();
      body.setLinearVelocity(Vec2(v.x * k, v.y));
      body.setAngularVelocity(body.getAngularVelocity() * k);
    }
    for (const [mech, soft] of mechs) {
      const back = mech.core.body.getLinearVelocity().x * DT * SOFT_SLIP * Math.min(1, soft);
      if (Math.abs(back) < 1e-4) continue;
      for (const e of mech.ents) { const p = e.body.getPosition(); e.body.setTransform(Vec2(p.x - back, p.y), e.body.getAngle()); }
    }
    mechs.clear();
  }

  // Liquids: map.liquids, [{ x0, y0, x1, y1, kind }] with y0 the surface, read afresh every tick (the map may put a
  // new list there whenever it likes). A body whose centre is in one is lifted by its density against the liquid's
  // and dragged; that is plain force, so the browser's sim does it too. What a liquid does to the thing (slag burns,
  // rot eats, coolant puts fires out) is the server's alone, a pulse every LIQUID_EVERY ticks.
  _liquids(liquids) {
    const pulse = this.auth && this.tick % LIQUID_EVERY === 0, wet = this._wet;
    // What could be in one: the dynamic bodies, gathered once a tick. (Not a broadphase query of each pool's box: that
    // walks every rock fixture of its bed, hundreds on the Drift, and was a twelfth of the tick.)
    if (!liquids.length) return;
    for (const ent of this.ents.values()) {
      const body = ent.body;
      if (body && !ent.isGround && !ent.gone && body.isDynamic() && !ent.kind.fx) wet.push(body);
    }
    for (const L of liquids) {
      const liq = LIQUIDS[L.kind] || LIQUIDS.water;
      for (const body of wet) {
        const ent = body.getUserData();
        if (!ent || ent.gone) continue;
        const c = body.getWorldCenter();
        if (c.x < L.x0 || c.x > L.x1 || c.y < L.y0 || c.y > L.y1) continue;
        if (ent.kind.cat === 'proj') {
          const v = body.getLinearVelocity(), k = Math.exp(-PROJ_WADE * liq.drag * v.length() * DT);
          body.setLinearVelocity(Vec2(v.x * k, v.y * k));
          continue;
        }
        if (body.isAwake()) {
          const under = Math.min(1, (c.y - L.y0) / LIQUID_OVER), k = Math.max(0, 1 - liq.drag * DT);
          const v = body.getLinearVelocity();
          body.setLinearVelocity(Vec2(v.x * k, v.y * k));
          body.setAngularVelocity(body.getAngularVelocity() * k);
          // (A body that floats of itself, a hover, has no weight for the liquid to carry.)
          const g = body.getGravityScale();
          // A mech is never floated off its feet: it is carried for at most MECH_FLOAT of its weight, so it wades the
          // bed (lighter, slower) and can walk or drive out, where a crate bobs at the surface.
          if (g > 0) { const lift = liq.density * areaOf(ent) * GRAVITY * g * under; body.applyForceToCenter(Vec2(0, -(ent.mech ? Math.min(lift, MECH_FLOAT * body.getMass() * GRAVITY * g) : lift)), false); }
        }
        if (!pulse) continue;
        const mech = ent.mech, secs = LIQUID_EVERY * DT;
        if (liq.douse) this.douse(ent);
        if (mech ? !ent.kind.vital || !liq.hull : !liq.prop || ent.hp == null) continue;
        this.elem = liq.elem || null;
        this.damage(ent, mech ? mech.maxHp * liq.hull * secs : liq.prop * secs, 0, liq.type, c.x, c.y);
        this.elem = null;
      }
    }
    wet.length = 0;
  }

  // Puts out what burns on `ent`: a mech's fire (guns.js 'burn') when it is any piece of one, a wooden thing's
  // (props.js 'propFire') otherwise. Server only. Returns whether anything was burning.
  douse(ent) {
    if (!this.auth || !ent || ent.gone) return false;
    let out = false;
    for (const f of this._tickers) {
      if (f.gone) continue;
      if (f.kind.name === 'burn' && ent.mech && f.data.pid === ent.mech.pid && f.data.left > 0) { f.data.left = 0; out = true; }
      else if (f.kind.name === 'propFire' && f.data.id === ent.id) { this.despawn(f); if (ent.data) ent.data.heat = 0; out = true; }
    }
    return out;
  }

  _allocId() {
    for (let i = 0; i < 65535; i++) {
      const id = this._nextId;
      this._nextId = this._nextId >= 65535 ? 1 : this._nextId + 1;
      if (!this.ents.has(id)) return id;
    }
    throw new Error('out of entity ids');
  }

  // o: { x, y, angle, vx, vy, w, owner (pid), group (collision group), mech, scale, mat, id, data,
  //      densityScale (multiplies every fixture's density) }
  spawn(kindRef, o = {}) {
    const kind = typeof kindRef === 'string' ? KINDS[kindRef] : kindRef;
    if (!kind) throw new Error(`unknown kind ${kindRef}`);
    const id = o.id ?? this._allocId();
    const scale = o.scale ?? 1;
    const mat = kind.usesMaterial ? MATERIALS[o.mat] || MATERIALS.steel : null;
    const body = this.world.createBody({
      type: kind.type, position: Vec2(o.x || 0, o.y || 0), angle: o.angle || 0,
      linearVelocity: Vec2(o.vx || 0, o.vy || 0), angularVelocity: o.w || 0,
      bullet: !!kind.bullet, fixedRotation: !!kind.fixedRotation,
      linearDamping: kind.linearDamping || 0, angularDamping: kind.angularDamping || 0,
      gravityScale: kind.gravityScale ?? 1,
    });
    const ent = {
      id, kind, body, scale, mat: mat ? mat.id : null,
      owner: o.owner || 0, ownerTick: this.tick, mech: o.mech || null,
      hp: kind.hp ? kind.hp * scale * scale : null, maxHp: kind.hp ? kind.hp * scale * scale : null,
      born: this.tick, ttl: kind.ttl ? sec(kind.ttl) : 0, data: o.data || {}, gone: false, dirty: true,
    };
    body.setUserData(ent);
    const shapes = this.shapesOf(kind, scale);
    for (const s of shapes) {
      body.createFixture({
        shape: toPlanckShape(s),
        density: (s.density ?? kind.density) * (mat ? mat.density : 1) * (o.densityScale || 1),
        friction: s.friction ?? kind.friction,
        restitution: s.restitution ?? (mat && mat.restitution != null ? mat.restitution : kind.restitution),
        isSensor: !!(s.sensor || kind.sensor),
        filterCategoryBits: CATBITS[kind.cat], filterMaskBits: kind.mask ?? (kind.noProj ? MASK[kind.cat] & ~CAT.PROJ : MASK[kind.cat]), filterGroupIndex: o.group || 0,
        userData: s,
      });
    }
    this.ents.set(id, ent);
    if (kind.tick) this._tickers.add(ent);
    if (ent.ttl) this._timed.add(ent);
    this.spawned.push(ent);
    return ent;
  }

  shapesOf(kind, scale = 1) {
    if (scale === 1 || kind.fixedShape) return kind.shapes;
    const cache = kind._scaled || (kind._scaled = new Map());
    let shapes = cache.get(scale);
    if (!shapes) cache.set(scale, shapes = kind.shapes.map((s) => scaleShape(s, scale)));
    return shapes;
  }

  despawn(ent) {
    if (!ent || ent.gone) return;
    ent.gone = true;
    if (this.world.isLocked() || this._stepping) this._dead.push(ent);
    else this._remove(ent);
  }

  mark(ent, x, y) {
    const p = ent.body.getPosition();
    if (this.marks.length < 512) this.marks.push([ent.id, +(x ?? p.x).toFixed(2), +(y ?? p.y).toFixed(2), +ent.body.getAngle().toFixed(2)]);
  }

  _remove(ent) {
    this.ents.delete(ent.id);
    this._tickers.delete(ent);
    this._timed.delete(ent);
    if (this.auth && ent.kind.cat === 'proj') this.mark(ent);
    this.world.destroyBody(ent.body);
    this.despawned.push(ent.id);
  }

  emit(ev) { if (!this.replaying) this.events.push(ev); }

  // ---- stepping ----------------------------------------------------------------------------------------

  step() {
    this.tick++;
    if (this.gateOf) this.setGate(this.gateOf()?.solid);
    if (this.hullOf) {
      const was = this._hull;
      this.setGate(this.hullOf(), '_hull');
      // (ground that moves into a thing at rest does not wake it)
      if (this._hull && this._hull !== was) {
        const b = this._hull.getAABB(0);
        for (const ent of this.entsInRect(b.upperBound.x - 1, b.lowerBound.y, b.upperBound.x + 0.1, b.upperBound.y)) ent.body.setAwake(true);
      }
    }
    this._stepping = true;
    for (const mech of this.mechs.values()) {
      if (!mech.alive) continue;
      const n0 = this.events.length, s0 = this.spawned.length;
      mech.step();
      // A shot is seen and heard when its round appears.
      if (this.auth) for (let i = s0; i < this.spawned.length; i++) if (isPast(this.spawned[i])) { this._markLate(n0); break; }
    }
    if (this.auth) for (const ent of this._tickers) {
      if (ent.gone) continue;
      const n0 = this.events.length, g0 = this._dead.length;
      this.elem = ent.kind.elem; ent.kind.tick(this, ent); this.elem = null;
      if (isPast(ent)) this._markLate(n0, g0);
    }
    if (this._soft) this._softGround();
    const liquids = this.map.liquids;
    if (liquids && liquids.length) this._liquids(liquids);
    if (this.decks.runs.length) for (const mech of this.mechs.values()) if (mech.alive) mech.drop.mark();
    this.world.step(DT, 8, 3);
    if (this.auth) this._resolve();
    this._stepping = false;
    if (this._sparkQueue.length) this._sparks();
    for (const ent of this._dead) this._remove(ent);
    this._dead.length = 0;
    for (const mech of this._deadMechs) {
      const killer = mech._killer;
      leaveWreck(this, mech);
      mech.destroy();
      if (this.onKill) this.onKill(mech, killer);
    }
    this._deadMechs.length = 0;
    if (this._digQueue.length) this._digs();
  }

  // ---- ground that can be dug ----------------------------------------------------------------------------

  // Takes a disc of radius `r` (m) out of the ground round (x, y), at `strength` 0..1: under half only wears the
  // surface back, past half clears rock, 1 clears all of it. Server only, on a map that can be dug (digOf). Digs are
  // asked for from contacts and blasts, while planck may be in a step and fixtures cannot change, so they wait for
  // the end of the step (_digs): what a blast reaches is worked out against the ground as it was before it.
  dig(x, y, r, strength) {
    if (!this.auth || !this.digOf || !(r > 0) || !(strength > 0) || this._digQueue.length >= DIG_QUEUE_MAX) return;
    this._digQueue.push(quantDig(x, y, r, strength));
  }

  // The digs this step asked for, in order: the map takes each, and those that changed rock are kept for the owner to
  // send (`dug`). Then the ground's fixtures once. A piece that went takes its contacts with it, which wakes whatever
  // was resting on it (planck), so a thing asleep on ground that is dug away falls.
  _digs() {
    const q = this._digQueue;
    let changed = false;
    if (this.digOf) for (const d of q) if (this.digOf(d[0], d[1], d[2], d[3])) { changed = true; this.dug.push(d[0], d[1], d[2], d[3]); }
    q.length = 0;
    if (changed) this.setSolids(this.map.solids);
  }

  _listen() {
    this.world.on('post-solve', (contact, impulse) => {
      let imp = 0;
      for (const v of impulse.normalImpulses) imp += v;
      // A round's own measure of the hit (begin-contact), used once: on the solve that stops it, not while a spent
      // round lies against what it hit.
      const rh = contact._roundHit;
      if (rh) contact._roundHit = null;
      if (imp < IMPACT_MIN && !(rh && (rh[0] >= IMPACT_MIN || rh[1] >= IMPACT_MIN))) return;
      const fa = contact.getFixtureA(), fb = contact.getFixtureB();
      const ea = fa.getBody().getUserData(), eb = fb.getBody().getUserData();
      const sa = fa.getUserData(), sb = fb.getUserData();
      const key = ea.id * 65536 + eb.id;
      let rec = this._impacts.get(key);
      if (!rec) {
        const wm = manifold(contact);
        const p = wm && wm.points && wm.points[0] ? wm.points[0] : fa.getBody().getPosition();
        this._impacts.set(key, rec = { ea, eb, ab: 0, ba: 0, imp: 0, vn: 0, x: p.x, y: p.y });
      }
      rec.imp = Math.max(rec.imp, imp);
      rec.vn = Math.max(rec.vn, contact._vn || 0);
      const e = contact.getRestitution();
      rec.ab = Math.max(rec.ab, rh?.[0] != null ? this._contactDamage(ea, sa, eb, rh[0], e, true) : this._contactDamage(ea, sa, eb, imp, e));
      rec.ba = Math.max(rec.ba, rh?.[1] != null ? this._contactDamage(eb, sb, ea, rh[1], e, true) : this._contactDamage(eb, sb, ea, imp, e));
    });
    // A pierced contact stays unsolved for as long as the two still overlap (planck enables it again each step).
    // planck pools its contacts across every world, so the mark names its two fixtures and dies with the touch.
    // Before the solve: how fast the two close along the normal at the contact (for the clang).
    this.world.on('end-contact', (contact) => { contact._pierce = null; });
    this.world.on('pre-solve', (contact) => {
      const pf = contact._pierce;
      if (pf && pf[0] === contact.getFixtureA() && pf[1] === contact.getFixtureB()) { contact.setEnabled(false); return; }
      if (pf) contact._pierce = null;
      const wm = manifold(contact);
      if (!wm || !wm.pointCount) { contact._vn = 0; return; }
      const ba = contact.getFixtureA().getBody(), bb = contact.getFixtureB().getBody(), n = wm.normal;
      let vn = 0;
      for (let i = 0; i < wm.pointCount; i++) {
        const p = wm.points[i];
        vn = Math.max(vn, closingSpeed(ba, bb, p.x, p.y, n.x, n.y));   // the normal points from A to B
      }
      contact._vn = vn;
    });
    this.world.on('begin-contact', (contact) => {
      const fa = contact.getFixtureA(), fb = contact.getFixtureB();
      const ea = fa.getBody().getUserData(), eb = fb.getBody().getUserData();
      if (isRound(ea, fa) || isRound(eb, fb)) {
        this._measureRound(contact, ea, fa, eb, fb);
        const rh = contact._roundHit;
        if (rh && (rh[0] != null ? this._pierce(contact, ea, fa, eb, rh[0]) : this._pierce(contact, eb, fb, ea, rh[1]))) return;
      }
      if (!ea.kind.hit && !eb.kind.hit) return;
      const wm = manifold(contact);
      const hasPoint = wm && wm.pointCount > 0;
      const pa = fa.getBody().getPosition();
      const point = hasPoint ? { x: wm.points[0].x, y: wm.points[0].y } : { x: pa.x, y: pa.y };
      const n = wm && wm.normal ? { x: wm.normal.x, y: wm.normal.y } : { x: 0, y: -1 };   // points from A to B
      if (ea.kind.hit) this._hits.push([ea, eb, point, { x: -n.x, y: -n.y }, fb.getUserData()]);
      if (eb.kind.hit) this._hits.push([eb, ea, point, n, fa.getUserData()]);
    });
  }

  // High-velocity rounds (kind.pierce: the sniper's; or any round loaded armour piercing) go through a crate or
  // other breakable prop their hit would break: the contact is never solved, the prop breaks, and the round
  // goes on having lost only the share of its speed that breaking it took. One that could not break it, or an
  // explosive tip (it bursts on what it touches), hits as ever. `imp`: the round's own measure (_measureRound).
  _pierce(contact, rnd, rf, prop, imp) {
    if (!(rnd.kind.pierce || rnd.data.ap) || rnd.data.spent || (rnd.data.tip && rnd.kind.tip)) return false;
    if (prop.mech || prop.isGround || prop.hp == null || prop.gone || prop.kind.cat === 'proj') return false;
    const shape = rf.getUserData();
    const dc = this._contactDamage(rnd, shape, prop, imp, 0, true);
    // What damage() will make of it: explosive tips' dmgK (none here) and the shooter's hull material (glass).
    const shooter = this.mechs.get(this.creditOf(rnd)), k = (rnd.data.dmgK ?? 1) * (shooter?.mat.dealt ?? 1) * (shooter?.dealtK ?? 1);
    const d = dc * k;
    if (!(d > 0) || d < prop.hp) return false;
    // Damage runs (imp x mult - min) x c: the impulse that would just have broken it, as a share of this one.
    const mult = shape.dmg ?? rnd.kind.dmg, min = shape.min * roundK(rnd);
    const need = ((imp * mult - min) * prop.hp / d + min) / mult;
    const keep = Math.max(0, 1 - need / imp);
    contact._pierce = [contact.getFixtureA(), contact.getFixtureB()];
    contact._roundHit = null;
    contact.setEnabled(false);
    const wm = manifold(contact);
    const p = wm && wm.pointCount ? wm.points[0] : rnd.body.getPosition();
    this._pierced.push([rnd, prop, dc, keep, p.x, p.y]);
    return true;
  }

  // Before the solver touches it (begin-contact runs ahead of the solve, in the step or the TOI pass), so the
  // velocities are the ones it arrived with. Stores on the contact, per side, the impulse a head-on stop at that
  // closing speed would give: m_eff x |v| x (1 + the plain restitution), times the graze factor. A round's damage
  // then does not depend on where on a hull it lands, only on how fast and (for a graze) how flat.
  _measureRound(contact, ea, fa, eb, fb) {
    const wm = manifold(contact);
    if (!wm || !wm.pointCount) return;
    const p = wm.points[0], n = wm.normal;   // n: from A to B
    const ba = fa.getBody(), bb = fb.getBody();
    const va = ba.getLinearVelocityFromWorldPoint(p), vb = bb.getLinearVelocityFromWorldPoint(p);
    const rx = va.x - vb.x, ry = va.y - vb.y;
    const speed = Math.hypot(rx, ry);
    const closing = rx * n.x + ry * n.y;
    if (closing <= 0 || speed < 1e-6) return;   // separating already
    const s = closing / speed;
    const t = Math.min(1, Math.max(0, (s - GRAZE_NONE) / (GRAZE_FULL - GRAZE_NONE)));
    const graze = t * t * (3 - 2 * t);
    // Translational effective mass only: the rotational term is exactly the off-centre falloff this replaces.
    const ma = ba.isDynamic() ? ba.getMass() : 0, mb = bb.isDynamic() ? bb.getMass() : 0;
    const inv = (ma > 0 ? 1 / ma : 0) + (mb > 0 ? 1 / mb : 0);
    if (!inv) return;
    const plain = 1 + Math.max(ea.kind.restitution ?? 0, eb.kind.restitution ?? 0);
    const imp = (speed / inv) * plain * graze;
    contact._roundHit = [isRound(ea, fa) ? imp : null, isRound(eb, fb) ? imp : null];
  }

  // `measured`: imp is a round's own measure (_measureRound), already free of the bounce.
  _contactDamage(att, shape, vic, imp, bounce, measured = false) {
    // Cleave (kind.cleave, the blades): a blade's blow on an enemy's weapon or module (not its hull, not another
    // blade, so a clash is still only a clash) lands on that mech's core for this share, see _hurt. Without it a gun
    // barrel held out is armour: the blade stops dead on it and deals nothing, and the arm's-length fight is lost.
    const cleaves = att.kind.cleave && shape.min != null && vic.mech && vic.mech !== att.mech && !vic.kind.vital && !vic.kind.hull && !vic.kind.cleave;
    if (!cleaves && (vic.isGround || (vic.hp == null && !(vic.mech && (vic.kind.vital || vic.kind.hull))))) return 0;
    // Wheels and feet are hull too, but only to things made to hurt (rounds, blades): not to the floor they run on.
    if (vic.mech && !vic.kind.vital && shape.min == null) return 0;
    if (att.mech && att.mech === vic.mech) return 0;
    const mult = shape.dmg ?? att.kind.dmg ?? DEFAULT_DMG[att.kind.cat];
    const flat = shape.flat || 0;
    // `min` on a shape selects the original game's formula: impulse x multiplier, minus `min`.
    // A bouncy hull material (silicone) throws things back harder, which raises the impulse; take that extra
    // out again, or the bounce that is meant to protect the hull would be what hurts it.
    const plain = Math.max(att.kind.restitution, vic.kind.restitution);
    if (shape.min != null && !measured && bounce > plain) imp *= (1 + plain) / (1 + bounce);
    let d = shape.min != null ? Math.max(0, imp * mult - shape.min * roundK(att)) : Math.max(0, imp - DAMAGE_THRESHOLD) * mult;
    if (!vic.mech && att.kind.objectDmg) d *= att.kind.objectDmg;
    d += flat;
    // A mech's body part may change what its collisions deal and take (the hover's Ram Plating).
    if (att.mech?.body?.contactDealt) d = att.mech.body.contactDealt(d, att, vic, imp);
    if (vic.mech?.body?.contactTaken) d = vic.mech.body.contactTaken(d, att, vic);
    return cleaves ? d * att.kind.cleave : d;
  }

  _resolve() {
    const tick = this.tick;
    let clangs = 0;
    for (const [key, r] of this._impacts) {
      const { ea, eb } = r;
      if (ea.gone || eb.gone) continue;
      let dealt = 0;
      const past = isPast(ea) || isPast(eb);
      if ((r.ab >= 1 || r.ba >= 1) && !(this._hitCd.get(key) > tick)) {
        this._hitCd.set(key, tick + HIT_COOLDOWN);
        // What a projectile does is marked `late`: browsers draw projectiles a moment in the past and hold these
        // events (and what the round destroyed) until it is seen to land.
        const n0 = this.events.length, g0 = this._dead.length;
        // A round that already broke through a mech's deflector field (it paid there) is not stopped a second time.
        const through = (a, b) => a.data?.through != null && a.data.through === b.mech?.pid;
        // melee: the blow is a blade's, which a deflector field pays more to soak (shieldgen.js MELEE_DRAIN).
        this.pierce = through(ea, eb); this.melee = !!ea.kind.cleave;
        const dab = r.ab >= 1 ? this._hurt(eb, r.ab, ea, r.x, r.y) : 0;
        this.pierce = through(eb, ea); this.melee = !!eb.kind.cleave;
        const dba = r.ba >= 1 ? this._hurt(ea, r.ba, eb, r.x, r.y) : 0;
        this.pierce = this.melee = false;
        dealt += dab + dba;
        // The attacker's kind may follow up on damage it dealt (a serrated blade's bleed).
        if (dab > 0 && ea.kind.dealt) ea.kind.dealt(this, ea, eb, dab, r.x, r.y);
        if (dba > 0 && eb.kind.dealt) eb.kind.dealt(this, eb, ea, dba, r.x, r.y);
        if (past) this._markLate(n0, g0);
      }
      if (!dealt && r.imp > CLANG_IMPULSE && r.vn > CLANG_SPEED && clangs < 6 && !(this._clangCd.get(key) > tick)) {
        clangs++;
        this._clangCd.set(key, tick + CLANG_COOLDOWN);
        // pid / by: the mechs in it, so each of their players hears it when their own (past) mech gets there.
        const ev = { t: 'clang', x: r.x, y: r.y, f: Math.min(r.imp, 60) };
        if (ea.mech) ev.pid = ea.mech.pid;
        if (eb.mech) ev.by = eb.mech.pid;
        const snd = ea.kind.sound || eb.kind.sound;   // what it is made of, when not metal (sound.js: a knock, not a ring)
        if (snd) ev.m = snd;
        if (past) ev.late = 1;
        this.emit(ev);
      }
    }
    // Whoever's mech last shoved a prop gets credit for what that prop then hits. (Only once every blow above is dealt:
    // what hits a mech does it on the account of whoever sent it, not of the mech it has just touched.)
    for (const { ea, eb } of this._impacts.values()) {
      if (ea.gone || eb.gone) continue;
      if (ea.mech && !eb.mech && !eb.isGround && eb.kind.cat !== 'proj') { eb.owner = ea.owner; eb.ownerTick = tick; }
      if (eb.mech && !ea.mech && !ea.isGround && ea.kind.cat !== 'proj') { ea.owner = eb.owner; ea.ownerTick = tick; }
    }
    this._impacts.clear();
    if (tick % 600 === 0) {
      for (const [k, t] of this._hitCd) if (t < tick) this._hitCd.delete(k);
      for (const [k, t] of this._clangCd) if (t < tick) this._clangCd.delete(k);
    }

    for (const [rnd, prop, dmg, keep, x, y] of this._pierced) {
      if (rnd.gone) continue;
      const n0 = this.events.length, g0 = this._dead.length;
      if (!prop.gone) {
        if (this.auth) this.mark(rnd, x, y);
        this._hurt(prop, dmg, rnd, x, y);
      }
      const v = rnd.body.getLinearVelocity();
      rnd.body.setLinearVelocity(Vec2(v.x * keep, v.y * keep));
      if (isPast(rnd)) this._markLate(n0, g0);
    }
    this._pierced.length = 0;

    for (const [ent, other, point, normal, otherShape] of this._hits) {
      if (ent.gone || other.gone) continue;
      const n0 = this.events.length, g0 = this._dead.length;
      this.elem = ent.kind.elem; ent.kind.hit(this, ent, other.isGround ? null : other, point, normal, otherShape); this.elem = null;
      if (isPast(ent)) this._markLate(n0, g0);
    }
    this._hits.length = 0;

    for (const ent of this._timed) {
      if (!ent.gone && tick - ent.born >= ent.ttl) {
        const n0 = this.events.length, g0 = this._dead.length;
        if (ent.kind.expire) { this.elem = ent.kind.elem; ent.kind.expire(this, ent); this.elem = null; }
        this.despawn(ent);
        if (isPast(ent)) this._markLate(n0, g0);
      }
    }

    const b = this.map.bounds;
    for (const ent of this.ents.values()) {
      if (ent.gone) continue;
      const p = ent.body.getPosition();
      if (p.y > b.killY || p.x < b.x0 - 20 || p.x > b.x1 + 20 || p.y < b.y0 - 60) {
        if (ent.mech) { if (ent.kind.vital) this.killMech(ent.mech, this.creditOfMech(ent.mech)); }
        else this.despawn(ent);
      }
    }
  }

  // The original game's sparks: damage breaks into pieces of random size that add up to exactly it (each a random
  // share of what is left, as many pieces as that takes, so a hit is a wild mix of big pieces and small ones). Each piece is a
  // spark as big as its share and living SPARK_LIFE divided by it: one point is a small spark that bounces about for
  // half a second, a hundred are a huge bright flash gone in a blink. Capped so a minigun cannot flood the arena
  // (past the caps, the hits that do not fit throw nothing).
  _sparks() {
    let live = 0;
    for (const ent of this.ents.values()) if (ent.kind.fx && !ent.gone) live++;
    let made = 0;
    const rnd = () => { let h = (Math.imul(this.tick, 2654435761) ^ Math.imul(++this._sparkSeq, 40503)) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };
    for (const [x, y, damage] of this._sparkQueue) {
      let left = Math.max(1, Math.round(damage));
      for (let n = 0; left > 0 && made < SPARKS_PER_STEP && live + made < SPARKS_LIVE; n++, made++) {
        const last = made + 1 >= SPARKS_PER_STEP || live + made + 1 >= SPARKS_LIVE;
        const size = Math.min(SPARK_MAX_SCALE, last ? left : Math.max(1, Math.round(rnd() * left)));
        left -= size;
        const flash = sec(SPARK_LIFE) / size <= SPARK_FLASH_TICKS;
        const a = rnd() * Math.PI * 2, speed = flash ? 3 * rnd() : Math.min(60, 25 * size) * (0.5 + 0.5 * rnd());
        const ent = this.spawn('spark', {
          x, y, angle: a, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
          scale: size,
        });
        ent.ttl = sparkTicks(size);
      }
    }
    this._sparkQueue.length = 0;
  }

  // What a round did is shown when the round is seen to land: its effects, the things it destroyed, and the mech
  // it killed (whose pieces are removed after this, at the end of the step).
  _markLate(from, gone = this._dead.length) {
    for (let i = from; i < this.events.length; i++) {
      const ev = this.events[i];
      if (ev.late) continue;
      ev.late = 1;
      if (ev.t === 'kill') for (const e of this.mechs.get(ev.pid)?.ents || []) this.lateGone.push(e.id);
    }
    for (let i = gone; i < this._dead.length; i++) this.lateGone.push(this._dead[i].id);
  }

  // Pid that should be credited for damage this entity deals.
  creditOf(ent) {
    if (ent.isGround) return 0;
    if (ent.mech) return ent.mech.pid;
    return this.tick - ent.ownerTick <= sec(KILL_CREDIT_SECONDS) || ent.kind.cat === 'proj' ? ent.owner : 0;
  }

  creditOfMech(mech) {
    return this.tick - mech.lastHitTick <= sec(KILL_CREDIT_SECONDS) ? mech.lastHitBy : 0;
  }

  // ---- damage ------------------------------------------------------------------------------------------

  // Contact damage from `att` to `vic`. A round may carry its ammunition in its data (shared/parts/weapons/guns.js):
  // dmgK scales the hit, fire is the share of it that lands as energy, ap the share of the hull material's
  // kinetic resistance it goes through (read in damage()).
  _hurt(vic, amount, att, x, y) {
    // A cleaving blade's blow on a weapon or module is dealt to the mech's core (see _contactDamage).
    if (vic.mech && !vic.kind.vital && !vic.kind.hull) vic = vic.mech.core;
    const d = att.data, by = this.creditOf(att);
    if (!d || !(d.dmgK || d.fire || d.ap)) return this.damage(vic, amount, by, 'kinetic', x, y);
    amount *= d.dmgK ?? 1;
    this.ap = d.ap || 0;
    let dealt = this.damage(vic, amount * (1 - (d.fire || 0)), by, 'kinetic', x, y);
    this.ap = 0;
    if (d.fire) { const e = this.elem; this.elem = 'fire'; dealt += this.damage(vic, amount * d.fire, by, 'energy', x, y); this.elem = e; }
    return dealt;
  }

  // type: 'kinetic' | 'energy' | 'blast'. Returns the damage actually applied.
  // `this.elem` (set around the call: a kind's `elem` for its hit / tick / expire, or by the part dealing it) says
  // what kind of energy it is, 'fire' | 'shock' | 'plasma', for the browser's sounds and for fields: anything
  // energy but fire stuns a deflector field (shieldgen.js absorb).
  damage(ent, amount, attackerPid = 0, type = 'kinetic', x, y) {
    if (!this.auth || !ent || ent.gone || ent.isGround || amount <= 0) return 0;
    const p = ent.body.getPosition();
    x ??= p.x; y ??= p.y;
    const mech = ent.mech;
    // The attacker's hull material may make everything it does hit harder (glass).
    // ... and so may its Overcharge (Mech.dealtK).
    if (attackerPid && attackerPid !== mech?.pid) { const am = this.mechs.get(attackerPid); amount *= (am?.mat.dealt ?? 1) * (am?.dealtK ?? 1); }
    if (mech) {
      if (!(ent.kind.vital || ent.kind.hull) || !mech.alive || mech.invuln > 0) return 0;
      // A lobby may rule some hits out (the sandbox: pilots cannot hurt each other). canHurt(by, victimPid).
      if (this.canHurt && attackerPid && attackerPid !== mech.pid && !this.canHurt(attackerPid, mech.pid)) return 0;
      // Armour-piercing rounds (_hurt) go through part of what the material would stop.
      const taken = mech.mat.taken[type] ?? 1;
      amount *= this.ap && taken < 1 ? taken + (1 - taken) * this.ap : taken;
      amount *= mech.damageScale(type, attackerPid);
      if (amount > 0) amount = mech.absorb(amount, type, x, y, attackerPid && attackerPid !== mech.pid ? attackerPid : 0);
      if (amount <= 0) return 0;
      const before = mech.hp;
      mech.hp -= amount;
      mech.hurt?.(amount, type, attackerPid && attackerPid !== mech.pid ? attackerPid : 0);   // an astrophage tank feeds on it; a cloak flickers
      if (attackerPid && attackerPid !== mech.pid) { mech.lastHitBy = attackerPid; mech.lastHitTick = this.tick; }
      // The attacker's parts may react to the damage they dealt (vampire nanites): Part.onDealt(amount, type, victim).
      const att = attackerPid && attackerPid !== mech.pid ? this.mechs.get(attackerPid) : null;
      if (att?.alive) for (const part of att.parts) part.onDealt?.(Math.min(amount, Math.max(0, before)), type, mech);
      // Radiation ticks quietly: the health bars show it; sparks every second would not.
      if (type !== 'rads') this._sparkQueue.push([x, y, amount]);
      // m: a blade's blow (melee), b: a beam's burn (sim.beam, set around the call), each heard with its own cue.
      if (type !== 'rads') this.emit({ t: 'hit', id: ent.id, pid: mech.pid, by: attackerPid, x, y, d: amount, hp: Math.max(0, mech.hp), k: type, ...(this.melee && { m: 1 }), ...(this.beam && { b: 1 }), ...(this.elem && { e: this.elem }) });
      if (mech.hp <= 0) this.killMech(mech, attackerPid && attackerPid !== mech.pid ? attackerPid : this.creditOfMech(mech), type);
      return amount;
    }
    if (ent.hp == null) return 0;
    if (this.elem === 'fire' && ent.kind.flammable) kindle(this, ent, amount, attackerPid);   // wood catches (props.js)
    ent.hp -= amount;
    this._sparkQueue.push([x, y, amount]);
    this.emit({ t: 'hit', id: ent.id, by: attackerPid, x, y, d: amount, hp: Math.max(0, ent.hp), k: type, ...(this.elem && { e: this.elem }) });
    if (ent.hp <= 0) {
      ent.hp = null;   // already broken: its own death blast must not break it again
      this.emit({ t: 'break', id: ent.id, by: attackerPid || undefined, x: p.x, y: p.y, kind: ent.kind.id, s: ent.scale, ...(ent.kind.sound && { m: ent.kind.sound }) });
      if (attackerPid) this.goneBy.push([ent.id, attackerPid]);
      if (ent.kind.death) ent.kind.death(this, ent, attackerPid);
      this.despawn(ent);
    }
    return amount;
  }

  // cause: the damage type that finished it ('kinetic' | 'energy' | 'blast' | 'rads'), or 'fall' / 'command'.
  killMech(mech, killerPid = 0, cause = 'fall') {
    if (!this.auth || !mech.alive) return;
    mech.alive = false;
    mech._killer = killerPid === mech.pid ? 0 : killerPid;
    const p = mech.core.body.getPosition();
    this.emit({ t: 'kill', pid: mech.pid, by: mech._killer, x: p.x, y: p.y, cause });
    if (mech._killer) for (const e of mech.ents) this.goneBy.push([e.id, mech._killer]);
    // Parts that do something as the mech dies (a reactive core going up): Part.onDeath(cause).
    for (const part of mech.parts) part.onDeath?.(cause);
    if (this._stepping) this._deadMechs.push(mech);
    else { leaveWreck(this, mech); mech.destroy(); if (this.onKill) this.onKill(mech, mech._killer); }
  }

  // Radial blast: damage and impulse fall off linearly to zero at `radius`. Push is scaled by BLAST_PUSH.
  // `spare`: a mech the blast leaves alone. `look`: extra fields for how the client draws it (e.g. { s: 'atom' }).
  // Walls stop it and blades soak most of it (blastCover); `w` tells the client how far it reaches each way.
  // It digs the ground round its centre as BLAST_DIG says; `look.dig` (not sent) changes that: false digs nothing,
  // { r, s } is a disc of r m at strength s (0..1), either left out taking the table's.
  explode(x, y, radius, dmg, impulse, pid = 0, type = 'blast', spare = null, look = null) {
    const { dig, ...shown } = look || {};
    const w = this.blastReach(x, y, radius, spare);
    this.emit({ t: 'boom', x, y, r: radius, by: pid || undefined, ...(w && { w }), ...shown });
    if (!this.auth) return;
    if (dig !== false) { const [r, s] = blastDig(radius, dmg); this.dig(x, y, dig?.r ?? r, dig?.s ?? s); }
    for (const ent of this.entsInCircle(x, y, radius)) {
      const body = ent.body;
      if (spare && ent.mech === spare) continue;
      const cover = this.blastCover(x, y, ent, spare);
      if (cover <= 0) continue;
      if (body.isStatic() || body.isKinematic()) { if (ent.hp != null) this.damage(ent, dmg * 0.5 * cover, pid, type); continue; }
      const c = body.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy) || 0.001;
      const f = Math.max(0, 1 - d / radius) * cover;
      if (f <= 0) continue;
      dx /= d; dy /= d;
      const dv = Math.min((impulse * BLAST_PUSH * f) / Math.max(body.getMass(), 0.2), 70);
      body.applyLinearImpulse(Vec2(dx * dv * body.getMass(), dy * dv * body.getMass()), c, true);
      // One blast hurts a mech once, through its core; its wheels and feet only get thrown.
      if (!ent.mech || ent.kind.vital) this.damage(ent, dmg * f, pid, type, c.x, c.y);
    }
  }

  // A blast along the segment (x1, y1)-(x2, y2) instead of round a point: what is within `width` of the line takes
  // damage and push falling off linearly with its distance from it (|cross product| with the line's direction, or
  // the distance to the nearer end past either end), each thing once, thrown straight away from the line.
  // It digs a row of discs along the line, each as a blast of radius `width` would (`look.dig` as for explode).
  explodeLine(x1, y1, x2, y2, width, dmg, impulse, pid = 0, type = 'blast', spare = null, look = null) {
    const { dig, ...shown } = look || {};
    this.emit({ t: 'boomLine', x: x1, y: y1, x2, y2, r: width, by: pid || undefined, ...shown });
    if (!this.auth) return;
    const L = Math.hypot(x2 - x1, y2 - y1) || 0.001, ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    if (dig !== false) {
      // (discs a radius and a half apart, so the row is one trench and not a string of beads, ends included)
      const [r0, s0] = blastDig(width, dmg), r = dig?.r ?? r0, s = dig?.s ?? s0, n = Math.min(LINE_DIGS, 1 + Math.ceil(L / (1.5 * r)));
      for (let i = 0; i < n; i++) { const t = n > 1 ? i / (n - 1) : 0.5; this.dig(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, r, s); }
    }
    const found = new Set();
    this.world.queryAABB(new AABB(Vec2(Math.min(x1, x2) - width, Math.min(y1, y2) - width), Vec2(Math.max(x1, x2) + width, Math.max(y1, y2) + width)), (fixture) => {
      const ent = fixture.getBody().getUserData();
      if (ent && !ent.isGround && !ent.gone) found.add(ent);
      return true;
    });
    for (const ent of found) {
      const body = ent.body;
      if (spare && ent.mech === spare) continue;
      const c = body.getWorldCenter(), rx = c.x - x1, ry = c.y - y1;
      const along = rx * ux + ry * uy, side = ux * ry - uy * rx;   // along the line; signed distance off it
      const past = along < 0 ? -along : along > L ? along - L : 0;
      const d = Math.hypot(side, past);
      let f = Math.max(0, 1 - d / width);
      if (f <= 0) continue;
      // Cover as seen from the nearest point of the line.
      const t = Math.max(0, Math.min(L, along));
      f *= this.blastCover(x1 + ux * t, y1 + uy * t, ent, spare);
      if (f <= 0) continue;
      if (body.isStatic() || body.isKinematic()) { if (ent.hp != null) this.damage(ent, dmg * 0.5 * f, pid, type); continue; }
      // Away from the line, on whichever side it is (a thing dead on the line goes off to one side at random).
      const s = Math.abs(side) > 0.01 ? Math.sign(side) : (Math.random() < 0.5 ? -1 : 1);
      const dv = Math.min((impulse * BLAST_PUSH * f) / Math.max(body.getMass(), 0.2), 70), m = body.getMass();
      body.applyLinearImpulse(Vec2(-uy * s * dv * m, ux * s * dv * m), c, true);
      if (!ent.mech || ent.kind.vital) this.damage(ent, dmg * f, pid, type, c.x, c.y);
    }
  }

  // The share of a blast at (x, y) that reaches `ent` (0..1): the average over three rays, to its centre and to
  // either side of it (half its width out, square to the blast), of what gets through along each. The map stops a
  // ray; every blade on it (but the blast's own `spare` mech's, and once per blade) lets BLADE_PASS through, the
  // target's own blade included: holding a sword between you and a blast is a guard. Nothing else is cover.
  blastCover(x, y, ent, spare = null) {
    const c = ent.body.getWorldCenter();
    let dx = c.x - x, dy = c.y - y;
    const d = Math.hypot(dx, dy);
    if (d < 0.05) return 1;
    dx /= d; dy /= d;
    let half = 0;
    for (let f = ent.body.getFixtureList(); f; f = f.getNext()) {
      if (f.isSensor()) continue;
      const box = f.getAABB(0);
      half = Math.max(half, (box.upperBound.x - box.lowerBound.x) / 2, (box.upperBound.y - box.lowerBound.y) / 2);
    }
    half *= 0.5;
    let sum = 0;
    for (const k of COVER_RAYS) sum += this._blastRay(x, y, c.x - dy * half * k, c.y + dx * half * k, ent, spare);
    return sum / COVER_RAYS.length;
  }

  // What gets through along one ray of blastCover.
  _blastRay(x1, y1, x2, y2, target, spare) {
    let wall = false, pass = 1;
    const blades = new Set();
    this.world.rayCast(Vec2(x1, y1), Vec2(x2, y2), (fixture, _point, _normal, fraction) => {
      if (fixture.isSensor()) return -1;
      const ent = fixture.getBody().getUserData();
      if (!ent || ent === target) return -1;
      if (ent.isGround) { const g = fixture.getUserData(); if (g?.grate || g?.oneWay) return -1; wall = true; return 0; }
      if (ent.kind?.cleave && ent.mech && ent.mech !== spare && !blades.has(ent)) { blades.add(ent); pass *= BLADE_PASS; }
      return 1;
    });
    return wall ? 0 : pass;
  }

  // How far a blast reaches each way, for drawing it: BLAST_SECTORS directions (the first along +x, turning towards
  // +y), each as tenths of `radius` to the first wall or blade (not `spare`'s) on it. Null when nothing is in the way.
  blastReach(x, y, radius, spare = null) {
    let out = null;
    for (let i = 0; i < BLAST_SECTORS; i++) {
      const a = (i / BLAST_SECTORS) * Math.PI * 2;
      const hit = this.raycast(x, y, x + Math.cos(a) * radius, y + Math.sin(a) * radius,
        (ent) => !!ent && (ent.isGround || (!!ent.kind?.cleave && !!ent.mech && ent.mech !== spare)));
      const tenths = hit ? Math.ceil(hit.fraction * 10) : 10;
      if (tenths < 10) (out ||= Array(BLAST_SECTORS).fill(10))[i] = tenths;
    }
    return out;
  }

  // ---- queries -----------------------------------------------------------------------------------------

  entsInCircle(x, y, r) {
    const found = new Set();
    this.world.queryAABB(new AABB(Vec2(x - r, y - r), Vec2(x + r, y + r)), (fixture) => {
      const ent = fixture.getBody().getUserData();
      if (ent && !ent.isGround && !ent.gone) found.add(ent);
      return true;
    });
    const out = [];
    for (const ent of found) {
      const c = ent.body.getWorldCenter();
      if (Math.hypot(c.x - x, c.y - y) <= r + 1.2) out.push(ent);
    }
    return out;
  }

  // Every entity with a fixture overlapping the box (x0, y0)-(x1, y1).
  entsInRect(x0, y0, x1, y1) {
    const found = new Set();
    this.world.queryAABB(new AABB(Vec2(x0, y0), Vec2(x1, y1)), (fixture) => {
      const ent = fixture.getBody().getUserData();
      if (ent && !ent.isGround && !ent.gone) found.add(ent);
      return true;
    });
    return [...found];
  }

  // Nearest solid hit along a segment. accept(ent) can skip entities (return false). Sensors never block.
  // A grate in the map lets a ray through (a beam, a line of sight, a blast), except while a mech's body or module
  // steps (solidRays: legs stand on a grate, a hook catches on one). So does a one-way deck. To those it is there for a mech's
  // body (rayMech) only from above and only while it holds that mech, so legs that stand by their rays come up
  // through it and let go of it as wheels and feet do.
  raycast(x1, y1, x2, y2, accept = null) {
    let best = null;
    this.world.rayCast(Vec2(x1, y1), Vec2(x2, y2), (fixture, point, normal, fraction) => {
      if (fixture.isSensor()) return -1;
      const ent = fixture.getBody().getUserData();
      if (ent.kind?.fx) return -1;
      if (ent.isGround) {
        const solid = fixture.getUserData();
        if ((solid?.grate || solid?.oneWay) && !this.solidRays) return -1;   // (a shot, a beam, a sight line: a deck is air to it)
        if (solid?.oneWay && this.rayMech && (normal.y > -0.5 || !this.rayMech.drop.heldBy(this.decks.of.get(solid)))) return -1;
      }
      if (accept && !accept(ent)) return -1;
      best = { ent, x: point.x, y: point.y, nx: normal.x, ny: normal.y, fraction };
      return fraction;
    });
    return best;
  }

  // True when a body is resting on something: any touching contact whose normal pushes it upward.
  grounded(body, minUp = 0.5) {
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching() || !c.isEnabled() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;   // (not enabled: a one-way deck it is passing through)
      const wm = manifold(c);
      if (!wm) continue;
      // The manifold normal points from fixture A to fixture B.
      const ny = c.getFixtureA().getBody() === body ? wm.normal.y : -wm.normal.y;
      if (ny > minUp) return true;
    }
    return false;
  }
}
