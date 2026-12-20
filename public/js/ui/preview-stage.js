// The hangar's mech, drawn by the game's own renderer: the same textures, materials, sizes, glows and core eye as
// in a match, posed by the real part code, under a fixed lighting rig (a warm key light above left, a cool rim
// light low on the right) on a dark backdrop. ui/preview.js picks this or its schematic at runtime; the interface
// is the same (see createPreview there). opts.look (a function returning a look as ui/theme.js look() does, or null)
// dresses the mech in that look instead of the pilot's; restyle() dresses it again after the answer changes.
//
// Where it is drawn. The Phaser game warm.js boots behind the hangar (scene.js bootStage) has a scene of its own,
// 'stage', that draws nothing. While the preview is on screen it borrows that scene's camera: the camera's viewport
// is set to the preview's size in the top left corner of the game canvas (which stays hidden: base.css), the mech is
// built far off in the stage's world, and on every frame drawn the corner is copied into the hangar's 2D canvas with
// drawImage, right after the frame is rendered (game 'postrender', so the WebGL drawing buffer still holds it: no
// preserveDrawingBuffer, no readPixels; in Chrome it is a GPU-side copy). Showing #game through a hole in the hangar
// was the other way: it would mean an opaque page with a transparent window kept in step with scrolling, the
// overlay's layout and the arena (which owns the same canvas in a match). The copy keeps the hangar's DOM exactly as
// it was and needs nothing from the page around it.
//
// What it costs. Frames are drawn only while the canvas is on screen and the tab is visible (in a match too, when the
// overlay hangar is open): at most 30 a second while the idle animation runs (the weapons follow a slow aim sweep, the hull bobs,
// the key light drifts), and only a few after each change with prefers-reduced-motion. Otherwise the stage's loop is
// left to sleep (stage.awake). The render is no bigger than the box (times the pixel ratio, capped where it would only
// magnify the 64 px/m textures).
//
// What it leaves alone. The camera is put back as it was whenever the preview goes off screen. In a match (the Esc
// and between-lives hangar) the stage scene, asleep while the arena runs, is woken and drawn over the arena for as
// long as the preview is live (stage.borrow), then put back to sleep; the arena itself is never touched. Textures this build
// lacks are baked at once if they are quick, else they start on the store's quarter-resolution stand-in and are
// baked a few milliseconds a frame here, by their own jobs (the warm-up's queue is not drained or reordered). The
// shader warm-up's frames (stage.warming) put their objects in the middle of the borrowed camera: they are drawn but
// never copied.
import { viewLook, ballastLook, DEPTH, decalFinish, reactorLook, reactorPulse } from '../scene.js';
import { hideRingIn, destroyRingIn } from './hangarring.js';
import { look as wornLook, accent, onLook } from './theme.js';
import { paintFinish, careFinish, parseWear, masteryFinish, parseMasteryWorn, ITEMS } from '/shared/cosmetics.js';
import { PPM } from '../render/metal.js';
import { createSpiderLegs } from '../spiderlegs.js';
import { GRAVITY } from '/shared/constants.js';
import { reducedMotion } from './dom.js';
import { mechBounds, unionBox, boxContains, fitView, renderScale, pickPart, hitShapes, SPIDER_FLOOR, partSpot, mechReach } from './preview-geom.js';

const EMPTY_MAP = { solids: [], bounds: { x0: -50, y0: -50, x1: 50, y1: 50, killY: 1e9 } };
const ORIGIN = { x: -1000, y: -1000 };   // metres: where the mech is drawn in the stage's world, far from its default view
const FRAME_MS = 1000 / 30;              // the idle animation's frame rate
const STEP_MS = 1000 / 60;               // one sim tick (shared/constants.js DT)
const SETTLE_TICKS = 45;                 // ticks for the weapons to settle on an aim (as the schematic)
const SWEEP_TICKS = 30;                  // ticks at each end of the aim sweep, to find how far the build reaches
const BAKE_NOW_MS = 6;                   // bakes done at once for a new build; the rest start on a stand-in
const BAKE_FRAME_MS = 3;                 // per frame for those
const MAX_PX_PER_M = 96;                 // the finest the mech is rendered (textures are baked at 64 px/m)
const FIT = { pad: 0.07, minSpan: 3 };   // framing: margin each side; the least a build is framed as (metres)
const EYE_COLOR = 0x4fc3ff;              // the first pilot colour (src/game/game.js COLORS): no account colour is worn
const BOB_M = 0.045, BOB_MS = 3600;      // the hull's idle bob: metres (times the size) and period
const BACKDROP_KEY = 'hangar-preview-backdrop-hi';
// The Cosmetics showcase (opts.hd, opts.play): textures baked finer, so a small build blown up to fill the panel stays
// sharp; and a box of walls round the mech to throw it about in (drag it), its trail drawn as it flies.
const HD_PPM = 160;                      // px/m of its bakes (capped to fit an atlas page)
const BOX = { x0: -4.6, x1: 4.6, y0: -4.8, y1: 3.4 };   // m, round where the mech starts: the play box's inside
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const PLAY_MAP = {
  solids: [R(BOX.x0 - 2, BOX.y1, BOX.x1 + 2, BOX.y1 + 2), R(BOX.x0 - 2, BOX.y0 - 2, BOX.x1 + 2, BOX.y0),
    R(BOX.x0 - 2, BOX.y0, BOX.x0, BOX.y1), R(BOX.x1, BOX.y0, BOX.x1 + 2, BOX.y1)],
  bounds: { x0: -50, y0: -50, x1: 50, y1: 50, killY: 1e9 },
};
const REST_MS = 2600;                    // still this long after a throw: back to the close-up
const TRAIL_MIN = 7;                     // m/s before a trail shows (scene.js TRAIL_MIN)
const EMOTE_MS = 2600;                   // scene.js EMOTE_MS

