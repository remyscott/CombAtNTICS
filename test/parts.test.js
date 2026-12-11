// Every part in the registry: built on the real map and driven hard, checked for sanity, determinism and
// prediction consistency, plus the balance targets and the behaviour of the trickier weapons and modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { foundry } from '../shared/maps.js';
import { CATALOG, PARTS } from '../shared/parts/index.js';
import { BTN } from '../shared/constants.js';
import { STICKY_FUSE } from '../shared/parts/weapons/sticky.js';
import { MINE_MAX, MINE_ARM } from '../shared/parts/weapons/mines.js';
import { SHURIKEN_BOUNCES } from '../shared/parts/weapons/shuriken.js';

const BODIES = CATALOG.bodies.map((p) => p.id);
const MODULES = CATALOG.modules.map((p) => p.id);
const WEAPONS = CATALOG.weapons.map((p) => p.id);
const MATS = ['steel', 'tungsten', 'aluminium', 'silicone', 'titanium'];
const ALL_BUTTONS = Object.values(BTN).reduce((a, b) => a | b, 0);
const SPEED_CAP = 80;     // m/s: anything a mech piece does faster than this is a physics blow-up
const SPIN_CAP = 250;     // rad/s

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (body, w0 = 'none', w1 = 'none', module = 'none', material = 'steel') => ({ body, material, module, weapons: [w0, w1] });
const DUMMY = lo('hover');

// Loadouts for the soak test: every body four times, rotating through modules, weapons and materials so every
// part is used with several bodies.
function soakLoadouts() {
  const out = [];
  let k = 0;
  for (const body of BODIES) {
    for (let j = 0; j < 4; j++, k++) {
      out.push(lo(body, WEAPONS[(k * 2) % WEAPONS.length], WEAPONS[(k * 2 + 5) % WEAPONS.length], MODULES[k % MODULES.length], MATS[k % MATS.length]));
    }
  }
  return out;
}

// Scripted "player": a seeded random walk over every button, with the aim sweeping round in circles of varying
// size. Returns the input for tick i; the same seed always gives the same inputs.
function inputScript(seed) {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  let buttons = 0;
  return (i) => {
    if (i % 11 === 0) buttons = Math.floor(rnd() * (ALL_BUTTONS + 1));
    else if (rnd() < 0.08) buttons ^= 1 << Math.floor(rnd() * 8);    // single presses and releases in between
    const a = i * 0.045 + Math.sin(i * 0.013) * 2, r = 1 + 6 * (0.5 + 0.5 * Math.sin(i * 0.021));
    return { buttons, aimX: Math.cos(a) * r, aimY: Math.sin(a) * r };
  };
}

function bodyState(ent) {
  const b = ent.body, p = b.getPosition(), v = b.getLinearVelocity();
  return [p.x, p.y, b.getAngle(), v.x, v.y, b.getAngularVelocity()];
}

function checkMech(mech, label) {
  const b = foundry.bounds;
  for (const ent of mech.ents) {
    const [x, y, a, vx, vy, w] = bodyState(ent);
    for (const n of [x, y, a, vx, vy, w]) assert.ok(Number.isFinite(n), `${label}: ${ent.kind.name} has a non-finite state`);
    assert.ok(Math.hypot(vx, vy) < SPEED_CAP, `${label}: ${ent.kind.name} moving at ${Math.hypot(vx, vy).toFixed(1)} m/s`);
    assert.ok(Math.abs(w) < SPIN_CAP, `${label}: ${ent.kind.name} spinning at ${w.toFixed(0)} rad/s`);
    assert.ok(x > b.x0 - 1 && x < b.x1 + 1 && y > b.y0 - 1 && y < b.killY + 1, `${label}: ${ent.kind.name} left the arena at ${x.toFixed(1)}, ${y.toFixed(1)}`);
  }
}

// The way the browser applies a snapshot of its own mech.
function copyMech(from, to) {
  for (let i = 0; i < from.ents.length; i++) {
    const s = from.ents[i].body, d = to.ents[i].body;
    d.setTransform(s.getPosition(), s.getAngle());
    d.setLinearVelocity(s.getLinearVelocity());
    d.setAngularVelocity(s.getAngularVelocity());
    d.setAwake(true);
  }
  to.setVars(from.getVars());
}

const maxErr = (a, b) => {
  let e = 0;
  for (let i = 0; i < a.ents.length; i++) {
    const p = a.ents[i].body.getPosition(), q = b.ents[i].body.getPosition();
    e = Math.max(e, Math.hypot(p.x - q.x, p.y - q.y));
  }
  return e;
};

test('every part is registered and describes itself', () => {
  const ids = [...BODIES, ...MODULES, ...WEAPONS];
  for (const id of ['hover', 'ball', 'walker', 'thruster', 'rover', 'dash', 'pulse', 'afterburner', 'shield', 'magnet', 'grapple',
    'sword', 'boltgun', 'greatsword', 'axe', 'flail', 'scythe', 'ram', 'railgun', 'shuriken', 'sticky', 'mines']) {
    assert.ok(ids.includes(id), `${id} is registered`);
  }
  for (const id of ids) {
    const m = PARTS[id].meta;
    assert.ok(m.name && m.desc && m.slot && m.stats, id);
    if (m.slot === 'body') assert.ok(m.hp > 0, id);
    if (m.slot === 'weapon') assert.ok(m.range > 0 && m.tags?.length, id);
  }
});

