// Actives: modules that cost no energy at all, only a cooldown. Press the key, it happens, and the key is dark until
// the cooldown is up (the HUD counts it down). They leave the battery to the weapons and the body.
//
// Each is a family of its own and goes in either module slot. They have no BTN bit each: an active reads the bit of
// the slot it sits in (meta.btn 'SLOT': BTN.ACT0 or ACT1, shared/actionkeys.js moduleBit), so two of them in one
// build never share a key. Every one offers Quick Cycle (cooldown x QUICK) and one mod that makes it stronger.
//
//   Field Burst      a ring thrown out from the emitter: every mech and prop within BURST_R is shoved away (a mech as
//                    one piece) and takes a little blast damage, and every enemy round in reach is turned back
//                    outwards and becomes yours. (It replaces the parked Pulse module and the shield's parked Field
//                    Burst mod, whose code it follows.) Mod: Wide Burst.
//   Overcharge       for OVER_TIME everything the mech deals (rounds, blades, rams) does OVER_K times the damage
//                    (Mech.dealtK, read by Sim.damage). FLAG.OVERCHARGE shows it: the weapons glow. Mod: Long Charge.
//   Emergency Patch  mends PATCH of the max hull at once. Not while the hull is full (the key does nothing then).
//                    Mod: Deep Patch. (Repair Nanobots' Emergency Patch mod stays parked: this is that idea as a key.)
//   EMP              a pulse that jams every other mech within EMP_R it has a clear line to, for JAM_TIME: no battery
//                    charge, no deflector field, no cloak, and a charging weapon loses its charge and cannot start
//                    another (Mech.jam). FLAG.JAM shows it on the jammed. Mod: Long Jam.
//   Saw Ring         SAWS saw blades swing out of their hub and orbit the mech at SAW_ORBIT for SAW_TIME, cutting
//                    whatever they touch for SAW_DMG, the same thing at most once every SAW_REHIT. A blade held up
//                    parries them. The blades are the mech's own bodies (made in build(), so the owner sees them
//                    where prediction has them); they touch nothing (mask 0) and are placed every tick from v, the
//                    cutting is the server's. Mod: Fourth Blade.
//
// What the server decides is inside `if (this.sim.auth)`; cooldowns and timers are in v, so prediction restores them.
import { Vec2, AABB } from 'planck';
import { FLAG, sec } from '../../constants.js';
import { defineKind, circle, poly, box } from '../../kinds.js';
import { Part } from '../part.js';

export const QUICK = 0.7;                                          // Quick Cycle: cooldown times this
export const BURST_COOLDOWN = 10, BURST_R = 6, WIDE_BURST_R = 8;   // s; reach, m (Wide Burst)
const BURST_PUSH = 20, BURST_THROW = 22, BURST_DMG = 15;           // m/s given (at the edge 35% of it); least m/s of a round sent back; blast damage point-blank
export const OVER_COOLDOWN = 14, OVER_TIME = 3, LONG_OVER_TIME = 4.5, OVER_K = 1.4;   // s; s running (Long Charge); damage times this
export const PATCH_COOLDOWN = 20, PATCH = 0.25, DEEP_PATCH = 0.35; // s; share of the max hull mended (Deep Patch)
export const EMP_COOLDOWN = 16, EMP_R = 8, JAM_TIME = 1.5, LONG_JAM_TIME = 2.5;   // s; reach, m; s jammed (Long Jam)
export const SAW_COOLDOWN = 12, SAW_TIME = 3, SAWS = 3, SAW_ORBIT = 1.6;   // s; s spinning; blades (Fourth Blade: one more); orbit radius, m
export const SAW_DMG = 13, SAW_R = 0.3;                            // damage a cut; a blade's radius, m
const SAW_REHIT = sec(0.25), SAW_SWING = 10, SAW_SPIN = 42, SAW_OUT = sec(0.18);   // ticks between cuts on one thing; orbit rad/s; blade rad/s; ticks to swing out (and back)
const SAW_SHOVE = 3;                                               // m/s a cut throws the mech it cut, outwards
const IS_GROUND = (ent) => !!ent.isGround;

const quick = { id: 'quickCycle', name: 'Quick Cycle', cost: 1 };
const quickMod = (cd, cost = 1) => ({ ...quick, cost, desc: `Ready again ${+(cd * QUICK).toFixed(1)} s after use instead of ${cd} s.` });

