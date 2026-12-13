// Dynamic texture atlas for baked metal maps. Every page is three canvases of
// the same layout: diffuse (the Phaser texture), normal (its data source, so
// Phaser's lighting finds it), and material (a sibling texture the metal batch
// handler binds on a third unit). Keeping every part on one page is what lets
// hundreds of differently textured lit sprites share a single draw call.

const GUTTER = 2;

function makeCanvas(size, fill) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, size, size); }
  return { c, ctx };
}

class Page {
  constructor(textures, key, size) {
    this.key = key;
    this.size = size;
    this.diffuse = makeCanvas(size, null);
    this.normal = makeCanvas(size, 'rgb(128,128,255)');
    this.material = makeCanvas(size, 'rgb(0,255,0)');
    this.x = GUTTER; this.y = GUTTER; this.rowH = 0;
    this.dirty = true;
    this.texture = textures.addCanvas(key, this.diffuse.c);
    this.texture.setDataSource(this.normal.c);
    this.matTexture = textures.addCanvas(key + '-mat', this.material.c);
    this.link();
  }

  link() {
    // The batch handler only ever sees the diffuse GL texture; hang the
    // material source off it so it can find the matching page.
    const gl = this.texture.source[0].glTexture;
    if (gl) gl.metalMat = this.matTexture.source[0];
  }

  alloc(w, h, extrude) {
    const fw = w + extrude * 2, fh = h + extrude * 2;
    if (this.x + fw + GUTTER > this.size) { this.x = GUTTER; this.y += this.rowH + GUTTER; this.rowH = 0; }
    if (this.y + fh + GUTTER > this.size) return null;
    const pos = { x: this.x + extrude, y: this.y + extrude };
    this.x += fw + GUTTER;
    if (fh > this.rowH) this.rowH = fh;
    return pos;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.texture.refresh();
    this.texture.dataSource[0].update();
    this.matTexture.refresh();
    this.link();
  }
}

function put(layer, data, w, h, x, y, extrude) {
  layer.ctx.putImageData(new ImageData(data, w, h), x, y);
  if (extrude) {
    const c = layer.c, ctx = layer.ctx;
    // Clear first: drawImage blends, and the destination must be replaced.
    for (let e = 1; e <= extrude; e++) {
      ctx.clearRect(x, y - e, w, 1); ctx.drawImage(c, x, y, w, 1, x, y - e, w, 1);
      ctx.clearRect(x, y + h - 1 + e, w, 1); ctx.drawImage(c, x, y + h - 1, w, 1, x, y + h - 1 + e, w, 1);
    }
    for (let e = 1; e <= extrude; e++) {
      ctx.clearRect(x - e, y - extrude, 1, h + extrude * 2);
      ctx.drawImage(c, x, y - extrude, 1, h + extrude * 2, x - e, y - extrude, 1, h + extrude * 2);
      ctx.clearRect(x + w - 1 + e, y - extrude, 1, h + extrude * 2);
      ctx.drawImage(c, x + w - 1, y - extrude, 1, h + extrude * 2, x + w - 1 + e, y - extrude, 1, h + extrude * 2);
    }
  }
}

// `owner` is a scene or the game itself: pages live in the game's texture manager either way, so an atlas made
// from the game outlives any scene (render/store.js keeps one for the whole session).
export class MetalAtlas {
  constructor(owner, { size = 2048, prefix = 'metal-atlas' } = {}) {
    this.textures = owner.textures;
    const renderer = owner.sys ? owner.sys.renderer : owner.renderer;
    const max = renderer.getMaxTextureSize ? renderer.getMaxTextureSize() : 2048;
    this.size = Math.min(size, max);
    this.prefix = prefix + '-' + (MetalAtlas._n = (MetalAtlas._n || 0) + 1);
    this.pages = [];
  }

  /** Largest baked map that fits on a page. */
  get maxFrame() { return this.size - GUTTER * 2 - 8; }

  /**
   * Add baked maps as a frame. Returns { atlasKey, frame, source, normalSource,
   * u0, v0, u1, v1 } (UVs are for quad submitters that bypass Phaser sprites).
   */
  add(name, baked, extrude = 0) {
    const { w, h } = baked;
    let page = null, pos = null;
    for (const p of this.pages) {
      pos = p.alloc(w, h, extrude);
      if (pos) { page = p; break; }
    }
    if (!page) {
      page = new Page(this.textures, this.prefix + '-' + this.pages.length, this.size);
      this.pages.push(page);
      pos = page.alloc(w, h, extrude);
      if (!pos) throw new Error('MetalAtlas: texture ' + name + ' (' + w + 'x' + h + ') does not fit an atlas page');
    }
    put(page.diffuse, baked.diffuse, w, h, pos.x, pos.y, extrude);
    put(page.normal, baked.normal, w, h, pos.x, pos.y, extrude);
    put(page.material, baked.material, w, h, pos.x, pos.y, extrude);
    page.dirty = true;
    const frame = page.texture.add(name, 0, pos.x, pos.y, w, h);
    return {
      atlasKey: page.key,
      frame: name,
      source: page.texture.source[0],
      normalSource: page.texture.dataSource[0],
      u0: frame.u0, v0: frame.v0, u1: frame.u1, v1: frame.v1
    };
  }

  flush() {
    for (const p of this.pages) p.flush();
  }

  /** Upload one page that has changed (a whole page each time: three 2048² textures); false if none had. */
  flushOne() {
    for (const p of this.pages) if (p.dirty) { p.flush(); return true; }
    return false;
  }

  destroy() {
    const tm = this.textures;
    for (const p of this.pages) {
      if (tm.exists(p.key)) tm.remove(p.key);
      if (tm.exists(p.key + '-mat')) tm.remove(p.key + '-mat');
    }
    this.pages.length = 0;
  }
}
