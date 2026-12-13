// Builds (shared/builds.js): named sets of loadouts, one per level. Reading old single loadouts, cleaning and
// validating what a client sends, inheritance between levels, and the edits the hangar makes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOADOUT, START_POINTS, MAX_POINTS, normalizeLoadout, loadoutCost } from '../shared/parts/index.js';
import {
  BUILDS_VERSION, MAX_BUILDS, NAME_MAX, BUILDS_MAX_BYTES, BuildsError,
  isBuildsDoc, looksLikeLoadout, cleanName, blankBuilds, cleanBuilds, validateBuilds, levelsOf, presetAt, activeBuild,
  playLoadout, withPreset, carryTargets, carryUp, addBuild, duplicateBuild, deleteBuild, renameBuild, selectBuild, canAdd, saveAsBuild,
} from '../shared/builds.js';

const BIG = { body: 'walker', material: 'steel', modules: ['dash', 'shield'], weapons: ['gun', 'sword'], size: 1, reactor: 'plutonium', battery: 'capacitor', mods: {}, config: {} };
const doc = (levels, extra = {}) => ({ v: 2, active: 0, builds: [{ name: 'Main', levels }], ...extra });

test('an old single loadout reads as a one-build document at the start level', () => {
  assert.ok(looksLikeLoadout(DEFAULT_LOADOUT) && !looksLikeLoadout(blankBuilds()) && !looksLikeLoadout(null) && !looksLikeLoadout([1]));
  const old = { body: 'hover', weapons: ['sword', 'none'], modules: ['dash'] };
  const d = cleanBuilds(old);
  assert.ok(isBuildsDoc(d));
  assert.equal(d.v, BUILDS_VERSION);
  assert.deepEqual(levelsOf(d.builds[0]), [START_POINTS]);
  assert.deepEqual(d.builds[0].levels[START_POINTS], normalizeLoadout(old, START_POINTS));
  // Its JSON text too, and at a lobby's own start level.
  assert.deepEqual(cleanBuilds(JSON.stringify(old)), d);
  assert.deepEqual(levelsOf(cleanBuilds(old, { start: 8 }).builds[0]), [8]);
  // The account test's odd old values: a bare { core } still counts as a loadout; junk does not.
  assert.ok(isBuildsDoc(cleanBuilds({ core: 'titanium' })));
  for (const junk of [null, undefined, 'nope', '{bad json', 42, [], { parts: ['x'] }, { v: 1, builds: [] }, { v: 2, builds: [] }]) assert.equal(cleanBuilds(junk), null, `${JSON.stringify(junk)}`);
});

test('cleaning keeps what is valid: names, levels, loadouts normalized at their level, at most six builds', () => {
  const raw = {
    v: 2, active: 9,
    builds: [
      { name: '  Brawler\n  one ', levels: { 2: BIG, 7: BIG, '-1': BIG, 99: BIG, x: BIG, 3: 'nope', '04': BIG } },
      'not a build',
      ...Array.from({ length: 8 }, (_, i) => ({ name: `B${i}`, levels: {} })),
    ],
  };
  const d = cleanBuilds(raw);
  assert.equal(d.builds.length, MAX_BUILDS);
  assert.equal(d.active, 0, 'an active index out of range falls back to the first');
  assert.equal(d.builds[0].name, 'Brawler one');
  assert.deepEqual(levelsOf(d.builds[0]), [2, 7], 'levels out of range, not integers, or holding no loadout are dropped');
  for (const n of [2, 7]) {
    assert.deepEqual(d.builds[0].levels[n], normalizeLoadout(BIG, n));
    assert.ok(loadoutCost(d.builds[0].levels[n]) <= n, `level ${n} spends at most ${n}`);
  }
  assert.equal(cleanName('x'.repeat(40)).length, NAME_MAX);
  assert.equal(cleanName('   ', 'Fallback'), 'Fallback');
  assert.equal(cleanName(7), 'Build');
});

