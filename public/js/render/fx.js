// Textured particle effects for the arena (scene.js): fire, smoke, sparks, cinders, shock rings and muzzle flames
// are Phaser particle emitters on textures baked here at boot (textures.js; no image files), and the pulse lances
// are soft bars of light stretched end to end. Every particle is set up the same way: spray(emitter, x, y, n, spec)
// gives each one of a burst its flight, life, size, alpha and tint from `spec`, and the emitter's ops play those
// out (grow, fade, cool through its colours, turn with its flight). Pixels and seconds throughout.
// What lasts as long as a state does (a shield's bubble, an electromagnet's field, a booster's jet, nanobots at work)
// is not particles but pooled images laid fresh every frame: frame(), then img(tex, depth) for each one wanted, then
// endFrame() hides the ones not asked for (sprites; nothing is made once the pools have grown).
//
// spec (all optional):
//   dir, spread   direction (radians) and the spread round it (radians; default all the way round)
//   v0, v1        speed range, px/s; vx, vy: a velocity added to every particle (px/s)
//   life0, life1  life range, s
//   s0, s1        scale at birth and at death (round textures; FX_SIZE says what scale 1 measures)
//   sy            oriented textures (streak, flame): the scale across (s0 is the scale along)
//   sj            random size spread, a fraction (default 0.25)
//   a, fin        peak alpha; the share of its life it takes to fade in (default 0: at once)
//   tint, tint2   its tint, or a random one between the two (emitters with a colour ramp ignore it)
//   drag, lift    1/s of drag; px/s^2 added downwards (negative rises), on top of the emitter's gravity
//   jr            radius (px) to scatter the starting points over
//   len           streaks: their longest, px
//   rot           angle (radians); default random (streaks turn with their flight)
import Phaser from 'phaser';
import { PPM } from './metal.js';
import { bakeSmokePuff, bakeFireBlob, bakeSoftRing, bakeFireFront, bakeStreak, bakeEmber, bakeBar, bakeFlame, bakeBubble, bakeConeField, bakeShieldArc, bakeChip } from './textures.js';

export const FX_TEX = { puff: 'fx-puff', fire: 'fx-fire', ring: 'fx-ring', streak: 'fx-streak', ember: 'fx-ember', bar: 'fx-bar', flame: 'fx-flame', bubble: 'fx-bubble', chip: 'fx-chip' };
// What scale 1 measures on each texture, px: a puff or fire blob's visible radius, the ring's bright band's
// radius, a streak's length, a bar's length and visible width, a flame's length and visible width, an ember's
// glow radius, the bubble's rim radius (and that of the shield arcs, shieldArcTex), a chip of rock's radius.
export const FX_SIZE = { puff: 22, ring: 51, streak: 64, barW: 8, barH: 16, flameW: 64, flameH: 20, ember: 12, bubble: 119, arc: 60, chip: 12 };
export const SHEET = ['f0', 'f1', 'f2', 'f3'];   // the puff, fire and chip textures hold four shapes each

/** Bake the effect textures into the game, once (they stay with it from match to match). */
export function fxTextures(scene) {
  const add = (key, w, h, frames) => {
    if (scene.textures.exists(key)) return;
    const canvas = document.createElement('canvas');
    canvas.width = w * frames.length; canvas.height = h;
    const ctx = canvas.getContext('2d');
    frames.forEach((d, i) => ctx.putImageData(new ImageData(d, w, h), i * w, 0));
    const tex = scene.textures.addCanvas(key, canvas);
    if (frames.length > 1) frames.forEach((_, i) => tex.add(SHEET[i], 0, i * w, 0, w, h));
  };
  add(FX_TEX.puff, 64, 64, SHEET.map((_, i) => bakeSmokePuff(64, 11 + i * 7)));
  add(FX_TEX.fire, 64, 64, SHEET.map((_, i) => bakeFireBlob(64, 5 + i * 13)));
  add(FX_TEX.ring, 128, 128, [bakeSoftRing(128, 3)]);
  add(FX_TEX.streak, 64, 16, [bakeStreak(64, 16)]);
  add(FX_TEX.ember, 32, 32, [bakeEmber(32)]);
  add(FX_TEX.bar, 8, 32, [bakeBar(8, 32)]);
  add(FX_TEX.flame, 64, 32, [bakeFlame(64, 32)]);
  add(FX_TEX.bubble, 256, 256, [bakeBubble(256, 7)]);
  add(FX_TEX.chip, 32, 32, SHEET.map((_, i) => bakeChip(32, 3 + i * 11)));
}

