/* =============================================================================
 * metal.js - Combantics rendering layer (Phaser 4, WebGL only)
 *
 * Simple metal shapes, shaded by Phaser's own light system through procedural
 * normal maps, with live screen-space reflections, rust, emissives and bloom.
 * No image assets: everything is baked to canvases at runtime.
 *
 * ---------------------------------------------------------------- QUICK START
 *   import { MetalRenderer, PPM } from '/js/render/metal.js';
 *
 *   new Phaser.Game({ type: Phaser.WEBGL, render: { ...MetalRenderer.renderConfig }, ... });
 *   (MetalRenderer.renderConfig === METAL_RENDER_CONFIG: maxLights 24,
 *    antialias, LINEAR_MIPMAP_LINEAR mipmaps for the atlas.)
 *
 *   create() {
 *     this.metal = new MetalRenderer(this, { quality: 'high' });   // backdrop included
 *     this.metal.terrain(map.solids, { metal: 'steel', rust: 0.4 });
 *     this.metal.texture('torso', shapes, { metal: 'titanium', rust: 0.2 });
 *     const s = this.metal.sprite('torso');                      // then every frame:
 *     s.setPosition(body.x * PPM, body.y * PPM); s.rotation = body.angle;
 *   }
 *   update(time, delta) { this.metal.update(time, delta); }      // REQUIRED, every frame
 *
 * ----------------------------------------------------------------- CONVENTIONS
 *   Metres, +y down, angles in radians clockwise (= Phaser rotation).
 *   World px = metres * PPM (32). Textures are baked at 64 px/m and sprites
 *   come pre-scaled (0.5), with origin = body origin. Do not call setOrigin /
 *   setScale on them (multiply `sprite.scale` if you must resize).
 *   Shape  : { t:'circle', r, x?:0, y?:0 } | { t:'poly', pts:[[x,y],...] } (convex)
 *   Part   : array of shapes; (0,0) is the body origin.
 *   Finish : { metal, rust?:0..1, detail?, tint?:0xRRGGBB, seed?:int }
 *     metal  : 'steel' | 'titanium' | 'aluminium' | 'tungsten' | 'brass' |
 *              'copper' | 'dark' (painted dark steel) | 'hazard' (yellow/black
 *              stripes) | 'silicone' (matte rubber, never reflects; `rust`
 *              shows as dust) | 'wall' (dull backdrop plate)
 *     detail : 'plate' (default: bevel + panel groove + rivets when big enough)
 *              'plain' (bevel + brushed) | 'blade' (wide chamfer, bright
 *              mirror-like sharpened edge) | 'grip' (knurled, dull) |
 *              'spikes' (pyramid studs) | 'dome' (fully rounded: balls, pins) |
 *              'crate' (raised frame + X brace over a sunken panel: boxes)
 *     tint   : replaces the metal's base colour (anodised / painted look)
 *     rust   : 0 = factory fresh, 1 = fully corroded. Rust is rough, brown and
 *              does NOT reflect; it eats in from edges, grooves and rivets.
 *     seed   : varies the noise so identical parts do not look cloned.
 *
 * ------------------------------------------------------------------------- API
 *   new MetalRenderer(scene, opts?)            call in scene.create()
 *     opts.quality   'high' | 'low'            (default 'high')
 *     opts.maxLights { high: 24, low: 8 }      cap on simultaneously shaded lights
 *     opts.ambient   0xRRGGBB                  ambient light (default 0x343944)
 *     opts.texPPM    64                        bake resolution, px per metre
 *     opts.atlasSize 2048                      atlas page size
 *     opts.camera    scene.cameras.main        camera that gets bloom + capture
 *     opts.backdrop  true | false | {...}      build the backdrop now (default
 *                                              true; an object = backdrop opts)
 *     opts.store     true | MetalStore         keep baked maps in the game's
 *                                              session-wide store (true) or the
 *                                              given one, so they outlive this
 *                                              renderer (render/store.js); default:
 *                                              a store of its own, gone with it
 *
 *   .texture(key, shapes, finish) -> info
 *       Bakes (once per key) diffuse + normal + material maps into the shared
 *       atlas. info = { key, atlasKey, frame, width, height, originX, originY,
 *       scale }. Shapes may carry `finish` (merged over the part finish: one
 *       texture can hold grip + guard + blade); `sensor:true` shapes are
 *       skipped; physics fields are ignored. Cost ~1-9 ms per typical part
 *       (sword 3 ms, crate 4, 2.6 m ball 9; a 12 m spinner 27), so lazy
 *       baking at spawn is fine; prewarm() moves it to load time. A second
 *       call with the same key returns the cached info.
 *   .textureJob(key, shapes, finish) -> BakeJob | null
 *       The same bake, a few thousand pixels per job.step() (render/store.js),
 *       for spreading it over frames; null if it is baked already.
 *   .retexture(sprite, key, scale=1)   point a sprite at another texture
 *   .prewarm([{ key, shapes, finish } | { key, shapes, color }])  bake ahead
 *   .hasTexture(key) -> boolean
 *   .sprite(key) -> MetalImage (a Phaser.GameObjects.Image)
 *       Lit, reflective, batched. Caller sets x/y (world px), rotation, depth,
 *       visible, alpha, and may setTint(0xRRGGBB) (multiplies albedo) /
 *       setTintFill(0xRRGGBB) (hit flash: near-unlit solid colour; Phaser 4
 *       dropped setTintFill, MetalImage adds it back) / clearTint().
 *       Destroy with sprite.destroy(); nothing else is held per sprite.
 *       flipX/flipY are not supported (normals would be wrong): bake a
 *       mirrored shape instead.
 *   .emissive(key, shapes, color) -> MetalImage
 *       Unlit self-illuminated overlay (eye, hot edge, indicator). Same atlas
 *       and batch as metal sprites, so it costs nothing extra. Baked once per
 *       key (later calls with the same key ignore shapes/color and just make
 *       another sprite). setTint() recolours/dims it; bloom makes it glow.
 *       Pair with .glow() if it should also cast light.
 *   .glow(color, radiusMetres, { light=true, intensity=1, depth=50,
 *                                lightRadius?, halo?, core=true }) -> handle
 *       Additive soft halo (+ white-hot core) and, if light, a Phaser scene
 *       light that shades nearby metal (and, being on screen, is reflected by
 *       it). radiusMetres is the glow's nominal size, used for both a kind's
 *       small glow (1-2.5) and a map lamp's reach (12-26):
 *         light reach = 3 + 1.3 r  (glowReach)   halo = min(r, 0.6 + 0.08 r) (glowHalo)
 *       lightRadius / halo (metres) override either.
 *       handle: setPosition(xPx, yPx), setIntensity(v), setRadius(metres),
 *               setColor(0xRRGGBB), setVisible(bool), setDepth(n), destroy(),
 *               .light (Phaser Light | null), .x, .y
 *       All glows are ordinary additive sprites: keep them on one depth
 *       (default 50, above the action) so they batch together.
 *   .terrain(solids, finish?, { depth=0, cell=4, trim=true, rustSpread=1.1,
 *                               texPPM=48 }?) -> handle
 *       solids: world-space metre polygons, each a bare point array
 *       [[x,y],...] or a shape { t:'poly', pts, finish? } (circles too;
 *       sensor shapes skipped). Tiled plates with seams and bolts; finish.rust
 *       is the map average and drifts cell to cell. Outer edges get a
 *       bevelled trim; edges shared by two polygons do not. A solid whose own
 *       finish has a non-plate detail (spikes...) is baked whole.
 *       handle: destroy(), setDepth(n), setVisible(b).
 *   .backdrop({ depth=-100, lamps=6, ... }?) -> handle { destroy() }
 *       Endless procedural industrial wall + girders + dim lamps with slight
 *       parallax (0.8 / 0.9). One per renderer; the constructor already made
 *       one unless opts.backdrop === false (calling again replaces it).
 *   .light(color, radiusMetres, intensity=1) -> Phaser Light
 *       Bare scene light with no sprite (remove with .removeLight(light)).
 *   .setQuality('high' | 'low' | 'minimal')
 *       low = no bloom, no environment reflection, fewer lights / lamps.
 *       minimal = low here (the arena hides the metal and draws flat shapes).
 *   .setBackdrop(on)                           drop the backdrop / bring it back
 *   .setAmbient(0xRRGGBB)
 *   .update(time, deltaMs)                     call every frame from scene.update
 *   .stats() -> { drawCalls, quads, lights, maxLights, textures, atlasPages, quality }
 *       drawCalls/quads are for the metal batch during the last rendered frame.
 *   .destroy()                                 also runs on scene shutdown
 *   .tuning                                    live knobs: envStrength, envReach
 *       (world px), specStrength, emissiveGain, diffuseScale, hemiHigh /
 *       hemiLow ([r,g,b] 0..1: what up / down facing metal reflects),
 *       hemiStrength, ambientBias, and (high only)
 *       .post = { bloom, bloomTight, bloomWide, threshold, knee, vignette }
 *   static MetalRenderer.renderConfig          = METAL_RENDER_CONFIG
 *
 *   exports: PPM (32), TEX_PPM (64), METAL_RENDER_CONFIG, METALS, MetalRenderer,
 *            MetalImage, glowReach, glowHalo
 *
 * ---------------------------------------------------------------------- DEPTHS
 *   backdrop -100..-98, terrain 0, glows 50 by default. Metal sprites and
 *   emissives default to depth 0: give parts their own depths (>0 to sit in
 *   front of terrain). Everything drawn with the metal shader (sprites,
 *   emissives, terrain, backdrop) batches while it is contiguous in depth
 *   order, two atlas pages per draw call; a non-metal object sorted between
 *   two metal objects (or a third atlas page) starts a new draw call.
 *
 * ----------------------------------------------------------------------- NOTES
 *   - Lights: uses scene.lights (Phaser LightsManager). You can add your own
 *     with scene.lights.addLight(); they shade metal too. When more than the
 *     cap are in view, Phaser keeps the ones nearest the camera centre.
 *     The shader's light array size is renderer.config.maxLights, which the
 *     constructor raises if needed; put METAL_RENDER_CONFIG in the game config
 *     so stock Phaser lit objects are compiled with the same size.
 *   - Reflections = a fixed "hall" hemisphere (bright above, dark below,
 *     so bevels always read as metal, also in low quality) + in high quality
 *     a blurred copy of the PREVIOUS frame (1/4 and 1/16 res, made by the
 *     camera filter that also does the bloom), looked up at the pixel's
 *     screen position pushed along the surface normal. Only things on screen
 *     can be reflected; they lag one frame. Rust (material metalness 0)
 *     reflects nothing.
 *   - Requires WebGL. Under the Canvas renderer the constructor throws.
 * ========================================================================== */

