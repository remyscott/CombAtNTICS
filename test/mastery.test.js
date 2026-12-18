// Kill-streak mastery skins (shared/cosmetics.js MASTERY, shared/masterylook.js): every weapon can be dressed in
// every tier, and what the top tier bolts on is drawable and modest.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve(spec, ctx, next) { return spec.startsWith('/shared/') ? next(pathToFileURL(path.join(root, spec)).href, ctx) : next(spec, ctx); } });

const { PARTS, normalizeLoadout } = await import('../shared/parts/index.js');
const { Sim } = await import('../shared/sim/sim.js');
const { Mech } = await import('../shared/sim/mech.js');
const { MAPS } = await import('../shared/maps.js');
const { masteryLook } = await import('../shared/masterylook.js');
const { MASTERY, MASTERY_RULES, masteryTier, masteryFinish, masteryWorn, cleanMastery } = await import('../shared/cosmetics.js');
const { bakePart, shapeBounds } = await import('../public/js/render/textures.js');

const WEAPONS = Object.values(PARTS).filter((P) => P.meta?.slot === 'weapon').map((P) => P.meta.id);
const kindsOf = (id) => {
  const mech = new Mech(new Sim({ map: Object.values(MAPS)[0] }), 1, normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [id, 'none'] }, 999), 0, 0);
  const ents = mech.ents.filter((e) => e.partSlot === 'weapon');
  for (const e of ents) assert.equal(e.partId, id, `${id}: its entities know which weapon built them`);
  return [...new Set(ents.map((e) => e.kind))];
};
const lookAt = (kind, tier) => {
  const finish = { metal: 'steel', detail: 'plate', rust: 0.3, ...kind.finish };
  return { shapes: masteryLook(kind, kind.look || kind.shapes, finish, masteryFinish(tier, 0x5ccaf0)), finish };
};
const convex = (pts) => {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + 2) % pts.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return sign !== 0;
};

test('the tiers: more kills in a life, in a ranked lobby, against enough different pilots', () => {
  assert.deepEqual(MASTERY.map((m) => m.kills), [5, 10, 25]);
  assert.equal(masteryTier(4, 4), 0);
  assert.equal(masteryTier(5, 3), 1);
  assert.equal(masteryTier(12, 3), 2);
  assert.equal(masteryTier(40, 9), 3);
  assert.equal(masteryTier(40, MASTERY_RULES.victims - 1), 0, 'one pilot farmed is no streak');
  assert.equal(masteryTier(40, 9, false), 0, 'unranked lobbies do not count');
});

test('what is worn: a tier per weapon, never above what was earned', () => {
  const isWeapon = (id) => WEAPONS.includes(id);
  assert.deepEqual(cleanMastery({ gun: { tier: 3, worn: 2 }, sword: { tier: 1, worn: 9 }, hover: { tier: 3, worn: 3 }, katana: { tier: 0, worn: 1 } }, isWeapon),
    { gun: { tier: 3, worn: 2 }, sword: { tier: 1, worn: 1 } });
  assert.equal(masteryWorn({ gun: { tier: 3, worn: 2 }, sword: { tier: 2, worn: 0 } }), 'gun:2');
  assert.equal(masteryWorn({}), null);
  assert.equal(masteryWorn(null), null);
});

test('every weapon can wear every tier: its kinds bake, stock and skinned', () => {
  assert.ok(WEAPONS.length > 30);
  const seen = new Set();
  for (const id of WEAPONS) {
    const kinds = kindsOf(id);
    assert.ok(kinds.length, `${id} is made of something`);
    for (const kind of kinds) {
      if (seen.has(kind.name)) continue;
      seen.add(kind.name);
      for (const tier of [0, 1, 2, 3]) {
        const { shapes, finish } = lookAt(kind, tier);
        const tex = bakePart(shapes, finish, 24);
        assert.ok(tex.w > 1 && tex.h > 1, `${kind.name} tier ${tier} bakes`);
        for (let i = 0; i < tex.diffuse.length; i++) assert.ok(Number.isFinite(tex.diffuse[i]), `${kind.name} tier ${tier}: a clean texture`);
      }
    }
  }
});

test('the top tier\'s fittings: convex, and no more than a hand outside the weapon', () => {
  const seen = new Set();
  for (const id of WEAPONS) for (const kind of kindsOf(id)) {
    if (seen.has(kind.name)) continue;
    seen.add(kind.name);
    const own = (kind.look || kind.shapes).filter((s) => !s.sensor), { shapes } = lookAt(kind, 3);
    const b = shapeBounds(own), added = shapes.slice((kind.look || kind.shapes).length);
    for (const s of added) {
      assert.equal(s.t, 'poly', `${kind.name}: fittings are polygons`);
      assert.ok(convex(s.pts), `${kind.name}: a convex fitting ${JSON.stringify(s.pts)}`);
      for (const [x, y] of s.pts) {
        const out = Math.max(b.minX - x, x - b.maxX, b.minY - y, y - b.maxY);
        assert.ok(out <= 0.45, `${kind.name}: a fitting ${out.toFixed(2)} m outside the weapon`);
      }
    }
    // The lower tiers add nothing to the silhouette.
    for (const tier of [1, 2]) assert.equal(lookAt(kind, tier).shapes.length, (kind.look || kind.shapes).length, `${kind.name} tier ${tier}: the weapon's own shapes`);
  }
});
