// Stand-alone demo / test bed for public/js/render/metal.js.
// Serve public/ at /, shared/ at /shared/, node_modules/phaser/dist/phaser.esm.js at /vendor/phaser.esm.js
// and node_modules/planck/dist/planck.mjs at /vendor/planck.mjs.
//
// Views (?view=):
//   arena    (default) stress test: N random parts drifting, M moving glows, at game zoom
//   parts    close-up showcase grid: every metal x rust level, detail types, emissives, moving glows
//   foundry  integration: shared/maps.js foundry solids + lamps, real kinds from shared/ (sword, crate,
//            barrel, girder, spinner, wrecking ball, platform), projectile churn
// Other params: n, lights, quality=high|low, zoom (multiplies the view's zoom), freeze=<sim seconds>,
//               cx, cy (camera centre, metres), env=0, bloom=0

import Phaser from 'phaser';
import { MetalRenderer, PPM } from '../js/render/metal.js';

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? Number(params.get(k)) : d);
const VIEW = params.get('view') || 'arena';
const SPRITES = num('n', 300);
const GLOWS = num('lights', 16);
const QUALITY = params.get('quality') || 'high';
const ZOOM = num('zoom', 1);
const FREEZE = params.has('freeze') ? num('freeze', 0) : null; // fixed sim time (s) for repeatable screenshots
const VIEW_HEIGHT_M = 30; // what the game shows top to bottom

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const box = (hw, hh, x = 0, y = 0, extra = {}) => ({ t: 'poly', pts: [[x - hw, y - hh], [x + hw, y - hh], [x + hw, y + hh], [x - hw, y + hh]], ...extra });
const ngon = (n, r, x = 0, y = 0, rot = 0, extra = {}) => ({
  t: 'poly', pts: Array.from({ length: n }, (_, i) => [x + Math.cos(rot + (i / n) * Math.PI * 2) * r, y + Math.sin(rot + (i / n) * Math.PI * 2) * r]), ...extra
});
const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });

const METAL_LIST = ['steel', 'titanium', 'aluminium', 'tungsten', 'brass', 'copper', 'dark'];
const CATALOG = [
  ['hull', [ngon(6, 0.95)], (m, r) => ({ metal: m, rust: r, detail: 'plate' })],
  ['plate', [box(1.1, 0.55)], (m, r) => ({ metal: m, rust: r, detail: 'plate' })],
  ['slab', [box(0.5, 0.9)], (m, r) => ({ metal: m, rust: r, detail: 'plate' })],
  ['ball', [{ t: 'circle', r: 0.55 }], (m, r) => ({ metal: m, rust: r, detail: 'dome' })],
  ['disc', [{ t: 'circle', r: 0.8 }], (m, r) => ({ metal: m, rust: r, detail: 'plate' })],
  ['wedge', [{ t: 'poly', pts: [[-0.9, 0.5], [0.9, 0.5], [0.9, -0.1], [-0.2, -0.6]] }], (m, r) => ({ metal: m, rust: r, detail: 'plain' })],
  ['sword', [
    box(0.22, 0.07, 0.72, 0, { dmg: 0, finish: { metal: 'dark', detail: 'grip' } }),
    box(0.07, 0.3, 0.98, 0, { dmg: 0.3, finish: { metal: 'brass', detail: 'plain' } }),
    { t: 'poly', pts: [[1.05, -0.13], [2.7, -0.13], [3.05, 0], [2.7, 0.13], [1.05, 0.13]], dmg: 4.5 },
    { t: 'circle', r: 0.5, sensor: true }
  ], (m, r) => ({ metal: 'steel', rust: r * 0.4, detail: 'blade' })],
  ['mace', [box(0.7, 0.08, 0.7, 0, { finish: { metal: 'dark', detail: 'grip' } }), ngon(8, 0.5, 1.6, 0)], (m, r) => ({ metal: m, rust: r, detail: 'spikes' })],
  ['hazard', [box(0.8, 0.45)], (m, r) => ({ metal: 'hazard', rust: r, detail: 'plate' })],
  ['wheel', [{ t: 'circle', r: 0.6 }, { t: 'circle', r: 0.2, finish: { metal: 'steel', detail: 'dome' } }], (m, r) => ({ metal: 'silicone', rust: r, detail: 'plain' })],
  ['mech', [ngon(8, 0.7), box(0.5, 0.2, 0, 0.85), box(0.16, 0.16, -0.8, 0, { finish: { metal: 'dark', detail: 'plain' } }), box(0.16, 0.16, 0.8, 0, { finish: { metal: 'dark', detail: 'plain' } })], (m, r) => ({ metal: m, rust: r, detail: 'plate' })],
  ['tinted', [ngon(5, 0.8)], (m, r) => ({ metal: 'aluminium', rust: r, detail: 'plate', tint: [0x3b6fd0, 0xc03a3a, 0x3aa86a, 0x8a4fd0][Math.floor(r * 3.99)] })]
];
const RUSTS = [0, 0.15, 0.35, 0.6, 0.9];
const GLOW_COLORS = [0xff5a2a, 0x3aa8ff, 0x7dff6a, 0xff3ad0, 0xffd23a, 0x56f0ff, 0xff4040, 0xa070ff];