// The base of the module actives: v[0] is the cooldown in ticks; press when it is 0 and fire() decides (false: nothing
// happened, no cooldown). A variant's own state follows in v.
export class Active extends Part {
  static meta = {};

  build() {
    this.v = [0];
    this.cd = sec(this.meta.cooldown * (this.has('quickCycle') ? QUICK : 1));
    this.setup();
  }

  setup() {}
  tick() {}
  fire() { return true; }

  step() {
    if (this.v[0] > 0) this.v[0]--;
    this.tick();
    if (this.pressed() && this.v[0] === 0 && this.fire() !== false) this.v[0] = this.cd;
  }

  cooldown() { return this.v[0] / this.cd; }
  cooldownLeft() { return this.v[0] / 60; }   // seconds, for the HUD's count
}

const META = { slot: 'module', btn: 'SLOT', active: true, tags: ['defence'] };

// ---- Field Burst -------------------------------------------------------------------------------------------------

export class FieldBurst extends Active {
  static meta = {
    ...META, id: 'fieldBurst', family: 'fieldBurst', name: 'Field Burst', cost: 2, cooldown: BURST_COOLDOWN,
    desc: `Throws out a ring that shoves every mech and prop within ${BURST_R} m away and deals up to ${BURST_DMG} damage point-blank. Enemy shots in reach are turned back and count as yours. No energy, ${BURST_COOLDOWN} s cooldown.`,
    facts: `${BURST_R} m shove · turns shots back · ${BURST_COOLDOWN} s`,
    mods: [quickMod(BURST_COOLDOWN), { id: 'wideBurst', name: 'Wide Burst', cost: 1, desc: `Reaches ${WIDE_BURST_R} m instead of ${BURST_R} m.` }],
  };

  setup() { this.reach = this.has('wideBurst') ? WIDE_BURST_R : BURST_R; }

  fire() {
    const mech = this.mech, R = this.reach * mech.scale, x = mech.x, y = mech.y;
    this.fx('fieldBurst', { x, y, r: R });
    if (!this.sim.auth) return true;
    const shoved = new Set();
    for (const ent of this.sim.entsInCircle(x, y, R)) {
      if (ent.mech === mech || !ent.body.isDynamic() || ent.kind.fx) continue;
      const body = ent.body, from = ent.mech ? ent.mech.core.body : body, c = from.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy) || 0.001;
      if (d > R) continue;
      dx /= d; dy /= d;
      if (ent.kind.cat === 'proj') {
        // Turned round outright, and ours now: it passes through this mech and can hit the one that fired it.
        if (ent.owner === mech.pid) continue;
        const s = Math.max(body.getLinearVelocity().length(), BURST_THROW);
        body.setLinearVelocity(Vec2(dx * s, dy * s));
        ent.owner = this.pid; ent.ownerTick = this.sim.tick;
        for (let f = body.getFixtureList(); f; f = f.getNext()) f.setFilterGroupIndex(mech.group);
        continue;
      }
      if (ent.mech) { if (shoved.has(ent.mech)) continue; shoved.add(ent.mech); }
      const f = 1 - d / R, dv = BURST_PUSH * (0.35 + 0.65 * f);
      for (const e of ent.mech ? ent.mech.ents : [ent]) {
        const m = e.body.getMass();
        e.body.applyLinearImpulse(Vec2(dx * dv * m, dy * dv * m), e.body.getWorldCenter(), true);
      }
      this.sim.damage(ent.mech ? ent.mech.core : ent, BURST_DMG * f * mech.scale, this.pid, 'blast', c.x, c.y);
    }
    return true;
  }
}

// ---- Overcharge --------------------------------------------------------------------------------------------------

export class Overcharge extends Active {
  static meta = {
    ...META, id: 'overcharge', family: 'overcharge', name: 'Overcharge', cost: 3, cooldown: OVER_COOLDOWN, tags: ['offence'],
    desc: `For ${OVER_TIME} s everything you deal does ${Math.round((OVER_K - 1) * 100)}% more damage: rounds, bolts, blades and rams. Your weapons glow while it lasts. No energy, ${OVER_COOLDOWN} s cooldown.`,
    facts: `+${Math.round((OVER_K - 1) * 100)}% damage for ${OVER_TIME} s · ${OVER_COOLDOWN} s`,
    mods: [quickMod(OVER_COOLDOWN, 2), { id: 'longCharge', name: 'Long Charge', cost: 1, desc: `Lasts ${LONG_OVER_TIME} s instead of ${OVER_TIME} s.` }],
  };