import Phaser from 'phaser';
import { METALS, bakeGlow } from './textures.js';
import { MetalStore } from './store.js';
import { installMetalNodes, createPostController, HANDLER_NAME } from './pipeline.js';
import { buildTerrain } from './terrain.js';
import { MetalQuads } from './quads.js';
import { Backdrop } from './backdrop.js';

export const PPM = 32;
export const TEX_PPM = 64;
export { METALS };

/** Spread into the Phaser game config's `render` block. */
export const METAL_RENDER_CONFIG = {
  maxLights: 24,
  antialias: true,
  mipmapFilter: 'LINEAR_MIPMAP_LINEAR'
};

const GLOW_KEY = '__metal_glow';

function mixToWhite(color, k) {
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  return (Math.round(r + (255 - r) * k) << 16) | (Math.round(g + (255 - g) * k) << 8) | Math.round(b + (255 - b) * k);
}

/** Light reach (m) for a glow of nominal radius r (m). */
export const glowReach = (r) => 3 + r * 1.3;
/** Visible halo radius (m) for a glow of nominal radius r (m). */
export const glowHalo = (r) => Math.min(r, 0.6 + r * 0.08);

class Glow {
  constructor(mr, color, radiusM, opts) {
    const o = Object.assign({ light: true, intensity: 1, depth: 50, core: true }, opts || {});
    const scene = mr.scene;
    this.mr = mr;
    this.x = 0; this.y = 0;
    this.intensity = o.intensity;
    this.visible = true;
    this._fixedReach = o.lightRadius;
    this._fixedHalo = o.halo;
    this.halo = scene.add.image(0, 0, GLOW_KEY).setBlendMode(Phaser.BlendModes.ADD).setDepth(o.depth);
    this.core = o.core ? scene.add.image(0, 0, GLOW_KEY).setBlendMode(Phaser.BlendModes.ADD).setDepth(o.depth) : null;
    this.light = o.light ? scene.lights.addLight(0, 0, 10, color, 1) : null;
    this.setColor(color);
    this.setRadius(radiusM);
    mr._glows.add(this);
  }

