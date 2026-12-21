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
import { DeckDrop, NO_DECK } from './decks.js';
import { system, sizeScale, levelHull, SYSTEM_MODS, START_POINTS } from '../upgrades.js';
import { BTN, FLAG, sec } from '../constants.js';

const MOVE_BITS = BTN.LEFT | BTN.RIGHT | BTN.UP | BTN.DOWN;


// Empty a charging weapon (one with charge()) without knowing how it keeps its charge: each of its vars in turn is set
// to 0 and kept so if that lowered the charge. charge() reads only its vars, so this lands on the same ones every time.
export function dropCharge(part) {
  const v = part.v;
  for (let i = 0; i < v.length && part.charge() > 0; i++) {
    const was = v[i], before = part.charge();
    if (!was) continue;
    v[i] = 0;
    if (!(part.charge() < before)) v[i] = was;
  }
}

export class Mech {
  // level: the pilot's, for the hull that grows with it (levelHull); tools and tests may leave it out.
  constructor(sim, pid, loadout, x, y, ids = null, level = START_POINTS) {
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
    this.coreSystem = ballastOf(loadout) || {};   // Armor Plating: { hp, mass } (shared/upgrades.js ARMOR)
    this.maxEnergy = this.battery.capacity;
    this.energy = this.battery.startEmpty ? 0 : this.battery.capacity;
    this.regen = this.reactor.regen;
    this.born = sim.tick;
    // System state that outlives a tick, predicted like the parts' vars, and only on builds that have it (so
    // every other build's vars stay as they were): the fusion torus's ramp 0..1.
    this.sysVars = [];
    if (this.reactor.peak) { this.ramp = 0; this.sysVars.push('ramp'); }
    // On a map with one-way decks (decks.js): the one it is dropping through, and how long down has been held on one.
    this.dropTop = NO_DECK;
    this.dropHold = 0;
    if (sim.map.drift || sim.decks.runs.length) this.sysVars.push('dropTop', 'dropHold');
    // An EMP (shared/parts/modules/actives.js) jams a mech for this many ticks: no battery charge, no deflector field,
    // no cloak, no charge in a charging weapon. The server sets it; every mech carries it so the owner predicts it.
    this.jam = 0;
    this.sysVars.push('jam');
    // What everything this mech deals is multiplied by beyond its hull material (Sim.damage): reset to 1 each step,
    // then its parts multiply theirs in (Overcharge, a rover's Dynamo Hubs).
    this.dealtK = 1;
    // Power (shared/upgrades.js). over: 1 while the boost key is held (the rover's nitro). demand / demandBody:
    // energy/s the powered parts / the body asked for this tick; supply / supplyBody: the share of that the pool
    // can cover next tick (1 unless it is empty and they are living off the reactor; the body is fed first).
    this.over = 0;
    this.demand = 0;
    this.demandBody = 0;
    this.supply = 1;
    this.supplyBody = 1;

    const Body = PARTS[loadout.body];
    this.body = this._add(Body, 'body', 0);
    if (!this.core) throw new Error(`body part ${loadout.body} did not set mech.core`);
    this.maxHp = Math.round(Body.meta.hp * this.mat.hp * (this.coreSystem.hp || 1) * this.scale * this.scale * levelHull(level));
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
    // (An active on a cooldown, a Slam or a Recall, is no help with a jump: never this, unless it steers like a dash.)
    this.module = this.modules.find((m) => m.takesSteering) || this.modules.find((m) => !m.meta.passive && !m.meta.active) || null;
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
    this.drop = new DeckDrop(this);
    // The parts that can hold back the reactor (haltsRegen), hear of hull damage (onHurt) or of being given away
    // (onReveal): listed once, so a build without any pays nothing each tick.
    this.regenGates = this.parts.filter((p) => p.haltsRegen);
    this.hurtHooks = this.parts.filter((p) => p.onHurt);
    this.revealHooks = this.parts.filter((p) => p.onReveal);
    // Its scoped guns, if the steady key is theirs (on a build with a blade it is the blade's brake).
    const guns = this.parts.filter((p) => p.slot === 'weapon');
    this.scopes = guns.some((p) => (p.meta.class || 'melee') === 'melee') ? [] : guns.filter((p) => p.meta.scope);

    sim.mechs.set(pid, this);
  }