  setup() { this.v.push(0); this.time = sec(this.has('longCharge') ? LONG_OVER_TIME : OVER_TIME); }   // v[1]: ticks of it left

  tick() {
    if (this.v[1] > 0) this.v[1]--;
    if (this.v[1] > 0) this.mech.dealtK *= OVER_K;   // (Mech.step sets it back to 1 every step; others multiply it too)
  }

  fire() {
    this.v[1] = this.time;
    this.mech.dealtK *= OVER_K;   // (tick has already run this step)
    this.fx('overcharge', { x: this.mech.x, y: this.mech.y, s: this.time / 60 });
    return true;
  }

  running() { return this.mech.netFlags != null ? (this.mech.netFlags & FLAG.OVERCHARGE) !== 0 : this.v[1] > 0; }
  flags() { return this.running() ? FLAG.OVERCHARGE : 0; }
  active() { return this.running(); }
  charge() { return this.v[1] / this.time; }   // the HUD's bar: what is left of it
}

// ---- Emergency Patch ---------------------------------------------------------------------------------------------

export class EmergencyPatch extends Active {
  static meta = {
    ...META, id: 'emergencyPatch', family: 'emergencyPatch', name: 'Emergency Patch', cost: 2, cooldown: PATCH_COOLDOWN,
    desc: `Welds ${PATCH * 100}% of your max hull back on at once. Does nothing at full hull. No energy, ${PATCH_COOLDOWN} s cooldown.`,
    facts: `+${PATCH * 100}% hull at once · ${PATCH_COOLDOWN} s`,
    mods: [quickMod(PATCH_COOLDOWN, 2), { id: 'deepPatch', name: 'Deep Patch', cost: 2, desc: `Mends ${DEEP_PATCH * 100}% of your max hull instead of ${PATCH * 100}%.` }],
  };

  setup() { this.share = this.has('deepPatch') ? DEEP_PATCH : PATCH; }

  fire() {
    const mech = this.mech;
    if (mech.hp >= mech.maxHp - 0.5) { this.fx('fizzle', { w: 'patch' }); return false; }
    const amount = Math.min(mech.maxHp - mech.hp, mech.maxHp * this.share);
    if (this.sim.auth) mech.hp += amount;
    this.fx('patch', { x: mech.x, y: mech.y, d: Math.round(amount) });
    return true;
  }
}

// ---- EMP ---------------------------------------------------------------------------------------------------------

export class Emp extends Active {
  static meta = {
    ...META, id: 'emp', family: 'emp', name: 'EMP', cost: 2, cooldown: EMP_COOLDOWN, tags: ['offence'],
    desc: `A pulse that jams every enemy within ${EMP_R} m in line of sight for ${JAM_TIME} s: their battery stops charging, deflector fields and cloaks drop, and charging weapons lose their charge. No energy, ${EMP_COOLDOWN} s cooldown.`,
    facts: `${EMP_R} m · jams ${JAM_TIME} s · ${EMP_COOLDOWN} s`,
    mods: [quickMod(EMP_COOLDOWN), { id: 'longJam', name: 'Long Jam', cost: 1, desc: `Jams for ${LONG_JAM_TIME} s instead of ${JAM_TIME} s.` }],
  };

  setup() { this.jam = sec(this.has('longJam') ? LONG_JAM_TIME : JAM_TIME); }

  fire() {
    const mech = this.mech, R = EMP_R * mech.scale, x = mech.x, y = mech.y;
    this.fx('emp', { x, y, r: R });
    if (!this.sim.auth) return true;
    for (const m of this.sim.mechs.values()) {
      if (m === mech || !m.alive || !m.core || m.core.gone) continue;
      const p = m.core.body.getPosition();
      if (Math.hypot(p.x - x, p.y - y) > R + 0.5 * m.scale) continue;
      if (this.sim.raycast(x, y, p.x, p.y, IS_GROUND)) continue;   // behind a wall
      if (this.sim.canHurt && !this.sim.canHurt(this.pid, m.pid)) continue;
      m.jam = Math.max(m.jam || 0, this.jam);
      this.sim.emit({ t: 'jammed', pid: m.pid, by: this.pid, x: p.x, y: p.y, s: this.jam / 60 });
    }
    return true;
  }
}