  _apply() {
    if (!this.halo) return;
    const ppm = this.mr.ppm;
    const px = this.haloRadius * ppm;
    const k = Math.max(0, this.intensity);
    const size = this.halo.texture.source[0].width;
    this.halo.setScale((px * 2) / size);
    this.halo.setAlpha(Math.min(0.85, 0.55 * k));
    this.halo.setVisible(this.visible && k > 0.005);
    if (this.core) {
      this.core.setScale((px * 0.42) / size);
      this.core.setAlpha(Math.min(1, 0.5 * k));
      this.core.setVisible(this.visible && k > 0.005);
    }
    if (this.light) {
      this.light.radius = this.lightRadius * ppm;
      // Height above the scene: low enough to rake across bevels (strong
      // edge shading), high enough that flat faces nearby still light up.
      this.light.z = Math.min(this.lightRadius * 0.3, 5) * ppm;
      this.light.intensity = 1.2 * k;
      this.light.visible = this.visible && k > 0.01;
    }
  }

  setPosition(x, y) {
    if (!this.halo) return this;
    this.x = x; this.y = y;
    this.halo.setPosition(x, y);
    if (this.core) this.core.setPosition(x, y);
    if (this.light) { this.light.x = x; this.light.y = y; }
    return this;
  }

  setIntensity(v) { if (v !== this.intensity) { this.intensity = v; this._apply(); } return this; }

