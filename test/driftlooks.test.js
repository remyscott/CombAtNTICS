// The looks of the Drift's biomes (shared/driftlooks.js): every biome has one, whole, and nothing in it names a
// material, a growth or a dressing the renderer does not have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BIOMES, LIQUIDS } from '../shared/drift.js';
import { DRIFT_LOOKS, driftLook, lookFinishes, forceLook, forcedLook } from '../shared/driftlooks.js';
import { METALS, GROWTH, DRESS, bakeTile, bakeDressTrim } from '../public/js/render/textures.js';

const colour = (c) => Number.isInteger(c) && c >= 0 && c <= 0xffffff;
const rgb = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
// The air a biome may name (public/js/render/driftfx.js AIR) and the far walls (render/backdrop.js SETS): both files
// import Phaser, so their tables are read from the source.
const keysOf = (file, name) => {
  const src = readFileSync(new URL(file, import.meta.url), 'utf8'), at = src.indexOf('const ' + name + ' = {');
  assert.ok(at >= 0, name + ' in ' + file);
  const body = src.slice(at, src.indexOf('\n};', at));
  return new Set([...body.matchAll(/(?:^|[{,]\s*|\n\s*)([a-z]\w*):\s*(?:\{|null)/g)].map((m) => m[1]));
};
const AIR = keysOf('../public/js/render/driftfx.js', 'AIR');
const SETS = keysOf('../public/js/render/backdrop.js', 'SETS');
const NEW_MATERIALS = ['rock', 'basalt', 'brick', 'tile', 'ice', 'crystal', 'fungus', 'sand', 'clay', 'corrugated', 'mesh', 'panel'];

test('every biome has a look, and every look is a biome', () => {
  const ids = BIOMES.map((b) => b.id);
  assert.equal(ids.length, 12);
  for (const id of ids) assert.ok(DRIFT_LOOKS[id], id + ' has a look');
  assert.deepEqual(Object.keys(DRIFT_LOOKS).sort(), [...ids].sort());
});

test('a look has every field', () => {
  for (const [id, l] of Object.entries(DRIFT_LOOKS)) {
    for (const k of ['rock', 'frame', 'deck', 'steel', 'bridge']) assert.ok(l[k]?.finish, `${id}.${k}.finish`);
    for (const k of ['ice', 'soft', 'grate', 'bounce', 'scaffold']) assert.ok(l.cells?.[k]?.finish, `${id}.cells.${k}.finish`);
    assert.equal(l.cells.ice.friction, 0.2, id + ': ice is slick');
    assert.ok(colour(l.liquid.color), id + ' liquid colour');
    assert.ok(l.liquid.glow >= 0 && l.liquid.glow <= 1, id + ' liquid glow');
    assert.ok(Array.isArray(l.lamps) && l.lamps.length >= 1 && l.lamps.every(colour), id + ' lamps');
    assert.ok(colour(l.lampWarm), id + ' lampWarm');
    assert.ok(colour(l.grade.tint) && l.grade.amount >= 0 && l.grade.amount <= 0.35, id + ' grade');
    assert.ok(Array.isArray(l.air) && l.air.length >= 1 && l.air.length <= 3, id + ' air');
    for (const a of l.air) assert.ok(AIR.has(a), `${id}: air "${a}" is one the arena makes`);
    assert.ok(SETS.has(l.backdrop), `${id}: backdrop "${l.backdrop}" is one of the far walls`);
    assert.ok(colour(l.scour.color), id + ' scour colour');
  }
});

test('every finish names things the renderer has', () => {
  for (const [id, l] of Object.entries(DRIFT_LOOKS)) {
    for (const [where, f] of lookFinishes(l)) {
      const at = `${id}.${where}`;
      assert.ok(METALS[f.metal], `${at}: material "${f.metal}"`);
      assert.equal(typeof f.rust, 'number', at + ': rust is given (the arena would lay it over a rusty plate otherwise)');
      for (const k of ['rust', 'moss']) if (f[k] != null) assert.ok(f[k] >= 0 && f[k] <= 1, `${at}: ${k}`);
      if (f.tint != null) assert.ok(colour(f.tint), at + ': tint');
      if (f.grow != null) assert.ok(GROWTH[f.grow], `${at}: growth "${f.grow}"`);
      if (f.grow && f.grow !== 'moss') assert.ok(f.moss > 0, at + ': a growth with nothing of it');
      if (f.top != null) assert.ok(DRESS[f.top], `${at}: top "${f.top}"`);
      if (f.under != null) assert.ok(DRESS[f.under], `${at}: under "${f.under}"`);
      assert.equal(f.detail, undefined, at + ': tiled, so a square can be built on its own');
    }
  }
});

test('the frame is the rock on another seed', () => {
  for (const [id, l] of Object.entries(DRIFT_LOOKS)) {
    const { seed, ...rest } = l.frame.finish;
    assert.deepEqual(rest, l.rock.finish, id);
    assert.ok(seed, id);
  }
});

test('a palette is two or three colours and an accent, and the big surfaces keep to it', () => {
  for (const [id, l] of Object.entries(DRIFT_LOOKS)) {
    const { core, accent } = l.palette;
    assert.ok(core.length >= 2 && core.length <= 3 && core.every(colour), id + ' core');
    assert.ok(colour(accent) && !core.includes(accent), id + ' accent');
    for (const k of ['rock', 'frame', 'deck', 'steel', 'bridge']) {
      const t = l[k].finish.tint;
      if (t != null) assert.ok(core.includes(t), `${id}.${k}: tint ${t.toString(16)} is a core colour`);
    }
  }
});

test('the Scour is a hot colour everywhere', () => {
  for (const [id, l] of Object.entries(DRIFT_LOOKS)) {
    const [r, g, b] = rgb(l.scour.color);
    assert.ok(r >= 0xf0 && r > g && g >= b * 0.5 && b < 0x80, id + ': ' + l.scour.color.toString(16));
  }
});

test('biomes are different places: no two share rock, backdrop and grade', () => {
  const seen = new Map();
  for (const [id, l] of Object.entries(DRIFT_LOOKS)) {
    const key = JSON.stringify([l.rock.finish, l.backdrop]);
    assert.ok(!seen.has(key), `${id} looks like ${seen.get(key)}`);
    seen.set(key, id);
  }
  assert.equal(new Set(Object.values(DRIFT_LOOKS).map((l) => l.backdrop)).size, 12, 'a far wall each');
  assert.ok(new Set(Object.values(DRIFT_LOOKS).map((l) => l.rock.finish.metal)).size >= 7, 'many kinds of ground');
});

test('driftLook falls back to mossrock, and can be forced for looking a biome over', () => {
  assert.equal(driftLook('nope'), DRIFT_LOOKS.mossrock);
  assert.equal(driftLook('geode'), DRIFT_LOOKS.geode);
  assert.equal(forceLook('coldstore'), 'coldstore');
  assert.equal(driftLook('geode'), DRIFT_LOOKS.coldstore);
  assert.equal(forceLook('nope'), null);
  assert.equal(forcedLook(), null);
  assert.equal(driftLook('geode'), DRIFT_LOOKS.geode);
});

test('the liquids the strip can hold are ones the arena draws', () => {
  const src = readFileSync(new URL('../public/js/render/driftfx.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('const LIQUIDS = {'), src.indexOf('\n};', src.indexOf('const LIQUIDS = {')));
  for (const kind of LIQUIDS) assert.ok(new RegExp('\\n\\s*' + kind + ':').test(body), kind);
});

test('the new materials exist and bake to whole, opaque tiles (mesh apart: its gaps are seen through)', () => {
  for (const name of NEW_MATERIALS) {
    assert.ok(METALS[name], name);
    const t = bakeTile({ metal: name, rust: 0.3, seed: 5 }, 48, 12);
    assert.equal(t.diffuse.length, 48 * 48 * 4);
    let minA = 255, sum = 0;
    for (let i = 0; i < t.diffuse.length; i += 4) { minA = Math.min(minA, t.diffuse[i + 3]); sum += t.diffuse[i] + t.diffuse[i + 1] + t.diffuse[i + 2]; assert.ok(!Number.isNaN(t.normal[i])); }
    assert.ok(sum > 0, name + ' is not black');
    if (name === 'mesh') assert.ok(minA < 255, 'mesh has gaps'); else assert.equal(minA, 255, name + ' is opaque');
  }
});

test('every dressing bakes a strip', () => {
  for (const kind of Object.keys(DRESS)) {
    const t = bakeDressTrim(kind, 32, 3);
    assert.ok(t.w > 0 && t.h > 0 && t.diffuse.length === t.w * t.h * 4, kind);
    let any = 0;
    for (let i = 3; i < t.diffuse.length; i += 4) any += t.diffuse[i];
    assert.ok(any > 0, kind + ' draws something');
  }
});