test('every loadout survives 600 ticks of button mashing on the real map', () => {
  const loadouts = soakLoadouts();
  const used = new Set(loadouts.flatMap((l) => [l.body, l.module, ...l.weapons]));
  for (const id of Object.keys(PARTS)) assert.ok(used.has(id), `${id} is covered by the soak`);
  loadouts.forEach((loadout, k) => {
    const label = `${loadout.body}/${loadout.material}/${loadout.module}/${loadout.weapons.join('+')}`;
    const sim = new Sim({ map: foundry });
    foundry.populate(sim);
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const mech = new Mech(sim, 1, loadout, x, y);
    const varCount = mech.getVars().length;
    const input = inputScript(k + 1);
    for (let i = 0; i < 600 && mech.alive; i++) {
      mech.input = input(i);
      sim.step();
      sim.events.length = 0;
      if (!mech.alive) break;
      checkMech(mech, `${label} tick ${i}`);
      const vars = mech.getVars();
      assert.equal(vars.length, varCount, `${label}: vars changed length`);
      for (const v of vars) assert.ok(Number.isFinite(v), `${label}: non-finite var`);
      if (i % 50 === 0) {
        mech.setVars(vars);
        assert.deepEqual(mech.getVars(), vars, `${label}: vars round-trip`);
      }
      if (mech.energy < 0 || mech.energy > mech.maxEnergy + 1e-9) assert.fail(`${label}: energy ${mech.energy}`);
    }
    for (const ent of sim.ents.values()) {
      const [px, py] = bodyState(ent);
      assert.ok(Number.isFinite(px) && Number.isFinite(py), `${label}: ${ent.kind.name} position`);
    }
    // Tearing a mech down takes everything it spawned with it.
    if (mech.alive) {
      mech.destroy();
      sim.step();
      for (const ent of sim.ents.values()) assert.ok(!ent.mech, `${label}: ${ent.kind.name} outlived its mech`);
    }
  });
});

test('the simulation is deterministic: same loadout and inputs, same result', () => {
  for (const [k, loadout] of soakLoadouts().entries()) {
    if (k % 3) continue;
    const run = () => {
      const sim = new Sim({ map: foundry });
      foundry.populate(sim);
      const [x, y] = foundry.spawns[k % foundry.spawns.length];
      const mech = new Mech(sim, 1, loadout, x, y);
      const input = inputScript(100 + k);
      for (let i = 0; i < 300; i++) { mech.input = input(i); sim.step(); sim.events.length = 0; }
      return { ents: [...sim.ents.values()].map((e) => [e.id, e.kind.name, ...bodyState(e)]), vars: mech.alive ? mech.getVars() : null, hp: mech.hp };
    };
    assert.deepEqual(run(), run(), `${loadout.body}/${loadout.module}/${loadout.weapons.join('+')}`);
  }
});

// The browser's prediction Sim: the same mech, built from the server's ids, fed the same inputs.
function predictionPair(loadout, x, y) {
  const server = new Sim({ map: foundry });
  const client = new Sim({ map: foundry, authoritative: false });
  const sm = new Mech(server, 1, loadout, x, y);
  const cm = new Mech(client, 1, loadout, x, y, sm.ids);
  assert.deepEqual(cm.ids, sm.ids);
  assert.equal(cm.getVars().length, sm.getVars().length);
  return { server, client, sm, cm };
}

test('prediction: with no server-only outcomes, the browser follows the server exactly', () => {
  // Projectiles are server-only but never touch their owner, so guns predict perfectly too. Grapple, sticky and
  // mines are left out: the server can attach a rope or blow its owner up, which only a snapshot corrects.
  const free = WEAPONS.filter((w) => w !== 'sticky' && w !== 'mines');
  const mods = MODULES.filter((m) => m !== 'grapple');
  BODIES.forEach((body, k) => {
    for (let j = 0; j < 3; j++) {
      const loadout = lo(body, free[(k * 3 + j) % free.length], free[(k * 3 + j + 4) % free.length], mods[(k + j) % mods.length], MATS[j]);
      const [x, y] = foundry.spawns[(k * 3 + j) % foundry.spawns.length];
      const { server, client, sm, cm } = predictionPair(loadout, x, y);
      const input = inputScript(7 * k + j);
      for (let i = 0; i < 120; i++) {
        sm.input = cm.input = input(i);
        server.step(); client.step();
        server.events.length = client.events.length = 0;
        const err = maxErr(sm, cm);
        assert.ok(err < 0.02, `${body}/${loadout.module}/${loadout.weapons.join('+')}: prediction off by ${err.toFixed(3)} m at tick ${i}`);
      }
      assert.deepEqual(cm.getVars(), sm.getVars());
    }
  });
});