  /** Nominal radius in metres: sets the light reach and the halo size (see glowReach / glowHalo). */
  setRadius(m) {
    if (m === this.radius) return this;   // (a reactor's glow is given its radius every frame; most frames it is the same)
    this.radius = m;
    this.lightRadius = this._fixedReach || glowReach(m);
    this.haloRadius = this._fixedHalo || glowHalo(m);
    this._apply();
    return this;
  }

  setColor(color) {
    if (color === this.color || !this.halo) return this;
    this.color = color;
    this.halo.setTint(color);
    if (this.core) this.core.setTint(mixToWhite(color, 0.5));
    if (this.light) this.light.setColor(color);
    return this;
  }

  setVisible(v) {
    v = !!v;
    if (v !== this.visible) { this.visible = v; this._apply(); }
    return this;
  }

  setDepth(d) {
    if (!this.halo) return this;
    this.halo.setDepth(d);
    if (this.core) this.core.setDepth(d);
    return this;
  }

  destroy() {
    if (!this.halo) return;
    this.halo.destroy();
    if (this.core) this.core.destroy();
    if (this.light) this.mr.scene.lights.removeLight(this.light);
    this.halo = this.core = this.light = null;
    this.mr._glows.delete(this);
  }
}

/**
 * The sprite class handed out by sprite()/emissive(). A plain Image plus
 * setTintFill() (removed in Phaser 4): FILL tint mode, which the metal shader
 * renders as a near-unlit flash of that colour. clearTint() undoes it.
 */
export class MetalImage extends Phaser.GameObjects.Image {
  setTintFill(color = 0xffffff) {
    this.setTint(color);
    this.setTintMode(Phaser.TintModes.FILL);
    return this;
  }
}