class DemoScene extends Phaser.Scene {
  async create() {
    const metal = this.metal = new MetalRenderer(this, { quality: QUALITY });
    if (params.get('env') === '0') metal.tuning.envStrength = 0;
    if (params.get('bloom') === '0') metal.tuning.post.bloom = 0;
    const cam = this.cameras.main;
    cam.setBackgroundColor(0x07090c);
    this.baseZoom = () => (this.scale.height / (VIEW_HEIGHT_M * PPM)) * ZOOM;
    cam.setZoom(this.baseZoom());
    this.rand = rng(1234);
    this.items = [];
    this.glows = [];
    this.movers = [];
    this.simTime = 0;
    this.hud = document.getElementById('hud');
    this.hudTimer = 0;
    this.envOn = true;

    const t0 = performance.now();
    if (VIEW === 'parts') this.buildParts();
    else if (VIEW === 'foundry') await this.buildFoundry();
    else this.buildArena();
    this.bakeMs = performance.now() - t0;
    if (params.has('cx')) cam.centerOn(num('cx', 0) * PPM, num('cy', 0) * PPM);

    this.input.keyboard.on('keydown', (e) => {
      if (e.key === 'q') metal.setQuality(metal.quality === 'high' ? 'low' : 'high');
      if (e.key === 'e') { this.envOn = !this.envOn; metal.tuning.envStrength = this.envOn ? 0.9 : 0; }
      if (e.key === 'b') metal.tuning.post.bloom = metal.tuning.post.bloom ? 0 : 1;
      if (e.key === '+' || e.key === '=') this.setSpriteCount(this.items.length + 50);
      if (e.key === '-') this.setSpriteCount(Math.max(0, this.items.length - 50));
      if (e.key === ']') this.setGlowCount(this.glows.length + 4);
      if (e.key === '[') this.setGlowCount(Math.max(0, this.glows.length - 4));
    });
    this.input.on('pointermove', (p) => {
      if (!p.isDown) return;
      cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
      cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
    });
    this.input.on('wheel', (p, o, dx, dy) => cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.2, 4)));

    window.__demo = this;
    window.__ready = true;
  }

  // ------------------------------------------------------------------ arena

  buildArena() {
    const W = 64, H = 36;
    this.W = W; this.H = H;
    this.cameras.main.centerOn((W / 2) * PPM, (H / 2 + 2) * PPM);
    this.metal.terrain([
      rect(-6, H, W + 6, H + 8), rect(-6, -8, W + 6, 0), rect(-6, 0, 0, H), rect(W, 0, W + 6, H),
      rect(8, H - 7, 22, H - 5.8), rect(W - 22, H - 7, W - 8, H - 5.8),
      rect(25, H - 13, 39, H - 11.8),
      rect(6, H - 19, 18, H - 17.8), rect(W - 18, H - 19, W - 6, H - 17.8),
      { t: 'poly', pts: [[40, H], [50, H], [50, H - 4]] },
      rect(22.5, H - 5.8, 24.5, H, { finish: { metal: 'dark', rust: 0.2 } }),
      rect(27, H - 0.35, 37, H, { finish: { metal: 'steel', detail: 'spikes' } })
    ], { metal: 'steel', rust: 0.38 });
    this.setSpriteCount(SPRITES);
    this.setGlowCount(GLOWS);
  }

  setSpriteCount(n) {
    const metal = this.metal, r = this.rand;
    const W = this.W || 64, H = this.H || 36;
    while (this.items.length > n) {
      const it = this.items.pop();
      it.sprite.destroy();
      if (it.eye) it.eye.destroy();
    }
    while (this.items.length < n) {
      const i = this.items.length;
      const [name, shapes, fin] = CATALOG[i % CATALOG.length];
      const m = METAL_LIST[Math.floor(r() * METAL_LIST.length)];
      const rust = RUSTS[Math.floor(r() * RUSTS.length)];
      const key = name + ':' + m + ':' + rust;
      metal.texture(key, shapes, fin(m, rust));
      const sprite = metal.sprite(key).setDepth(10 + (i % 7));
      const it = {
        sprite, x: 3 + r() * (W - 6), y: 4 + r() * (H - 8),
        vx: (r() - 0.5) * 3, vy: (r() - 0.5) * 2, a: r() * 6.28, va: (r() - 0.5) * 1.6, eye: null
      };
      if (name === 'mech') {
        it.eye = metal.emissive('eye:' + (i % 3), [box(0.28, 0.07)], [0xff3b30, 0x40d0ff, 0xffd040][i % 3]).setDepth(sprite.depth + 0.5);
      }
      this.items.push(it);
    }
  }

  setGlowCount(n) {
    const W = this.W || 64, H = this.H || 36;
    while (this.glows.length > n) this.glows.pop().handle.destroy();
    while (this.glows.length < n) {
      const i = this.glows.length, r = this.rand;
      const big = i % 4 === 0;
      this.glows.push({
        handle: this.metal.glow(GLOW_COLORS[i % GLOW_COLORS.length], big ? 2.4 : 1.2, { intensity: 1 }),
        cx: 6 + r() * (W - 12), cy: H - 4 - r() * (H * 0.62), rx: 5 + r() * 12, ry: 2 + r() * 5,
        fx: 0.5 + r() * 1.1, fy: 0.7 + r() * 1.3, ph: r() * 6.28, big
      });
    }
  }

  // ------------------------------------------------------------------ parts

  buildParts() {
    const metal = this.metal;
    // Rows: metals; columns: rust levels. Then a row of special parts.
    const cols = [0, 0.2, 0.45, 0.7, 0.95];
    const rows = ['steel', 'titanium', 'aluminium', 'tungsten', 'brass', 'dark'];
    const sx = 2.6, sy = 2.4;
    rows.forEach((m, j) => cols.forEach((rust, i) => {
      const shape = j % 2 ? [ngon(6, 0.95, 0, 0, Math.PI / 6)] : [box(1.0, 0.85)];
      const key = 'p:' + m + ':' + rust + ':' + (j % 2);
      metal.texture(key, shape, { metal: m, rust, detail: 'plate' });
      metal.sprite(key).setPosition(i * sx * PPM, j * sy * PPM).setDepth(10);
    }));
    const specials = [
      ['sword', CATALOG[6][1], { metal: 'steel', rust: 0.1, detail: 'blade' }, -1.5],
      ['ball', [{ t: 'circle', r: 0.8 }], { metal: 'steel', rust: 0.2, detail: 'dome' }, 0],
      ['hazard', [box(0.9, 0.6)], { metal: 'hazard', rust: 0.3, detail: 'plate' }, 0],
      ['mace', CATALOG[7][1], { metal: 'tungsten', rust: 0.3, detail: 'spikes' }, -0.8],
      ['wheel', CATALOG[9][1], { metal: 'silicone', rust: 0.5, detail: 'plain' }, 0],
      ['tinted', [ngon(5, 0.8)], { metal: 'aluminium', rust: 0.15, detail: 'plate', tint: 0x3b6fd0 }, 0]
    ];
    specials.forEach(([name, shapes, fin, dx], i) => {
      metal.texture('s:' + name, shapes, fin);
      const s = metal.sprite('s:' + name).setPosition((i * sx + dx) * PPM, rows.length * sy * PPM).setDepth(10);
      if (name === 'hazard') this.flashSprite = s;
    });
    const eye = metal.emissive('s:eye', [box(0.3, 0.08)], 0xff3b30);
    eye.setPosition(5 * sx * PPM, (rows.length * sy + 0.9) * PPM).setDepth(11);
    // terrain shelf under everything
    metal.terrain([rect(-2, rows.length * sy + 1.6, cols.length * sx + 2, rows.length * sy + 3.2)], { metal: 'steel', rust: 0.4 });
    const cam = this.cameras.main;
    cam.setZoom(this.baseZoom() * 1.55);
    cam.centerOn(((cols.length - 1) * sx / 2 + 1.2) * PPM, (rows.length * sy / 2 + 0.2) * PPM);
    // Glows that sweep across the grid.
    const W = cols.length * sx, H = (rows.length + 1) * sy;
    // Each glow runs along the gap between two rows of parts, so the bevels
    // facing it should pick up its colour as it slides past.
    for (let i = 0; i < 3; i++) {
      this.glows.push({
        handle: metal.glow([0xff7a2a, 0x3aa8ff, 0x9dff6a][i], 1.6, { intensity: 1.2 }),
        cx: W / 2 - 1.3, cy: (i * 2 + 0.5) * sy, rx: W * 0.55, ry: 0.15, fx: 0.45 + i * 0.13, fy: 2, ph: i * 2.1, big: false
      });
    }
  }

  // ---------------------------------------------------------------- foundry

  async buildFoundry() {
    const [{ foundry }, { KINDS, scaleShape }] = await Promise.all([import('/shared/maps.js'), import('/shared/kinds.js')]);
    await import('/shared/parts/weapons/sword.js');
    const metal = this.metal;
    const map = foundry;
    // Exactly what scene.js does.
    const TERRAIN_FINISH = { metal: 'steel', detail: 'plate', rust: 0.55 };
    const plain = map.solids.filter((s) => !s.finish), special = map.solids.filter((s) => s.finish);
    metal.terrain(plain, TERRAIN_FINISH);
    for (const s of special) metal.terrain([s], { ...TERRAIN_FINISH, ...s.finish });
    for (const l of map.lamps) metal.glow(l.color, l.radius, { light: true, intensity: l.intensity }).setPosition(l.x * PPM, l.y * PPM);

    const DEPTH = { prop: 10, part: 20, core: 30, proj: 40 };
    const spawn = (name, x, y, a = 0, extra = {}) => {
      const kind = KINDS[name];
      const finish = { metal: 'steel', detail: 'plate', rust: 0.3, ...kind.finish, ...(extra.finish || {}) };
      const key = name + '|' + (extra.finish ? JSON.stringify(extra.finish) : '');
      metal.texture(key, kind.shapes.map((s) => scaleShape(s, 1)), finish);
      const sprite = metal.sprite(key).setDepth(kind.vital ? DEPTH.core : DEPTH[kind.cat] ?? DEPTH.prop);
      sprite.setPosition(x * PPM, y * PPM); sprite.rotation = a;
      const it = { sprite, x, y, a, glow: null, kind };
      if (kind.glow) { it.glow = metal.glow(kind.glow.color, kind.glow.radius, { light: true, intensity: kind.glow.intensity ?? 1 }); it.glow.setPosition(x * PPM, y * PPM); }
      this.items.push(it);
      return it;
    };
    const H = 60;
    const stack = (x, y, cols, rows) => {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols - (r % 2); c++) spawn('crate', x + c * 1.6 + (r % 2) * 0.8, y - 0.8 - r * 1.58);
    };
    stack(18, H, 3, 3); stack(98, H, 3, 3); stack(12, 50, 2, 2); stack(105, 50, 2, 2); stack(56, 32, 3, 2);
    for (const [x, y] of [[30, 41], [90, 41], [12, 29], [108, 29], [42, 19], [78, 19], [8, H], [112, H]]) spawn('barrel', x, y - 0.62);
    spawn('girder', 34, 18.7); spawn('girder', 86, 18.7);
    this.platform = spawn('platform', 60, 45);
    spawn('platform', 60, 57.5);
    this.spinner = spawn('spinner', 60, 22);
    // wrecking ball: chain + ball swinging from (18, 30.2)
    this.chain = [];
    for (let i = 0; i < 9; i++) this.chain.push(spawn('chainLink', 18, 30.2 + i * 0.76 + 0.38, Math.PI / 2));
    this.ball = spawn('wreckingBall', 18, 30.2 + 9 * 0.76 + 1.2);
    // Two "mechs": a steel ball core + sword, with a player-coloured eye and glow (as scene.js styleCore does).
    this.mechs = [];
    const players = [[0x4ad8ff, 'titanium', 44, 39.6], [0xff5a3a, 'steel', 64, 30.6]];
    for (const [color, mat, x, y] of players) {
      const body = { sprite: null };
      metal.texture('core|' + mat, [{ t: 'circle', r: 0.55 }, box(0.18, 0.12, 0, 0.6, { finish: { metal: 'dark', detail: 'plain' } })], { metal: mat, detail: 'plate', rust: mat === 'steel' ? 0.35 : 0.05 });
      body.sprite = metal.sprite('core|' + mat).setDepth(DEPTH.core).setPosition(x * PPM, y * PPM);
      const sword = spawn('sword', x, y, 0);
      const eye = metal.emissive('eye|' + color, [{ t: 'circle', r: 0.17, x: 0.12, y: -0.06 }], color).setDepth(DEPTH.core + 1).setPosition(x * PPM, y * PPM);
      const glow = metal.glow(color, 2.6, { light: true, intensity: 0.8 }); glow.setPosition(x * PPM, y * PPM);
      this.mechs.push({ x, y, body, sword, eye, glow, color });
    }
    this.projectiles = [];
    this.projSpawned = 0;
    metal.texture('bolt', [{ t: 'poly', pts: [[-0.35, -0.06], [0.25, -0.06], [0.4, 0], [0.25, 0.06], [-0.35, 0.06]] }], { metal: 'brass', detail: 'plain' });
    const cam = this.cameras.main;
    cam.centerOn(56 * PPM, 36 * PPM);
  }

  stepFoundry(dt, t) {
    if (this.spinner) { this.spinner.sprite.rotation = t * 1.1; }
    if (this.platform) { this.platform.sprite.y = (45 + Math.sin(t * Math.PI * 2 / 9) * 6) * PPM; }
    // wrecking ball pendulum
    const ang = Math.sin(t * 1.1) * 0.7;
    const ox = 18, oy = 30.2;
    this.chain.forEach((l, i) => {
      const d = i * 0.76 + 0.38;
      l.sprite.setPosition((ox + Math.sin(ang) * d) * PPM, (oy + Math.cos(ang) * d) * PPM);
      l.sprite.rotation = Math.PI / 2 - ang;
    });
    const bd = 9 * 0.76 + 1.2;
    this.ball.sprite.setPosition((ox + Math.sin(ang) * bd) * PPM, (oy + Math.cos(ang) * bd) * PPM);
    for (const [k, m] of this.mechs.entries()) {
      const x = m.x + Math.sin(t * 0.6 + k * 2) * 3, y = m.y;
      m.body.sprite.setPosition(x * PPM, y * PPM);
      m.eye.setPosition(x * PPM, y * PPM);
      m.glow.setPosition(x * PPM, y * PPM);
      m.sword.sprite.setPosition(x * PPM, y * PPM);
      m.sword.sprite.rotation = t * (k ? -2.2 : 1.7);
      // hit flash every ~1.5 s (exercise setTintFill / clearTint the way scene.js does)
      const hot = (t * 1000) % 1500 < 90;
      if (hot !== m.hot) { m.hot = hot; hot ? m.body.sprite.setTintFill?.(0xffffff) ?? m.body.sprite.setTint(0xffffff) : m.body.sprite.clearTint(); }
    }
    // Projectile churn: bolts with a glow fly across, get destroyed after 1.6 s.
    this.spawnAcc = (this.spawnAcc || 0) + dt * 6;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const r = this.rand, y = 26 + r() * 24, dir = r() < 0.5 ? 1 : -1;
      const s = this.metal.sprite('bolt').setDepth(40);
      const g = this.metal.glow(0xffb040, 1.6, { light: true, intensity: 1 });
      this.projectiles.push({ s, g, x: dir > 0 ? 30 : 90, y, vx: dir * 38, life: 1.6 });
      this.projSpawned++;
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt; p.x += p.vx * dt;
      if (p.life <= 0) { p.s.destroy(); p.g.destroy(); this.projectiles.splice(i, 1); continue; }
      p.s.setPosition(p.x * PPM, p.y * PPM); p.s.rotation = p.vx > 0 ? 0 : Math.PI;
      p.g.setPosition(p.x * PPM, p.y * PPM);
    }
  }

  // ----------------------------------------------------------------- frame

  update(time, delta) {
    if (!this.metal) return;
    let dt = Math.min(delta, 50) / 1000;
    if (FREEZE !== null) {
      dt = this.simTime === 0 ? FREEZE : 0;
    }
    this.stepSim(dt);
    this.metal.update(time, delta);

    this.hudTimer -= delta;
    if (this.hudTimer <= 0 && this.hud) {
      this.hudTimer = 250;
      const s = this.metal.stats();
      const g = window.__gl || {};
      this.hud.textContent =
        'view ' + VIEW + '   fps ' + this.game.loop.actualFps.toFixed(1) + '   frame ' + (g.frameMs || 0).toFixed(2) + ' ms cpu\n' +
        'quality ' + s.quality + '   sprites ' + this.items.length + '   glows ' + this.metal._glows.size + '\n' +
        'lights ' + s.lights + '/' + s.maxLights + '   metal quads ' + s.quads + ' in ' + s.drawCalls + ' draw call(s)\n' +
        'GL draw calls/frame ' + (g.draws || 0) + '   textures ' + s.textures + ' on ' + s.atlasPages + ' page(s)\n' +
        'bake ' + (this.bakeMs || 0).toFixed(0) + ' ms   display list ' + this.children.list.length +
        (this.projSpawned ? '   projectiles spawned ' + this.projSpawned : '');
    }
  }

  stepSim(dt) {
    this.simTime += dt;
    const t = this.simTime;
    if (VIEW === 'foundry') { if (this.ball) this.stepFoundry(dt, t); return; }
    const W = this.W || 64, H = this.H || 36;
    for (const it of this.items) {
      if (it.vx === undefined) continue;
      it.x += it.vx * dt; it.y += it.vy * dt; it.a += it.va * dt;
      if (it.x < 2) { it.x = 2 + (2 - it.x) % (W - 4); it.vx = Math.abs(it.vx); }
      if (it.x > W - 2) { it.x = W - 2 - (it.x - (W - 2)) % (W - 4); it.vx = -Math.abs(it.vx); }
      if (it.y < 2) { it.y = 2 + (2 - it.y) % (H - 4); it.vy = Math.abs(it.vy); }
      if (it.y > H - 2) { it.y = H - 2 - (it.y - (H - 2)) % (H - 4); it.vy = -Math.abs(it.vy); }
      it.sprite.setPosition(it.x * PPM, it.y * PPM);
      it.sprite.rotation = it.a;
      if (it.eye) {
        const c = Math.cos(it.a), s = Math.sin(it.a);
        it.eye.setPosition((it.x - s * -0.18) * PPM, (it.y + c * -0.18) * PPM);
        it.eye.rotation = it.a;
      }
    }
    for (const g of this.glows) {
      const x = g.cx + Math.cos(t * g.fx + g.ph) * g.rx;
      const y = g.cy + Math.sin(t * g.fy + g.ph * 1.7) * g.ry;
      g.handle.setPosition(x * PPM, y * PPM);
      g.handle.setIntensity(g.big ? 0.85 + 0.15 * Math.sin(t * 9 + g.ph) : 1);
    }
    if (this.flashSprite) {
      const hot = (t * 1000) % 1200 < 120;
      if (hot !== this.flashHot) { this.flashHot = hot; hot ? this.flashSprite.setTintFill(0xffffff) : this.flashSprite.clearTint(); }
    }
  }
}

const game = new Phaser.Game({
  type: Phaser.WEBGL,
  parent: 'game',
  backgroundColor: '#07090c',
  scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
  // Same shape as scene.js.
  render: { antialias: true, powerPreference: 'high-performance', maxLights: 32, ...(MetalRenderer.renderConfig || {}) },
  scene: DemoScene
});

// Count real GL draw calls and CPU time per frame (for the HUD and for headless measurement).
game.events.once('ready', () => {
  const gl = game.renderer.gl;
  const st = window.__gl = { draws: 0, frameMs: 0, _n: 0, _t: 0 };
  for (const fn of ['drawElements', 'drawArrays']) {
    const orig = gl[fn].bind(gl);
    gl[fn] = (...a) => { st._n++; return orig(...a); };
  }
  game.events.on('prestep', () => { st._t = performance.now(); });
  game.events.on('postrender', () => {
    st.draws = st._n; st._n = 0;
    st.frameMs = st.frameMs * 0.9 + (performance.now() - st._t) * 0.1;
  });
});
window.__game = game;