// ---- Saw Ring ----------------------------------------------------------------------------------------------------

// A saw blade as the Buzzsaw's are drawn (weapons/guns.js sawLook, which that file keeps to itself): a flat steel disc
// with fine raked teeth, four expansion slots and a clamping washer. Here in hard, bright steel.
function sawLook(R, n, h, steel) {
  const at = (r, a) => [Math.cos(a) * r, Math.sin(a) * r], step = (Math.PI * 2) / n, rim = R - h;
  const dark = { metal: 'silicone', tint: 0x14161c, detail: 'plain', over: 2 };
  return [
    circle(rim),
    ...Array.from({ length: n }, (_, i) => poly([at(rim * 0.97, (i - 0.1) * step), at(R, (i + 1) * step), at(rim * 0.95, (i + 0.97) * step)])),
    ...[0, 1, 2, 3].map((i) => { const a = (i + 0.5) * Math.PI / 2; return box(R * 0.13, Math.max(0.011, R * 0.018), ...at(rim - R * 0.13, a), a + 0.35, { finish: dark }); }),
    circle(R * 0.34, 0, 0, { finish: { ...steel, detail: 'plain', over: 1 } }),
    circle(R * 0.13, 0, 0, { finish: dark }),
  ];
}
// Touches nothing (mask 0) and moves only where the part puts it (kinematic: no weight on the mech).
defineKind('ringSaw', {
  cat: 'part', type: 'kinematic', mask: 0, noProj: true, gravityScale: 0, density: 0.2, shapes: [circle(SAW_R)],
  look: sawLook(SAW_R, 28, 0.045, { metal: 'gunmetal' }), finish: { metal: 'steel', detail: 'plain', rust: 0 },
});
// Where the blades sit folded, in the core's frame: on the flank of the slot (render/modlooks.js MOUNTS), stacked.
const SAW_HUB = [[-0.42, 0.06], [0.42, 0.12]];

export class SawRing extends Active {
  static meta = {
    ...META, id: 'sawRing', family: 'sawRing', name: 'Saw Ring', cost: 3, cooldown: SAW_COOLDOWN, tags: ['offence'],
    desc: `${SAWS} saw blades swing out and orbit you ${SAW_ORBIT} m out for ${SAW_TIME} s, cutting whatever they touch for ${SAW_DMG} damage, the same thing at most ${Math.round(60 / SAW_REHIT)} times a second. A blade held up parries them. No energy, ${SAW_COOLDOWN} s cooldown.`,
    facts: `${SAWS} blades · ${SAW_DMG} a cut · ${SAW_TIME} s · ${SAW_COOLDOWN} s`,
    mods: [quickMod(SAW_COOLDOWN, 2), { id: 'fourthBlade', name: 'Fourth Blade', cost: 1, desc: `${SAWS + 1} blades orbit instead of ${SAWS}.` }],
  };

  // v[1]: ticks of the spin left. The blades are made here, folded on the hub.
  setup() {
    this.v.push(0);
    this.time = sec(SAW_TIME);
    const n = SAWS + (this.has('fourthBlade') ? 1 : 0), p = this.core.getPosition();
    this.saws = Array.from({ length: n }, () => this.spawn('ringSaw', { x: p.x, y: p.y }));
    this.cut = new Map();   // server: what each blade last cut, and when (key -> tick)
    this.place();
  }

  fire() {
    this.v[1] = this.time;
    this.fx('sawRing', { x: this.mech.x, y: this.mech.y, n: this.saws.length });
    return true;
  }

  tick() {
    if (this.v[1] > 0) this.v[1]--;
    this.place();
    if (this.sim.auth && this.v[1] > 0 && this.reach() > 0.8) this.cutAll();
  }

  // How far out the blades are, 0 (folded) to 1 (on the orbit): they swing out over SAW_OUT and back in over the last.
  reach() {
    const left = this.v[1];
    if (left <= 0) return 0;
    return Math.min(1, (this.time - left) / SAW_OUT, left / SAW_OUT);
  }

