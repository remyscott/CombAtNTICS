// Drawing the Drift's ground as it is dug (public/js/render/driftfx.js): a dig lays again only the chunks of rock it
// reached, and what that leaves drawn is exactly what laying the whole window afresh on the dug map draws. The
// renderer imports Phaser, which cannot load here, so Phaser (and the two render modules that need a browser at load)
// are stood in for by stubs that do nothing; the terrain is laid into plain quad lists and compared quad by quad.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const root = new URL('../', import.meta.url).href;
const stub = (src) => 'data:text/javascript,' + encodeURIComponent(src);
const PHASER = stub(`
  const U = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : U), apply: () => U, construct: () => U });
  const K = function () {};
  export default { Class: function (d) { const f = d.initialize || function () {}; Object.assign(f.prototype, d); return f; },
    GameObjects: { GameObject: K, Components: { TransformMatrix: K, BlendMode: {}, Depth: {}, Visible: {} } }, Math: { Vector2: K }, BlendModes: {}, U };`);
const PIPELINE = stub(`export const HANDLER_NAME = 'x', installMetalNodes = () => {}, createPostController = () => {};`);
const METAL = stub(`export const PPM = 32, TEX_PPM = 64;`);
register(stub(`
  export async function resolve(spec, ctx, next) {
    if (spec === 'phaser') return { url: ${JSON.stringify(PHASER)}, shortCircuit: true };
    if (spec === './pipeline.js') return { url: ${JSON.stringify(PIPELINE)}, shortCircuit: true };
    if (spec === './metal.js' && ctx.parentURL?.includes('/render/')) return { url: ${JSON.stringify(METAL)}, shortCircuit: true };
    if (spec.startsWith('/shared/')) return { url: ${JSON.stringify(root)} + spec.slice(1), shortCircuit: true };
    if (spec.startsWith('/js/')) return { url: ${JSON.stringify(root + 'public/')} + spec.slice(1), shortCircuit: true };
    return next(spec, ctx);
  }`));
globalThis.document ??= { hidden: true };
globalThis.matchMedia ??= () => ({ matches: false });

const { default: Phaser } = await import('phaser');
const { createDriftFx } = await import('../public/js/render/driftfx.js');
const { buildTerrain } = await import('../public/js/render/terrain.js');
const { QuadList, MetalQuads } = await import('../public/js/render/quads.js');
const { bakeBreakTrim, bakeChip } = await import('../public/js/render/textures.js');
const { MAPS } = await import('../shared/maps.js');
const { SQ, LIVE } = await import('../shared/driftmap.js');
const { quantDig } = await import('../shared/terrain/index.js');

const DEPTH = { terrain: 0, prop: 10, part: 20, core: 30, proj: 40, glow: 50, fx: 60, label: 70 };
// A driftfx over a stand-in scene and renderer: every frame a key of its own, every square's layer kept to look at.
function drawn(map, at) {
  const U = Phaser.U, wv = { x: at[0] * 32 - 750, y: at[1] * 32 - 425, width: 1500, height: 850 };
  Object.assign(wv, { centerX: wv.x + 750, centerY: wv.y + 425, right: wv.x + 1500, bottom: wv.y + 850 });
  const scene = { add: U, cameras: { main: { worldView: wv, zoom: 1 } }, game: { __res: 1 }, input: U, textures: U, sys: U, lights: U };
  const frames = new Map(), frame = (key) => { let f = frames.get(key); if (!f) frames.set(key, f = { key, u0: 0, v0: 0, u1: 1, v1: 1, heightPx: 13, edgePx: 1.5 }); return f; };
  const layers = [], sets = { n: 0 };
  const metal = {
    ppm: 32, texPPM: 64, scene,
    store: { frame, texture: () => ({ width: 1, height: 1, scale: 1, originX: 0, originY: 0, entry: frame('tex') }), frames, textures: new Map(), frameJob: () => null },
    terrainGroup(calls) { const l = new QuadList(); for (const c of calls) buildTerrain(metal, c.polys, c.finish, { ...c.opts, layer: l }); return { object: l, setVisible() {}, destroy() {} }; },
    terrainLayer() { const o = new MetalQuads(scene); layers.push(o); return { object: o, set(lists) { sets.n++; o.setQuads(lists); }, setVisible() {}, destroy() { o.dead = true; } }; },
    terrain: () => { const h = { object: {}, setDepth: () => h, setVisible: () => h, destroy() {} }; return h; },
    glow: () => U, setBackdropFollow() {}, setBackdropZones() {}, setAmbient() {}, backdropJobs: () => [],
  };
  const client = { map, serverTick: 0, views: new Map(), sim: { setSolids() {} } };
  const fx = createDriftFx({ scene, metal, client, queue: null, lane: 0, PPM: 32, DEPTH, base: { metal: 'steel', rust: 0.35 }, quality: () => 1, tier: () => 2, flat: () => false });
  fx.stand(map);
  return { fx, sets, live: () => layers.filter((o) => !o.dead) };
}
// What a layer draws, quad by quad: its frame and its corners to a hundredth of a pixel, in order.
const quadsOf = (o) => Array.from({ length: o.count }, (_, q) => o.frames[q].key + '@' + Array.from(o.data32.subarray(q * 21, q * 21 + 17), (v) => Math.round(v * 100)).join(','));
const squareOf = (o) => { const xs = []; for (let q = 0; q < o.count; q++) xs.push(o.data32[q * 21 + 17] + o.data32[q * 21 + 19]); xs.sort((a, b) => a - b); return Math.floor(xs[xs.length >> 1] / 64 / SQ); };   // (by where most of it lies)
// Points on the rock's surface along the strip: air, and rock just under it.
function surface(map, x0, x1, step) {
  const out = [];
  for (let x = x0; x < x1; x += step) for (let y = 2; y < map.bounds.y1 - 2; y += 0.5) if (!map.drift.solidAt(x, y) && map.drift.solidAt(x, y + 0.75)) { out.push([x, y + 0.5]); break; }
  return out;
}

