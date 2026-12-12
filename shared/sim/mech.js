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
import { system, sizeScale, SYSTEM_MODS, SCRAM_SECONDS, heatCool, throttleMax } from '../upgrades.js';
import { BTN, FLAG, sec } from '../constants.js';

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
    // Reactor and battery mods (SYSTEM_MODS in shared/upgrades.js); ask with this.sys('reactor', id).
    this.sysMods = {};
    for (const slot of ['reactor', 'battery']) this.sysMods[slot] = new Set((Array.isArray(loadout.mods?.[slot]) ? loadout.mods[slot] : []).filter((id) => SYSTEM_MODS[slot].some((m) => m.id === id)));
    this.coreSystem = ballastOf(loadout) || {};   // core ballast, a module (shared/parts/modules/ballast.js)
    this.maxEnergy = this.battery.capacity;
    this.energy = this.battery.startEmpty ? 0 : this.battery.capacity;
    this.regen = this.reactor.regen;
    this.born = sim.tick;
    // What the mods do to every powered part: heat shed a second (coolant loop) and the overclock ceiling in
    // percent (fast discharge). Read by Part.stepPower() / throttle().
    this.heatCool = heatCool(loadout);
    this.throttleMax = throttleMax(loadout);
    // System state that outlives a tick, predicted like the parts' vars, and only on builds that have it (so
    // every other build's vars stay as they were): the fusion torus's ramp 0..1, ticks until the next scram,
    // and the flywheel's last kinetic energy (J) and the energy it holds.
    this.sysVars = [];
    if (this.reactor.peak) { this.ramp = 0; this.sysVars.push('ramp'); }
    if (this.sys('reactor', 'scram')) { this.scramIn = 0; this.sysVars.push('scramIn'); }
    if (this.battery.flywheel) { this.lastKE = 0; this.spin = 0; this.sysVars.push('lastKE', 'spin'); }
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
      // A negative mass (the hollow core) lightens the core, never below half of what it was.
      if (extra < 0) { md.mass = Math.max(md.mass, (md.mass - extra) * 0.5); md.I = Math.max(md.I, (md.I - extra * 0.05) * 0.5); }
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

  sys(slot, mod) { return this.sysMods[slot].has(mod); }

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
    if (!this.alive) return;   // an unstable battery blew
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
    const reactor = this.reactor, battery = this.battery;
    let regen = this.regen;
    if (reactor.dynamo) {
      const v = this.core.body.getLinearVelocity();
      regen += Math.hypot(v.x, v.y) * reactor.dynamo;
    }
    // Fusion torus: climbs from its base output to its peak over `ramp` seconds; while any part is venting it sits
    // at the bottom.
    if (reactor.peak) {
      this.ramp = this.parts.some((p) => p.pw && p.pw[1] > 0) ? 0 : Math.min(1, this.ramp + 1 / sec(reactor.ramp));
      regen += (reactor.peak - reactor.regen) * this.ramp;
    }
    if (battery.regenK) regen *= battery.regenK;
    if (this.scramIn > 0) this.scramIn--;
    // An unstable battery has no cap: it fills until it blows (below).
    this.energy = Math.min(battery.blowAt ? Infinity : this.maxEnergy, this.energy + regen / 60);
    // Flywheel: a share of the kinetic energy the mech loses (braking, landing) spins it up; it passes that on
    // to the battery at up to `rate` a second, as room allows.
    if (battery.flywheel) {
      const f = battery.flywheel, v = this.core.body.getLinearVelocity();
      const ke = 0.5 * (this._flyMass ??= this.mass()) * (v.x * v.x + v.y * v.y);
      this.spin = Math.min(f.store, this.spin + Math.max(0, this.lastKE - ke) * f.k);
      this.lastKE = ke;
      const out = Math.min(this.spin, f.rate / 60, Math.max(0, this.maxEnergy - this.energy));
      this.spin -= out;
      this.energy += out;
    }
    // Overcharged: sparks and a hiss twice a second from a quarter below the limit; at the limit it explodes.
    if (battery.blowAt) {
      const full = this.energy / this.maxEnergy;
      if (full >= battery.blowAt - 0.25 && this.sim.tick % 30 === 0) this.sim.emit({ t: 'vent', pid: this.pid, own: 1, x: this.x, y: this.y });
      if (full >= battery.blowAt && this.sim.auth && this.alive) { this._overload(); return; }
    }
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

  // An unstable battery past its limit explodes and takes the mech with it. Server only.
  _overload() {
    this.energy = 0;
    this.sim.explode(this.x, this.y, 4 * this.scale, 45, 20, this.pid, 'blast', this);
    this.sim.killMech(this, this.sim.creditOfMech(this), 'blast');
  }

  // Scram (reactor mod): called by a part whose heat just reached full. Once every SCRAM_SECONDS the reactor
  // dumps the heat of every part instead, and nothing vents; returns whether it did.
  scram() {
    if (!this.sys('reactor', 'scram') || this.scramIn > 0) return false;
    for (const part of this.parts) if (part.pw) part.pw[0] = 0;
    this.scramIn = sec(SCRAM_SECONDS);
    this.sim.emit({ t: 'scram', pid: this.pid, own: 1, x: this.x, y: this.y });
    return true;
  }

  // Hull damage that got through (Sim.damage, server only). An astrophage tank turns it into energy.
  hurt(amount, type) {
    const k = this.reactor.hurt?.[type];
    if (k) this.energy = Math.min(this.battery.blowAt ? Infinity : this.maxEnergy, this.energy + amount * k);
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
  // tick's power demand, each part's vars and its heat, then the systems' own state (sysVars) where there is any.
  getVars() {
    const out = [this.energy, this.prev, this.bias, this.demand];
    for (const part of this.parts) {
      for (const v of part.v) out.push(v);
      if (part.pw) out.push(part.pw[0], part.pw[1]);
    }
    for (const key of this.sysVars) out.push(this[key]);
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
    for (const key of this.sysVars) this[key] = vars[i++];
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