  _add(PartClass, slot, index) {
    this._slot = slot;   // what the entities spawned while it builds belong to (ent.partSlot: the renderer paints weapons)
    this._partId = PartClass.meta?.id ?? null;   // and which part (ent.partId: a weapon's mastery skin is its own)
    const part = new PartClass(this, slot, index);
    this._slot = null;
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
    ent.partSlot = this._slot ?? null;
    ent.partId = this._slot ? this._partId : null;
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
    this.over = this.input.buttons & BTN.OVERCLOCK ? 1 : 0;
    this.dealtK = 1;   // what everything it deals is times (Sim.damage): its parts multiply in their share as they step
    for (const part of this.parts) part.stepPower();
    // A module may take over the movement keys (the dash aims with them while its key is held): then every other
    // part sees them released. A part that roots the mech (the Nova while it charges) takes the movement keys and
    // jump away from every other part, so the body neither drives nor jumps.
    const raw = this.input;
    const steerer = this.modules.find((m) => m.takesSteering?.());
    const rooted = this.parts.some((p) => p.roots?.());
    const strip = (steerer ? MOVE_BITS : 0) | (rooted ? MOVE_BITS | BTN.JUMP : 0);
    const seen = strip ? { ...raw, buttons: raw.buttons & ~strip } : raw;
    // Jammed: a charging weapon holds no charge and cannot start one (its trigger is not seen), so letting go fires nothing.
    const jammed = this.jam > 0;
    if (jammed) for (const part of this.parts) if (part.slot === 'weapon' && part.charge) dropCharge(part);
    const decks = this.sim.decks.runs;
    if (decks.length) this.drop.step(decks, raw.buttons, this.prev, BTN.DOWN);
    // The rays a body or a module casts feel for footing, so a grate stops them; a weapon's go through one as its
    // rounds do. The body's find a one-way deck only where it would stand on it (Sim.raycast).
    for (const part of this.parts) {
      this.input = part === steerer ? raw : seen;
      if (jammed && part.slot === 'weapon' && part.charge) this.input = { ...this.input, buttons: this.input.buttons & ~part.btn };
      this.sim.solidRays = part.slot !== 'weapon';
      this.sim.rayMech = part === this.body ? this : null;
      part.step(this.input);
    }
    this.sim.solidRays = false;
    this.sim.rayMech = null;
    this.input = raw;
    this.prev = this.input.buttons;
    if (this.jam > 0) this.jam--;
    // Cesium: radiation damage that grows with time alive. After the parts have stepped, so nothing reacts to
    // the hull change until the next tick, which is when a browser predicting this mech can first know of it.
    const tick = this.sim.tick;
    if (this.reactor.rads && this.sim.auth && tick % 60 === 0 && !this.core.gone) this.sim.damage(this.core, this.reactor.rads * ((tick - this.born) / 60), 0, 'rads');
  }

