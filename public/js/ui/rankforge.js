// The rank forge: one small Phaser game, off screen, that renders every rank chip in use (render/rankchips.js) with
// the game's metal renderer: normal-mapped metal, lights circling each chip, glowing cores, bloom. Each chip has a
// cell of the game's canvas; after every frame the badges on the page (ui/rankbadge.js) copy their cell (a GPU-side
// drawImage, as ui/preview-stage.js does for the hangar). The loop sleeps whenever no badge is on screen.
//
// Loaded on demand (it brings Phaser with it): until it is up, and wherever WebGL is not to be had, a badge shows its
// flat drawing (shared/rankart.js).
//
// createForge() -> Promise<{
//   cell(key, tier, division) -> { x, y, w, h } | null   the chip's rectangle in `canvas` (device px); it is built
//                                                         on first asking and drawn from the next frame (null: full)
//   ready(key) -> boolean       its chip has been drawn at least once
//   canvas                      the game's canvas, to copy from inside onFrame
//   onFrame(fn)                 fn() right after each rendered frame
//   wake(), sleep()             run / stop the loop
//   still                       true when motion is reduced: lit, but nothing moves (a few frames per wake)
// }>
import Phaser from 'phaser';
import { MetalRenderer } from '/js/render/metal.js';
import { pillSpec, CELL } from '/js/render/rankchips.js';
import { reducedMotion } from './dom.js';

const PX = 32;                         // world px per metre (the metal renderer's)
const COLS = 5, ROWS = 8;              // room for every step of the ladder and the unranked chip
const CW = CELL.w * PX, CH = CELL.h * PX;
const MAX_LIGHTS = 64;