test('prediction: every part stays within a blendable error between snapshots', (t) => {
  // Like the real client: every 6 ticks the browser takes the server's state, then predicts on its own.
  // Replaying from a copied state is not bit-exact (contact and joint warm-starting are not part of a snapshot),
  // so a violent moment right after a snapshot can open a visible but short-lived gap. Nearly every tick, though,
  // must be spot on.
  const errs = [];
  const loadouts = soakLoadouts();
  for (const [k, loadout] of loadouts.entries()) {
    const [x, y] = foundry.spawns[k % foundry.spawns.length];
    const { server, client, sm, cm } = predictionPair(loadout, x, y);
    const input = inputScript(300 + k);
    let serverOnly = false;   // something only the server decides (a blast, a rope) touched the mech since the snapshot
    for (let i = 0; i < 240 && sm.alive; i++) {
      if (i % 6 === 0) { copyMech(sm, cm); serverOnly = false; }
      sm.input = cm.input = input(i);
      server.step(); client.step();
      for (const e of server.events) if (e.t === 'boom' || e.t === 'stick' || e.t === 'grappleHit' || (e.t === 'hit' && e.pid === 1)) serverOnly = true;
      server.events.length = client.events.length = 0;
      if (!sm.alive) break;
      if (serverOnly) continue;
      errs.push(maxErr(sm, cm));
      assert.ok(maxErr(sm, cm) < 1.5, `${loadout.body}/${loadout.module}/${loadout.weapons.join('+')}: ${maxErr(sm, cm).toFixed(2)} m off at tick ${i}`);
    }
  }
  errs.sort((a, b) => a - b);
  const p98 = errs[Math.floor(errs.length * 0.98)];
  assert.ok(p98 < 0.05, `98th percentile error ${p98.toFixed(3)} m`);
  t.diagnostic(`prediction error over ${errs.length} ticks: 98% < ${p98.toFixed(4)} m, worst ${errs.at(-1).toFixed(3)} m`);
});

test('a mech spawned in a tight spot does not fling itself about', () => {
  const long = [['greatsword', 'scythe'], ['flail', 'ram'], ['axe', 'railgun'], ['sword', 'shuriken']];
  for (const body of BODIES) {
    long.forEach((weapons, j) => {
      for (const [x, y] of foundry.spawns) {
        const sim = new Sim({ map: foundry });
        const mech = new Mech(sim, 1, lo(body, weapons[0], weapons[1], j % 2 ? 'shield' : 'grapple'), x, y);
        let fastest = 0;
        for (let i = 0; i < 90; i++) {
          sim.step();
          const v = mech.core.body.getLinearVelocity();
          fastest = Math.max(fastest, Math.hypot(v.x, v.y));
          checkMech(mech, `${body} with ${weapons.join('+')} at ${x},${y}`);
        }
        const label = `${body} with ${weapons.join('+')} at ${x},${y}`;
        assert.ok(fastest < 12, `${label}: core reached ${fastest.toFixed(1)} m/s`);
        assert.ok(Math.hypot(mech.x - x, mech.y - y) < 4, `${label}: drifted to ${mech.x.toFixed(1)},${mech.y.toFixed(1)}`);
      }
    });
  }
});

test('weapons cannot be used to row along the floor or pole-vault', () => {
  // No movement keys at all: just the weapons and the module, flailed in every way.
  const scripts = [
    (i) => ({ a: i * 0.2, b: BTN.FIRE1 | BTN.FIRE2 }),
    (i) => ({ a: -i * 0.2, b: BTN.FIRE1 | BTN.FIRE2 | BTN.ABILITY }),
    (i) => ({ a: Math.floor(i / 15) % 2 ? 0.3 : Math.PI - 0.3, b: BTN.FIRE1 | BTN.FIRE2 }),
    (i) => ({ a: Math.floor(i / 20) % 2 ? Math.PI / 2 : -Math.PI / 2, b: i % 20 < 10 ? BTN.FIRE1 | BTN.FIRE2 : 0 }),
    (i) => ({ a: Math.floor(i / 20) % 2 ? Math.PI / 2 + 0.6 : Math.PI / 2 - 1.2, b: (i % 20 < 10 ? BTN.FIRE1 | BTN.FIRE2 : 0) | BTN.ABILITY }),
  ];
  const melee = WEAPONS.filter((w) => PARTS[w].meta.tags.includes('melee'));
  for (const body of ['walker', 'rover', 'thruster']) {
    for (const w of melee) {
      for (const module of ['none', 'shield']) {
        scripts.forEach((script, n) => {
          const sim = new Sim({ map: range });
          const mech = new Mech(sim, 1, lo(body, w, 'none', module), 0, 19);
          for (let i = 0; i < 30; i++) sim.step();
          const x0 = mech.x, y0 = mech.y;
          let top = y0;
          for (let i = 0; i < 600; i++) {
            const s = script(i);
            mech.input = { buttons: s.b, aimX: Math.cos(s.a) * 3, aimY: Math.sin(s.a) * 3 };
            sim.step();
            sim.events.length = 0;
            top = Math.min(top, mech.y);
          }
          const label = `${body} with ${w}/${module}, script ${n}`;
          // Ten seconds of effort: driving or walking would cover 90 m or more and a jump rises 5 m. Shoving
          // along at a crawl is tolerable; climbing or flying is not.
          assert.ok(Math.abs(mech.x - x0) < 40, `${label}: travelled ${(mech.x - x0).toFixed(1)} m`);
          assert.ok(y0 - top < 2.5, `${label}: rose ${(y0 - top).toFixed(1)} m`);
        });
      }
    }
  }
});