export class MetalRenderer {
  constructor(scene, opts = {}) {
    const renderer = scene.sys.renderer;
    if (!renderer || !renderer.gl) throw new Error('MetalRenderer requires the Phaser WebGL renderer');
    this.scene = scene;
    this.ppm = PPM;
    // Baked maps: the game's session-wide store (opts.store true, or a MetalStore), so a later scene finds
    // everything an earlier one baked; or one of its own, gone with this renderer.
    this._ownStore = !opts.store;
    this.store = opts.store instanceof MetalStore ? opts.store
      : opts.store ? MetalStore.for(scene.game)
      : new MetalStore(scene, { atlasSize: opts.atlasSize || 2048, texPPM: opts.texPPM || TEX_PPM, ppm: PPM });
    this.texPPM = this.store.texPPM;
    this.camera = opts.camera || scene.cameras.main;
    this.maxLights = Object.assign({ high: 24, low: 8 }, opts.maxLights || {});
    this.quality = null;

    // The lit shaders size their light array from this at compile time.
    const want = Math.max(this.maxLights.high, this.maxLights.low);
    if (renderer.config.maxLights < want) renderer.config.maxLights = want;

    this.handler = installMetalNodes(renderer);
    /** Live shading knobs (see header). */
    this.tuning = this.handler.metal;
    this._post = createPostController(this.camera);
    this.tuning.post = this._post.metal;

    scene.lights.enable();
    this.setAmbient(opts.ambient === undefined ? 0x343944 : opts.ambient);

    this.atlas = this.store.atlas;
    this.terrainAtlas = this.store.terrainAtlas;
    this._textures = this.store.textures;
    this._frameCache = this.store.frames;
    this._glows = new Set();
    this._terrains = new Set();
    this._backdrop = null;
    this._lastStats = { drawCalls: 0, quads: 0 };

    if (!scene.textures.exists(GLOW_KEY)) {
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      canvas.getContext('2d').putImageData(new ImageData(bakeGlow(size), size, size), 0, 0);
      scene.textures.addCanvas(GLOW_KEY, canvas);
    }

    this._onPreRender = () => { this.store.flush(); this.handler.invalidateLights(); };
    this._onPostRender = () => {
      this._lastStats.drawCalls = this.handler.drawCalls;
      this._lastStats.quads = this.handler.quadCount;
      this.handler.drawCalls = 0;
      this.handler.quadCount = 0;
    };
    this._onShutdown = () => this.destroy();
    scene.events.on('prerender', this._onPreRender);
    scene.events.on('render', this._onPostRender);
    scene.events.once('shutdown', this._onShutdown);

    this.setQuality(opts.quality || 'high');
    if (opts.backdrop !== false) this.backdrop(typeof opts.backdrop === 'object' ? opts.backdrop : undefined);
  }

  // ------------------------------------------------------------- textures

  texture(key, shapes, finish) { return this.store.texture(key, shapes, finish); }

  /** The same bake as texture(), as a job to run a step at a time (store.js BakeJob); null if already baked. */
  textureJob(key, shapes, finish, ppm) { return this.store.textureJob(key, shapes, finish, ppm); }   // ppm: a finer bake (the Cosmetics showcase)

  hasTexture(key) { return this._textures.has(key); }

  /** Bake a batch up front: [{ key, shapes, finish }] (emissive: { key, shapes, color }). */
  prewarm(list) {
    for (const e of list || []) {
      if (this._textures.has(e.key)) continue;
      if (e.color !== undefined) this.emissive(e.key, e.shapes, e.color).destroy();
      else this.texture(e.key, e.shapes, e.finish);
    }
    return this;
  }

  sprite(key) {
    const info = this._textures.get(key);
    if (!info) throw new Error('MetalRenderer.sprite: unknown texture "' + key + '" (call texture() first)');
    const img = this.scene.add.existing(new MetalImage(this.scene, 0, 0, info.atlasKey, info.frame));
    img.setOrigin(info.originX, info.originY);
    img.setScale(info.scale);
    img.setLighting(true);
    img.setRenderNodeRole('BatchHandler', HANDLER_NAME);
    return img;
  }

