// Mine Layer: tosses proximity mines, at most three at a time (a fourth pops the oldest). A mine welds to
// whatever it lands on, arms after a second - its light turns from amber to red - and then goes off when an
// enemy mech comes close. Mines can be shot; a destroyed mine explodes.
import { Vec2, RevoluteJoint, WeldJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const COOLDOWN = sec(0.8);
export const MINE_MAX = 3, MINE_ARM = 1, MINE_TRIGGER = 2;
const RADIUS = 4.6, DAMAGE = 50, IMPULSE = 16, LIFETIME = 45;

const SHAPES = [poly([[-0.3, 0.1], [-0.2, -0.08], [0.2, -0.08], [0.3, 0.1]]), box(0.08, 0.05, 0, -0.12)];

function detonate(sim, ent) {
  if (ent.data.done) return;
  ent.data.done = true;
  ent.hp = null;   // its own blast must not 'break' it a second time
  const p = ent.body.getPosition();
  sim.explode(p.x, p.y, RADIUS, DAMAGE, IMPULSE, ent.owner);
  sim.despawn(ent);
}

function weld(sim, ent, other, x, y) {
  if (ent.data.stuck || (other && (other.mech || other.gone || other.kind.cat === 'proj'))) return;
  ent.data.stuck = true;
  ent.data.on = other || null;
  sim.world.createJoint(new WeldJoint({}, other ? other.body : sim.ground, ent.body, Vec2(x, y)));
}

const COMMON = {
  cat: 'prop', predict: false, hp: 8, density: 1.2, friction: 1, restitution: 0, linearDamping: 0.3, angularDamping: 3,
  shapes: SHAPES,
  finish: { metal: 'dark', detail: 'plate', rust: 0.2 },
  hit(sim, ent, other, point) { weld(sim, ent, other, point.x, point.y); },
  death(sim, ent) { detonate(sim, ent); },
};

// Unarmed: amber light. After MINE_ARM seconds it is replaced by the armed kind (red light).
defineKind('mine', {
  ...COMMON,
  glow: { color: 0xffb020, radius: 1.1, intensity: 0.5 },
  tick(sim, ent) {
    if (sim.tick - ent.born < sec(MINE_ARM)) return;
    const b = ent.body, p = b.getPosition(), v = b.getLinearVelocity();
    const armed = sim.spawn('mineArmed', {
      x: p.x, y: p.y, angle: b.getAngle(), vx: v.x, vy: v.y, owner: ent.owner, group: ent.data.group,
      data: { part: ent.data.part, group: ent.data.group },
    });
    armed.hp = ent.hp;
    const on = ent.data.on;
    if (ent.data.stuck && !(on && on.gone)) weld(sim, armed, on, p.x, p.y);
    const part = ent.data.part;
    if (part) { const i = part.mines.indexOf(ent); if (i >= 0) part.mines[i] = armed; }
    sim.emit({ t: 'mineArm', id: armed.id, x: p.x, y: p.y });
    ent.data.done = true;
    sim.despawn(ent);
  },
});

defineKind('mineArmed', {
  ...COMMON, ttl: LIFETIME,
  glow: { color: 0xff2a2a, radius: 1.8, intensity: 1 },
  tick(sim, ent) {
    const p = ent.body.getPosition();
    for (const mech of sim.mechs.values()) {
      if (!mech.alive || mech.pid === ent.owner) continue;
      if (Math.hypot(mech.x - p.x, mech.y - p.y) < MINE_TRIGGER) { detonate(sim, ent); return; }
    }
  },
});

defineKind('mineLayer', {
  cat: 'part', density: 0.4, friction: 0.1, angularDamping: 2,
  shapes: [box(0.24, 0.2, 0.7, 0), box(0.12, 0.26, 0.92, 0, 0, { finish: { metal: 'hazard', detail: 'plate' } })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.2 },
});

export class Mines extends Part {
  static meta = {
    id: 'mines', slot: 'weapon', name: 'Mine Layer', range: 5, cooldown: 0.8,
    desc: `Press fire to drop a mine (22 energy, ${COOLDOWN / 60} s cooldown); up to ${MINE_MAX} at once. Armed after ${MINE_ARM} s, it explodes when an enemy comes within ${MINE_TRIGGER} m: ${DAMAGE} damage in ${RADIUS} m.`,
    tags: ['trap'],
    stats: { Damage: 4, Speed: 2, Reach: 1 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('mineLayer', { x: p.x, y: p.y, angle: this.index ? Math.PI : 0 });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.v = [0];       // [cooldown ticks]
    this.mines = [];    // server only: live mines, oldest first
  }

  step() {
    const body = this.ent.body;
    this.trackAngle(body, this.aimAngle(), 40, 2.5, 30);
    if (this.v[0] > 0) this.v[0]--;
    if (!this.pressed() || this.v[0] > 0 || !this.spend(22)) return;
    this.v[0] = COOLDOWN;
    this.fx('shot', { w: 'mine' });
    if (!this.sim.auth) return;
    this.mines = this.mines.filter((m) => !m.gone);
    while (this.mines.length >= MINE_MAX) {
      const old = this.mines.shift(), q = old.body.getPosition();
      old.data.done = true;
      this.sim.emit({ t: 'fizzle', w: 'mine', x: q.x, y: q.y });
      this.sim.despawn(old);
    }
    const a = body.getAngle(), dx = Math.cos(a), dy = Math.sin(a);
    const p = body.getPosition(), cv = this.core.getLinearVelocity();
    this.mines.push(this.sim.spawn('mine', {
      x: p.x + dx * 0.9, y: p.y + dy * 0.9, vx: dx * 9 + cv.x, vy: dy * 9 + cv.y,
      owner: this.pid, group: this.mech.group, data: { part: this, group: this.mech.group },
    }));
  }

  destroy() {
    if (!this.sim.auth) return;
    for (const m of this.mines) if (!m.gone) { m.data.done = true; this.sim.despawn(m); }
    this.mines = [];
  }

  cooldown() { return this.v[0] / COOLDOWN; }
}