// ---- balance -------------------------------------------------------------------------------------------------

function totalDamageTo(sim, pid) {
  let d = 0;
  for (const e of sim.events) if (e.t === 'hit' && e.pid === pid) d += e.d;
  sim.events.length = 0;
  return d;
}

// A clean swing: wind up pointing straight up, then (holding fire if powered) swing through a dummy that floats
// `dist` from the attacker's centre of mass, aiming 0.6 rad past it. Returns the biggest single hit.
function swing(weapon, dist, { body = 'walker', powered = true, side = 1 } = {}) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo(body, weapon), 0, body === 'hover' ? 0 : 19.4);
  const a0 = side > 0 ? -1.7 : -Math.PI + 1.7;
  for (let i = 0; i < 60; i++) { a.input = { buttons: 0, aimX: Math.cos(a0), aimY: Math.sin(a0) }; sim.step(); }
  let cx = 0, cy = 0, m = 0;
  for (const e of a.ents) { const c = e.body.getWorldCenter(), em = e.body.getMass(); cx += c.x * em; cy += c.y * em; m += em; }
  const d = new Mech(sim, 2, DUMMY, cx / m + side * dist, body === 'hover' ? cy / m : a.y);
  d.maxHp = d.hp = 1e6;
  let best = 0;
  sim.events.length = 0;
  for (let i = 0; i < 90; i++) {
    const t = Math.atan2(d.y - a.y, d.x - a.x) + 0.6 * side;
    a.input = { buttons: powered ? BTN.FIRE1 : 0, aimX: Math.cos(t), aimY: Math.sin(t) };
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) best = Math.max(best, e.d);
    sim.events.length = 0;
  }
  return best;
}

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

test('melee: a clean powered sword hit does 15-25, a greatsword 35-55', () => {
  const sword = [1.8, 2.2, 2.5].map((d) => swing('sword', d));
  const great = [2.4, 3, 3.4].map((d) => swing('greatsword', d));
  assert.ok(mean(sword) >= 15 && mean(sword) <= 25, `sword ${sword.map((x) => x.toFixed(1))}`);
  assert.ok(mean(great) >= 35 && mean(great) <= 55, `greatsword ${great.map((x) => x.toFixed(1))}`);
  for (const h of sword) assert.ok(h > 10 && h < 32, `sword hit ${h.toFixed(1)}`);
  for (const h of great) assert.ok(h > 22 && h < 65, `greatsword hit ${h.toFixed(1)}`);
  // Holding fire matters.
  assert.ok(swing('sword', 2.2, { powered: false }) < swing('sword', 2.2) * 0.75);
  // Hover against hover hurts too, though both float away from the blow.
  assert.ok(swing('sword', 2.2, { body: 'hover' }) > 6);
});

test('melee: axe and scythe land hard on their sharp side; the scythe spine only shoves', () => {
  const axe = [swing('axe', 2.2), swing('axe', 2.5), swing('axe', 2.2, { side: -1 })];
  for (const h of axe) assert.ok(h > 12 && h < 40, `axe ${axe.map((x) => x.toFixed(1))}`);
  const reap = [swing('scythe', 1.9), swing('scythe', 2.2), swing('scythe', 2.6)];
  for (const h of reap) assert.ok(h > 12 && h < 40, `scythe ${reap.map((x) => x.toFixed(1))}`);
  assert.ok(swing('scythe', 2.2, { side: -1 }) < 3, 'the spine leads a counter-clockwise swing');
});

test('melee: light touches and slow sweeps do nothing', () => {
  for (const w of WEAPONS.filter((id) => PARTS[id].meta.tags.includes('melee'))) {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('hover', w), 0, 0);
    for (let i = 0; i < 60; i++) { a.input = { buttons: 0, aimX: 0, aimY: -1 }; sim.step(); }
    const d = new Mech(sim, 2, DUMMY, 2.4, 0);
    sim.events.length = 0;
    let total = 0;
    for (let i = 0; i < 240; i++) {
      const t = -1.6 + (2.2 * i) / 240;
      a.input = { buttons: 0, aimX: Math.cos(t), aimY: Math.sin(t) };
      sim.step();
      total += totalDamageTo(sim, 2);
    }
    assert.ok(total < 3, `${w} slow sweep did ${total.toFixed(1)}`);
  }
});

