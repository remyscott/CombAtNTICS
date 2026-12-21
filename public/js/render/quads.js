// MetalQuads: a game object that feeds arbitrary lit, atlas-textured quads
// straight into the metal batch handler. Used for terrain (static quads) and
// the backdrop (an endless hashed grid generated for whatever is in view).
// It never breaks the batch it shares with ordinary metal sprites.

import Phaser from 'phaser';
import { HANDLER_NAME } from './pipeline.js';

const GameObject = Phaser.GameObjects.GameObject;
const Components = Phaser.GameObjects.Components;
const TransformMatrix = Components.TransformMatrix;

const STRIDE = 21; // 8 pos, 8 uv, rot, 4 aabb

// Packs one quad onto `into` ({ data32, frames, count }), growing its buffer as needed.
function packQuad(into, frame, p, uv, rotation) {
  if ((into.count + 1) * STRIDE > into.data32.length) {
    const bigger = new Float32Array(into.data32.length * 2);
    bigger.set(into.data32);
    into.data32 = bigger;
  }
  const d = into.data32, o = into.count * STRIDE;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < 4; i++) {
    const x = p[i * 2], y = p[i * 2 + 1];
    d[o + i * 2] = x; d[o + i * 2 + 1] = y;
    d[o + 8 + i * 2] = frame.u0 + (frame.u1 - frame.u0) * uv[i * 2];
    d[o + 9 + i * 2] = frame.v0 + (frame.v1 - frame.v0) * uv[i * 2 + 1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  d[o + 16] = rotation || 0;
  d[o + 17] = minX; d[o + 18] = minY; d[o + 19] = maxX; d[o + 20] = maxY;
  into.frames[into.count++] = frame;
}

// Quads laid ahead and not drawn (buildTerrain takes one as its layer), to be put on a MetalQuads with setQuads: the
// Drift keeps one of these for each chunk of a square's rock, so a dig lays the chunks it reached and no others.
export class QuadList {
  constructor() { this.data32 = new Float32Array(STRIDE * 32); this.frames = []; this.count = 0; }
  addQuad(frame, p, uv, rotation) { packQuad(this, frame, p, uv, rotation); return this; }
  setDepth() { return this; }
}

export const MetalQuads = new Phaser.Class({
  Extends: GameObject,

  Mixins: [Components.BlendMode, Components.Depth, Components.Visible],

  initialize: function MetalQuads(scene) {
    GameObject.call(this, scene, 'MetalQuads');
    this.handler = scene.sys.renderer.renderNodes.getNode(HANDLER_NAME);
    /** Scroll factor applied to the whole layer (1 = world locked). */
    this.parallax = 1;
    /** The whole layer moved by this much, px (a door sliding away). */
    this.ox = 0; this.oy = 0;
    this.tint = 0xffffff;
    this.alpha = 1;
    /** Optional (x, y) => 0..1, layer px: how much of the static quads shows, corner by corner (render/deckfade.js). */
    this.fader = null;
    this.data32 = new Float32Array(STRIDE * 64);
    this.frames = [];
    this.count = 0;
    /** Optional (layer, x0, y0, x1, y1) => void, called each render with the visible layer-space rect. */
    this.generator = null;
    this._matrix = new TransformMatrix();
    this._pt = new Phaser.Math.Vector2();
    this._lighting = {
      normalGLTexture: null,
      normalMapRotation: 0,
      selfShadow: { enabled: false, penumbra: 0, diffuseFlatThreshold: 0 }
    };
    this._options = { multiTexturing: false, lighting: this._lighting, smoothPixelArt: false };
    this._m = [1, 0, 0, 1, 0, 0];
    this._ctx = null;
    this.drawn = 0;
  },

  /**
   * Store a static quad. Corners are world px in ring order (TL, BL, BR, TR);
   * uvs are 0..1 inside `frame` (an atlas entry) in the same order.
   */
  addQuad: function (frame, p, uv, rotation) { packQuad(this, frame, p, uv, rotation); return this; },

  /**
   * Make the static quads those of `lists` (QuadLists, never this layer itself), one after another in the order given,
   * in place of what the layer had: a piece of the Drift's ground built again is swapped in between two frames.
   */
  setQuads: function (lists) {
    let n = 0;
    for (const l of lists) n += l.count;
    if (n * STRIDE > this.data32.length || n * STRIDE * 4 < this.data32.length) this.data32 = new Float32Array(Math.max(STRIDE * 64, n * STRIDE * 1.25) | 0);
    const d = this.data32, frames = new Array(n);
    let q = 0;
    for (const l of lists) {
      d.set(l.data32.subarray(0, l.count * STRIDE), q * STRIDE);
      for (let i = 0; i < l.count; i++) frames[q + i] = l.frames[i];
      q += l.count;
    }
    this.frames = frames;
    this.count = n;
    return this;
  },

  /** Emit one axis-aligned quad right now. Only valid inside `generator`. */
  emitRect: function (frame, x, y, w, h, tint) {
    const m = this._m;
    const x1 = x + w, y1 = y + h;
    this._lighting.normalGLTexture = frame.normalSource.glTexture;
    this._lighting.normalMapRotation = 0;
    const t = tint === undefined ? this._tint32 : ((0xff000000 | tint) >>> 0);
    this.handler.batchWithUV(
      this._ctx, frame.source.glTexture,
      m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5],
      m[0] * x + m[2] * y1 + m[4], m[1] * x + m[3] * y1 + m[5],
      m[0] * x1 + m[2] * y + m[4], m[1] * x1 + m[3] * y + m[5],
      m[0] * x1 + m[2] * y1 + m[4], m[1] * x1 + m[3] * y1 + m[5],
      frame.u0, frame.v0, frame.u0, frame.v1, frame.u1, frame.v0, frame.u1, frame.v1,
      0, t, t, t, t, this._options
    );
    this.drawn++;
  },

  /** emitRect with its left edge at alpha aL and its right edge at aR (0..1): one layer fading into what is under it. */
  emitRectFade: function (frame, x, y, w, h, tint, aL, aR) {
    const m = this._m;
    const x1 = x + w, y1 = y + h;
    this._lighting.normalGLTexture = frame.normalSource.glTexture;
    this._lighting.normalMapRotation = 0;
    const c = tint === undefined ? this.tint : tint;
    const l = ((((aL * this.alpha * 255) & 255) << 24) | c) >>> 0, r = ((((aR * this.alpha * 255) & 255) << 24) | c) >>> 0;
    this.handler.batchWithUV(
      this._ctx, frame.source.glTexture,
      m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5],
      m[0] * x + m[2] * y1 + m[4], m[1] * x + m[3] * y1 + m[5],
      m[0] * x1 + m[2] * y + m[4], m[1] * x1 + m[3] * y + m[5],
      m[0] * x1 + m[2] * y1 + m[4], m[1] * x1 + m[3] * y1 + m[5],
      frame.u0, frame.v0, frame.u0, frame.v1, frame.u1, frame.v0, frame.u1, frame.v1,
      0, l, l, r, r, this._options
    );
    this.drawn++;
  },

  renderWebGL: function (renderer, src, drawingContext) {
    const camera = drawingContext.camera;
    camera.addToRenderList(src);
    const mat = src._matrix.copyWithScrollFactorFrom(
      camera.getViewMatrix(!drawingContext.useCanvas),
      camera.scrollX, camera.scrollY, src.parallax, src.parallax
    );
    const mm = mat.matrix, m = src._m;
    m[0] = mm[0]; m[1] = mm[1]; m[2] = mm[2]; m[3] = mm[3]; m[4] = mm[4] + mm[0] * src.ox + mm[2] * src.oy; m[5] = mm[5] + mm[1] * src.ox + mm[3] * src.oy;

    // Visible rectangle in layer space.
    const pt = src._pt;
    const W = drawingContext.width, H = drawingContext.height;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 4; i++) {
      mat.applyInverse(i & 1 ? W : 0, i & 2 ? H : 0, pt);
      if (pt.x < x0) x0 = pt.x; if (pt.x > x1) x1 = pt.x;
      if (pt.y < y0) y0 = pt.y; if (pt.y > y1) y1 = pt.y;
    }

    x0 -= src.ox; x1 -= src.ox; y0 -= src.oy; y1 -= src.oy;

    src._ctx = drawingContext;
    src._tint32 = ((((src.alpha * 255) & 255) << 24) | src.tint) >>> 0;
    src.drawn = 0;

    if (src.generator) src.generator(src, x0, y0, x1, y1);

    const d = src.data32, frames = src.frames, handler = src.handler;
    const lighting = src._lighting, options = src._options, t = src._tint32, fader = src.fader;
    const faded = (x, y) => ((((src.alpha * fader(x, y) * 255) & 255) << 24) | src.tint) >>> 0;
    for (let q = 0, o = 0; q < src.count; q++, o += STRIDE) {
      if (d[o + 17] > x1 || d[o + 19] < x0 || d[o + 18] > y1 || d[o + 20] < y0) continue;
      const frame = frames[q];
      let tl = t, bl = t, br = t, tr = t;
      if (fader) { tl = faded(d[o], d[o + 1]); bl = faded(d[o + 2], d[o + 3]); br = faded(d[o + 4], d[o + 5]); tr = faded(d[o + 6], d[o + 7]); }
      lighting.normalGLTexture = frame.normalSource.glTexture;
      lighting.normalMapRotation = d[o + 16];
      handler.batchWithUV(
        drawingContext, frame.source.glTexture,
        m[0] * d[o] + m[2] * d[o + 1] + m[4], m[1] * d[o] + m[3] * d[o + 1] + m[5],
        m[0] * d[o + 2] + m[2] * d[o + 3] + m[4], m[1] * d[o + 2] + m[3] * d[o + 3] + m[5],
        m[0] * d[o + 6] + m[2] * d[o + 7] + m[4], m[1] * d[o + 6] + m[3] * d[o + 7] + m[5],
        m[0] * d[o + 4] + m[2] * d[o + 5] + m[4], m[1] * d[o + 4] + m[3] * d[o + 5] + m[5],
        d[o + 8], d[o + 9], d[o + 10], d[o + 11], d[o + 14], d[o + 15], d[o + 12], d[o + 13],
        0, tl, bl, tr, br, options
      );
      src.drawn++;
    }
    src._ctx = null;
  }
});