test('validation refuses what is too big or not a document, then cleans the rest', () => {
  const ok = validateBuilds(doc({ 3: BIG }));
  assert.deepEqual(ok.builds[0].levels[3], normalizeLoadout(BIG, 3));
  const refuse = (raw, re) => assert.throws(() => validateBuilds(raw), (e) => e instanceof BuildsError && re.test(e.message));
  refuse(DEFAULT_LOADOUT, /version 2/);
  refuse(null, /version 2/);
  refuse({ v: 2, active: 0, builds: [] }, /at least one/);
  refuse({ v: 2, active: 0, builds: Array.from({ length: MAX_BUILDS + 1 }, (_, i) => ({ name: `B${i}`, levels: {} })) }, /At most 6/);
  refuse({ v: 2, active: 0, builds: [{ name: 'x'.repeat(NAME_MAX + 1), levels: {} }] }, /names/);
  refuse({ v: 2, active: 0, builds: [{ name: 5, levels: {} }] }, /names/);
  refuse({ v: 2, active: 0, builds: [{ name: 'A', levels: [] }] }, /levels/);
  refuse(doc({ 41: BIG }), /Levels go/);
  refuse(doc({ 2: 'x' }), /loadout/);
  refuse({ v: 2, active: 0, builds: [{ name: 'A', levels: {}, junk: 'x'.repeat(BUILDS_MAX_BYTES) }] }, /too large/);
  // Six builds with a loadout at every level of a run fit well inside the limit.
  const full = { v: 2, active: 0, builds: Array.from({ length: MAX_BUILDS }, (_, i) => ({ name: `Build ${i + 1}`, levels: Object.fromEntries(Array.from({ length: MAX_POINTS - START_POINTS + 1 }, (_, j) => [START_POINTS + j, normalizeLoadout(BIG, START_POINTS + j)])) })) };
  assert.ok(new TextEncoder().encode(JSON.stringify(full)).length < BUILDS_MAX_BYTES * 0.8);
  assert.equal(validateBuilds(full).builds.length, MAX_BUILDS);
});

test('a level with no loadout of its own inherits the nearest lower one; below everything, the lowest above', () => {
  const b = cleanBuilds(doc({ 3: BIG, 8: { ...BIG, weapons: ['plasma', 'none'] } })).builds[0];
  const at = (n) => presetAt(b, n);
  assert.deepEqual(at(3), { loadout: normalizeLoadout(BIG, 3), from: 3, own: true });
  // 4..7 fly level 3's (it fits, a lower level spends fewer points): normalizing at the higher level changes nothing.
  for (const n of [4, 5, 7]) { assert.equal(at(n).from, 3); assert.equal(at(n).own, false); assert.deepEqual(at(n).loadout, normalizeLoadout(b.levels[3], n)); }
  assert.equal(at(8).own, true);
  for (const n of [9, 15]) assert.equal(at(n).from, 8);
  // Below the lowest: that one, stepped down to fit.
  assert.equal(at(2).from, 3);
  assert.ok(loadoutCost(at(2).loadout) <= 2);
  // Nothing at all: the default loadout.
  assert.deepEqual(presetAt({ name: 'X', levels: {} }, 5), { loadout: normalizeLoadout(DEFAULT_LOADOUT, 5), from: null, own: false });
  // The active build's.
  const d = { v: 2, active: 1, builds: [{ name: 'A', levels: {} }, b] };
  assert.equal(activeBuild(d), b);
  assert.deepEqual(playLoadout(d, 6), at(6).loadout);
});

