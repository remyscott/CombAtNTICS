// A mech: one player's robot, assembled from a loadout { body, material, module, weapons:[a, b], levels, power }.
// It owns a set of entities and joints, an energy pool, health, and the part instances that turn input into
// forces. The same class builds the mech on the server and in the browser's prediction sim; the browser passes
// the server's entity ids so both sides name the bodies identically.
//
// Rule for parts: every entity and joint that should be predicted is created in build(), in a fixed order.
// Anything created later (projectiles, hooks) is server-only and reaches the browser as an ordinary entity.

import { MATERIALS } from '../materials.js';
import { PARTS } from '../parts/index.js';
import { REACTOR } from '../levels.js';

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
    this.core = null;                  // the vital entity; set by the body part
    this._ids = ids;
    this._idi = 0;

    // The reactor sets the energy pool, its regeneration, and caps what any one part may draw.
    this.reactorLevel = loadout.levels?.reactor || 1;
    const reactor = REACTOR[this.reactorLevel] || REACTOR[1];
    this.maxEnergy = reactor.capacity;
    this.energy = reactor.capacity;
    this.regen = reactor.regen;

    const Body = PARTS[loadout.body];
    this.body = this._add(Body, 'body', 0);
    if (!this.core) throw new Error(`body part ${loadout.body} did not set mech.core`);
    this.maxHp = Math.round(Body.meta.hp * this.mat.hp);
    this.hp = this.maxHp;
    if (loadout.module && loadout.module !== 'none') this.module = this._add(PARTS[loadout.module], 'module', 0);
    (loadout.weapons || []).forEach((w, i) => { if (w && w !== 'none') this._add(PARTS[w], 'weapon', i); });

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
    const ent = this.sim.spawn(kind, { ...o, id, owner: this.pid, group: this.group, mech: this, mat: this.loadout.material });
    this.ents.push(ent);
    return ent;
  }

  joint(j) {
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
    this.energy = Math.min(this.maxEnergy, this.energy + this.regen / 60);
    for (const part of this.parts) part.stepPower();
    for (const part of this.parts) part.step(this.input);
    this.prev = this.input.buttons;
  }

  // Parts can soften or negate incoming damage (shields).
  damageScale(type, attackerPid) {
    let k = 1;
    for (const part of this.parts) if (part.damageScale) k *= part.damageScale(type, attackerPid);
    return k;
  }

  // Everything prediction must restore besides body transforms: energy, previous buttons, each part's vars.
  getVars() {
    const out = [this.energy, this.prev];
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