// Fire `weapon` at a dummy held in place `dist` away, keeping the attacker's energy topped up.
function shootPinned(weapon, dist, ticks, fire = () => true) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', weapon), 0, 0);
  const d = new Mech(sim, 2, DUMMY, dist, 0);
  d.maxHp = d.hp = 1e6;
  const hits = [];
  let first = -1;
  for (let i = 0; i < ticks; i++) {
    a.energy = a.maxEnergy;
    for (const [m, x] of [[a, 0], [d, dist]]) { m.core.body.setTransform(Vec2(x, 0), 0); m.core.body.setLinearVelocity(Vec2(0, 0)); }
    a.input = { buttons: fire(i) ? BTN.FIRE1 : 0, aimX: dist, aimY: 0 };
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) { hits.push(e.d); if (first < 0) first = i; }
    sim.events.length = 0;
  }
  return { hits, total: hits.reduce((s, x) => s + x, 0), first };
}

test('guns: the bolt gun does 45-55 dps when every bolt lands; shuriken hit for 14', () => {
  const bolt = shootPinned('boltgun', 10, 300);
  const dps = (bolt.total / (300 - bolt.first)) * 60;
  assert.ok(dps >= 45 && dps <= 55, `bolt gun ${dps.toFixed(1)} dps`);
  const stars = shootPinned('shuriken', 10, 120);
  assert.ok(stars.hits.length >= 4 && stars.hits.every((h) => h === 14), `shuriken ${stars.hits}`);
});

test('railgun: a full charge does 50-60 and kicks the shooter back; a tap fizzles', () => {
  const shot = (charge) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('hover', 'railgun'), 0, 0);
    const d = new Mech(sim, 2, DUMMY, 14, 0);
    d.maxHp = d.hp = 1e6;
    let dealt = 0;
    const fx = [];
    for (let i = 0; i < 200; i++) {
      a.input = { buttons: i >= 30 && i < 30 + charge ? BTN.FIRE1 : 0, aimX: 12, aimY: 0 };
      sim.step();
      for (const e of sim.events) if (e.pid === 1 && e.own) fx.push(e.t);
      dealt += totalDamageTo(sim, 2);
      if (i === 30 + Math.floor(charge / 2) && charge > 1) assert.ok(a.parts[1].charge() > 0 && a.parts[1].charge() <= 1);
    }
    return { dealt, recoil: -a.x, fx };
  };
  const full = shot(80), half = shot(30), tap = shot(5);
  assert.ok(full.dealt >= 50 && full.dealt <= 60, `full charge ${full.dealt.toFixed(1)}`);
  assert.ok(half.dealt > 15 && half.dealt < full.dealt, `half charge ${half.dealt.toFixed(1)}`);
  assert.ok(full.recoil > 4, `recoil moved the shooter ${full.recoil.toFixed(1)} m`);
  assert.equal(tap.dealt, 0);
  assert.ok(tap.fx.includes('fizzle') && full.fx.includes('charge') && full.fx.includes('shot'));
});

// ---- behaviour -----------------------------------------------------------------------------------------------

test('sticky: welds to the mech it hits and blows after its fuse for 30-55', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', 'sticky'), 0, 10);
  const d = new Mech(sim, 2, DUMMY, 6, 10);
  let stuckAt = -1, boomAt = -1, dealt = 0;
  for (let i = 0; i < 200; i++) {
    a.input = { buttons: i === 5 ? BTN.FIRE1 : 0, aimX: d.x - a.x, aimY: d.y - a.y - 0.4 };
    sim.step();
    for (const e of sim.events) {
      if (e.t === 'stick') { stuckAt = i; assert.equal(e.to, d.core.id); }
      if (e.t === 'boom') boomAt = i;
      if (e.t === 'hit' && e.pid === 2) dealt += e.d;
    }
    sim.events.length = 0;
    if (stuckAt >= 0 && boomAt < 0) {
      const bomb = [...sim.ents.values()].find((e) => e.kind.name === 'stickyBomb');
      assert.ok(bomb && Math.hypot(bomb.body.getPosition().x - d.x, bomb.body.getPosition().y - d.y) < 1, 'bomb rides on the target');
    }
  }
  assert.ok(stuckAt > 0, 'stuck');
  assert.ok(Math.abs((boomAt - 5) / 60 - STICKY_FUSE) < 0.1, `exploded ${boomAt}`);
  assert.ok(dealt >= 30 && dealt <= 55, `blast did ${dealt.toFixed(1)}`);
});

