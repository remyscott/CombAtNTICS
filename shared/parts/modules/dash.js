// Dash: hold the key and aim with the movement keys (which stop moving the mech meanwhile); release to burst that
// way. Without a new aim it goes the way you last steered. One-second cooldown, a lump of energy. A small fin on the core always points the way the next dash will go.
// With the build option dashAim = 'mouse' it is one press instead: the dash goes at the cursor the moment the key
// goes down, and the movement keys keep moving the mech.
//
// Variants: Blink Dash (sharper numbers) -> Phase Blink (a real teleport a few metres along the aim, through shots
// and thin walls when the far side is clear); Ram Dash (the dash hits what it runs into, and the dasher takes less
// from the crash). Mods (loadout.mods.dash): Second Charge, Ground Recharge, Afterimage on all of them, and one
// each of their own: Long Blink (Blink Dash and Phase Blink: a faster burst; a longer teleport for Phase Blink),
// Hard Nose (Ram Dash: harder rams). A variant spreads its parent's meta, so each lists the shared mods plus only its own.
import { Vec2, RevoluteJoint, AABB, Transform, Distance, DistanceInput, DistanceOutput, SimplexCache } from 'planck';
import { defineKind, poly, circle, KIND_LIST } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const CORE_DV_CAP = 2.5;   // most the core's own speed may jump, in multiples of the dash speed
const CHARGES = 2, CHARGE_GAP = sec(0.25);   // Second Charge: dashes stored; least time between two
const FLOAT_RECHARGE = 0.75;                 // Ground Recharge on a floating body: cooldown this much of the usual
const ECHO_TIME = 2, ECHO_HP = 1;            // Afterimage: seconds the decoy stands; its hull (anything breaks it)
const BLINK_DIST = 5, BLINK_STEP = 0.25, BLINK_MIN = 0.75;   // Phase Blink: metres; search step; shortest blink worth taking
const RAM_TIME = sec(0.4);                   // Ram Dash: how long after the burst a crash counts as a ram
const RAM_MIN = 6, RAM_DMG = 1.4, RAM_SHOVE = 0.6, RAM_SHOVE_MAX = 14;   // m/s into it; damage per m/s; shove per m/s, cap
const BLINK_SPEED = 26, LONG_BLINK_SPEED = 34;   // Blink Dash: m/s of the burst; with Long Blink
const LONG_BLINK_DIST = 6.5;                  // Long Blink on Phase Blink: metres
const HARD_NOSE = 1.4;                        // Ram Dash with Hard Nose: ram damage times this
const RAM_TAKEN = 0.5;                      // kinetic damage the rammer takes meanwhile, times this
const solid = (shape) => (shape.getType() === 'circle' ? shape.getRadius() : 0);   // a shape's radius beyond its proxy

// Afterimage decoys: a copy of every mech core kind (bodies are registered before modules), harmless and weightless,
// that breaks on the first real hit. Anything without a copy gets a plain sphere.
const echo = (def) => ({ ...def, cat: 'prop', hp: ECHO_HP, ttl: ECHO_TIME, gravityScale: 0, linearDamping: 6, angularDamping: 6, dmg: 0 });
export const ECHOES = {};   // core kind name -> its decoy's kind name (the Afterimage active uses them too: dashactives.js)
for (const k of [...KIND_LIST]) {
  if (!k.vital || k.cat !== 'part') continue;
  const { name, id: _id, vital: _v, hull: _h, shapes, _scaled, tick: _t, hit: _hit, ...def } = k;
  ECHOES[name] = defineKind(`${name}Echo`, echo({ ...def, shapes: shapes.map(({ dmg: _d, flat: _f, min: _m, ...s }) => ({ ...s, dmg: 0 })) })).name;
}
defineKind('dashEcho', echo({ usesMaterial: true, density: 1, shapes: [circle(0.45)], finish: { metal: 'steel', detail: 'plate' } }));

