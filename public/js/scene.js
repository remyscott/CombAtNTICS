// The Phaser scene: draws what the GameClient knows. One sprite per entity view, textures generated on demand
// by the metal renderer, plus the things only the eye needs: glows, embers, labels, camera. (Sparks are real: the server makes them, and they
// are drawn as entities like rounds.)
import Phaser from 'phaser';
import { MetalRenderer, PPM, glowHalo } from './render/metal.js';
import { BakeQueue } from './render/store.js';
import { installResolution, cssPx } from './render/resolution.js';
import { fxTextures, createFx, FX_TEX, FX_SIZE } from './render/fx.js';
import { createFlat, flatStyle, FLAT } from './render/flat.js';
import { createDriftFx } from './render/driftfx.js';
import { createDeckFade } from './render/deckfade.js';
import { perfLog } from './perf.js';
import { perfRec } from './perfrec.js';
import { captureInput } from './input.js';
import { createModuleFx, puffAge } from './modfx.js';
import { createCloakFx } from './cloakfx.js';
import { createUltraFx } from './ultrafx.js';
import { coreLook } from './render/modlooks.js';
import { MATERIALS } from '/shared/materials.js';
import { KINDS, KIND_LIST, DUAL_OFFSET, scaleShape } from '/shared/kinds.js';
import { masteryLook, MASTERY_LOOK } from '/shared/masterylook.js';
import { WRECK_SUFFIX } from '/shared/wrecks.js';
import { settings, VIEW_ZOOM } from './settings.js';
import { sound } from './sound.js';
import { FLAG, BTN } from '/shared/constants.js';
import { PARTS } from '/shared/parts/index.js';
import { beamHit } from '/shared/parts/weapons/energy.js';
import { createCrosshair, boreHalf } from './crosshair.js';
import { createSpiderLegs } from './spiderlegs.js';
import { levelBadge } from './ui/levelbadge.js';
import { paintFinish, careFinish, mixColor as mixColorHex, parseWear, lightsColor, masteryFinish, parseMasteryWorn, ITEMS as COSMETICS, EMOTES, SIGILS } from '/shared/cosmetics.js';
import { drawNameTag, paintNameTag, ANIMATED, FONT as NTAG_FONT, PAD as NTAG_PAD, sigilCanvas, drawEmote, drawRankEmote } from './ui/nametag.js';
import { rankBadgeURL } from './ui/rankbadge.js';
import { rankOf } from '/shared/rank.js';
import { RANK_COLORS } from '/shared/rankart.js';
import { SYSTEMS } from '/shared/upgrades.js';
const NO_WEAR = Object.freeze({});
// A decal (shared/cosmetics.js 'decal'), etched into the core's own texture (render/textures.js etchMask): where it
// sits (m, in the core's frame: beside the eye) and how big. The core's finish carries it (careOf; ui/preview-stage.js).
export const DECAL = { x: -0.15, y: 0.04, size: 0.5 };
export function decalFinish(id, color) {
  const sigil = COSMETICS[id]?.sigil;
  if (!sigil || !SIGILS[sigil]) return null;
  return { path: SIGILS[sigil], rgb: [(color >> 16) & 255, (color >> 8) & 255, color & 255], x: DECAL.x, y: DECAL.y, size: DECAL.size, key: `${sigil}:${color}` };
}
// A colour round the wheel at `deg` degrees, full and bright (a cycling reactor).
function hueColor(deg) {
  const hh = ((deg % 360) + 360) % 360 / 60, x = 1 - Math.abs((hh % 2) - 1);
  const [r, g, b] = hh < 1 ? [1, x, 0] : hh < 2 ? [x, 1, 0] : hh < 3 ? [0, 1, x] : hh < 4 ? [0, x, 1] : hh < 5 ? [x, 0, 1] : [1, 0, x];
  const ch = (v) => Math.round(90 + 165 * v);
  return (ch(r) << 16) | (ch(g) << 8) | ch(b);
}
const NTAG_K = 15 / NTAG_FONT * 0.9;   // the label's canvas to the screen: its letters at 15 px, as the name always was
import { ghostBar, hullWarning } from './ghostbar.js';
import { barFill } from './ui/healthcurve.js';
import { reducedMotion } from './ui/dom.js';
import { createNearMiss } from './nearmiss.js';

// A mech kill (onFx 'kill'), everyone's: a big blast in the pilot's colour, hot fragments thrown far trailing smoke
// and sparks, a white flash that holds and a light in their colour that lingers, cook-offs, a second detonation,
// embers of their colour and a pall of smoke that hangs. Particle counts follow the quality (smokeQ), and every
// emitter keeps its cap (render/fx.js), as does the debris (80).
const KILL = {
  R: 5.5,               // m: the main blast (a generic 'boom' is its event's r, mostly 2..4)
  FRAGS: 12,            // hot fragments (half of them at low quality)
  FRAG_V: [8, 26],      // m/s they leave at
  FLASH_LIFE: 0.16,     // s the white flash holds
  LINGER: 1.6,          // s the light in the pilot's colour takes to die
  SECOND_AT: 0.3,       // s until the second detonation
  SECOND_R: 3.2,        // m
  SMOKE: 10,            // puffs of the pall
  SMOKE_LIFE: 4,        // s it hangs
  EMBERS: 80,           // embers in the pilot's colour
  // Your kills only, and only with Settings > Kill impact on and no prefers-reduced-motion (else SHAKE x CALM):
  HITSTOP_MS: 75,       // the world drawn creeps at a tenth of its speed this long, then catches up (client.hitStop)
  KICK: 0.4,            // m the camera is knocked away from the kill
  KICK_DECAY: 14,       // 1/s it settles back
  PUNCH: 0.04,          // zoom kick, a share of the view: eased in (PUNCH_IN, 1/s) and out (PUNCH_OUT, 1/s)
  PUNCH_IN: 40,
  PUNCH_OUT: 7,
  SHAKE: 34,            // px (a hit on you is 4..22, your own death 46; with Kill impact off, 20 as before)
  CALM: 0.4,            // share of SHAKE under prefers-reduced-motion
  DEATH_PUSH: 0.07,     // your death: the camera holds on the wreck and slowly closes in by this share of the view
};
const killImpactOn = () => settings.get('killFx') !== false && !reducedMotion();

const VIEW_HEIGHT_M = 30;          // metres of arena visible top to bottom
const WHEEL_ZOOM = { per: 0.0006, ease: 5 };   // zoom factor per wheel pixel (exponential); 1/s the view eases to it
export const DEPTH = { terrain: 0, prop: 10, part: 20, core: 30, proj: 40, glow: 50, fx: 60, label: 70 };   // also ui/preview-stage.js
// A mech's core: the glowing eye in its pilot's colour, and the light it casts (styleCore; ui/preview-stage.js too).
export const CORE_EYE = { shapes: [{ t: 'circle', r: 0.17, x: 0.12, y: -0.06 }], glowRadius: 2.6, glowIntensity: 0.8 };

// Each reactor has an eye of its own, and its light grows with what it makes: a thorium breeder (12/s) casts
// CORE_EYE's light, a pile twice that ~1.4 times as bright and further, cesium (48/s) twice as bright. `anim`
// says how the light moves (reactorPulse).
const TAU_ = Math.PI * 2;
const EYE_C = [CORE_EYE.shapes[0].x, CORE_EYE.shapes[0].y];
const eyeAt = (r, a) => [EYE_C[0] + r * Math.cos(a), EYE_C[1] + r * Math.sin(a)];
const eyeDot = (r, a, size) => { const [x, y] = eyeAt(r, a); return { t: 'circle', r: size, x, y }; };
// A piece of an annulus from radius r0 to r1, between angles a0 and a1.
const eyeArc = (r0, r1, a0, a1, n = 4) => {
  const outer = [], inner = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; outer.push(eyeAt(r1, a)); inner.unshift(eyeAt(r0, a)); }
  return { t: 'poly', pts: [...outer, ...inner] };
};
const eyeRing = (count, f) => Array.from({ length: count }, (_, i) => f((i / count) * TAU_ - Math.PI / 2, i));
export const REACTOR_LOOKS = {
  // A plain round eye, steady.
  thorium: { anim: 'steady', shapes: CORE_EYE.shapes },
  // A clump of cells, breathing slowly; it flares when the mech is hurt (that is what feeds it).
  astrophage: { anim: 'feed', shapes: [eyeDot(0.075, -Math.PI / 2, 0.085), eyeDot(0.075, Math.PI / 6, 0.08), eyeDot(0.075, (5 * Math.PI) / 6, 0.078), eyeDot(0, 0, 0.05)] },
  // A hot core in a ring of fuel rods, humming.
  plutonium: { anim: 'hum', shapes: [eyeDot(0, 0, 0.085), ...eyeRing(6, (a) => eyeDot(0.155, a, 0.036))] },
  // The trefoil, flickering hard.
  cesium: { anim: 'flicker', shapes: [eyeDot(0, 0, 0.05), ...eyeRing(3, (a) => eyeArc(0.075, 0.2, a - Math.PI / 6, a + Math.PI / 6))] },
  // A segmented torus round a small core; it brightens and beats faster as it ramps up.
  fusion: { anim: 'ramp', shapes: [eyeDot(0, 0, 0.055), ...eyeRing(10, (a) => eyeArc(0.11, 0.175, a - 0.24, a + 0.24, 2))] },
};
const reactorOf = (loadout) => SYSTEMS.reactor.find((r) => r.id === loadout?.reactor) || SYSTEMS.reactor[0];
const lightFor = (regen) => ({ intensity: CORE_EYE.glowIntensity * Math.sqrt(regen / 12), radius: CORE_EYE.glowRadius * Math.pow(regen / 12, 0.3) });
/** A loadout's reactor eye and light: { id, shapes, anim, intensity, radius, peak? } (peak: the fusion torus's ramped light). */
export function reactorLook(loadout) {
  const r = reactorOf(loadout), k = SYSTEMS.battery.find((b) => b.id === loadout?.battery)?.regenK || 1;
  const look = REACTOR_LOOKS[r.id] || REACTOR_LOOKS.thorium;
  return { id: r.id, ...look, ...lightFor(r.regen * k), ...(r.peak ? { peak: lightFor(r.peak * k), ramp: r.ramp } : {}) };
}
/**
 * The light's intensity and radius this frame: `age` seconds since the mech spawned, `hurt` 0..1 (1 just hit).
 */
