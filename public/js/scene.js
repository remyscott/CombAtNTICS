// The Phaser scene: draws what the GameClient knows. One sprite per entity view, textures generated on demand
// by the metal renderer, plus the things only the eye needs: glows, embers, labels, camera. (Sparks are real: the server makes them, and they
// are drawn as entities like rounds.)
import Phaser from 'phaser';
import { MetalRenderer, PPM, glowHalo } from './render/metal.js';
import { captureInput } from './input.js';
import { MATERIALS } from '/shared/materials.js';
import { settings } from './settings.js';
import { sound } from './sound.js';
import { ballastOf, PARTS } from '/shared/parts/index.js';
import { FLAG, BTN } from '/shared/constants.js';
import { beamHit } from '/shared/parts/weapons/energy.js';
import { createCrosshair } from './crosshair.js';
import { createSpiderLegs } from './spiderlegs.js';
import { levelBadge } from './ui/levelbadge.js';
import { ghostBar, hullWarning } from './ghostbar.js';

// The core ballast is mass inside the core body (shared/sim/mech.js); this is how it looks.
const BALLAST_LOOK = {
  titaniumBallast: { half: 0.12, finish: { metal: 'titanium', detail: 'plate', rust: 0 } },
  tungstenBallast: { half: 0.14, finish: { metal: 'tungsten', detail: 'plate', rust: 0 } },
};

const VIEW_HEIGHT_M = 30;          // metres of arena visible top to bottom
const DEPTH = { terrain: 0, prop: 10, part: 20, core: 30, proj: 40, glow: 50, fx: 60, label: 70 };
const TERRAIN_FINISH = { metal: 'steel', detail: 'plate', rust: 0.55 };
const ATOM_SPEED = 140;          // m/s the atomizer's blast runs down its lance (its sound too: sound.js)
const ATOM_REACH_DRAWN = 120;    // the most of its lance that blasts (shared/parts/weapons/energy.js ATOM_REACH)
const STRIP_LIFE = 0.5;          // seconds each stretch of that blast lasts once the front has passed it
const FACE_MIN = 2;   // rad/s a single-edged blade must turn to show its edge the other way (shared/parts/weapons/katana.js)
// A shape mirrored across its body's x axis (y -> -y); a polygon's points reversed to keep its winding.
const mirrorShape = (s) => (s.t === 'circle' ? { ...s, y: -(s.y || 0) } : { ...s, pts: s.pts.map(([x, y]) => [x, -y]).reverse() });

