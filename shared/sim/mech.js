// A mech: one player's robot, assembled from a loadout
// { body, material, modules:[ids], weapons:[a, b], core, reactor, battery, power, config }.
// It owns a set of entities and joints, an energy pool, health, and the part instances that turn input into
// forces. The same class builds the mech on the server and in the browser's prediction sim; the browser passes
// the server's entity ids so both sides name the bodies identically.
//
// Rule for parts: every entity and joint that should be predicted is created in build(), in a fixed order.
// Anything created later (projectiles, hooks) is server-only and reaches the browser as an ordinary entity.

import { MATERIALS } from '../materials.js';
import { PARTS, ballastOf } from '../parts/index.js';
import { Vec2 } from 'planck';
import { system, sizeScale } from '../upgrades.js';
import { BTN, FLAG } from '../constants.js';

const MOVE_BITS = BTN.LEFT | BTN.RIGHT | BTN.UP | BTN.DOWN;


export class Mech {
  constructor(sim, pid, loadout, x, y, ids = null) {
    this.sim = sim;
    this.pid = pid;
    this.loadout = loadout;
    this.group = -pid;                 // negative group: this mech's bodies never collide with each other
    this.mat = MATERIALS[loadout.material] || MATERIALS.steel;
    this.ents = [];
    this.joints = [];
    this.parts = [];
    this.input = { buttons: 0, aimX: 1, aimY: 0 };
    this.prev = 0;                     // buttons on the previous tick
    this.alive = true;
    this.invuln = 0;                   // ticks of spawn protection left
    this.lastHitBy = 0;
    this.lastHitTick = -1e9;
    this.spawnX = x;
    this.spawnY = y;
    // Size upgrade: parts build themselves at normal size around the spawn point; every entity is spawned
    // `scale` times bigger (and that much less dense, so it weighs the same), joint anchors are stretched to
    // match, and once it is all built the pieces are moved out from the spawn point by the same factor.
    this.scale = sizeScale(loadout.size);
    this.core = null;                  // the vital entity; set by the body part
    this._ids = ids;
    this._idi = 0;

    // Systems: the reactor makes energy, the battery stores it. Both are upgrade-tree nodes (shared/upgrades.js).
    this.reactor = system('reactor', loadout.reactor);
    this.battery = system('battery', loadout.battery);
    this.coreSystem = ballastOf(loadout) || {};   // core ballast, a module (shared/parts/modules/ballast.js)
    this.maxEnergy = this.battery.capacity;
    this.energy = this.battery.capacity;
    this.regen = this.reactor.regen;
    this.born = sim.tick;
    // Power (shared/upgrades.js). bias: where the power-shift keys have it, -1 weapons, 0, 1 movement. over: 1
    // while the overclock key is held. demand: energy/s the powered parts asked for this tick; supply: the share
    // of that the pool can cover next tick (1 unless it is empty and they are living off the reactor).
    this.bias = 0;
    this.over = 0;
    this.demand = 0;
    this.supply = 1;

    const Body = PARTS[loadout.body];
    this.body = this._add(Body, 'body', 0);
    if (!this.core) throw new Error(`body part ${loadout.body} did not set mech.core`);
    this.maxHp = Math.round(Body.meta.hp * this.mat.hp * (this.coreSystem.hp || 1) * this.scale * this.scale);
    // Core ballast is mass added straight to the core body: a separate welded block would part from a bouncing
    // core for a tick on hard landings. The browser draws the block from the loadout (scene.js).
    if (this.coreSystem.mass) {
      const md = { mass: 0, center: Vec2(0, 0), I: 0 };
      this.core.body.getMassData(md);
      const extra = this.coreSystem.mass;
      md.I += extra * 0.05;   // a compact block at the centre adds a little rotational inertia
      md.mass += extra;
      this.core.body.setMassData(md);
    }
    this.hp = this.maxHp;
    // Modules, each on its own key (ballast has none). (`module`, a single id, is the old form and still builds.)
    this.modules = [];
    const mods = Array.isArray(loadout.modules) ? loadout.modules : loadout.module ? [loadout.module] : [];
    mods.forEach((id) => { if (id && id !== 'none' && PARTS[id]) this.modules.push(this._add(PARTS[id], 'module', this.modules.length)); });
    // The mobility module (the dash), where one is fitted: what the bots plan jumps around.
    this.module = this.modules.find((m) => m.takesSteering) || this.modules.find((m) => !m.meta.passive) || null;
    // Two aimed weapons (not blades): they are mounted side by side, mirrored (Part.dualKind).
    this.dual = (loadout.weapons || []).filter((w) => w && w !== 'none' && PARTS[w] && (PARTS[w].meta.class || 'melee') !== 'melee').length === 2;
    (loadout.weapons || []).forEach((w, i) => { if (w && w !== 'none') this._add(PARTS[w], 'weapon', i); });

    if (this.scale !== 1) {
      const k = this.scale, lift = Body.meta.floats ? 0 : (k - 1) * 1.1;   // ground bodies: keep the feet out of the floor
      for (const ent of this.ents) {
        const p = ent.body.getPosition();
        ent.body.setTransform(Vec2(x + (p.x - x) * k, y + (p.y - y) * k - lift), ent.body.getAngle());
      }
    }
    // Floating bodies carry their weapons weightlessly too.
    if (Body.meta.floats) for (const ent of this.ents) ent.body.setGravityScale(0);

    sim.mechs.set(pid, this);
  }

  _add(PartClass, slot, index) {
    const part = new PartClass(this, slot, index);
    this.parts.push(part);
    return part;
  }

