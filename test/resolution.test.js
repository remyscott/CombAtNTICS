// The arena's canvas resolution (public/js/render/resolution.js) against a stand-in for Phaser's scale manager.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx) });

test('a window moved to a screen of another density is drawn at that screen\'s, its CSS size unchanged', async () => {
  const was = globalThis.window, heard = {};
  globalThis.window = { devicePixelRatio: 1, addEventListener: (type, fn) => { heard[type] = fn; }, removeEventListener() {} };
  try {
    const { installResolution } = await import('../public/js/render/resolution.js');
    const size = () => ({ width: 0, height: 0, setSize(w, h) { this.width = w; this.height = h; } });
    let refreshes = 0;
    const scale = { parentSize: { width: 1000, height: 600 }, displaySize: size(), gameSize: size(), baseSize: size(), canvas: { style: {} }, getParentBounds() {}, updateCenter() {}, refresh() { refreshes++; this.updateScale(); } };
    const game = { scale, events: { once() {} } };
    installResolution(game, 'high');
    assert.equal(scale.canvas.width, 1000);
    window.devicePixelRatio = 1.5;
    heard.resize();
    assert.equal(game.__res, 1.5);
    assert.deepEqual([scale.canvas.width, scale.canvas.height, scale.canvas.style.width], [1500, 900, '1000px']);
    const n = refreshes;
    heard.resize();
    assert.equal(refreshes, n, 'nothing to do when the density is what it was');
  } finally { globalThis.window = was; }
});
