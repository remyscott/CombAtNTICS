// Gallery of the kill-streak mastery skins (shared/cosmetics.js MASTERY): a row per weapon kind, a column per tier
// (stock, then tiers 1 to 3), drawn by the game's own renderer.
// ?weapons=  kind names, comma separated      ?paint=  a weapon paint's id, worn under the skin
// ?color=    the reactor colour (hex), which lights tier 3      ?ppm=  texture pixels a metre (the arena bakes at 64)

import Phaser from 'phaser';
import { MetalRenderer, METAL_RENDER_CONFIG, PPM } from '../js/render/metal.js';
import { viewLook } from '../js/scene.js';
import { KINDS } from '/shared/kinds.js';
import '/shared/parts/index.js';
import { shapeBounds } from '../js/render/textures.js';
import { MASTERY, masteryFinish, paintFinish, DEFAULT_ACCENT } from '/shared/cosmetics.js';

const params = new URLSearchParams(location.search);
const WEAPONS = (params.get('weapons') || 'sword,katana,gun,shotgun,plasmaGun').split(',').filter((k) => KINDS[k]);
const COLOR = params.has('color') ? parseInt(params.get('color'), 16) : DEFAULT_ACCENT;
const PAINT = params.get('paint') ? paintFinish(params.get('paint'), COLOR) : null;
const TEX = Number(params.get('ppm')) || 192;
const COL_M = 4.4, ROW_M = 1.8, LEN_M = 3.2;

class Gallery extends Phaser.Scene {
  create() {
    const metal = new MetalRenderer(this, { quality: 'high', atlasSize: 4096, backdrop: false });
    const cam = this.cameras.main;
    cam.setBackgroundColor(0x07090c);
    const label = (x, y, text, color = '#8fa3bd') => this.add.text(x * PPM, y * PPM, text, { font: '600 28px ui-monospace, Consolas, monospace', color }).setScale(0.5).setOrigin(0, 0.5);
    ['Stock', ...MASTERY.map((m) => `${m.name}: ${m.kills} kills`)].forEach((name, tier) => label(tier * COL_M, -1.2, name, '#cfe3ff'));
    WEAPONS.forEach((name, row) => {
      label(-3.4, row * ROW_M, name);
      // Every kind points along +x from its pivot at the core. Small guns are drawn larger, to be read.
      const b = shapeBounds(KINDS[name].look || KINDS[name].shapes), zoom = Math.min(2.4, LEN_M / (b.maxX - b.minX));
      for (let tier = 0; tier <= MASTERY.length; tier++) {
        const look = viewLook(KINDS[name], null, PAINT, null, masteryFinish(tier, COLOR));
        const key = `${look.key}|x${TEX}`;
        metal.textureJob(key, look.shapes, look.finish, TEX).run();
        const img = metal.sprite(key).setPosition((tier * COL_M - b.minX * zoom) * PPM, (row * ROW_M - ((b.minY + b.maxY) / 2) * zoom) * PPM).setDepth(10);
        img.setScale(img.scaleX * zoom);
      }
    });
    const w = MASTERY.length * COL_M + LEN_M, h = (WEAPONS.length - 1) * ROW_M;
    metal.light(0xfff2e0, 3 * w, 1.15).setPosition(0.2 * w * PPM, (h / 2 - 0.7 * w) * PPM).z = 0.5 * w * PPM;
    metal.light(0x9fc4ff, 2 * w, 0.8).setPosition(1.1 * w * PPM, (h / 2 + 0.4 * w) * PPM).z = 0.15 * w * PPM;
    const fit = () => { cam.setZoom(Math.min(this.scale.width / ((w + 4.6) * PPM), this.scale.height / ((h + 3.6) * PPM))); cam.centerOn((w / 2 - 1.5) * PPM, (h / 2 - 0.3) * PPM); };
    fit();
    this.scale.on('resize', fit);
    this.input.on('pointermove', (p) => { if (p.isDown) { cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom; cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom; } });
    this.input.on('wheel', (p, o, dx, dy) => cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.2, 12)));
    this.metal = metal;
    window.__ready = true;
  }
  update(t, dt) { this.metal?.update(t, dt); }
}

new Phaser.Game({
  type: Phaser.WEBGL, parent: 'game', backgroundColor: '#05060a',
  scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
  render: METAL_RENDER_CONFIG, scene: Gallery,
});
