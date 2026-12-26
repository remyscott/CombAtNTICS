// Render resolution: how many canvas pixels the arena's game draws per CSS pixel (game.__res).
//
// Phaser's RESIZE scale mode sizes the canvas to its parent in CSS pixels, so on a high-density screen (a laptop at
// 150%, a 4K monitor at 200%) every frame was drawn small and stretched up: soft metal, fuzzy names and lines. Here
// the canvas is the parent's size times the screen's pixel ratio instead (capped at 2, and at a pixel budget so a big
// 4K window does not quadruple the work), and its CSS size stays the parent's. Low and minimal draw at CSS size, as
// before. Everything in the arena that is sized in screen pixels multiplies by game.__res (cssPx below), so it keeps
// its size on screen; the camera's zoom fits the view to the canvas's height, so the world needs nothing.
//
// If frames run long for a couple of seconds (the GPU cannot fill that many pixels), the resolution steps down
// towards CSS size (watch(), from the arena's update), and comes back on a quality change or a resize.

import { perfRec } from '../perfrec.js';

const MAX_DPR = 2;
const BUDGET_PX = 2560 * 1440 * 1.2;   // canvas pixels at most (high quality)
const SLOW_MS = 1000 / 50;             // a frame longer than this (smoothed) is slow
const SLOW_FOR_S = 2;                  // for this long before stepping down
const STEP = 0.8;                      // each step down: this share of the resolution

/** Canvas pixels per CSS pixel for a parent of cssW x cssH at `quality`, before any step down. */
export function targetRes(quality, cssW, cssH) {
  const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  if (quality === 'low' || quality === 'minimal' || dpr <= 1) return 1;
  return Math.max(1, Math.min(dpr, Math.sqrt(BUDGET_PX / Math.max(1, cssW * cssH))));
}

/** One CSS pixel in world units for `scene`'s main camera (what was 1 / zoom when a canvas pixel was a CSS pixel). */
export const cssPx = (scene) => (scene.game.__res || 1) / scene.cameras.main.zoom;

/**
 * Make `game` (Phaser.Scale.RESIZE) draw at targetRes. Call right after new Phaser.Game. Returns
 * { setQuality(q), watch(deltaMs), get res }.
 */
export function installResolution(game, quality = 'high') {
  const sm = game.scale;
  let q = quality, drop = 1, slowMs = 0, slowFor = 0;
  // A step down on trial: { drop (before it), ms (smoothed frame then), t (s since) }. Frames that are no faster
  // after it were not waiting on pixels (a CPU-bound machine, a browser holding the page to 30 fps): it is undone,
  // and no more are tried until the next resize or quality change.
  let trial = null, stuck = false, settle = 3;
  const win = { sum: 0, n: 0 };   // frame lengths (ms, clamped) since the last decision
  game.__res = 1;
  sm.updateScale = function updateScale() {
    const pw = this.parentSize.width, ph = this.parentSize.height;
    const was = game.__res;
    const res = game.__res = Math.max(1, targetRes(q, pw, ph) * drop);
    if (res !== was) perfRec.resChange(was, res);   // a new canvas size: every render target is made again
    const w = Math.max(1, Math.round(pw * res)), h = Math.max(1, Math.round(ph * res));
    this.displaySize.setSize(pw, ph);
    this.gameSize.setSize(w, h);
    this.baseSize.setSize(w, h);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.canvas.style.width = pw + 'px';
    this.canvas.style.height = ph + 'px';
    this.getParentBounds();
    this.updateCenter();
  };
  const refresh = () => { if (sm.canvas) sm.refresh(); };
  refresh();
  // A resize (or a move to a screen of another density) starts again from the full resolution.
  const reset = () => { drop = 1; slowFor = 0; trial = null; stuck = false; settle = 3; };
  const wanted = () => Math.max(1, targetRes(q, sm.parentSize.width, sm.parentSize.height) * drop);
  // (Phaser lays the canvas out again only when its parent's CSS size changed, which a move to another screen may not.)
  const onResize = () => { reset(); if (wanted() !== game.__res) refresh(); };
  window.addEventListener('resize', onResize);
  game.events.once('destroy', () => window.removeEventListener('resize', onResize));
  return {
    get res() { return game.__res; },
    setQuality(next) { q = next; reset(); refresh(); },
    /** A frame's length (ms): steps the resolution down while frames stay slow. Skips stalls (a hidden tab). */
    watch(deltaMs) {
      if (!(deltaMs > 0) || deltaMs > 120 || document.hidden) return;
      // The first seconds after a start or a change are bakes and uploads, not the steady cost.
      if (settle > 0) { settle -= deltaMs / 1000; slowMs = 0; slowFor = 0; win.n = win.sum = 0; return; }
      const d = Math.min(deltaMs, 50);
      slowMs += (d - slowMs) * 0.05;
      win.sum += d; win.n++;
      if (trial) {
        trial.t += deltaMs / 1000;
        if (trial.t < SLOW_FOR_S) return;
        if (win.sum / win.n > trial.ms * 0.85) { drop = trial.drop; stuck = true; refresh(); }   // no faster: not the pixels
        trial = null; slowFor = 0; win.n = win.sum = 0;
        return;
      }
      if (stuck || slowMs < SLOW_MS || game.__res <= 1) { slowFor = 0; win.n = win.sum = 0; return; }
      slowFor += deltaMs / 1000;
      if (slowFor < SLOW_FOR_S) return;
      trial = { drop, ms: win.sum / win.n, t: 0 };
      win.n = win.sum = 0;
      drop *= STEP;
      if (targetRes(q, sm.parentSize.width, sm.parentSize.height) * drop < 1.05) drop = 0;   // (max(1, 0): CSS size)
      refresh();
    },
  };
}