// Collides with nothing (mask 0): it is only a pointer. Sits just outside the core so it shows around it. Every
// variant's fin is the same body with a look of its own, so an enemy's dash can be told at a glance: a brass
// arrowhead on a hub (Dash), a slim polished double chevron (Blink Dash), a cyan glass lens on a stalk (Phase
// Blink), a blunt studded tungsten ram (Ram Dash).
const FIN = { cat: 'part', density: 0.3, gravityScale: 0, mask: 0, angularDamping: 4, shapes: [poly([[0.5, -0.16], [0.78, 0], [0.5, 0.16], [0.58, 0]])] };
const HUB = circle(0.04, 0.47, 0, { finish: { metal: 'dark', detail: 'dome' } });
// One arm of a chevron, from its tail (x0, ±h) to its tip (x0 + len, 0), t thick along x; `side` -1 upper, 1 lower.
const arm = (x0, len, h, t, side) => poly(side < 0 ? [[x0, -h], [x0 + t, -h], [x0 + len + t, 0], [x0 + len, 0]] : [[x0 + len, 0], [x0 + len + t, 0], [x0 + t, h], [x0, h]]);
defineKind('dashFin', { ...FIN, look: [poly([[0.5, -0.16], [0.8, 0], [0.58, 0]]), poly([[0.58, 0], [0.8, 0], [0.5, 0.16]]), HUB], finish: { metal: 'brass', detail: 'plain' } });
defineKind('blinkFin', {
  ...FIN, finish: { metal: 'aluminium', detail: 'blade', rust: 0 },
  look: [arm(0.5, 0.16, 0.14, 0.05, -1), arm(0.5, 0.16, 0.14, 0.05, 1), arm(0.62, 0.17, 0.12, 0.05, -1), arm(0.62, 0.17, 0.12, 0.05, 1), HUB],
});
defineKind('phaseFin', {
  ...FIN, finish: { metal: 'glass', tint: 0x7fe8ff, detail: 'dome', rust: 0 },
  look: [poly([[0.53, 0], [0.66, -0.12], [0.84, 0], [0.66, 0.12]]), poly([[0.42, -0.025], [0.55, -0.025], [0.55, 0.025], [0.42, 0.025]], { finish: { metal: 'steel', detail: 'plain' } })],
});
defineKind('ramFin', {
  ...FIN, finish: { metal: 'tungsten', detail: 'spikes', rust: 0.05 },
  look: [poly([[0.47, -0.18], [0.7, -0.15], [0.8, -0.05], [0.8, 0.05], [0.7, 0.15], [0.47, 0.18]])],
});


export class Dash extends Part {
  static meta = {
    id: 'dash', slot: 'module', family: 'dash', name: 'Dash', cost: 1, fin: 'dashFin',
    cooldown: 1.0, speed: 20, energy: 25,   // seconds; m/s of velocity change at the core; energy per dash
    desc: 'Adds 20 m/s of speed in a direction. Hold the key, aim with the movement keys and release. 25 energy, 1 s cooldown.',
    facts: '20 m/s · 25 energy · 1 s',
    tags: ['mobility'],
    mods: [
      { id: 'secondCharge', name: 'Second Charge', cost: 2, desc: `Stores ${CHARGES} dashes. Each recharges on the normal cooldown; ${CHARGE_GAP / 60} s minimum between dashes.` },
      { id: 'groundRecharge', name: 'Ground Recharge', cost: 1, desc: `Landing after a dash in the air resets the cooldown. Flying bodies get a ${Math.round((1 - FLOAT_RECHARGE) * 100)}% shorter cooldown instead.` },
      { id: 'afterimage', name: 'Afterimage', cost: 1, desc: `Each dash leaves a harmless decoy of your core at the start point. It lasts ${ECHO_TIME} s or until anything hits it.` },
    ],
  };

  build() {
    const p = this.core.getPosition();
    this.speed = this.meta.speed;   // m/s of the burst (Long Blink raises a blink's)
    this.fin = this.spawn(this.meta.fin || 'dashFin', { x: p.x, y: p.y });
    // Its mass sits on the pivot, not out in the blade: otherwise every push on the core swings it like a pendulum
    // and it stops pointing anywhere. (Inertia is about the body origin, the pivot, both ways.)
    const md = { mass: 0, center: Vec2(0, 0), I: 0 };
    this.fin.body.getMassData(md);
    this.fin.body.setMassData({ mass: md.mass, center: Vec2(0, 0), I: md.I });
    this.motor = this.joint(new RevoluteJoint({ enableMotor: true, maxMotorTorque: 0.3, motorSpeed: 0 }, this.core, this.fin.body, Vec2(p.x, p.y)));
    const v = this.v = [0, 1, 0];   // [cooldown ticks, facing x, facing y], and what the mods and variant need:
    this.floats = !!this.mech.body.meta.floats;
    this.iCharge = this.has('secondCharge') ? v.push(CHARGES, 0) - 2 : -1;              // dashes stored, gap ticks
    this.iAir = this.has('groundRecharge') && !this.floats ? v.push(0) - 1 : -1;          // 1 dashed on the ground, 2 airborne since
    this.iRam = this.meta.ram ? v.push(0) - 1 : -1;                                       // ram ticks left
    this.cd = sec(this.meta.cooldown * (this.has('groundRecharge') && this.floats ? FLOAT_RECHARGE : 1));
  }

