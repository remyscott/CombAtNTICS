// A destroyed mech leaves its pieces behind as loose, rusted props.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout, CATALOG } from '../shared/parts/index.js';
import { KIND_LIST } from '../shared/kinds.js';
import { WRECK_MAX } from '../shared/wrecks.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };

test('every part kind has a wreck kind: a breakable prop with nothing sharp on it', () => {
  for (const k of KIND_LIST.filter((k) => k.cat === 'part' && k.mask !== 0 && k.shapes.some((s) => !s.sensor) && !k.sensor)) {
    const w = KIND_LIST.find((x) => x.wreck === k.name);
    assert.ok(w, `${k.name} has a wreck`);
    assert.equal(w.cat, 'prop'); assert.ok(w.hp > 0 && w.ttl > 0);
    assert.ok(w.shapes.every((s) => !s.dmg && !s.flat && !s.sensor), `${k.name}: blunt`);
  }
});

test('a killed mech of every body leaves one wreck per piece, apart and moving', () => {
  for (const body of CATALOG.bodies.map((b) => b.id)) {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, normalizeLoadout({ body, material: 'steel', modules: [], weapons: ['sword', 'gun'] }), 0, 10);
    const pieces = mech.ents.filter((e) => e.kind.cat === 'part').length;
    sim.step();
    sim.killMech(mech, 0, 'command');
    const wrecks = [...sim.ents.values()].filter((e) => e.kind.wreck);
    assert.ok(wrecks.length >= pieces - 2 && wrecks.length > 0, `${body}: ${wrecks.length} wrecks of ${pieces} pieces`);
    assert.ok(wrecks.every((w) => !w.mech && !w.owner && !w.body.getJointList()), `${body}: loose`);
    assert.ok(wrecks.some((w) => w.body.getLinearVelocity().length() > 2), `${body}: thrown apart`);
    for (let i = 0; i < 120; i++) sim.step();   // and they settle without trouble
    assert.ok([...sim.ents.values()].some((e) => e.kind.wreck));
  }
});

test('wrecks are capped: the oldest are cleared', () => {
  const sim = new Sim({ map: range });
  for (let i = 0; i < 40; i++) {
    const m = new Mech(sim, i + 1, normalizeLoadout({ body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'gun'] }), -60 + i * 3, 10);
    sim.killMech(m, 0, 'command');
  }
  sim.step();
  assert.ok([...sim.ents.values()].filter((e) => e.kind.wreck).length <= WRECK_MAX);
});