export function startScene(client, parent, { quality = 'high' } = {}) {
  let metal = null, scene = null, input = null, terrain = null, lamps = [], embers = null, puffs = null, belts = [], bursts = [], ropes = null, overlay = null, crosshair = null, spiderLegs = null, shake = 0;
  let showHitboxes = !!settings.get('hitboxes');
  const rings = [];                // expanding shockwave circles: { x, y, r, max, life, color }
  const fireballs = [];            // explosions: { x, y, r, life, max, hot (0xRRGGBB), cool, lobes, jets, edge }
  const zones = [];                // blast shock fronts, reaching exactly the radius that hurts: { x, y, r, life, max, color, hot, seed }
  const atoms = [];                // the atomizer's blast where it lands: { x, y, r, life, max, seed }
  const strips = [];               // the atomizer's blast along its lance: { x1, y1, x2, y2, w, age, seed }
  const debris = [];               // wreckage from a destroyed mech: { x, y, vx, vy, a, w, size, color, life, max }
  const later = [];                // effects still to come: { t (seconds from now), fn }
  let punch = 0;                   // a brief zoom kick when you fire a big gun
  let scopes = [], scopeK = 0;     // laser sights of your steadied scoped guns this frame; how far the camera has gone over to them
  const SCOPE_RANGE = 60;
  let simMs = 0, statFrame = 0;
  const muzzles = [];              // muzzle blasts: { x, y, dx, dy, len, w, color, life, max }
  const lances = [];               // pulse beams fading out: { x1, y1, x2, y2, w, life, max }
  const slashes = [];              // katana cuts: an Iaido's arc ({ x, y, r, f, a, life, max }) or a Flash Cut's streak ({ x1, y1, x2, y2, tx, ty, f, ... })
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
      embers = this.add.particles(0, 0, 'fx-dot', {
        speed: { min: 40, max: 260 }, lifespan: { min: 300, max: 900 }, scale: { start: 0.5, end: 0 },
        alpha: { start: 0.9, end: 0 }, gravityY: -60, blendMode: 'ADD', emitting: false,
      }).setDepth(DEPTH.fx);

      // The map's own atmosphere (map.ambient, steam bursts): rising sparks, flame, smoke and steam.
      const fx = (cfg) => this.add.particles(0, 0, 'fx-dot', { emitting: false, ...cfg });
      puffs = {
        rise: fx({ speedY: { min: -170, max: -60 }, speedX: { min: -25, max: 25 }, lifespan: { min: 900, max: 2200 }, scale: { start: 0.35, end: 0 },
          alpha: { start: 0.95, end: 0 }, tint: [0xffd070, 0xff8a3a, 0xff5a1e], blendMode: 'ADD' }).setDepth(DEPTH.fx),
        flame: fx({ speedY: { min: -110, max: -40 }, speedX: { min: -18, max: 18 }, lifespan: { min: 220, max: 520 }, scale: { start: 1.1, end: 0.15 },
          alpha: { start: 0.85, end: 0 }, tint: [0xfff0a0, 0xffa040, 0xff5a14], blendMode: 'ADD' }).setDepth(DEPTH.prop + 1),
        smoke: fx({ speedY: { min: -45, max: -20 }, speedX: { min: -12, max: 12 }, lifespan: { min: 2600, max: 4200 }, scale: { start: 0.7, end: 3.4 },
          alpha: { start: 0.32, end: 0 }, tint: 0x241f1c }).setDepth(DEPTH.terrain + 1),
        steam: fx({ speedY: { min: -600, max: -360 }, speedX: { min: -30, max: 30 }, lifespan: { min: 900, max: 1500 }, scale: { start: 0.7, end: 3 },
          alpha: { start: 0.45, end: 0 }, tint: 0xe8eef2 }).setDepth(DEPTH.fx),
        wisp: fx({ speedY: { min: -60, max: -25 }, speedX: { min: -10, max: 10 }, lifespan: { min: 1400, max: 2600 }, scale: { start: 0.4, end: 1.8 },
          alpha: { start: 0.22, end: 0 }, tint: 0xdfe6ea }).setDepth(DEPTH.fx),
      };
      puffs.embers = puffs.rise;

      // Ropes (grapple tethers) and shockwave rings are drawn fresh every frame.
      ropes = this.add.graphics().setDepth(DEPTH.proj - 1);
      // Spider Legs' legs: drawn only, behind the hull and its parts.
      spiderLegs = createSpiderLegs(this, client, DEPTH.part - 1);
      // Health bars over other mechs, and the optional hitbox outlines.
      overlay = this.add.graphics().setDepth(DEPTH.label - 1);
      offs.push(['setting', settings.on('hitboxes', (v) => { showHitboxes = !!v; })]);
      // The firing indicator, over everything. Its cursor is worked out from this frame's scroll and zoom (the
      // camera's own matrix is a frame old until it renders), so the reticle sits exactly under the mouse.
      crosshair = createCrosshair(this, client, {
        ppm: PPM, depth: DEPTH.label + 1, scoped: () => scopes.length > 0,
        pointer: () => {
          const cam = this.cameras.main, rect = this.game.canvas.getBoundingClientRect();
          const sx = (input.mouseX - rect.left) * this.scale.width / rect.width, sy = (input.mouseY - rect.top) * this.scale.height / rect.height;
          return { x: (sx - cam.width / 2) / cam.zoom + cam.scrollX + cam.width / 2, y: (sy - cam.height / 2) / cam.zoom + cam.scrollY + cam.height / 2 };
        },
      });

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
      listen('fxNow', onFxNow);
      listen('welcome', buildMap);
      listen('players', () => { for (const d of drawn.values()) if (d.view.core) styleCore(d); });
      if (client.map) buildMap();
      this.scale.on('resize', fitCamera);
      fitCamera();
    }

    update(time, delta) {
      const now = performance.now();
      client.update(now);
      // For the FPS readout (Settings): where the frame goes. Prediction cost, and what the renderer drew.
      simMs += (performance.now() - now - simMs) * 0.05;
      if (++statFrame % 30 === 0) {
        const s = metal.stats();
        client.hud.dbg = `sim ${simMs.toFixed(1)} ms · ${s.drawCalls} draws · ${s.quads} quads · ${s.lights}/${s.maxLights} lights · ${s.atlasPages} pages · ${drawn.size} things · ${flashes.length} flashes`;
      }
      while (pendingAdds.length) addView(pendingAdds.pop());
      const dt = delta / 1000;

      for (const d of drawn.values()) {
        const { view, sprite } = d;
        const x = view.x * PPM, y = view.y * PPM;
        const vis = view.ready && !view.hidden;
        sprite.setVisible(vis);
        sprite.setPosition(x, y);
        sprite.rotation = view.a;
        // A struck thing flashes white for a moment.
        const hot = view.hitAt && now - view.hitAt < 90;
        if (hot !== d.hot) {
          d.hot = hot;
          for (const s of d.mirror ? [sprite, d.mirror] : [sprite]) {
            if (hot) s.setTintFill(0xffffff);   // MetalImage: a near-unlit solid flash
            else s.clearTint();
          }
        }
        if (d.mirror) faceBlade(d, vis, x, y, dt);
        if (d.glow) {
          d.glow.setPosition(x, y);
          if (vis !== d.glowVis) { d.glowVis = vis; d.glow.setVisible(vis); }
        }
        if (d.eye) {
          d.eye.setVisible(view.ready); d.eye.setPosition(x, y); d.eye.rotation = view.a;
          // The eye of a mech with a part venting gutters: its state should be readable at a glance.
          const vent = (client.mechs.get(view.mechPid)?.flags || 0) & FLAG.VENT;
          d.eye.setAlpha(vent ? 0.15 + 0.35 * (Math.sin(now / 45) > 0.2 ? 1 : 0) : 1);
        }
        if (d.ballast) { d.ballast.setVisible(view.ready); d.ballast.setPosition(x, y); d.ballast.rotation = view.a; }
        if (d.label) {
          d.label.setVisible(view.ready);
          // The level badge sits left of the name; the pair is centred over the mech.
          const lv = client.players.get(view.mechPid)?.level;
          if (lv != null && lv !== d.badgeLv) setBadge(d, lv);
          const ly = y - 1.32 * PPM;
          if (d.badge) {
            const bw = d.badge.displayWidth * 0.62, lw = d.label.displayWidth;
            d.label.setPosition(x + bw / 2, ly);
            d.badge.setVisible(view.ready).setPosition(x - lw / 2 - bw / 2 + d.badge.displayWidth * 0.06, ly - d.label.displayHeight * 0.45);
          } else d.label.setPosition(x, ly);
        }
      }

      // Camera: follow the player, leaning a little towards the cursor.
      const cam = this.cameras.main, rect = this.game.canvas.getBoundingClientRect();
      const lean = 0.16 / cam.zoom;
      let tx = client.focus.x * PPM + (input.mouseX - rect.left - rect.width / 2) * lean;
      let ty = client.focus.y * PPM + (input.mouseY - rect.top - rect.height / 2) * lean;
      // Scoped: the camera slides out towards the cursor, further the further it is from you. Measured from the
      // screen centre (where you sit before the slide), not your on-screen spot, so the slide can't chase itself.
      findScopes();
      scopeK += ((scopes.length ? 1 : 0) - scopeK) * (1 - Math.exp(-6 * dt));
      if (scopeK > 0.01) {
        const reach = 0.55 / cam.zoom * scopeK;
        tx += (input.mouseX - rect.left - rect.width / 2) * reach;
        ty += (input.mouseY - rect.top - rect.height / 2) * reach;
      }
      const k = 1 - Math.exp(-9 * dt);
      this.cx = this.cx == null ? tx : this.cx + (tx - this.cx) * k;
      this.cy = this.cy == null ? ty : this.cy + (ty - this.cy) * k;
      shake *= Math.exp(-7 * dt);
      cam.centerOn(this.cx + (Math.random() - 0.5) * shake, this.cy + (Math.random() - 0.5) * shake);

      if (punch > 0.002) { punch *= Math.exp(-8 * dt); cam.setZoom((this.scale.height / (VIEW_HEIGHT_M * PPM)) * (1 + punch)); } else if (punch) { punch = 0; fitCamera(); }
      // With an indicator on screen the reticle is the cursor (base.css hides the OS one over the canvas).
      parent.classList.toggle('aiming', crosshair.update());
      for (let i = later.length - 1; i >= 0; i--) { later[i].t -= dt; if (later[i].t <= 0) { const { fn } = later[i]; later.splice(i, 1); fn(); } }
      drawRopesAndRings(dt);
      drawMachinery(now, dt);
      spiderLegs.update(dt);
      drawStates(now, dt);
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
    // Wreckage: tumbling plates that fall, fade and are gone.
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life -= dt;
      if (d.life <= 0) { debris.splice(i, 1); continue; }
      d.vy += 26 * dt; d.vx *= Math.exp(-0.6 * dt);
      d.x += d.vx * dt; d.y += d.vy * dt; d.a += d.w * dt;
      const c = Math.cos(d.a), s = Math.sin(d.a), hw = d.size * PPM, hh = d.size * 0.55 * PPM, x = d.x * PPM, y = d.y * PPM;
      const pt = (px, py) => ({ x: x + px * c - py * s, y: y + px * s + py * c });
      ropes.fillStyle(d.color, Math.min(1, d.life / (d.max * 0.4)));
      ropes.fillPoints([pt(-hw, -hh), pt(hw, -hh), pt(hw * 0.7, hh), pt(-hw, hh * 0.6)], true);
    }
    // Fireballs: a ragged cluster of flame lobes and jets that bursts out, cools, and rolls up as smoke.
    for (let i = fireballs.length - 1; i >= 0; i--) {
      const f = fireballs[i];
      f.life -= dt;
      if (f.life <= 0) { fireballs.splice(i, 1); continue; }
      const k = 1 - f.life / f.max, grow = 1 - (1 - k) ** 3;
      const x = f.x * PPM, y = f.y * PPM, R = f.r * PPM;
      const lobe = (j, l, spread, size, rise) => ({
        cx: x + Math.cos(l.a) * l.d * R * spread, cy: y + Math.sin(l.a) * l.d * R * spread - rise, r: l.s * R * size, j, ph: l.ph,
      });
      // Smoke: dark puffs drifting up and spreading, thickening as the fire dies.
      const smokeA = 0.42 * Math.min(1, k * 3) * (1 - k);
      if (smokeA > 0.01) f.lobes.forEach((l, j) => {
        const b = lobe(j, l, 0.7 + 1.1 * grow, 0.8 + 0.9 * grow, k * R * 0.7);
        ropes.fillStyle(0x17120e, smokeA).fillPoints(blob(b.cx, b.cy, b.r, f.edge, j, b.ph + k * 3), true);
      });
      // Jets: flame tongues thrown out past the lobes in the first instant.
      if (k < 0.4) {
        const q = k / 0.4, ext = 0.45 + 0.55 * Math.sqrt(q);
        for (const t of f.jets) {
          const dx = Math.cos(t.a), dy = Math.sin(t.a), L = t.len * R * ext, W = t.w * R * (1 - q * 0.6);
          const tri = (len, wid) => [{ x: x - dy * wid, y: y + dx * wid }, { x: x + dx * len, y: y + dy * len }, { x: x + dy * wid, y: y - dx * wid }];
          ropes.fillStyle(f.cool, 0.7 * (1 - q)).fillPoints(tri(L, W), true);
          ropes.fillStyle(f.hot, 0.9 * (1 - q) ** 1.5).fillPoints(tri(L * 0.7, W * 0.55), true);
        }
      }
      // Flame lobes: an outer cooling layer and a hot inner one, each lumpy and boiling.
      f.lobes.forEach((l, j) => {
        const b = lobe(j, l, 0.4 + 0.8 * grow, 0.55 + 0.6 * grow, k * R * 0.35);
        ropes.fillStyle(f.cool, 0.7 * (1 - k) ** 1.4).fillPoints(blob(b.cx, b.cy, b.r, f.edge, j, b.ph + k * 5), true);
      });
      f.lobes.forEach((l, j) => {
        const b = lobe(j, l, 0.3 + 0.6 * grow, 0.35 + 0.35 * grow, k * R * 0.3);
        ropes.fillStyle(f.hot, 0.9 * (1 - k) ** 2).fillPoints(blob(b.cx, b.cy, b.r, f.edge, j + 5, b.ph + k * 7), true);
      });
      if (k < 0.3) ropes.fillStyle(0xffffff, 0.95 * (1 - k / 0.3)).fillPoints(blob(x, y, R * (0.18 + 0.35 * k), f.edge, 3, k * 9), true);
    }
    // Blast zones: a soft, uneven pressure wave that races out to the damage radius, then creeps on a little as it
    // thins and fades, over a glow that is densest at the centre (where the damage is) and gone in half a second.
    for (let i = zones.length - 1; i >= 0; i--) {
      const z = zones[i];
      z.life -= dt;
      if (z.life <= 0) { zones.splice(i, 1); continue; }
      shock(z.x * PPM, z.y * PPM, z.r * PPM, 1 - z.life / z.max, z.color, z.hot, z.seed);
    }
    // The atomizer's lance blast: a detonation front runs down the line at ATOM_SPEED, and behind it each stretch of
    // the line throws a pair of shock walls straight out to the blast's width, over a violet glow, with arcs.
    for (let i = strips.length - 1; i >= 0; i--) {
      const st = strips[i];
      st.age += dt;
      const dx = st.x2 - st.x1, dy = st.y2 - st.y1, L = Math.hypot(dx, dy) || 0.001;
      if (st.age > L / ATOM_SPEED + STRIP_LIFE) { strips.splice(i, 1); continue; }
      const ux = dx / L, uy = dy / L, nx = -uy, ny = ux, W = st.w * PPM, ns = st.seed.length;
      const n = Math.max(2, Math.min(80, Math.ceil(L / 0.75)));
      const pts = [];
      for (let j = 0; j <= n; j++) {
        const s = (j / n) * L, tau = st.age - s / ATOM_SPEED;
        if (tau < 0) break;
        const k = Math.min(1, tau / STRIP_LIFE), front = 1 - (1 - Math.min(1, tau / 0.16)) ** 3;
        const a = tau < 0.16 ? 1 : Math.max(0, 1 - (tau - 0.16) / (STRIP_LIFE - 0.16)) ** 1.5;
        const wob = 1 + 0.06 * (st.seed[j % ns] - 0.5) + 0.03 * Math.sin(j * 1.3 + tau * 9);
        const off = W * (front + 0.1 * Math.max(0, (tau - 0.16) / STRIP_LIFE)) * wob;
        pts.push({ x: (st.x1 + ux * s) * PPM, y: (st.y1 + uy * s) * PPM, off, a, k, tau, j });
      }
      for (let j = 0; j + 1 < pts.length; j++) {
        const p0 = pts[j], p1 = pts[j + 1], a = (p0.a + p1.a) / 2, k = (p0.k + p1.k) / 2;
        if (a <= 0.01) continue;
        const side = (p, sgn, f) => ({ x: p.x + nx * p.off * sgn * f, y: p.y + ny * p.off * sgn * f });
        // The glow between the walls, densest along the line (where the damage is), gone by half its life.
        const g = Math.max(0, 1 - k * 2);
        if (g > 0) for (const f of [1, 0.6, 0.3]) ropes.fillStyle(0x7a4bff, 0.07 * g).fillPoints([side(p0, 1, f), side(p1, 1, f), side(p1, -1, f), side(p0, -1, f)], true);
        // The walls: a wide faint band, a narrower one, and a thin hot edge, each wavering with the blast's noise.
        const sv = st.seed[(p0.j * 7) % ns], thin = 1 - 0.6 * k;
        for (const sgn of [1, -1]) {
          const q0 = side(p0, sgn, 1), q1 = side(p1, sgn, 1);
          ropes.lineStyle(W * 0.35 * thin * (0.7 + 0.3 * sv), 0x9a7bff, 0.1 * a * (0.55 + 0.45 * sv)).lineBetween(q0.x, q0.y, q1.x, q1.y);
          ropes.lineStyle(W * 0.14 * thin * (0.7 + 0.3 * sv), 0x9a7bff, 0.22 * a * (0.55 + 0.45 * sv)).lineBetween(q0.x, q0.y, q1.x, q1.y);
          ropes.lineStyle(Math.max(1.5, W * 0.035), 0xf0e8ff, 0.6 * a * (1 - k) * (0.55 + 0.45 * sv)).lineBetween(q0.x, q0.y, q1.x, q1.y);
        }
        // The line itself, white-hot where the front has just been.
        const hot = Math.max(0, 1 - (p0.tau + p1.tau) / 2 / 0.2);
        if (hot > 0) ropes.lineStyle(W * 0.25 * hot, 0xf4eeff, 0.8 * hot).lineBetween(p0.x, p0.y, p1.x, p1.y);
      }
      // The front: a bright knot running down the line, and arcs jumping out to the walls behind it.
      const head = pts.at(-1);
      if (head && st.age < L / ATOM_SPEED) {
        ropes.fillStyle(0x9a7bff, 0.35).fillCircle(head.x, head.y, W * 0.7);
        ropes.fillStyle(0xffffff, 0.95).fillCircle(head.x, head.y, W * 0.25);
      }
      for (let b = 0; b < 4 && pts.length > 1; b++) {
        const p = pts[Math.floor(Math.random() * pts.length)];
        if (p.tau > STRIP_LIFE * 0.55) continue;
        const sgn = Math.random() < 0.5 ? 1 : -1, reach = p.off * (0.6 + 0.5 * Math.random()), slip = (Math.random() - 0.5) * W * 1.2;
        bolt(p.x, p.y, p.x + nx * reach * sgn + ux * slip, p.y + ny * reach * sgn + uy * slip, Math.max(1.2, W * 0.04), 1 - p.tau / (STRIP_LIFE * 0.55));
      }
    }
    // The atomizer's blast where it lands: a white pinpoint that swells into a violet sphere, crackling with arcs.
    for (let i = atoms.length - 1; i >= 0; i--) {
      const o = atoms[i];
      o.life -= dt;
      if (o.life <= 0) { atoms.splice(i, 1); continue; }
      const k = 1 - o.life / o.max, x = o.x * PPM, y = o.y * PPM, R = o.r * PPM, grow = 1 - (1 - Math.min(1, k / 0.35)) ** 3;
      const fade = (1 - k) ** 1.5;
      ropes.fillStyle(0x3a1890, 0.22 * fade).fillCircle(x, y, R * (0.35 + 0.75 * grow));
      ropes.fillStyle(0x7a4bff, 0.3 * fade).fillCircle(x, y, R * (0.25 + 0.5 * grow));
      ropes.fillStyle(0xc4b0ff, 0.55 * fade ** 1.4).fillCircle(x, y, R * (0.15 + 0.3 * grow));
      ropes.fillStyle(0xffffff, 0.95 * Math.max(0, 1 - k / 0.3)).fillCircle(x, y, R * (0.06 + 0.22 * Math.min(1, k / 0.1)) * (1 - k * 0.8));
      if (k < 0.55) for (let j = 0; j < 6; j++) {
        const a = Math.random() * Math.PI * 2, L = R * (0.6 + 0.6 * Math.random()) * (0.5 + 0.5 * grow);
        bolt(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, Math.max(1.2, R * 0.03), 1 - k / 0.55);
      }
    }
    // Tracers: every round trails a streak of light as long as its last few hundredths of a second of flight.
    const wv = scene.cameras.main.worldView, margin = 6 * PPM;
    for (const d of drawn.values()) {
      const v = d.view, tr = v.kind.tracer;
      if (!tr) continue;
      if (!v.ready || v.hidden) { d.tail = null; continue; }
      const x = v.x * PPM, y = v.y * PPM;
      if (x < wv.x - margin || x > wv.right + margin || y < wv.y - margin || y > wv.bottom + margin) { d.tail = null; continue; }   // off screen
      if (!d.tail) { d.tail = { x, y }; continue; }
      const t = d.tail, keep = Math.exp(-dt / tr.t);
      t.x = x + (t.x - x) * keep; t.y = y + (t.y - y) * keep;
      const len = Math.hypot(t.x - x, t.y - y), max = 5 * PPM;
      if (len > max) { t.x = x + (t.x - x) * max / len; t.y = y + (t.y - y) * max / len; }
      if (len < 2) continue;
      const w = tr.w * PPM, mx = (x + t.x) / 2, my = (y + t.y) / 2;
      ropes.lineStyle(w * 1.8, tr.color, 0.3).lineBetween(t.x, t.y, x, y);
      ropes.lineStyle(Math.max(1.5, w * 0.7), 0xffffff, 0.9).lineBetween(mx, my, x, y);
    }
    // Muzzle blasts: a spike of flame down the barrel's line with two short side jets, gone in a few frames.
    for (let i = muzzles.length - 1; i >= 0; i--) {
      const m = muzzles[i];
      m.life -= dt;
      if (m.life <= 0) { muzzles.splice(i, 1); continue; }
      const k = m.life / m.max, x = m.x * PPM, y = m.y * PPM, L = m.len * PPM * (0.6 + 0.4 * k), W = m.w * PPM * k;
      const px = -m.dy, py = m.dx;
      const spike = (ax, ay, len, wid, color, alpha) => ropes.fillStyle(color, alpha).fillPoints([
        { x: x + px * wid, y: y + py * wid }, { x: x + ax * len, y: y + ay * len }, { x: x - px * wid, y: y - py * wid }, { x: x - ax * len * 0.12, y: y - ay * len * 0.12 }], true);
      spike(m.dx, m.dy, L, W, m.color, 0.55 * k);
      spike(m.dx * 0.6 + px * 0.8, m.dy * 0.6 + py * 0.8, L * 0.45, W * 0.6, m.color, 0.5 * k);
      spike(m.dx * 0.6 - px * 0.8, m.dy * 0.6 - py * 0.8, L * 0.45, W * 0.6, m.color, 0.5 * k);
      spike(m.dx, m.dy, L * 0.6, W * 0.5, 0xffffff, 0.9 * k);
    }
    // Pulse lances: a thick bright line that thins and fades in a quarter of a second.
    for (let i = lances.length - 1; i >= 0; i--) {
      const l = lances[i];
      l.life -= dt;
      if (l.life <= 0) { lances.splice(i, 1); continue; }
      const k = l.life / l.max, w = l.w * PPM;
      const jx = (Math.random() - 0.5) * 0.06 * PPM, jy = (Math.random() - 0.5) * 0.06 * PPM;
      ropes.lineStyle(w * 2.6 * k, 0x7a4bff, 0.25 * k).lineBetween(l.x1 * PPM, l.y1 * PPM, l.x2 * PPM, l.y2 * PPM);
      ropes.lineStyle(w * 1.2 * k, 0xb49bff, 0.7 * k).lineBetween(l.x1 * PPM + jx, l.y1 * PPM + jy, l.x2 * PPM, l.y2 * PPM);
      ropes.lineStyle(Math.max(1, w * 0.45 * k), 0xffffff, 0.95 * k).lineBetween(l.x1 * PPM, l.y1 * PPM, l.x2 * PPM, l.y2 * PPM);
      // The atomizer's lance stays charged while its chain runs down it: arcs crawl along the line.
      if (l.atom) for (let j = 0; j < 3; j++) {
        const t0 = Math.random(), t1 = Math.min(1, t0 + 0.04 + Math.random() * 0.06);
        bolt((l.x1 + (l.x2 - l.x1) * t0) * PPM, (l.y1 + (l.y2 - l.y1) * t0) * PPM, (l.x1 + (l.x2 - l.x1) * t1) * PPM, (l.y1 + (l.y2 - l.y1) * t1) * PPM, Math.max(1, w * 0.12), k);
      }
    }
    // Katana cuts. An Iaido: a bright edge sweeping once round the circle it cut, its trail fading behind it. A Flash
    // Cut: the streak from where the mech was to where it landed, and the cut across the target.
    for (let i = slashes.length - 1; i >= 0; i--) {
      const sl = slashes[i];
      sl.life -= dt;
      if (sl.life <= 0) { slashes.splice(i, 1); continue; }
      const k = sl.life / sl.max;
      if (sl.r) {
        const sweep = Math.min(1, (1 - k) * 2.2) * Math.PI * 2, head = sl.a + sl.f * sweep, tail = sl.a + sl.f * Math.max(0, sweep - Math.PI * 1.4);
        const arc = (w, color, alpha, rr = sl.r) => {
          ropes.lineStyle(w, color, alpha).beginPath();
          ropes.arc(sl.x * PPM, sl.y * PPM, rr * PPM, Math.min(head, tail), Math.max(head, tail), false);
          ropes.strokePath();
        };
        arc(0.5 * PPM * k, 0x9fdcff, 0.25 * k, sl.r * 0.92);
        arc(0.16 * PPM * k, 0xdff4ff, 0.7 * k);
        arc(Math.max(1.5, 0.05 * PPM), 0xffffff, 0.95 * k);
      } else {
        const X1 = sl.x1 * PPM, Y1 = sl.y1 * PPM, X2 = sl.x2 * PPM, Y2 = sl.y2 * PPM;
        ropes.lineStyle(0.6 * PPM * k, 0x9fdcff, 0.22 * k).lineBetween(X1, Y1, X2, Y2);
        ropes.lineStyle(Math.max(1.5, 0.12 * PPM * k), 0xffffff, 0.85 * k).lineBetween(X1, Y1, X2, Y2);
        // The cut: a short bright stroke across the target, square to the way the blade came round.
        let dx = sl.tx - sl.x2, dy = sl.ty - sl.y2;
        const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
        const L = 1.4 * PPM, cx = sl.tx * PPM, cy = sl.ty * PPM, px = -dy * sl.f, py = dx * sl.f;
        ropes.lineStyle(0.3 * PPM * k, 0xbfe8ff, 0.4 * k).lineBetween(cx - px * L - dx * 0.3 * PPM, cy - py * L - dy * 0.3 * PPM, cx + px * L + dx * 0.3 * PPM, cy + py * L + dy * 0.3 * PPM);
        ropes.lineStyle(Math.max(1.5, 0.08 * PPM), 0xffffff, k).lineBetween(cx - px * L - dx * 0.3 * PPM, cy - py * L - dy * 0.3 * PPM, cx + px * L + dx * 0.3 * PPM, cy + py * L + dy * 0.3 * PPM);
      }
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

  // The map's moving parts that have no body of their own: the belts' running surface (slats sliding along at the
  // belt's speed), its ambient particles, and steam bursts from the vents.
  let ambientAcc = null;
  function drawMachinery(now, dt) {
    const wv = scene.cameras.main.worldView, m = 4 * PPM;
    const seen = (x0, x1, y) => x1 * PPM > wv.x - m && x0 * PPM < wv.right + m && y * PPM > wv.y - m && y * PPM < wv.bottom + m;
    const px = 1 / scene.cameras.main.zoom;
    for (const b of belts) {
      if (!seen(b.x0, b.x1, b.y)) continue;
      const gap = 0.7, off = (((now / 1000) * b.speed) % gap + gap) % gap;
      ropes.lineStyle(Math.max(1.5 * px, 0.07 * PPM), 0x0e1012, 0.6);
      for (let x = b.x0 + off; x < b.x1; x += gap) ropes.lineBetween(x * PPM, (b.y + 0.06) * PPM, x * PPM, (b.y + b.d * 0.8) * PPM);
      ropes.lineStyle(1.2 * px, 0xffc040, 0.35).lineBetween(b.x0 * PPM, b.y * PPM, b.x1 * PPM, b.y * PPM);
    }
    const amb = client.map?.ambient || [];
    ambientAcc ??= amb.map(() => 0);
    amb.forEach((a, i) => {
      if (!seen(a.x0, a.x1, a.y)) { ambientAcc[i] = 0; return; }
      ambientAcc[i] += a.rate * dt;
      const em = puffs[a.kind];
      while (ambientAcc[i] >= 1 && em) { ambientAcc[i]--; em.emitParticleAt((a.x0 + Math.random() * (a.x1 - a.x0)) * PPM, a.y * PPM, 1); }
    });
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt;
      if (b.life <= 0) { bursts.splice(i, 1); continue; }
      b.acc += 70 * dt;
      while (b.acc >= 1) { b.acc--; puffs.steam.emitParticleAt((b.x + (Math.random() - 0.5) * 1.6) * PPM, b.y * PPM, 1); }
    }
  }

  // Your own scoped guns while the steady key is held (and no blade has the key): where each laser runs and ends.
  function findScopes() {
    scopes = [];
    const mech = client.mech;
    if (!mech || !(input.buttons & BTN.BRAKE)) return;
    if (mech.parts.some((p) => p.slot === 'weapon' && (p.meta.class || 'melee') === 'melee')) return;
    const core = client.views.get(mech.core.id);
    if (!core?.ready) return;
    for (const p of mech.parts) {
      if (!p.meta.scope || !p.ent) continue;
      const v = client.views.get(p.ent.id);
      if (!v?.ready) continue;
      const dx = Math.cos(v.a), dy = Math.sin(v.a), mz = (p.meta.gun?.len ?? 1.4) * (v.scale || 1);
      const hit = beamHit(client.sim, mech, v.a, { range: SCOPE_RANGE }, core);   // from where the laser is drawn
      const len = Math.max(mz, hit ? hit.fraction * SCOPE_RANGE : SCOPE_RANGE);
      scopes.push({ x0: core.x, y0: core.y, dx, dy, mz, len, hit: !!hit, mech: !!hit && !hit.ent.isGround && !!hit.ent.mech });
    }
  }

  function drawScopes(now) {
    const px = 1 / scene.cameras.main.zoom;
    for (const s of scopes) {
      const x0 = (s.x0 + s.dx * s.mz) * PPM, y0 = (s.y0 + s.dy * s.mz) * PPM, x1 = (s.x0 + s.dx * s.len) * PPM, y1 = (s.y0 + s.dy * s.len) * PPM;
      const color = s.mech ? 0xff3030 : 0xff5a4a, a = scopeK;
      ropes.lineStyle(5 * px, color, 0.12 * a).lineBetween(x0, y0, x1, y1);
      ropes.lineStyle(1.6 * px, color, 0.85 * a).lineBetween(x0, y0, x1, y1);
      // Range ticks every five metres.
      for (let d = 5; d < s.len - 0.5; d += 5) {
        const tx = (s.x0 + s.dx * d) * PPM, ty = (s.y0 + s.dy * d) * PPM, t = (d % 10 ? 3 : 6) * px;
        ropes.lineStyle(1.2 * px, color, 0.6 * a).lineBetween(tx - s.dy * t, ty + s.dx * t, tx + s.dy * t, ty - s.dx * t);
      }
      if (!s.hit) continue;
      // Where it rests: a dot and a reticle that tightens onto a mech.
      const r = (s.mech ? 0.55 + 0.06 * Math.sin(now / 60) : 0.4) * PPM;
      ropes.fillStyle(0xffffff, 0.95 * a).fillCircle(x1, y1, 2.2 * px);
      ropes.fillStyle(color, 0.5 * a).fillCircle(x1, y1, 5 * px);
      ropes.lineStyle((s.mech ? 2.4 : 1.4) * px, color, 0.9 * a).strokeCircle(x1, y1, r);
      for (let i = 0; i < 4; i++) {
        const c = Math.cos(i * Math.PI / 2), sn = Math.sin(i * Math.PI / 2);
        ropes.lineBetween(x1 + c * r * 0.7, y1 + sn * r * 0.7, x1 + c * r * 1.45, y1 + sn * r * 1.45);
      }
    }
  }

  // What each mech is doing, drawn on it: shield field, repair swarm, reloading, a charging pulse, a firing beam.
  // All of it comes from the mech's status flags (snapshot for others, prediction for yourself).
  let stateT = 0;
  function drawStates(now, dt) {
    stateT += dt;
    const tickFx = stateT > 0.12;
    if (tickFx) stateT = 0;
    const px = 1 / scene.cameras.main.zoom;
    drawScopes(now);
    for (const [pid, m] of client.mechs) {
      const f = m.flags || 0;
      if (!f) continue;
      const core = client.views.get(m.core);
      if (!core?.ready) continue;
      const x = core.x * PPM, y = core.y * PPM;
      if (f & FLAG.SHIELD) {
        const field = (m.loadout?.modules || []).map((id) => PARTS[id]?.meta.radius).find(Boolean) || 1.6;
        const r = (field * (core.scale || 1) + 0.03 * Math.sin(now / 130)) * PPM;
        // A Riot Plate is only the arc its plate faces (120 degrees about the plate's angle).
        let plate = null;
        if (m.loadout?.modules?.includes('shieldRiot')) for (const v of client.views.values()) if (v.mechPid === pid && v.kind.name === 'riotPlate' && v.ready) { plate = v; break; }
        if (plate) {
          const a0 = plate.a - Math.PI / 3, a1 = plate.a + Math.PI / 3;
          ropes.lineStyle(2.5 * px + 1.5, 0x7fd0ff, 0.75).beginPath().arc(x, y, r, a0, a1).strokePath();
          ropes.lineStyle(1, 0xffffff, 0.35).beginPath().arc(x, y, r * 0.93, a0, a1).strokePath();
        } else {
          ropes.fillStyle(0x4aa8ff, 0.07).fillCircle(x, y, r);
          ropes.lineStyle(2.5 * px + 1.5, 0x7fd0ff, 0.75).strokeCircle(x, y, r);
          ropes.lineStyle(1, 0xffffff, 0.35).strokeCircle(x, y, r * 0.93);
        }
      }
      if (f & FLAG.REPAIR) {
        // A green ring of motes orbiting the hull.
        for (let i = 0; i < 6; i++) {
          const a = now / 260 + (i * Math.PI) / 3, rr = (0.78 + 0.1 * Math.sin(now / 90 + i)) * PPM;
          ropes.fillStyle(0x7dff8a, 0.9).fillCircle(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 0.06 * PPM);
        }
        if (tickFx) { embers.setParticleTint?.(0x7dff8a); embers.emitParticleAt(x + (Math.random() - 0.5) * PPM, y + (Math.random() - 0.5) * PPM, 1); }
      }
      if (f & FLAG.RELOAD) {
        // A brass arc sweeping round the core while a magazine goes in.
        const a = now / 110;
        ropes.lineStyle(3 * px + 1.5, 0xd9a84a, 0.9);
        ropes.beginPath(); ropes.arc(x, y, 0.72 * PPM, a, a + 1.6); ropes.strokePath();
      }
      if (f & FLAG.NITRO) {
        // Nitro: flame out of the back of the chassis, the way it is not going.
        const moved = core.x - (m.nitroX ?? core.x);
        m.nitroX = core.x;
        if (Math.abs(moved) > 0.002) m.nitroBack = moved > 0 ? -1 : 1;
        const back = m.nitroBack || -1, ca = Math.cos(core.a || 0), sa = Math.sin(core.a || 0), k = (core.scale || 1) * PPM;
        const fx = x + back * ca * 0.8 * k, fy = y + back * sa * 0.8 * k, len = (0.7 + 0.35 * Math.sin(now / 37) + 0.2 * Math.random()) * k;
        ropes.lineStyle(7 * px + 3, 0xff7a1a, 0.55).lineBetween(fx, fy, fx + back * ca * len, fy + back * sa * len);
        ropes.lineStyle(3 * px + 1.5, 0xfff0b0, 0.9).lineBetween(fx, fy, fx + back * ca * len * 0.6, fy + back * sa * len * 0.6);
      }
      if (!(f & (FLAG.BEAM | FLAG.CHARGE))) continue;
      // Heard for as long as it lasts: the beam's drone, the capacitor's climbing hum.
      {
        const dist = Math.hypot(core.x - client.focus.x, core.y - client.focus.y), vol = Math.max(0, 1 - dist / 45), pan = Math.max(-0.8, Math.min(0.8, (core.x - client.focus.x) / 22));
        if (f & FLAG.BEAM) sound.sustain('beam' + pid, 'beam', vol, pan);
        if (f & FLAG.CHARGE) {
          const own = pid === client.me?.pid ? client.mech?.parts.find((p) => p.meta.chargeMax && p.charge) : null;
          sound.sustain('charge' + pid, 'charging', vol, pan, own ? own.charge() : 0.4);
        }
      }
      const mech = pid === client.me?.pid ? client.mech : client.remote.get(pid);
      for (const id of m.ids) {
        const v = client.views.get(id), kind = v?.kind;
        if (!v?.ready) continue;
        const dx = Math.cos(v.a), dy = Math.sin(v.a);
        if (kind.chargeAt && f & FLAG.CHARGE) {
          const part = mech?.parts.find((p) => p.ent?.id === id), c = part?.charge ? part.charge() : 0.5 + 0.5 * Math.sin(now / 90);
          const cx = (core.x + dx * kind.chargeAt * v.scale) * PPM, cy = (core.y + dy * kind.chargeAt * v.scale) * PPM;
          ropes.fillStyle(0x9a7bff, 0.35).fillCircle(cx, cy, (0.12 + 0.3 * c) * PPM);
          ropes.fillStyle(0xffffff, 0.9).fillCircle(cx, cy, (0.05 + 0.12 * c) * PPM);
        }
        if (kind.beam && f & FLAG.BEAM && mech) {
          // Only the gun whose part is really firing, when we can tell (our own); others: every beam gun.
          const part = mech.parts.find((p) => p.ent?.id === id);
          if (mech === client.mech && part && !part.v[0]) continue;
          // Cast from the core as drawn, not from its body: the two are metres apart at speed.
          // One of two guns: from its own barrel, to one side of the core (Part.dualKind), as the server casts it.
          const side = (part?.side || 0) * (mech.scale || 1), o = { x: core.x - dy * side, y: core.y + dx * side };
          // The part's own ray where it has one (beam variants and mods: range, colour, width, a split into three).
          const b = part?.beam || kind.beam;
          for (const off of b.split ? [0, -b.split, b.split] : [0]) {
            const ra = v.a + off, dx = Math.cos(ra), dy = Math.sin(ra);
            const hit = beamHit(client.sim, mech, ra, b, o), len = hit ? hit.fraction * b.range : b.range;
            const mz = b.muzzle * (v.scale || 1);
            const x0 = (o.x + dx * mz) * PPM, y0 = (o.y + dy * mz) * PPM;
            const x1 = (o.x + dx * Math.max(mz, len)) * PPM, y1 = (o.y + dy * Math.max(mz, len)) * PPM;
            // A wide soft halo, a flickering coloured sheath, a white-hot core, and bright knots racing down it.
            const flick = 0.85 + 0.15 * Math.sin(now / 23) * Math.sin(now / 7);
            const w = 0.2 * flick * (b.width || 1) * PPM;
            ropes.lineStyle(w * 3.2, b.color, 0.08).lineBetween(x0, y0, x1, y1);
            ropes.lineStyle(w * 1.5, b.color, 0.3).lineBetween(x0, y0, x1, y1);
            ropes.lineStyle(w * 0.7, 0xbff4ff, 0.8).lineBetween(x0, y0, x1, y1);
            ropes.lineStyle(Math.max(1.5, w * 0.28), 0xffffff, 1).lineBetween(x0, y0, x1, y1);
            const L = Math.hypot(x1 - x0, y1 - y0), gap = 2.6 * PPM, shown = Math.min(L, 60 * PPM);
            for (let s = (now * 0.09 * PPM) % gap; s < shown; s += gap) {
              ropes.fillStyle(0xffffff, 0.55).fillCircle(x0 + dx * s, y0 + dy * s, w * 0.42);
            }
            // Muzzle bloom, and where it lands: a boiling white spot under a halo, throwing embers.
            ropes.fillStyle(b.color, 0.35).fillCircle(x0, y0, w * 1.8);
            ropes.fillStyle(0xffffff, 0.9).fillCircle(x0, y0, w * 0.8);
            if (hit) {
              const r = (0.32 + 0.12 * Math.sin(now / 17)) * PPM;
              ropes.fillStyle(b.color, 0.22).fillCircle(x1, y1, r * 2.2);
              ropes.fillStyle(0xbff4ff, 0.6).fillCircle(x1, y1, r);
              ropes.fillStyle(0xffffff, 0.95).fillCircle(x1, y1, r * 0.5);
              if (tickFx) { burst(embers, x1 / PPM, y1 / PPM, 2, b.color); }
            }
          }
        }
      }
    }
  }

  function drawOverlay() {
    overlay.clear();
    const px = 1 / scene.cameras.main.zoom;   // one screen pixel, in world units
    // Over every mech, yours included: name (a text object), then energy, then health.
    // ghost: where the value was a moment ago (ghostbar.js); the chunk between it and the value is what was just
    // lost, white the instant it goes and red while it waits to drain.
    // warn: the health bar's border (hullWarning): yellow around half, red and pulsing when low.
    const bar = (x, y, w, h, frac, color, ghost = null, warn = null) => {
      if (warn) overlay.lineStyle(2 * px, warn.color, warn.alpha).strokeRect(x - 2 * px, y - 2 * px, w + 4 * px, h + 4 * px);
      overlay.fillStyle(0x0b0d10, 0.85).fillRect(x - px, y - px, w + 2 * px, h + 2 * px);
      const f = Math.max(0, Math.min(1, frac));
      if (ghost && ghost.ghost > f + 0.002) overlay.fillStyle(lerpColor(0xff3b30, 0xffffff, ghost.flash), 1).fillRect(x + w * f, y, w * (ghost.ghost - f), h);
      overlay.fillStyle(color, 1).fillRect(x, y, w * f, h);
    };
    const now = performance.now();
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
      m.ghost ??= ghostBar();
      bar(x, yHealth, w, h, hp, 0x7dff8a, m.ghost.update(hp, now), hullWarning(hp, now));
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

  // A lumpy outline around (cx, cy): `edge` is a fireball's fixed noise, `j` picks a stretch of it, `ph` boils it.
  function blob(cx, cy, r, edge, j, ph) {
    const pts = [], n = 12;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2, w = 1 + 0.24 * edge[(i + j * 5) % edge.length] + 0.08 * Math.sin(ph + i * 1.7);
      pts.push({ x: cx + Math.cos(ang) * r * w, y: cy + Math.sin(ang) * r * w });
    }
    return pts;
  }

  function fireball(x, y, r, life, hot, cool) {
    if (fireballs.length >= 12) return;
    const lobes = [], jets = [], edge = [], nl = 6 + Math.floor(Math.random() * 3), nj = 9 + Math.floor(Math.random() * 5);
    for (let i = 0; i < nl; i++) lobes.push({ a: (i / nl) * Math.PI * 2 + Math.random() * 0.7, d: 0.15 + Math.random() * 0.35, s: 0.3 + Math.random() * 0.22, ph: Math.random() * 6 });
    for (let i = 0; i < nj; i++) jets.push({ a: Math.random() * Math.PI * 2, len: 0.6 + Math.random() * 0.4, w: 0.05 + Math.random() * 0.06 });
    for (let i = 0; i < 17; i++) edge.push(Math.random() * 2 - 1);
    fireballs.push({ x, y, r, life, max: life, hot, cool, lobes, jets, edge });
  }

  function lerpColor(a, b, k) {
    const ch = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
    return (ch(16) << 16) | (ch(8) << 8) | ch(0);
  }

  // A blast's shock front at age k (0..1) round (x, y), radius R (pixels): eases out to R by k = 0.3, then creeps on
  // to 1.1 R as it fades. Drawn as a ragged band, not a line: three widths, each broken into arcs whose strength
  // and radius waver with the blast's own `seed` noise, so no two look alike and none looks drawn with a compass.
  function shock(x, y, R, k, color, hot, seed) {
    const front = k < 0.3 ? 1 - (1 - k / 0.3) ** 3 : 1 + 0.1 * (k - 0.3) / 0.7;
    const a = k < 0.3 ? 1 : (1 - (k - 0.3) / 0.7) ** 1.6, Rf = R * front;
    const g = Math.max(0, 1 - k / 0.5);
    if (g > 0) for (let j = 1; j <= 5; j++) ropes.fillStyle(color, 0.05 * g).fillCircle(x, y, Rf * j / 5);
    const n = 40, thin = 1 - 0.6 * k, ns = seed.length;
    const pt = (t) => {
      const ang = (t / n) * Math.PI * 2, w = 1 + 0.035 * seed[t % ns] + 0.02 * Math.sin(ang * 3 + seed[0] * 4 + k * 6);
      return [x + Math.cos(ang) * Rf * w, y + Math.sin(ang) * Rf * w];
    };
    const band = (width, c, alpha) => {
      for (let t = 0; t < n; t++) {
        const s0 = seed[(t * 7) % ns], [x0, y0] = pt(t), [x1, y1] = pt(t + 1);
        ropes.lineStyle(width * (0.7 + 0.3 * s0), c, alpha * (0.55 + 0.45 * s0)).lineBetween(x0, y0, x1, y1);
      }
    };
    band(Rf * 0.2 * thin, color, 0.08 * a);
    band(Rf * 0.08 * thin, color, 0.2 * a);
    band(Math.max(1.5, Rf * 0.02), hot, 0.55 * a * (1 - k));
  }

  function shockSeed() { const s = []; for (let i = 0; i < 13; i++) s.push(Math.random()); return s; }

  // A jagged arc of electricity from (x1, y1) to (x2, y2), in pixels, re-forked every frame.
  function bolt(x1, y1, x2, y2, w, alpha) {
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, n = Math.max(3, Math.min(10, Math.round(L / 18)));
    const pts = [{ x: x1, y: y1 }];
    for (let i = 1; i < n; i++) { const off = (Math.random() - 0.5) * L * 0.22; pts.push({ x: x1 + dx * i / n + nx * off, y: y1 + dy * i / n + ny * off }); }
    pts.push({ x: x2, y: y2 });
    ropes.lineStyle(w * 3.5, 0x7a4bff, 0.25 * alpha).strokePoints(pts, false);
    ropes.lineStyle(w, 0xf4eeff, 0.9 * alpha).strokePoints(pts, false);
  }

  // The atomizer's blast where it lands, going off as the strip's front reaches it (`at`: metres down the lance).
  function atomize(ev) {
    const r = ev.r || 2;
    later.push({ t: (ev.at || 0) / ATOM_SPEED, fn: () => {
      if (atoms.length < 12) atoms.push({ x: ev.x, y: ev.y, r, life: 0.8, max: 0.8 });
      burst(embers, ev.x, ev.y, 40, 0xb49bff);
      flash(ev.x, ev.y, 0xb49bff, r * 3, 4, 0.4);
      fireball(ev.x, ev.y, r * 0.7, 0.7, 0xf4ecff, 0x6a3bff);
      flash(ev.x, ev.y, 0xffffff, r * 1.6, 5, 0.09);
      if (zones.length < 12) zones.push({ x: ev.x, y: ev.y, r, life: 1, max: 1, color: 0x9a7bff, hot: 0xf0e8ff, seed: shockSeed() });
      shake = Math.max(shake, 24 * ev.vol);
    } });
  }

  // The atomizer's blast along its lance: the strip itself, and sparks and light following its front down the line.
  function atomStrip(ev) {
    if (strips.length < 8) strips.push({ x1: ev.x, y1: ev.y, x2: ev.x2, y2: ev.y2, w: ev.r || 2, age: 0, seed: shockSeed() });
    const L = Math.hypot(ev.x2 - ev.x, ev.y2 - ev.y), steps = Math.min(16, Math.max(1, Math.floor(L / 3)));
    for (let i = 1; i <= steps; i++) {
      const f = i / steps, x = ev.x + (ev.x2 - ev.x) * f, y = ev.y + (ev.y2 - ev.y) * f;
      later.push({ t: (f * L) / ATOM_SPEED, fn: () => {
        burst(embers, x, y, 6, 0xb49bff);
        if (i % 3 === 0) flash(x, y, 0xb49bff, (ev.r || 2) * 2, 2.2, 0.2);
      } });
    }
    shake = Math.max(shake, 10 * ev.vol);
  }

  function ring(x, y, r, color, life = 0.35) { if (rings.length < 40) rings.push({ x, y, r, color, life, max: life }); }

  function fitCamera() {
    if (!scene) return;
    scene.cameras.main.setZoom(scene.scale.height / (VIEW_HEIGHT_M * PPM));
  }

  function buildMap() {
    if (!scene || !client.map) return;
    terrain?.destroy();
    for (const l of lamps) l.destroy();
    const plain = client.map.solids.filter((s) => !s.finish), special = client.map.solids.filter((s) => s.finish);
    const handles = [];
    // Scenery behind the map (scaffold poles, braces): the same plates, further back and with no bevelled edge.
    // Pieces that share a finish are built together.
    if (client.map.decor?.length) {
      const byFinish = new Map();
      for (const d of client.map.decor) { const k = JSON.stringify(d.finish || null); if (!byFinish.has(k)) byFinish.set(k, []); byFinish.get(k).push(d); }
      for (const list of byFinish.values()) handles.push(metal.terrain(list, { ...TERRAIN_FINISH, ...client.map.decorFinish, ...list[0].finish }, { depth: -1, trim: false, cell: 2 }));
    }
    // Belts: where their running surface is drawn (drawMachinery).
    belts = client.map.solids.filter((s) => s.conveyor).map((s) => {
      const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), y: Math.min(...ys), d: Math.max(...ys) - Math.min(...ys), speed: s.conveyor };
    });
    ambientAcc = null;
    handles.push(metal.terrain(plain, TERRAIN_FINISH));
    // Solids that share a finish are built together, so the seams between them stay closed.
    const groups = new Map();
    for (const s of special) { const k = JSON.stringify(s.finish); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
    for (const list of groups.values()) handles.push(metal.terrain(list, { ...TERRAIN_FINISH, ...list[0].finish }));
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
    // A wreck is its part gone to rust, whatever it was made of; painted parts lose their colour under it.
    if (kind.wreck) { finish.rust = 0.92; if (finish.tint != null) finish.tint = lerpColor(finish.tint, 0x4a3426, 0.6); }
    // One texture per kind and material, baked at full size once; a bigger or smaller thing is the same picture
    // scaled. (A texture per size filled the atlas as builds came and went: every new one re-uploads a whole
    // page, and past two pages the sprites stop batching.)
    let sprite;
    if (kind.name === 'spark') sprite = metal.emissive('sparkX', SPARK_X, 0xffd25e);
    else {
      const key = `${kind.name}|${view.mat || ''}`;
      metal.texture(key, kind.look || client.sim.shapesOf(kind, 1), finish);
      sprite = metal.sprite(key);
    }
    // A single-edged blade (kind.mirrorLook) also gets its mirror image, shown while it turns the other way.
    let mirror = null;
    if (kind.mirrorLook && kind.look) {
      const key = `${kind.name}|${view.mat || ''}|m`;
      metal.texture(key, kind.look.map(mirrorShape), finish);
      mirror = metal.sprite(key);
      if (view.scale && view.scale !== 1) mirror.setScale(mirror.scaleX * view.scale);
      mirror.setDepth(DEPTH[kind.cat] ?? DEPTH.prop).setVisible(false);
    }
    if (view.scale && view.scale !== 1) sprite.setScale(sprite.scaleX * view.scale);
    sprite.setDepth(kind.vital ? DEPTH.core : DEPTH[kind.cat] ?? DEPTH.prop).setVisible(false);
    const d = { view, sprite, mirror, face: 1, rel: null, glow: null, eye: null, ballast: null, label: null, hot: false, glowVis: true };
    // light: false gives only the additive halo, no dynamic light: for swarms of small rounds.
    if (kind.glow) {
      // A big spark is a flash, under a halo that grows with it.
      const big = kind.fx && view.scale > 1 ? Math.sqrt(view.scale) : 1;
      d.glow = metal.glow(kind.glow.color, kind.glow.radius, {
        light: kind.glow.light ?? true, intensity: (kind.glow.intensity ?? 1) * Math.min(3, big),
        halo: big > 1 ? glowHalo(kind.glow.radius) * big : undefined,
      });
    }
    drawn.set(view.id, d);
    if (view.core) styleCore(d);
  }

  // The original game's spark picture: a little yellow X, 16 cm across (an 8 px sprite at 50 px/m), drawn
  // as big as the damage it stands for.
  const SPARK_X = (() => {
    const L = 0.07, w = 0.011, r = Math.SQRT1_2;
    const bar = (s) => [[-L, -L * s], [L, L * s]].flatMap(([x, y]) => [[x - w * r * s, y + w * r], [x + w * r * s, y - w * r]]);
    return [1, -1].map((s) => { const [a, b, c, d] = bar(s); return { t: 'poly', pts: [a, b, d, c] }; });
  })();

  // A mech's core carries its owner's colour (a glowing eye) and name.
  function styleCore(d) {
    const view = d.view, player = client.players.get(view.mechPid);
    if (!player || d.eye) return;
    const eyeKey = `eye|${player.color}`;
    d.eye = metal.emissive(eyeKey, [{ t: 'circle', r: 0.17, x: 0.12, y: -0.06 }], player.color);
    d.eye.setDepth(DEPTH.core + 1);
    if (view.scale && view.scale !== 1) d.eye.setScale(d.eye.scaleX * view.scale);
    const look = BALLAST_LOOK[ballastOf(client.mechs.get(view.mechPid)?.loadout)?.look];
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
    if (player.level != null) setBadge(d, player.level);
  }

  // The level badge next to a mech's name (ui/levelbadge.js), one texture per level.
  function setBadge(d, level) {
    const key = `lvbadge|${level}`;
    if (!scene.textures.exists(key)) scene.textures.addCanvas(key, levelBadge(level, 64));
    d.badgeLv = level;
    if (d.badge) d.badge.setTexture(key);
    else d.badge = scene.add.image(0, 0, key).setDepth(DEPTH.label).setScale(1 / scene.cameras.main.zoom * 0.5);
  }

  // A single-edged blade shows the look whose edge leads: it follows the blade's turn relative to its mech's core
  // (faster than FACE_MIN rad/s; slower, it keeps the way it last faced), as the katana's own `facing` does.
  function faceBlade(d, vis, x, y, dt) {
    const view = d.view, core = client.views.get(client.mechs.get(view.mechPid)?.core);
    const rel = view.a - (core?.a ?? 0);
    if (d.rel != null && dt > 0) {
      const w = Math.atan2(Math.sin(rel - d.rel), Math.cos(rel - d.rel)) / dt;
      if (Math.abs(w) > FACE_MIN) d.face = Math.sign(w);
    }
    d.rel = rel;
    d.sprite.setVisible(vis && d.face > 0);
    d.mirror.setVisible(vis && d.face < 0);
    d.mirror.setPosition(x, y);
    d.mirror.rotation = view.a;
  }

  function removeView(view) {
    const d = drawn.get(view.id);
    if (!d) return;
    drawn.delete(view.id);
    d.sprite.destroy(); d.mirror?.destroy(); d.glow?.destroy(); d.eye?.destroy(); d.ballast?.destroy(); d.label?.destroy(); d.badge?.destroy();
  }

  // ---- effects ---------------------------------------------------------------------------------------------

  function flash(x, y, color, radius, intensity, life) {
    if (flashes.length > 16) return;
    // Only a few flashes at a time cast light; the rest are the halo alone.
    const lit = flashes.reduce((n, f) => n + (f.lit ? 1 : 0), 0) < 4;
    const glow = metal.glow(color, radius, { light: lit, intensity });
    glow.setPosition(x * PPM, y * PPM);
    flashes.push({ glow, life, max: life, intensity, lit });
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
    // A hidden tab draws nothing, but the server keeps sending fx: anything made now would pile up and all go off
    // at once when you come back.
    if (!scene || ev.x == null || document.hidden) return;
    const me = client.me?.pid, near = ev.vol > 0;
    if (!near) return;
    switch (ev.t) {
      case 'hit': {
        // The sparks are real ones, made by the server (Sim._sparks) and drawn as entities.
        flash(ev.x, ev.y, 0xffd9a0, 2 + Math.min(4, ev.d / 10), 1.2, 0.12);
        if (ev.pid === me) { shake = Math.max(shake, Math.min(22, 4 + ev.d * 0.5)); number(ev.x, ev.y, ev.d, '#ff6b5a'); }
        else if (ev.by === me) number(ev.x, ev.y, ev.d, ev.pid ? '#ffe9a8' : '#9aa3ad');
        break;
      }
      case 'boomLine': atomStrip(ev); break;
      case 'boom': {
        if (ev.s === 'atom') { atomize(ev); break; }
        // A white snap, a ragged fireball that bursts and rolls into smoke, a shock front out to the damage radius,
        // and a long orange afterglow.
        const r = ev.r || 3, n = Math.min(1, r / 5);
        fireball(ev.x, ev.y, r * 0.75, 0.6 + 0.4 * n, 0xffd070, 0xff5a1e);
        if (zones.length < 12) zones.push({ x: ev.x, y: ev.y, r, life: 0.8 + 0.25 * n, max: 0.8 + 0.25 * n, color: 0xff6a24, hot: 0xffe2b8, seed: shockSeed() });
        flash(ev.x, ev.y, 0xffffff, r * 1.6, 5, 0.09);
        flash(ev.x, ev.y, 0xffa040, r * 3, 3.2, 0.55);
        flash(ev.x, ev.y, 0xff4a18, r * 1.8, 1.4, 1.1);
        burst(embers, ev.x, ev.y, Math.round(36 + 50 * n), 0xff8a3a);
        burst(embers, ev.x, ev.y, Math.round(10 + 14 * n), 0x4a4038);
        shake = Math.max(shake, (16 + 22 * n) * ev.vol);
        break;
      }
      case 'pulseBeam': {
        const raw = ev.c || 0, c = raw <= 1 ? raw : 1 + (raw - 1) * 0.5;   // deep charges grow the picture more slowly
        const ll = ev.atom ? 0.2 + Math.min(ATOM_REACH_DRAWN, Math.hypot(ev.x2 - ev.x, ev.y2 - ev.y)) / ATOM_SPEED : 0.28;
        if (lances.length < 12) lances.push({ x1: ev.x, y1: ev.y, x2: ev.x2, y2: ev.y2, w: (0.14 + 0.3 * c) * (ev.atom ? 1.3 : 1), life: ll, max: ll, atom: !!ev.atom });
        flash(ev.x, ev.y, 0xb49bff, 4 + 4 * c, 3, 0.15);
        flash(ev.x2, ev.y2, 0xd8c8ff, 5 + 6 * c, 4, 0.25);
        ring(ev.x2, ev.y2, 1.2 + 2.4 * c, 0xb49bff, 0.3);
        if (ev.pid === me) shake = Math.max(shake, 6 + 12 * c);
        break;
      }
      case 'break': burst(embers, ev.x, ev.y, 6, 0x8a5a3a); break;
      case 'kill': {
        // A mech coming apart: a white snap, a fireball in its own colour, three shockwaves, its pieces thrown
        // apart as wrecks (the server's: shared/wrecks.js), a few hot flakes, and a few smaller explosions cooking off after it.
        const color = client.players.get(ev.pid)?.color ?? 0xffffff, x = ev.x, y = ev.y;
        fireball(x, y, 3.4, 0.9, 0xfff0c0, color);
        flash(x, y, 0xffffff, 7, 6, 0.1);
        flash(x, y, color, 13, 3.4, 0.7);
        flash(x, y, 0xff6a20, 7, 1.6, 1.4);
        ring(x, y, 2.4, 0xffffff, 0.18); ring(x, y, 4.6, color, 0.45); ring(x, y, 7.5, 0xffb060, 0.8);
        burst(embers, x, y, 60, color); burst(embers, x, y, 26, 0x4a4038);
        for (let i = 0; i < 6 && debris.length < 80; i++) {
          const a = Math.random() * Math.PI * 2, sp = 5 + Math.random() * 16, life = 0.9 + Math.random() * 0.9;
          debris.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 6, a, w: (Math.random() - 0.5) * 24, size: 0.1 + Math.random() * 0.2, color: i % 3 ? 0x3a4048 : color, life, max: life });
        }
        for (let i = 0; i < 3; i++) {
          const ox = x + (Math.random() - 0.5) * 3, oy = y + (Math.random() - 0.5) * 2.4;
          later.push({ t: 0.12 + i * 0.13 + Math.random() * 0.08, fn: () => {
            fireball(ox, oy, 1.3, 0.5, 0xffe0a0, 0xff5a1e);
            flash(ox, oy, 0xffb060, 4, 2.4, 0.25); ring(ox, oy, 1.6, 0xffd9a0, 0.25);
          } });
        }
        shake = Math.max(shake, (ev.pid === me ? 46 : 20) * (ev.pid === me ? 1 : ev.vol));
        // Your kill: a gold ring snapping shut on the wreck and the name struck through. (No zoom kick: a 7% snap
        // of the whole view reads as the game skipping forward.)
        if (ev.by === me && ev.pid !== me) {
          ring(x, y, 3.2, 0xffd24a, 0.3); ring(x, y, 1.6, 0xffffff, 0.22);
          flash(x, y, 0xffd24a, 10, 3, 0.3);
          if (texts.length < 30) {
            const obj = scene.add.text(x * PPM, (y - 1.6) * PPM, `✕ ${client.players.get(ev.pid)?.name ?? ''}`.trim(), {
              fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '26px', fontStyle: 'bold',
              color: '#ffd24a', stroke: '#0b0d10', strokeThickness: 5,
            }).setOrigin(0.5).setDepth(DEPTH.label).setScale(1 / scene.cameras.main.zoom);
            texts.push({ obj, life: 1.5 });
          }
        }
        break;
      }
      case 'shot': {
        if (ev.quiet && ev.pid !== me) break;   // suppressed (guns.js): only its shooter sees the flash
        const energy = ev.w === 'plasma' || ev.w === 'pulse', huge = ev.w === 'cannon' || ev.w === 'howitzer' || ev.w === 'ultraUltraShotgun', big = huge || ['sawedOff', 'shotgun', 'ultraShotgun', 'heavy', 'sniper', 'amr'].includes(ev.w);
        flash(ev.x, ev.y, energy ? 0x58e0ff : 0xffc060, huge ? 9 : big ? 6.5 : 4, huge ? 4 : big ? 3 : 2, huge ? 0.16 : big ? 0.12 : 0.08);
        // Which way the barrel points: out from the shooter's core through the muzzle.
        const from = client.views.get(client.mechs.get(ev.pid)?.core);
        let dx = from ? ev.x - from.x : 1, dy = from ? ev.y - from.y : 0;
        const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        if (muzzles.length < 40) muzzles.push({ x: ev.x, y: ev.y, dx, dy, len: huge ? 3.2 : big ? 2.1 : 1.2, w: huge ? 0.5 : big ? 0.34 : 0.2, color: energy ? 0x58e0ff : 0xffb030, life: huge ? 0.11 : 0.07, max: huge ? 0.11 : 0.07 });
        if (!energy) {
          if (huge) { ring(ev.x, ev.y, 1.6, 0xffd9a0, 0.18); burst(embers, ev.x, ev.y, 6, 0x5a4a3a); }
          // A spent case flips out of the breech.
          if (debris.length < 60 && from) debris.push({ x: from.x + dx * 0.5, y: from.y + dy * 0.5, vx: -dx * 2 - dy * 3 + (Math.random() - 0.5) * 2, vy: -dy * 2 - 5 - Math.random() * 2, a: Math.random() * 6, w: (Math.random() - 0.5) * 30, size: huge ? 0.14 : big ? 0.1 : 0.06, color: 0xd9b25a, life: 0.8, max: 0.8 });
        }
        // Your own shot already kicked the camera the moment you fired (onFxNow).
        if (ev.pid === me && !ev.heard) kick(ev);
        break;
      }
      case 'shieldHit': ring(ev.x, ev.y, ev.through ? 1.1 : 0.7, ev.through ? 0xffffff : 0x7fd0ff, 0.2); break;
      case 'shieldOn': ring(ev.x, ev.y, 1.2, 0x7fd0ff, 0.25); break;
      case 'shieldOff': if (ev.broke) { ring(ev.x, ev.y, 2, 0x7fd0ff, 0.4); } break;
      case 'scram': ring(ev.x, ev.y, 2.2, 0x9fe8ff, 0.35); break;   // the reactor dumped every part's heat
      case 'dash': burst(embers, ev.x, ev.y, 12, client.players.get(ev.pid)?.color ?? 0xffffff); break;
      case 'slash':
        if (slashes.length < 16) slashes.push({ x: ev.x, y: ev.y, r: ev.r, f: ev.f || 1, a: ev.a || 0, life: 0.3, max: 0.3 });
        ring(ev.x, ev.y, ev.r, 0xbfe8ff, 0.22);
        if (ev.pid === me) shake = Math.max(shake, 8);
        break;
      case 'strike':
        if (slashes.length < 16) slashes.push({ x1: ev.x, y1: ev.y, x2: ev.x2, y2: ev.y2, tx: ev.tx, ty: ev.ty, f: ev.f || 1, life: 0.35, max: 0.35 });
        burst(embers, ev.x, ev.y, 10, client.players.get(ev.pid)?.color ?? 0xffffff);
        flash(ev.tx, ev.ty, 0xdff4ff, 4, 2.5, 0.15);
        if (ev.pid === me) shake = Math.max(shake, 14);
        break;
      case 'pulse': ring(ev.x, ev.y, ev.r, 0x7fd8ff, 0.3); flash(ev.x, ev.y, 0x7fd8ff, ev.r * 1.5, 2, 0.25); break;
      case 'slamLand': ring(ev.x, ev.y + 0.4, Math.min(6, 1.5 + ev.s / 5), 0xffe0b0, 0.3); if (ev.pid === me) shake = Math.max(shake, 10 + ev.s / 2); break;
      case 'thrust': case 'burn': {
        const tint = ev.t === 'burn' ? 0x7fd8ff : 0xff8a3a;
        embers.setParticleTint?.(tint);
        embers.emitParticleAt((ev.x - ev.dx * 0.7) * PPM, (ev.y - ev.dy * 0.7) * PPM, ev.t === 'burn' ? 6 : 4);
        break;
      }
      case 'flameout': burst(embers, ev.x, ev.y, 10, 0x555b63); break;
      case 'grappleHit': flash(ev.x, ev.y, 0x9dffb0, 2.5, 1.2, 0.15); break;
      case 'magnet': ring(ev.x, ev.y, Math.min(ev.r, 4), 0xc58bff, 0.2); break;
      case 'mineArm': flash(ev.x, ev.y, 0xff3b30, 2, 1.5, 0.2); break;
      case 'steam': if (bursts.length < 8) bursts.push({ x: ev.x, y: ev.y, life: ev.dur || 1, acc: 0 }); break;
    }
  }

  // The camera kick of a shot: heavier guns kick harder.
  function kick(ev) {
    const huge = ev.w === 'cannon' || ev.w === 'howitzer' || ev.w === 'ultraUltraShotgun', big = huge || ['sawedOff', 'shotgun', 'ultraShotgun', 'heavy', 'sniper', 'amr'].includes(ev.w);
    shake = Math.max(shake, huge ? 22 : big ? 12 : 5);
    if (big) punch = Math.max(punch, huge ? 0.035 : 0.015);
  }

  // One of my own actions, the moment the local sim does it (the picture follows with the server's copy): a shot
  // kicks the camera on the click.
  function onFxNow(ev) {
    if (!scene || document.hidden) return;
    if (ev.t === 'shot') kick(ev);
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
      parent.classList.remove('aiming');
      metal?.destroy();
      game.destroy(true);
    },
  };
}