  step() {
    const v = this.v, mouse = this.config('dashAim') === 'mouse';
    const dir = mouse ? this.aimDir() : this.moveDir();
    if (dir.x || dir.y) { v[1] = dir.x; v[2] = dir.y; }
    // Turn the fin towards the facing, as the original's motor did.
    let err = Math.atan2(v[2], v[1]) - this.fin.body.getAngle();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    // Motor speed is relative to the core, so subtract the core's own spin (a rolling ball spins fast).
    this.motor.setMotorSpeed(err * 10 - this.core.getAngularVelocity());

    this.recharge();
    if (this.iRam >= 0 && v[this.iRam] > 0) { v[this.iRam]--; if (this.sim.auth) this.ram(); }
    // Hold to aim (WASD steers only the dash meanwhile, see takesSteering), release to go.
    if ((mouse ? this.pressed() : this.released()) && this.ready()) this.go();
    if (this.iRam >= 0 && this.sim.auth) { const lv = this.core.getLinearVelocity(); this.lastVel = { x: lv.x, y: lv.y }; }
  }

  // Count the cooldown down; Second Charge refills one dash at a time, Ground Recharge all at once on landing.
  recharge() {
    const v = this.v, iC = this.iCharge;
    if (iC < 0) { if (v[0] > 0) v[0]--; } else {
      if (v[iC + 1] > 0) v[iC + 1]--;
      if (v[iC] < CHARGES) {
        if (v[0] > 0) v[0]--;
        if (v[0] === 0) { v[iC]++; if (v[iC] < CHARGES) v[0] = this.cd; }
      }
    }
    const iA = this.iAir;
    if (iA >= 0 && v[iA] > 0) {
      const on = this.onGround();
      if (v[iA] === 1 && !on) v[iA] = 2;
      else if (v[iA] === 2 && on) { v[iA] = 0; v[0] = 0; if (iC >= 0) v[iC] = CHARGES; }
    }
  }

  ready() { const v = this.v, iC = this.iCharge; return iC < 0 ? v[0] === 0 : v[iC] > 0 && v[iC + 1] === 0; }

  // A hull piece (core, feet, wheels) resting on something.
  onGround() {
    for (const ent of this.mech.ents) if ((ent.kind.vital || ent.kind.hull) && this.sim.grounded(ent.body, 0.5)) return true;
    return false;
  }

  go() {
    const v = this.v, iC = this.iCharge;
    if (!this.spend(this.meta.energy)) { this.fx('fizzle', { w: 'dash' }); return; }
    if (iC < 0) v[0] = this.cd;
    else { v[iC]--; v[iC + 1] = CHARGE_GAP; if (v[0] === 0) v[0] = this.cd; }
    if (this.iAir >= 0) v[this.iAir] = this.onGround() ? 1 : 2;
    const p = this.core.getPosition(), x0 = p.x, y0 = p.y, a0 = this.core.getAngle();
    this.burst(v[1], v[2]);
    if (this.iRam >= 0) { v[this.iRam] = RAM_TIME; this.rammed = new Set(); }
    if (this.has('afterimage') && this.sim.auth) this.decoy(x0, y0, a0);
  }

  // The burst goes into the core only; everything hung off it (the sword) trails behind and swings, as it
  // would. It carries the whole mech's momentum for the dash speed, but the core's own jump in speed is capped
  // so a light core with a heavy blade cannot shoot off ahead of it.
  burst(dx, dy) {
    const core = this.core, speed = this.speed;
    const dv = Math.min(speed * this.mech.mass() / core.getMass(), speed * CORE_DV_CAP);
    this.kick(dx * dv * core.getMass(), dy * dv * core.getMass());
    this.fx('dash', { x: this.mech.x, y: this.mech.y, dx, dy });
  }

  // Afterimage: a harmless copy of the core where the dash started. Server only; one at a time.
  decoy(x, y, angle) {
    if (this.echo && !this.echo.gone) this.sim.despawn(this.echo);
    const kind = ECHOES[this.mech.core.kind.name] || 'dashEcho';
    this.echo = this.sim.spawn(kind, { x, y, angle, owner: this.pid, group: this.mech.group, mat: this.mech.loadout.material, scale: this.mech.scale });
  }

  destroy() { if (this.echo && !this.echo.gone) this.sim.despawn(this.echo); }

  // While the key is held the movement keys aim the dash instead of moving the mech.
  takesSteering() { return this.held() && this.config('dashAim') !== 'mouse'; }

