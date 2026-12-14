// MetalStore: every map the metal renderer has baked, kept for as long as the Phaser game lives.
//
// The atlases belong to the game (its texture manager), not to a scene, so a scene that ends (a match torn down)
// leaves its textures behind for the next one, and nothing is ever baked twice in a session. MetalRenderer uses
// MetalStore.for(scene.game) when it is given `store: true`, or a store of its own otherwise (the dev pages).
//
// Two kinds of entry:
//   textures  key -> info for sprites ({ atlasKey, frame, width, height, originX, originY, scale, entry })
//   frames    key -> atlas entry for quads (terrain tiles and trims, backdrop plates), as MetalAtlas.add returns it
//
// Either can be had at once (texture(), frame(): bakes now if missing) or as a Job, which bakes a few thousand
// pixels per step() so a caller with a time budget can spread it over frames (public/js/warm.js). Asking at once
// for a key a job is already working on finishes that job instead of starting over.
import { MetalAtlas } from './atlas.js';
import { bakePartSteps, bakeEmissive, bakeSize, shapeBounds } from './textures.js';
import { hashString } from './noise.js';

export class BakeJob {
  constructor(store, key, make, finish, px) {
    this.store = store;
    this.key = key;
    this.px = px || 0;        // pixels it will bake (0: unknown), for cost estimates
    this.ms = 0;              // time spent on it so far
    this.done = false;
    this.result = null;
    this._make = make;
    this._finish = finish;
    this._it = null;
    this._then = null;
  }

  /** One chunk of work. Returns true once it is finished. */
  step() {
    if (this.done) return true;
    const t = performance.now();
    let fin = false, value;
    if (!this._it) {
      const r = this._make();
      if (r && typeof r.next === 'function') this._it = r;
      else { fin = true; value = r; }
    }
    if (!fin) { const r = this._it.next(); if (r.done) { fin = true; value = r.value; } }
    this.ms += performance.now() - t;
    if (fin) this._end(value);
    return fin;
  }

  /** Finish it now; returns the result. */
  run() { while (!this.step()); return this.result; }

  /** fn(result) once it is done (at once if it already is). */
  then(fn) { if (this.done) fn(this.result); else (this._then ||= []).push(fn); return this; }

  /** Expected time left, from the store's running cost per pixel. */
  get estimateMs() { return this.done ? 0 : Math.max(0.05, this.px * this.store.msPerPx - this.ms); }

  _end(baked) {
    this.done = true;
    this.store._jobs.delete(this.key);
    this.result = this._finish(baked);
    if (this.px > 2000 && this.ms > 0) this.store.msPerPx += (this.ms / this.px - this.store.msPerPx) * 0.2;
    const then = this._then;
    this._then = null;
    if (then) for (const fn of then) fn(this.result);
  }
}

/**
 * Bakes waiting their turn, in lanes by priority (0 first). An entry is a BakeJob, or a function that returns jobs
 * (or an array of them, or nothing) and is called when its turn comes, so working out what to bake is spread out
 * too. pump(ms) works through them a step at a time until `ms` is spent.
 */
export class BakeQueue {
  constructor(lanes = 4) { this.lanes = Array.from({ length: lanes }, () => []); }

  add(entry, lane = this.lanes.length - 1) {
    const list = this.lanes[Math.max(0, Math.min(this.lanes.length - 1, lane))];
    for (const e of Array.isArray(entry) ? entry : [entry]) if (e && !e.done) list.push(e);
    return this;
  }

  get size() { let n = 0; for (const l of this.lanes) n += l.length; return n; }
  /** Anything in the first lane (stand-ins waiting for their texture). */
  get urgent() { return this.lanes[0].length > 0; }
  /** Entries left in lanes 0..lane. */
  sizeUpTo(lane) { let n = 0; for (let i = 0; i <= lane; i++) n += this.lanes[i].length; return n; }

  clear(lane) { if (lane === undefined) for (const l of this.lanes) l.length = 0; else this.lanes[lane].length = 0; }

  /** Work for up to `ms` (at least one step), lanes 0..maxLane only. Returns true if anything is left there. */
  pump(ms, maxLane = this.lanes.length - 1) {
    const end = performance.now() + ms;
    do {
      let list = null;
      for (let i = 0; i <= maxLane; i++) if (this.lanes[i].length) { list = this.lanes[i]; break; }
      if (!list) return false;
      const e = list[0];
      if (typeof e === 'function') {
        list.shift();
        let out = null;
        try { out = e(); } catch (err) { console.error('bake planning failed', err); }
        if (out) list.unshift(...(Array.isArray(out) ? out : [out]).filter((j) => j && !j.done));
      } else {
        let fin = true;
        try { fin = e.done || e.step(); } catch (err) { console.error('bake failed', e.key, err); }
        if (fin) list.shift();
      }
    } while (performance.now() < end);
    return this.sizeUpTo(maxLane) > 0;
  }
}

export class MetalStore {
  /** The game's own store (made on first use). */
  static for(game) { return game.__metalStore || (game.__metalStore = new MetalStore(game)); }

