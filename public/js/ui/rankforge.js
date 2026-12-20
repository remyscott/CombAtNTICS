// The rank forge: one small Phaser game, off screen, that renders rank chips (render/rankchips.js) with the game's
// metal renderer: normal-mapped metal, lights circling each chip, glowing cores, bloom.
//
// Its canvas has room for a few chips at a time. A chip is built in a free cell, its picture is taken once (its
// still: one image shared by every badge of that step, however many there are), and it is dropped again. Only a chip
// some large badge shows moving (ui/rankbadge.js) keeps its cell; that badge copies it after every frame. With
// nothing to take and nothing moving the loop sleeps, so a page of small badges costs no frames at all.
//
// Loaded on demand (it brings Phaser with it): until it is up, and wherever WebGL is not to be had, a badge shows its
// flat drawing (shared/rankart.js).
//
// createForge() -> Promise<{
//   still(key, tier, division, crest) -> url | null   the chip's picture (crest: its middle alone); if there is none
//                                                     yet it is taken in the next frames, and onStill says when
//   live(key, tier, division) -> { x, y, w, h } | null   the moving chip's rectangle in `canvas` (device px). Ask
//                                                     again every frame to keep it; null: not there (yet), or no room
//   canvas                      the game's canvas, to copy from inside onFrame
//   onStill(fn), onFrame(fn)    fn(key) when a still is ready; fn() right after each rendered frame
//   wake()                      run the loop (it sleeps by itself)
// }>
import Phaser from 'phaser';
import { MetalRenderer } from '/js/render/metal.js';
import { pillSpec, CELL } from '/js/render/rankchips.js';

const PX = 32;                         // world px per metre (the metal renderer's)
const COLS = 4, ROWS = 3;              // the chips it can hold at once
const LINGER = 20;                     // frames a moving chip nobody asks for any more keeps its cell
const CW = CELL.w * PX, CH = CELL.h * PX;
const MAX_LIGHTS = 64;

export function createForge() {
  return new Promise((resolve, reject) => {
    const holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden';
    document.body.append(holder);
    const chips = new Map();           // key -> { index (its cell), rect, parts, lamp, lights, glow, spec, age, idle, cx, cy }
    const stills = new Map();          // key -> { pill, crest } (blob URLs), or null while they are being made
    const queue = new Map();           // key -> { tier, division }: stills to take (one built a frame: a bake takes a few ms)
    const wanted = new Map();          // the same, for moving chips without a cell
    const frameFns = new Set(), stillFns = new Set();
    let game = null, metal = null, scene = null, awake = true;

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
      place(chip, 0.6, true);
    }

    function drop(key) {
      const c = chips.get(key);
      for (const p of c.parts) p.img.destroy();
      for (const o of [c.lamp, ...c.lights]) metal.removeLight(o.light);
      c.glow?.destroy();
      chips.delete(key);
    }

    // Build the next chip asked for, if there is a cell for it. A still goes before anything that only wants to move.
    function next() {
      const from = queue.size ? queue : wanted;
      const [key, step] = from.entries().next().value || [];
      if (!key) return;
      if (chips.size >= COLS * ROWS) {
        const idle = [...chips].find(([, c]) => c.taken && (c.idle > 0 || from === queue));
        if (!idle) return;
        drop(idle[0]);
      }
      from.delete(key);
      if (chips.has(key)) return;
      const used = new Set([...chips.values()].map((c) => c.index));
      let index = 0;
      while (used.has(index)) index++;
      const col = index % COLS, row = Math.floor(index / COLS);
      const chip = { index, tier: step.tier, spec: pillSpec(step.tier, step.division), parts: [], lights: [], lamp: null, glow: null, age: 0, idle: 0, taken: stills.has(key),
        cx: (col + 0.5) * CW, cy: (row + 0.5) * CH, rect: { x: col * CW, y: row * CH, w: CW, h: CH } };
      chips.set(key, chip);
      build(chip);
    }

    // Take a chip's picture out of the frame just drawn: the whole pill, and the crest alone (its middle, 8 : 9).
    function take(key, { rect }) {
      stills.set(key, null);
      const shot = (w) => new Promise((done) => {
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = rect.h;
        cv.getContext('2d').drawImage(game.canvas, rect.x + (rect.w - w) / 2, rect.y, w, rect.h, 0, 0, w, rect.h);
        cv.toBlob((b) => done(b && URL.createObjectURL(b)));
      });
      Promise.all([shot(rect.w), shot(rect.h * 8 / 9)]).then(([pill, crest]) => {
        if (!pill || !crest) return;
        stills.set(key, { pill, crest });
        for (const fn of stillFns) fn(key);
      });
    }

    // Where everything of a chip is at time t (seconds). pose: as its still is taken, the lamp up and to the left.
    function place(chip, t, pose = false) {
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
      if (pose) chip.lamp.light.setPosition(chip.lamp.hx - 1.1 * PX, chip.lamp.hy - 0.8 * PX);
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
        next();
        for (const c of chips.values()) if (c.taken) place(c, time / 1000);
        metal.update(time, delta);
      }
    }

    const api = {
      get canvas() { return game.canvas; },
      still(key, tier, division, crest = false) {
        if (!stills.has(key) && !queue.has(key) && !chips.has(key)) { queue.set(key, { tier, division }); api.wake(); }
        return stills.get(key)?.[crest ? 'crest' : 'pill'] ?? null;
      },
      live(key, tier, division) {
        const chip = chips.get(key);
        if (!chip) { wanted.set(key, { tier, division }); api.wake(); return null; }
        chip.idle = 0;
        return chip.taken && chip.age > 1 ? chip.rect : null;
      },
      onFrame(fn) { frameFns.add(fn); return () => frameFns.delete(fn); },
      onStill(fn) { stillFns.add(fn); return () => stillFns.delete(fn); },
      wake() { if (!awake) { awake = true; game.loop.wake(); } },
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
        for (const [key, c] of chips) {
          c.age++; c.idle++;
          if (!c.taken && c.age > 1) { take(key, c); c.taken = true; }
        }
        wanted.clear();                        // (whoever still wants one asks again now)
        for (const fn of frameFns) fn();
        for (const [key, c] of chips) if (c.taken && c.idle > LINGER) drop(key);
        if (!chips.size && !queue.size && !wanted.size) { awake = false; game.loop.sleep(); }
      });
    } catch (e) { reject(e); }
  });
}