export function reactorPulse(look, now, age, hurt = 0) {
  let { intensity: i, radius: r } = look;
  const t = now / 1000;
  switch (look.anim) {
    case 'feed': i *= 0.85 + 0.15 * Math.sin(t * 1.3) + 1.6 * hurt; r *= 1 + 0.35 * hurt; break;
    case 'hum': i *= 1 + 0.06 * Math.sin(t * 19); break;
    case 'flicker': {
      const n = Math.sin(t * 23) * Math.sin(t * 7.3 + 1) + 0.5 * Math.sin(t * 41 + 2);
      i *= 0.9 + 0.18 * n + (Math.sin(t * 3.1) * Math.sin(t * 5.7) > 0.93 ? 0.6 : 0); break;
    }
    case 'ramp': {
      const p = Math.min(1, age / (look.ramp || 20));
      i += (look.peak.intensity - i) * p; r += (look.peak.radius - r) * p;
      i *= 1 + (0.06 + 0.12 * p) * Math.sin(t * (2 + 8 * p)); break;
    }
  }
  return { intensity: Math.max(0.05, i), radius: r };
}
export const TERRAIN_FINISH = { metal: 'steel', detail: 'plate', rust: 0.55 };   // (exported for public/js/warm.js, which bakes the Drift's finishes over it)
const ATOM_SPEED = 140;          // m/s the atomizer's blast runs down its lance (its sound too: sound.js)
const TAU = Math.PI * 2;
const FACE_MIN = 2;   // rad/s a single-edged blade must turn to show its edge the other way (shared/parts/weapons/katana.js)
// A shape mirrored across its body's x axis (y -> -y); a polygon's points reversed to keep its winding.
const mirrorShape = (s) => (s.t === 'circle' ? { ...s, y: -(s.y || 0) } : { ...s, pts: s.pts.map(([x, y]) => [x, -y]).reverse() });
const mixRGB = (a, b, k) => {
  const ch = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

// First-sight bakes during a match: a kind seen for the first time is baked in the frame it appears if that fits
// BAKE_FRAME_MS; otherwise it shows a quick low-resolution stand-in while the full bake runs a few milliseconds a
// frame. Work queued ahead (the wrecks of every mech in view, builds changed in the Esc hangar) gets BAKE_IDLE_MS.
const BAKE_FRAME_MS = 4;
const BAKE_IDLE_MS = 1.5;
const LANE = { now: 0, map: 1, build: 2, later: 3 };   // BakeQueue lanes (public/js/warm.js fills 1-3 from the hangar)

/**
 * What a view of `kind` in hull material `mat` (a MATERIALS id or null) is drawn with: { key, shapes, finish },
 * plus `mirror` (the same for its mirror image) for a single-edged blade. One texture per kind and material,
 * baked at full size once; a bigger or smaller thing is the same picture scaled. (A texture per size filled the
 * atlas as builds came and went: every new one re-uploads a whole page, and past two pages the sprites stop
 * batching.) public/js/warm.js bakes the same looks ahead of time.
 */
export function viewLook(kind, mat, paint = null, care = null, mastery = null) {
  const m = mat ? MATERIALS[mat] : null;
  const finish = { metal: 'steel', detail: 'plate', rust: 0.3, ...kind.finish };
  if (m) { finish.metal = m.id; finish.rust = m.rust; }
  // A wreck is its part gone to rust, whatever it was made of; painted parts lose their colour under it.
  if (kind.wreck) { finish.rust = 0.92; if (finish.tint != null) finish.tint = mixRGB(finish.tint, 0x4a3426, 0.6); }
  // A weapon paint (shared/cosmetics.js paintFinish) coats the part's own metal; the fittings that have a finish of
  // their own (a copper coil, a brass guard) keep it, untinted.
  let shapes = kind.look || kind.shapes, key = `${kind.name}|${mat || ''}`;
  if (paint && !kind.wreck) {
    Object.assign(finish, paint);
    if (paint.tint == null) delete finish.tint;
    shapes = shapes.map((s) => (s.finish ? { ...s, finish: { tint: null, ...s.finish } } : s));
    key += `|paint:${paint.metal}:${paint.tint ?? ''}`;
  }
  // A hull finish (shared/cosmetics.js careFinish: rust, polish) goes over every part of the mech, fittings and all.
  if (care && !kind.wreck) {
    Object.assign(finish, care);
    shapes = shapes.map((s) => (s.finish ? { ...s, finish: { ...s.finish, ...care } } : s));
    key += `|care:${care.rust ?? ''}:${care.polish ?? ''}:${care.pattern ?? ''}:${care.decal?.key ?? ''}`;
  }
  // A kill-streak mastery skin (shared/cosmetics.js masteryFinish; shared/masterylook.js) goes over the weapon and its
  // fittings, paint and all.
  if (mastery && !kind.wreck) {
    shapes = masteryLook(kind, shapes, finish, mastery);
    key += `|mastery:${MASTERY_LOOK}:${mastery.tier}:${mastery.rgb.join('.')}`;
  }
  const look = { key, shapes, finish };
  // A single-edged blade (kind.mirrorLook) also gets its mirror image, shown while it turns the other way.
  if (kind.mirrorLook && kind.look) look.mirror = { key: key + '|m', shapes: shapes.map(mirrorShape), finish };
  return look;
}

/**
 * What is bolted onto a loadout's core, as one look (or null): { key, shapes, finish }. The core ballast (mass inside
 * the core body, shared/sim/mech.js) and the fittings of the modules that have no body of their own (render/modlooks.js),
 * already at the mech's size. Drawn over the core, turning with it (here and in ui/preview-stage.js).
 */
export function ballastLook(loadout) {
  return coreLook(loadout);
}

/**
 * The terrain layers a map is drawn as, in order: [{ polys, finish, opts }] for metal.terrain(). Scenery behind
 * the map (decor: scaffold poles, braces) is the same plates further back with no bevelled edge; solids that share
 * a finish are built together, so the seams between them stay closed. public/js/warm.js bakes their tiles ahead.
 */
export function terrainCalls(map) {
  const out = [];
  if (map.decor?.length) {
    const byFinish = new Map();
    for (const d of map.decor) { const k = JSON.stringify(d.finish || null); if (!byFinish.has(k)) byFinish.set(k, []); byFinish.get(k).push(d); }
    for (const list of byFinish.values()) out.push({ polys: list, finish: { ...TERRAIN_FINISH, ...map.decorFinish, ...list[0].finish }, opts: { depth: -1, trim: false, cell: 2 } });
  }
  out.push({ polys: map.solids.filter((s) => !s.finish), finish: TERRAIN_FINISH });
  const groups = new Map();
  for (const s of map.solids.filter((s) => s.finish)) { const k = JSON.stringify(s.finish); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  for (const list of groups.values()) out.push({ polys: list, finish: { ...TERRAIN_FINISH, ...list[0].finish } });
  return out;
}

// stage: the game booted early behind the hangar (bootStage); the arena joins it as a scene and leaves it again
// on destroy, so every texture baked so far (in the hangar, or in an earlier match) is already there. Without one
// the arena makes a game of its own, as it always did.
// covered: () => true while something opaque covers the whole canvas (the hangar overlay): the arena is then not
// drawn at all (its world still runs), which leaves the GPU to the hangar's preview.
export function startScene(client, parent, { quality = 'high', stage = null, covered = null, onFrame = null } = {}) {
  const t0 = performance.now();
  const queue = stage?.queue || new BakeQueue();
  let bakeSpent = 0;               // ms of first-sight baking done this frame
  let firstFrame = true;
  let metal = null, scene = null, input = null, terrain = null, lamps = [], embers = null, puffs = null, fx = null, belts = [], bursts = [], ropes = null, arcLayer = null, overlay = null, crosshair = null, spiderLegs = null, shake = 0;
  let showHitboxes = !!settings.get('hitboxes');
  // Minimal graphics (render/flat.js): every thing drawn as its flat collision shape in its pilot's colour, no metal,
  // lights, backdrop or particles. flatL: the layer it is drawn on (made in create).
  let flat = quality === 'minimal', flatL = null;
  // The canvas's place on the page, read on a resize rather than every frame: a getBoundingClientRect after the
  // HUD has written to the DOM forces a layout of the whole page, once per call.
  let pageRect = null, arenaHidden = false;
  const canvasRect = () => pageRect || (pageRect = scene.game.canvas.getBoundingClientRect());
  const onPageResize = () => { pageRect = null; };
  let ultra = null, ultraOn = quality === 'ultra';   // what only Ultra graphics draw (ultrafx.js)
  const deckFade = createDeckFade();   // how solid each one-way deck looks: whether it will hold you (render/deckfade.js)
  let driftFx = null, lampK = 1;   // what only the Drift draws (render/driftfx.js); what it dims the map's lamps to (a brownout)
  let modfx = null;                // what the modules on every mech are doing (modfx.js): drawn in drawStates
  // Cloaked mechs (cloakfx.js): how much of each to draw, worked out once a frame (update, after the client's), and
  // the shimmer over the faded ones (drawStates).
  const cloak = createCloakFx(client, PPM);
  // Explosions, smoke, sparks, cinders, shock rings and muzzle flames are textured particles (render/fx.js: `fx`).
  const arcs = [];                 // short-lived arcs crackling round where an atomizer blast lands: { x, y, r, life, max, c1?, c2? }
  const zaps = [];                 // ball lightning's side bolts, flickering for a moment: { x1, y1, x2, y2, life, max }
  const debris = [];               // lit metal fragments tumbling away (fragment()): { img, x, y, vx, vy, a, w, life, max, hot }
  const fragPool = [];             // their sprites, hidden, for the next ones
  const hotRails = new Map();      // gun view id -> { h (0..1 heat of its rails), f (last frame it charged) }
  const later = [];                // effects still to come: { t (seconds from now), fn, key (a kill's: keyed()) }
  // A kill's effects are keyed: under a busy fight they take their place past the caps on flashes, debris and
  // particles (the oldest ordinary flash makes way) instead of being dropped, as they were.
  let keyFx = 0;
  function keyed(fn) {
    keyFx++; if (fx) fx.keyed = true;
    try { fn(); } finally { if (!--keyFx && fx) fx.keyed = false; }
  }
  let punch = 0;                   // a brief zoom kick when you fire a big gun
  let kickX = 0, kickY = 0;        // px: the camera knocked away from a kill you made (KILL.KICK), settling back
  let zk = 0, zkT = 0;             // your kill's zoom punch, eased towards its target, which decays (KILL.PUNCH)
  let dz = 0, dzT = 0;             // your death's slow push-in on the wreck (KILL.DEATH_PUSH)
  let zoomed = false;              // the view is off its fitted zoom
  // The pilot's own zoom (scroll wheel), a factor on the fitted view: eased towards its target, kept in settings.
  let viewZoom = settings.get('viewZoom'), viewZoomT = viewZoom, zoomSaveTimer = 0;
  let stopK = 1;                   // how fast the drawn world runs this frame (a hit-stop slows it: client.presentRate)
  let pingFlashAt = 0;             // when the last shield-ping flash was made (one per PING_FLASH_MS)
  // Enemy rounds passing close (nearmiss.js): heard as they are drawn going by.
  const nearMiss = createNearMiss({
    // Louder the closer (k) and for a supersonic crack, softer inside a dense stream; a slow round zips lower.
    onWhizz: (w) => sound.play('whizz', { k: w.k, fast: w.fast, p0: w.p0, p1: w.p1, j: w.j * (w.fast ? 1 : 0.85 + 0.3 * Math.min(1, (w.speed - 18) / 60)) },
      (0.55 + 0.45 * w.k) * (w.fast ? 1.15 : 1) / (1 + 0.3 * w.dense)),
  });
  const PING_FLASH_MS = 80;
  let scopes = [], scopeK = 0;     // laser sights of your steadied scoped guns this frame; how far the camera has gone over to them
  const SCOPE_RANGE = 60;
  let simMs = 0, statFrame = 0;
  const lances = [];               // pulse lances fading out, soft bars of light: { x1, y1, x2, y2, w, life, max, atom, bars }
  const slashes = [];              // katana cuts: an Iaido's arc ({ x, y, r, f, a, life, max }) or a Flash Cut's streak ({ x1, y1, x2, y2, tx, ty, f, ... })
  const cutSparks = [];            // sparks thrown off a katana cut: { x, y, vx, vy, wait, life, max, len, color }
  // The hook markers tied back to their owner by a rope, and the rope's colour (drawn over a dark core line): the
  // grapple's mint green, the Harpoon's ember red. (grappleAnchor: an older marker, drawn like the grapple's.)
  const HOOK_ROPE = { grappleHook: 0x9dffb0, grappleAnchor: 0x9dffb0, harpoonHook: 0xff7a3a };
  // owner pid -> { id, lx, ly }: the thing a grapple hook is in and where on it. The hook is drawn on that thing as
  // it is drawn (things are shown at slightly different moments, so the server's marker alone sits off it).
  const hooked = new Map();
  const hookAt = (view) => {
    const h = HOOK_ROPE[view.kind.name] && hooked.get(view.owner), t = h && client.views.get(h.id);
    if (!t?.ready) return null;
    const c = Math.cos(t.a), s = Math.sin(t.a);
    return { x: t.x + h.lx * c - h.ly * s, y: t.y + h.lx * s + h.ly * c };
  };
  const drawn = new Map();         // view id -> { view, sprite, glow, eye, label, bar }
  const flashes = [];              // short-lived glows: { glow, life, max, intensity, lit, key }
  // Pools for what comes and goes many times a second (flashes, lamps, rounds, sparks, their glows): hidden and kept
  // rather than destroyed. Making and destroying display objects (and lights) by the dozen every second churned the
  // garbage collector and re-sorted the whole display list on every frame anything was added.
  const glowPool = { lit: [], dark: [] };
  const spritePool = new Map();    // baked texture key -> hidden MetalImages showing it
  const POOL_MAX = 64;
  function takeGlow(color, radius, { light = true, intensity = 1, halo, lightRadius } = {}) {
    const g = (light ? glowPool.lit : glowPool.dark).pop();
    if (!g || !g.halo) return metal.glow(color, radius, { light, intensity, halo, lightRadius });
    g._fixedHalo = halo; g._fixedReach = lightRadius; g.intensity = intensity; g.visible = true;
    g.setDepth(DEPTH.glow).setColor(color).setRadius(radius);   // (setRadius applies it all)
    return g;
  }
  function dropGlow(g) {
    if (!g?.halo) return;
    g.setVisible(false);
    const list = g.light ? glowPool.lit : glowPool.dark;
    if (list.length < POOL_MAX) list.push(g); else g.destroy();
  }
  // A pooled sprite showing baked texture `key` at `scale`, or null.
  function takeSprite(key, scale) {
    const s = spritePool.get(key)?.pop();
    if (!s || !s.scene) return null;
    metal.retexture(s, key, scale);
    s.clearTint(); s.setAlpha(1); s.rotation = 0;
    return s;
  }
  function dropSprite(s) {
    const key = s.texKey;
    if (!key || key.endsWith('|lo') || !s.scene) { s.destroy(); return; }
    let list = spritePool.get(key);
    if (!list) spritePool.set(key, list = []);
    if (list.length >= POOL_MAX) { s.destroy(); return; }
    s.setVisible(false);
    list.push(s);
  }
  // Rounds and sparks are pooled (they come and go by the dozen); mech parts carry too much of their own.
  // What minimal graphics draws a kind as: its collision shapes, but a round with a look of its own (a saw) as that.
  const flatLooks = new Map();   // kind -> { scale, shapes }
  const flatShapes = (kind, scale = 1) => {
    if (kind.cat !== 'proj' || !kind.look) return client.sim.shapesOf(kind, scale);
    let l = flatLooks.get(kind);
    if (l?.scale !== scale) flatLooks.set(kind, l = { scale, shapes: kind.look.map((s) => scaleShape(s, scale)) });
    return l.shapes;
  };
  const pooledKind = (kind) => kind.cat === 'proj' || kind.name === 'spark';
  const texts = [];                // floating damage numbers
  const pendingAdds = [];
  const offs = [];
  const listen = (type, fn) => { client.on(type, fn); offs.push([type, fn]); };

  // What the performance recorder samples each frame (perfrec.js).
  const PARTICLE_FX = ['fire', 'plasma', 'smoke', 'sparks', 'arcs', 'cinders', 'rings', 'flames'];
  function perfProbe() {
    let particles = embers?.getAliveParticleCount() || 0;
    if (fx) for (const k of PARTICLE_FX) particles += fx[k].getAliveParticleCount();
    if (puffs) for (const k in puffs) if (k !== 'embers') particles += puffs[k].getAliveParticleCount();
    const st = metal?.stats();
    return {
      covered: arenaHidden, views: drawn.size, flashes: flashes.length, debris: debris.length, particles,
      lights: st?.lights, drawCalls: st?.drawCalls, quads: st?.quads, res: scene?.game.__res,
    };
  }

  class Arena extends Phaser.Scene {
    create() {
      scene = this;
      let t = performance.now();
      metal = new MetalRenderer(this, { quality, store: true });
      perfLog('scene: renderer + backdrop', t);
      // Handles for poking at the game from the console (and for the automated playtests).
      if (/^(localhost|127.0.0.1)$/.test(location.hostname)) { window.__client = client; window.__scene = this; }
      input = captureInput(parent);
      // The effect textures (soft puffs, fire blobs, rings, streaks, embers), baked once per game: the stage's game
      // keeps them from the last match.
      fxTextures(this);
      embers = this.add.particles(0, 0, FX_TEX.ember, {
        speed: { min: 40, max: 260 }, lifespan: { min: 300, max: 900 }, scale: { start: 0.55, end: 0 },
        alpha: { start: 0.9, end: 0 }, gravityY: -60, blendMode: 'ADD', emitting: false,
      }).setDepth(DEPTH.fx);
      // Explosions, smoke, sparks, cinders, shock rings, muzzle flames (blast(), puff(), sparkSpray(), ring(), muzzleFlash()).
      // The smoke goes under the fire, over the hulls.
      fx = createFx(this, { depth: DEPTH.fx, smokeDepth: DEPTH.proj - 1 });
      modfx = createModuleFx({
        scene: this, client, fx, PPM, DEPTH, embers, lamp, puff, flash, ring, sparkSpray, brighten, onScreen,
        q: () => smokeQ, shake: (v) => { shake = Math.max(shake, v); }, lightsOf: (pid) => lightsOf(pid),
        hidden: (pid) => cloak.hidden(pid), shieldHeat: (pid) => ultra?.shieldHeat(pid) || 0,
      });
      ultra = createUltraFx({ scene: this, client, fx, PPM, on: () => ultraOn && !flat, onScreen, depthMark: DEPTH.terrain + 2, depthGlow: DEPTH.core + 2 });
      // The metal fragments a kill throws (fragment()), and the chips and spent cases: a few tiny bakes.
      for (const k in FRAGS) metal.texture('frag|' + k, FRAGS[k].shapes, FRAGS[k].finish);

      // The map's own atmosphere (map.ambient, steam bursts): rising sparks, flame, smoke and steam. Sparks and flame
      // are embers; smoke and steam are soft puffs (FX_SIZE.puff px at scale 1), turned every which way.
      const amb = (tex, cfg) => this.add.particles(0, 0, tex, { emitting: false, ...cfg });
      const smokeAt = (cfg) => amb(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, ...cfg });
      puffs = {
        rise: amb(FX_TEX.ember, { speedY: { min: -170, max: -60 }, speedX: { min: -25, max: 25 }, lifespan: { min: 900, max: 2200 }, scale: { start: 0.4, end: 0 },
          alpha: { start: 0.95, end: 0 }, tint: [0xffd070, 0xff8a3a, 0xff5a1e], blendMode: 'ADD' }).setDepth(DEPTH.fx),
        flame: amb(FX_TEX.fire, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedY: { min: -110, max: -40 }, speedX: { min: -18, max: 18 }, lifespan: { min: 220, max: 520 },
          scale: { start: 0.45, end: 0.06 }, alpha: { start: 0.85, end: 0 }, tint: [0xfff0a0, 0xffa040, 0xff5a14], blendMode: 'ADD' }).setDepth(DEPTH.prop + 1),
        smoke: smokeAt({ speedY: { min: -45, max: -20 }, speedX: { min: -12, max: 12 }, lifespan: { min: 2600, max: 4200 }, scale: { start: 0.26, end: 1.25 },
          alpha: { start: 0.38, end: 0 }, tint: 0x241f1c }).setDepth(DEPTH.terrain + 1),
        steam: smokeAt({ speedY: { min: -600, max: -360 }, speedX: { min: -30, max: 30 }, lifespan: { min: 900, max: 1500 }, scale: { start: 0.26, end: 1.1 },
          alpha: { start: 0.5, end: 0 }, tint: 0xe8eef2 }).setDepth(DEPTH.fx),
        wisp: smokeAt({ speedY: { min: -60, max: -25 }, speedX: { min: -10, max: 10 }, lifespan: { min: 1400, max: 2600 }, scale: { start: 0.15, end: 0.66 },
          alpha: { start: 0.26, end: 0 }, tint: 0xdfe6ea }).setDepth(DEPTH.fx),
      };
      puffs.embers = puffs.rise;
      // Damage smoke off hurt mechs (drawSmoke): three greys, thicker and darker as the hull goes, and a flicker of flame.
      // Over the hull, under the bars; each emitter's alive count is capped (smokeLimits).
      const sm = (tint, a, s1, life) => smokeAt({ speedY: { min: -90, max: -45 }, speedX: { min: -14, max: 14 }, lifespan: life, scale: { start: s1[0], end: s1[1] },
        alpha: { start: a, end: 0 }, tint }).setDepth(DEPTH.fx - 5);
      puffs.hurtLight = sm(0xcfd3d6, 0.34, [0.17, 0.75], { min: 900, max: 1700 });
      puffs.hurtDark = sm(0x4a4540, 0.55, [0.22, 0.95], { min: 1000, max: 2000 });
      puffs.hurtBlack = sm(0x131110, 0.75, [0.26, 1.1], { min: 1200, max: 2400 });
      puffs.hurtFlame = amb(FX_TEX.fire, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedY: { min: -130, max: -50 }, speedX: { min: -20, max: 20 }, lifespan: { min: 160, max: 420 },
        scale: { start: 0.3, end: 0.05 }, alpha: { start: 0.9, end: 0 }, tint: [0xfff0a0, 0xffa040, 0xff5a14], blendMode: 'ADD' }).setDepth(DEPTH.fx - 4);
      smokeLimits();

      // Ropes (grapple tethers), tracers, katana cuts and other lines are drawn fresh every frame (drawLines).
      ropes = this.add.graphics().setDepth(DEPTH.proj - 1);
      arcLayer = this.add.graphics().setDepth(DEPTH.fx + 2);   // Arc Strike, drawn over the blast it follows (not added: it would vanish in its glare)
      // Spider Legs' legs: drawn only, behind the hull and its parts.
      spiderLegs = createSpiderLegs(this, client, DEPTH.part - 1, (pid) => cloak.veil(pid));
      // Health bars over other mechs, and the optional hitbox outlines.
      overlay = this.add.graphics().setDepth(DEPTH.label - 1);
      flatL = createFlat(this, { depth: DEPTH.part, groundDepth: DEPTH.terrain + 0.5 });
      driftFx = createDriftFx({ scene: this, metal, client, queue, lane: LANE.later, PPM, DEPTH, base: TERRAIN_FINISH, deckFade, quality: () => smokeQ, flat: () => flat, shake: (v) => { shake = Math.max(shake, v); }, cue: (t, x, y, vol) => worldCue(t, -1, x, y, vol) });
      offs.push(['setting', settings.on('hitboxes', (v) => { showHitboxes = !!v; })]);
      // The firing indicator, over everything. Its cursor is worked out from this frame's scroll and zoom (the
      // camera's own matrix is a frame old until it renders), so the reticle sits exactly under the mouse.
      crosshair = createCrosshair(this, client, {
        ppm: PPM, depth: DEPTH.label + 1, scoped: () => scopes.length > 0, hidden: (pid) => cloak.hidden(pid),
        pointer: () => {
          const cam = this.cameras.main, rect = canvasRect();
          const sx = (input.mouseX - rect.left) * this.scale.width / rect.width, sy = (input.mouseY - rect.top) * this.scale.height / rect.height;
          return { x: (sx - cam.width / 2) / cam.zoom + cam.scrollX + cam.width / 2, y: (sy - cam.height / 2) / cam.zoom + cam.scrollY + cam.height / 2 };
        },
      });

      client.input = () => {
        const rect = canvasRect();
        const sx = this.scale.width / rect.width, sy = this.scale.height / rect.height;
        const p = this.cameras.main.getWorldPoint((input.mouseX - rect.left) * sx, (input.mouseY - rect.top) * sy);
        return { buttons: input.take(), aimX: p.x / PPM, aimY: p.y / PPM };
      };
      client.onViewAdd = (view) => pendingAdds.push(view);
      client.onViewRemove = (view) => removeView(view);
      for (const view of client.views.values()) pendingAdds.push(view);
      listen('fx', onFx);
      listen('fxNow', onFxNow);
      listen('emote', showEmote);
      // A hit (or a shield hit) on me wins over the near miss of the round that made it.
      listen('fx', (ev) => { if ((ev.t === 'hit' || ev.t === 'shieldHit') && ev.by && ev.pid === client.me?.pid) nearMiss.noteHit(ev.by, performance.now()); });
      // My death: the camera holds on the wreck and slowly closes in; back in, the view is itself again.
      listen('death', () => { if (killImpactOn()) dzT = KILL.DEATH_PUSH; });
      listen('spawn', () => { dz = dzT = 0; nearMiss.reset(); startDrop(); });
      listen('welcome', buildMap);
      listen('drift', () => buildMap(true));   // the Drift's window stepped on: the same map, a square further along
      listen('players', () => { for (const d of drawn.values()) if (d.view.core) styleCore(d); });
      if (client.map) buildMap();
      if (client.mech) startDrop();   // spawned before the arena was up
      this.scale.on('resize', fitCamera);
      this.scale.on('resize', onPageResize);
      addEventListener('resize', onPageResize);
      addEventListener('scroll', onPageResize, true);
      fitCamera();
      this.game.canvas.addEventListener('wheel', onWheel, { passive: false });
      // The performance recorder (perfrec.js): frame timing from the game's events, and what is on screen.
      perfRec.attach(this.game, perfProbe);
      applyFlat();
      perfLog('scene: create', t0);
    }

    update(time, delta) {
      const now = performance.now();
      onFrame?.(delta);
      perfRec.lap('phaser');
      client.update(now);
      cloak.update(now);
      // Under an opaque overlay the world runs on but nothing is drawn. Drawn, a long frame may step the resolution down.
      const hide = !!covered?.();
      if (hide !== arenaHidden) { arenaHidden = hide; this.cameras.main.setVisible(!hide); }
      if (!hide) this.game.__resCtl?.watch(delta);
      // A hit-stop slows the drawn world; the effects drawn over it (particles, debris, flashes, what is to come)
      // slow with it, so the moment holds as one.
      const rate = client.presentRate ?? 1;
      if (rate !== stopK) {
        stopK = rate;
        if (fx) for (const k of ['fire', 'plasma', 'smoke', 'sparks', 'arcs', 'cinders', 'rings', 'flames']) fx[k].timeScale = rate;
        if (embers) embers.timeScale = rate;
      }
      {
        // (No core, while dead or with the setting off: it only keeps its clock, and starts afresh after.)
        const me = client.me?.pid, core = client.mech && settings.get('nearMiss') !== false ? client.views.get(client.mechs.get(me)?.core) : null;
        nearMiss.update(client.views.values(), me, core, now, (delta / 1000) * (client.drawRate ?? 1));   // drawn time
      }
      // For the FPS readout (Settings): where the frame goes. Prediction cost, and what the renderer drew.
      simMs += (performance.now() - now - simMs) * 0.05;
      if (++statFrame % 30 === 0) {
        const s = metal.stats();
        client.hud.dbg = `sim ${simMs.toFixed(1)} ms · ${s.drawCalls} draws · ${s.quads} quads · ${s.lights}/${s.maxLights} lights · ${s.atlasPages} pages · ${drawn.size} things · ${flashes.length} flashes`;
      }
      bakeSpent = 0;
      perfRec.lap('scenePre');
      const adds = pendingAdds.length, ta = performance.now();
      if (adds) perfRec.ev('view:add', adds);
      while (pendingAdds.length) addView(pendingAdds.pop());
      perfRec.lap('addViews');
      if (firstFrame || (adds && bakeSpent > 2)) perfLog(`scene: ${adds} views added (${bakeSpent.toFixed(1)} ms baking${firstFrame ? ', first frame' : ''})`, ta);
      // Bakes still to do (stand-ins waiting for their full texture first), in what is left of the frame's budget.
      if (queue.size) queue.pump(Math.max(0.5, (queue.urgent ? BAKE_FRAME_MS : BAKE_IDLE_MS) - bakeSpent));
      if (firstFrame) { firstFrame = false; perfLog('scene: start to first update', t0); }
      perfRec.lap('bakeQueue');
      const dt = delta / 1000;

      for (const d of drawn.values()) {
        if (d.view.mechPid && d.view.kind.cat === 'part' && !d.view.kind.wreck && d.painted !== paintedKey(d.view)) { d.painted = paintedKey(d.view); repaint(d); }
        const { view, sprite } = d;
        const hk = hooked.size ? hookAt(view) : null;
        const x = (hk ? hk.x : view.x) * PPM, y = (hk ? hk.y : view.y) * PPM;
        const vis = view.ready && !view.hidden;
        d.vis = vis;
        sprite.setVisible(vis && !flat && !view.kind.flame);   // (a flame puff is only fire: modfx.js drawPuffs)
        // A cloaked mech's pieces are drawn faint (cloakfx.js): yours half there, anyone else's a few percent.
        // veil: how much of the mech's own sprites to draw; shown: how much of what floats over it (name, badge).
        const veil = view.mechPid ? cloak.veil(view.mechPid) : 1, shown = view.mechPid ? cloak.hud(view.mechPid) : 1;
        if (veil !== d.veil) { d.veil = veil; sprite.setAlpha(veil); d.mirror?.setAlpha(veil); d.ballast?.setAlpha(veil); }
        // (what lies loose in front of the Scour rattles: render/scourfx.js)
        const shiver = view.mechPid || view.kind.type === 'kinematic' ? 0 : driftFx.scour.shiver(view.x, view.id);
        sprite.setPosition(x, y + shiver);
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
        if (d.mirror) faceBlade(d, vis && !flat, x, y, dt);
        if (d.glow) {
          d.glow.setPosition(x, y);
          // A light would give a cloaked mech away: it goes out with the fade (your own keeps it).
          const lit = vis && veil > 0.3 && !flat;
          if (lit !== d.glowVis) { d.glowVis = lit; d.glow.setVisible(lit); }
        }
        if (d.eye) {
          d.eye.setVisible(view.ready && !flat); d.eye.setPosition(x, y); d.eye.rotation = view.a;
          // The eye of a mech with a part venting gutters: its state should be readable at a glance.
          const vent = (client.mechs.get(view.mechPid)?.flags || 0) & FLAG.VENT;
          d.eye.setAlpha((vent ? 0.15 + 0.35 * (Math.sin(now / 45) > 0.2 ? 1 : 0) : 1) * veil);
          // A cycling reactor (shared/cosmetics.js 'color-cycle'): its eye and light run round the colour wheel.
          if (d.cycle) { const c = hueColor(now / 22); d.eye.setTint(c); d.glow?.setColor(c); }
          // The reactor's light: as strong as what it makes, moving its own way (reactorLook).
          if (d.reactor && d.glow) {
            const hurt = view.hitAt ? Math.max(0, 1 - (now - view.hitAt) / 500) : 0;
            const l = reactorPulse(d.reactor, now, (now - d.bornAt) / 1000, hurt);
            d.glow.setIntensity(l.intensity); d.glow.setRadius(l.radius);
          }
        }
        if (d.ballast) { d.ballast.setVisible(view.ready && !flat); d.ballast.setPosition(x, y); d.ballast.rotation = view.a; }
        if (d.label) {
          d.label.setVisible(view.ready && shown > 0.01);
          if (shown !== d.labelA || (d.badge && d.badge.alpha !== shown)) { d.labelA = shown; d.label.setAlpha(shown); d.badge?.setAlpha(shown); }
          // The level badge sits left of the name; the pair is centred over the mech.
          const lv = client.players.get(view.mechPid)?.level;
          if (lv != null && lv !== d.badgeLv) setBadge(d, lv);
          const ly = y - 1.32 * PPM;
          // The label's canvas has a margin round the letters (ui/nametag.js): its bottom sits that far under the name.
          const sc = d.label.scaleX, pad = NTAG_PAD * sc, nly = ly + pad;
          if (d.badge) {
            const bw = d.badge.displayWidth * 0.62, lw = d.label.displayWidth - 2 * pad;
            d.label.setPosition(x + bw / 2, nly);
            d.badge.setVisible(view.ready && shown > 0.01).setPosition(x - lw / 2 - bw / 2 + d.badge.displayWidth * 0.06, nly - pad - NTAG_FONT * 0.62 * sc);
          } else d.label.setPosition(x, nly);
          if (view.ready) animateLabel(d.label, now);
          // Names keep their screen size whatever the pilot's zoom (a punch still swells them with the world).
          const ls = (scene.game.__res || 1) / fitZoom();
          if (d.labelS !== ls) { d.labelS = ls; d.label.setScale(ls * NTAG_K); d.badge?.setScale(ls * 0.5); }
        }
      }

      perfRec.lap('views');
      // Camera: follow the player, leaning a little towards the cursor.
      const cam = this.cameras.main, rect = canvasRect();
      const res = this.game.__res || 1, lean = 0.16 * res / cam.zoom;   // (the mouse is in CSS pixels)
      let tx = client.focus.x * PPM + (input.mouseX - rect.left - rect.width / 2) * lean;
      let ty = client.focus.y * PPM + (input.mouseY - rect.top - rect.height / 2) * lean;
      // Scoped: the camera slides out towards the cursor, further the further it is from you. Measured from the
      // screen centre (where you sit before the slide), not your on-screen spot, so the slide can't chase itself.
      findScopes();
      scopeK += ((scopes.length ? 1 : 0) - scopeK) * (1 - Math.exp(-6 * dt));
      if (scopeK > 0.01) {
        const reach = 0.55 * res / cam.zoom * scopeK;
        tx += (input.mouseX - rect.left - rect.width / 2) * reach;
        ty += (input.mouseY - rect.top - rect.height / 2) * reach;
      }
      const k = 1 - Math.exp(-9 * dt);
      this.cx = this.cx == null ? tx : this.cx + (tx - this.cx) * k;
      this.cy = this.cy == null ? ty : this.cy + (ty - this.cy) * k;
      shake *= Math.exp(-7 * dt);
      const kd = Math.exp(-KILL.KICK_DECAY * dt);
      kickX *= kd; kickY *= kd;
      cam.centerOn(this.cx + kickX + (Math.random() - 0.5) * shake, this.cy + kickY + (Math.random() - 0.5) * shake);

      // Zoom: a big gun's snap (punch), your kill's eased punch (zk), your death's slow push-in on the wreck (dz).
      if (punch > 0.002) punch *= Math.exp(-8 * dt); else punch = 0;
      if (zkT > 0.0005 || zk > 0.0005) { zk += (zkT - zk) * (1 - Math.exp(-KILL.PUNCH_IN * dt)); zkT *= Math.exp(-KILL.PUNCH_OUT * dt); } else zk = zkT = 0;
      dz += (dzT - dz) * (1 - Math.exp(-1.2 * dt));
      if (dz < 0.0005 && !dzT) dz = 0;
      const zoomK = punch + zk + dz;
      if (Math.abs(viewZoomT - viewZoom) > 0.0005) { viewZoom += (viewZoomT - viewZoom) * (1 - Math.exp(-WHEEL_ZOOM.ease * dt)); zoomed = true; }
      else if (viewZoom !== viewZoomT) { viewZoom = viewZoomT; zoomed = true; }
      if (zoomK > 0) { cam.setZoom(fitZoom() * (1 + zoomK)); zoomed = true; } else if (zoomed) { zoomed = false; fitCamera(); }
      const fdt = dt * stopK;   // effects time: slowed with the drawn world in a hit-stop
      // With an indicator on screen the reticle is the cursor (base.css hides the OS one over the canvas).
      parent.classList.toggle('aiming', crosshair.update());
      perfRec.lap('camera');
      for (let i = later.length - 1; i >= 0; i--) { later[i].t -= fdt; if (later[i].t <= 0) { const { fn, key } = later[i]; later.splice(i, 1); if (key) keyed(fn); else fn(); } }
      perfRec.lap('laterFx');
      drawLines(dt);
      perfRec.lap('lines');
      drawMachinery(now, dt);
      spiderLegs.update(dt);
      perfRec.lap('machinery');
      drawStates(now, dt);
      perfRec.lap('states');
      // The Drift's own: its ground a square a frame after a step, the cast of the biome, liquids, air, light events.
      if (client.sim) deckFade.update(client.mech, client.sim.decks.runs, client.focus.x, client.focus.y, fdt);
      driftFx.update(now, fdt);
      if (driftFx.lampK !== lampK) { lampK = driftFx.lampK; for (const l of lamps) l.setIntensity(l.base * lampK); }
      for (const l of lamps) if (l.x < driftFx.scour.edge * PPM && l.visible) l.setVisible(false);   // (the Scour has had it)
      drawOverlay();
      perfRec.lap('overlay');
      if (flat) { drawFlat(now, dt * stopK); perfRec.lap('flat'); }
      drawSmoke(dt, now);
      perfRec.lap('smoke');

      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i];
        f.life -= fdt;
        if (f.life <= 0) { dropGlow(f.glow); flashes.splice(i, 1); } else f.glow.setIntensity(f.intensity * (f.life / f.max) ** 2);
      }
      for (let i = texts.length - 1; i >= 0; i--) {
        const t = texts[i];
        t.life -= dt;
        t.obj.y -= 40 * dt;
        t.obj.setAlpha(Math.min(1, t.life * 2.5));
        if (t.life <= 0) { t.obj.setVisible(false); textPool.push(t.obj); texts.splice(i, 1); }
      }
      perfRec.lap('flashes');
      metal.update(time, delta);
      perfRec.lap('metal');
    }
  }

  // What is drawn fresh every frame on `ropes` (grapple tethers, hot rails, tracers, lances' arcs, katana cuts),
  // and the wreckage. A grapple's hook or anchor is tied back to its owner's core with a taut line.
  function drawLines(dt) {
    ropes.clear();
    arcLayer.clear();
    for (const d of drawn.values()) {
      const v = d.view, name = v.kind.name;
      const color = HOOK_ROPE[name];
      if (!color || !v.ready) continue;
      const core = client.views.get(client.mechs.get(v.owner)?.core);
      if (!core?.ready || cloak.hidden(v.owner)) continue;   // a rope would lead the eye to a cloaked mech
      const e = (hooked.size && hookAt(v)) || v;
      // The Harpoon's line is a heavier cable: a wider dark core and a thicker coloured strand.
      const heavy = name === 'harpoonHook';
      ropes.lineStyle(3 * cssPx(scene) + (heavy ? 2.5 : 1.5), 0x2a2f36, 1);
      ropes.lineBetween(core.x * PPM, core.y * PPM, e.x * PPM, e.y * PPM);
      ropes.lineStyle(heavy ? 1.8 : 1.2, color, heavy ? 0.95 : 0.85);
      ropes.lineBetween(core.x * PPM, core.y * PPM, e.x * PPM, e.y * PPM);
    }
    drawDebris(dt * stopK);
    // Railgun rails: heat from the charge (set by drawCharge), cooling off after a shot with a little smoke.
    if (hotRails.size) {
      const wvr = scene.cameras.main.worldView, mr = 4 * PPM;
      for (const [id, e] of hotRails) {
        const v = client.views.get(id), kind = v?.kind;
        if (!v?.ready || !kind?.leds?.rails) { hotRails.delete(id); continue; }
        if (e.f < lampFrame - 1) e.h -= dt * 0.42;   // no longer charging: cooling
        if (e.h <= 0.02) { hotRails.delete(id); continue; }
        const X = v.x * PPM, Y = v.y * PPM;
        if (X < wvr.x - mr || X > wvr.right + mr || Y < wvr.y - mr || Y > wvr.bottom + mr) continue;
        if (v.mechPid && cloak.hidden(v.mechPid)) continue;   // cooling on a cloaked mech: unseen
        const world = gunWorld(v, kind), cooling = e.f < lampFrame - 1;
        for (const [rx, ry, hw, hh] of kind.leds.rails) {
          const SEG = 4;
          for (let s = 0; s < SEG; s++) {
            const x0 = rx - hw + (2 * hw * s) / SEG, x1 = rx - hw + (2 * hw * (s + 1)) / SEG, h = Math.min(1, e.h * (1.15 - 0.3 * s / (SEG - 1)));
            world(x0, ry - hh, QUAD[0]); world(x1, ry - hh, QUAD[1]); world(x1, ry + hh, QUAD[2]); world(x0, ry + hh, QUAD[3]);
            ropes.fillStyle(heatColor(h), Math.min(0.95, 0.18 + 0.8 * h)).fillPoints(QUAD, true);
          }
          if (e.h > 0.55) {   // the hot line along the middle of the rail
            const a = world(rx - hw, ry), b = world(rx + hw, ry);
            ropes.lineStyle(Math.max(1, hh * 0.9 * PPM * (v.scale || 1)), heatColor(Math.min(1, e.h + 0.15)), (e.h - 0.5) * 1.6).lineBetween(a.x, a.y, b.x, b.y);
          }
          if (cooling && e.h > 0.25 && Math.random() < dt * 7 * e.h * smokeQ) {
            const p = world(rx - hw + Math.random() * 2 * hw, ry);
            RAIL_SMOKE.a = 0.28 * e.h + 0.08;
            puff(p.x / PPM, p.y / PPM, 1, 0, -1, RAIL_SMOKE);
          }
        }
      }
    }
    const wvA = scene.cameras.main.worldView;
    // Where an atomizer blast lands: a few arcs crackling out from it for a moment (the blast itself is particles).
    for (let i = arcs.length - 1; i >= 0; i--) {
      const o = arcs[i];
      o.life -= dt;
      if (o.life <= 0) { arcs.splice(i, 1); continue; }
      const k = 1 - o.life / o.max, x = o.x * PPM, y = o.y * PPM, R = o.r * PPM;
      for (let j = 0; j < 3; j++) {
        const a = Math.random() * TAU, L = R * (0.4 + 0.5 * Math.random()) * (0.5 + 0.5 * k);
        bolt(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, Math.max(1.2, R * 0.025), 1 - k, o.c1, o.c2);
      }
    }
    // Ball lightning: arcs flickering round each ball as it flies, and its side bolts to what it zaps.
    for (const d of drawn.values()) {
      const v = d.view, ck = v.kind.crackle;
      if (!ck || !v.ready || v.hidden) continue;
      const x = v.x * PPM, y = v.y * PPM, R = ck.r * (v.scale || 1) * PPM;
      if (x < wvA.x - R || x > wvA.right + R || y < wvA.y - R || y > wvA.bottom + R) continue;
      for (let j = 0; j < (ck.n || 3); j++) {
        const a = Math.random() * TAU, L = R * (0.45 + 0.55 * Math.random());
        bolt(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, Math.max(1, R * 0.03), 0.9, ck.color, 0xeaf6ff);
      }
    }
    // Energized Edge (a blade mod): the cutting edge runs with a live blue charge, a flickering glow along it and
    // small arcs jumping off it, on every blade of a weapon the mod is fitted to. (Each hit's blast is its own event.)
    for (const d of drawn.values()) {
      const v = d.view;
      if (!v.kind.cleave || !v.ready || v.hidden) continue;
      if (d.edge === undefined) d.edge = energizedEdge(v);
      const e = d.edge;
      if (!e) continue;
      const k = v.scale || 1, ca = Math.cos(v.a), sa = Math.sin(v.a);
      const at = (lx, ly) => ({ x: (v.x + (ca * lx - sa * ly) * k) * PPM, y: (v.y + (sa * lx + ca * ly) * k) * PPM });
      const A = at(e.x0, 0), B = at(e.x1, 0);
      if (Math.max(A.x, B.x) < wvA.x - 40 || Math.min(A.x, B.x) > wvA.right + 40 || Math.max(A.y, B.y) < wvA.y - 40 || Math.min(A.y, B.y) > wvA.bottom + 40) continue;
      const fl = 0.75 + 0.25 * Math.random(), w = e.w * k * PPM;
      ropes.lineStyle(w * 3.2, 0x2f7bff, 0.16 * fl).lineBetween(A.x, A.y, B.x, B.y);
      ropes.lineStyle(w * 1.5, 0x5aa8ff, 0.32 * fl).lineBetween(A.x, A.y, B.x, B.y);
      ropes.lineStyle(Math.max(1, w * 0.35), 0xeaf6ff, 0.75 * fl).lineBetween(A.x, A.y, B.x, B.y);
      if (Math.random() < 0.55) {
        const t = Math.random(), side = Math.random() < 0.5 ? -1 : 1, lx = e.x0 + (e.x1 - e.x0) * t, L = (0.25 + Math.random() * 0.35);
        const P = at(lx, side * e.w), Q = at(lx + (Math.random() - 0.5) * 0.4, side * (e.w + L));
        bolt(P.x, P.y, Q.x, Q.y, Math.max(1, 0.025 * PPM), 0.85, 0x3a8bff, 0xeaf6ff);
      }
    }
    for (let i = zaps.length - 1; i >= 0; i--) {
      const z = zaps[i];
      z.life -= dt;
      if (z.life <= 0) { zaps.splice(i, 1); continue; }
      const k = z.life / z.max;
      bolt(z.x1 * PPM, z.y1 * PPM, z.x2 * PPM, z.y2 * PPM, Math.max(1.2, 0.05 * PPM), k, 0x3a8bff, 0xeaf6ff);
    }
    // Tracers: every round trails a streak of light as long as its last few hundredths of a second of flight.
    const wv = scene.cameras.main.worldView, margin = 6 * PPM;
    let trailBudget = Math.round(10 * smokeQ);   // vapour puffs this frame
    for (const d of drawn.values()) {
      const v = d.view, tr = v.kind.tracer;
      if (!tr) continue;
      if (!v.ready || v.hidden) { d.tail = null; continue; }
      const x = v.x * PPM, y = v.y * PPM;
      if (x < wv.x - margin || x > wv.right + margin || y < wv.y - margin || y > wv.bottom + margin) { d.tail = null; continue; }   // off screen
      if (!d.tail) { d.tail = { x, y }; continue; }
      const t = d.tail, keep = Math.exp(-dt / tr.t);
      t.x = x + (t.x - x) * keep; t.y = y + (t.y - y) * keep;
      const len = Math.hypot(t.x - x, t.y - y), max = 5 * (v.scale || 1) * PPM;
      if (len > max) { t.x = x + (t.x - x) * max / len; t.y = y + (t.y - y) * max / len; }
      if (len < 2) continue;
      const w = tr.w * (v.scale || 1) * PPM, mx = (x + t.x) / 2, my = (y + t.y) / 2;   // a bigger mech's round, a wider streak
      ropes.lineStyle(w * 1.8, tr.color, tr.alpha ?? 0.3).lineBetween(t.x, t.y, x, y);
      ropes.lineStyle(Math.max(1.5, w * 0.7), tr.core ?? 0xffffff, tr.coreAlpha ?? 0.9).lineBetween(mx, my, x, y);
      // A slug leaves a brief grey vapour trail that spreads and is gone.
      if (tr.smoke && trailBudget > 0) {
        trailBudget--;
        puff(v.x - (v.x - t.x / PPM) * 0.5, v.y - (v.y - t.y / PPM) * 0.5, 1, 0, -1, VAPOUR);
      }
    }
    // Trails: a weaving shot (the Sine Wave's orb, kind.trail) lays a ribbon along the last `t` seconds of where it
    // was drawn, a coloured sheath round a bright core, both thinning and fading to nothing at the tail, so its path
    // shows as the curve it is (a tracer's single straight streak would cut across the weave).
    for (const d of drawn.values()) {
      const v = d.view, tr = v.kind.trail;
      if (!tr) continue;
      if (!v.ready || v.hidden) { d.trail = null; continue; }
      const pts = d.trail || (d.trail = []);   // [x px, y px, seconds since]
      for (const p of pts) p[2] += dt;
      pts.push([v.x * PPM, v.y * PPM, 0]);
      while (pts.length > 2 && pts[0][2] > tr.t) pts.shift();
      const x = v.x * PPM, y = v.y * PPM;
      if (x < wv.x - margin || x > wv.right + margin || y < wv.y - margin || y > wv.bottom + margin) continue;   // off screen
      const w = tr.w * (v.scale || 1) * PPM;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], k = 1 - b[2] / tr.t;
        if (k <= 0) continue;
        ropes.lineStyle(1 + w * 2 * k, tr.color, 0.35 * k).lineBetween(a[0], a[1], b[0], b[1]);
        ropes.lineStyle(Math.max(1, w * 0.6 * k), tr.core ?? 0xffffff, 0.85 * k).lineBetween(a[0], a[1], b[0], b[1]);
      }
    }
    // Pulse lances: soft bars of light laid end to end, a coloured sheath round a white core, thinning and fading
    // in a quarter of a second. The atomizer's is thinner and brighter and gone sooner, with arcs crawling on it.
    for (let i = lances.length - 1; i >= 0; i--) {
      const l = lances[i];
      l.life -= dt;
      if (l.life <= 0) { for (const b of l.bars) fx.dropBar(b); lances.splice(i, 1); continue; }
      const k = l.life / l.max, f = k ** 1.5, w = l.w * PPM;
      const X1 = l.x1 * PPM, Y1 = l.y1 * PPM, X2 = l.x2 * PPM, Y2 = l.y2 * PPM;
      fx.placeBar(l.bars[0], X1, Y1, X2, Y2, w * (l.atom ? 2.4 : 2.8) * (0.6 + 0.4 * k), 0x7a4bff, (l.atom ? 0.45 : 0.35) * f);
      fx.placeBar(l.bars[1], X1, Y1, X2, Y2, w * (l.atom ? 1 : 1.3) * (0.5 + 0.5 * k), 0xb49bff, 0.8 * f);
      fx.placeBar(l.bars[2], X1, Y1, X2, Y2, Math.max(2.5, w * 0.5 * k), 0xffffff, f);
      if (l.atom && k > 0.3) for (let j = 0; j < 2; j++) {
        const t0 = Math.random(), t1 = Math.min(1, t0 + 0.03 + Math.random() * 0.05);
        bolt(X1 + (X2 - X1) * t0, Y1 + (Y2 - Y1) * t0, X1 + (X2 - X1) * t1, Y1 + (Y2 - Y1) * t1, Math.max(1, w * 0.12), k);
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
        // The blade's own cut, near-instant: the edge goes round in SLASH_SWEEP seconds, thick at its leading edge and
        // tapering to nothing behind it (so the whole circle shows once it has closed), then the circle lingers,
        // thinning and fading. White-hot core inside a coloured rim.
        // (The trail keeps pace with the blade itself: sl.sweep seconds through sl.turn radians, from each end of a
        // double blade.)
        // Its head is where the blade is drawn, not where a clock says it should be: mechs are drawn a little behind
        // the sim, and a trail running ahead of its blade reads as two things. So the trail is how far the drawn blade
        // has turned since the cut began (never going back), about the blade's own pin; without the blade in view it
        // falls back on the clock. Once round (or overdue) it is done, and lingers for sl.tail seconds.
        const e = sl.age = (sl.age || 0) + dt, TAU = Math.PI * 2;
        if (!sl.done) {
          let bv = null;
          for (const d of drawn.values()) if (d.mirror && d.view.mechPid === sl.pid && d.view.ready) { bv = d.view; break; }
          if (bv) {
            const t = ((((bv.a - sl.a) * sl.f) % TAU) + TAU) % TAU, cur = sl.prog * sl.turn;
            if (t > cur && t - cur < 2.2) sl.prog = Math.min(1, t / sl.turn);
            sl.x = bv.x; sl.y = bv.y;
          } else sl.prog = Math.min(1, e / sl.sweep);
          if (sl.prog >= 0.96 || e > sl.sweep + 0.3) { sl.done = true; sl.prog = 1; sl.life = sl.tail; }
        }
        const sw = sl.prog, fade = sl.done ? Math.pow(Math.max(0, sl.life / sl.tail), 1.5) : 1;
        const half = sl.w * (sl.done ? 0.2 + 0.8 * fade : 1) * 0.5 * PPM, span = sw * sl.turn;
        const n = Math.max(6, Math.ceil(sw * 72)), cx = sl.x * PPM, cy = sl.y * PPM, R = sl.r * PPM;
        for (let end = 0; end < (sl.twin ? 2 : 1); end++) {
        const head = sl.a + end * Math.PI + sl.f * span;
        const band = (scale, color, alpha) => {
          ropes.fillStyle(color, alpha);
          let px0 = 0, py0 = 0, px1 = 0, py1 = 0;
          for (let j = 0; j <= n; j++) {
            const u = j / n, th = head - sl.f * span * (1 - u), hw = Math.max(0.4, half * scale * Math.pow(u, 1.6)) * (j === 0 ? 0 : 1);
            const c = Math.cos(th), s = Math.sin(th), ox = cx + c * (R + hw), oy = cy + s * (R + hw), ix = cx + c * (R - hw), iy = cy + s * (R - hw);
            if (j > 0) { ropes.fillTriangle(px0, py0, ox, oy, px1, py1); ropes.fillTriangle(px1, py1, ox, oy, ix, iy); }
            px0 = ox; py0 = oy; px1 = ix; py1 = iy;
          }
        };
        band(2.4, sl.color, 0.16 * fade);
        band(1, sl.color, 0.75 * fade);
        band(0.6, 0xe6f7ff, 0.9 * fade);
        band(0.3, 0xffffff, fade);
        if (fade > 0.3) {
          const hx = cx + Math.cos(head) * R, hy = cy + Math.sin(head) * R, q = sl.done ? (fade - 0.3) / 0.7 : 1;
          ropes.fillStyle(sl.color, 0.5 * q).fillCircle(hx, hy, half * 1.6);
          ropes.fillStyle(0xffffff, q).fillCircle(hx, hy, half * 0.8);
        }
        }
        // The flash at the centre where the cut began.
        if (e < 0.12) {
          const q = 1 - e / 0.12;
          ropes.fillStyle(sl.color, 0.35 * q).fillCircle(cx, cy, (0.5 + e * 9) * PPM);
          ropes.fillStyle(0xffffff, 0.9 * q).fillCircle(cx, cy, (0.22 + e * 4) * PPM);
        }
      } else {
        // Flash Cut: a streak from where the mech was to where it landed, wide and white at the landing and
        // tapering to a point behind it, and an X-shaped cut across the target.
        const e = sl.max - sl.life, X1 = sl.x1 * PPM, Y1 = sl.y1 * PPM, X2 = sl.x2 * PPM, Y2 = sl.y2 * PPM;
        const ln = Math.hypot(X2 - X1, Y2 - Y1) || 1, nx = -(Y2 - Y1) / ln, ny = (X2 - X1) / ln, fast = Math.min(1, e / 0.04);
        const bx = X1 + (X2 - X1) * (1 - fast), by = Y1 + (Y2 - Y1) * (1 - fast);   // the tail has not come out of the start yet
        const wedge = (w, color, alpha) => {
          const hx = X2 + nx * w, hy = Y2 + ny * w, lx = X2 - nx * w, ly = Y2 - ny * w;
          ropes.fillStyle(color, alpha).fillTriangle(bx, by, hx, hy, lx, ly);
        };
        const wk = Math.max(0.05, k * k);
        wedge(0.5 * PPM * wk, sl.color, 0.3 * k);
        wedge(0.26 * PPM * wk, sl.color, 0.7 * k);
        wedge(0.12 * PPM * wk, 0xffffff, k);
        let dx = sl.tx - sl.x2, dy = sl.ty - sl.y2;
        const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
        const L = 1.7 * PPM * Math.min(1, 0.4 + e * 14), tx = sl.tx * PPM, ty = sl.ty * PPM, px = -dy * sl.f, py = dx * sl.f;
        const cut = (ax, ay, bx2, by2) => {
          ropes.lineStyle(0.34 * PPM * k, sl.color, 0.45 * k).lineBetween(ax, ay, bx2, by2);
          ropes.lineStyle(Math.max(1.5, 0.1 * PPM * k), 0xffffff, k).lineBetween(ax, ay, bx2, by2);
        };
        cut(tx - px * L - dx * 0.35 * PPM, ty - py * L - dy * 0.35 * PPM, tx + px * L + dx * 0.35 * PPM, ty + py * L + dy * 0.35 * PPM);
        if (e < 0.1) ropes.fillStyle(0xffffff, 0.9 * (1 - e / 0.1)).fillCircle(tx, ty, (0.4 + e * 10) * PPM);
      }
    }
    // Sparks and streaks thrown off the cuts.
    for (let i = cutSparks.length - 1; i >= 0; i--) {
      const s = cutSparks[i];
      if (s.wait > 0) { s.wait -= dt; continue; }
      s.life -= dt;
      if (s.life <= 0) { cutSparks.splice(i, 1); continue; }
      const q = s.life / s.max, drag = Math.exp(-3.5 * dt);
      s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= drag; s.vy *= drag;
      const sp = Math.hypot(s.vx, s.vy) || 1, L = Math.min(s.len, sp * 0.05) * PPM, ux = s.vx / sp, uy = s.vy / sp;
      ropes.lineStyle(Math.max(1.5, 0.07 * PPM * q), s.color, 0.8 * q).lineBetween((s.x * PPM) - ux * L, (s.y * PPM) - uy * L, s.x * PPM, s.y * PPM);
      ropes.lineStyle(Math.max(1, 0.03 * PPM), 0xffffff, q).lineBetween((s.x * PPM) - ux * L * 0.6, (s.y * PPM) - uy * L * 0.6, s.x * PPM, s.y * PPM);
    }
  }

  // The map's moving parts that have no body of their own: the belts' running surface (slats sliding along at the
  // belt's speed), its ambient particles, and steam bursts from the vents.
  let ambientAcc = null;
  let burners = [];   // the rows of fire in the map (ambient 'flame'): { x0, x1, y, n (jets along it) }, drawBurners
  // A vent's blast (the 'steam' event): the hard white jet at the heart of the column (fx.smoke), driving up out of
  // the grate through the slower billows (puffs.steam), and what it throws out along the floor as it starts.
  const STEAM_JET = { dir: -Math.PI / 2, spread: 0.14, v0: 20 * PPM, v1: 32 * PPM, life0: 0.3, life1: 0.55, s0: (0.14 * PPM) / FX_SIZE.puff, s1: (0.7 * PPM) / FX_SIZE.puff, a: 0.55, tint: 0xffffff, drag: 1.1, sj: 0.3 };
  const STEAM_SKIRT = { spread: 0.5, speed: 5, r: 0.14, r1: 0.7, life: 0.55, color: 0xe2e8ec, a: 0.38, lift: -0.6 };
  function drawMachinery(now, dt) {
    const wv = scene.cameras.main.worldView, m = 4 * PPM;
    const seen = (x0, x1, y) => x1 * PPM > wv.x - m && x0 * PPM < wv.right + m && y * PPM > wv.y - m && y * PPM < wv.bottom + m;
    const px = cssPx(scene);
    for (const b of belts) {
      if (!seen(b.x0, b.x1, b.y)) continue;
      const gap = 0.7, off = (((now / 1000) * b.speed) % gap + gap) % gap;
      ropes.lineStyle(Math.max(1.5 * px, 0.07 * PPM), 0x0e1012, 0.6);
      for (let x = b.x0 + off; x < b.x1; x += gap) ropes.lineBetween(x * PPM, (b.y + 0.06) * PPM, x * PPM, (b.y + b.d * 0.8) * PPM);
      ropes.lineStyle(1.2 * px, 0xffc040, 0.35).lineBetween(b.x0 * PPM, b.y * PPM, b.x1 * PPM, b.y * PPM);
    }
    if (flat) { bursts.length = 0; return; }   // (the belts' slats above are lines: they stay)
    const amb = client.map?.ambient || [], aq = smokeQ < 1 ? 0.6 : 1;   // low quality: six in ten of the atmosphere
    ambientAcc ??= amb.map(() => 0);
    for (let i = 0; i < amb.length; i++) {
      const a = amb[i];
      if (!seen(a.x0, a.x1, a.y)) { ambientAcc[i] = 0; continue; }
      ambientAcc[i] += a.rate * aq * dt;
      const em = puffs[a.kind];
      while (ambientAcc[i] >= 1 && em) { ambientAcc[i]--; em.emitParticleAt((a.x0 + Math.random() * (a.x1 - a.x0)) * PPM, a.y * PPM, 1); }
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt;
      if (b.life <= 0) { bursts.splice(i, 1); continue; }
      // Only a column that is in view (it stands b.h metres over its vent) is made at all.
      const X = b.x * PPM, Y = b.y * PPM;
      if (X < wv.x - m || X > wv.right + m || Y < wv.y - m || Y - b.h * PPM > wv.bottom + m) { b.acc = b.jet = 0; continue; }
      b.acc += 70 * aq * dt;
      while (b.acc >= 1) { b.acc--; puffs.steam.emitParticleAt(X + (Math.random() - 0.5) * 1.6 * PPM, Y, 1); }
      b.jet += 30 * aq * dt;
      while (b.jet >= 1) { b.jet--; fx.spray(fx.smoke, X + (Math.random() - 0.5) * 0.9 * PPM, Y, 1, STEAM_JET); }
    }
  }

  // The fire in the map's burners (an incinerator's row: map.ambient 'flame'): a line of jets standing along each,
  // every one flickering and swaying on its own beat, a hot core in an orange sheath. Pooled images (fx.img), laid
  // each frame the row is in view, behind the mechs; the ambient flame blobs and embers rise out of them.
  const BURNER_H = 1.9;   // m: a jet at its tallest
  function drawBurners(now) {
    if (flat || !burners.length) return;
    const wv = scene.cameras.main.worldView, m = 3 * PPM, t = now / 1000, D = DEPTH.prop + 1, low = smokeQ < 1;
    for (const b of burners) {
      const Y = b.y * PPM;
      if (b.x1 * PPM < wv.x - m || b.x0 * PPM > wv.right + m || Y < wv.y - m || Y - BURNER_H * PPM > wv.bottom + m) continue;
      const step = (b.x1 - b.x0) / b.n, W = step * 1.7 * PPM;
      for (let i = 0; i < b.n; i++) {
        const X = (b.x0 + (i + 0.5) * step) * PPM, ph = i * 2.4 + b.x0;
        const f = 0.7 + 0.2 * Math.sin(t * 13 + ph) + 0.1 * Math.sin(t * 31 + ph * 1.7), rot = -Math.PI / 2 + 0.14 * Math.sin(t * 4.3 + ph);
        const L = BURNER_H * f * PPM;
        fx.place(fx.img(FX_TEX.flame, D), X, Y, rot, L / FX_SIZE.flameW, W / FX_SIZE.flameH, 0xff5210, 0.7, 0.03, 0.5);
        fx.place(fx.img(FX_TEX.flame, D), X, Y, rot, (L * 0.62) / FX_SIZE.flameW, (W * 0.55) / FX_SIZE.flameH, 0xffa838, 0.8, 0.03, 0.5);
        if (!low) fx.place(fx.img(FX_TEX.flame, D), X, Y, rot, (L * 0.3) / FX_SIZE.flameW, (W * 0.3) / FX_SIZE.flameH, 0xfff0c0, 0.85, 0.03, 0.5);
      }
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
      let hit = beamHit(client.sim, mech, v.a, { range: SCOPE_RANGE }, core);   // from where the laser is drawn
      // The laser runs on through a cloaked mech as if it were not there (it would otherwise stop on thin air).
      if (hit?.ent.mech && cloak.hidden(hit.ent.mech.pid)) {
        hit = client.sim.raycast(core.x, core.y, core.x + dx * SCOPE_RANGE, core.y + dy * SCOPE_RANGE,
          (ent) => ent.isGround || (ent.mech !== mech && ent.kind.cat !== 'proj' && !ent.kind.noProj && !(ent.mech && cloak.hidden(ent.mech.pid))));
      }
      const len = Math.max(mz, hit ? hit.fraction * SCOPE_RANGE : SCOPE_RANGE);
      scopes.push({ x0: core.x, y0: core.y, dx, dy, mz, len, bore: boreHalf(p.meta) * (v.scale || 1), hit: !!hit, mech: !!hit && !hit.ent.isGround && !!hit.ent.mech });
    }
  }

  function drawScopes(now) {
    const px = cssPx(scene);
    for (const s of scopes) {
      const x0 = (s.x0 + s.dx * s.mz) * PPM, y0 = (s.y0 + s.dy * s.mz) * PPM, x1 = (s.x0 + s.dx * s.len) * PPM, y1 = (s.y0 + s.dy * s.len) * PPM;
      const color = s.mech ? 0xff3030 : 0xff5a4a, a = scopeK;
      // A band as wide as the barrel's bore (never thinner than the old glow), its edges drawn, the beam down its middle.
      const bw = Math.max(s.bore * PPM, 2.5 * px), ex = -s.dy * bw, ey = s.dx * bw;
      ropes.fillStyle(color, 0.14 * a).fillPoints([{ x: x0 + ex, y: y0 + ey }, { x: x1 + ex, y: y1 + ey }, { x: x1 - ex, y: y1 - ey }, { x: x0 - ex, y: y0 - ey }], true);
      ropes.lineStyle(1 * px, color, 0.6 * a).lineBetween(x0 + ex, y0 + ey, x1 + ex, y1 + ey).lineBetween(x0 - ex, y0 - ey, x1 - ex, y1 - ey);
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

  // ---- charge indicators and small lights ------------------------------------------------------------------
  // A pool of small lights for what the weapons do (charging segments, beams): lamp(key, ...) creates one on first use,
  // moves it each frame it is asked for, and drops it the first frame it is not. At most LAMP_LIT of them cast light on
  // the metal (the renderer's budget is shared with the map's lamps and the flashes); the rest are halo only. All tight:
  // a short reach, so they catch the metal beside them and do not wash the arena.
  const lampPool = new Map();      // key -> { glow, seen, lit }
  const chargeSince = new Map();   // gun view id -> { t0, f }: when we first saw a (remote) gun charging
  const armSeen = new Map();       // gun view id -> { c, armed, full }: a ball gun's last charge and when it passed its marks
  let lampFrame = 0, motesDrawn = 0, ownBallCharge = 0;
  const LAMP_MAX = 10, LAMP_LIT = 4;
  // What the lamps are made with (lamp() reads these only when it makes one), kept rather than built every frame.
  const LAMP_CHARGE = { radius: 0.3, reach: 1.75, halo: 0.22 }, LAMP_RING = { radius: 0.45, reach: 2.4, halo: 0.35 };
  const LAMP_BEAM = { radius: 0.4, reach: 2.2, halo: 0.35 }, LAMP_BEAM_HIT = { radius: 0.6, reach: 3.2, halo: 0.7 };
  function onScreen(x, y, margin = 3 * PPM) {
    const wv = scene.cameras.main.worldView;
    return x > wv.x - margin && x < wv.right + margin && y > wv.y - margin && y < wv.bottom + margin;
  }
  // Events are sent for everything within earshot (client.js HEAR_RADIUS, 45 m), which is well past the edges of the
  // view (30 m tall). What an event draws is made only when it is on screen or near enough to come into it: puff(),
  // sparkSpray(), burst(), ring(), flash(), muzzleFlash(), fragment() and blast() each test for themselves, with
  // this margin (px) for what flies; a kill's (keyed) reaches further, since its pieces and its pall last.
  const fxFar = (m = 9) => (keyFx ? m + 13 : m) * PPM;
  const isGround = (e) => !!e.isGround;
  function lamp(key, color, x, y, intensity, { radius = 0.4, reach = 1.7, halo = 0.3 } = {}) {
    if (flat) return;
    let l = lampPool.get(key);
    if (!l) {
      if (lampPool.size >= LAMP_MAX) return;
      let lit = 0; for (const o of lampPool.values()) if (o.lit) lit++;
      const cast = lit < (smokeQ < 1 ? 2 : LAMP_LIT);
      l = { glow: takeGlow(color, radius, { light: cast, intensity, lightRadius: reach, halo }), seen: true, lit: cast };
      lampPool.set(key, l);
    }
    l.seen = true;
    l.glow.setColor(color).setIntensity(intensity).setPosition(x, y);
  }
  function sweepLamps() {
    for (const [k, l] of lampPool) if (!l.seen) { dropGlow(l.glow); lampPool.delete(k); }
    lampFrame++;
    for (const [k, c] of chargeSince) if (c.f !== lampFrame - 1 && c.f !== lampFrame) chargeSince.delete(k);
    for (const [k, a] of armSeen) if (a.f !== lampFrame - 1 && a.f !== lampFrame) armSeen.delete(k);
  }
  // Weapon colour of a charging gun's indicator: its pilot's light colour (shared/cosmetics.js 'lights') or its own.
  const chargeColor = (kind, v) => lightsOf(v?.mechPid) ?? kind.leds.color ?? 0xb49bff;
  // What a player wears beyond the player list's own fields (shared/cosmetics.js parseWear), read once per wear string.
  const wearCache = new Map();
  function wearOf(pid) {
    const w = client.players.get(pid)?.wear;
    if (!w) return NO_WEAR;
    let o = wearCache.get(w);
    if (!o) { o = parseWear(w); wearCache.set(w, o); }
    return o;
  }
  const lightsOf = (pid) => { const lw = wearOf(pid).lights; return lw ? lightsColor(lw, client.players.get(pid)?.color) : null; };
  // A gun's own frame to the screen: (x along the barrel, y across it) in metres, turned, scaled and mirrored like the gun's shapes.
  function gunWorld(v, kind) {
    const ca = Math.cos(v.a), sa = Math.sin(v.a), k = v.scale || 1;
    // Dual guns: the kind is shifted off the aim line (kinds.js dualKinds): A one way, B mirrored.
    const dual = kind.name.endsWith('A') ? -1 : kind.name.endsWith('B') ? 1 : 0;
    // `out`: a point to write into (the frame's scratch quad), rather than a new one for every corner of every window.
    return (lx, ly, out) => {
      const y = dual ? (dual < 0 ? ly - DUAL_OFFSET : DUAL_OFFSET - ly) * k : ly * k, x = lx * k;
      const X = (v.x + x * ca - y * sa) * PPM, Y = (v.y + x * sa + y * ca) * PPM;
      if (out) { out.x = X; out.y = Y; return out; }
      return { x: X, y: Y };
    };
  }
  // The four corners of a window or rail segment (centre lx, ly, half-sizes hw x sx, hh x sy, the gun's frame) in the
  // world: one scratch quad, good until the next call (Graphics.fillPoints and strokePoints copy the numbers out).
  const QUAD = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
  function cellQuad(world, lx, ly, hw, hh, sx, sy) {
    world(lx - hw * sx, ly - hh * sy, QUAD[0]); world(lx + hw * sx, ly - hh * sy, QUAD[1]);
    world(lx + hw * sx, ly + hh * sy, QUAD[2]); world(lx - hw * sx, ly + hh * sy, QUAD[3]);
    return QUAD;
  }
  // Hot metal, 0..1: black-red, dull red, orange, yellow-orange, white-hot.
  const HEAT = [[0, 0x2a0a06], [0.3, 0x7a1a0a], [0.6, 0xd8480e], [0.85, 0xff9a38], [1, 0xfff1d6]];
  function heatColor(h) {
    h = Math.max(0, Math.min(1, h));
    let i = 1; while (i < HEAT.length - 1 && h > HEAT[i][0]) i++;
    const [h0, c0] = HEAT[i - 1], [h1, c1] = HEAT[i], t = (h - h0) / (h1 - h0 || 1), ch = (s) => Math.round(((c0 >> s) & 255) + (((c1 >> s) & 255) - ((c0 >> s) & 255)) * t);
    return (ch(16) << 16) | (ch(8) << 8) | ch(0);
  }

  // A charging gun: a row of small windows set into its receiver (kind.leds.cells, in the gun's own frame, which turns,
  // scales and mirrors with it like its shapes), lighting one after another as the charge rises: all of them
  // pulsing at full. One tight light sits on the lit ones. Beyond that only a little at the muzzle: motes drawn in
  // (faster and denser with charge) and, nearly full, small arcs. `c` for your own gun is its real charge; for another
  // player's it is estimated from how long its CHARGE flag has been up (their charge is not sent), over kind.leds.secs.
  function drawCharge(id, v, kind, core, mech, now, charging = true) {
    if (!charging && !onScreen(v.x * PPM, v.y * PPM)) return;   // dark windows out of sight: nothing to keep either
    const L = kind.leds, part = mech?.parts.find((p) => p.ent?.id === id);
    let c;
    if (!charging) c = 0;
    else if (mech === client.mech && part?.charge) c = part.charge();
    else {
      let cs = chargeSince.get(id);
      if (!cs) chargeSince.set(id, cs = { t0: now, f: lampFrame, pace: part?.ledPace?.() ?? 1 });   // (a mod may charge it faster)
      cs.f = lampFrame;
      const t = (now - cs.t0) / 1000 / L.secs * cs.pace;
      c = L.loop ? t % 1 : Math.min(1, t);
    }
    c = Math.max(0, Math.min(1, c));
    const k = v.scale || 1, n = L.cells.length, world = gunWorld(v, kind);
    if (!onScreen(v.x * PPM, v.y * PPM)) return;
    if (L.heat) {
      // Hardware, not energy: the rails heat up (drawn with hotRails) and a row of small amber lamps counts the charge.
      if (charging) {
        let e = hotRails.get(id);
        if (!e) hotRails.set(id, e = { h: 0, f: lampFrame });
        e.f = lampFrame; e.h = Math.max(e.h, c);
      }
      const full = c > 0.995;
      for (let i = 0; i < n; i++) {
        const [lx, ly, hw, hh] = L.cells[i], fill = Math.max(0, Math.min(1, c * n - i));
        ropes.fillStyle(0x0a0908, 0.85).fillPoints(cellQuad(world, lx, ly, hw, hh, 1.1, 1.15), true);
        const own = lightsOf(v.mechPid);   // lamps in the pilot's light colour, when they wear one; else hot amber
        if (fill < 0.02) { ropes.fillStyle(own != null ? mixRGB(own, 0x000000, 0.6) : 0x7a3814, 0.75).fillPoints(cellQuad(world, lx, ly, hw, hh, 1, 1), true); continue; }   // an unlit lamp
        ropes.fillStyle(own != null ? own : heatColor(0.35 + 0.5 * fill), full ? 1 : 0.55 + 0.45 * fill).fillPoints(cellQuad(world, lx, ly, hw, hh, 1, 1), true);
      }
      return;
    }
    const full = c > 0.995, pulse = full ? 0.85 + 0.15 * Math.sin(now / 110) : 1;
    // A ball gun (L.arm: the least charge that throws): short of it the windows burn dim, cold and unsteady; the moment
    // it is reached they snap bright and a ring kicks out from the muzzle; full, another, brighter ring.
    const arm = L.arm ?? 0, cold = charging && arm > 0 && c < arm;
    let ring = null;
    if (arm > 0 && charging) {
      let a = armSeen.get(id);
      if (!a) armSeen.set(id, a = { c, armed: c >= arm ? -1e9 : 0, full: full ? -1e9 : 0 });
      a.f = lampFrame;
      if (c >= arm && a.c < arm) a.armed = now;
      if (full && a.c <= 0.995) a.full = now;
      if (c < arm) a.armed = a.full = 0;
      a.c = c;
      const ta = now - a.armed, tf = now - a.full;
      if (a.full && tf < 320) ring = { t: tf / 320, big: 1 };
      else if (a.armed && ta < 260) ring = { t: ta / 260, big: 0 };
    }
    const base = chargeColor(kind, v), col = cold ? mixRGB(base, 0x6a6f80, 0.55) : base;
    let sum = 0, cx = 0, cy = 0;
    for (let i = 0; i < n; i++) {
      const [lx, ly, hw, hh] = L.cells[i], fill = Math.max(0, Math.min(1, c * n - i)) * pulse * (cold ? 0.55 : 1);
      const flick = fill > 0 && !full ? (cold ? 0.55 + 0.45 * Math.random() : 0.92 + 0.08 * Math.random()) : 1;
      ropes.fillStyle(0x07050d, 0.8).fillPoints(cellQuad(world, lx, ly, hw, hh, 1.1, 1.15), true);          // the window, dark when unlit
      if (fill < 0.02) { ropes.fillStyle(base, 0.22).fillPoints(cellQuad(world, lx, ly, hw, hh, 1, 1), true).lineStyle(1, base, 0.5).strokePoints(cellQuad(world, lx, ly, hw, hh, 1, 1), true); continue; }   // unlit glass
      ropes.fillStyle(col, Math.min(1, 0.3 + 0.7 * fill) * flick).fillPoints(cellQuad(world, lx, ly, hw, hh, 1, 1), true);
      if (!cold) ropes.fillStyle(0xffffff, Math.min(1, fill * fill * 0.95) * flick).fillPoints(cellQuad(world, lx, ly, hw, hh, 0.6, 0.55), true);   // the hot middle
      const w = world(lx, ly); sum += fill; cx += w.x * fill; cy += w.y * fill;
    }
    if (sum > 0.02) lamp('ch' + id, col, cx / sum, cy / sum, Math.min(1.25, 0.3 + 0.9 * (sum / n) * pulse) * (full ? 1 : 0.92 + 0.08 * Math.random()), LAMP_CHARGE);
    if (ring) {
      const m = world(L.muzzle, 0), e = 1 - (1 - ring.t) ** 2, R0 = (ring.big ? 1.6 : 1.1) * k * PPM;
      ropes.lineStyle(Math.max(1, (ring.big ? 0.09 : 0.06) * PPM * (1 - ring.t)), base, 0.9 * (1 - ring.t)).strokeCircle(m.x, m.y, R0 * (0.25 + e));
      ropes.lineStyle(Math.max(1, 0.03 * PPM * (1 - ring.t)), 0xffffff, 0.8 * (1 - ring.t)).strokeCircle(m.x, m.y, R0 * (0.2 + 0.85 * e));
      lamp('ring' + id, base, m.x, m.y, (ring.big ? 1.6 : 1.1) * (1 - ring.t), LAMP_RING);
    }
    // The muzzle: motes falling in, small arcs near full.
    if (c < 0.04 || motesDrawn >= 6) return;
    motesDrawn++;
    const m = world(L.muzzle, 0), q = smokeQ < 1 ? 0.5 : 1, cnt = Math.round((2 + 6 * c) * q), R = 0.75 * k * PPM, rate = 600 - 330 * c;
    for (let i = 0; i < cnt; i++) {
      // Soft points of light (the ember texture, pooled: fx.img), not flat dots.
      const ph = ((now / rate) + i / cnt + (i * 0.37 % 1)) % 1, ang = i * 2.399 + 0.6, r = R * (1 - ph) * (0.6 + 0.4 * ((i * 7) % 3) / 2);
      const sc = ((0.022 + 0.025 * ph) * 2.6 * PPM * Math.min(1.5, k)) / FX_SIZE.ember;
      fx.place(fx.img(FX_TEX.ember), m.x + Math.cos(ang) * r, m.y + Math.sin(ang) * r, 0, sc, sc, i % 3 ? col : 0xffffff, Math.min(1, ph * 1.4) * 0.9);
    }
    if (c > Math.max(0.7, arm) && Math.random() < 0.55 * c) {
      const ang = Math.random() * Math.PI * 2, r = (0.18 + 0.3 * Math.random()) * k * PPM;
      bolt(m.x, m.y, m.x + Math.cos(ang) * r, m.y + Math.sin(ang) * r, Math.max(1, 0.03 * PPM), 0.9, col, 0xffffff);
    }
  }

  // A cloud of `n` puffs of smoke or dust from a point (metres), thrown along (dx, dy): o = { spread (radians),
  // speed (m/s), r and r1 (radius at birth and at death, m), life (s), color, a (alpha), lift (m/s^2, negative
  // rises) }. Soft textured puffs (fx.smoke) that grow, slow and fade; the emitter's cap bounds them.
  const PUFF = { sj: 0.2, drag: 3, fin: 0, tint2: null };   // reused: one spec, rewritten per call
  const RAIL_SMOKE = { spread: 0.6, speed: 1.3, r: 0.05, r1: 0.26, life: 0.9, color: 0x8a8e92, a: 0.3, lift: -0.4 };   // off cooling rails
  const VAPOUR = { spread: TAU, speed: 0.5, r: 0.07, r1: 0.3, life: 0.36, color: 0xb4b8bc, a: 0.3 };                 // behind a slug
  function puff(x, y, n, dx, dy, o) {
    if (n < 1 || !onScreen(x * PPM, y * PPM, fxFar())) return;
    const sp = (o.speed ?? 4) * PPM, life = o.life ?? 0.6, P = FX_SIZE.puff;
    PUFF.dir = Math.atan2(dy, dx); PUFF.spread = o.spread ?? 1.2; PUFF.v0 = sp * 0.4; PUFF.v1 = sp * 1.2;
    PUFF.life0 = life * 0.7; PUFF.life1 = life * 1.2;
    PUFF.s0 = (o.r ?? 0.15) * PPM / P; PUFF.s1 = (o.r1 ?? 0.7) * PPM / P;
    PUFF.a = o.a ?? 0.4; PUFF.tint = o.color ?? 0x8a8e92; PUFF.lift = (o.lift ?? 0) * PPM; PUFF.jr = 0.1 * PPM;
    fx.spray(fx.smoke, x * PPM, y * PPM, n, PUFF);
  }
  // Hot metal sparks thrown from a point (metres) along (dx, dy), `spread` radians round it, v0..v1 m/s: textured
  // streaks (fx.sparks) that turn with their flight, white then orange then dull red, pulled down.
  const SPRAY = { sy: 0.4, drag: 1.4, len: 0.7 * PPM, life0: 0.15, life1: 0.45 };
  function sparkSpray(x, y, n, dx, dy, spread, v0, v1) {
    if (n < 1 || !onScreen(x * PPM, y * PPM, fxFar(12))) return;
    SPRAY.dir = Math.atan2(dy, dx); SPRAY.spread = spread; SPRAY.v0 = v0 * PPM; SPRAY.v1 = v1 * PPM;
    fx.spray(fx.sparks, x * PPM, y * PPM, n, SPRAY);
  }
  // The railgun letting go: a hard short muzzle blast. A flash, a ring and a cloud of smoke out of the barrel, sparks
  // thrown forward, and dust kicked up off the ground nearby. No beam: the slugs are drawn as bodies (tracer) with a
  // short vapour trail. The rails are left hot (hotRails) and smoke as they cool.
  const RAIL_CLOUD = { spread: 1.5, speed: 7, r: 0.2, r1: 0.9, life: 0.55, color: 0x6e6a64, a: 0.45 }, RAIL_JET = { spread: 0.5, speed: 12, r: 0.12, r1: 0.5, life: 0.4, color: 0xb4b0a8, a: 0.4 };
  const RAIL_DUST = { spread: 0.5, speed: 6, r: 0.15, r1: 0.8, life: 0.6, color: 0x9a8b74, a: 0.4 }, RAIL_HIT = { spread: 2, speed: 5, r: 0.15, r1: 0.6, life: 0.55, color: 0x55504a, a: 0.42 };
  function railShot(ev, dx, dy) {
    const q = smokeQ < 1 ? 0.5 : 1;
    flash(ev.x, ev.y, 0xffd9a0, 6, 3, 0.07);
    ring(ev.x, ev.y, 2.1, 0xcfc8bc, 0.15);
    puff(ev.x, ev.y, Math.round(8 * q), dx, dy, RAIL_CLOUD);
    puff(ev.x, ev.y, Math.round(4 * q), dx, dy, RAIL_JET);
    sparkSpray(ev.x, ev.y, Math.round(10 * q), dx, dy, 0.7, 14, 40);
    // Dust off the ground below the muzzle, thrown sideways by the blast.
    const g = onScreen(ev.x * PPM, ev.y * PPM, fxFar()) && client.sim.raycast(ev.x, ev.y, ev.x + dx * 1.5, ev.y + 5, isGround);
    if (g) {
      const gx = ev.x + dx * 1.5 * g.fraction, gy = ev.y + 5 * g.fraction;
      ring(gx, gy, 1.9, 0xb7a88c, 0.2);
      puff(gx, gy, Math.round(6 * q), 1, -0.1, RAIL_DUST);
      puff(gx, gy, Math.round(6 * q), -1, -0.1, RAIL_DUST);
    }
    // The rails left hot (the shooter's gun, found by its pid).
    for (const id of client.mechs.get(ev.pid)?.ids || []) {
      if (client.views.get(id)?.kind?.leds?.heat) { const e = hotRails.get(id); if (e) e.h = 1; else hotRails.set(id, { h: 1, f: -10 }); }
    }
  }
  // A slug's first impact: kinetic. On a mech: sparks and chips thrown the way it was going, a dust puff and a brief
  // flash where it dented. On the map: sparks and chips thrown back, a bigger puff. Whoever was hit feels it.
  function railImpact(ev, me) {
    const q = smokeQ < 1 ? 0.5 : 1, wall = !!ev.g, dx = ev.dx ?? 0, dy = ev.dy ?? -1;
    const bx = wall ? -dx : dx, by = wall ? -dy : dy;   // where the stuff goes: back off a wall, on through a mech
    flash(ev.x, ev.y, 0xffe2b8, 3, 1.8, 0.06);
    ring(ev.x, ev.y, 1.3, 0xcfc8bc, 0.13);
    sparkSpray(ev.x, ev.y, Math.round((wall ? 16 : 12) * q), bx, by, wall ? 1.6 : 0.8, 10, 38);
    if (wall) sparkSpray(ev.x, ev.y, Math.round(5 * q), dx, dy, 0.6, 6, 20);
    for (let i = 0, n = Math.round(6 * q); i < n; i++) {
      const a = Math.atan2(by, bx) + (Math.random() - 0.5) * (wall ? 1.8 : 1), sp = 6 + Math.random() * 16;
      fragment(FRAG_KEYS[i % 3], ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp - 2, 0.03 + Math.random() * 0.05, 0.4 + Math.random() * 0.5, 40);
    }
    RAIL_HIT.r1 = wall ? 0.9 : 0.6; RAIL_HIT.color = wall ? 0x8d8678 : 0x55504a;
    puff(ev.x, ev.y, Math.round((wall ? 6 : 4) * q), bx, by, RAIL_HIT);
    if (ev.to != null && ev.to === me) shake = Math.max(shake, 40);
  }

  // What each mech is doing, drawn on it: shield field, repair swarm, reloading, a charging pulse, a firing beam.
  // All of it comes from the mech's status flags (snapshot for others, prediction for yourself).
  // A trail (shared/cosmetics.js 'trail'): what a mech leaves behind it while it moves fast (a dash, a booster, a long
  // fall): puffs of exhaust, sparks, embers, laid every TRAIL_STEP metres of travel; or a streak of light in its colour
  // that follows its last TRAIL_ION_S seconds of path.
  const TRAIL_MIN = 7;            // m/s before anything is left behind
  const TRAIL_STEP = { 'trail-smoke': 0.35, 'trail-sparks': 0.3, 'trail-embers': 0.28, 'trail-afterglow': 0.28, 'trail-frost': 0.3 };
  const TRAIL_ION_S = 0.32;
  const TRAIL_SMOKE = { spread: 0.7, speed: 0.6, r: 0.16, r1: 0.75, life: 0.85, color: 0x221e1c, a: 0.42, lift: -0.3 };
  function trailFx(pid, m, core, style, now, dt) {
    const x0 = m.trX, y0 = m.trY;
    m.trX = core.x; m.trY = core.y;
    if (x0 == null || dt <= 0) return;
    const dx = core.x - x0, dy = core.y - y0, d = Math.hypot(dx, dy), fast = d / dt >= TRAIL_MIN && d < 6;   // (a jump of metres is a respawn)
    const color = client.players.get(pid)?.color ?? 0xffffff;
    if (style === 'trail-ion') {
      const pts = (m.ion ||= []);
      if (fast) pts.push({ x: core.x, y: core.y, t: now }); else if (d >= 6) pts.length = 0;
      while (pts.length && now - pts[0].t > TRAIL_ION_S * 1000) pts.shift();
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], k = 1 - (now - a.t) / (TRAIL_ION_S * 1000), w = (0.03 + 0.11 * k) * PPM * (core.scale || 1);
        if (Math.hypot(b.x - a.x, b.y - a.y) > 3) continue;
        ropes.lineStyle(w * 2.4, color, 0.22 * k).lineBetween(a.x * PPM, a.y * PPM, b.x * PPM, b.y * PPM);
        ropes.lineStyle(w, mixRGB(color, 0xffffff, 0.6), 0.85 * k).lineBetween(a.x * PPM, a.y * PPM, b.x * PPM, b.y * PPM);
      }
      return;
    }
    if (!fast || !onScreen(core.x * PPM, core.y * PPM)) return;
    const step = TRAIL_STEP[style] / Math.max(0.4, smokeQ), ux = dx / d, uy = dy / d;
    m.trAcc = (m.trAcc || 0) + d;
    while (m.trAcc >= step) {
      m.trAcc -= step;
      const back = m.trAcc / d, x = core.x - dx * back - ux * 0.35, y = core.y - dy * back - uy * 0.35;
      if (style === 'trail-smoke') puff(x, y, 1, -ux, -uy, TRAIL_SMOKE);
      else if (style === 'trail-sparks') sparkSpray(x, y, 2, -ux, -uy, 0.9, 2, 6);
      else if (style === 'trail-embers') burst(embers, x + (Math.random() - 0.5) * 0.3, y + (Math.random() - 0.5) * 0.3, 1, Math.random() < 0.5 ? 0xff6a20 : 0xffb040);
      else if (style === 'trail-afterglow') burst(embers, x + (Math.random() - 0.5) * 0.3, y + (Math.random() - 0.5) * 0.3, 1, Math.random() < 0.5 ? color : brighten(color));
      else if (style === 'trail-frost') burst(embers, x + (Math.random() - 0.5) * 0.4, y + (Math.random() - 0.5) * 0.4, 1, Math.random() < 0.5 ? 0xbfe8ff : 0xffffff);
    }
  }

  // Arc Strike kill marks (markFx): once the kill's own flash has passed, lightning in the killer's colour comes down
  // out of the dark onto the wreck (STRIKE_MS, re-forked every frame so it flickers), then arcs crackle over the wreck
  // and jump to the ground around it, flickering out over ARC_MS.
  const markArcs = [], STRIKE_MS = 300, ARC_MS = 1300;
  function drawArcs(now) {
    for (let i = markArcs.length - 1; i >= 0; i--) {
      const m = markArcs[i], age = now - m.t0;
      if (age < 0) continue;
      if (age > ARC_MS) { markArcs.splice(i, 1); continue; }
      const X = m.x * PPM, Y = m.y * PPM, w = Math.max(2, 0.07 * PPM);
      if (age < STRIKE_MS) {
        const k = 1 - age / STRIKE_MS;
        bolt(X + m.sx * PPM, Y - 11 * PPM, X, Y, w * 2.2, Math.min(1, 0.4 + k), m.kc, 0xffffff, arcLayer);
        if (Math.random() < 0.6) bolt(X + m.sx * PPM, Y - 11 * PPM, X + (Math.random() - 0.5) * 3 * PPM, Y - Math.random() * 2 * PPM, w, k, m.kc, 0xffffff, arcLayer);
      }
      const k = 1 - age / ARC_MS;
      if (Math.random() > 0.25 + 0.6 * k) continue;   // gaps that lengthen as it dies: a flicker, not a fade
      for (let j = 0; j < 4; j++) {
        // Long enough to reach out of the blast's glare.
        const a = Math.random() * TAU, r = (2.6 + Math.random() * 4) * PPM;
        bolt(X, Y, X + Math.cos(a) * r, Y + Math.sin(a) * r * 0.7, w, Math.min(1, 0.35 + k), m.kc, 0xffffff, arcLayer);
      }
    }
  }

  // Emotes (shared/cosmetics.js EMOTES): a tab over the pilot's name for EMOTE_MS, fading at the end; one per pilot.
  const bubbles = new Map();   // pid -> { img, key, t0 }
  const EMOTE_MS = 2600;
  let bubbleSeq = 0;
  function showEmote({ pid, id }) {
    const p = client.players.get(pid), text = EMOTES[id];
    if (!p || !text) return;
    { const cv = client.views.get(client.mechs.get(pid)?.core); if (cv?.ready) worldCue('emote', pid, cv.x, cv.y, 0.6); }
    const key = `emote|${++bubbleSeq}`;
    const place = (canvas) => {
      if (!scene) return;
      bubbles.get(pid)?.img.destroy();
      const old = bubbles.get(pid)?.key;
      if (old) scene.textures.remove(old);
      scene.textures.addCanvas(key, canvas);
      bubbles.set(pid, { img: scene.add.image(0, 0, key).setOrigin(0.5, 1).setDepth(DEPTH.label + 1), key, t0: performance.now(), k: id === 'emote-rank' ? 0.75 : 0.5 });
    };
    if (id === 'emote-rank') {
      const tier = p.rank == null ? 'unranked' : rankOf(p.rank).tier;
      drawRankEmote(text, rankBadgeURL(p.rank ?? null), RANK_COLORS[tier] || RANK_COLORS.unranked).then(place);
    } else place(drawEmote(text, p.color));
  }
  function drawBubbles(now) {
    const ls = (scene.game.__res || 1) / fitZoom();
    for (const [pid, b] of bubbles) {
      const age = now - b.t0, core = client.views.get(client.mechs.get(pid)?.core);
      if (age > EMOTE_MS || !core) { b.img.destroy(); scene.textures.remove(b.key); bubbles.delete(pid); continue; }
      const pop = Math.min(1, age / 120);
      // (Not over a cloaked mech: it would point it out.)
      b.img.setVisible(!!core.ready && !cloak.hidden(pid)).setPosition(core.x * PPM, (core.y - 1.32) * PPM - 26 * ls)
        .setScale(ls * b.k * (0.7 + 0.3 * pop)).setAlpha(Math.min(1, (EMOTE_MS - age) / 350));
    }
  }

  let stateT = 0;
  function drawStates(now, dt) {
    stateT += dt;
    const tickFx = stateT > 0.12;
    if (tickFx) stateT = 0;
    const px = cssPx(scene);
    drawScopes(now);
    if (markArcs.length) drawArcs(now);
    if (bubbles.size) drawBubbles(now);
    for (const l of lampPool.values()) l.seen = false;
    motesDrawn = 0;
    // The pooled effect images (render/fx.js img): laid fresh this frame by the modules and the charge motes.
    fx.frame();
    drawBurners(now);
    // Shield fields, nanobots, electromagnets, rocket boosters, dashes and braces: modfx.js, textured.
    modfx.draw(now, dt);
    ultra.draw(now, dt);
    fireSound();
    // Cloaked mechs: the shimmer where they are (cloakfx.js). Nothing below is drawn on one (or heard of it): its
    // trail, charge lights, reload arc, nitro flame.
    cloak.draw(ropes, now, dt, px);
    for (const [pid, m] of client.mechs) {
      const f = m.flags || 0;
      const core = client.views.get(m.core);
      if (!core?.ready || cloak.hidden(pid)) continue;
      const trail = wearOf(pid).trail;
      if (trail) trailFx(pid, m, core, trail, now, dt);
      // A gun's charge windows are always there, dark until it charges (lit below, with the CHARGE flag).
      if (!(f & FLAG.CHARGE)) for (const id of m.ids) { const v = client.views.get(id); if (v?.ready && v.kind?.leds) drawCharge(id, v, v.kind, core, null, now, false); }
      if (!f) continue;
      const x = core.x * PPM, y = core.y * PPM;
      if (f & FLAG.RELOAD) {
        // A brass arc sweeping round the core while a magazine goes in.
        const a = now / 110;
        ropes.lineStyle(3 * px + 1.5, 0xd9a84a, 0.9);
        ropes.beginPath(); ropes.arc(x, y, 0.72 * PPM, a, a + 1.6); ropes.strokePath();
      }
      if (f & FLAG.NITRO) {
        sound.hold('jet', 'n' + pid, 0.7 * Math.max(0, 1 - Math.hypot(core.x - client.focus.x, core.y - client.focus.y) / 45), Math.max(-0.8, Math.min(0.8, (core.x - client.focus.x) / 22)), 1, 0, 250);   // its roar, in the jet bed with the boosters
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
          const ballId = m.ids.find((id) => client.views.get(id)?.kind.leds?.arm);
          if (ballId != null) {
            // A ball gun: its hum changes key once the charge will throw (see sound.js ballCharging). Ours is known;
            // another's is guessed from how long it has been charging, as its windows are.
            const L = client.views.get(ballId).kind.leds, cs = chargeSince.get(ballId);
            const c = own ? own.charge() : cs ? Math.min(1, (now - cs.t0) / 1000 / L.secs * cs.pace) : 0;
            sound.sustain('ball' + pid, 'ballCharging', vol, pan, c, L.arm);
            if (own) {
              // Your own: a chirp as it passes the mark, a chime when full.
              const was = ownBallCharge;
              if (c >= L.arm && was < L.arm) sound.play('chargeArmed');
              if (c > 0.995 && was <= 0.995) sound.play('chargeFull');
              ownBallCharge = c;
            }
          } else sound.sustain('charge' + pid, m.ids.some((id) => client.views.get(id)?.kind.leds?.heat) ? 'railCharge' : 'charging', vol, pan, own ? own.charge() : 0.4);
        }
      }
      const mech = pid === client.me?.pid ? client.mech : client.remote.get(pid);
      for (const id of m.ids) {
        const v = client.views.get(id), kind = v?.kind;
        if (!v?.ready) continue;
        const dx = Math.cos(v.a), dy = Math.sin(v.a);
        if (kind.leds && f & FLAG.CHARGE) drawCharge(id, v, kind, core, mech, now);
        if (kind.beam && f & FLAG.BEAM && mech) {
          // Only the gun whose part is really firing, when we can tell (our own); others: every beam gun.
          const part = mech.parts.find((p) => p.ent?.id === id);
          if (mech === client.mech && part && !part.v[0]) continue;
          // Cast from the core as drawn, not from its body: the two are metres apart at speed.
          // One of two guns: from its own barrel, to one side of the core (Part.dualKind), as the server casts it.
          const side = (part?.side || 0) * (mech.scale || 1), o = { x: core.x - dy * side, y: core.y + dx * side };
          // The part's own ray where it has one (beam variants and mods: range, colour, width, a split into three).
          const b = part?.beam || kind.beam;
          // A ray that builds (b.ramp, the Annihilator's): wider as it climbs (your own from its part, anyone else's
          // by the CHARGE flag that goes up with BEAM at full ramp), and at full ramp it is drawn on through whatever
          // it hits, to the map.
          const hot = b.ramp && f & FLAG.CHARGE, climbed = !b.ramp ? 0 : hot ? 1 : mech === client.mech && part ? Math.min(1, (part.v[1] || 0) / b.ramp) : 0.35;
          const wide = 1 + climbed * ((b.peak || 1) - 1), cast = hot && b.pierce ? { ...b, through: true } : b;
          for (const off of b.split ? [0, -b.split, b.split] : [0]) {
            const ra = v.a + off, dx = Math.cos(ra), dy = Math.sin(ra);
            const hit = beamHit(client.sim, mech, ra, cast, o), len = hit ? hit.fraction * b.range : b.range;
            const mz = b.muzzle * (v.scale || 1);
            const x0 = (o.x + dx * mz) * PPM, y0 = (o.y + dy * mz) * PPM;
            const x1 = (o.x + dx * Math.max(mz, len)) * PPM, y1 = (o.y + dy * Math.max(mz, len)) * PPM;
            // A wide soft halo, a flickering coloured sheath, a white-hot core, and bright knots racing down it.
            const flick = 0.85 + 0.15 * Math.sin(now / 23) * Math.sin(now / 7);
            const w = 0.2 * flick * (b.width || 1) * wide * PPM;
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
            // A small light at the emitter and one where it lands (the centre ray only), lighting the metal they touch.
            if (off === 0 && onScreen(x0, y0)) {
              lamp('be' + id, b.color, x0, y0, 0.45 * flick, LAMP_BEAM);
              if (hit) lamp('bh' + id, b.color, x1, y1, 0.8 * flick, LAMP_BEAM_HIT);
            }
            if (hit) {
              ultra.beam(hit, dt);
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
    fx.endFrame();
    sweepLamps();
  }

  function drawOverlay() {
    overlay.clear();
    const px = cssPx(scene);   // one screen pixel, in world units
    // Over the action on the Drift: the Scour's edge and the warning ahead of it (render/scourfx.js).
    if (client.map?.drift) driftFx.overlay(overlay, px);
    // Over every mech, yours included: name (a text object), then energy, then health.
    // ghost: where the value was a moment ago (ghostbar.js); the chunk between it and the value is what was just
    // lost, white the instant it goes and red while it waits to drain.
    // warn: the health bar's border (hullWarning): yellow around half, red and pulsing when low.
    // weighted: the width is barFill(frac) (healthcurve.js), ghost included. Other mechs' health only: your own bar is straight.
    const bar = (x, y, w, h, frac, color, ghost = null, warn = null, weighted = false) => {
      if (warn) overlay.lineStyle(2 * px, warn.color, warn.alpha).strokeRect(x - 2 * px, y - 2 * px, w + 4 * px, h + 4 * px);
      overlay.fillStyle(0x0b0d10, 0.85).fillRect(x - px, y - px, w + 2 * px, h + 2 * px);
      const m = weighted ? barFill : (v) => Math.max(0, Math.min(1, v));
      const f = m(frac), g = ghost ? m(ghost.ghost) : 0;
      if (ghost && g > f + 0.002) overlay.fillStyle(lerpColor(0xff3b30, 0xffffff, ghost.flash), 1).fillRect(x + w * f, y, w * (g - f), h);
      overlay.fillStyle(color, 1).fillRect(x, y, w * f, h);
    };
    const now = performance.now();
    for (const [pid, m] of client.mechs) {
      const core = client.views.get(m.core);
      if (!core?.ready || !drawn.has(m.core) || cloak.hidden(pid)) continue;   // a cloaked mech's bars go with it
      const own = pid === client.me?.pid && client.mech;
      // Your own numbers come from prediction, so they move the instant you spend.
      const hp = own ? client.hud.hp / (client.hud.maxHp || 1) : m.hpFrac ?? m.hp / (m.maxHp || 100);
      const en = own ? client.mech.energy / client.mech.maxEnergy : m.energyFrac ?? 1;
      const w = 1.5 * PPM, h = Math.max(4 * px, 0.13 * PPM), gap = Math.max(2 * px, 0.05 * PPM);
      const x = core.x * PPM - w / 2, yHealth = (core.y - 1.0) * PPM, yEnergy = yHealth - h - gap;
      bar(x, yEnergy, w, h * 0.75, en, 0x4fc3ff);
      m.ghost ??= ghostBar();
      bar(x, yHealth, w, h, hp, 0x7dff8a, m.ghost.update(hp, now), hullWarning(hp, now), !own);
    }
    if (!showHitboxes) return;
    // Exactly the physics shapes, at the pose each thing is drawn with.
    overlay.lineStyle(1.5 * px, 0x00ffd0, 0.9);
    for (const d of drawn.values()) {
      const v = d.view;
      if (!v.ready || (v.mechPid && cloak.hidden(v.mechPid))) continue;   // hitboxes do not see through a cloak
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

  // ---- minimal graphics (render/flat.js) ------------------------------------------------------------------
  // Switch the arena between its metal look and flat shapes: what the flat look leaves out is hidden (and made no
  // more: blast(), flash(), lamp(), the particles' spray), the backdrop goes, the flat layer and its terrain show.
  const FX_EMITTERS = ['fire', 'plasma', 'smoke', 'sparks', 'arcs', 'cinders', 'rings', 'flames'];
  function applyFlat() {
    if (!scene || !flatL) return;
    fx.off = flat;
    const ems = [embers, ...FX_EMITTERS.map((k) => fx[k]), ...Object.values(puffs)];
    for (const em of ems) { em.setVisible(!flat); if (flat) em.killAll?.(); }
    terrain?.setVisible(!flat);
    for (const l of lamps) l.setVisible(!flat);
    metal.setBackdrop(!flat);
    driftFx?.setFlat();
    for (const f of flashes) f.glow.setVisible(!flat);
    for (const d of debris) d.img.setVisible(!flat);
    for (const d of drawn.values()) d.glowVis = null;   // the views' lights: set again on the next frame
    flatL.setOn(flat);
    if (flat) flatL.map(client.map);
    scene.cameras.main.setBackgroundColor(flat ? FLAT.bg : 'rgba(0,0,0,0)');
  }

  // Every thing on screen as its collision shape (client.sim.shapesOf, as the hitboxes), in passes: wrecks and
  // props, then mech parts, then cores, then rounds on top. Each thing's look is worked out once (flatStyle) and
  // again only when its pilot's colour changes.
  const flatPass = [[], [], [], []];
  const FLAT_FLAME = { fill: 0xff8a2a, fillA: 1, edge: 0xffd070, edgeW: 0, cut: null, dot: 0 };
  // The fire bed (sound.js BEDS.fire): everything burning within earshot, added up into one share. Flame puffs (a
  // thrower's jet), mechs and crates alight (modfx.js), the incinerators. Loudness and brightness fall with distance.
  let fireV = 0, fireP = 0, fireA = 0, fireB = 0;
  const fireAdd = (x, y, w, jet) => {
    const dx = x - client.focus.x, d = Math.hypot(dx, y - client.focus.y), near = Math.max(0, 1 - d / 40);
    if (near <= 0) return;
    const v = w * near * near;
    fireV += v; fireP += v * Math.max(-0.8, Math.min(0.8, dx / 22)); fireA += v * near; fireB += v * jet;
  };
  const fireOfMech = (x, y, k) => fireAdd(x, y, 0.55 * k, 0);
  function fireSound() {
    fireV = fireP = fireA = fireB = 0;
    for (const v of client.views.values()) {
      if (!v.ready) continue;
      if (v.kind.flame) fireAdd(v.x, v.y, 0.07, 1);
      else if (v.kind.name === 'incinerator') fireAdd(v.x, v.y, 0.9, 0);
    }
    modfx.eachFire(fireOfMech);
    for (const b of burners) fireAdd(Math.max(b.x0, Math.min(b.x1, client.focus.x)), b.y, 0.5, 0);   // the furnaces' rows
    if (fireV > 0.01) sound.hold('fire', 'scene', fireV, fireP / fireV, fireA / fireV, fireB / fireV, 250);
    machineSound();
    driveSound(performance.now());
    dryFire();
  }

  // The machine bed (sound.js BEDS.machine): belts running (a: their rattle) and what turns or travels (b: spinners,
  // wrecking balls, lifts), nearest first by loudness, one voice for the lot.
  let macV = 0, macP = 0, macA = 0, macB = 0;
  const macAdd = (x, y, w, a, b) => {
    const dx = x - client.focus.x, near = Math.max(0, 1 - Math.hypot(dx, y - client.focus.y) / 26);
    if (near <= 0) return;
    const v = w * near * near;
    macV += v; macP += v * Math.max(-0.8, Math.min(0.8, dx / 22)); macA += v * a; macB += v * b;
  };
  const MACHINES = { spinner: [0.55, 0.1, 1], wreckingBall: [0.3, 0, 1], platform: [0.3, 0.35, 0.5] };
  function machineSound() {
    macV = macP = macA = macB = 0;
    for (const b of belts) macAdd(Math.max(b.x0, Math.min(b.x1, client.focus.x)), b.y, 0.5, 1, 0);
    for (const v of client.views.values()) {
      const mc = v.ready && MACHINES[v.kind.name];
      if (mc) macAdd(v.x, v.y, mc[0], mc[1], mc[2]);
    }
    if (driftFx?.scour.edge > 0) macAdd(driftFx.scour.edge - 1, client.focus.y, 1.1, 0.8, 1);   // the Scour, as tall as the map
    if (macV > 0.01) sound.hold('machine', 'scene', macV, macP / macV, macA / macV, macB / macV, 250);
  }

  // How each mech gets about, heard: a hover's turbine and a rover's engine in the drive bed (sound.js BEDS.drive,
  // pitched by speed), a walker's footfalls, a ball's rolling. Also the first sight of a pilot dropping in.
  const drives = new Map();   // pid -> { x, y, t, sp (m/s, smoothed), stepAt, f (the frame it was seen) }
  let driveFrame = 0, driveSince = 0;
  const bodyType = (id) => (/hover/i.test(id) ? 0 : /rover|track|wheel|tank/i.test(id) ? 1 : /walk|leg|strider/i.test(id) ? 2 : 3);
  function driveSound(now) {
    driveFrame++;
    driveSince ||= now;
    const me = client.me?.pid;
    for (const [pid, m] of client.mechs) {
      const v = client.views.get(m.core);
      if (!v || !v.ready) continue;
      let d = drives.get(pid);
      if (!d) {
        drives.set(pid, d = { x: v.x, y: v.y, t: now, sp: 0, stepAt: 0, f: 0, type: bodyType(String(m.loadout?.body ?? '')) });
        // Someone else dropping in near you (your own drop has its own cue; not the roster on arriving).
        if (pid !== me && now - driveSince > 3000) worldCue('spawnIn', pid, v.x, v.y, 0.7);
      }
      d.f = driveFrame;
      const dt = (now - d.t) / 1000;
      if (dt < 0.03) continue;
      const vx = (v.x - d.x) / dt, vy = (v.y - d.y) / dt, sp = Math.hypot(vx, vy);
      d.x = v.x; d.y = v.y; d.t = now;
      if (sp > 80) continue;   // a teleport, a respawn
      d.sp += (sp - d.sp) * Math.min(1, dt * 8);
      if (pid !== me && cloak.hidden(pid)) continue;   // a cloaked mech runs silent
      const dx = v.x - client.focus.x, near = pid === me ? 1 : Math.max(0, 1 - Math.hypot(dx, v.y - client.focus.y) / 24);
      if (near <= 0) continue;
      const pan = pid === me ? 0 : Math.max(-0.8, Math.min(0.8, dx / 22)), k = Math.min(1, d.sp / 16), own = pid === me ? 0.7 : 1;
      if (d.type === 0) sound.hold('drive', pid, 0.22 * near * near * own * (0.5 + 0.5 * k), pan, 0, k, 250);
      else if (d.type === 1) sound.hold('drive', pid, 0.3 * near * near * own * (0.25 + 0.75 * k), pan, 1, k, 250);
      else if (d.type === 2) {
        if (Math.abs(vx) > 1.5 && Math.abs(vy) < 4 && now >= d.stepAt) {
          d.stepAt = now + Math.max(230, 480 - 22 * d.sp);
          worldCue('step', pid, v.x, v.y, 0.55 * own);
        }
      } else if (k > 0.12 && Math.abs(vy) < 3) sound.hold('drive', pid, 0.14 * near * near * own * k, pan, 1, 0.2 * k, 250);
    }
    if (drives.size > client.mechs.size) for (const [pid, d] of drives) if (d.f !== driveFrame) drives.delete(pid);
  }
  // A cue at a place in the world, from the scene itself (not a sim event): mixed like one by distance.
  function worldCue(t, pid, x, y, vol) {
    const mine = pid === client.me?.pid, dx = x - client.focus.x, near = mine ? 1 : Math.max(0, 1 - Math.hypot(dx, y - client.focus.y) / 30);
    if (near <= 0.02) return;
    sound.playFx({ t, pid, x, y, vol: vol * near, pan: mine ? 0 : Math.max(-0.8, Math.min(0.8, dx / 22)), muffle: mine ? 0 : (1 - near) * 0.7, mine: mine ? 1 : 0 });
  }

  // Pulling the trigger on an empty gun (it is reloading): the hammer falls on nothing.
  let dryWas = 0;
  function dryFire() {
    const b = input ? input.buttons : 0, pressed = b & ~dryWas & (BTN.FIRE1 | BTN.FIRE2);
    dryWas = b;
    if (!pressed || !client.mech) return;
    for (const s of client.hud.slots) {
      if (!s.ammo || s.ammo.n > 0) continue;
      const bit = s.slot === 'weapon1' ? BTN.FIRE2 : s.slot === 'weapon0' ? BTN.FIRE1 : 0;
      if (pressed & bit) { sound.play('dry'); return; }
    }
  }

  function drawFlat(now, dt) {
    flatL.begin(cssPx(scene));
    const wv = scene.cameras.main.worldView;
    flatL.decks(deckFade, wv.centerX / PPM, wv.centerY / PPM, Math.max(wv.width, wv.height) / 2 / PPM + 2);
    const m = 6 * PPM, me = client.me?.pid;
    for (const p of flatPass) p.length = 0;
    for (const d of drawn.values()) {
      if (!d.vis) continue;
      const v = d.view, X = d.sprite.x, Y = d.sprite.y;
      if (X < wv.x - m || X > wv.right + m || Y < wv.y - m || Y > wv.bottom + m) continue;
      const pilot = v.mechPid ? client.players.get(v.mechPid)?.color ?? 0xbfc6cf : null, own = !!v.mechPid && v.mechPid === me;
      const key = `${pilot}|${own}`;
      if (d.flatKey !== key) { d.flatKey = key; d.flat = flatStyle(v.kind, { pilot, own, core: !!v.core, weapon: v.slot === 'weapon' }); }
      flatPass[d.flat.order].push(d);
    }
    for (const pass of flatPass) for (const d of pass) {
      const v = d.view;
      let alpha = v.mechPid ? cloak.veil(v.mechPid) : 1;
      // A core whose mech has a part venting gutters, as its eye does in the full look.
      if (v.core && (client.mechs.get(v.mechPid)?.flags || 0) & FLAG.VENT) alpha *= Math.sin(now / 45) > 0.2 ? 1 : 0.35;
      if (alpha < 0.02) continue;
      const hot = !!v.hitAt && now - v.hitAt < 90;
      if (v.kind.flame) {   // a flame puff: a disc as wide as what it burns, thinning out
        const t = puffAge(v, now);
        flatL.thing([{ t: 'circle', r: v.kind.flame.radius(t) * (v.scale || 1) }], d.sprite.x, d.sprite.y, 0, FLAT_FLAME, 0.5 * (1 - t));
        continue;
      }
      flatL.thing(flatShapes(v.kind, v.scale), d.sprite.x, d.sprite.y, v.a, d.flat, alpha, hot, v.core ? EYE_C : null);
    }
    flatL.end(dt);
  }

  // ---- damage smoke -----------------------------------------------------------------------------------------
  // Hurt mechs smoke, by true health: light grey wisps under 60%, thicker dark smoke and sparks under 35%, black smoke
  // and flickers of flame under 15%. From a couple of hull spots fixed per mech, drifting up, trailing a share of the
  // mech's own speed. Skips the dead and what is off screen; the emitters' alive caps (x quality) bound the cost.
  const SMOKE_CAPS = { hurtLight: 70, hurtDark: 90, hurtBlack: 90, hurtFlame: 40, steam: 240 };   // (steam: the vents' columns, drawMachinery)
  const SMOKE_RATE = [0, 0, 0, 0, 0], SMOKE_MID = [0, 0];   // drawSmoke's scratch
  let smokeEms = null;
  let smokeQ = quality === 'high' || quality === 'ultra' ? 1 : 0.4;
  function smokeLimits() {
    for (const k in SMOKE_CAPS) if (puffs?.[k]) puffs[k].maxAliveParticles = Math.max(8, Math.round(SMOKE_CAPS[k] * smokeQ));
    fx?.setQuality(smokeQ);
  }
  function drawSmoke(dt, now) {
    if (document.hidden || dt > 0.25 || flat) return;
    const wv = scene.cameras.main.worldView, m = 4 * PPM;
    for (const [pid, mech] of client.mechs) {
      const own = pid === client.me?.pid && client.mech;
      const core = client.views.get(mech.core);
      if (!core?.ready || core.dieAt || core.hidden || !drawn.has(mech.core)) { mech.smoke = null; continue; }
      const st = (mech.smoke ??= { x: core.x, y: core.y, vx: 0, vy: 0, acc: [0, 0, 0, 0], spots: smokeSpots(pid) });
      // Speed from how far the drawn core moved: the views carry none.
      const mx = (core.x - st.x) / dt, my = (core.y - st.y) / dt;
      if (Math.abs(core.x - st.x) + Math.abs(core.y - st.y) > 8) { st.vx = st.vy = 0; } else { st.vx += (mx - st.vx) * 0.2; st.vy += (my - st.vy) * 0.2; }
      st.x = core.x; st.y = core.y;
      if ((own && !client.hud.alive) || cloak.hidden(pid)) continue;   // a cloaked mech does not smoke
      const hp = own ? client.hud.hp / (client.hud.maxHp || 1) : mech.hpFrac ?? mech.hp / (mech.maxHp || 100);
      if (!(hp > 0) || hp >= 0.6) continue;
      const X = core.x * PPM, Y = core.y * PPM;
      if (X < wv.x - m || X > wv.right + m || Y < wv.y - m || Y > wv.bottom + m) continue;
      // Per second, ramping up through each band: [light, dark, black, flame, sparks]
      const t1 = Math.min(1, (0.6 - hp) / 0.25), t2 = hp < 0.35 ? Math.min(1, (0.35 - hp) / 0.2) : 0, t3 = hp < 0.15 ? Math.min(1, (0.15 - hp) / 0.1) : 0;
      const rate = SMOKE_RATE;
      rate[0] = (1 - t2) * (1.5 + 3.5 * t1); rate[1] = t2 * (1 - t3) * 9; rate[2] = t3 * 16; rate[3] = t3 * (4 + 4 * Math.sin(now / 90) ** 2); rate[4] = t2 * 1.2 + t3 * 2.5;
      const ca = Math.cos(core.a), sa = Math.sin(core.a);
      const em = (smokeEms ||= [puffs.hurtLight, puffs.hurtDark, puffs.hurtBlack, puffs.hurtFlame, puffs.rise]);
      for (let k = 0; k < 5; k++) {
        st.acc[k] = Math.min(st.acc[k] + rate[k] * smokeQ * dt, 3);
        while (st.acc[k] >= 1) {
          st.acc[k]--;
          const sp = Math.random() < 0.2 ? SMOKE_MID : st.spots[Math.random() < 0.5 ? 0 : 1];
          const p = em[k].emitParticleAt(X + (sp[0] * ca - sp[1] * sa) * PPM, Y + (sp[0] * sa + sp[1] * ca) * PPM, 1);
          if (!p || k === 4) continue;
          // Carry a share of the mech's speed (a trail behind a fast one); a little sideways turbulence.
          p.velocityX += Math.max(-300, Math.min(300, st.vx * PPM * 0.4));
          p.velocityY += Math.max(-300, Math.min(300, st.vy * PPM * 0.4));
          p.accelerationX = (Math.random() - 0.5) * 70;
        }
      }
    }
  }
  // Two fixed places on the hull for a mech's smoke, the same every time for the same pid (metres, in its own frame).
  function smokeSpots(pid) {
    let h = 2166136261;
    for (const c of String(pid)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    const r = () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; return h / 4294967296; };
    return [0, 1].map(() => { const a = r() * Math.PI * 2, d = 0.15 + r() * 0.45; return [Math.cos(a) * d, Math.sin(a) * d]; });
  }

  function lerpColor(a, b, k) {
    const ch = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
    return (ch(16) << 16) | (ch(8) << 8) | ch(0);
  }

  // ---- explosions ---------------------------------------------------------------------------------------------
  // A blast of radius `r` metres (what the event carries: everything scales with it), all of it textured: a hard
  // white flash that lights the metal round it, under a shorter coloured glow and a long dim one; a core of fire
  // blobs, a few big slow ones at the heart and the rest thrown out fast and dragged to a stop round half the
  // radius, growing as they cool white -> yellow -> orange -> dark; hot sparks streaking out; cinders that arc up
  // and fall; dark smoke that fades in as the fire dies and rolls upwards; and a soft shock ring swelling out to
  // the radius in a few frames. Counts follow the quality (smokeQ); each emitter's cap bounds a pile-up.
  // o (all optional):
  //   fire, sparks   the emitters for the core and the sparks (default fx.fire, fx.sparks; the atomizer's: violet)
  //   glow, ember    the afterglows' colours (short and bright; long and dim)
  //   ring           the shock ring's colour, or null for none
  //   smoke, cinders false for none
  //   few            a share of the usual counts (a cook-off's)
  //   reach          the event's `w` (Sim.blastReach): tenths of r it reaches in each of so many directions before a
  //                  wall or a blade stops it. The fire, sparks, cinders and smoke thrown that way are slowed to stop
  //                  there (none at all where it is blocked at once), and the shock ring shrinks to the nearest stop.
  function blast(x, y, r, o = {}) {
    if (flat) { flatL.ring(x, y, r * 1.1, o.glow ?? 0xffa040, 0.45); return; }
    const X = x * PPM, Y = y * PPM, R = r * PPM, n = Math.min(1, r / 5), P = FX_SIZE.puff, few = (o.few ?? 1) * smokeQ;
    const count = (v) => Math.max(1, Math.round(v * few));
    const reach = o.reach, near = reach ? Math.min(...reach) / 10 : 1;
    flash(x, y, 0xffffff, r * 1.6 * Math.max(0.5, near), 5, 0.09);
    flash(x, y, o.glow ?? 0xffa040, r * 3 * Math.max(0.4, near), 3.2, 0.5);
    if (!(o.few < 1)) flash(x, y, o.ember ?? 0xff4a18, r * 1.8 * Math.max(0.5, near), 1.4, 1.1);
    if (!onScreen(X, Y, 2 * R + fxFar())) return;   // (the flashes above went by their own reach)
    const spray = reach ? (em, k, spec) => sprayReach(em, X, Y, k, spec, reach, R) : (em, k, spec) => fx.spray(em, X, Y, k, spec);
    const fire = o.fire ?? fx.fire;
    spray(fire, count(4), { v1: R * 0.6, life0: 0.16, life1: 0.28, s0: R * 0.28 / P, s1: R * 0.55 / P, a: 0.7, drag: 6, jr: R * 0.12 });
    spray(fire, count(12 + 16 * n), { v0: R * 0.8, v1: R * 3.8, life0: 0.3, life1: 0.5 + 0.3 * n, s0: R * 0.14 / P, s1: R * 0.5 / P, a: 0.5, drag: 6, lift: -R * 1.2, jr: R * 0.1 });
    spray(o.sparks ?? fx.sparks, count(14 + 26 * n), { v0: (10 + 6 * n) * PPM, v1: (26 + 18 * n) * PPM, life0: 0.25, life1: 0.6, sy: 0.42, drag: 1.4, len: 0.7 * PPM, jr: R * 0.15 });
    if (o.cinders !== false) {
      spray(fx.cinders, count(8 + 14 * n), { dir: -Math.PI / 2, spread: Math.PI * 1.5, v0: 4 * PPM, v1: (9 + 6 * n) * PPM, life0: 0.9, life1: 1.9, s0: 0.5, s1: 0.22, drag: 1.1, jr: R * 0.3 });
    }
    if (o.smoke !== false) {
      spray(fx.smoke, count(7 + 9 * n), { v0: R * 0.3, v1: R * 1.4, life0: 1.3, life1: 2.2 + n, s0: R * 0.22 / P, s1: R * (0.55 + 0.25 * n) / P,
        a: 0.65, fin: 0.15, tint: 0x221d1a, tint2: 0x4a443e, drag: 2.2, lift: -R * 0.5, jr: R * 0.25 });
    }
    if (o.ring !== null && near > 0.25) ring(x, y, r * 1.05 * near, o.ring ?? 0xffc890, 0.28 + 0.1 * n, 0.6);
  }

  // blast()'s sprays with a reach: the burst split over the reach's directions (only those inside the spec's own
  // dir and spread), each share sent its own way and slowed so that, with its drag, it comes to rest about where the
  // blast stops that way; its starting scatter and size shrink with it. Pixels, as fx.spray.
  function sprayReach(em, X, Y, n, spec, reach, R) {
    const N = reach.length, step = (Math.PI * 2) / N, all = spec.spread == null || spec.spread >= Math.PI * 2 - 1e-6;
    const want = [];
    for (let i = 0; i < N; i++) {
      const a = i * step;
      if (!all) { const off = Math.atan2(Math.sin(a - spec.dir), Math.cos(a - spec.dir)); if (Math.abs(off) > spec.spread / 2) continue; }
      want.push(i);
    }
    if (!want.length) return;
    let owed = 0;
    for (const i of want) {
      owed += n / want.length;
      const k = Math.floor(owed + Math.random());
      owed -= k;
      const f = reach[i] / 10;
      if (k < 1 || f <= 0) continue;
      const s = { ...spec, dir: i * step, spread: step };
      if (f < 1) {
        const stop = f * R * (spec.drag || 2);   // a speed that drag brings to rest after f x R
        s.v0 = Math.min(spec.v0 ?? 0, stop * 0.5); s.v1 = Math.min(spec.v1 ?? stop, stop);
        s.lift = (spec.lift ?? 0) * f;
        if (spec.jr) s.jr = spec.jr * f;
        const shrink = 0.15 + 0.85 * f;
        if (spec.s0 != null) s.s0 = spec.s0 * shrink;
        if (spec.s1 != null) s.s1 = spec.s1 * shrink;
      }
      fx.spray(em, X, Y, k, s);
    }
  }

  // A soft shock ring (fx.rings) swelling from a quarter of `r` metres out to `r` and fading in `life` seconds.
  const RING = { sj: 0.04 };   // reused
  function ring(x, y, r, color, life = 0.35, a = 0.7) {
    if (flat) { flatL.ring(x, y, r, color, life); return; }
    if (!onScreen(x * PPM, y * PPM, (r + 2) * PPM)) return;
    RING.tint = color; RING.a = a; RING.life0 = RING.life1 = life;
    RING.s0 = (r * 0.25 * PPM) / FX_SIZE.ring; RING.s1 = (r * PPM) / FX_SIZE.ring;
    fx.spray(fx.rings, x * PPM, y * PPM, 1, RING);
  }

  // A muzzle blast (metres; (dx, dy) along the barrel): a tongue of flame `len` long down the line, two short ones
  // to the sides and a white-hot core, textured (fx.flames), shrinking away in `life` seconds.
  const MUZZLE = { sj: 0.1 };   // reused
  function muzzleFlash(x, y, dx, dy, len, w, color, life) {
    const X = x * PPM, Y = y * PPM, L = len * PPM, W = w * PPM, a = Math.atan2(dy, dx);
    if (!onScreen(X, Y, L + 2 * PPM)) return;
    muzzleJet(X, Y, a, L, W, color, 0.8, life);
    muzzleJet(X, Y, a + 0.93, L * 0.45, W * 0.6, color, 0.6, life);
    muzzleJet(X, Y, a - 0.93, L * 0.45, W * 0.6, color, 0.6, life);
    muzzleJet(X, Y, a, L * 0.6, W * 0.5, 0xffffff, 1, life);
  }
  function muzzleJet(X, Y, ang, l, w, tint, alpha, life) {
    MUZZLE.rot = ang; MUZZLE.s0 = l / FX_SIZE.flameW; MUZZLE.sy = (2 * w) / FX_SIZE.flameH;
    MUZZLE.tint = tint; MUZZLE.a = alpha; MUZZLE.life0 = MUZZLE.life1 = life;
    fx.spray(fx.flames, X + Math.cos(ang) * l * 0.45, Y + Math.sin(ang) * l * 0.45, 1, MUZZLE);
  }

  // A jagged arc of electricity from (x1, y1) to (x2, y2), in pixels, re-forked every frame.
  // A blade's Energized Edge, if its weapon has the mod: the span of its cutting polygon along the blade and half its
  // width (kind units), or null. The weapon is the one in its pilot's loadout whose part spawns this blade kind.
  function energizedEdge(v) {
    const lo = client.mechs.get(v.owner)?.loadout;
    if (!lo) return null;
    const name = v.kind.of ?? v.kind.name.replace(/2$/, '');   // (of: a Long Blade's plain kind)
    const on = (lo.weapons || []).some((id, i) => PARTS[id]?.meta.kind === name && (lo.mods?.['weapon' + i] || []).includes('energized'));
    const edge = on && v.kind.shapes.find((sh) => sh.dmg && sh.pts);
    if (!edge) return null;
    let x0 = Infinity, x1 = -Infinity, w = 0;
    for (const [x, y] of edge.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); w = Math.max(w, Math.abs(y)); }
    if (/2$/.test(v.kind.name)) x0 = -x1;   // a Double Blade: the edge runs out both ways
    return { x0, x1, w };
  }
  function bolt(x1, y1, x2, y2, w, alpha, c1 = 0x7a4bff, c2 = 0xf4eeff, g = ropes) {
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, n = Math.max(3, Math.min(10, Math.round(L / 18)));
    const pts = [{ x: x1, y: y1 }];
    for (let i = 1; i < n; i++) { const off = (Math.random() - 0.5) * L * 0.22; pts.push({ x: x1 + dx * i / n + nx * off, y: y1 + dy * i / n + ny * off }); }
    pts.push({ x: x2, y: y2 });
    g.lineStyle(w * 3.5, c1, 0.25 * alpha).strokePoints(pts, false);
    g.lineStyle(w, c2, 0.9 * alpha).strokePoints(pts, false);
  }

  // The atomizer's blast where it lands, going off as the front running down its lance reaches it (`at`: metres
  // down the lance): a violet blast (a plasma core, violet sparks, a soft ring; no smoke, no cinders), violet
  // embers drifting up, and a few arcs crackling out from it for a moment.
  function atomize(ev) {
    const r = ev.r || 2;
    later.push({ t: (ev.at || 0) / ATOM_SPEED, fn: () => {
      blast(ev.x, ev.y, r, { fire: fx.plasma, sparks: fx.arcs, glow: 0xb49bff, ember: 0x6a3bff, ring: 0x9a7bff, smoke: false, cinders: false, reach: ev.w });
      burst(embers, ev.x, ev.y, Math.round(30 * smokeQ), 0xb49bff);
      if (arcs.length < 8) arcs.push({ x: ev.x, y: ev.y, r, life: 0.22, max: 0.22 });
      shake = Math.max(shake, 24 * ev.vol);
    } });
  }

  // The atomizer's blast along its lance, after the flash line (the 'pulseBeam' lance) has come and gone: as the
  // front runs down the line at ATOM_SPEED (doing its damage as it goes), each stretch of it throws violet sparks
  // out to both sides and a brief soft violet glow as wide as the blast, with embers drifting off and now and then
  // a light.
  function atomStrip(ev) {
    const dx = ev.x2 - ev.x, dy = ev.y2 - ev.y, L = Math.hypot(dx, dy), w = ev.r || 2, W = w * PPM, P = FX_SIZE.puff;
    const steps = Math.min(30, Math.max(1, Math.round(L / 2.5))), gap = (L / steps) * PPM, side = Math.atan2(dy, dx) + Math.PI / 2;
    const n = Math.max(1, Math.round(1.5 * smokeQ)), spread = Math.min(W * 0.7, gap * 0.6);
    const glow = { v1: W * 0.8, life0: 0.16, life1: 0.3, s0: (W * 0.25) / P, s1: (W * 0.6) / P, a: 0.55, drag: 7, jr: spread };
    const out = (dir) => ({ dir, spread: 1, v0: 8 * PPM, v1: 26 * PPM, life0: 0.15, life1: 0.4, sy: 0.36, drag: 2, len: 0.5 * PPM, jr: spread * 0.6 });
    const left = out(side), right = out(side + Math.PI);
    for (let i = 0; i <= steps; i++) {
      const f = i / steps, x = ev.x + dx * f, y = ev.y + dy * f;
      later.push({ t: (f * L) / ATOM_SPEED, fn: () => {
        const X = x * PPM, Y = y * PPM;
        if (!onScreen(X, Y, W + fxFar())) return;
        fx.spray(fx.plasma, X, Y, n, glow);
        fx.spray(fx.arcs, X, Y, n, left);
        fx.spray(fx.arcs, X, Y, n, right);
        if (i % 2 === 0) burst(embers, x, y, Math.round(4 * smokeQ), 0xb49bff);
        if (i % 6 === 3) flash(x, y, 0xb49bff, w * 2, 2.2, 0.2, 0.5);
      } });
    }
    shake = Math.max(shake, 10 * ev.vol);
  }

  // ---- wreckage -----------------------------------------------------------------------------------------------
  // The fragments a kill throws, chips off a slug's impact, spent cases out of a breech, bits of a broken prop:
  // small lit metal sprites (the metal pipeline, so the flashes and lamps light them) that tumble, fall and fade.
  // The shapes span half a metre (tiny bakes, once a session); a fragment's `size` is its half-width in metres. A
  // kill's are hot and trail smoke.
  const FRAGS = {
    plate: { shapes: [{ t: 'poly', pts: [[-0.25, -0.15], [0.225, -0.21], [0.25, 0.1], [0.025, 0.225], [-0.2, 0.16]] }], finish: { metal: 'steel', detail: 'plain', rust: 0.45 } },
    strip: { shapes: [{ t: 'poly', pts: [[-0.25, -0.06], [0.25, -0.1], [0.21, 0.07], [-0.23, 0.08]] }], finish: { metal: 'dark', detail: 'plain', rust: 0.3 } },
    shard: { shapes: [{ t: 'poly', pts: [[-0.2, -0.2], [0.25, -0.05], [-0.1, 0.225]] }], finish: { metal: 'steel', detail: 'plain', rust: 0.75 } },
    case: { shapes: [{ t: 'poly', pts: [[-0.25, -0.095], [0.25, -0.095], [0.25, 0.095], [-0.25, 0.095]] }], finish: { metal: 'brass', detail: 'plain', rust: 0 } },
  };
  const FRAG_KEYS = ['plate', 'strip', 'shard'];
  const HOT_TRAIL = { spread: 1.2, speed: 0.8, r: 0.08, r1: 0.45, life: 0.7, color: 0x2a2420, a: 0.35, lift: -1 };
  // `spin`: the most rad/s it may turn either way; `tint` multiplies its colour (paint, scorch).
  // `trail`: a kill's big pieces also shed sparks (drawDebris).
  function fragment(kind, x, y, vx, vy, size, life, spin, tint = null, hot = false, trail = false) {
    if (flat) return;
    if (debris.length >= (keyFx ? 140 : 80)) return;
    if (!onScreen(x * PPM, y * PPM, fxFar(12))) return;
    const key = 'frag|' + kind, s = size * 4;
    let img = fragPool.pop();
    if (img) metal.retexture(img, key, s).setVisible(true);
    else { img = metal.sprite(key).setDepth(DEPTH.core + 2); img.setScale(img.scaleX * s); }
    if (tint == null) img.clearTint(); else img.setTint(tint);
    const a = Math.random() * TAU;
    img.setAlpha(1).setPosition(x * PPM, y * PPM);
    img.rotation = a;
    debris.push({ img, x, y, vx, vy, a, w: (Math.random() - 0.5) * spin, life, max: life, hot, trail });
  }
  function drawDebris(dt) {
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life -= dt;
      if (d.life <= 0) { d.img.setVisible(false); fragPool.push(d.img); debris.splice(i, 1); continue; }
      d.vy += 26 * dt; d.vx *= Math.exp(-0.6 * dt);
      d.x += d.vx * dt; d.y += d.vy * dt; d.a += d.w * dt;
      d.img.setPosition(d.x * PPM, d.y * PPM);
      d.img.rotation = d.a;
      d.img.setAlpha(Math.min(1, d.life / (d.max * 0.4)));
      if (d.hot && Math.random() < dt * 16 * smokeQ) puff(d.x, d.y, 1, -d.vx, -d.vy, HOT_TRAIL);
      // A kill's big pieces also shed sparks behind them while they are fast.
      if (d.hot && d.trail && d.vx * d.vx + d.vy * d.vy > 36 && Math.random() < dt * 12 * smokeQ) sparkSpray(d.x, d.y, 1, -d.vx, -d.vy, 0.5, 1, 4);
    }
  }

  // A spawn of yours: the camera jumps to the mech rather than sweeping over from where it was.
  function startDrop() {
    if (scene) scene.cx = scene.cy = null;
  }

  // The camera's zoom with no punch on it: the arena fitted to the screen's height, times the pilot's zoom.
  function fitZoom() { return (scene.scale.height / (VIEW_HEIGHT_M * PPM)) * viewZoom; }

  function fitCamera() {
    if (!scene) return;
    scene.cameras.main.setZoom(fitZoom());
  }

  // The scroll wheel zooms the arena: up closer, down wider. Stored once the wheel has rested.
  function onWheel(e) {
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    viewZoomT = Math.max(VIEW_ZOOM.min, Math.min(VIEW_ZOOM.max, viewZoomT * Math.exp(-px * WHEEL_ZOOM.per)));
    clearTimeout(zoomSaveTimer);
    zoomSaveTimer = setTimeout(saveZoom, 400);
  }
  function saveZoom() { clearTimeout(zoomSaveTimer); settings.set('viewZoom', viewZoomT); }

  // keepView: the map is the one already up, changed (the Drift): the camera stays where it is.
  function buildMap(keepView = false) {
    if (!scene || !client.map) return;
    // Every tile comes from the session's store: baked in the hangar (public/js/warm.js) or by an earlier match,
    // so this only lays quads. Whatever the warm-up had not reached yet is baked here, now.
    const t = performance.now(), known = metal.store.frames.size + metal.store.textures.size;
    // The Drift keeps its ground a square at a time (render/driftfx.js): a step of its window builds the square
    // that arrived, over the next frames, and leaves the rest standing. Any other map is built whole.
    const drifting = !!client.map.drift;
    if (!drifting || terrain !== driftFx.ground) terrain?.destroy();
    let handles = null;
    if (drifting) driftFx.stand(client.map);
    else { driftFx.clear(); handles = terrainCalls(client.map).map((c) => metal.terrain(c.polys, c.finish, c.opts)); }
    perfLog(`scene: buildMap terrain (${metal.store.frames.size + metal.store.textures.size - known} bakes left for it)`, t);
    // Belts: where their running surface is drawn (drawMachinery).
    belts = client.map.solids.filter((s) => s.conveyor).map((s) => {
      const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), y: Math.min(...ys), d: Math.max(...ys) - Math.min(...ys), speed: s.conveyor };
    });
    ambientAcc = null;
    burners = (client.map.ambient || []).filter((a) => a.kind === 'flame').map((a) => ({ x0: a.x0, x1: a.x1, y: a.y, n: Math.max(2, Math.round((a.x1 - a.x0) / 0.5)) }));
    terrain = drifting ? driftFx.ground : { destroy() { for (const h of handles) h.destroy(); }, setVisible(v) { for (const h of handles) h.setVisible(v); } };
    if (!flat) terrain.setVisible(true);
    // The lamps: one that stands where it stood (every lamp but a square's worth, when the Drift steps) is kept.
    const had = new Map();
    for (const l of lamps) { if (had.has(l.lampKey)) l.destroy(); else had.set(l.lampKey, l); }
    lamps = client.map.lamps.map((l) => {
      const key = l.x + '|' + l.y + '|' + l.color + '|' + l.radius + '|' + l.intensity;
      let glow = had.get(key);
      if (glow) had.delete(key);
      else {
        glow = metal.glow(l.color, l.radius, { light: true, intensity: l.intensity * lampK });
        glow.setPosition(l.x * PPM, l.y * PPM);
        glow.lampKey = key; glow.base = l.intensity;
      }
      return glow;
    });
    for (const l of had.values()) l.destroy();
    if (flat) { terrain.setVisible(false); for (const l of lamps) l.setVisible(false); flatL.map(client.map); }
    if (keepView === true) return;
    const b = client.map.bounds;
    scene.cx = scene.cy = null;
    client.focus.x = (b.x0 + b.x1) / 2; client.focus.y = (b.y0 + b.y1) / 2;
  }

  // ---- entity views ----------------------------------------------------------------------------------------

  function addView(view) {
    if (drawn.has(view.id) || !client.views.has(view.id)) return;
    const kind = view.kind;
    const look = viewLook(kind, view.mat, paintOf(view), careOf(view), masteryOf(view));
    let sprite;
    const pooled = pooledKind(kind) && !look.mirror;
    if (kind.name === 'spark') { sprite = (pooled && takeSprite('sparkX', 1)) || metal.emissive('sparkX', SPARK_X, 0xffd25e); sprite.texKey = 'sparkX'; }
    else sprite = (pooled && metal.hasTexture(look.key) && takeSprite(look.key, view.scale || 1)) || lookSprite(look, view);
    let mirror = null;
    if (look.mirror) {
      mirror = lookSprite(look.mirror, view);
      mirror.setDepth(DEPTH[kind.cat] ?? DEPTH.prop).setVisible(false);
    }
    // Bake its wreck ahead (while there is time to spare), so a kill does not have to.
    const wreck = kind.cat === 'part' && KINDS[kind.name + WRECK_SUFFIX];
    if (wreck) queue.add(() => { const w = viewLook(wreck, view.mat); return [metal.textureJob(w.key, w.shapes, w.finish), w.mirror && metal.textureJob(w.mirror.key, w.mirror.shapes, w.mirror.finish)]; }, LANE.later);
    if (view.scale && view.scale !== 1 && kind.name === 'spark') sprite.setScale(sprite.scaleX * view.scale);
    sprite.setDepth(kind.vital ? DEPTH.core : DEPTH[kind.cat] ?? DEPTH.prop).setVisible(false);
    const d = { view, sprite, mirror, face: 1, rel: null, glow: null, eye: null, ballast: null, label: null, hot: false, glowVis: true, paint: look.key, pooled };
    // light: false gives only the additive halo, no dynamic light: for swarms of small rounds.
    if (kind.glow) {
      // A big spark is a flash, under a halo that grows with it.
      const big = kind.fx && view.scale > 1 ? Math.sqrt(view.scale) : 1;
      // A bigger mech's shot glows that much wider (Part.shoot).
      const gs = !kind.fx && view.scale > 0 ? view.scale : 1;
      d.glow = takeGlow(kind.glow.color, kind.glow.radius * gs, {
        light: kind.glow.light ?? true, intensity: (kind.glow.intensity ?? 1) * Math.min(3, big),
        halo: big > 1 ? glowHalo(kind.glow.radius) * big : undefined,
      });
    }
    drawn.set(view.id, d);
    if (view.core) styleCore(d);
  }

  // The paint a view wears: its pilot's weapon paint, on the entities their weapons are made of (view.slot, set when the
  // mech is built: client.js). null for everything else.
  function paintOf(view) {
    if (view.slot !== 'weapon') return null;
    const player = client.players.get(view.mechPid);
    return player?.paint ? paintFinish(player.paint, player.color) : null;
  }
  // The mastery skin a view wears (shared/cosmetics.js MASTERY): the tier its pilot wears on the weapon it is part of
  // (view.part), lit in their colour. A streak can raise it mid-life: paintedKey changes, and the part is repainted.
  const skinsParsed = new Map();   // a player's `skins` string -> { weapon id: tier }
  function skinsOf(pid) {
    const s = client.players.get(pid)?.skins;
    if (!s) return null;
    if (!skinsParsed.has(s)) skinsParsed.set(s, parseMasteryWorn(s));
    return skinsParsed.get(s);
  }
  function masteryOf(view) {
    if (view.slot !== 'weapon' || !view.part) return null;
    const tier = skinsOf(view.mechPid)?.[view.part];
    return tier ? masteryFinish(tier, client.players.get(view.mechPid)?.color) : null;
  }
  const paintedKey = (view) => `${view.mechPid}|${view.slot}|${view.slot === 'weapon' ? client.players.get(view.mechPid)?.skins ?? '' : ''}`;
  // Its pilot's hull finish, on every part of their mech. null for everything else.
  // With it, their pattern (shared/cosmetics.js 'pattern': hex plates, camo, carbon, stripes) over the same parts.
  function careOf(view) {
    if (view.kind.cat !== 'part' || !view.mechPid) return null;
    const player = client.players.get(view.mechPid), pattern = wearOf(view.mechPid).pattern;
    let care = player?.care ? careFinish(player.care) : null;
    if (pattern) care = { ...care, pattern: COSMETICS[pattern].pattern };
    // Their decal, etched into the core.
    const decal = view.kind.vital && player && wearOf(view.mechPid).decal;
    if (decal) care = { ...care, decal: decalFinish(decal, player.color) };
    return care;
  }
  // A part whose pilot (or whose weapon slot) is known only now (the mech was built after its entities were first
  // drawn): drawn again in their paint and finish.
  function repaint(d) {
    const look = viewLook(d.view.kind, d.view.mat, paintOf(d.view), careOf(d.view), masteryOf(d.view));
    if (look.key === d.paint) return;
    d.paint = look.key;
    const depth = d.sprite.depth;
    d.sprite.destroy();
    d.sprite = lookSprite(look, d.view).setDepth(depth).setVisible(false);
    if (d.mirror) { d.mirror.destroy(); d.mirror = lookSprite(look.mirror, d.view).setDepth(depth).setVisible(false); }
    d.hot = false;
  }

  // A sprite of `look` (viewLook) at the view's size. A texture not baked yet is baked now if it fits what is left
  // of this frame's budget; otherwise the sprite starts on a low-resolution stand-in (a sixteenth of the work) and
  // moves to the real texture when its bake, first in the queue, is done (a few frames later).
  function lookSprite(look, view) {
    const scale = view.scale || 1;
    let key = look.key, sprite = null;
    if (!metal.hasTexture(key)) {
      const job = metal.textureJob(key, look.shapes, look.finish);
      const t = performance.now();
      if (bakeSpent + job.estimateMs <= BAKE_FRAME_MS) job.run();
      else {
        metal.store.placeholder(key, look.shapes, look.finish);
        key += '|lo';
        queue.add(job, LANE.now);
        job.then(() => { if (sprite?.scene) { metal.retexture(sprite, look.key, scale); sprite.texKey = look.key; } });
      }
      const ms = performance.now() - t;
      bakeSpent += ms;
      perfRec.ev('bake'); perfRec.cost('bake', ms);
    }
    sprite = metal.sprite(key);
    sprite.texKey = key;
    if (scale !== 1) sprite.setScale(sprite.scaleX * scale);
    return sprite;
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
    const wear = wearOf(view.mechPid);
    // A cycling reactor's eye is baked white and tinted each frame.
    d.cycle = !!wear.cycle;
    // The eye is the reactor's own shape, its light as bright as the reactor is strong.
    const loadout = client.mechs.get(view.mechPid)?.loadout;
    d.reactor = reactorLook(loadout); d.bornAt = performance.now();
    const eyeKey = `eye|${d.reactor.id}|${d.cycle ? 'cycle' : player.color}`;
    d.eye = metal.emissive(eyeKey, d.reactor.shapes, d.cycle ? 0xffffff : player.color);
    d.eye.setDepth(DEPTH.core + 1);
    if (view.scale && view.scale !== 1) d.eye.setScale(d.eye.scaleX * view.scale);
    const look = ballastLook(loadout);
    if (look) {
      // Ballast and module fittings, one texture already at the mech's size: baked within the frame's budget or on a
      // stand-in first, like any other look.
      d.ballast = lookSprite(look, { scale: 1 }).setDepth(DEPTH.core + 0.5);
    }
    if (!d.glow) d.glow = metal.glow(player.color, d.reactor.radius, { light: true, intensity: d.reactor.intensity });
    d.label = nameTag(player);
    if (player.level != null) setBadge(d, player.level);
  }

  // A pilot's name over their mech, in their colour, drawn the way their name style says (shared/cosmetics.js 'tag').
  // Drawn by ui/nametag.js on a canvas (twice its size on screen) that becomes the label's texture; the styles that
  // move (ANIMATED) are drawn again a dozen or so times a second (drawLabel).
  // A label's canvas and texture outlive its mech: the next spawn of the same pilot (same name, style and colour)
  // takes them back, so a death and a respawn make and upload no new texture (that was a hitch on every respawn).
  let ntagSeq = 0;
  const ntagSpare = new Map();     // `${name}|${tag}|${color}` -> ntag, kept for the pilot's next spawn
  const NTAG_SPARE_MAX = 48;
  function nameTag(player) {
    const id = `${player.name}|${player.tag}|${player.color}`;
    let n = ntagSpare.get(id);
    if (n) ntagSpare.delete(id);
    else {
      const key = `ntag|${++ntagSeq}`, canvas = drawNameTag(player.name, player.tag, player.color, performance.now());
      n = { id, key, canvas, tex: scene.textures.addCanvas(key, canvas), name: player.name, tag: player.tag, color: player.color, animated: ANIMATED.has(player.tag), t: 0 };
      perfRec.ev('nametag:new');
    }
    const img = scene.add.image(0, 0, n.key).setOrigin(0.5, 1).setDepth(DEPTH.label).setScale(cssPx(scene) * NTAG_K);
    img.ntag = n;
    return img;
  }
  function spareNameTag(n) {
    if (ntagSpare.has(n.id)) { scene.textures.remove(n.key); return; }
    ntagSpare.set(n.id, n);
    if (ntagSpare.size > NTAG_SPARE_MAX) { const [oldId, old] = ntagSpare.entries().next().value; ntagSpare.delete(oldId); scene.textures.remove(old.key); }
  }
  function animateLabel(label, now) {
    const n = label.ntag;
    if (!n?.animated || now - n.t < 70) return;
    n.t = now;
    paintNameTag(n.canvas, n.name, n.tag, n.color, now);
    n.tex.refresh();
  }

  // The level badge next to a mech's name (ui/levelbadge.js), one texture per level and badge style.
  function setBadge(d, level) {
    const player = client.players.get(d.view.mechPid);
    const style = player?.badge || null, color = player?.color ?? 0;
    const key = `lvbadge|${level}|${style || ''}|${style ? color : ''}`;
    if (!scene.textures.exists(key)) scene.textures.addCanvas(key, levelBadge(level, 64, style, color));
    d.badgeLv = level;
    if (d.badge) d.badge.setTexture(key);
    else d.badge = scene.add.image(0, 0, key).setDepth(DEPTH.label).setScale(cssPx(scene) * 0.5);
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
    perfRec.ev('view:remove');
    drawn.delete(view.id);
    if (d.pooled) dropSprite(d.sprite); else d.sprite.destroy();
    dropGlow(d.glow); d.mirror?.destroy(); d.eye?.destroy(); d.ballast?.destroy(); d.label?.destroy(); d.badge?.destroy();
    if (d.label?.ntag) spareNameTag(d.label.ntag);
  }

  // ---- effects ---------------------------------------------------------------------------------------------

  // A short-lived glow (metal.glow: an additive halo and, for a few at a time, a light on the metal). `halo`
  // (metres) overrides the halo's size, for a light that should hardly show itself.
  function flash(x, y, color, radius, intensity, life, halo) {
    if (flat) return;
    // Out of sight and out of reach of anything in sight (its light reaches 3 + 1.3 x radius m: render/metal.js
    // glowReach): it would only take one of the few flashes, and one of the fewer that cast light, from those seen.
    if (!onScreen(x * PPM, y * PPM, (4 + 1.3 * radius) * PPM)) return;
    if (flashes.length > 16) {
      // Full: a kill's flash puts out the oldest ordinary one (a lit one first, so it may cast light itself).
      if (!keyFx) return;
      let i = flashes.findIndex((f) => !f.key && f.lit);
      if (i < 0) i = flashes.findIndex((f) => !f.key);
      if (i < 0) return;
      dropGlow(flashes[i].glow); flashes.splice(i, 1);
    }
    // Only a few flashes at a time cast light; the rest are the halo alone.
    const lit = flashes.reduce((n, f) => n + (f.lit ? 1 : 0), 0) < 4;
    const glow = takeGlow(color, radius, { light: lit, intensity, halo });
    glow.setPosition(x * PPM, y * PPM);
    flashes.push({ glow, life, max: life, intensity, lit, key: keyFx > 0 });
  }

  function burst(emitter, x, y, count, tint) {
    if (flat || count < 1 || !onScreen(x * PPM, y * PPM, fxFar())) return;
    emitter.setParticleTint?.(tint);
    const cap = keyFx && emitter.maxAliveParticles;
    if (cap) emitter.maxAliveParticles = cap + count;
    emitter.explode(count, x * PPM, y * PPM);
    if (cap) emitter.maxAliveParticles = cap;
  }

  // Damage numbers are pooled: a Text is a canvas and a GPU texture of its own, too dear to make for every hit.
  // Drawn at the canvas's resolution (crisp on a dense screen), scaled to keep 20 CSS pixels.
  const textPool = [];
  function number(x, y, amount, color) {
    if (texts.length > 30) return;
    const res = scene.game.__res || 1, label = String(Math.max(1, Math.round(amount)));
    let obj = textPool.pop();
    if (obj && obj.style.resolution !== res) { obj.destroy(); obj = null; }
    if (obj) obj.setText(label).setColor(color).setPosition(x * PPM, (y - 0.8) * PPM).setAlpha(1).setVisible(true);
    else {
      obj = scene.add.text(x * PPM, (y - 0.8) * PPM, label, {
        fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: '20px', fontStyle: 'bold',
        color, stroke: '#0b0d10', strokeThickness: 4, resolution: res,
      }).setOrigin(0.5).setDepth(DEPTH.label);
    }
    obj.setScale(cssPx(scene));
    texts.push({ obj, life: 0.8 });
  }

  // The victim's wreck effect (shared/cosmetics.js 'wreck') over the usual blast. (Blackout's own beat is in onFx.)
  function wreckFx(style, x, y, color, q) {
    if (style === 'wreck-confetti') {
      // Scrap in their colour, light and many, tumbling down.
      const n = Math.round(26 * (0.5 + 0.5 * q));
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6, sp = 4 + Math.random() * 9;
        fragment(FRAG_KEYS[i % 3], x, y, Math.cos(a) * sp, Math.sin(a) * sp - 3, 0.04 + Math.random() * 0.07, 1.4 + Math.random() * 1.2, 40, i % 2 ? color : brighten(color));
      }
      burst(embers, x, y, Math.round(30 * q), brighten(color));
    } else if (style === 'wreck-breach') {
      flash(x, y, color, KILL.R * 4.2, 9, 0.55);
      flash(x, y, 0xffffff, KILL.R * 1.6, 8, 0.12);
      ring(x, y, KILL.R * 2.8, color, 0.75, 0.9);
      later.push({ t: 0.1, fn: () => ring(x, y, KILL.R * 1.9, brighten(color), 0.5, 0.8) });
      burst(embers, x, y, Math.round(40 * q), color);
      shake = Math.max(shake, 26);
    } else if (style === 'wreck-blackout') {
      flash(x, y, 0xffffff, KILL.R * 2, 7, 0.16);
    } else if (style === 'wreck-shockwave') {
      // Three rings, one after another, the middle one white.
      for (let i = 0; i < 3; i++) later.push({ t: i * 0.09, fn: () => ring(x, y, KILL.R * (1.6 + i * 1.1), i === 1 ? 0xffffff : color, 0.55, 0.85) });
      flash(x, y, color, KILL.R * 2.4, 6, 0.3);
      shake = Math.max(shake, 18);
    } else if (style === 'wreck-payout') {
      // Gold, whatever their colour: coins of scrap thrown high, and a glitter of embers.
      const n = Math.round(30 * (0.5 + 0.5 * q));
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3, sp = 5 + Math.random() * 10;
        fragment(FRAG_KEYS[i % 3], x, y, Math.cos(a) * sp, Math.sin(a) * sp - 4, 0.04 + Math.random() * 0.05, 1.5 + Math.random() * 1.2, 40, i % 3 ? 0xffd24a : 0xfff2b0);
      }
      burst(embers, x, y, Math.round(36 * q), 0xffe08a);
      flash(x, y, 0xffd24a, KILL.R * 2.2, 5, 0.3);
    }
  }

  // The killer's kill mark (shared/cosmetics.js 'mark') on the wreck they made, in their colour.
  function markFx(style, x, y, by) {
    if (!style) return;
    const kc = client.players.get(by)?.color ?? 0xffd24a;
    if (style === 'mark-ring') {
      for (let i = 0; i < 3; i++) later.push({ t: 0.08 + i * 0.12, fn: () => ring(x, y, 1.2 + i * 0.9, i === 1 ? 0xffffff : kc, 0.4, 0.85) });
    } else if (style === 'mark-bolt') {
      const at = 0.38;   // after the kill's white flash and second detonation
      markArcs.push({ x, y, kc, sx: (Math.random() - 0.5) * 5, t0: performance.now() + at * 1000 });
      later.push({ t: at, fn: () => { flash(x, y, 0xffffff, 6, 4, 0.12); flash(x, y, kc, 7, 3, 0.6); ring(x, y, 2.2, kc, 0.3, 0.8); } });
    } else if (style === 'mark-pyre') {
      // The wreck burns on in their colour: cinders rising off it for a second and a half.
      for (let i = 0; i < 8; i++) later.push({ t: 0.2 + i * 0.16, fn: () => { burst(embers, x + (Math.random() - 0.5) * 1.6, y + (Math.random() - 0.5) * 0.8, 7, i % 2 ? kc : brighten(kc)); if (i % 3 === 0) flash(x, y, kc, 3.5, 2, 0.3); } });
    } else if (style === 'mark-sigil' || style === 'mark-cross') {
      // Their decal's sigil (a chevron with none), or Crossed Out's X, stamped glowing over the wreck: it swells a
      // little and fades.
      const decal = wearOf(by).decal, sig = style === 'mark-cross' ? 'cross' : decal ? COSMETICS[decal].sigil : 'chevron', key = `sigil|${sig}|${kc}`;
      if (!scene.textures.exists(key)) scene.textures.addCanvas(key, sigilCanvas(sig, kc, 128, { outline: false }));
      const img = scene.add.image(x * PPM, y * PPM, key).setDepth(DEPTH.fx).setBlendMode(Phaser.BlendModes.ADD);
      const size = 2.6 * PPM / 128;
      img.setScale(size * 0.7).setAlpha(0.95);
      scene.tweens.add({ targets: img, scale: size * 1.15, alpha: 0, duration: 1500, ease: 'Cubic.easeIn', onComplete: () => img.destroy() });
      flash(x, y, kc, 4, 2, 0.4);
    }
  }

  // A kill's effects, and those it leaves to come (later), are keyed (keyed()).
  function onFx(ev) {
    if (ev.t !== 'kill') return drawFx(ev);
    const l0 = later.length;
    keyed(() => drawFx(ev));
    for (let i = l0; i < later.length; i++) later[i].key = true;
  }
  function drawFx(ev) {
    // A hidden tab draws nothing, but the server keeps sending fx: anything made now would pile up and all go off
    // at once when you come back.
    if (!scene || ev.x == null || document.hidden) return;
    const me = client.me?.pid, near = ev.vol > 0;
    if (!near) return;
    ultra.onFx(ev);
    if (modfx.onFx(ev)) return;   // a module's (magnet, booster, dash, blink, ram, brace): modfx.js draws it
    switch (ev.t) {
      case 'hit': {
        // The sparks are real ones, made by the server (Sim._sparks) and drawn as entities.
        flash(ev.x, ev.y, 0xffd9a0, 2 + Math.min(4, ev.d / 10), 1.2, 0.12);
        if (ev.pid === me) { shake = Math.max(shake, Math.min(22, 4 + ev.d * 0.5)); number(ev.x, ev.y, ev.d, '#ff6b5a'); }
        else if (ev.by === me) number(ev.x, ev.y, ev.d, ev.pid ? '#ffe9a8' : '#9aa3ad');
        break;
      }
      case 'boomLine': atomStrip(ev); break;
      case 'ballZap':
        if (zaps.length < 24) zaps.push({ x1: ev.x, y1: ev.y, x2: ev.x2, y2: ev.y2, life: 0.14, max: 0.14 });
        flash(ev.x2, ev.y2, 0x7fc8ff, 1.6, 1.4, 0.1);
        break;
      case 'boom': {
        if (ev.s === 'atom') { atomize(ev); break; }
        if (ev.s === 'shock') {   // ball lightning: an electric-blue burst, no smoke, arcs crackling out of it
          const r = ev.r || 3;
          blast(ev.x, ev.y, r, { fire: fx.plasma, sparks: fx.arcs, glow: 0x7fc8ff, ember: 0x2a6bff, ring: 0x9fd8ff, smoke: false, cinders: false, reach: ev.w });
          if (arcs.length < 8) arcs.push({ x: ev.x, y: ev.y, r: r * 1.1, life: 0.35, max: 0.35, c1: 0x3a8bff, c2: 0xeaf6ff });
          if (ev.huge) { ring(ev.x, ev.y, r * 1.6, 0xd8eeff, 0.6, 0.8); flash(ev.x, ev.y, 0xeaf6ff, r * 4, 5, 0.6); if (arcs.length < 8) arcs.push({ x: ev.x, y: ev.y, r: r * 1.4, life: 0.7, max: 0.7, c1: 0x3a8bff, c2: 0xffffff }); }
          shake = Math.max(shake, (ev.huge ? 60 : 20) * ev.vol);
          break;
        }
        // Mines, sticky charges, cook-offs, blast rounds: everything that goes off (blast()), by its radius.
        const r = ev.r || 3, n = Math.min(1, r / 5);
        blast(ev.x, ev.y, r, { reach: ev.w });
        shake = Math.max(shake, (16 + 22 * n) * ev.vol);
        break;
      }
      case 'pulseBeam': {
        // A lance of light from the muzzle to what it struck, at once: soft bars that thin and fade (drawLines). The
        // atomizer's is a thinner, brighter flash line, gone in a few frames, with a light along it; its blast
        // follows down the line ('boomLine', then 'boom').
        const raw = ev.c || 0, c = raw <= 1 ? raw : 1 + (raw - 1) * 0.5;   // deep charges grow the picture more slowly
        const ll = ev.atom ? 0.16 : 0.28;
        if (lances.length < 12) {
          lances.push({ x1: ev.x, y1: ev.y, x2: ev.x2, y2: ev.y2, w: ev.atom ? 0.12 + 0.12 * c : 0.14 + 0.3 * c, life: ll, max: ll, atom: !!ev.atom, bars: [fx.bar(), fx.bar(), fx.bar()] });
        }
        flash(ev.x, ev.y, 0xb49bff, 4 + 4 * c, 3, 0.15);
        flash(ev.x2, ev.y2, 0xd8c8ff, 5 + 6 * c, 4, ev.atom ? 0.18 : 0.25);
        if (ev.atom) {
          const L = Math.hypot(ev.x2 - ev.x, ev.y2 - ev.y), k = Math.min(3, Math.floor(L / 14));
          for (let i = 1; i <= k; i++) { const f = i / (k + 1); flash(ev.x + (ev.x2 - ev.x) * f, ev.y + (ev.y2 - ev.y) * f, 0xc8b4ff, 6, 2.4, 0.14, 0.35); }
        } else ring(ev.x2, ev.y2, 1.2 + 2.4 * c, 0xb49bff, 0.3);
        if (ev.pid === me) shake = Math.max(shake, 6 + 12 * c);
        break;
      }
      case 'break': {
        // A prop gives way: a puff of dust and a few chips thrown off it.
        const s = Math.min(2, Math.max(0.6, ev.s || 1));
        puff(ev.x, ev.y, Math.round(6 * smokeQ), 0, -1, { spread: TAU, speed: 2.5 * s, r: 0.2 * s, r1: 0.8 * s, life: 0.8, color: 0x7d6e5c, a: 0.4 });
        for (let i = 0; i < 4; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, sp = 3 + Math.random() * 7;
          fragment(FRAG_KEYS[(i + 1) % 3], ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp, (0.05 + Math.random() * 0.07) * s, 0.6 + Math.random() * 0.5, 24);
        }
        break;
      }
      case 'kill': {
        // A Blackout wreck (shared/cosmetics.js 'wreck'): the reactor gutters out first, and only then does it all go up.
        if (wearOf(ev.pid).wreck === 'wreck-blackout' && !ev.dark) {
          const c0 = client.players.get(ev.pid)?.color ?? 0xffffff;
          flash(ev.x, ev.y, c0, 2.4, 1.4, 0.07);
          later.push({ t: 0.16, fn: () => flash(ev.x, ev.y, c0, 1.8, 0.8, 0.05) });
          puff(ev.x, ev.y, Math.round(5 * smokeQ), 0, -1, { spread: TAU, speed: 0.8, r: 0.25, r1: 0.9, life: 0.6, color: 0x070708, a: 0.7 });
          sparkSpray(ev.x, ev.y, 6, 0, -1, TAU, 1, 3);
          later.push({ t: 0.42, fn: () => onFx({ ...ev, dark: true }) });
          break;
        }
        // A mech coming apart (KILL has the numbers): a big blast (white snap, fire, sparks, cinders, smoke, a shock
        // ring) with an afterglow in its own colour and a second ring in it; a white flash that holds and a light in
        // its colour that lingers; embers of its colour; hot fragments thrown far, trailing smoke and sparks (its big
        // pieces are the server's wrecks: shared/wrecks.js); smaller blasts cooking off, then a second detonation;
        // and a pall of smoke that hangs over the wreck.
        const color = client.players.get(ev.pid)?.color ?? 0xffffff, x = ev.x, y = ev.y, q = smokeQ;
        if (flat) { flatL.ring(x, y, KILL.R * 1.3, color, 0.9); flatL.ring(x, y, KILL.R * 0.6, 0xffffff, 0.3); }
        const mine = ev.by === me && ev.pid !== me, impact = mine && killImpactOn();
        blast(x, y, KILL.R, { glow: color, ember: 0xff6a20, ring: 0xffffff });
        ring(x, y, KILL.R * 1.45, brighten(color), 0.5, 0.55);
        flash(x, y, 0xffffff, KILL.R * 2.6, 6, KILL.FLASH_LIFE);
        flash(x, y, color, KILL.R * 2.2, 2.2, KILL.LINGER);
        burst(embers, x, y, Math.round(KILL.EMBERS * 0.5 * q), color);
        burst(embers, x, y, Math.round(KILL.EMBERS * 0.5 * q), brighten(color));
        const nf = Math.round(KILL.FRAGS * (0.5 + 0.5 * q)), [v0, v1] = KILL.FRAG_V;
        for (let i = 0; i < nf; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.8, sp = v0 + Math.random() * (v1 - v0);
          fragment(FRAG_KEYS[i % 3], x, y, Math.cos(a) * sp, Math.sin(a) * sp - 4, 0.08 + Math.random() * 0.22, 1.1 + Math.random() * 1.2, 30, i % 3 ? 0xa08e84 : color, true, i < nf / 2);
        }
        for (let i = 0; i < 3; i++) {
          const ox = x + (Math.random() - 0.5) * 3, oy = y + (Math.random() - 0.5) * 2.4;
          later.push({ t: 0.12 + i * 0.13 + Math.random() * 0.08, fn: () => blast(ox, oy, 1.7, { few: 0.5, ring: null, glow: 0xffb060 }) });
        }
        // The second detonation: something big inside going up a moment later, heard too.
        const sx = x + (Math.random() - 0.5) * 1.6, sy = y - 0.4 - Math.random() * 0.8, svol = ev.vol, span = ev.pan, smuf = ev.muffle;
        later.push({ t: KILL.SECOND_AT, fn: () => {
          blast(sx, sy, KILL.SECOND_R, { glow: 0xffc070, ring: 0xffe0b0 });
          sound.playFx({ t: 'boom', r: KILL.SECOND_R, vol: Math.min(1, svol) * 0.75, pan: span, muffle: smuf, mine: mine ? 1 : 0 });
          shake = Math.max(shake, (mine ? 18 : 10) * svol);
        } });
        puff(x, y - 0.3, Math.round(KILL.SMOKE * q), 0, -1, { spread: TAU, speed: 1.4, r: 0.5, r1: 2.4, life: KILL.SMOKE_LIFE, color: 0x1c1816, a: 0.5, lift: -0.25 });
        wreckFx(wearOf(ev.pid).wreck, x, y, color, q);
        if (ev.by != null && ev.by !== ev.pid) markFx(wearOf(ev.by).mark, x, y, ev.by);
        const calm = mine && !impact && settings.get('killFx') !== false;   // reduced motion asked for
        shake = Math.max(shake, ev.pid === me ? 46 : impact ? KILL.SHAKE : calm ? KILL.SHAKE * KILL.CALM : 20 * ev.vol);
        // Your kill: a gold ring snapping shut on the wreck, and the impact: a hit-stop, the camera knocked away from
        // the kill and a quick zoom punch that eases back (the HUD's kill confirm and pulse: ui/hud.js).
        if (mine) {
          ring(x, y, 3.2, 0xffd24a, 0.3); ring(x, y, 1.6, 0xffffff, 0.22);
          flash(x, y, 0xffd24a, 10, 3, 0.3);
          if (impact) {
            client.hitStop?.(KILL.HITSTOP_MS);
            const dx = client.focus.x - x, dy = client.focus.y - y, d = Math.hypot(dx, dy) || 1;
            kickX += (dx / d) * KILL.KICK * PPM; kickY += (dy / d) * KILL.KICK * PPM;
            zkT = Math.max(zkT, KILL.PUNCH);
          }
        }
        break;
      }
      case 'shot': {
        if (ev.quiet && ev.pid !== me) break;   // suppressed (guns.js): only its shooter sees the flash
        if (ev.w === 'napalm') {
          // The Flamethrower's nozzle: a tongue of white-hot flame at the root of the jet, no case, no kick (it fires 20
          // times a second). The jet itself is drawn puff by puff (modfx.js).
          const from = client.views.get(client.mechs.get(ev.pid)?.core);
          let dx = from ? ev.x - from.x : 1, dy = from ? ev.y - from.y : 0;
          const dl = Math.hypot(dx, dy) || 1;
          flash(ev.x, ev.y, 0xff8a2a, 3.4, 1.6, 0.07);
          muzzleFlash(ev.x, ev.y, dx / dl, dy / dl, 1.9, 0.26, 0xffa040, 0.08);
          break;
        }
        const energy = ev.w === 'plasma' || ev.w === 'plasmaSine' || ev.w === 'pulse' || ev.w === 'ballLightning', huge = ev.w === 'cannon' || ev.w === 'howitzer' || ev.w === 'ultraUltraShotgun', big = huge || ['sawedOff', 'shotgun', 'ultraShotgun', 'scrapCannon', 'heavy', 'sniper', 'amr', 'railgun'].includes(ev.w);
        flash(ev.x, ev.y, energy ? 0x58e0ff : 0xffc060, huge ? 9 : big ? 6.5 : 4, huge ? 4 : big ? 3 : 2, huge ? 0.16 : big ? 0.12 : 0.08);
        // Which way the barrel points: out from the shooter's core through the muzzle.
        const from = client.views.get(client.mechs.get(ev.pid)?.core);
        let dx = from ? ev.x - from.x : 1, dy = from ? ev.y - from.y : 0;
        const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        muzzleFlash(ev.x, ev.y, dx, dy, huge ? 3.2 : big ? 2.1 : 1.2, huge ? 0.5 : big ? 0.34 : 0.2, energy ? 0x58e0ff : 0xffb030, huge ? 0.11 : 0.07);
        if (ev.w === 'railgun') railShot(ev, dx, dy);
        if (!energy && ev.w !== 'railgun') {   // (a railgun throws no case)
          if (huge) { ring(ev.x, ev.y, 1.6, 0xffd9a0, 0.18); puff(ev.x, ev.y, Math.round(5 * smokeQ), dx, dy, { spread: 1.4, speed: 5, r: 0.18, r1: 0.8, life: 0.6, color: 0x6e6a64, a: 0.4 }); }
          // A spent case flips out of the breech.
          if (from && debris.length < 60) fragment('case', from.x + dx * 0.5, from.y + dy * 0.5, -dx * 2 - dy * 3 + (Math.random() - 0.5) * 2, -dy * 2 - 5 - Math.random() * 2, huge ? 0.14 : big ? 0.1 : 0.06, 0.8, 30);
        }
        // Your own shot already kicked the camera the moment you fired (onFxNow).
        if (ev.pid === me && !ev.heard) kick(ev);
        break;
      }
      case 'spark': if (ev.w === 'rail') railImpact(ev, me); break;   // a railgun slug's first impact (the other sparks are drawn as entities)
      case 'shieldHit': {
        ring(ev.x, ev.y, ev.through ? 1.1 : 0.7, ev.through ? 0xffffff : 0x7fd0ff, 0.2);
        // Your blow on someone's field: a small bright flash where it struck (one at a time under a hose of rounds).
        if (ev.byMe && performance.now() - pingFlashAt > PING_FLASH_MS) { pingFlashAt = performance.now(); flash(ev.x, ev.y, 0xbfeaff, 1.6, 1.4, 0.08); }
        break;
      }
      case 'shieldOn': ring(ev.x, ev.y, 1.2, 0x7fd0ff, 0.25); break;
      case 'shieldOff':
        // Stunned by an energy weapon: a ragged electric flicker where the field was (it is back in 0.3 s).
        if (ev.stun) { ring(ev.x, ev.y, 1.6, 0xb8a0ff, 0.15); ring(ev.x, ev.y, 1.2, 0xe8f4ff, 0.1); if (ev.byMe) flash(ev.x, ev.y, 0xb8a0ff, 3, 1.6, 0.12); }
        else if (ev.broke) {
          ring(ev.x, ev.y, 2, 0x7fd0ff, 0.4);
          if (ev.byMe) { ring(ev.x, ev.y, 3, 0xdff4ff, 0.3); flash(ev.x, ev.y, 0x9fe0ff, 5, 2.4, 0.2); }   // you broke it
        }
        break;
      case 'scram': ring(ev.x, ev.y, 2.2, 0x9fe8ff, 0.35); break;   // the reactor dumped every part's heat
      case 'slash': case 'strike':
        if (!ev.heard) startCut(ev);   // your own cut was drawn the moment you made it (onFxNow)
        break;
      case 'pulse': ring(ev.x, ev.y, ev.r, 0x7fd8ff, 0.3); flash(ev.x, ev.y, 0x7fd8ff, ev.r * 1.5, 2, 0.25); break;
      case 'slamLand': ring(ev.x, ev.y + 0.4, Math.min(6, 1.5 + ev.s / 5), 0xffe0b0, 0.3); if (ev.pid === me) shake = Math.max(shake, 10 + ev.s / 2); break;
      case 'thrust': {
        embers.setParticleTint?.(0xff8a3a);
        embers.emitParticleAt((ev.x - ev.dx * 0.7) * PPM, (ev.y - ev.dy * 0.7) * PPM, 4);
        break;
      }
      case 'flameout': puff(ev.x, ev.y, Math.round(5 * smokeQ), 0, -1, { spread: 2, speed: 2, r: 0.15, r1: 0.6, life: 0.8, color: 0x555b63, a: 0.45 }); break;
      case 'grappleHit':
        flash(ev.x, ev.y, 0x9dffb0, 2.5, 1.2, 0.15);
        if (ev.id && ev.lx != null) hooked.set(ev.pid, { id: ev.id, lx: ev.lx, ly: ev.ly }); else hooked.delete(ev.pid);
        break;
      case 'grappleFire': case 'grappleOff': hooked.delete(ev.pid); break;
      case 'harpoonHit': {
        // The Harpoon spearing a mech: a hot flash, a tight ring and sparks thrown back along the line (ev.a points
        // from the barb towards the one who threw it).
        const dx = Math.cos(ev.a || 0), dy = Math.sin(ev.a || 0), q = smokeQ < 1 ? 0.5 : 1;
        flash(ev.x, ev.y, 0xffb070, 3.5, 2.2, 0.12);
        ring(ev.x, ev.y, 1.3, 0xff7a3a, 0.22);
        sparkSpray(ev.x, ev.y, Math.round(12 * q), dx, dy, 1.1, 8, 28);
        if (ev.pid === me) shake = Math.max(shake, 8);
        break;
      }
      case 'mineArm': flash(ev.x, ev.y, 0xff3b30, 2, 1.5, 0.2); break;
      case 'biome': driftFx.event(ev); break;   // what only one biome of the Drift does (render/biomes/)
      case 'steam': {
        if (bursts.length < 8) bursts.push({ x: ev.x, y: ev.y, h: ev.h || 18, life: ev.dur || 1, acc: 0, jet: 0 });
        // The blast breaking out of the grate: a ring off the floor and steam thrown out along it both ways.
        const q = smokeQ < 1 ? 0.5 : 1;
        ring(ev.x, ev.y, 1.7, 0xe8eef2, 0.28, 0.4);
        puff(ev.x, ev.y - 0.15, Math.round(4 * q), 1, -0.25, STEAM_SKIRT);
        puff(ev.x, ev.y - 0.15, Math.round(4 * q), -1, -0.25, STEAM_SKIRT);
        break;
      }
    }
  }

  // The camera kick of a shot: heavier guns kick harder.
  function kick(ev) {
    if (ev.w === 'napalm') { shake = Math.max(shake, 1.5); return; }   // a hose, not a gun: barely a tremor
    if (ev.w === 'railgun') { shake = Math.max(shake, 46); punch = Math.max(punch, 0.04); return; }
    const huge = ev.w === 'cannon' || ev.w === 'howitzer' || ev.w === 'ultraUltraShotgun', big = huge || ['sawedOff', 'shotgun', 'ultraShotgun', 'scrapCannon', 'heavy', 'sniper', 'amr'].includes(ev.w);
    shake = Math.max(shake, huge ? 22 : big ? 12 : 5);
    if (big) punch = Math.max(punch, huge ? 0.035 : 0.015);
  }

  // One of my own actions, the moment the local sim does it (the picture follows with the server's copy): a shot
  // kicks the camera on the click.
  function onFxNow(ev) {
    if (!scene || document.hidden) return;
    if (ev.t === 'shot') kick(ev);
    else if (ev.t === 'slash' || ev.t === 'strike') startCut(ev);
  }

  // A katana technique (the fx payload carries only the mech's pid; its blades are found by that). An Iaido's
  // blade really goes round (shared/parts/weapons/katana.js); the trail is drawn behind it.
  function startCut(ev) {
    if (!scene || slashes.length >= 16) return;
    const color = brighten(client.players.get(ev.pid)?.color ?? 0x6fd0ff), mine = ev.pid === client.me?.pid, f = ev.f || 1;
    if (ev.t === 'slash') {
      // The blade is seen going round; the trail is drawn behind its edge at the pace the sim carries it.
      const SLASH_SWEEP = ev.d || 0.25, turn = ev.turn || Math.PI * 2, tail = 0.3, max = SLASH_SWEEP + 0.4 + tail, w = Math.min(0.6, 0.1 + ev.r * 0.075);
      slashes.push({ x: ev.x, y: ev.y, r: ev.r, f, a: ev.a || 0, w, color, life: max, max, sweep: SLASH_SWEEP, turn, twin: !!ev.twin, pid: ev.pid, prog: 0, tail });
      flash(ev.x, ev.y, 0xe6f7ff, Math.min(5, ev.r * 0.7), 2.2, 0.12);
      // Sparks and streaks along the edge, thrown the way it was going.
      for (let i = 0; i < 14 && cutSparks.length < 80; i++) {
        const th = (ev.a || 0) + f * Math.random() * turn, sp = 14 + Math.random() * 20;
        cutSparks.push({ x: ev.x + Math.cos(th) * ev.r, y: ev.y + Math.sin(th) * ev.r, vx: -Math.sin(th) * f * sp, vy: Math.cos(th) * f * sp, wait: (th - (ev.a || 0)) * f / turn * SLASH_SWEEP,
          life: 0.18 + Math.random() * 0.2, max: 0.36, len: 0.5 + Math.random() * 0.8, color: Math.random() < 0.5 ? 0xffffff : color });
      }
      if (mine) shake = Math.max(shake, 7);
    } else {
      slashes.push({ x1: ev.x, y1: ev.y, x2: ev.x2, y2: ev.y2, tx: ev.tx, ty: ev.ty, f, color, life: 0.4, max: 0.4 });
      burst(embers, ev.x, ev.y, 10, client.players.get(ev.pid)?.color ?? 0xffffff);
      flash(ev.tx, ev.ty, 0xdff4ff, 4.5, 3, 0.18);
      for (let i = 0; i < 12 && cutSparks.length < 80; i++) {
        const th = Math.random() * Math.PI * 2, sp = 8 + Math.random() * 18;
        cutSparks.push({ x: ev.tx, y: ev.ty, vx: Math.cos(th) * sp, vy: Math.sin(th) * sp, wait: 0, life: 0.15 + Math.random() * 0.2, max: 0.35, len: 0.6 + Math.random() * 0.7, color: Math.random() < 0.5 ? 0xffffff : color });
      }
      if (mine) shake = Math.max(shake, 16);
    }
  }
  // A player's colour pushed towards white, so a rim reads as light.
  function brighten(c) {
    const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255, m = (v) => Math.round(v + (255 - v) * 0.35);
    return (m(r) << 16) | (m(g) << 8) | m(b);
  }

  // On the stage's game the arena is a scene of its own (created right here, synchronously), and the stage scene
  // sleeps until it is gone again; otherwise a game of its own.
  const sceneKey = 'arena' + (++arenas);
  let game;
  if (stage) {
    game = stage.game;
    game.__resCtl?.setQuality(quality);   // (booted with the quality of its day)
    stage.enter();
    try { game.scene.add(sceneKey, Arena, true); } catch (e) { metal?.destroy(); game.scene.remove(sceneKey); stage.leave(); throw e; }
  } else { game = new Phaser.Game(gameConfig(parent, Arena)); game.__resCtl = installResolution(game, quality); }

  return {
    setQuality(q) {
      metal?.setQuality(q); game.__resCtl?.setQuality(q); smokeQ = q === 'high' || q === 'ultra' ? 1 : 0.4; smokeLimits();
      flat = q === 'minimal'; applyFlat();
      ultraOn = q === 'ultra';
    },
    destroy() {
      perfRec.detach();
      // The labels' textures are the game's (the stage's game outlives the match): they go once the scene has.
      const ntagKeys = [...ntagSpare.values()].map((n) => n.key);
      for (const d of drawn.values()) if (d.label?.ntag) ntagKeys.push(d.label.ntag.key);
      ntagSpare.clear();
      for (const [type, fn] of offs) type === 'setting' ? fn() : client.off(type, fn);
      client.input = null; client.onViewAdd = null; client.onViewRemove = null;
      input?.destroy();
      game.canvas?.removeEventListener('wheel', onWheel);
      removeEventListener('resize', onPageResize);
      removeEventListener('scroll', onPageResize, true);
      game.scale.off('resize', onPageResize);
      saveZoom();
      parent.classList.remove('aiming');
      driftFx?.destroy();
      metal?.destroy();
      queue.clear(LANE.now);
      if (stage) {
        game.scale.off('resize', fitCamera); game.scene.remove(sceneKey); stage.leave();
        for (const key of ntagKeys) if (game.textures.exists(key)) game.textures.remove(key);
      } else game.destroy(true);
    },
  };
}

