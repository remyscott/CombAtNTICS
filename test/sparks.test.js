import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { foundry } from '../shared/maps.js';
import { sec } from '../shared/constants.js';

// Every hit throws sparks whose sizes add up to the damage it did, each living 0.5 s divided by its size.
test('sparks: total size equals the damage, life is 1/size', () => {
  for (const dmg of [1, 7, 37, 150]) {
    const sim = new Sim({ map: foundry });
    sim._sparkQueue.push([60, 20, dmg]);
    sim._sparks();
    const sparks = sim.spawned.filter((e) => e.kind.name === 'spark');
    assert.equal(sparks.reduce((n, e) => n + e.scale, 0), dmg, `damage ${dmg}`);
    for (const e of sparks) assert.equal(e.ttl, Math.max(3, Math.round(sec(0.5) / e.scale)));
    assert.ok(sparks.every((e) => e.scale <= 120));
  }
});