test('mines: at most three, arm after a second, then catch an enemy who comes close', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('walker', 'mines'), 0, 19);
  const mines = () => [...sim.ents.values()].filter((e) => e.kind.name === 'mine' || e.kind.name === 'mineArmed');
  for (let i = 0; i < 300; i++) {
    a.energy = a.maxEnergy;
    a.input = { buttons: i % 55 === 5 ? BTN.FIRE1 : 0, aimX: 0.3, aimY: 1 };
    sim.step();
    sim.events.length = 0;
    assert.ok(mines().length <= MINE_MAX);
  }
  assert.equal(mines().length, MINE_MAX);
  // The owner standing on its own mines sets nothing off.
  assert.ok(mines().every((m) => !m.gone));

  // An enemy that wanders over a fresh mine before it arms is safe; once armed, it goes off.
  const sim2 = new Sim({ map: range });
  const layer = new Mech(sim2, 1, lo('walker', 'mines'), -30, 19);
  for (let i = 0; i < 20; i++) { layer.input = { buttons: i === 5 ? BTN.FIRE1 : 0, aimX: 0.3, aimY: 1 }; sim2.step(); }
  const mine = [...sim2.ents.values()].find((e) => e.kind.name === 'mine');
  assert.ok(mine);
  const p = mine.body.getPosition();
  const enemy = new Mech(sim2, 2, DUMMY, p.x + 1.2, p.y - 0.8);
  let armedAt = -1, boomAt = -1, dealt = 0;
  for (let i = 20; i < 200; i++) {
    enemy.core.body.setLinearVelocity(Vec2(0, 0));
    if (i === 110) enemy.core.body.setTransform(Vec2(p.x + 6, p.y - 0.8), 0);   // step away...
    if (i === 140) enemy.core.body.setTransform(Vec2(p.x + 1.5, p.y - 0.8), 0); // ...and come back
    sim2.step();
    for (const e of sim2.events) {
      if (e.t === 'mineArm') armedAt = i;
      if (e.t === 'boom') boomAt = i;
      if (e.t === 'hit' && e.pid === 2) dealt += e.d;
    }
    sim2.events.length = 0;
  }
  // Armed a second after it was thrown, yet the enemy right beside it was not touched until... the mine armed.
  assert.ok(Math.abs((armedAt - 5) / 60 - MINE_ARM) < 0.05, `armed at ${armedAt}`);
  assert.ok(boomAt >= armedAt && boomAt <= armedAt + 1, `went off at ${boomAt}`);
  assert.ok(dealt > 20 && dealt <= 55, `mine did ${dealt.toFixed(1)}`);
});

test('mines can be shot, and a destroyed mine still explodes', () => {
  const sim = new Sim({ map: range });
  const layer = new Mech(sim, 1, lo('walker', 'mines'), 0, 19);
  for (let i = 0; i < 90; i++) { layer.input = { buttons: i === 5 ? BTN.FIRE1 : 0, aimX: 0.3, aimY: 1 }; sim.step(); }
  const mine = [...sim.ents.values()].find((e) => e.kind.name === 'mineArmed');
  assert.ok(mine);
  sim.events.length = 0;
  sim.damage(mine, 100, 2);
  assert.ok(mine.gone);
  assert.equal(sim.events.filter((e) => e.t === 'boom').length, 1);
});

test('grapple: hooks the ceiling, holds the rope, reels in on hold and lets go on a tap', () => {
  const room = { ...range, solids: [...range.solids, R(-80, -4, 80, 2)] };
  const sim = new Sim({ map: room });
  const a = new Mech(sim, 1, lo('walker', 'sword', 'none', 'grapple'), 0, 19);
  const g = a.module;
  const fx = [];
  const rope = () => Math.hypot(a.x - g.v[2], a.y - g.v[3]);   // anchor is map-local, which is world space
  let maxStretch = 0;
  for (let i = 0; i < 260; i++) {
    let b = 0;
    if (i === 10) b = BTN.ABILITY;
    if (i >= 60 && i < 130) b = BTN.ABILITY;
    if (i === 200) b = BTN.ABILITY;
    a.input = { buttons: b, aimX: 3, aimY: -10 };
    sim.step();
    for (const e of sim.events) fx.push(e.t);
    sim.events.length = 0;
    if (g.v[0] === 2 && i > 40) maxStretch = Math.max(maxStretch, rope() - g.v[4]);
    if (i === 55) {
      assert.equal(g.v[0], 2, 'attached');
      assert.equal(g.v[1], 0, 'to the map');
      assert.ok(Math.abs(g.v[3] - 2) < 0.3, 'on the ceiling');
      assert.ok(g.cooldown() === 1);
    }
    if (i === 130) assert.ok(rope() < 8, `reeled in to ${rope().toFixed(1)} m`);
  }
  assert.ok(maxStretch < 0.3, `rope stretched ${maxStretch.toFixed(2)} m`);
  assert.equal(g.v[0], 0, 'released');
  assert.ok(!g.rope && !g.marker);
  for (const t of ['grappleFire', 'grappleHit', 'grappleOff']) assert.ok(fx.includes(t), t);
  assert.ok(![...sim.ents.values()].some((e) => e.kind.name.startsWith('grapple') && e.kind.name !== 'grappleGun'));
});