let arenas = 0;

const gameConfig = (parent, scene) => ({
  type: Phaser.WEBGL, parent, backgroundColor: '#07090c', banner: false,
  scale: { mode: Phaser.Scale.RESIZE, width: parent.clientWidth || innerWidth, height: parent.clientHeight || innerHeight },
  render: { antialias: true, powerPreference: 'high-performance', ...MetalRenderer.renderConfig },
  input: { keyboard: false, mouse: false, touch: false, gamepad: false },
  audio: { noAudio: true },
  scene,
});

/**
 * Boot the game ahead of the first match, hidden behind the hangar (#game is invisible outside a match), with a
 * scene of its own, 'stage', that draws nothing. public/js/warm.js does this on hangar entry; startScene then
 * joins this game instead of making one, so Phaser's boot, the shaders and every texture baked meanwhile are
 * ready when the pilot drops in. The game loop sleeps whenever nothing needs drawing.
 *
 * Resolves with the stage:
 *   game, scene      the Phaser.Game and its 'stage' scene (asleep while a match is on)
 *   metal            a MetalRenderer on the stage scene, on the session's store (no backdrop)
 *   store            the session's MetalStore (render/store.js): every texture, kept across matches
 *   queue            the BakeQueue the warm-up fills and the arena drains
 *   inMatch          true while an arena is running on this game
 *   awake(on)        keep the loop running (and the stage drawing) while some caller needs frames; counted
 *   warmShaders()    draw one frame of every kind of thing the arena draws, so the GPU programs are compiled
 *                    (and the atlases uploaded) now; resolves when it has been drawn
 *   warming          true while those frames are being drawn (their objects sit in the middle of the stage's
 *                    camera, so ui/preview-stage.js, which borrows that camera in the hangar, skips them)
 *   enter(), leave() used by startScene
 */
