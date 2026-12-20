// A bigger frame fires bigger shots, in proportion (Part.shoot): rounds `scale` times the size of the standard one
// and `scale` times the mass, hitting `scale` times as hard; HE bursts and energy bolts grow with them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { sizeScale } from '../shared/upgrades.js';
import { HE_BLAST } from '../shared/parts/weapons/guns.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const map = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -60, x1: 80, y1: 24, killY: 40 } };
const build = (weapon, size) => normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [weapon, 'none'], size, points: 99 });
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });

function shooter(weapon, size) {
  const sim = new Sim({ map, authoritative: true });
  const m = new Mech(sim, 1, build(weapon, size), -10, 0);
  const part = m.parts.find((p) => p.meta.id === weapon);
  return { sim, m, part };
}

test('a round is scale times the size and scale times the mass', () => {
  const a = shooter('gun', 0), b = shooter('gun', 2), k = sizeScale(2);
  assert.ok(Math.abs(b.m.scale - k) < 1e-9, `the size-2 frame is ${k} times the size`);
  const ra = a.part.shoot('bullet', { x: 0, y: -10, angle: 0, vx: 0, vy: 0 });
  const rb = b.part.shoot('bullet', { x: 0, y: -10, angle: 0, vx: 0, vy: 0 });
  assert.ok(Math.abs(rb.scale - k) < 0.01, `round scale ${rb.scale}`);
  const mk = rb.body.getMass() / ra.body.getMass();
  assert.ok(Math.abs(mk - k) < 0.03 * k, `mass ratio ${mk}, want ${k}`);
});

// Fire one bullet square into a dummy and add up what it dealt.
function hit(size) {
  const { sim, part } = shooter('gun', size);
  const target = new Mech(sim, 2, DUMMY, 6, 0);
  target.hp = 1e9;
  const c = target.core.body.getWorldCenter();
  sim.events.length = 0;
  part.shoot('bullet', { x: c.x - 3, y: c.y, angle: 0, vx: 60, vy: 0 });
  let d = 0;
  for (let i = 0; i < 30; i++) {
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) d += e.d;
    sim.events.length = 0;
  }
  return d;
}

test('a round from a bigger frame hits about scale times as hard', () => {
  const k = sizeScale(2), d0 = hit(0), d2 = hit(2);
  assert.ok(d0 > 1, `standard round dealt ${d0}`);
  const r = d2 / d0;
  assert.ok(r > k * 0.85 && r < k * 1.15, `damage ratio ${r.toFixed(2)}, want about ${k}`);
});

test('an HE shell bursts scale times as wide and as hard', () => {
  const { sim, part } = shooter('gun', 2), k = sizeScale(2);   // any gun's shoot() will do
  const shell = part.shoot('heShell', { x: 0, y: -10, angle: 0, vx: 0, vy: 0 });
  sim.events.length = 0;
  shell.kind.hit(sim, shell, null, { x: 0, y: -10 });
  const boom = sim.events.find((e) => e.t === 'boom');
  assert.ok(boom, 'it burst');
  assert.ok(Math.abs(boom.r - HE_BLAST[0] * k) < 0.1, `radius ${boom.r}`);
});

// A beam's ray hits as much harder on a bigger frame as a round does, for the same draw (Beam.touch).
function burn(weapon, size, ticks = 60) {
  const { sim, m } = shooter(weapon, size);
  const target = new Mech(sim, 2, DUMMY, -6.6, 0);   // 3.4 m off: inside even the Cutting Torch's reach
  target.hp = 1e9;
  const c = target.core.body.getWorldCenter(), p = m.core.body.getWorldCenter();
  let d = 0;
  for (let i = 0; i < ticks; i++) {
    m.energy = m.maxEnergy;   // the battery kept full: the same power level on both frames
    m.input = { buttons: 16, aimX: c.x - p.x, aimY: c.y - p.y };   // fire 1
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) d += e.d;
    sim.events.length = 0;
  }
  return d;
}

test('a beam from a bigger frame burns scale times as hard', () => {
  const k = sizeScale(2);
  for (const w of ['beam', 'beamTorch', 'beamAnnihilator']) {
    const d0 = burn(w, 0), d2 = burn(w, 2);
    assert.ok(d0 > 1, `${w}: standard frame dealt ${d0}`);
    const r = d2 / d0;
    assert.ok(r > k * 0.9 && r < k * 1.1, `${w}: damage ratio ${r.toFixed(2)}, want about ${k}`);
  }
});

test('a pulse from a bigger frame bursts scale times as wide where it lands', () => {
  const r = (size) => {
    const { sim, m, part } = shooter('pulse', size);
    new Mech(sim, 2, DUMMY, 0, 0).hp = 1e9;
    part.fire(2, 0);
    return sim.events.find((e) => e.t === 'boom')?.r;
  };
  const r0 = r(0), r2 = r(2);
  assert.ok(r0 > 0 && Math.abs(r2 / r0 - sizeScale(2)) < 0.02, `radius ${r0} -> ${r2}`);
});