test('grapple: a rope tied to another mech is predicted from the vars alone', () => {
  const { server, client, sm, cm } = predictionPair(lo('hover', 'none', 'none', 'grapple'), 30, 30);
  const enemy = new Mech(server, 2, DUMMY, 38, 30);
  const ghost = client.spawn('hoverCore', { id: enemy.core.id, x: 38, y: 30 });   // what the browser holds of it
  ghost.body.setGravityScale(0);
  for (let i = 0; i < 70; i++) {
    sm.input = cm.input = { buttons: i === 30 ? BTN.ABILITY : 0, aimX: 8, aimY: 0 };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
    // snapshots: the enemy and the vars come from the server
    const e = enemy.core.body;
    ghost.body.setTransform(e.getPosition(), e.getAngle()); ghost.body.setLinearVelocity(e.getLinearVelocity());
    if (i % 6 === 5) copyMech(sm, cm);
  }
  assert.equal(sm.module.v[0], 2);
  assert.equal(sm.module.v[1], enemy.core.id);
  assert.ok(cm.module.rope && cm.module.rope.getBodyB() === ghost.body, 'the browser tied the same rope');
  assert.ok(sm.module.rope.getBodyB() === enemy.core.body);
  // A tap lets go on both sides.
  for (let i = 0; i < 4; i++) {
    sm.input = cm.input = { buttons: i === 1 ? BTN.ABILITY : 0, aimX: 8, aimY: 0 };
    server.step(); client.step();
  }
  assert.equal(sm.module.v[0], 0);
  assert.equal(cm.module.v[0], 0);
  assert.ok(!cm.module.rope && !sm.module.rope);
});

test(`shuriken: ricochet off the map ${SHURIKEN_BOUNCES} times, then vanish`, () => {
  const room = { id: 'room', solids: [R(-20, 20, 20, 24), R(-20, -4, 20, 0), R(-24, -4, -20, 24), R(20, -4, 24, 24)], bounds: { x0: -20, y0: 0, x1: 20, y1: 20, killY: 40 } };
  const sim = new Sim({ map: room });
  const a = new Mech(sim, 1, lo('hover', 'shuriken'), 0, 10);
  let star = null, speedAfterBounce = 0;
  for (let i = 0; i < 300; i++) {
    a.input = { buttons: i === 20 ? BTN.FIRE1 : 0, aimX: 1, aimY: 0.7 };
    sim.step();
    sim.events.length = 0;
    const s = [...sim.ents.values()].find((e) => e.kind.name === 'shuriken');
    if (s) { star = s; if (s.data.bounces === 2) speedAfterBounce = s.body.getLinearVelocity().length(); }
  }
  assert.ok(star && star.gone);
  assert.equal(star.data.bounces, SHURIKEN_BOUNCES + 1);
  assert.ok(speedAfterBounce > 30, `kept its speed (${speedAfterBounce.toFixed(1)})`);
});

test('pulse turns projectiles round and makes them the pulser\'s', () => {
  const sim = new Sim({ map: range });
  const gunner = new Mech(sim, 1, lo('hover', 'boltgun'), 0, 0);
  const pulser = new Mech(sim, 2, lo('hover', 'none', 'none', 'pulse'), 6, 0);
  let hurtGunner = 0;
  for (let i = 0; i < 40; i++) {
    gunner.input = { buttons: i < 3 ? BTN.FIRE1 : 0, aimX: 6, aimY: 0 };
    pulser.input = { buttons: i === 3 ? BTN.ABILITY : 0, aimX: -1, aimY: 0 };
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 1 && e.by === 2) hurtGunner += e.d;
    sim.events.length = 0;
  }
  assert.ok(hurtGunner > 0, 'the reflected bolt hit the gunner');
  assert.equal(pulser.hp, pulser.maxHp);
});

test('ball: holding down in the air slams, and the rebound beats any jump', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('ball', 'sword', 'boltgun'), 0, 18.5);
  for (let i = 0; i < 60; i++) sim.step();
  const y0 = a.y;
  let top = y0, jumpTop = y0;
  for (let i = 0; i < 400; i++) {
    const vy = a.core.body.getLinearVelocity().y;
    a.input = { buttons: BTN.JUMP | (i > 30 && vy > 0 ? BTN.DOWN : 0), aimX: 0, aimY: -3 };
    sim.step();
    sim.events.length = 0;
    if (i < 30) jumpTop = Math.min(jumpTop, a.y);
    top = Math.min(top, a.y);
  }
  assert.ok(y0 - jumpTop > 3, `hop ${(y0 - jumpTop).toFixed(1)}`);
  assert.ok(y0 - top > 12, `slam rebound reached ${(y0 - top).toFixed(1)} m`);
});