export function bootStage(parent, { quality = 'high' } = {}) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    let game = null;
    class Stage extends Phaser.Scene {
      constructor() { super({ key: 'stage' }); }
      create() {
        try {
          const t = performance.now();
          const metal = new MetalRenderer(this, { quality, store: true, backdrop: false });
          perfLog('stage: renderer', t);
          perfLog('stage: Phaser boot to ready', t0);
          resolve(makeStage(game, this, metal));
        } catch (e) {
          reject(e);
          setTimeout(() => game.destroy(true));
        }
      }
    }
    try { game = new Phaser.Game(gameConfig(parent, Stage)); game.__resCtl = installResolution(game, quality); } catch (e) { reject(e); }
  });
}

function makeStage(game, scene, metal) {
  let wants = 0, borrowed = false;
  const sleepIfIdle = () => { if (!wants && !stage.inMatch) game.loop.sleep(); };
  const stage = {
    game, scene, metal, store: metal.store, queue: new BakeQueue(), inMatch: false, warming: false,
    awake(on) { wants = Math.max(0, wants + (on ? 1 : -1)); if (wants) game.loop.wake(); else sleepIfIdle(); },
    enter() {
      stage.inMatch = true;
      if (!borrowed) game.scene.sleep('stage');
      else game.scene.bringToTop('stage');
      game.loop.wake();
    },
    // The hangar's preview drawing in a match (the Esc or between-lives overlay): the stage scene wakes and draws
    // over the arena, in the corner the preview copies (the overlay hides the whole canvas meanwhile).
    borrow(on) {
      borrowed = !!on;
      if (!stage.inMatch) return;
      if (on) { game.scene.wake('stage'); game.scene.bringToTop('stage'); } else game.scene.sleep('stage');
    },
    leave() {
      stage.inMatch = false;
      game.scene.wake('stage');
      sleepIfIdle();
      stage.onLeave?.();
    },
    warmShaders() {
      if (stage.inMatch) return Promise.resolve(false);
      const t = performance.now();
      const objs = warmFrame(scene, metal);
      stage.warming = true;
      return new Promise((resolve) => {
        let frames = 0;
        const done = () => {
          if (++frames < 2) return;
          game.events.off('postrender', done);
          for (const o of objs) o.destroy();
          stage.warming = false;
          stage.awake(false);
          perfLog('stage: shader warm frames', t);
          resolve(true);
        };
        game.events.on('postrender', done);
        stage.awake(true);
      });
    },
  };
  // The loop started with the game; nothing needs it until the warm-up or a match does.
  game.events.once('postrender', () => sleepIfIdle());
  return stage;
}