const aimAngle = (t, still) => -0.35 + (still ? 0 : Math.sin(t / 1700) * 0.5);   // as the schematic's sweep

export function createStagePreview(canvas, stage, { onSpecs, onHover, loadModules, onLost, overlay, hd = false, play = false, onCore, look: lookOver } = {}) {
  const { scene, metal, game } = stage;
  const cam = scene.cameras.main;
  const ctx = canvas.getContext('2d');
  let alive = true, token = 0;
  let want = null, busy = 0;   // the loadout last asked for, and the set() (its token) still building it
  const lookNow = () => lookOver?.() || wornLook();   // what the mech wears: opts.look's answer, else the pilot's look
  let cur = null;          // the build drawn: { sim, mech, loadout, box, parts, eye, ballast, coreGlow, legs, legsView, floorY }
  let lit = null;          // highlight(): { slot, index }
  let view = null;         // the framing now: { s, mx, my } (pixels per metre of the render, metre point at its centre)
  let last = null;         // how the last frame copied mapped sim metres to its pixels: { cx, cy, s, vw, vh, bob }
  let vw = 0, vh = 0, k = 1;   // render size (pixels) and render pixels per CSS pixel
  let visible = false, live = false, holding = false, dirty = 0, drew = false, lastFrame = 0, simAt = 0, t0 = performance.now();
  let pending = [];        // bakes in progress for the drawn build (store BakeJobs)
  let hoverKey = '', lastPointer = null;
  // The play box: a throw in progress (the joint dragging the core), where the pointer is (sim metres), since when the
  // mech has been still, the trail's particles and the core's recent path, the emote over it.
  let mods = null, playing = false, returning = false, grab = null, aimAt = null, stillSince = 0;
  let parts = [], path = [], bubble = null;
  const fx = play ? scene.add.graphics().setDepth(DEPTH.part - 2).setVisible(false) : null;
  const walls = play ? scene.add.graphics().setDepth(DEPTH.terrain - 4).setVisible(false) : null;

  // ---- the scene's fixed furniture: backdrop, lights, the highlight's outline ----
  if (!scene.textures.exists(BACKDROP_KEY)) scene.textures.addCanvas(BACKDROP_KEY, backdropCanvas());
  const backdrop = scene.add.image(0, 0, BACKDROP_KEY).setDepth(DEPTH.terrain - 5).setVisible(false);
  const keyLight = metal.light(0xfff0dc, 8, 1.15);
  const rimLight = metal.light(0x7cc4ff, 6, 0.95);
  const outline = scene.add.graphics().setDepth(DEPTH.label).setVisible(false);
  // With an overlay (the hangar's ring) a broad, soft light over the whole ring, so its metal discs read as metal.
  const fillLight = overlay ? metal.light(0xd8e4f2, 40, 0.16) : null;   // just enough to read the ring's discs
  keyLight.visible = rimLight.visible = false;
  if (fillLight) fillLight.visible = false;
  let ovMoving = true;

  const motion = () => !reducedMotion();
  const usable = () => alive && !game.renderer?.contextLost;

  // ---- on screen or not ----
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; updateLive(); });
  io.observe(canvas);
  const ro = new ResizeObserver(() => markDirty());
  ro.observe(canvas);
  const onVis = () => updateLive();
  document.addEventListener('visibilitychange', onVis);
  const onCtxLost = () => { setLive(false); onLost?.(); };
  game.canvas.addEventListener('webglcontextlost', onCtxLost);

  function updateLive() { setLive(visible && !document.hidden && !!cur && usable()); }

  function setLive(on) {
    if (on === live) { syncHold(); return; }
    live = on;
    stage.borrow?.(on);   // in a match: the stage scene wakes over the arena while this draws
    if (on) {
      scene.events.on('update', onUpdate);
      game.events.on('postrender', onPostRender);
      lastFrame = 0;
      simAt = performance.now();
      dirty = Math.max(dirty, 3);   // the reflections are last frame's picture: let them settle
    } else {
      scene.events.off('update', onUpdate);
      game.events.off('postrender', onPostRender);
      // The stage's camera, as bootStage left it: the whole canvas, unzoomed, at the world's origin.
      cam.setViewport(0, 0, game.scale.width, game.scale.height);
      cam.setZoom(1);
      cam.setScroll(0, 0);
      cam.setVisible(true);
      drew = false;
      hideRingIn(scene);
    }
    shown(on);
    syncHold();
  }

  // The stage's loop runs while this needs frames: animating, settling after a change, or finishing a bake.
  function syncHold() {
    const need = live && (motion() || playing || !!bubble || dirty > 0 || pending.length > 0 || (!!overlay && ovMoving));
    if (need === holding) return;
    holding = need;
    stage.awake(need);
  }
  function markDirty() { dirty = Math.max(dirty, 3); syncHold(); }

  function shown(on) {
    backdrop.setVisible(on);
    keyLight.visible = rimLight.visible = on;
    if (fillLight) fillLight.visible = on;
    outline.setVisible(on);
    fx?.setVisible(on); walls?.setVisible(on && playing); bubble?.img.setVisible(on);
    if (!on) hideRingIn(scene);
    if (!cur) return;
    for (const p of cur.parts) { p.sprite.setVisible(on); p.glow?.setVisible(on); }
    cur.eye?.setVisible(on); cur.ballast?.setVisible(on); cur.coreGlow?.setVisible(on);
    // Spider Monkey's arms stay as they stand (off camera once it is given back), so they do not reach out again.
  }

  // ---- frames ----
  function onUpdate(time, delta) {
    if (!live) return;
    const now = performance.now();
    const warming = !!stage.warming;
    // The overlay moves at the full frame rate while it animates (a pan, a spring); the mech's idle sway alone at 30.
    if (overlay) { ovMoving = !!overlay.tick(lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 1 / 60); if (ovMoving) dirty = Math.max(dirty, 1); }
    const want = dirty > 0 || pending.length > 0 || playing || !!bubble || (motion() && now - lastFrame >= FRAME_MS - 4);
    // The shader warm-up needs this camera to draw its objects (warmShaders); those frames are not copied.
    cam.setVisible(want || warming);
    drew = want && !warming;
    if (!want) return;
    const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 1 / (playing ? 60 : 30);
    lastFrame = now;
    try {
      frame(now, dt);
    } catch (e) {
      console.warn('[hangar] rendered preview failed; drawing the schematic', e);
      drew = false;
      setLive(false);
      onLost?.();
      return;
    }
    metal.update(time, delta);   // the stage scene has no update of its own: the reflections' capture follows this
    if (drew && dirty > 0) dirty--;
  }

  function onPostRender() {
    if (!live) return;
    if (drew) {
      drew = false;
      try {
        if (canvas.width !== vw || canvas.height !== vh) { canvas.width = vw; canvas.height = vh; }
        ctx.drawImage(game.canvas, 0, 0, vw, vh, 0, 0, vw, vh);
      } catch (e) {
        console.warn('[hangar] could not copy the rendered preview; drawing the schematic', e);
        setLive(false);
        onLost?.();
        return;
      }
    }
    syncHold();
  }

  function frame(now, dt) {
    const { sim, mech } = cur;
    const still = !motion() && !playing;
    // The weapons follow a slow aim sweep, in sim ticks of real time (a few at most, after a stall). In the play box
    // they aim at the pointer, under gravity, and the box's walls are there to hit.
    if (!still) {
      const ticks = Math.min(4, Math.max(1, Math.round((now - simAt) / STEP_MS)));
      simAt = now;
      const p0 = mech.core.body.getPosition();
      const aim = playing && aimAt ? Math.atan2(aimAt.y - p0.y, aimAt.x - p0.x) : aimAngle(now - t0, false);
      for (let i = 0; i < ticks; i++) stepOnce(sim, mech, aim);
    }
    if (playing) playTick(now, dt);
    // The build may reach further than the sweep found (a flail of a part): the frame grows to keep it in.
    const reach = mechBounds(mech, sim);
    if (!boxContains(cur.box, reach)) cur.box = unionBox(cur.box, reach);
    layout(dt);

    const c = mech.core.body.getPosition();
    const bob = still || playing ? 0 : Math.sin(((now - t0) / BOB_MS) * Math.PI * 2) * BOB_M * (mech.scale || 1);
    const fixed = playing || returning;   // the box holds still (and so does the view, until the mech is rebuilt)
    const cx = fixed ? view.mx : c.x + view.mx, cy = fixed ? view.my : c.y + view.my;
    last = { cx, cy, s: view.s, vw, vh, bob };
    const X = (x) => (x + ORIGIN.x) * PPM, Y = (y) => (y + ORIGIN.y + bob) * PPM;

    cam.setViewport(0, 0, vw, vh);
    cam.setZoom(view.s / PPM);
    cam.centerOn(X(cx), (cy + ORIGIN.y) * PPM);

    // The mech, as the arena places a view: its sprite at the body, turned with it (scene.js update).
    for (const p of cur.parts) {
      const b = p.ent.body.getPosition(), x = X(b.x), y = Y(b.y);
      p.sprite.setPosition(x, y);
      p.sprite.rotation = p.ent.body.getAngle();
      p.glow?.setPosition(x, y);
    }
    const ca = mech.core.body.getAngle();
    for (const o of [cur.eye, cur.ballast]) if (o) { o.setPosition(X(c.x), Y(c.y)); o.rotation = ca; }
    cur.coreGlow?.setPosition(X(c.x), Y(c.y));
    if (cur.coreGlow && cur.reactor) {
      const now = performance.now(), l = reactorPulse(cur.reactor, now, (now - cur.bornAt) / 1000);
      cur.coreGlow.setIntensity(l.intensity).setRadius(l.radius);
    }
    if (cur.legs) {
      Object.assign(cur.legsView, { x: c.x + ORIGIN.x, y: c.y + ORIGIN.y + bob, a: ca });
      cur.floorY = c.y + ORIGIN.y + SPIDER_FLOOR * (mech.scale || 1);
      cur.legs.update(dt);
    }

    // The backdrop fills the view; the lights stand off the build, scaled to it, the key light drifting a little.
    const zoom = view.s / PPM, span = Math.max(cur.box.x1 - cur.box.x0, cur.box.y1 - cur.box.y0, FIT.minSpan);
    backdrop.setPosition(X(cx), (cy + ORIGIN.y) * PPM).setDisplaySize((vw / zoom) * 1.04, (vh / zoom) * 1.04);
    const drift = still ? 0 : Math.sin((now - t0) / 5200) * 0.12 * span;
    // Over the ring the lights are the mech's alone: softer, and no wider than the build, so the discs stay dim.
    keyLight.intensity = overlay ? 0.8 : 1.15; rimLight.intensity = overlay ? 0.6 : 0.95;
    Object.assign(keyLight, { x: X(cx - 0.55 * span + drift), y: (cy + ORIGIN.y - 0.75 * span) * PPM, z: 0.9 * span * PPM, radius: 3.2 * span * PPM });
    Object.assign(rimLight, { x: X(cx + 0.85 * span), y: (cy + ORIGIN.y + 0.3 * span) * PPM, z: 0.12 * span * PPM, radius: 2.2 * span * PPM });

    drawOutline(X, Y, zoom);
    if (play) drawPlay(X, Y, zoom, now, c);
    // Where the name tag goes (CSS px in the canvas): a little over the core, as the arena puts it.
    onCore?.({ x: ((c.x - cx) * view.s + vw / 2) / k, y: ((c.y - 0.62 * (mech.scale || 1) + bob - cy) * view.s + vh / 2) / k });

    if (overlay) {
      // The ring round the core, unbobbed; the backdrop and the fill light centred on the core, not the view.
      const P = (x, y) => [(c.x + x + ORIGIN.x) * PPM, (c.y + y + ORIGIN.y) * PPM];
      const big = Math.max(vw / zoom, vh / zoom, 40 * PPM) * 1.04;
      backdrop.setPosition(X(c.x), (c.y + ORIGIN.y) * PPM).setDisplaySize(big, big);
      Object.assign(fillLight, { x: X(c.x), y: (c.y + ORIGIN.y) * PPM, z: 14 * PPM, radius: 60 * PPM });
      overlay.paint({ kind: 'phaser', scene, metal, P, zoom, k, depth: DEPTH.terrain - 4, cardDepth: DEPTH.label });
    }

    // Bakes this build is waiting on, a few milliseconds a frame.
    const end = performance.now() + BAKE_FRAME_MS;
    while (pending.length && performance.now() < end) {
      const j = pending[0];
      let fin = true;
      try { fin = j.done || j.step(); } catch (e) { console.error('bake failed', j.key, e); }
      if (fin) pending.shift();
    }
  }

  // The render's size and framing: the box's CSS size times the pixel ratio (capped, quarter steps so a new build
  // rarely resizes it), and the build framed in it. A new build snaps to its frame; a growing one eases out.
  function layout(dt) {
    const cssW = Math.max(1, canvas.clientWidth), cssH = Math.max(1, canvas.clientHeight);
    const src = game.canvas;
    const ov = overlay?.view();
    const css = ov ? { s: ov.s } : fitView(cur.box, cssW, cssH, FIT);
    k = renderScale({ cssW, cssH, dpr: window.devicePixelRatio || 1, maxW: src.width, maxH: src.height, cssPxPerM: css.s, maxPxPerM: ov ? 1e9 : hd ? HD_PPM : MAX_PX_PER_M });
    k = Math.max(0.25, Math.floor(k * 4) / 4);
    vw = Math.max(1, Math.min(src.width, Math.round(cssW * k)));
    vh = Math.max(1, Math.min(src.height, Math.round(cssH * k)));
    // The overlay's camera: CSS px per metre and the world point (from the core) at the centre.
    if (ov) { view = { s: ov.s * (vw / cssW), mx: ov.ox, my: ov.oy }; cur.snap = false; return; }
    const target = playing ? fitView(BOX, vw, vh, { pad: 0.03 }) : fitView(cur.box, vw, vh, FIT);
    if (!view || cur.snap) { view = target; cur.snap = false; return; }
    const e = 1 - Math.exp(-6 * dt);
    view = { s: view.s + (target.s - view.s) * e, mx: view.mx + (target.mx - view.mx) * e, my: view.my + (target.my - view.my) * e };
    if (Math.abs(target.s - view.s) > 0.01 * target.s) dirty = Math.max(dirty, 1);
  }

  // The highlighted part: its shapes outlined in the hangar's cold accent over a dark edge, faintly filled.
  function drawOutline(X, Y, zoom) {
    outline.clear();
    if (!lit || !cur) return;
    const shapes = [];
    for (const ent of cur.mech.ents) {
      const o = cur.mech.owners?.get(ent);
      if (!o || o.slot !== lit.slot || o.index !== lit.index) continue;
      const p = ent.body.getPosition(), a = ent.body.getAngle(), cos = Math.cos(a), sin = Math.sin(a);
      const at = (x, y) => ({ x: X(p.x + x * cos - y * sin), y: Y(p.y + x * sin + y * cos) });
      for (const s of hitShapes(cur.sim, ent)) {
        if (s.t === 'circle') { const q = at(s.x || 0, s.y || 0); shapes.push({ c: q, r: s.r * PPM }); } else shapes.push({ pts: s.pts.map(([x, y]) => at(x, y)) });
      }
    }
    const w = (1.6 * k) / zoom;   // 1.6 CSS pixels, in world pixels
    const pass = (width, color, alpha, fill) => {
      outline.lineStyle(width, color, alpha);
      if (fill) outline.fillStyle(color, fill);
      for (const s of shapes) {
        if (s.c) { if (fill) outline.fillCircle(s.c.x, s.c.y, s.r); outline.strokeCircle(s.c.x, s.c.y, s.r); } else { if (fill) outline.fillPoints(s.pts, true); outline.strokePoints(s.pts, true); }
      }
    };
    pass(w * 2.8, 0x05070a, 0.75, 0);
    pass(w, accent(), 1, 0.1);   // the site's accent (css --cold), the account colour when one is worn
  }

  // ---- builds ----
  function stepOnce(sim, mech, a) {
    mech.input = { buttons: 0, aimX: Math.cos(a) * 6, aimY: Math.sin(a) * 6 };
    sim.step();
    sim.events.length = 0;
    sim.spawned.length = 0;
    sim.despawned.length = 0; sim.lateGone.length = 0;
  }

  // The real mech in a throwaway sim, weightless so walkers and rovers hold their pose; settled at both ends of the
  // aim sweep to learn how far it reaches, then on the aim it starts from. Then a sprite per entity.
  function build(mods, loadout) {
    const sim = new mods.Sim({ map: play ? PLAY_MAP : EMPTY_MAP, authoritative: false });
    sim.world.setGravity(mods.Vec2(0, 0));
    const mech = new mods.PreviewMech(sim, 1, loadout, 0, 0);
    const still = !motion();
    let box = null;
    try {
      const grow =() => { const b = mechBounds(mech, sim, mech.core.body.getPosition()); box = box ? unionBox(box, b) : b; };
      if (!still) {
        for (const a of [aimAngle(0, false) - 0.5, aimAngle(0, false) + 0.5]) {
          for (let i = 0; i < SWEEP_TICKS; i++) stepOnce(sim, mech, a);
          grow();
        }
      }
      const a0 = aimAngle(performance.now() - t0, still);
      for (let i = 0; i < SETTLE_TICKS; i++) stepOnce(sim, mech, a0);
      grow();
      const bob = still ? 0 : BOB_M * (mech.scale || 1);
      box = { x0: box.x0, y0: box.y0 - bob, x1: box.x1, y1: box.y1 + bob };
    } catch (e) {
      try { mech.destroy(); } catch { /* the sim goes with it */ }
      throw e;
    }
    const b = { sim, mech, loadout, box, parts: [], eye: null, ballast: null, coreGlow: null, legs: null, legsView: null, floorY: 0, snap: true };
    try {
      dress(b);
    } catch (e) {
      undress(b);
      throw e;
    }
    return b;
  }

  // Sprites, glows, the core's eye and ballast, and Spider Monkey's arms, as scene.js addView / styleCore make them.
  function dress(b) {
    let spent = 0;
    const sprite = (look0, scale) => {
      const look = hd ? { ...look0, key: `${look0.key}|hd` } : look0;
      let key = look.key, img = null;
      if (!metal.hasTexture(key)) {
        const t = performance.now();
        const ppm = hd ? Math.min(HD_PPM, (metal.store.ppmFor(look.shapes) * HD_PPM) / metal.store.texPPM) : undefined;
        const job = metal.textureJob(key, look.shapes, look.finish, ppm);
        if (spent + job.estimateMs <= BAKE_NOW_MS) job.run();
        else {
          metal.store.placeholder(key, look.shapes, look.finish);
          key += '|lo';
          pending.push(job);
          job.then(() => { if (img?.scene) { metal.retexture(img, look.key, scale); markDirty(); } });
        }
        spent += performance.now() - t;
      }
      img = metal.sprite(key);
      if (scale !== 1) img.setScale(img.scaleX * scale);
      return img;
    };
    // What the pilot wears (ui/theme.js): the account colour as the reactor light, the weapon paint on the weapons.
    const worn = lookNow(), eyeColor = worn.color ?? EYE_COLOR, paint = worn.paint ? paintFinish(worn.paint, eyeColor) : null;
    const skins = parseMasteryWorn(worn.skins);   // the mastery skin worn on each weapon
    const wear = parseWear(worn.wear), hull = worn.care ? careFinish(worn.care) : null;
    const care = wear.pattern ? { ...hull, pattern: ITEMS[wear.pattern].pattern } : hull;
    const coreCare = wear.decal ? { ...care, decal: decalFinish(wear.decal, eyeColor) } : care;   // the decal, etched into the core
    for (const ent of b.mech.ents) {
      const kind = ent.kind, scale = ent.scale || 1;
      const p = { ent, sprite: sprite(viewLook(kind, ent.mat, ent.partSlot === 'weapon' ? paint : null, kind.cat === 'part' ? (kind.vital ? coreCare : care) : null, ent.partSlot === 'weapon' && skins[ent.partId] ? masteryFinish(skins[ent.partId], eyeColor) : null), scale), glow: null };
      p.sprite.setDepth(kind.vital ? DEPTH.core : DEPTH[kind.cat] ?? DEPTH.prop).setVisible(live);
      if (kind.glow) p.glow = metal.glow(kind.glow.color, kind.glow.radius, { light: kind.glow.light ?? true, intensity: kind.glow.intensity ?? 1 }).setVisible(live);
      b.parts.push(p);
    }
    const coreScale = b.mech.core.scale || 1;
    // The reactor's own eye, and a light as strong as it is (scene.js reactorLook).
    b.reactor = reactorLook(b.loadout); b.bornAt = performance.now();
    b.eye = metal.emissive(`eye|${b.reactor.id}|${eyeColor}`, b.reactor.shapes, eyeColor).setDepth(DEPTH.core + 1).setVisible(live);
    if (coreScale !== 1) b.eye.setScale(b.eye.scaleX * coreScale);
    const bl = ballastLook(b.loadout);
    if (bl) {
      metal.texture(bl.key, bl.shapes, bl.finish);   // a few hundred pixels: always baked at once
      b.ballast = metal.sprite(bl.key).setDepth(DEPTH.core + 0.5).setVisible(live);
    }
    b.coreGlow = metal.glow(eyeColor, b.reactor.radius, { light: true, intensity: b.reactor.intensity }).setVisible(live);
    if (b.mech.body?.meta?.spider) {
      // The game's own arms (spiderlegs.js), hands on a floor under the hull: they find it by raycast, reach out
      // to it, and flex as the hull bobs.
      const c = b.mech.core.body.getPosition();
      b.legsView = { ready: true, hidden: false, scale: coreScale, x: c.x + ORIGIN.x, y: c.y + ORIGIN.y, a: b.mech.core.body.getAngle() };
      b.floorY = c.y + ORIGIN.y + SPIDER_FLOOR * coreScale;
      const raycast = (x0, y0, x1, y1) => {
        const f = b.floorY;
        if (!(y0 < f && y1 >= f)) return null;
        const t = (f - y0) / (y1 - y0);
        return { x: x0 + (x1 - x0) * t, y: f, nx: 0, ny: -1 };
      };
      const client = { sim: { raycast }, mechs: new Map([[1, { loadout: b.loadout, core: 'core' }]]), views: new Map([['core', b.legsView]]) };
      b.legs = createSpiderLegs(scene, client, DEPTH.part - 1);
      for (let i = 0; i < 30; i++) b.legs.update(0.05);   // planted before the first frame
    }
  }

  function undress(b) {
    for (const p of b.parts) { p.sprite.destroy(); p.glow?.destroy(); }
    b.parts.length = 0;
    b.eye?.destroy(); b.ballast?.destroy(); b.coreGlow?.destroy(); b.legs?.destroy();
    b.eye = b.ballast = b.coreGlow = b.legs = null;
    try { b.mech.destroy(); } catch { /* the whole sim is dropped */ }
  }

  async function set(loadout, opts) {
    const mine = ++token;
    want = loadout; busy = mine;
    try { return await setNow(loadout, opts, mine); } finally { if (busy === mine) busy = 0; }
  }
  async function setNow(loadout, { keepView = false } = {}, mine) {
    try { mods = await loadModules(); } catch (e) {
      console.warn('[hangar] preview unavailable:', e);
      return mine === token ? false : undefined;
    }
    if (mine !== token || !alive) return undefined;
    // The new build's bakes queue up as it is dressed (a big part starts on its stand-in): the old build's go.
    const kept = pending;
    pending = [];
    let next;
    try { next = build(mods, loadout); } catch (e) {
      pending = kept;
      console.warn('[hangar] could not render this build:', e);
      return false;
    }
    if (playing) {   // dressed again mid-throw (a cosmetic changed): the new build starts back in the close-up
      playing = false; returning = true; grab = null; parts = []; path = [];
      fx?.clear(); walls?.setVisible(false); canvas.classList.remove('is-grabbing');
    }
    if (cur) undress(cur);
    cur = next;
    returning = false;
    if (keepView && view) cur.snap = false;   // back from the play box: ease in to the close-up
    onSpecs?.({ hp: cur.mech.maxHp, energy: cur.mech.maxEnergy, mass: cur.mech.mass(), parts: cur.mech.ents.length });
    updateLive();
    markDirty();
    rehover();   // what is under a resting pointer may have changed with the build
    return true;
  }

  // ---- what is under the pointer ----
  function pick(clientX, clientY) {
    if (!cur || !last) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const px = (clientX - rect.left) * (last.vw / rect.width), py = (clientY - rect.top) * (last.vh / rect.height);
    const wx = last.cx + (px - last.vw / 2) / last.s, wy = last.cy + (py - last.vh / 2) / last.s - last.bob;
    const tol = (5 * (last.vw / rect.width)) / last.s;   // five CSS pixels of slack, in metres
    return pickPart(cur.mech, cur.sim, wx, wy, tol);
  }
  function hoverAt(e) {
    lastPointer = e ? { x: e.clientX, y: e.clientY } : null;
    let hit = null;
    try { hit = lastPointer ? pick(lastPointer.x, lastPointer.y) : null; } catch { hit = null; }
    const key = hit ? `${hit.slot}:${hit.index}:${hit.id}` : '';
    if (key === hoverKey) return;
    hoverKey = key;
    onHover?.(hit ? { ...hit, clientX: lastPointer.x, clientY: lastPointer.y } : null);
  }
  const rehover = () => { if (lastPointer) hoverAt({ clientX: lastPointer.x, clientY: lastPointer.y }); };
  const onMove = (e) => hoverAt(e), onLeave = () => hoverAt(null);
  if (onHover) {
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
  }

  // ---- the play box (opts.play) ----
  // Where a point of the page is, in sim metres (the last frame's mapping).
  function worldAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!last || !rect.width) return null;
    const px = (clientX - rect.left) * (last.vw / rect.width), py = (clientY - rect.top) * (last.vh / rect.height);
    return { x: last.cx + (px - last.vw / 2) / last.s, y: last.cy + (py - last.vh / 2) / last.s - last.bob };
  }
  function startPlay() {
    if (playing || !cur || !mods) return;
    playing = true;
    // The framing goes from the core's to the world's: the box holds still while the mech flies about in it.
    const c = cur.mech.core.body.getPosition();
    if (view) view = { s: view.s, mx: c.x + view.mx, my: c.y + view.my };
    cur.sim.world.setGravity(mods.Vec2(0, GRAVITY));
    for (const ent of cur.mech.ents) ent.body.setAwake(true);
    walls.setVisible(live);
    simAt = performance.now();
  }
  function endPlay() {
    playing = false;
    returning = true;   // the view is the box's (world metres) until set() puts the rebuilt mech back at the origin
    grab = null;
    parts = []; path = [];
    fx.clear(); walls.setVisible(false);
    if (cur) set(cur.loadout, { keepView: true });
  }
  const V = (p) => mods.Vec2(p.x, p.y);
  function onDown(e) {
    if (!cur || !mods || e.button > 0) return;
    const at = worldAt(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer already gone */ }
    startPlay();
    // A spring from the pointer to the core: it follows the drag, and keeps the speed it had when let go.
    const body = cur.mech.core.body;
    const mass = cur.mech.ents.reduce((m, ent) => m + ent.body.getMass(), 0) || body.getMass();
    grab = cur.sim.world.createJoint(new mods.planck.MouseJoint({ maxForce: 260 * mass, frequencyHz: 4, dampingRatio: 0.55 }, cur.sim.ground, body, body.getPosition()));
    grab.setTarget(V(at));
    aimAt = at;
    canvas.classList.add('is-grabbing');
    markDirty();
  }
  function onDrag(e) {
    const at = worldAt(e.clientX, e.clientY);
    if (!at) return;
    aimAt = at;
    if (grab) grab.setTarget(V({ x: Math.min(BOX.x1, Math.max(BOX.x0, at.x)), y: Math.min(BOX.y1, Math.max(BOX.y0, at.y)) }));
  }
  function onUp() {
    if (grab && cur) cur.sim.world.destroyJoint(grab);
    grab = null;
    stillSince = performance.now();
    canvas.classList.remove('is-grabbing');
  }
  if (play && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {   // for checking it by hand on a dev server
    canvas.__play = () => { const v = cur?.mech.core.body.getLinearVelocity(); return { playing, returning, grab: !!grab, speed: v ? Math.hypot(v.x, v.y) : 0, parts: parts.length, ion: !!path.ion, trail: parseWear(lookNow().wear).trail, s: view?.s, k, vw, tex: cur?.parts.map((p) => [p.ent.kind.name, p.sprite.frame.name, p.sprite.frame.width, +p.sprite.scaleX.toFixed(3)]), pending: pending.length }; };
  }
  if (play) {
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onDrag);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
  }

  // Each frame in the box: the trail (shared/cosmetics.js 'trail', scene.js trailFx) while the core is fast, and back
  // to the close-up once the mech has rested a while.
  function playTick(now, dt) {
    const body = cur.mech.core.body, c = body.getPosition(), v = body.getLinearVelocity(), speed = Math.hypot(v.x, v.y);
    if (grab || speed > 0.6 || (Math.abs(body.getAngularVelocity()) > 0.8)) stillSince = now;
    else if (now - stillSince > REST_MS) { endPlay(); return; }
    const wl = lookNow(), trail = parseWear(wl.wear).trail, color = wl.color ?? EYE_COLOR;
    path.push({ x: c.x, y: c.y, t: now });
    while (path.length && now - path[0].t > 320) path.shift();
    if (speed >= TRAIL_MIN && trail) {
      const r = () => Math.random() - 0.5;
      if (trail === 'trail-smoke') parts.push({ k: 'smoke', x: c.x + r() * 0.2, y: c.y + r() * 0.2, vx: -v.x * 0.08 + r(), vy: -v.y * 0.08 - 0.4, life: 0, max: 0.9 });
      else if (trail === 'trail-sparks') for (let i = 0; i < 3; i++) parts.push({ k: 'spark', x: c.x, y: c.y, vx: -v.x * 0.25 + r() * 6, vy: -v.y * 0.25 + r() * 6, life: 0, max: 0.35 + Math.random() * 0.2 });
      else if (trail === 'trail-embers' || trail === 'trail-afterglow' || trail === 'trail-frost') {
        // Cinders: fire's own colours, the pilot's (Afterglow), or ice (Frost, which hangs rather than rises).
        const cs = trail === 'trail-afterglow' ? [0xffffff, color] : trail === 'trail-frost' ? [0xffffff, 0xbfe8ff] : null, lift = trail === 'trail-frost' ? 0.2 : 1.2;
        for (let i = 0; i < 2; i++) parts.push({ k: 'ember', c: cs, x: c.x + r() * 0.3, y: c.y + r() * 0.3, vx: -v.x * 0.06 + r(), vy: -v.y * 0.06 - lift, life: 0, max: 0.7 + Math.random() * 0.4 });
      }
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      q.life += dt;
      if (q.life >= q.max) { parts.splice(i, 1); continue; }
      if (q.k === 'spark') q.vy += GRAVITY * 0.6 * dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
    }
    if (parts.length > 400) parts.splice(0, parts.length - 400);
    path.color = color; path.ion = trail === 'trail-ion' && speed >= TRAIL_MIN * 0.7;
  }

  function drawPlay(X, Y, zoom, now, c) {
    fx.clear();
    const px = 1 / zoom;   // one render pixel, in world pixels
    if (playing) {
      // The box: a faint floor, walls and ceiling.
      walls.clear();
      walls.lineStyle(2 * k * px, 0x2a3440, 0.9).strokeRect(X(BOX.x0), Y(BOX.y0), (BOX.x1 - BOX.x0) * PPM, (BOX.y1 - BOX.y0) * PPM);
      walls.fillStyle(0x10151b, 1).fillRect(X(BOX.x0), Y(BOX.y1), (BOX.x1 - BOX.x0) * PPM, 0.25 * PPM);
      for (const q of parts) {
        const t = q.life / q.max;
        if (q.k === 'smoke') fx.fillStyle(0x8a8580, 0.32 * (1 - t)).fillCircle(X(q.x), Y(q.y), (0.15 + 0.5 * t) * PPM);
        else if (q.k === 'spark') fx.lineStyle(2.2 * k * px, 0xffd25e, 1 - t).lineBetween(X(q.x), Y(q.y), X(q.x - q.vx * 0.03), Y(q.y - q.vy * 0.03));
        else fx.fillStyle(q.c ? q.c[t < 0.3 ? 0 : 1] : t < 0.5 ? 0xffb050 : 0xff6a20, 1 - t).fillCircle(X(q.x), Y(q.y), 0.05 * PPM);
      }
      if (path.ion && path.length > 1) {
        const pts = path.map((p) => ({ x: X(p.x), y: Y(p.y) }));
        fx.lineStyle(0.32 * PPM, path.color, 0.3).strokePoints(pts, false);
        fx.lineStyle(0.08 * PPM, 0xffffff, 0.85).strokePoints(pts, false);
      }
    }
    // The emote over the mech, as scene.js drawBubbles: a pop as it comes, a fade as it goes.
    if (bubble) {
      const age = now - bubble.t0;
      if (age > EMOTE_MS) { bubble.img.destroy(); scene.textures.remove(bubble.key); bubble = null; return; }
      const pop = Math.min(1, age / 120), ls = (k / zoom) * 0.5;
      bubble.img.setVisible(true).setPosition(X(c.x), Y(c.y - 0.9 * (cur.mech.scale || 1)))
        .setScale(ls * bubble.k * 2 * (0.7 + 0.3 * pop)).setAlpha(Math.min(1, (EMOTE_MS - age) / 350));
    }
  }
  let bubbleSeq = 0;
  function emote(cv, kScale = 0.5) {
    if (!alive || !cv) return;
    if (bubble) { bubble.img.destroy(); scene.textures.remove(bubble.key); }
    const key = `preview-emote|${++bubbleSeq}`;
    scene.textures.addCanvas(key, cv);
    bubble = { img: scene.add.image(0, 0, key).setOrigin(0.5, 1).setDepth(DEPTH.label + 1).setVisible(false), key, t0: performance.now(), k: kScale };
    markDirty();
  }

  function highlight(ref) {
    const next = ref ? { slot: ref.slot, index: ref.index ?? 0 } : null;
    if (next?.slot === lit?.slot && next?.index === lit?.index) return;
    lit = next;
    markDirty();
  }

  // A change of what the pilot wears dresses the build again.
  const offLook = onLook(() => { if (cur) set(cur.loadout); });
  // restyle(): dress the loadout last asked for again in the current look (opts.look changed), keeping the framing.
  // A no-op with nothing asked for, or while a set() is still building it (that dresses it in the current look
  // anyway); mid-throw it ends the throw as a change of the pilot's look does.
  const restyle = () => { if (want && alive && !busy) set(want, { keepView: true }); };

  return {
    set, restyle, highlight, pick, emote,
    spot: (ref) => { try { return cur ? partSpot(cur.mech, cur.sim, ref) : null; } catch { return null; } },
    reach: () => { try { return cur ? mechReach(cur.mech, cur.sim) : 0; } catch { return 0; } },
    invalidate() { ovMoving = true; markDirty(); },
    destroy() {
      if (!alive) return;
      offLook();
      setLive(false);
      alive = false;
      token++;
      if (cur) undress(cur);
      cur = null;
      pending = [];
      backdrop.destroy();
      outline.destroy();
      destroyRingIn(scene);
      if (fillLight) metal.removeLight(fillLight);
      metal.removeLight(keyLight);
      metal.removeLight(rimLight);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onDrag);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      fx?.destroy(); walls?.destroy();
      if (bubble) { bubble.img.destroy(); scene.textures.remove(bubble.key); bubble = null; }
      document.removeEventListener('visibilitychange', onVis);
      game.canvas.removeEventListener('webglcontextlost', onCtxLost);
      io.disconnect();
      ro.disconnect();
    },
  };
}

// The backdrop: a pool of light behind the mech that falls to pure black before the edges, so the render sits in the
// hangar's black node panel (css --well) with no box round it. A little noise against banding.
function backdropCanvas() {
  const n = 1024, c = document.createElement('canvas');   // big enough to stay smooth stretched over the whole view
  c.width = c.height = n;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(n * 0.47, n * 0.44, 0, n * 0.5, n * 0.5, n * 0.5);
  grd.addColorStop(0, '#1b2129');
  grd.addColorStop(0.45, '#0b0e12');
  grd.addColorStop(1, '#000000');
  g.fillStyle = grd;
  g.fillRect(0, 0, n, n);
  const img = g.getImageData(0, 0, n, n), d = img.data;
  let s = 1234567;
  for (let i = 0; i < d.length; i += 4) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const v = ((s >>> 24) & 3) - 1.5;
    if (d[i] + d[i + 1] + d[i + 2] === 0) continue;   // the black stays black, to meet the panel's
    d[i] += v; d[i + 1] += v; d[i + 2] += v;
  }
  g.putImageData(img, 0, 0);
  return c;
}
