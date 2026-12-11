// Procedural industrial backdrop: a far wall of dark plates, a nearer lattice
// of girders, and a few dim lamps hanging off the girders. Both layers are lit
// by the same lights and shader as the foreground (so explosions light the
// wall) and scroll with slight parallax. Endless: cells are generated from a
// hash for whatever the camera can see.

import { hash2 } from './noise.js';
import { bakeTile, bakePart, bakeEmissive } from './textures.js';
import { MetalQuads } from './quads.js';

const TILE_PX = 192;

export class Backdrop {
  constructor(mr, opts = {}) {
    this.mr = mr;
    const o = this.opts = Object.assign({
      depth: -100,
      cell: 6,              // metres per backdrop cell
      wallParallax: 0.8,
      girderParallax: 0.9,
      // The backdrop must stay well below the action in brightness and
      // contrast: dark tint, little rust, low parallax-distance detail.
      wallTint: 0xb4bccc,
      girderTint: 0x6a7280,
      lamps: 6,             // max simultaneously lit lamps
      lampColors: [0xffb866, 0xffb866, 0x9fd4ff],
      lampIntensity: 0.9,
      seed: 5
    }, opts);

    const scene = mr.scene;
    const ppmTile = TILE_PX / o.cell;
    const C = this.cellPx = o.cell * mr.ppm;
    const seed = o.seed;

    // ---- far wall
    const wallFrames = [];
    const rusts = [0, 0, 0.02, 0.04, 0.07, 0.1];
    for (let i = 0; i < rusts.length; i++) {
      const baked = bakeTile({ metal: 'wall', rust: rusts[i], seed: seed * 13 + i * 5 + 1 }, TILE_PX, ppmTile, { vents: true });
      wallFrames.push(mr.atlas.add('bd-wall-' + seed + '-' + i, baked, 2));
    }
    const wall = this.wall = new MetalQuads(scene);
    wall.parallax = o.wallParallax;
    wall.tint = o.wallTint;
    wall.setDepth(o.depth);
    wall.generator = (layer, x0, y0, x1, y1) => {
      const cx0 = Math.floor(x0 / C), cx1 = Math.floor(x1 / C);
      const cy0 = Math.floor(y0 / C), cy1 = Math.floor(y1 / C);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4000) return;
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const f = wallFrames[Math.floor(hash2(cx, cy, seed) * wallFrames.length)];
          layer.emitRect(f, cx * C, cy * C, C, C);
        }
      }
    };
    scene.add.existing(wall);

    // ---- girders
    const clip = { minX: 0, minY: 0, maxX: o.cell, maxY: o.cell, maxDepth: 0.5 * ppmTile };
    const c = o.cell, mid = c / 2, hw = 0.42;
    const colShape = { t: 'poly', pts: [[mid - hw, -2], [mid + hw, -2], [mid + hw, c + 2], [mid - hw, c + 2]] };
    const beamShape = { t: 'poly', pts: [[-2, mid - hw], [c + 2, mid - hw], [c + 2, mid + hw], [-2, mid + hw]] };
    const g = 0.95;
    const gusset = { t: 'poly', pts: [[mid - g, mid - g * 0.6], [mid - g * 0.6, mid - g], [mid + g * 0.6, mid - g], [mid + g, mid - g * 0.6], [mid + g, mid + g * 0.6], [mid + g * 0.6, mid + g], [mid - g * 0.6, mid + g], [mid - g, mid + g * 0.6]] };
    const fin = (s, rust) => ({ metal: 'dark', rust: rust * 0.5, detail: 'plate', seed: seed * 17 + s });
    const girder = (name, shapes, f) => mr.atlas.add('bd-' + name + '-' + seed, bakePart(shapes, f, ppmTile, clip), 2);
    const colFrames = [girder('col0', [colShape], fin(1, 0.25)), girder('col1', [colShape], fin(2, 0.5))];
    const beamFrames = [girder('beam0', [beamShape], fin(3, 0.3)), girder('beam1', [beamShape], fin(4, 0.55))];
    const crossFrame = girder('cross', [colShape, beamShape, gusset], fin(5, 0.35));

    const lampW = 1.0, lampH = 0.2;
    const lampShape = [{ t: 'poly', pts: [[-lampW / 2, 0], [lampW / 2, 0], [lampW / 2, lampH], [-lampW / 2, lampH]] }];
    const lampFrames = o.lampColors.map((col, i) => mr.atlas.add('bd-lamp-' + seed + '-' + i, bakeEmissive(lampShape, col, mr.texPPM), 0));
    const lampWpx = (lampW + 6 / mr.texPPM) * mr.ppm, lampHpx = (lampH + 6 / mr.texPPM) * mr.ppm;

    this.colEvery = 4;
    this.beamEvery = 3;
    const girders = this.girders = new MetalQuads(scene);
    girders.parallax = o.girderParallax;
    girders.tint = o.girderTint;
    girders.setDepth(o.depth + 1);
    girders.generator = (layer, x0, y0, x1, y1) => {
      const cx0 = Math.floor(x0 / C), cx1 = Math.floor(x1 / C);
      const cy0 = Math.floor(y0 / C), cy1 = Math.floor(y1 / C);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4000) return;
      for (let cy = cy0; cy <= cy1; cy++) {
        const beam = this.isBeam(cy);
        for (let cx = cx0; cx <= cx1; cx++) {
          const col = this.isCol(cx);
          if (!beam && !col) continue;
          const v = hash2(cx, cy, seed + 9) < 0.5 ? 0 : 1;
          const f = beam && col ? crossFrame : beam ? beamFrames[v] : colFrames[v];
          layer.emitRect(f, cx * C, cy * C, C, C);
          const lamp = beam ? this.lampAt(cx, cy) : -1;
          if (lamp >= 0) {
            layer.emitRect(lampFrames[lamp], cx * C + C / 2 - lampWpx / 2, cy * C + C / 2 + hw * mr.ppm, lampWpx, lampHpx, 0xffffff);
          }
        }
      }
    };
    scene.add.existing(girders);

    this.lampY = C / 2 + (hw + lampH) * mr.ppm;
    this.pool = [];
    this.setLampCount(o.lamps);
  }

  isCol(cx) { return ((cx % this.colEvery) + this.colEvery) % this.colEvery === 0; }
  isBeam(cy) { return ((cy % this.beamEvery) + this.beamEvery) % this.beamEvery === 0; }

  /** Lamp colour index for a beam cell, or -1. */
  lampAt(cx, cy) {
    if (cx & 1 || this.isCol(cx)) return -1;
    const h = hash2(cx, cy, this.opts.seed + 41);
    if (h < 0.42) return -1;
    return Math.floor(((h - 0.42) / 0.58) * this.opts.lampColors.length * 0.999);
  }

  setLampCount(n) {
    const o = this.opts;
    while (this.pool.length > n) this.pool.pop().destroy();
    while (this.pool.length < n) {
      const gl = this.mr.glow(0xffffff, 1.7, { light: true, intensity: o.lampIntensity, depth: o.depth + 2, lightRadius: 9.5, core: false });
      gl.setVisible(false);
      this.pool.push(gl);
    }
  }

  update() {
    const cam = this.mr.camera;
    const p = this.opts.girderParallax;
    const C = this.cellPx;
    const wv = cam.worldView;
    // layer = world - scroll * (1 - p)
    const ox = cam.scrollX * (1 - p), oy = cam.scrollY * (1 - p);
    const margin = 6 * this.mr.ppm;
    const x0 = wv.x - ox - margin, x1 = wv.right - ox + margin;
    const y0 = wv.y - oy - margin, y1 = wv.bottom - oy + margin;
    const midX = wv.centerX - ox, midY = wv.centerY - oy;
    const found = [];
    const cx0 = Math.floor(x0 / C), cx1 = Math.floor(x1 / C);
    const cy0 = Math.floor(y0 / C), cy1 = Math.floor(y1 / C);
    if ((cx1 - cx0) * (cy1 - cy0) < 4000) {
      for (let cy = cy0; cy <= cy1; cy++) {
        if (!this.isBeam(cy)) continue;
        for (let cx = cx0; cx <= cx1; cx++) {
          const lamp = this.lampAt(cx, cy);
          if (lamp < 0) continue;
          const lx = cx * C + C / 2, ly = cy * C + this.lampY;
          found.push({ lx, ly, lamp, d: (lx - midX) * (lx - midX) + (ly - midY) * (ly - midY) });
        }
      }
    }
    found.sort((a, b) => a.d - b.d);
    for (let i = 0; i < this.pool.length; i++) {
      const gl = this.pool[i], f = found[i];
      if (!f) { gl.setVisible(false); continue; }
      gl.setVisible(true);
      gl.setColor(this.opts.lampColors[f.lamp]);
      gl.setPosition(f.lx + ox, f.ly + oy);
    }
  }

  destroy() {
    this.setLampCount(0);
    this.wall.destroy();
    this.girders.destroy();
  }
}