// The textures that follow a part's own numbers, baked the first time they are asked for (and kept with the game).
const CONE_W = 256;
/**
 * The field of something acting in a cone of `half` radians either side of its axis (render/textures.js
 * bakeConeField), or with `arc` the thin band that pulses inwards through it: { key, w }. Lay it with its origin at
 * (0, 0.5), turned to the axis, scaled by range px / w, and it covers the cone exactly.
 */
export function coneTex(scene, half, arc = false) {
  const key = `fx-cone${arc ? 'arc' : ''}|${half.toFixed(4)}`;
  if (!scene.textures.exists(key)) {
    const { data, w, h } = bakeConeField(CONE_W, half, { arc, seed: arc ? 5 : 3 });
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    scene.textures.addCanvas(key, canvas);
  }
  return { key, w: CONE_W };
}
/** An arc of a shield's rim, `half` radians either side of +x, centred; its rim's radius is FX_SIZE.arc px at scale 1. */
export function shieldArcTex(scene, half) {
  const key = `fx-shieldarc|${half.toFixed(4)}`, size = 128;
  if (!scene.textures.exists(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d').putImageData(new ImageData(bakeShieldArc(size, half, 4), size, size), 0, 0);
    scene.textures.addCanvas(key, canvas);
  }
  return key;
}

/** A boiling front of fire going out from the middle (textures.js bakeFireFront), its edge at about 0.87 of the half width. */
export function fireFrontTex(scene) {
  const key = 'fx-firefront', size = 320;
  if (!scene.textures.exists(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d').putImageData(new ImageData(bakeFireFront(size, 6), size, size), 0, 0);
    scene.textures.addCanvas(key, canvas);
  }
  return key;
}
export const FIRE_FRONT_CREST = 0.87;

const TAU = Math.PI * 2, DEG = 180 / Math.PI;
// The most of each alive at once at full quality (setQuality scales them).
const CAPS = { fire: 220, plasma: 160, smoke: 260, sparks: 240, arcs: 160, cinders: 180, rings: 48, flames: 120 };
const SPRITE_CAP = 96;   // the most pooled images of one texture at one depth

// (No closure: this runs once for every particle with two tints.)
const mixCh = (a, b, k, s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
const mix = (a, b, k) => (mixCh(a, b, k, 16) << 16) | (mixCh(a, b, k, 8) << 8) | mixCh(a, b, k, 0);
// Per-particle values live in the slots Phaser keeps on each particle (data.scaleX/scaleY/alpha min and max); the
// ops read them back. A fade-in is p.fin, drag and lift p.drag and p.lift, a streak's longest p.len.
const grow = (ease) => ({ onEmit: () => 1, onUpdate: (p, k, t) => { const d = p.data.scaleX; return d.min + (d.max - d.min) * ease(t); } });
const fade = (shape) => ({ onEmit: () => 0, onUpdate: (p, k, t) => p.data.alpha.max * (p.fin > 0 ? Math.min(1, t / p.fin) : 1) * shape(t) });
const easeOut2 = (t) => 1 - (1 - t) * (1 - t), easeOut3 = (t) => 1 - (1 - t) ** 3;
const streakLen = (p) => Math.max(3, Math.min(p.len, Math.hypot(p.velocityX, p.velocityY) * 0.028)) * 1.3 / FX_SIZE.streak;

/**
 * The arena's effect emitters, all idle until sprayed: { fire, plasma, smoke, sparks, arcs, cinders, rings, flames,
 * spray(em, x, y, n, spec), setQuality(q), bar(), placeBar(img, x1, y1, x2, y2, width, color, alpha), dropBar(img) }.
 *   fire     flame blobs, additive, white -> yellow -> orange -> dark over their life
 *   plasma   the same blobs in the atomizer's white -> violet
 *   smoke    soft puffs, tinted per particle (smoke, dust, vapour)
 *   sparks   hot streaks that turn with their flight, white -> orange -> red, falling
 *   arcs     the same in white -> violet, barely falling
 *   cinders  embers that arc and fall, cooling
 *   rings    soft shock rings that swell and fade, tinted per particle
 *   flames   muzzle flame tongues, tinted per particle, shrinking (set rot and sy)
 * depth: the effects' depth; smokeDepth: the smoke's (under the fire).
 */
export function createFx(scene, { depth, smokeDepth = depth }) {
  let cur = null;   // the spec of the spray being emitted
  const bars = [];  // idle bar images
  // sprites: depth -> Map(texture -> { list: images, used: how many this frame, shown: how many the last frame left
  // showing }). Looked up by number and by key (no string is built per image), and `all` is every pool, for frame()
  // and endFrame().
  const pools = new Map(), all = [];
  const set = (p, em) => {
    const o = cur;
    if (!o) return;
    const spread = o.spread ?? TAU, ang = (o.dir ?? 0) + (Math.random() - 0.5) * spread;
    const v0 = o.v0 ?? 0, sp = v0 + ((o.v1 ?? v0) - v0) * Math.random();
    p.velocityX = Math.cos(ang) * sp + (o.vx ?? 0);
    p.velocityY = Math.sin(ang) * sp + (o.vy ?? 0);
    const jr = o.jr ?? 0;
    if (jr > 0) { const ja = Math.random() * TAU, jd = jr * Math.sqrt(Math.random()); p.x += Math.cos(ja) * jd; p.y += Math.sin(ja) * jd; }
    const l0 = o.life0 ?? 0.5;
    p.life = p.lifeCurrent = Math.max(16, (l0 + ((o.life1 ?? l0) - l0) * Math.random()) * 1000);
    const j = 1 + (Math.random() * 2 - 1) * (o.sj ?? 0.25), s0 = (o.s0 ?? 1) * j;
    const dx = p.data.scaleX, dy = p.data.scaleY;
    dx.min = s0; dx.max = (o.s1 ?? o.s0 ?? 1) * j;
    dy.min = dy.max = (o.sy ?? o.s0 ?? 1) * j;
    p.data.alpha.max = o.a ?? 1;
    p.fin = o.fin ?? 0; p.drag = o.drag ?? 0; p.lift = o.lift ?? 0; p.len = o.len ?? 0;
    p.alpha = p.fin > 0 ? 0 : p.data.alpha.max;
    const t1 = o.tint ?? 0xffffff;
    p.tint = o.tint2 == null ? t1 : mix(t1, o.tint2, Math.random());
    if (em.alongFlight) {
      p.rotation = Math.atan2(p.velocityY, p.velocityX);
      p.scaleX = streakLen(p);
    } else {
      p.rotation = o.rot ?? Math.random() * TAU;
      p.scaleX = s0;
    }
    p.angle = p.rotation * DEG;
    p.scaleY = em.oriented ? dy.min : p.scaleX;
  };
  // Drag and lift, after Phaser has moved each particle (one per emitter: a processor belongs to one).
  const motion = () => ({
    active: true, emitter: null,
    update(p, delta, step) {
      if (p.drag > 0) { const k = Math.exp(-p.drag * step); p.velocityX *= k; p.velocityY *= k; }
      if (p.lift) p.velocityY += p.lift * step;
    },
  });
  const make = (tex, cfg, d = depth) => {
    const sheet = tex === FX_TEX.puff || tex === FX_TEX.fire;
    const em = scene.add.particles(0, 0, tex, { emitting: false, emitCallback: set, ...(sheet && { frame: SHEET }), ...cfg }).setDepth(d);
    em.addParticleProcessor(motion());
    return em;
  };
  const oriented = (em, along) => { em.oriented = true; em.alongFlight = along; return em; };
  const streakOps = {
    scaleX: { onEmit: () => 0, onUpdate: (p) => streakLen(p) },
    scaleY: { onEmit: () => 0, onUpdate: (p, k, t) => p.data.scaleY.min * (1 - 0.5 * t) },
    rotate: { onEmit: () => 0, onUpdate: (p) => Math.atan2(p.velocityY, p.velocityX) * DEG },
    alpha: fade((t) => Math.min(1, (1 - t) * 2.2)),
  };

  const fx = {
    fire: make(FX_TEX.fire, {
      blendMode: 'ADD', color: [0xfff6dc, 0xffd27a, 0xff9a3c, 0xe8561c, 0x8a2a0c, 0x2a0e06],
      scale: grow(easeOut2), alpha: fade((t) => (1 - t) ** 1.3),
    }),
    plasma: make(FX_TEX.fire, {
      blendMode: 'ADD', color: [0xffffff, 0xf0eaff, 0xc4abff, 0x8a5cff, 0x4a24c0, 0x140630],
      scale: grow(easeOut2), alpha: fade((t) => (1 - t) ** 1.3),
    }),
    smoke: make(FX_TEX.puff, { scale: grow(Math.sqrt), alpha: fade((t) => (1 - t) ** 1.3) }, smokeDepth),
    sparks: oriented(make(FX_TEX.streak, { blendMode: 'ADD', color: [0xffffff, 0xfff0c8, 0xffb050, 0xff7a2a, 0xb8400f], gravityY: 22 * PPM, ...streakOps }), true),
    arcs: oriented(make(FX_TEX.streak, { blendMode: 'ADD', color: [0xffffff, 0xeee6ff, 0xc4abff, 0x9a7bff, 0x4a2aa0], gravityY: 4 * PPM, ...streakOps }), true),
    cinders: make(FX_TEX.ember, {
      blendMode: 'ADD', color: [0xfff4c0, 0xffc060, 0xff8030, 0xc8401a, 0x501408], gravityY: 9 * PPM,
      scale: grow((t) => t), alpha: fade((t) => (t < 0.55 ? 1 : (1 - t) / 0.45)),
    }),
    rings: make(FX_TEX.ring, { blendMode: 'ADD', scale: grow(easeOut3), alpha: fade((t) => (1 - t) ** 1.6) }),
    flames: oriented(make(FX_TEX.flame, {
      blendMode: 'ADD',
      scaleX: { onEmit: () => 0, onUpdate: (p, k, t) => p.data.scaleX.min * (0.6 + 0.4 * (1 - t)) },
      scaleY: { onEmit: () => 0, onUpdate: (p, k, t) => p.data.scaleY.min * (1 - 0.9 * t) },
      alpha: fade((t) => 1 - t),
    }), false),

    /** Emit `n` particles from (x, y) px, each set up from `spec` (see the top of this file). */
    spray(em, x, y, n, spec) {
      n = Math.round(n);
      if (n < 1 || fx.off) return;
      cur = spec;
      // keyed (a kill's effects, scene.js): past the emitter's cap for a moment, never dropped under a busy fight.
      const cap = fx.keyed && em.maxAliveParticles;
      if (cap) em.maxAliveParticles = cap + n;
      em.emitParticleAt(x, y, n);
      if (cap) em.maxAliveParticles = cap;
      cur = null;
    },
    keyed: false,
    off: false,   // minimal graphics: no particles at all (spray does nothing)

    /** Scale every emitter's cap by q (1 full, 0.4 low). */
    setQuality(q) {
      for (const k in CAPS) fx[k].maxAliveParticles = Math.max(8, Math.round(CAPS[k] * q));
    },

    // ---- bars: soft lines of light (lances), pooled
    bar() {
      const img = bars.pop() || scene.add.image(0, 0, FX_TEX.bar).setOrigin(0, 0.5).setBlendMode(Phaser.BlendModes.ADD).setDepth(depth);
      return img.setAlpha(0).setVisible(true);   // unseen until placeBar lays it
    },
    /** Lay a bar from (x1, y1) to (x2, y2) px, `width` px across. */
    placeBar(img, x1, y1, x2, y2, width, color, alpha) {
      const dx = x2 - x1, dy = y2 - y1;
      img.setPosition(x1, y1);
      img.rotation = Math.atan2(dy, dx);
      img.setScale(Math.max(1, Math.hypot(dx, dy)) / FX_SIZE.barW, Math.max(0.05, width / FX_SIZE.barH));
      img.setTint(color);
      img.setAlpha(Math.max(0, Math.min(1, alpha)));
      return img;
    },
    dropBar(img) { img.setVisible(false); bars.push(img); },

    // ---- sprites: pooled additive images, laid fresh every frame
    /** Start a frame: every pooled image is free again. */
    frame() { for (let i = 0; i < all.length; i++) all[i].used = 0; },
    /**
     * A free image of texture `tex` at depth `d` for this frame (made if the pool has room, else null: the caller
     * skips it). It keeps whatever it was last set to: lay it with place(). `cap`: the most of them in the pool.
     */
    img(tex, d = depth, cap = SPRITE_CAP) {
      let byTex = pools.get(d);
      if (!byTex) pools.set(d, byTex = new Map());
      let p = byTex.get(tex);
      if (!p) { byTex.set(tex, p = { list: [], used: 0, shown: 0 }); all.push(p); }
      if (p.used >= p.list.length) {
        if (p.list.length >= cap) return null;
        p.list.push(scene.add.image(0, 0, tex).setBlendMode(Phaser.BlendModes.ADD).setDepth(d).setVisible(false));
      }
      return p.list[p.used++];
    },
    /** Lay a pooled image: position (px), angle, scale along and across, origin, tint, alpha. */
    place(im, x, y, rot, sx, sy, tint, alpha, ox = 0.5, oy = 0.5) {
      if (!im) return null;
      im.setPosition(x, y).setOrigin(ox, oy).setScale(sx, sy).setTint(tint).setAlpha(Math.max(0, Math.min(1, alpha)));
      im.rotation = rot;
      if (!im.visible) im.setVisible(true);
      return im;
    },
    /** End a frame: hide the pooled images nobody asked for. */
    endFrame() {
      // Only those the last frame used and this one did not can still be showing.
      for (let j = 0; j < all.length; j++) {
        const p = all[j];
        for (let i = p.used; i < p.shown; i++) if (p.list[i].visible) p.list[i].setVisible(false);
        p.shown = p.used;
      }
    },
  };
  fx.setQuality(1);
  return fx;
}