  constructor(owner, { atlasSize = 2048, texPPM = 64, ppm = 32 } = {}) {
    this.ppm = ppm;
    this.texPPM = texPPM;
    this.atlas = new MetalAtlas(owner, { size: atlasSize });
    // The map's tiles live on pages of their own: they are drawn together, so they cost one batch, and they do
    // not push the parts' textures onto a third page (which would break the sprites' batching).
    this.terrainAtlas = new MetalAtlas(owner, { size: atlasSize, prefix: 'metal-terrain' });
    this.textures = new Map();
    this.frames = new Map();
    this._jobs = new Map();
    this.msPerPx = 0.0006;   // running estimate of bake cost (ms per pixel), refined as jobs finish
  }

  has(key) { return this.textures.has(key) || this.frames.has(key); }
  pending(key) { return this._jobs.get(key) || null; }

  /** Bake resolution for a part, reduced if it would not fit an atlas page. */
  ppmFor(shapes) {
    const b = shapeBounds(shapes);
    const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) * this.texPPM + 8;
    return span > this.atlas.maxFrame ? this.texPPM * (this.atlas.maxFrame / span) : this.texPPM;
  }

  // Map solids baked whole (render/terrain.js 'solid|') are terrain: drawn with the tiles, never as sprites. On the
  // parts' pages they took most of a page and pushed the sprites onto a third (a batch break, and 48 MB more).
  _atlasFor(key) { return key.startsWith('solid|') ? this.terrainAtlas : this.atlas; }

  _register(key, baked, ppm) {
    const entry = this._atlasFor(key).add(key, baked, 0);
    const info = {
      key,
      atlasKey: entry.atlasKey,
      frame: entry.frame,
      width: baked.w,
      height: baked.h,
      originX: baked.originX / baked.w,
      originY: baked.originY / baked.h,
      scale: this.ppm / ppm,
      entry
    };
    this.textures.set(key, info);
    return info;
  }

  _job(key, make, finish, px) {
    const job = new BakeJob(this, key, make, finish, px);
    this._jobs.set(key, job);
    return job;
  }

  /** A job baking a part texture (see MetalRenderer.texture), or null if it is baked already. */
  textureJob(key, shapes, finish, ppmOverride) {
    if (this.textures.has(key)) return null;
    const pending = this._jobs.get(key);
    if (pending) return pending;
    const fin = Object.assign({}, finish || {});
    if (fin.seed === undefined) fin.seed = hashString(String(key)) % 9973;
    const ppm = ppmOverride || this.ppmFor(shapes);
    const size = bakeSize(shapes, ppm);
    return this._job(key, () => bakePartSteps(shapes, fin, ppm), (baked) => this._register(key, baked, ppm), size.w * size.h);
  }

  texture(key, shapes, finish) {
    const cached = this.textures.get(key);
    if (cached) return cached;
    return this.textureJob(key, shapes, finish).run();
  }

  /** A quick low-resolution stand-in for a texture still baking (a quarter of the resolution, 1/16 of the work). */
  placeholder(key, shapes, finish) {
    const k = key + '|lo';
    return this.textures.get(k) || this.textureJob(k, shapes, Object.assign({ seed: hashString(String(key)) % 9973 }, finish), this.ppmFor(shapes) / 4).run();
  }

  emissive(key, shapes, color) {
    const cached = this.textures.get(key);
    if (cached) return cached;
    const ppm = this.ppmFor(shapes);
    return this._register(key, bakeEmissive(shapes, color === undefined ? 0xffffff : color, ppm), ppm);
  }

  /**
   * A job baking an atlas frame for quads: make() returns the baked maps, or a resumable bake (generator) of
   * them. atlas 'terrain' or 'parts'; extrude: edge pixels repeated round it (tiles that repeat need 2). The
   * entry also gets heightPx / edgePx from the bake's h / edge (trims). Null if it is baked already.
   */
  frameJob(key, make, { atlas = 'parts', extrude = 0, px = 0 } = {}) {
    if (this.frames.has(key)) return null;
    const pending = this._jobs.get(key);
    if (pending) return pending;
    return this._job(key, make, (baked) => {
      const f = (atlas === 'terrain' ? this.terrainAtlas : this.atlas).add(key, baked, extrude);
      f.heightPx = baked.h;
      f.edgePx = baked.edge;
      this.frames.set(key, f);
      return f;
    }, px);
  }

  frame(key, make, opts) {
    const cached = this.frames.get(key);
    if (cached) return cached;
    return this.frameJob(key, make, opts).run();
  }

  /** Pages with changes not yet on the GPU. */
  get dirty() { return this.atlas.pages.some((p) => p.dirty) || this.terrainAtlas.pages.some((p) => p.dirty); }

  flush() { this.atlas.flush(); this.terrainAtlas.flush(); }

  /** Upload one changed page; false if there was none. */
  flushOne() { return this.atlas.flushOne() || this.terrainAtlas.flushOne(); }

  destroy() {
    this.atlas.destroy();
    this.terrainAtlas.destroy();
    this.textures.clear();
    this.frames.clear();
    this._jobs.clear();
  }
}