test('a dig lays again only what it reached, and leaves the ground drawn as a fresh build of the dug map would', () => {
  const map = MAPS.drift.instance({ k0: 5 }), k0 = map.drift.k0, mid = (k0 + 7) * SQ;
  const A = drawn(map, [mid, map.bounds.y1 / 2]);
  // digs of every size, a few to a frame, some across a square's border and some across a chunk's
  const pts = surface(map, (k0 + 3) * SQ, (k0 + 11) * SQ, 1.9).concat([[(k0 + 6) * SQ + 0.2, 0], [(k0 + 8) * SQ - 0.3, 0]].map(([x]) => surface(map, x, x + 0.1, 1)[0]).filter(Boolean));
  assert.ok(pts.length > 20, pts.length + ' points on the surface');
  let dug = 0, frame = 0;
  const laid = A.sets.n;
  for (let i = 0; i < pts.length; i++) {
    const q = quantDig(pts[i][0], pts[i][1], 0.8 + (i % 5) * 0.9, 0.55 + (i % 4) * 0.15);
    if (map.drift.dig(...q)) { dug++; A.fx.dug({ d: q }); }
    if (i % 3 === 2) A.fx.update(++frame * 16, 0.016);
  }
  for (let f = 0; f < 30; f++) A.fx.update(++frame * 16, 0.016);
  assert.ok(dug > 15, dug + ' digs took rock');
  assert.ok(A.sets.n > laid && A.sets.n - laid < dug * 3, `${A.sets.n - laid} squares laid again for ${dug} digs`);
  const B = drawn(map, [mid, map.bounds.y1 / 2]);
  const a = new Map(A.live().map((o) => [squareOf(o), o])), b = new Map(B.live().map((o) => [squareOf(o), o]));
  assert.equal(a.size, LIVE); assert.equal(b.size, LIVE);
  for (const [k, o] of b) assert.deepEqual(quadsOf(a.get(k)), quadsOf(o), `square ${k} as dug matches square ${k} laid afresh`);
  // and the edges the digs made are drawn broken
  assert.ok(B.live().some((o) => quadsOf(o).some((q) => q.startsWith('break|'))), 'broken edges');
});

test('laying a dig again costs a frame a few milliseconds, not a square', () => {
  const map = MAPS.drift.instance({ k0: 5 }), k0 = map.drift.k0, mid = (k0 + 7) * SQ;
  const A = drawn(map, [mid, map.bounds.y1 / 2]);
  const pts = surface(map, (k0 + 4) * SQ, (k0 + 10) * SQ, 2.3), times = [];
  for (let f = 0; f < 3; f++) A.fx.update(f * 16, 0.016);   // (the first frame of everything)
  for (let i = 0; i < pts.length; i++) {
    const q = quantDig(pts[i][0], pts[i][1], 1 + (i % 4), 1);
    if (!map.drift.dig(...q)) continue;
    A.fx.dug({ d: q });
    const t = performance.now(); A.fx.update(100 + i * 16, 0.016); times.push(performance.now() - t);
  }
  times.sort((x, y) => x - y);
  assert.ok(times.length > 10, times.length + ' digs');
  // (generous: this machine's node with stubs, not a browser; a whole square takes several times this)
  assert.ok(times[times.length >> 1] < 12, `median ${times[times.length >> 1].toFixed(1)} ms a dig`);
});

test('the break and the chips are baked whole', () => {
  const b = bakeBreakTrim({ metal: 'rock', tint: 0x6a5a4a, rust: 0.4 }, 64, 5);
  assert.equal(b.w, 128); assert.ok(b.h > b.edge && b.edge >= 3);
  let solid = 0, clear = 0;
  for (let i = 3; i < b.diffuse.length; i += 4) b.diffuse[i] === 255 ? solid++ : b.diffuse[i] === 0 && clear++;
  assert.ok(solid > b.w * b.h * 0.3 && clear > b.w * 2, `${solid} solid, ${clear} clear`);
  for (let s = 0; s < 4; s++) {
    const d = bakeChip(32, 3 + s * 11);
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
    assert.ok(n > 120 && n < 32 * 32 * 0.8, `chip ${s}: ${n} px`);
  }
});