  // Spawns an entity that belongs to this mech (same collision group, same owner).
  spawn(kind, o = {}) {
    const id = this._ids ? this._ids[this._idi++] : undefined;
    const k = this.scale;
    const ent = this.sim.spawn(kind, {
      ...o, id, owner: this.pid, group: this.group, mech: this, mat: this.loadout.material,
      scale: (o.scale || 1) * k, densityScale: (o.densityScale || 1) / (k * k),
    });
    this.ents.push(ent);
    return ent;
  }

  joint(j) {
    if (this.scale !== 1) for (const a of [j.m_localAnchorA, j.m_localAnchorB]) if (a) { a.x *= this.scale; a.y *= this.scale; }
    const created = this.sim.world.createJoint(j);
    this.joints.push(created);
    return created;
  }

  get ids() { return this.ents.map((e) => e.id); }
  get x() { return this.core.body.getPosition().x; }
  get y() { return this.core.body.getPosition().y; }

  mass() {
    let m = 0;
    for (const ent of this.ents) m += ent.body.getMass();
    return m;
  }

  step() {
    if (this.invuln > 0) this.invuln--;
    this._systems();
    // Power keys: a press shifts the bias one step (both at once cancel); overclock lasts as long as it is held.
    const fresh = this.input.buttons & ~this.prev;
    if (fresh & BTN.PWR_MOVE) this.bias = Math.min(1, this.bias + 1);
    if (fresh & BTN.PWR_WPN) this.bias = Math.max(-1, this.bias - 1);
    this.over = this.input.buttons & BTN.OVERCLOCK ? 1 : 0;
    for (const part of this.parts) part.stepPower();
    // A module may take over the movement keys (the dash aims with them while its key is held): then every other
    // part sees them released.
    const raw = this.input;
    const steerer = this.modules.find((m) => m.takesSteering?.());
    const seen = steerer ? { ...raw, buttons: raw.buttons & ~MOVE_BITS } : raw;
    for (const part of this.parts) {
      this.input = part === steerer ? raw : seen;
      part.step(this.input);
    }
    this.input = raw;
    this.prev = this.input.buttons;
    // Cesium: radiation damage that grows with time alive. After the parts have stepped, so nothing reacts to
    // the hull change until the next tick, which is when a browser predicting this mech can first know of it.
    const tick = this.sim.tick;
    if (this.reactor.rads && this.sim.auth && tick % 60 === 0 && !this.core.gone) this.sim.damage(this.core, this.reactor.rads * ((tick - this.born) / 60), 0, 'rads');
  }

  // Reactor and battery behaviour that runs every tick.
  _systems() {
    let regen = this.regen;
    if (this.reactor.dynamo) {
      const v = this.core.body.getLinearVelocity();
      regen += Math.hypot(v.x, v.y) * this.reactor.dynamo;
    }
    this.energy = Math.min(this.maxEnergy, this.energy + regen / 60);
    // What the powered parts asked for last tick against what there is now: with the pool empty they share the
    // reactor's output, each getting the same fraction, whatever order they step in.
    const asked = this.demand / 60;
    this.supply = asked > this.energy ? this.energy / asked : 1;
    this.demand = 0;
    const tick = this.sim.tick;
    if (tick % 60 !== 0) return;
    // Leaky battery: about once every ten seconds it dumps part of its charge. Deterministic from the tick and pid
    // so the browser's prediction agrees with the server.
    if (this.battery.leak && hash01(tick, this.pid) < 0.1) this.energy = Math.max(0, this.energy - this.maxEnergy * this.battery.leak);
  }

  // Parts can soften or negate incoming damage (shields).
  damageScale(type, attackerPid) {
    let k = 1;
    for (const part of this.parts) if (part.damageScale) k *= part.damageScale(type, attackerPid);
    return k;
  }

  // Shields: each part that can soak damage takes its share; returns what reaches the hull. Server only.
  absorb(amount, type, x, y) {
    for (const part of this.parts) if (part.absorb && amount > 0) amount = part.absorb(amount, type, x, y);
    return amount;
  }

  // FLAG bits for the snapshot: what other players should see this mech doing.
  flags() {
    let f = this.parts.some((p) => p.pw && p.pw[1] > 0) ? FLAG.VENT : 0;
    for (const part of this.parts) if (part.flags) f |= part.flags();
    return f;
  }

  // Everything prediction must restore besides body transforms: energy, previous buttons, the power bias, the
  // tick's power demand, each part's vars and its heat.
  getVars() {
    const out = [this.energy, this.prev, this.bias, this.demand];
    for (const part of this.parts) {
      for (const v of part.v) out.push(v);
      if (part.pw) out.push(part.pw[0], part.pw[1]);
    }
    return out;
  }

  setVars(vars) {
    let i = 0;
    this.energy = vars[i++];
    this.prev = vars[i++];
    this.bias = vars[i++];
    this.demand = vars[i++];
    for (const part of this.parts) {
      for (let k = 0; k < part.v.length; k++) part.v[k] = vars[i++];
      if (part.pw) { part.pw[0] = vars[i++]; part.pw[1] = vars[i++]; }
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.alive = false;
    for (const part of this.parts) part.destroy();
    // Destroying a body destroys its joints, so joints need no separate teardown.
    for (const ent of this.ents) this.sim.despawn(ent);
    if (this.sim.mechs.get(this.pid) === this) this.sim.mechs.delete(this.pid);
  }
}

function hash01(a, b) {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
}