  emissive(key, shapes, color) {
    this.store.emissive(key, shapes, color);
    return this.sprite(key);
  }

  /** Point a sprite made by sprite() at another baked texture (a placeholder's full bake), keeping its size. */
  retexture(img, key, scale = 1) {
    const info = this._textures.get(key);
    if (!info || !img.scene) return img;
    img.setTexture(info.atlasKey, info.frame);
    img.setOrigin(info.originX, info.originY);
    img.setScale(info.scale * scale);
    return img;
  }

  // ------------------------------------------------------ lights and glows

  glow(color, radiusMetres, opts) {
    return new Glow(this, color, radiusMetres, opts);
  }

  light(color, radiusMetres, intensity = 1) {
    const r = radiusMetres * this.ppm;
    return this.scene.lights.addLight(0, 0, r, color, intensity, r * 0.16);
  }

  removeLight(light) { this.scene.lights.removeLight(light); }

  setAmbient(rgb) {
    this.scene.lights.setAmbientColor(rgb);
    return this;
  }

  // ------------------------------------------------------------- geometry

  terrain(polys, finish, opts) {
    const layer = buildTerrain(this, polys, finish, opts);
    this._terrains.add(layer);
    const handle = {
      object: layer,
      setDepth: (d) => { layer.setDepth(d); return handle; },
      setVisible: (v) => { layer.setVisible(v); return handle; },
      destroy: () => { if (this._terrains.delete(layer)) layer.destroy(); }
    };
    return handle;
  }

  /**
   * Several terrains on one layer, drawn in the order given: calls [{ polys, finish, opts }] as for terrain(). One
   * square of the Drift is one of these, so the window can step on by building a square and dropping another.
   */
  terrainGroup(calls, depth = 0) {
    let layer = null;
    for (const c of calls) layer = buildTerrain(this, c.polys, c.finish, Object.assign({}, c.opts, { depth }, layer && { layer }));
    if (!layer) layer = buildTerrain(this, [], null, { depth });
    this._terrains.add(layer);
    const handle = {
      object: layer,
      setVisible: (v) => { layer.setVisible(v); return handle; },
      destroy: () => { if (this._terrains.delete(layer)) layer.destroy(); }
    };
    return handle;
  }

  /**
   * An empty terrain layer, to be given quads laid ahead (quads.js QuadList, made with buildTerrain(metal, ...)):
   * handle.set(lists) swaps them in. A square of the Drift's ground is one, so a dig can lay again only the chunks
   * of rock it reached and put them back on the same layer, in the same place in the draw order.
   */
  terrainLayer(depth = 0) {
    const layer = new MetalQuads(this.scene).setDepth(depth);
    this.scene.add.existing(layer);
    this._terrains.add(layer);
    const handle = {
      object: layer,
      set: (lists) => { layer.setQuads(lists); return handle; },
      setVisible: (v) => { layer.setVisible(v); return handle; },
      destroy: () => { if (this._terrains.delete(layer)) layer.destroy(); }
    };
    return handle;
  }

  /** Which far wall stands behind which stretch of the world (Backdrop.setZones); kept for the backdrops to come. null: the plain one. */
  setBackdropZones(fn) {
    this._backdropZones = fn || null;
    if (this._backdrop) this._backdrop.setZones(this._backdropZones);
    return this;
  }

  /** The bakes far wall `id` (backdrop.js SETS) still needs, as store jobs: to queue before it comes into view. */
  backdropJobs(id) { return this._backdrop ? this._backdrop.jobsFor(id) : []; }

  /**
   * Have the far wall follow the ground in front of it: follow { at(x, y) -> bits } (backdrop.js `follow`), or null
   * for the free-standing wall every other map has. The wall is remade when this changes.
   */
  setBackdropFollow(follow) {
    const had = this._backdropFollow || null;
    this._backdropFollow = follow || null;
    if (had !== this._backdropFollow && this._backdrop) this.backdrop(this._backdropOpts);
    return this;
  }