  cooldown() {
    const iC = this.iCharge;
    return iC >= 0 && this.v[iC] > 0 ? 0 : this.v[0] / this.cd;
  }

  // Second Charge: the dashes in hand, for the HUD.
  ammo() { return this.iCharge >= 0 ? { n: this.v[this.iCharge], max: CHARGES, reload: 0 } : null; }
}

export class BlinkDash extends Dash {
  static meta = {
    ...Dash.meta, id: 'blinkDash', parent: 'dash', cost: 2, name: 'Blink Dash', fin: 'blinkFin',
    cooldown: 0.6, speed: BLINK_SPEED, energy: 20,
    desc: 'Adds 26 m/s of speed for 20 energy, with a 0.6 s cooldown.',
    facts: '26 m/s · 20 energy · 0.6 s',
    mods: [...Dash.meta.mods, { id: 'longBlink', name: 'Long Blink', cost: 1, desc: `The burst adds ${LONG_BLINK_SPEED} m/s instead of ${BLINK_SPEED} m/s.` }],
  };

  build() {
    super.build();
    if (this.has('longBlink')) this.speed = LONG_BLINK_SPEED;
  }
}

// Phase Blink: the mech is not pushed, it is moved: every piece of it at once, BLINK_DIST metres along the aim,
// keeping its speed. Nothing between is touched (rounds in the way miss), so it hops thin walls, but only to a
// place where the whole mech fits, inside the arena: it takes the furthest such place along the line, and with
// none it falls back to a Blink Dash burst.
export class PhaseBlink extends BlinkDash {
  static meta = {
    ...BlinkDash.meta, id: 'phaseBlink', parent: 'blinkDash', cost: 2, name: 'Phase Blink', fin: 'phaseFin',
    cooldown: 0.8, energy: 30, blink: BLINK_DIST,
    desc: `Teleports you up to ${BLINK_DIST} m along your aim, keeping your speed. Shots in between miss and thin walls are crossed. 30 energy, 0.8 s cooldown.`,
    facts: `${BLINK_DIST} m teleport · 30 energy · 0.8 s`,
    mods: [...Dash.meta.mods, { id: 'longBlink', name: 'Long Blink', cost: 1, desc: `Teleports up to ${LONG_BLINK_DIST} m instead of ${BLINK_DIST} m. The plain burst it falls back to adds ${LONG_BLINK_SPEED} m/s instead of ${BLINK_SPEED} m/s.` }],
  };

  build() {
    super.build();
    this.blinkDist = this.has('longBlink') ? LONG_BLINK_DIST : this.meta.blink;
  }

  burst(dx, dy) {
    const mech = this.mech, max = this.blinkDist * mech.scale;
    let d = 0;
    for (let t = max; t >= BLINK_MIN * mech.scale; t -= BLINK_STEP) if (this.fits(dx * t, dy * t)) { d = t; break; }
    if (!d) { super.burst(dx, dy); return; }
    const x0 = mech.x, y0 = mech.y;
    for (const ent of mech.ents) {
      const b = ent.body, p = b.getPosition();
      b.setTransform(Vec2(p.x + dx * d, p.y + dy * d), b.getAngle());
      b.setAwake(true);
    }
    this.fx('dash', { x: x0, y: y0, dx, dy });
    this.fx('blink', { x: mech.x, y: mech.y, dx, dy, d, c: 0x9fdcff });
  }

  // True when the whole mech, moved by (ox, oy), stays inside the arena and overlaps nothing solid it would collide
  // with (the map, platforms, props, other mechs; rounds and sparks do not count).
  fits(ox, oy) { return mechFits(this, ox, oy); }
}

