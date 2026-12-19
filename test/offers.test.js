// The mods on offer (shared/parts/offers.js): a list of its own for every part. Each id has a definition in that very
// part, the hangar shows exactly that list, and anything defined but not listed is parked: no build can fit it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, PARTS, OFFERS, offersOf, normalizeLoadout, rootOf } from '../shared/parts/index.js';

const entries = [...CATALOG.bodies, ...CATALOG.modules, ...CATALOG.weapons];

test('every part has a list, every list a part', () => {
  for (const e of entries) assert.ok(OFFERS[e.id]?.length, `${e.id} offers no mods`);
  for (const id of Object.keys(OFFERS)) assert.ok(PARTS[id], `${id} is listed but is no part`);
});

test('every mod on offer is defined in its part, named, priced and described', () => {
  for (const [id, ids] of Object.entries(OFFERS)) {
    assert.equal(new Set(ids).size, ids.length, `${id}: a mod twice`);
    for (const mod of ids) {
      const d = PARTS[id].meta.mods?.find((m) => m.id === mod);
      assert.ok(d, `${id} offers ${mod} but does not define it`);
      assert.ok(d.name && d.desc && (d.cost === 1 || d.cost === 2), `${id}: ${mod}`);
      assert.ok(!/undefined|NaN/.test(d.desc), `${id}: ${mod}: ${d.desc}`);
    }
    const defs = PARTS[id].meta.mods || [];
    assert.equal(new Set(defs.map((m) => m.id)).size, defs.length, `${id}: a mod defined twice`);
  }
});

test('the hangar shows the list, in its order, and a build fits that and nothing else', () => {
  for (const e of entries) {
    const part = PARTS[e.id], slot = part.meta.slot;
    assert.deepEqual(e.mods.map((m) => m.id), OFFERS[e.id], e.id);
    const key = slot === 'body' ? 'body' : slot === 'weapon' ? 'weapon0' : rootOf(e.id);
    const all = (part.meta.mods || []).map((m) => m.id);
    const l = normalizeLoadout({ body: slot === 'body' ? e.id : 'hover', material: 'steel', modules: slot === 'module' ? [e.id] : [], weapons: [slot === 'weapon' ? e.id : 'sword', 'none'], mods: { [key]: all } }, 99);
    const want = [];
    for (const d of offersOf(part.meta)) if (!want.some((o) => d.excludes?.includes(o.id) || o.excludes?.includes(d.id))) want.push(d);
    assert.deepEqual(l.mods[key], want.map((m) => m.id), e.id);
  }
});