  backdrop(opts) {
    if (this._backdrop) this._backdrop.destroy();
    this._backdropOpts = opts;
    const o = Object.assign({}, opts || {});
    if (this._backdropFollow) o.follow = this._backdropFollow;
    this._backdropLamps = o.lamps === undefined ? 6 : o.lamps;
    o.lamps = this.quality === 'low' ? Math.min(3, this._backdropLamps) : this._backdropLamps;
    const bd = this._backdrop = new Backdrop(this, o);
    if (this._backdropZones) bd.setZones(this._backdropZones);
    return { object: bd, destroy: () => { if (this._backdrop === bd) { bd.destroy(); this._backdrop = null; } } };
  }

  /** Take the backdrop away (false) or bring the last one back (true): minimal graphics draw a plain background. */
  setBackdrop(on) {
    if (!on && this._backdrop) { this._backdrop.destroy(); this._backdrop = null; this._backdropOff = true; }
    else if (on && this._backdropOff) { this._backdropOff = false; this.backdrop(this._backdropOpts); }
    return this;
  }

  // -------------------------------------------------------------- quality

  setQuality(quality) {
    quality = quality === 'low' || quality === 'minimal' ? 'low' : 'high';   // (minimal: low, and the arena draws flat shapes)
    if (quality === this.quality) return this;
    this.quality = quality;
    const high = quality === 'high';
    const filters = this.camera.filters.internal;
    const present = filters.list.indexOf(this._post) !== -1;
    if (high && !present) filters.add(this._post);
    if (!high && present) filters.remove(this._post);
    this.handler.metal.sharp = high ? this._post.metal : null;
    this.handler.setEnv(high);
    this.scene.lights.maxLights = high ? this.maxLights.high : this.maxLights.low;
    if (this._backdrop) this._backdrop.setLampCount(high ? this._backdropLamps : Math.min(3, this._backdropLamps));
    return this;
  }

  // ---------------------------------------------------------------- frame

  update(/* time, deltaMs */) {
    this.store.flush();
    // The batch handler is shared by every scene of the game: another renderer's destroy (a match ending on the
    // stage's game) switches its environment lookup off.
    this.handler.setEnv(this.quality === 'high');
    if (this._backdrop) this._backdrop.update();
    // The post filter owns the capture targets and (re)creates them on resize.
    const st = this._post.metal;
    this.handler.metal.sharp = this.quality === 'high' ? st.sharp : null;
    this.handler.metal.blur = this.quality === 'high' ? st.blur : null;
  }

  stats() {
    return {
      drawCalls: this._lastStats.drawCalls,
      quads: this._lastStats.quads,
      lights: this.scene.lights.visibleLights,
      maxLights: this.scene.lights.maxLights,
      textures: this._textures.size,
      atlasPages: this.atlas.pages.length + this.terrainAtlas.pages.length,
      quality: this.quality
    };
  }

  /** Phaser game config `render` entries this renderer wants (spread into `render:`). */
  static get renderConfig() { return METAL_RENDER_CONFIG; }

  destroy() {
    if (!this.scene) return;
    const scene = this.scene;
    scene.events.off('prerender', this._onPreRender);
    scene.events.off('render', this._onPostRender);
    scene.events.off('shutdown', this._onShutdown);
    for (const g of Array.from(this._glows)) g.destroy();
    for (const t of Array.from(this._terrains)) t.destroy();
    this._terrains.clear();
    if (this._backdrop) { this._backdrop.destroy(); this._backdrop = null; }
    const filters = this.camera && this.camera.filters && this.camera.filters.internal;
    if (filters && filters.list.indexOf(this._post) !== -1) filters.remove(this._post);
    this.handler.setEnv(false);
    this.handler.metal.sharp = this.handler.metal.blur = null;
    const st = this._post.metal;
    if (st.sharp) { st.sharp.destroy(); st.sharp = null; }
    if (st.blur) { st.blur.destroy(); st.blur = null; }
    if (this._ownStore) this.store.destroy();
    this.scene = null;
  }
}