// mechFits(part, ox, oy, skip?): PhaseBlink.fits for any part of the mech; `skip` is a body of it left out of the test.
export function mechFits(part, ox, oy, skip = null) {
  const mech = part.mech, b = part.sim.map.bounds, cx = mech.x + ox, cy = mech.y + oy;
  if (cx < b.x0 + 1 || cx > b.x1 - 1 || cy < b.y0 + 1 || cy > b.killY - 2) return false;
  const input = part._in || (part._in = new DistanceInput()), out = new DistanceOutput(), cache = new SimplexCache();
  input.useRadii = false;
  for (const ent of mech.ents) {
    if (ent.body === skip) continue;
    const body = ent.body, p = body.getPosition(), xf = new Transform(Vec2(p.x + ox, p.y + oy), body.getAngle());
    for (let f = body.getFixtureList(); f; f = f.getNext()) {
      const mask = f.getFilterMaskBits();
      if (f.isSensor() || !mask) continue;
      const bb = f.getAABB(0);
      let blocked = false;
      part.sim.world.queryAABB(new AABB(Vec2(bb.lowerBound.x + ox, bb.lowerBound.y + oy), Vec2(bb.upperBound.x + ox, bb.upperBound.y + oy)), (g) => {
        const other = g.getBody(), oe = other.getUserData();
        if (g.isSensor() || !oe || oe.gone || oe.mech === mech || oe.kind?.fx || oe.kind?.cat === 'proj') return true;
        if (!(g.getFilterCategoryBits() & mask) || !(f.getFilterCategoryBits() & g.getFilterMaskBits())) return true;
        // Wholly inside something (deep in the floor) the distance below is 0, not negative: test the centre too.
        if (g.testPoint(xf.p)) { blocked = true; return false; }
        input.proxyA.set(f.getShape(), 0); input.proxyB.set(g.getShape(), 0);
        input.transformA = xf; input.transformB = other.getTransform();
        cache.recycle();
        Distance(out, cache, input);
        // Without radii a circle is its centre: take its radius off (a polygon's skin is not solid, so it stays).
        // A couple of millimetres of overlap is what resting contact already has; the solver eases it out.
        if (out.distance - solid(f.getShape()) - solid(g.getShape()) < -0.003) { blocked = true; return false; }
        return true;
      });
      if (blocked) return false;
    }
  }
  return true;
}

// Ram Dash: for RAM_TIME after the burst, whatever its hull runs into (not the map) is struck: damage and a shove
// by how fast it came on, the whole of another mech thrown at once. The rammer takes half the kinetic damage
// meanwhile, the crash included.
export class RamDash extends Dash {
  static meta = {
    ...Dash.meta, id: 'ramDash', parent: 'dash', cost: 2, name: 'Ram Dash', ram: true, fin: 'ramFin',
    desc: `Anything you hit in the first ${RAM_TIME / 60} s of a dash takes ${RAM_DMG} damage per m/s of impact (about ${Math.round(RAM_DMG * 20)} at full speed) and is shoved. You take half kinetic damage meanwhile.`,
    facts: `~${Math.round(RAM_DMG * 20)} ram damage · shove · half damage taken while ramming`,
    mods: [...Dash.meta.mods, { id: 'hardNose', name: 'Hard Nose', cost: 1, desc: `Rams do 40% more damage: ${+(RAM_DMG * HARD_NOSE).toFixed(2)} per m/s of impact instead of ${RAM_DMG}.` }],
  };

  build() {
    super.build();
    this.ramDmg = RAM_DMG * (this.has('hardNose') ? HARD_NOSE : 1);
  }

  // Server only: strike each thing the hull is touching once per dash, by the speed the core had into it before the
  // crash (last tick's).
  ram() {
    const mech = this.mech, lv = this.lastVel;
    if (!lv) return;
    for (const ent of mech.ents) {
      if (!(ent.kind.vital || ent.kind.hull)) continue;
      for (let ce = ent.body.getContactList(); ce; ce = ce.next) {
        const c = ce.contact, other = ce.other, oe = other.getUserData();
        if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor() || !other.isDynamic()) continue;
        if (!oe || oe.gone || oe.isGround || oe.mech === mech || oe.kind.fx || oe.kind.cat === 'proj') continue;
        const key = oe.mech || oe;
        if (this.rammed.has(key)) continue;
        const wm = c.getWorldManifold(null);
        if (!wm || !wm.pointCount) continue;
        const sign = c.getFixtureA().getBody() === ent.body ? 1 : -1, nx = wm.normal.x * sign, ny = wm.normal.y * sign;   // from us to it
        const closing = lv.x * nx + lv.y * ny;
        if (closing < RAM_MIN * mech.scale) continue;
        this.rammed.add(key);
        const x = wm.points[0].x, y = wm.points[0].y;
        this.sim.damage(oe.mech ? (oe.kind.vital || oe.kind.hull ? oe : oe.mech.core) : oe, closing * this.ramDmg * mech.scale, this.pid, 'kinetic', x, y);
        const dv = Math.min(RAM_SHOVE_MAX, closing * RAM_SHOVE);
        for (const e of oe.mech ? oe.mech.ents : [oe]) {
          if (e.gone) continue;
          const m = e.body.getMass();
          e.body.applyLinearImpulse(Vec2(nx * dv * m, ny * dv * m), e.body.getWorldCenter(), true);
        }
        this.sim.emit({ t: 'ram', pid: this.pid, x, y, d: closing });
      }
    }
  }

  damageScale(type) { return type === 'kinetic' && this.v[this.iRam] > 0 ? RAM_TAKEN : 1; }
}