  // Every blade where v says it is: folded on the hub (turning with the core), or on the orbit round the core.
  place() {
    const mech = this.mech, k = mech.scale, core = this.core, c = core.getPosition(), a = core.getAngle(), ca = Math.cos(a), sa = Math.sin(a);
    const v = core.getLinearVelocity(), r = this.reach(), n = this.saws.length;
    const [hx, hy] = SAW_HUB[this.index ? 1 : 0];
    const t = (this.time - this.v[1]) / 60;
    for (let i = 0; i < n; i++) {
      const ent = this.saws[i];
      if (ent.gone) continue;
      // Folded: stacked a little apart on the hub, so their edges show as a pack of blades.
      const fx = (hx + (i - (n - 1) / 2) * 0.05) * k, fy = (hy - i * 0.03) * k;
      let x = c.x + fx * ca - fy * sa, y = c.y + fx * sa + fy * ca, ang = a + i * 0.7;
      if (r > 0) {
        const o = (i / n) * Math.PI * 2 + t * SAW_SWING, R = SAW_ORBIT * k;
        x += (c.x + Math.cos(o) * R - x) * r; y += (c.y + Math.sin(o) * R - y) * r;
        ang = t * SAW_SPIN + i;
      }
      ent.body.setTransform(Vec2(x, y), ang);
      ent.body.setLinearVelocity(Vec2(v.x, v.y));
    }
  }

  // Server: each blade cuts what it overlaps (by bounding box, near enough for a disc), each thing once a SAW_REHIT.
  cutAll() {
    const mech = this.mech, sim = this.sim, tick = sim.tick, Rb = SAW_R * mech.scale;
    for (const saw of this.saws) {
      if (saw.gone) continue;
      const p = saw.body.getPosition();
      sim.world.queryAABB(new AABB(Vec2(p.x - Rb, p.y - Rb), Vec2(p.x + Rb, p.y + Rb)), (fixture) => {
        const body = fixture.getBody(), ent = body.getUserData();
        if (!ent || ent.gone || ent.isGround || fixture.isSensor() || ent.mech === mech || ent.kind.fx || ent.kind.cat === 'proj') return true;
        const bb = fixture.getAABB(0);
        const nx = Math.max(bb.lowerBound.x, Math.min(p.x, bb.upperBound.x)), ny = Math.max(bb.lowerBound.y, Math.min(p.y, bb.upperBound.y));
        if (Math.hypot(nx - p.x, ny - p.y) > Rb) return true;
        const other = ent.mech;
        if (other && !(ent.kind.vital || ent.kind.hull) && ent.kind.cat === 'part' && !fixture.getFilterMaskBits()) return true;   // a fin, a marker
        const key = other ? -other.pid : ent.id, last = this.cut.get(key);
        if (last != null && tick - last < SAW_REHIT) return true;
        this.cut.set(key, tick);
        // A blade (another mech's part that is not its hull) parries the saw: sparks, no cut.
        if (other && !(ent.kind.vital || ent.kind.hull)) { sim.emit({ t: 'sawParry', pid: this.pid, x: nx, y: ny }); return true; }
        if (!other && ent.hp == null) return true;   // nothing to cut
        sim.damage(ent, SAW_DMG * mech.scale, this.pid, 'kinetic', nx, ny);
        sim.emit({ t: 'sawCut', pid: this.pid, x: nx, y: ny, a: Math.atan2(ny - mech.y, nx - mech.x) });
        if (other) {
          const c = other.core.body.getPosition(), dx = c.x - mech.x, dy = c.y - mech.y, d = Math.hypot(dx, dy) || 1;
          for (const e of other.ents) { const m = e.body.getMass(); e.body.applyLinearImpulse(Vec2(dx / d * SAW_SHOVE * m, dy / d * SAW_SHOVE * m), e.body.getWorldCenter(), true); }
        }
        return true;
      });
    }
    if (this.cut.size > 64) for (const [k, t] of this.cut) if (tick - t > SAW_REHIT) this.cut.delete(k);
  }

  spinning() { return this.v[1] > 0; }
  active() { return this.v[1] > 0; }
  charge() { return this.v[1] / this.time; }
}