export function createForge() {
  return new Promise((resolve, reject) => {
    const holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden';
    document.body.append(holder);
    const still = reducedMotion();
    const chips = new Map();           // key -> { index, rect, parts, lamp, lights, glow, spec, drawn, cx, cy }
    const pending = [];                // chips asked for, not built yet (one a frame: a bake takes a few ms)
    const frameFns = new Set();
    let game = null, metal = null, scene = null, awake = true, stillFrames = 0;

    function build(chip) {
      const { spec, cx, cy } = chip;
      let depth = chip.index * 40 + 1;
      for (const l of spec.layers) {
        const key = `rank:${chip.tier}:${l.id}`;
        let img;
        if (l.emissive != null) img = metal.emissive(key, l.shapes, l.emissive);
        else { metal.texture(key, l.shapes, l.finish); img = metal.sprite(key); }
        const k = l.k || 1;          // a crest with less on it is drawn larger, to fill its end of the pill
        img.setScale(img.scaleX * k, img.scaleY * k);
        img.setPosition(cx + ((l.ox || 0) + (l.x || 0) * k) * PX, cy + (l.y || 0) * PX * k).setDepth(depth++);
        chip.parts.push({ img, l, sy: img.scaleY });
      }
      // The crest's heart: its own lights circle it. The white lamp sweeps the whole pill, end to end.
      const hx = cx + spec.ox * PX, hy = cy + spec.cy * PX * (spec.scale || 1);
      chip.lamp = { light: metal.light(0xffffff, 4.6, spec.lamp * 2.1), hx: cx, hy: cy - 0.5 * PX, rx: 3.3, ry: 0.9, rate: 0.9, phase: chip.index * 1.7 };
      for (const d of spec.lights) chip.lights.push({ light: metal.light(d.color, d.radius, d.intensity), hx, hy, rx: d.orbit, ry: d.orbit * 0.8, rate: d.rate, phase: d.phase + chip.index });
      if (spec.glow) {
        chip.glow = metal.glow(spec.glow.color, spec.glow.radius, { intensity: spec.glow.intensity, depth: depth + 1, lightRadius: spec.glow.radius * 1.6, halo: spec.glow.radius * 0.55, core: false });
        chip.glow.setPosition(hx, hy);
      }
      place(chip, still ? 0.6 : scene.time.now / 1000);
    }

    // Where everything of a chip is at time t (seconds).
    function place(chip, t) {
      for (const p of chip.parts) {
        const l = p.l;
        if (l.spin) p.img.rotation = l.spin * t;
        if (l.swing) p.img.rotation = Math.sin(t * l.swing.rate) * l.swing.amp;
        if (l.squash) p.img.scaleY = p.sy * (1 - l.squash.amp * (0.5 + 0.5 * Math.sin(t * l.squash.rate)));
        if (l.pulse) {
          const k = l.pulse.min + (l.pulse.max - l.pulse.min) * (0.5 + 0.5 * Math.sin(t * l.pulse.rate + (l.pulse.phase || 0)));
          const v = Math.round(255 * k);
          p.img.setTint((v << 16) | (v << 8) | v);
        }
      }
      const orbit = (o) => {
        const a = o.phase + t * o.rate;
        o.light.setPosition(o.hx + Math.cos(a) * o.rx * PX, o.hy + Math.sin(a) * o.ry * PX);
      };
      orbit(chip.lamp);
      chip.lights.forEach(orbit);
      if (chip.glow && chip.spec.glow.pulse) {
        const g = chip.spec.glow, q = g.pulse;
        chip.glow.setIntensity(g.intensity * (q.min + (q.max - q.min) * (0.5 + 0.5 * Math.sin(t * q.rate))));
      }
    }

    class Forge extends Phaser.Scene {
      constructor() { super({ key: 'forge' }); }
      create() {
        try {
          scene = this;
          metal = new MetalRenderer(this, { quality: 'high', backdrop: false, ambient: 0x565c6a, maxLights: { high: MAX_LIGHTS, low: 16 } });
          metal.tuning.post.vignette = 0;
          metal.tuning.post.dither = 0;
          metal.tuning.post.keepAlpha = true;   // the chips are copied onto the page: nothing behind them
          metal.tuning.post.bloomWide = 0.18;   // a wide bloom would wash into the cells next door
          resolve(api);
        } catch (e) { reject(e); setTimeout(() => game.destroy(true)); }
      }
      update(time, delta) {
        const next = pending.shift();
        if (next) build(next);
        if (!still) { const t = time / 1000; for (const c of chips.values()) if (c.parts.length) place(c, t); }
        metal.update(time, delta);
      }
    }

    const api = {
      still,
      get canvas() { return game.canvas; },
      cell(key, tier, division) {
        let chip = chips.get(key);
        if (!chip) {
          const index = chips.size;
          if (index >= COLS * ROWS) return null;
          const col = index % COLS, row = Math.floor(index / COLS);
          chip = { index, tier, spec: pillSpec(tier, division), parts: [], lights: [], lamp: null, glow: null, drawn: false,
            cx: (col + 0.5) * CW, cy: (row + 0.5) * CH, rect: { x: col * CW, y: row * CH, w: CW, h: CH } };
          chips.set(key, chip);
          pending.push(chip);
          api.wake();
        }
        return chip.rect;
      },
      ready(key) { return !!chips.get(key)?.drawn; },
      onFrame(fn) { frameFns.add(fn); return () => frameFns.delete(fn); },
      wake() { stillFrames = 6; if (!awake) { awake = true; game.loop.wake(); } },
      sleep() { if (awake && !pending.length) { awake = false; game.loop.sleep(); } },
    };

    try {
      game = new Phaser.Game({
        type: Phaser.WEBGL, parent: holder, width: COLS * CW, height: ROWS * CH, transparent: true, banner: false,
        scale: { mode: Phaser.Scale.NONE, autoCenter: Phaser.Scale.NO_CENTER },
        render: { antialias: true, powerPreference: 'low-power', ...MetalRenderer.renderConfig, maxLights: MAX_LIGHTS },
        fps: { limit: 30 },
        input: { keyboard: false, mouse: false, touch: false, gamepad: false },
        audio: { noAudio: true },
        scene: Forge,
      });
      game.events.on('postrender', () => {
        for (const c of chips.values()) if (c.parts.length) c.drawn = true;
        for (const fn of frameFns) fn();
        if (still && !pending.length && --stillFrames <= 0) api.sleep();
      });
    } catch (e) { reject(e); }
  });
}