test('walker: jumps about 5 m, double jumps higher, and wall-jumps up a shaft', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('walker', 'sword', 'boltgun', 'dash'), 0, 19);
  for (let i = 0; i < 30; i++) sim.step();
  const y0 = a.y;
  let single = y0, double = y0;
  for (let i = 0; i < 90; i++) { a.input = { buttons: i < 40 ? BTN.JUMP : 0, aimX: 1, aimY: 0 }; sim.step(); single = Math.min(single, a.y); }
  for (let i = 0; i < 120; i++) { a.input = { buttons: i < 40 || (i > 44 && i < 85) ? BTN.JUMP : 0, aimX: 1, aimY: 0 }; sim.step(); double = Math.min(double, a.y); }
  assert.ok(y0 - single > 4.5 && y0 - single < 6.5, `single ${(y0 - single).toFixed(1)}`);
  assert.ok(y0 - double > 8, `double ${(y0 - double).toFixed(1)}`);

  // A 3 m wide shaft, 30 m tall: kick from wall to wall to the top.
  const shaft = { id: 'shaft', solids: [R(-20, 20, 20, 24), R(-6, -20, -1.5, 20), R(1.5, -20, 6, 20)], bounds: { x0: -20, y0: -40, x1: 20, y1: 24, killY: 40 } };
  const s2 = new Sim({ map: shaft });
  const w = new Mech(s2, 1, lo('walker', 'sword', 'none', 'dash'), 0, 19);
  let best = w.y, side = 1;
  for (let i = 0; i < 600; i++) {
    if (i % 14 === 0) side = -side;
    w.input = { buttons: (side > 0 ? BTN.RIGHT : BTN.LEFT) | (i % 14 < 3 ? BTN.JUMP : 0), aimX: 0, aimY: -1 };
    s2.step();
    s2.events.length = 0;
    best = Math.min(best, w.y);
  }
  assert.ok(19 - best > 15, `climbed ${(19 - best).toFixed(1)} m`);
});

test('rover: drives, jet-hops and rights itself when knocked over', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('rover', 'greatsword', 'flail'), 0, 18.8);
  for (let i = 0; i < 30; i++) sim.step();
  const x0 = a.x;
  for (let i = 0; i < 120; i++) { a.input = { buttons: BTN.RIGHT, aimX: 1, aimY: -1 }; sim.step(); }
  assert.ok(a.x - x0 > 10, `drove ${(a.x - x0).toFixed(1)} m in 2 s`);
  // Flip it onto its back and leave it alone.
  for (const e of a.ents) e.body.setAngularVelocity(0);
  a.core.body.setTransform(Vec2(a.x, 18), Math.PI);
  for (let i = 0; i < 150; i++) { a.input = { buttons: 0, aimX: 1, aimY: -1 }; sim.step(); }
  assert.ok(Math.cos(a.core.body.getAngle()) > 0.8, 'back on its wheels');
  const y0 = a.y;
  let top = y0;
  for (let i = 0; i < 90; i++) { a.input = { buttons: i < 3 || (i > 20 && i < 23) ? BTN.JUMP : 0, aimX: 1, aimY: -1 }; sim.step(); top = Math.min(top, a.y); }
  assert.ok(y0 - top > 6, `double hop ${(y0 - top).toFixed(1)}`);
});

test('thruster: flies on energy and drops when the tank runs dry', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('thruster', 'sword'), 0, 19);
  for (let i = 0; i < 30; i++) sim.step();
  const y0 = a.y;
  let flamedOut = false;
  for (let i = 0; i < 400; i++) {
    a.input = { buttons: BTN.UP, aimX: 1, aimY: 0 };
    sim.step();
    if (sim.events.some((e) => e.t === 'flameout')) flamedOut = true;
    sim.events.length = 0;
    if (i === 60) assert.ok(y0 - a.y > 4, 'lifted off');
  }
  assert.ok(flamedOut);
  assert.ok(a.body.cooldown() >= 0 && a.body.cooldown() <= 1);
});

test('shield blocks bolts', () => {
  const sim = new Sim({ map: range });
  const gunner = new Mech(sim, 1, lo('hover', 'boltgun'), 0, 0);
  const target = new Mech(sim, 2, lo('hover', 'none', 'none', 'shield'), 8, 0);
  let dealt = 0;
  for (let i = 0; i < 200; i++) {
    gunner.energy = 100;
    gunner.input = { buttons: i > 60 ? BTN.FIRE1 : 0, aimX: target.x - gunner.x, aimY: target.y - gunner.y };
    target.input = { buttons: BTN.ABILITY, aimX: -1, aimY: 0 };
    for (const m of [gunner, target]) m.core.body.setLinearVelocity(Vec2(0, 0));
    sim.step();
    dealt += totalDamageTo(sim, 2);
  }
  assert.equal(dealt, 0);
});

test('cooldown() and charge() stay within 0..1', () => {
  const sim = new Sim({ map: range });
  const mechs = [];
  for (const [k, l] of soakLoadouts().entries()) mechs.push(new Mech(sim, k + 1, l, -60 + k * 6, 0));
  const input = inputScript(9);
  for (let i = 0; i < 300; i++) {
    for (const m of mechs) if (m.alive) m.input = input(i);
    sim.step();
    sim.events.length = 0;
    for (const m of mechs) for (const p of m.parts) {
      for (const f of ['cooldown', 'charge']) if (p[f]) { const x = p[f](); assert.ok(x >= 0 && x <= 1, `${p.meta.id}.${f}() = ${x}`); }
    }
  }
});
