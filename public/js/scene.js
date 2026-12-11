// The Phaser scene: draws what the GameClient knows. One sprite per entity view, textures generated on demand
// by the metal renderer, plus the things only the eye needs: glows, sparks, labels, camera.
import Phaser from 'phaser';
import { MetalRenderer, PPM } from './render/metal.js';
import { captureInput } from './input.js';
import { MATERIALS } from '/shared/materials.js';
import { settings } from './settings.js';
import { system } from '/shared/upgrades.js';

// The core ballast is mass inside the core body (shared/sim/mech.js); this is how it looks.
const BALLAST_LOOK = {
  titaniumBallast: { half: 0.12, finish: { metal: 'titanium', detail: 'plate', rust: 0 } },
  tungstenBallast: { half: 0.14, finish: { metal: 'tungsten', detail: 'plate', rust: 0 } },
};

const VIEW_HEIGHT_M = 30;          // metres of arena visible top to bottom
const DEPTH = { terrain: 0, prop: 10, part: 20, core: 30, proj: 40, glow: 50, fx: 60, label: 70 };
const TERRAIN_FINISH = { metal: 'steel', detail: 'plate', rust: 0.55 };

export function startScene(client, parent, { quality = 'high' } = {}) {
  let metal = null, scene = null, input = null, terrain = null, lamps = [], sparks = null, embers = null, ropes = null, overlay = null, shake = 0;
  let showHitboxes = !!settings.get('hitboxes');
  const rings = [];                // expanding shockwave circles: { x, y, r, max, life, color }
  const drawn = new Map();         // view id -> { view, sprite, glow, eye, label, bar }
  const flashes = [];              // short-lived glows: { glow, life, max, intensity }
  const texts = [];                // floating damage numbers
  const pendingAdds = [];
  const offs = [];
  const listen = (type, fn) => { client.on(type, fn); offs.push([type, fn]); };

  class Arena extends Phaser.Scene {
    create() {
      scene = this;
      metal = new MetalRenderer(this, { quality });
      // Handles for poking at the game from the console (and for the automated playtests).
      if (/^(localhost|127.0.0.1)$/.test(location.hostname)) { window.__client = client; window.__scene = this; }
      input = captureInput(parent);
      const dot = this.make.graphics({ x: 0, y: 0, add: false });
      dot.fillStyle(0xffffff, 1); dot.fillCircle(8, 8, 8);
      dot.generateTexture('fx-dot', 16, 16);
      dot.destroy();
      sparks = this.add.particles(0, 0, 'fx-dot', {
        speed: { min: 120, max: 520 }, lifespan: { min: 120, max: 420 }, scale: { start: 0.22, end: 0 },
        gravityY: 900, blendMode: 'ADD', emitting: false,
      }).setDepth(DEPTH.fx);
      embers = this.add.particles(0, 0, 'fx-dot', {
        speed: { min: 40, max: 260 }, lifespan: { min: 300, max: 900 }, scale: { start: 0.5, end: 0 },
        alpha: { start: 0.9, end: 0 }, gravityY: -60, blendMode: 'ADD', emitting: false,
      }).setDepth(DEPTH.fx);

      // Ropes (grapple tethers) and shockwave rings are drawn fresh every frame.
      ropes = this.add.graphics().setDepth(DEPTH.proj - 1);
      // Health bars over other mechs, and the optional hitbox outlines.
      overlay = this.add.graphics().setDepth(DEPTH.label - 1);
      offs.push(['setting', settings.on('hitboxes', (v) => { showHitboxes = !!v; })]);

      client.input = () => {
        const rect = this.game.canvas.getBoundingClientRect();
        const sx = this.scale.width / rect.width, sy = this.scale.height / rect.height;
        const p = this.cameras.main.getWorldPoint((input.mouseX - rect.left) * sx, (input.mouseY - rect.top) * sy);
        return { buttons: input.buttons, aimX: p.x / PPM, aimY: p.y / PPM };
      };
      client.onViewAdd = (view) => pendingAdds.push(view);
      client.onViewRemove = (view) => removeView(view);
      for (const view of client.views.values()) pendingAdds.push(view);
      listen('fx', onFx);
      listen('welcome', buildMap);
      listen('players', () => { for (const d of drawn.values()) if (d.view.core) styleCore(d); });
      if (client.map) buildMap();
      this.scale.on('resize', fitCamera);
      fitCamera();
    }

    update(time, delta) {
      const now = performance.now();
      client.update(now);
      while (pendingAdds.length) addView(pendingAdds.pop());
      const dt = delta / 1000;

      for (const d of drawn.values()) {
        const { view, sprite } = d;
        const x = view.x * PPM, y = view.y * PPM;
        sprite.setVisible(view.ready);
        sprite.setPosition(x, y);
        sprite.rotation = view.a;
        // A struck thing flashes white for a moment.
        const hot = view.hitAt && now - view.hitAt < 90;
        if (hot !== d.hot) {
          d.hot = hot;
          if (hot) sprite.setTintFill(0xffffff);   // MetalImage: a near-unlit solid flash
          else sprite.clearTint();
        }
        if (d.glow) d.glow.setPosition(x, y);
        if (d.eye) { d.eye.setVisible(view.ready); d.eye.setPosition(x, y); d.eye.rotation = view.a; }
        if (d.ballast) { d.ballast.setVisible(view.ready); d.ballast.setPosition(x, y); d.ballast.rotation = view.a; }
        if (d.label) d.label.setVisible(view.ready).setPosition(x, y - 1.32 * PPM);
      }

      // Camera: follow the player, leaning a little towards the cursor.
      const cam = this.cameras.main, rect = this.game.canvas.getBoundingClientRect();
      const lean = 0.16 / cam.zoom;
      const tx = client.focus.x * PPM + (input.mouseX - rect.left - rect.width / 2) * lean;
      const ty = client.focus.y * PPM + (input.mouseY - rect.top - rect.height / 2) * lean;
      const k = 1 - Math.exp(-9 * dt);
      this.cx = this.cx == null ? tx : this.cx + (tx - this.cx) * k;
      this.cy = this.cy == null ? ty : this.cy + (ty - this.cy) * k;
      shake *= Math.exp(-7 * dt);
      cam.centerOn(this.cx + (Math.random() - 0.5) * shake, this.cy + (Math.random() - 0.5) * shake);

      drawRopesAndRings(dt);
      drawOverlay();

      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i];
        f.life -= dt;
        if (f.life <= 0) { f.glow.destroy(); flashes.splice(i, 1); } else f.glow.setIntensity(f.intensity * (f.life / f.max) ** 2);
      }
      for (let i = texts.length - 1; i >= 0; i--) {
        const t = texts[i];
        t.life -= dt;
        t.obj.y -= 40 * dt;
        t.obj.setAlpha(Math.min(1, t.life * 2.5));
        if (t.life <= 0) { t.obj.destroy(); texts.splice(i, 1); }
      }
      metal.update(time, delta);
    }
  }

  // A grapple's hook or anchor is tied back to its owner's core with a taut line.
  function drawRopesAndRings(dt) {
    ropes.clear();
    for (const d of drawn.values()) {
      const v = d.view, name = v.kind.name;
      if ((name !== 'grappleHook' && name !== 'grappleAnchor') || !v.ready) continue;
      const core = client.views.get(client.mechs.get(v.owner)?.core);
      if (!core?.ready) continue;
      ropes.lineStyle(3 / scene.cameras.main.zoom + 1.5, 0x2a2f36, 1);
      ropes.lineBetween(core.x * PPM, core.y * PPM, v.x * PPM, v.y * PPM);
      ropes.lineStyle(1.2, 0x9dffb0, 0.85);
      ropes.lineBetween(core.x * PPM, core.y * PPM, v.x * PPM, v.y * PPM);
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life -= dt;
      if (r.life <= 0) { rings.splice(i, 1); continue; }
      const k = 1 - r.life / r.max;
      ropes.lineStyle(2 + 6 * (1 - k), r.color, 0.8 * (1 - k));
      ropes.strokeCircle(r.x * PPM, r.y * PPM, r.r * PPM * (0.2 + 0.8 * Math.sqrt(k)));
    }
  }

  function drawOverlay() {
    overlay.clear();
    const px = 1 / scene.cameras.main.zoom;   // one screen pixel, in world units
    // Over every mech, yours included: name (a text object), then energy, then health.
    const bar = (x, y, w, h, frac, color) => {
      overlay.fillStyle(0x0b0d10, 0.85).fillRect(x - px, y - px, w + 2 * px, h + 2 * px);
      overlay.fillStyle(color, 1).fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
    };
    for (const [pid, m] of client.mechs) {
      const core = client.views.get(m.core);
      if (!core?.ready || !drawn.has(m.core)) continue;
      const own = pid === client.me?.pid && client.mech;
      // Your own numbers come from prediction, so they move the instant you spend.
      const hp = own ? client.hud.hp / (client.hud.maxHp || 1) : m.hpFrac ?? m.hp / (m.maxHp || 100);
      const en = own ? client.mech.energy / client.mech.maxEnergy : m.energyFrac ?? 1;
      const w = 1.5 * PPM, h = Math.max(4 * px, 0.13 * PPM), gap = Math.max(2 * px, 0.05 * PPM);
      const x = core.x * PPM - w / 2, yHealth = (core.y - 1.0) * PPM, yEnergy = yHealth - h - gap;
      bar(x, yEnergy, w, h * 0.75, en, 0x4fc3ff);
      bar(x, yHealth, w, h, hp, hp > 0.5 ? 0x7dff8a : hp > 0.25 ? 0xffd24a : 0xff5a4a);
    }
    if (!showHitboxes) return;
    // Exactly the physics shapes, at the pose each thing is drawn with.
    overlay.lineStyle(1.5 * px, 0x00ffd0, 0.9);
    for (const d of drawn.values()) {
      const v = d.view;
      if (!v.ready) continue;
      const c = Math.cos(v.a), sn = Math.sin(v.a), X = v.x * PPM, Y = v.y * PPM;
      for (const sh of client.sim.shapesOf(v.kind, v.scale)) {
        if (sh.t === 'circle') {
          const cx = sh.x || 0, cy = sh.y || 0;
          overlay.strokeCircle(X + (cx * c - cy * sn) * PPM, Y + (cx * sn + cy * c) * PPM, sh.r * PPM);
        } else {
          overlay.strokePoints(sh.pts.map(([x, y]) => ({ x: X + (x * c - y * sn) * PPM, y: Y + (x * sn + y * c) * PPM })), true);
        }
      }
    }
    overlay.lineStyle(1.5 * px, 0xff00c8, 0.6);
    for (const sh of client.map?.solids || []) overlay.strokePoints(sh.pts.map(([x, y]) => ({ x: x * PPM, y: y * PPM })), true);
  }

  function ring(x, y, r, color, life = 0.35) { if (rings.length < 16) rings.push({ x, y, r, color, life, max: life }); }

  function fitCamera() {
    if (!scene) return;
    scene.cameras.main.setZoom(scene.scale.height / (VIEW_HEIGHT_M * PPM));
  }

  function buildMap() {
    if (!scene || !client.map) return;
    terrain?.destroy();
    for (const l of lamps) l.destroy();
    const plain = client.map.solids.filter((s) => !s.finish), special = client.map.solids.filter((s) => s.finish);
    const handles = [metal.terrain(plain, TERRAIN_FINISH)];
    for (const s of special) handles.push(metal.terrain([s], { ...TERRAIN_FINISH, ...s.finish }));
    terrain = { destroy() { for (const h of handles) h.destroy(); } };
    lamps = client.map.lamps.map((l) => {
      const glow = metal.glow(l.color, l.radius, { light: true, intensity: l.intensity });
      glow.setPosition(l.x * PPM, l.y * PPM);
      return glow;
    });
    const b = client.map.bounds;
    scene.cx = scene.cy = null;
    client.focus.x = (b.x0 + b.x1) / 2; client.focus.y = (b.y0 + b.y1) / 2;
  }

  // ---- entity views ----------------------------------------------------------------------------------------

  function addView(view) {
    if (drawn.has(view.id) || !client.views.has(view.id)) return;
    const kind = view.kind;
    const mat = view.mat ? MATERIALS[view.mat] : null;
    const finish = { metal: 'steel', detail: 'plate', rust: 0.3, ...kind.finish };
    if (mat) { finish.metal = mat.id; finish.rust = mat.rust; }
    const key = `${kind.name}|${view.mat || ''}|${view.scale}`;
    metal.texture(key, client.sim.shapesOf(kind, view.scale), finish);
    const sprite = metal.sprite(key);
    sprite.setDepth(kind.vital ? DEPTH.core : DEPTH[kind.cat] ?? DEPTH.prop).setVisible(false);
    const d = { view, sprite, glow: null, eye: null, ballast: null, label: null, hot: false };
    if (kind.glow) d.glow = metal.glow(kind.glow.color, kind.glow.radius, { light: true, intensity: kind.glow.intensity ?? 1 });
    drawn.set(view.id, d);
    if (view.core) styleCore(d);
  }

  // A mech's core carries its owner's colour (a glowing eye) and name.
  function styleCore(d) {
    const view = d.view, player = client.players.get(view.mechPid);
    if (!player || d.eye) return;
    const eyeKey = `eye|${player.color}`;
    d.eye = metal.emissive(eyeKey, [{ t: 'circle', r: 0.17, x: 0.12, y: -0.06 }], player.color);
    d.eye.setDepth(DEPTH.core + 1);
    const look = BALLAST_LOOK[system('core', client.mechs.get(view.mechPid)?.loadout?.core).ballast];
    if (look) {
      const h = look.half, key = `ballast|${look.finish.metal}`;
      metal.texture(key, [{ t: 'poly', pts: [[-h, -h], [h, -h], [h, h], [-h, h]] }], look.finish);
      d.ballast = metal.sprite(key).setDepth(DEPTH.core + 0.5);
    }
    if (!d.glow) d.glow = metal.glow(player.color, 2.6, { light: true, intensity: 0.8 });
    {
      d.label = scene.add.text(0, 0, player.name, {
        fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '15px',
        color: '#' + player.color.toString(16).padStart(6, '0'), stroke: '#0b0d10', strokeThickness: 4,
      }).setOrigin(0.5, 1).setDepth(DEPTH.label).setScale(1 / scene.cameras.main.zoom * 0.9);
    }
  }

  function removeView(view) {
    const d = drawn.get(view.id);
    if (!d) return;
    drawn.delete(view.id);
    d.sprite.destroy(); d.glow?.destroy(); d.eye?.destroy(); d.ballast?.destroy(); d.label?.destroy();
  }

  // ---- effects ---------------------------------------------------------------------------------------------

  function flash(x, y, color, radius, intensity, life) {
    if (flashes.length > 24) return;
    const glow = metal.glow(color, radius, { light: true, intensity });
    glow.setPosition(x * PPM, y * PPM);
    flashes.push({ glow, life, max: life, intensity });
  }

  function burst(emitter, x, y, count, tint) {
    emitter.setParticleTint?.(tint);
    emitter.explode(count, x * PPM, y * PPM);
  }

  function number(x, y, amount, color) {
    if (texts.length > 30) return;
    const obj = scene.add.text(x * PPM, (y - 0.8) * PPM, String(Math.max(1, Math.round(amount))), {
      fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '20px', fontStyle: 'bold',
      color, stroke: '#0b0d10', strokeThickness: 4,
    }).setOrigin(0.5).setDepth(DEPTH.label).setScale(1 / scene.cameras.main.zoom);
    texts.push({ obj, life: 0.8 });
  }

  function onFx(ev) {
    if (!scene || ev.x == null) return;
    const me = client.me?.pid, near = ev.vol > 0;
    if (!near) return;
    switch (ev.t) {
      case 'hit': {
        burst(sparks, ev.x, ev.y, Math.min(24, 4 + ev.d), ev.k === 'energy' ? 0xffc060 : 0xfff2c0);
        flash(ev.x, ev.y, 0xffd9a0, 2 + Math.min(4, ev.d / 10), 1.2, 0.12);
        if (ev.pid === me) { shake = Math.max(shake, Math.min(22, 4 + ev.d * 0.5)); number(ev.x, ev.y, ev.d, '#ff6b5a'); }
        else if (ev.by === me) number(ev.x, ev.y, ev.d, ev.pid ? '#ffe9a8' : '#9aa3ad');
        break;
      }
      case 'clang': burst(sparks, ev.x, ev.y, Math.min(14, 2 + ev.f / 4), 0xfff2c0); break;
      case 'spark': burst(sparks, ev.x, ev.y, 6, ev.c || 0xfff2c0); break;
      case 'boom': {
        burst(embers, ev.x, ev.y, 40, 0xff8a3a); burst(sparks, ev.x, ev.y, 30, 0xffe0a0);
        flash(ev.x, ev.y, 0xff9a4a, ev.r * 2.2, 3, 0.45);
        shake = Math.max(shake, 30 * ev.vol);
        break;
      }
      case 'break': burst(sparks, ev.x, ev.y, 14, 0xc8a080); burst(embers, ev.x, ev.y, 6, 0x8a5a3a); break;
      case 'kill': {
        const color = client.players.get(ev.pid)?.color ?? 0xffffff;
        burst(embers, ev.x, ev.y, 34, color); burst(sparks, ev.x, ev.y, 40, 0xffffff);
        flash(ev.x, ev.y, color, 9, 2.5, 0.5);
        if (ev.pid === me) shake = 34;
        break;
      }
      case 'shot': flash(ev.x, ev.y, 0xffc060, 3, 1.4, 0.07); if (ev.pid === me) shake = Math.max(shake, 3); break;
      case 'dash': burst(embers, ev.x, ev.y, 12, client.players.get(ev.pid)?.color ?? 0xffffff); break;
      case 'pulse': ring(ev.x, ev.y, ev.r, 0x7fd8ff, 0.3); flash(ev.x, ev.y, 0x7fd8ff, ev.r * 1.5, 2, 0.25); burst(sparks, ev.x, ev.y, 24, 0xbfeaff); break;
      case 'slamLand': ring(ev.x, ev.y + 0.4, Math.min(6, 1.5 + ev.s / 5), 0xffe0b0, 0.3); burst(sparks, ev.x, ev.y + 0.5, 18, 0xfff2c0); if (ev.pid === me) shake = Math.max(shake, 10 + ev.s / 2); break;
      case 'thrust': case 'burn': {
        const tint = ev.t === 'burn' ? 0x7fd8ff : 0xff8a3a;
        embers.setParticleTint?.(tint);
        embers.emitParticleAt((ev.x - ev.dx * 0.7) * PPM, (ev.y - ev.dy * 0.7) * PPM, ev.t === 'burn' ? 6 : 4);
        break;
      }
      case 'flameout': burst(embers, ev.x, ev.y, 10, 0x555b63); break;
      case 'jump': if (ev.k) burst(sparks, ev.x, ev.y + 0.4, ev.k === 2 ? 8 : 5, 0xdde6ff); break;
      case 'grappleHit': burst(sparks, ev.x, ev.y, 10, 0x9dffb0); flash(ev.x, ev.y, 0x9dffb0, 2.5, 1.2, 0.15); break;
      case 'magnet': ring(ev.x, ev.y, Math.min(ev.r, 4), 0xc58bff, 0.2); break;
      case 'mineArm': flash(ev.x, ev.y, 0xff3b30, 2, 1.5, 0.2); break;
      case 'stick': burst(sparks, ev.x, ev.y, 6, 0xffd24a); break;
      case 'yank': case 'ram': burst(sparks, ev.x, ev.y, 8, 0xfff2c0); break;
      default: if (ev.c) burst(sparks, ev.x, ev.y, ev.big ? 16 : 6, ev.c);
    }
  }

  const game = new Phaser.Game({
    type: Phaser.WEBGL, parent, backgroundColor: '#07090c', banner: false,
    scale: { mode: Phaser.Scale.RESIZE, width: parent.clientWidth || innerWidth, height: parent.clientHeight || innerHeight },
    render: { antialias: true, powerPreference: 'high-performance', ...MetalRenderer.renderConfig },
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    audio: { noAudio: true },
    scene: Arena,
  });

  return {
    setQuality(q) { metal?.setQuality(q); },
    destroy() {
      for (const [type, fn] of offs) type === 'setting' ? fn() : client.off(type, fn);
      client.input = null; client.onViewAdd = null; client.onViewRemove = null;
      input?.destroy();
      metal?.destroy();
      game.destroy(true);
    },
  };
}