// One of each kind of thing the arena draws, in the middle of the stage's view: a lit metal sprite and a glowing
// emissive, terrain quads, a glow with a light, filled and stroked graphics, particles and text. Drawing it once
// compiles their GPU programs (the camera's bloom filter's too, in high quality). Returns what to destroy after.
function warmFrame(scene, metal) {
  const cam = scene.cameras.main, x = cam.scrollX + cam.width / 2, y = cam.scrollY + cam.height / 2;
  const objs = [];
  const box = [{ t: 'poly', pts: [[-0.4, -0.3], [0.4, -0.3], [0.4, 0.3], [-0.4, 0.3]] }];
  metal.texture('warm|box', box, { metal: 'steel', rust: 0.3 });
  objs.push(metal.sprite('warm|box').setPosition(x, y).setDepth(20));
  objs.push(metal.emissive('warm|dot', [{ t: 'circle', r: 0.1 }], 0xffffff).setPosition(x + 20, y).setDepth(21));
  const s = 1 / PPM;
  objs.push(metal.terrain([[[x * s - 2, y * s + 1], [x * s + 2, y * s + 1], [x * s + 2, y * s + 2], [x * s - 2, y * s + 2]]], TERRAIN_FINISH, { cell: 4 }));
  const glow = metal.glow(0xffa040, 2, { light: true, intensity: 1 });
  glow.setPosition(x, y);
  objs.push(glow);
  const g = scene.add.graphics().setDepth(39);
  g.fillStyle(0xffffff, 0.5).fillCircle(x, y, 10).fillPoints([{ x, y }, { x: x + 8, y }, { x, y: y + 8 }], true);
  g.lineStyle(2, 0xffffff, 0.5).lineBetween(x, y, x + 30, y + 10).strokeCircle(x, y, 14);
  objs.push(g);
  fxTextures(scene);   // the effect textures, uploaded now; they stay with the game for the arena
  const p = scene.add.particles(0, 0, FX_TEX.ember, { speed: 50, lifespan: 500, blendMode: 'ADD', emitting: false }).setDepth(60);
  p.explode(4, x, y);
  objs.push(p);
  const sm = scene.add.particles(0, 0, FX_TEX.puff, { frame: 'f0', speed: 20, lifespan: 500, emitting: false }).setDepth(60);
  sm.explode(2, x, y);
  objs.push(sm);
  objs.push(scene.add.image(x, y, FX_TEX.bar).setBlendMode(Phaser.BlendModes.ADD).setDepth(60));
  objs.push(scene.add.text(x, y, '0', { fontFamily: 'sans-serif', fontSize: '15px', color: '#ffffff', stroke: '#0b0d10', strokeThickness: 4 }).setDepth(70));
  return objs;
}