test('editing a level makes it its own; carry up gives the inheriting levels above a copy, up to the next own one', () => {
  let d = cleanBuilds(doc({ 2: DEFAULT_LOADOUT, 9: BIG }));
  d = withPreset(d, 0, 5, BIG);
  assert.deepEqual(levelsOf(d.builds[0]), [2, 5, 9]);
  assert.ok(loadoutCost(d.builds[0].levels[5]) <= 5, 'kept normalized at its level');
  assert.equal(presetAt(d.builds[0], 6).from, 5, 'the levels above now inherit the new one');
  assert.deepEqual(carryTargets(d.builds[0], 5, 15), [6, 7, 8]);
  assert.deepEqual(carryTargets(d.builds[0], 9, 12), [10, 11, 12]);
  const before = JSON.stringify(d);
  const up = carryUp(d, 0, 5, 15);
  assert.equal(JSON.stringify(d), before, 'the document given is not changed');
  assert.deepEqual(levelsOf(up.builds[0]), [2, 5, 6, 7, 8, 9]);
  for (const n of [6, 7, 8]) assert.deepEqual(up.builds[0].levels[n], normalizeLoadout(d.builds[0].levels[5], n));
  // Carried up, a later change to level 5 stays at level 5.
  const later = withPreset(up, 0, 5, DEFAULT_LOADOUT);
  assert.deepEqual(presetAt(later.builds[0], 7).loadout, up.builds[0].levels[7]);
});

test('builds: add, duplicate, rename, delete, select; never more than six, never none', () => {
  let d = blankBuilds();
  assert.equal(d.builds[0].name, 'Build 1');
  d = addBuild(d, 2);
  assert.equal(d.builds.length, 2);
  assert.equal(d.active, 1);
  assert.equal(d.builds[1].name, 'Build 2');
  assert.deepEqual(d.builds[1].levels, { 2: normalizeLoadout(DEFAULT_LOADOUT, 2) });
  d = withPreset(d, 1, 4, BIG);
  d = duplicateBuild(d, 1);
  assert.equal(d.active, 2);
  assert.equal(d.builds[2].name, 'Build 2 2');
  assert.deepEqual(d.builds[2].levels, d.builds[1].levels);
  assert.notEqual(d.builds[2].levels, d.builds[1].levels, 'a copy, not the same object');
  d = renameBuild(d, 2, '  Sniper  ');
  assert.equal(d.builds[2].name, 'Sniper');
  assert.equal(renameBuild(d, 0, 'sniper').builds[0].name, 'sniper 2', 'two builds never share a name');
  assert.equal(renameBuild(d, 2, '').builds[2].name, 'Sniper', 'an empty name keeps the old one');
  while (canAdd(d)) d = addBuild(d);
  assert.equal(d.builds.length, MAX_BUILDS);
  assert.equal(addBuild(d), d);
  assert.equal(duplicateBuild(d, 0), d);
  // Deleting: the active one stays active (or its neighbour takes over).
  d = selectBuild(d, 4);
  const name = d.builds[4].name;
  d = deleteBuild(d, 1);
  assert.equal(d.builds[d.active].name, name);
  d = deleteBuild(d, d.active);
  assert.ok(d.active < d.builds.length);
  while (d.builds.length > 1) d = deleteBuild(d, 0);
  assert.equal(deleteBuild(d, 0), d, 'the last build stays');
  assert.equal(selectBuild(d, 7), d);
  assert.ok(validateBuilds(d));
});

test('saveAsBuild keeps unsaved loadouts as a new build without changing the one in use', () => {
  const d = blankBuilds(DEFAULT_LOADOUT, 2);
  const tried = { body: 'rover' };
  const next = saveAsBuild(d, { levels: { 2: DEFAULT_LOADOUT, 4: { ...DEFAULT_LOADOUT, ...tried } } });
  assert.equal(next.builds.length, 2);
  assert.equal(next.active, 0);
  assert.equal(next.builds[1].name, 'Build 2');
  assert.deepEqual(Object.keys(next.builds[1].levels), ['2', '4']);
  assert.equal(saveAsBuild(d, { levels: {} }), d);
  let full = d;
  while (canAdd(full)) full = addBuild(full);
  assert.equal(saveAsBuild(full, { levels: { 2: DEFAULT_LOADOUT } }), full);
});