  // Reactor and battery behaviour that runs every tick.
  _systems() {
    const reactor = this.reactor, battery = this.battery;
    let regen = this.regen;
    // Fusion torus: climbs from its base output to its peak over `ramp` seconds of a life.
    if (reactor.peak) {
      this.ramp = Math.min(1, this.ramp + 1 / sec(reactor.ramp));
      regen += (reactor.peak - reactor.regen) * this.ramp;
    }
    if (battery.regenK) regen *= battery.regenK;
    // A part may hold the reactor's output back from the battery (the cloak, while it is up): nothing comes in.
    // The fusion torus keeps its ramp meanwhile; only the charging stops.
    if (this.regenGates.length && this.regenGates.some((p) => p.haltsRegen())) regen = 0;
    if (this.jam > 0) regen = 0;   // jammed by an EMP
    // An unstable battery has no cap: it fills until it blows (below).
    this.energy = Math.min(battery.blowAt ? Infinity : this.maxEnergy, this.energy + regen / 60);
    // Overcharged: sparks and a hiss twice a second from a quarter below the limit; at the limit it explodes.
    if (battery.blowAt) {
      const full = this.energy / this.maxEnergy;
      if (full >= battery.blowAt - 0.25 && this.sim.tick % 30 === 0) this.sim.emit({ t: 'vent', pid: this.pid, own: 1, x: this.x, y: this.y });
      if (full >= battery.blowAt && this.sim.auth && this.alive) { this._overload(); return; }
    }
    // What the powered parts asked for last tick against what there is now. With the pool empty the body takes
    // what it needs of the reactor's output first; the rest share what is left, each getting the same fraction,
    // whatever order they step in.
    const body = this.demandBody / 60, rest = this.demand / 60;
    this.supplyBody = body > this.energy ? this.energy / body : 1;
    const left = Math.max(0, this.energy - body);
    this.supply = rest > left ? left / rest : 1;
    this.demand = this.demandBody = 0;
  }

  // An unstable battery past its limit explodes and takes the mech with it. Server only.
  _overload() {
    this.energy = 0;
    this.sim.explode(this.x, this.y, 4 * this.scale, 45, 20, this.pid, 'blast', this);
    this.sim.killMech(this, this.sim.creditOfMech(this), 'blast');
  }

  // Hull damage that got through (Sim.damage, server only). An astrophage tank turns it into energy; parts with
  // onHurt hear of it (the cloak flickers). `by`: the attacker's pid, 0 for none.
  hurt(amount, type, by = 0) {
    const k = this.reactor.hurt?.[type];
    if (k) this.energy = Math.min(this.battery.blowAt ? Infinity : this.maxEnergy, this.energy + amount * k);
    for (const part of this.hurtHooks) part.onHurt(amount, type, by);
  }

  // Something gave this mech away (why: 'fire', one of its weapons fired: Part.fx). Runs on the server and in the
  // browser's prediction alike.
  reveal(why) {
    for (const part of this.revealHooks || []) part.onReveal(why);   // (none yet while the parts are building)
  }

  // Parts can soften or negate incoming damage (shields).
  damageScale(type, attackerPid) {
    let k = 1;
    for (const part of this.parts) if (part.damageScale) k *= part.damageScale(type, attackerPid);
    return k;
  }

  // Shields: each part that can soak damage takes its share; returns what reaches the hull. Server only.
  // `by`: the attacker's pid (0 for none), so a field can say whose blow it turned.
  absorb(amount, type, x, y, by = 0) {
    for (const part of this.parts) if (part.absorb && amount > 0) amount = part.absorb(amount, type, x, y, by);
    return amount;
  }

  // Whether its laser sights are on: a scoped gun, and the steady key held. Another player's mech in the browser goes
  // by the flag the server sent.
  scoping() {
    if (!this.alive || !this.scopes.length) return false;
    return this.netFlags != null ? (this.netFlags & FLAG.SCOPE) !== 0 : (this.input.buttons & BTN.BRAKE) !== 0;
  }

  // FLAG bits for the snapshot: what other players should see this mech doing.
  flags() {
    let f = 0;
    for (const part of this.parts) if (part.flags) f |= part.flags();
    if (this.scoping()) f |= FLAG.SCOPE;
    if (this.jam > 0) f |= FLAG.JAM;
    return f;
  }

  // Everything prediction must restore besides body transforms: energy, previous buttons, the tick's power
  // demand, each part's vars, then the systems' own state (sysVars) where there is any.
  getVars() {
    const out = [this.energy, this.prev, this.demand, this.demandBody];
    for (const part of this.parts) for (const v of part.v) out.push(v);
    for (const key of this.sysVars) out.push(this[key]);
    return out;
  }

  setVars(vars) {
    let i = 0;
    this.energy = vars[i++];
    this.prev = vars[i++];
    this.demand = vars[i++];
    this.demandBody = vars[i++];
    for (const part of this.parts) for (let k = 0; k < part.v.length; k++) part.v[k] = vars[i++];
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

