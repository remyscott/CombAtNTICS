// What the modules on every mech are doing, drawn on it (scene.js calls draw() each frame from drawStates and hands
// it the module events first: onFx). All of it textured: pooled additive images laid fresh each frame (render/fx.js
// img/place) and particle sprays, no filled vector shapes. Lines stay only where a line is the thing (the grapple's
// rope is drawn by scene.js). Everything comes off the drawn timeline: status flags (FLAG.SHIELD, REPAIR, MAGNET) and
// events as the past reaches them, on the mech's core as it is drawn. Nothing here allocates per frame once its
// pools have grown; counts follow the quality setting.
//
//   idle            a faint light on each fitting's lit point (render/modlooks.js): the magnet's pole gap, the
//                   shield's orb, the nanobots' canister; brighter while the module works
//   shield field    a bubble (fx-bubble) at the field's true radius in the variant's colour; a Riot Plate's field
//                   is the arc of it its plate covers (120 degrees, where the plate faces)
//   repair          a soft green glow on the hull and motes orbiting it that dive in to work; the Hive also shows the
//                   4 m ring it mends inside, the Scavenger a stream of motes from the prop it is eating, Vampire
//                   Nanites are red
//   electromagnet   the cone it pulls in (fx-cone, baked for the sim's HALF_ANGLE, scaled to its range, the 'magnet' event's r, so a Long Cone shows true): strongest at
//                   the mech, fading to nothing at the true range; pulses and streaks of light running inwards along
//                   it; a tether of light and a glow on each thing in the cone (what is being hauled)
//   rocket booster  a blue-white jet out of the side of the hull away from the thrust, its light on the metal, a thin
//                   exhaust trail
//   dash            a flame kick and sparks thrown back from the burst, a small shock ring; Blink: a streak of light
//                   from where it left to where it arrived; Ram: an impact flash and sparks
//   flamethrower    its puffs (kind.flame, entities of their own): billowing fire, white-hot at the nozzle and dark red
//                   where it dies, as wide as what it burns; smoke off the end of it
//   flame exhaust   a rover's nitro with that mod: fire as far and as wide behind it as it burns (rover.js FLAME_*)
//   dynamo hubs     a rover's wheel hubs lit by its speed (rover.js dynamoShare): a blue-white glow and spokes of
//                   light turning with each wheel, arcs crackling from the hubs to the chassis near full, a green
//                   shimmer on the hull while it mends
//   aegis brace     a flash along the plate's arc (the Wide Plate's wider one too: PLATE_KINDS) as it locks rigid
// None of it is drawn on someone else's cloaked mech (ctx.hidden: cloakfx.js), its events included.
import { FLAG } from '/shared/constants.js';
import { PARTS } from '/shared/parts/index.js';
import { RANGE as MAG_RANGE, HALF_ANGLE as MAG_HALF, MIN_REACH as MAG_MIN } from '/shared/parts/modules/magnet.js';
import { RADIUS as PLATE_R, PLATE_KINDS } from '/shared/parts/modules/shield.js';
import { FLAME_REACH, FLAME_R, dynamoShare } from '/shared/parts/bodies/rover.js';
import { FX_TEX, FX_SIZE, SHEET, coneTex, shieldArcTex } from './render/fx.js';
import { glowColor } from './ultrafx.js';
import { WIND, windOf } from '/shared/parts/weapons/guns.js';
import { fittingLights } from './render/modlooks.js';
import { createActiveFx } from './activefx.js';

const TAU = Math.PI * 2;
const RIOT_HALF = Math.PI / 3;   // shared/parts/modules/shieldgen.js RIOT_ARC: 60 degrees either side of the plate
const MAG_COLOR = 0xb07cff, MAG_LIGHT = 0xe2ccff;
const SHIELD_LOOK = {            // bubble tint and strength by variant
  shield: [0x4aa8ff, 0.8], shieldHard: [0x6f8cff, 0.85], shieldFortress: [0x4a72ff, 0.95], shieldMirror: [0xd2e6ff, 0.8], shieldRiot: [0x7fd0ff, 0.9],
};
const REPAIR_LOOK = { repair: [0x7dff8a, 6], repairSwarm: [0x7dff8a, 9], repairHive: [0x9dffa0, 9], repairScavenger: [0xb8ff7d, 6], repairVampire: [0xff4a5a, 6] };
const IDLE = { magnet: MAG_COLOR, shield: 0x7fc8ff, repair: 0x6fe39a, afterburner: 0x7fc8ff };
// The actives' fittings (activefx.js): a light that is lit once the active is ready again, by part id.
const READY = { fieldBurst: 0x8fd8ff, overcharge: 0xffa848, emergencyPatch: 0xff6a4a, emp: 0xb89cff, sawRing: 0xe6eef6, slam: 0xffc070, recall: 0x7fe8ff };
const BURN_HOLD_MS = 150;        // a booster's jet stays lit this long after its last 'burn' (they come every 5 ticks)
const MAG_HOLD_MS = 400;         // an electromagnet's aim is trusted this long after its last 'magnet' (every 8 ticks)
const MODULE_EVENTS = new Set(['magnet', 'burn', 'dash', 'blink', 'ram', 'brace', 'onFire', 'propFire', 'repairOn']);   // the events onFx draws
// Burning (guns.js 'burn': incendiary rounds, Dragon's Breath, the Flamethrower): 'onFire' comes on every pulse (6 a
// second) with the damage a second it is burning at. The fire is drawn by that, eased: FIRE_REF of it is a full blaze (k 1), and it
// grows past that, more slowly, to FIRE_MAX. It dies down over FIRE_FADE_MS once the pulses stop.
const FIRE_REF = 30, FIRE_MAX = 1.8, FIRE_HOLD_MS = 260, FIRE_FADE_MS = 450;
const FIRE_RISE = 8;             // m/s the flames rise at, against the wind of the mech's going

// A flame puff's colour over its life (0..1): white-hot at the nozzle, yellow, orange, then a dull red.
const PUFF_HEAT = [[0, 0xffe9b0], [0.16, 0xffc050], [0.42, 0xff8020], [0.75, 0xe0480e], [1, 0x9a2808]];
const PUFF_SPRITES = 200;        // the most puff images at once (two a puff, 13 puffs alive a thrower)
const PUFF_BUSY = 26;            // puffs on screen (two throwers' worth) past which their smoke and cinders thin out
const FIRE_BUSY = 2;             // things burning on screen past which each one's particles thin out (by the root of it)
// (Nothing made per call: this runs twice a puff, every frame.)
const lerpCh = (a, b, k, s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
function heatColor(t) {
  let i = 1;
  while (i < PUFF_HEAT.length - 1 && PUFF_HEAT[i][0] < t) i++;
  const p0 = PUFF_HEAT[i - 1], p1 = PUFF_HEAT[i], a = p0[1], b = p1[1], k = Math.max(0, Math.min(1, (t - p0[0]) / (p1[0] - p0[0])));
  return (lerpCh(a, b, k, 16) << 16) | (lerpCh(a, b, k, 8) << 8) | lerpCh(a, b, k, 0);
}
/** How far through its life (0..1) a flame puff's view is, from when it was first seen. */
export const puffAge = (view, now) => Math.min(1, (now - (view.seenAt ??= now)) / (view.kind.flame.ttl * 1000));

const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const angleDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; };

/**
 * ctx: { scene, client, fx, PPM, DEPTH, q() (1 full quality, 0.4 low), onScreen(xPx, yPx, marginPx), lamp(key, color,
 * xPx, yPx, intensity, opts), puff(x, y, n, dx, dy, o), flash(x, y, color, r, intensity, life), ring(x, y, r, color,
 * life, a), sparkSpray(x, y, n, dx, dy, spread, v0, v1), embers (the scene's ember emitter), brighten(color),
 * shake(px), lightsOf(pid) (their light colour or null), hidden(pid) (a cloaked mech that is not yours), shieldHeat(pid) (0..1: how hot Ultra has its field) } (metres
 * unless it says px). Returns { draw(now, dt), onFx(ev) -> true when it was a module's }.
 */
export function createModuleFx(ctx) {
  const { scene, client, fx, PPM, DEPTH } = ctx;
  const cone = coneTex(scene, MAG_HALF), coneArc = coneTex(scene, MAG_HALF, true);
  const riotArc = shieldArcTex(scene, RIOT_HALF), braceArcs = {};   // aegis plate kind -> the arc texture of its span
  for (const [name, span] of Object.entries(PLATE_KINDS)) braceArcs[name] = shieldArcTex(scene, span);
  const D_FIELD = DEPTH.part - 1, D_IDLE = DEPTH.core + 0.7, D_OVER = DEPTH.proj - 0.5, D_JET = DEPTH.part - 0.5;
  const magnets = new Map();       // pid -> { a (aim of the last event), sa (drawn, eased), r (its range, m), t (ms of the last event) }
  const burners = new Map();       // pid -> { dx, dy (thrust), sx, sy (drawn, eased), until (ms), acc (trail puffs) }
  const streaks = [];              // Blink: { x1, y1, x2, y2, color, life, max, bars }
  const braces = [];               // Aegis Plate braced: { pid, life, max }
  const dynamos = new Map();       // pid -> { x, y (px last frame), vx, vy (m/s, eased), k (share drawn, eased) }
  const fires = new Map();         // pid -> { r (target damage a second), k (drawn, eased), t (ms of the last pulse), acc: [fire, smoke, cinders, licks] }
  const propFires = new Map();     // ent id -> the same, for a burning crate (m: a stand-in mech of that one part)
  const JET = { sj: 0.1 };         // reused particle specs
  const actives = createActiveFx(ctx);
  const TRAIL = { spread: 0.5, speed: 2.5, r: 0.06, r1: 0.32, life: 0.45, color: 0x8aa0b8, a: 0.22 };
  const BURN_PUFF = { spread: 1.4, speed: 3, r: 0.12, r1: 0.6, life: 0.5, color: 0x9aa6b4, a: 0.35 };   // a booster lighting up
  const DASH_PUFF = { spread: 1.1, speed: 4, r: 0.14, r1: 0.65, life: 0.45, color: 0x9aa4ae, a: 0.28 };
  // What the lamps are made with (ctx.lamp reads these only when it makes one), kept rather than built every frame.
  const LAMP_MAG = { radius: 0.4, reach: 2.6, halo: 0.3 }, LAMP_JET = { radius: 0.5, reach: 3, halo: 0.35 }, LAMP_EXHAUST = { radius: 0.6, reach: 3.5, halo: 0.35 };
  const LAMP_FIRE = { radius: 0.5, reach: 3, halo: 0.15 }, LAMP_STREAM = { radius: 0.6, reach: 5, halo: 0.12 };
  const streams = new Map();       // a flamethrower's jet, by its owner's pid: { x, y, w (sums over its puffs, by heat), f (the frame it was fed), key }
  let frameNo = 0, puffsSeen = 0, firesSeen = 0, fireK = 1;   // last frame's puffs and fires on screen; the share of its particles each fire makes

  // What a mech's loadout means here, worked out once per loadout.
  // The fittings' idle lights take the pilot's light colour (shared/cosmetics.js 'lights', ctx.lightsOf) when they wear one.
  function infoOf(m, pid) {
    const own = ctx.lightsOf?.(pid) ?? null;
    if (m.modfx?.loadout === m.loadout && m.modfx.own === own) return m.modfx;
    const mods = m.loadout?.modules || [];
    const shieldId = mods.find((id) => PARTS[id]?.meta.family === 'shield');
    const repairId = mods.find((id) => PARTS[id]?.meta.family === 'repair');
    const lights = fittingLights(m.loadout).map((l) => ({ ...l, color: READY[l.id] ?? IDLE[l.family] ?? 0, ready: l.id in READY })).filter((l) => l.color);
    if (repairId === 'repairVampire') for (const l of lights) if (l.family === 'repair') l.color = 0xff4a5a;
    if (own != null) for (const l of lights) l.color = own;
    m.modfx = {
      loadout: m.loadout, lights, own,
      field: shieldId ? PARTS[shieldId].meta.radius || 1.6 : 1.6, shield: SHIELD_LOOK[shieldId] || SHIELD_LOOK.shield, riot: shieldId === 'shieldRiot', plate: null,
      repair: REPAIR_LOOK[repairId] || REPAIR_LOOK.repair, hive: PARTS[repairId]?.meta.range || 0, reach: repairId === 'repairScavenger' ? PARTS[repairId].meta.reach : 0,
      emberAcc: 0,
      // Flame Exhaust: metres from the core to the back of the chassis, where its fire starts (0: not fitted).
      dynamo: !!m.loadout?.mods?.body?.includes('dynamo'),
      exhaust: m.loadout?.mods?.body?.includes('flameExhaust') ? PARTS[m.loadout.body]?.meta.spec?.len ?? 0.72 : 0,
    };
    return m.modfx;
  }

  // A soft round light (the ember texture) `r` metres across its glow.
  const glow = (d, x, y, r, color, alpha) => fx.place(fx.img(FX_TEX.ember, d), x, y, 0, (r * PPM) / FX_SIZE.ember, (r * PPM) / FX_SIZE.ember, color, alpha);
  // A tongue of flame (the flame texture) rooted at (x, y) px, `len` px long and `w` px across, along `rot`.
  const flame = (x, y, rot, len, w, tint, a) => fx.place(fx.img(FX_TEX.flame, D_JET), x, y, rot, len / FX_SIZE.flameW, w / FX_SIZE.flameH, tint, a, 0.03, 0.5);
  // A soft bar of light from (x1, y1) to (x2, y2), px, `w` px across.
  const beam = (d, x1, y1, x2, y2, w, color, alpha) => {
    const L = Math.hypot(x2 - x1, y2 - y1);
    return fx.place(fx.img(FX_TEX.bar, d), x1, y1, Math.atan2(y2 - y1, x2 - x1), Math.max(1, L) / FX_SIZE.barW, Math.max(0.05, w / FX_SIZE.barH), color, alpha, 0, 0.5);
  };

  function draw(now, dt) {
    const q = ctx.q(), t = now / 1000;
    frameNo++;
    fireK = 1 / Math.sqrt(Math.max(1, firesSeen / FIRE_BUSY)); firesSeen = 0;
    for (const [pid, m] of client.mechs) {
      const core = client.views.get(m.core);
      if (!core?.ready || core.hidden || core.dieAt || ctx.hidden?.(pid)) continue;
      const X = core.x * PPM, Y = core.y * PPM, s = core.scale || 1;
      if (!ctx.onScreen(X, Y, Math.max(MAG_RANGE * s, magnets.get(pid)?.r || 0) * PPM + 2 * s * PPM)) continue;
      const info = infoOf(m, pid), f = m.flags || 0, ca = Math.cos(core.a || 0), sa = Math.sin(core.a || 0);
      const near = ctx.onScreen(X, Y, 4 * s * PPM), b = burners.get(pid), burning = !!b && now < b.until;
      // Idle lights on the fittings, brighter while their module works.
      if (near) for (const l of info.lights) {
        if (l.ready) {
          // An active's light: dark just after use, coming up as it cools, steady and bright once it is ready.
          const r = actives.readiness(pid, l.id, m), lx = X + (l.x * ca - l.y * sa) * PPM, ly = Y + (l.x * sa + l.y * ca) * PPM;
          glow(D_IDLE, lx, ly, (r >= 1 ? 0.4 : 0.22) * s, l.color, r >= 1 ? 0.7 : 0.08 + 0.2 * r);
          continue;
        }
        const on = l.family === 'magnet' ? f & FLAG.MAGNET : l.family === 'shield' ? f & FLAG.SHIELD : l.family === 'repair' ? f & FLAG.REPAIR : burning;
        const lx = X + (l.x * ca - l.y * sa) * PPM, ly = Y + (l.x * sa + l.y * ca) * PPM;
        const pulse = 0.5 + 0.5 * Math.sin(t * 2.1 + pid * 1.7 + l.index * 2);
        glow(D_IDLE, lx, ly, (on ? 0.42 : 0.24) * s, l.color, on ? 0.75 + 0.2 * pulse : 0.14 + 0.1 * pulse);
      }
      if (f & FLAG.SHIELD) drawShield(pid, info, X, Y, s, now);
      if (f & FLAG.REPAIR && near) drawRepair(pid, m, info, core, X, Y, s, t, dt, q);
      if (f & FLAG.MAGNET) drawMagnet(pid, core, X, Y, s, t, dt, q, now);
      if (burning && near) drawJet(pid, b, X, Y, s, dt, q);
      if (f & FLAG.NITRO && info.exhaust && near) drawExhaust(pid, m, info, core, X, Y, s);
      if (info.dynamo) drawDynamo(pid, m, core, X, Y, s, ca, sa, t, dt, near);
      const fire = fires.get(pid);
      if (fire) drawFire(pid, fire, m, X, Y, s, t, dt, q, now);
    }
    // Wood alight (props.js 'propFire'): the same fire, standing on the crate.
    for (const [id, o] of propFires) {
      const v = client.views.get(id);
      if (now - o.t > FIRE_HOLD_MS + FIRE_FADE_MS * 2 || !v || v.dieAt) { propFires.delete(id); continue; }
      if (v.ready && !v.hidden) drawFire(-id, o, o.m, v.x * PPM, v.y * PPM, v.scale || 1, t, dt, q, now);
    }
    drawPuffs(now, dt, q);
    for (const pid of magnets.keys()) if (!client.mechs.has(pid)) magnets.delete(pid);
    for (const [pid, o] of fires) if (now - o.t > FIRE_HOLD_MS + FIRE_FADE_MS * 2 || !client.mechs.has(pid)) fires.delete(pid);
    for (const pid of dynamos.keys()) if (!client.mechs.has(pid)) dynamos.delete(pid);
    for (const [pid, b] of burners) if (now > b.until + 1000 || !client.mechs.has(pid)) burners.delete(pid);
    drawStreaks(dt);
    drawBraces(dt);
    actives.draw(now, dt);
  }

  // The Flamethrower's puffs: each a pair of fire blobs turning against each other, as wide as what it burns, and near
  // the nozzle a tongue along its flight, so the stream reads as a jet. Smoke and cinders come off the far end.
  const PUFF_SMOKE = { dir: -Math.PI / 2, spread: 1.4, tint: 0x1c1816, tint2: 0x3c342e, fin: 0.25, drag: 1.4, v0: 0.4 * PPM, v1: 1.4 * PPM, life0: 0.5, life1: 0.9, a: 0.26, lift: -2.5 * PPM };
  const PUFF_CINDER = { dir: -Math.PI / 2, spread: 2.4, s0: 0.4, s1: 0.12, drag: 1, v0: 2 * PPM, v1: 6 * PPM, life0: 0.35, life1: 0.8 };
  // One of a puff's fire blobs (a function of its own: nothing is made per puff).
  function puffBlob(v, x, y, k, rot, r, tint, al) {
    const im = fx.img(FX_TEX.fire, D_OVER, PUFF_SPRITES);
    if (!im) return;
    im.setFrame(SHEET[(v.id + k) & 3]);
    fx.place(im, x, y, rot, r / FX_SIZE.puff, r / FX_SIZE.puff, tint, al);
  }
  function drawPuffs(now, dt, q) {
    if (fx.off) return;   // minimal graphics draws them as plain discs (scene.js drawFlat)
    // With many jets on screen each puff sheds less smoke and fewer cinders (the emitters' caps are shared with
    // everything else that smokes), and at low quality every other puff is one blob, not two.
    const thin = Math.min(1, PUFF_BUSY / Math.max(1, puffsSeen)), lean = q < 1;
    puffsSeen = 0;
    for (const v of client.views.values()) {
      const fl = v.kind.flame;
      if (!fl || !v.ready || v.hidden) continue;
      const t = puffAge(v, now), s = v.scale || 1, x = v.x * PPM, y = v.y * PPM, R = fl.radius(t) * s * PPM;
      const px = v.puffX ?? x, py = v.puffY ?? y;
      if (Math.hypot(x - px, y - py) > 2) v.puffDir = Math.atan2(y - py, x - px);
      v.puffX = x; v.puffY = y;
      if (t >= 1 || !ctx.onScreen(x, y, 2 * R)) continue;
      puffsSeen++;
      const h = hash(v.id), spin = (h - 0.5) * 7, color = heatColor(t), a = Math.min(1, t * 8 + 0.35) * (1 - t ** 2.4);
      const one = lean && (v.id & 1) === 1;
      puffBlob(v, x, y, 0, h * TAU + spin * t, R * 1.4, color, (one ? 0.8 : 0.55) * a);
      if (!one) puffBlob(v, x, y, 1, -h * 9 - spin * t, R * 0.9, heatColor(Math.max(0, t - 0.2)), 0.6 * a);
      // White-hot where it leaves the nozzle: a small bright heart in the youngest puffs.
      if (t < 0.28) glow(D_OVER, x, y, (0.75 * R) / PPM, 0xfff1cc, (1 - t / 0.28) * 0.5);
      if (t < 0.5 && v.puffDir != null) {
        const L = (2.6 + 1.2 * t) * s * PPM, c = Math.cos(v.puffDir), n = Math.sin(v.puffDir);
        fx.place(fx.img(FX_TEX.flame, D_OVER), x - c * L * 0.5, y - n * L * 0.5, v.puffDir, L / FX_SIZE.flameW, (R * 2) / FX_SIZE.flameH, color, (1 - t * 2) * 0.7, 0.03, 0.5);
      }
      // Its light: one lamp a jet, where the jet's heat is (summed here, laid below), not one every few puffs. A
      // thrower then holds one of the scene's few lamps, steadily, instead of three that come and go with its puffs.
      const own = v.owner || 0, w = 1 - t;
      let st = streams.get(own);
      if (!st) streams.set(own, st = { x: 0, y: 0, w: 0, f: 0, key: 'fp' + own });
      if (st.f !== frameNo) { st.f = frameNo; st.x = st.y = st.w = 0; }
      st.x += x * w; st.y += y * w; st.w += w;
      if (t > 0.6 && Math.random() < dt * 5 * q * thin) {
        PUFF_SMOKE.s0 = (0.5 * R) / FX_SIZE.puff; PUFF_SMOKE.s1 = (1.1 * R) / FX_SIZE.puff; PUFF_SMOKE.jr = 0.4 * R;
        fx.spray(fx.smoke, x, y - 0.3 * R, 1, PUFF_SMOKE);
      }
      if (Math.random() < dt * 3 * q * thin) { PUFF_CINDER.jr = 0.5 * R; fx.spray(fx.cinders, x, y, 1, PUFF_CINDER); }
    }
    for (const [own, st] of streams) {
      if (st.f !== frameNo) { streams.delete(own); continue; }
      if (st.w > 0.05) ctx.lamp(st.key, 0xff7a20, st.x / st.w, st.y / st.w, Math.min(1.1, 0.3 + 0.14 * st.w) * (0.9 + 0.1 * Math.random()), LAMP_STREAM);
    }
  }

  function drawShield(pid, info, X, Y, s, now) {
    const [tint, alpha] = info.shield, R = info.field * s * PPM;   // exactly the radius it deflects at (ShieldGen.fieldRadius), never breathing
    // Ultra: a field that has been turning fire or energy glows with it (ultrafx.js).
    const h = ctx.shieldHeat?.(pid) || 0, k = Math.min(1, h * 1.6), c = h ? glowColor(h) : 0, base = h ? (lerpCh(tint, c, k, 16) << 16) | (lerpCh(tint, c, k, 8) << 8) | lerpCh(tint, c, k, 0) : tint;
    const lay = (tex, rot, size) => {
      fx.place(fx.img(tex, D_OVER), X, Y, rot, R / size, R / size, base, alpha);
      if (h) fx.place(fx.img(tex, D_OVER), X, Y, rot, R / size, R / size, c, 0.9 * h);
    };
    if (!info.riot) { lay(FX_TEX.bubble, now / 6000, FX_SIZE.bubble); return; }
    // A Riot Plate: only the arc its plate faces.
    let plate = info.plate && client.views.get(info.plate);
    if (!plate?.ready) {
      plate = null; info.plate = null;
      for (const v of client.views.values()) if (v.mechPid === pid && v.kind.name === 'riotPlate' && v.ready) { plate = v; info.plate = v.id; break; }
    }
    if (plate) lay(riotArc, plate.a, FX_SIZE.arc);
  }

  function drawRepair(pid, m, info, core, X, Y, s, t, dt, q) {
    const [color, motes] = info.repair;
    glow(D_OVER, X, Y, 1.5 * s, color, 0.13 + 0.05 * Math.sin(t * 5 + pid));
    // Motes round the hull, each diving in to the plating now and then.
    const n = Math.max(3, Math.round(motes * (q < 1 ? 0.6 : 1))), R0 = 0.8 * s;
    for (let i = 0; i < n; i++) {
      const a = t * (1.6 + 0.25 * (i % 3)) + (i * TAU) / n, dive = Math.pow(Math.max(0, Math.sin(TAU * (t * 0.7 + hash(i + pid)))), 6);
      const r = (R0 + 0.08 * s * Math.sin(t * 9 + i)) * (1 - 0.5 * dive);
      glow(D_OVER, X + Math.cos(a) * r * PPM, Y + Math.sin(a) * r * PPM, (0.16 + 0.08 * dive) * s, i % 4 ? color : 0xffffff, 0.75 + 0.25 * dive);
    }
    // The Hive mends everyone inside its range: that ring, faint.
    if (info.hive) {
      const R = info.hive * s * PPM, a = 0.16 + 0.06 * Math.sin(t * 3);
      fx.place(fx.img(FX_TEX.ring, D_FIELD), X, Y, t * 0.2, R / FX_SIZE.ring, R / FX_SIZE.ring, color, a);
    }
    // The Scavenger eats the nearest prop in reach: motes stream from it.
    if (info.reach) {
      const reach = info.reach * s;
      let food = null, best = Infinity;
      for (const v of client.views.values()) {
        if (!v.ready || v.hidden || v.mechPid != null || v.kind.cat !== 'prop' || !(v.kind.hp > 0) || v.kind.death || v.kind.fx) continue;
        const d = Math.hypot(v.x - core.x, v.y - core.y);
        if (d <= reach && d < best) { best = d; food = v; }
      }
      if (food) for (let i = 0; i < 5; i++) {
        const ph = (t * 1.3 + i / 5) % 1, fx0 = food.x * PPM, fy0 = food.y * PPM, wob = Math.sin(t * 7 + i * 2) * 0.12 * PPM;
        glow(D_OVER, fx0 + (X - fx0) * ph - wob * (Y - fy0) / (best * PPM || 1), fy0 + (Y - fy0) * ph + wob * (X - fx0) / (best * PPM || 1), 0.15 * s, color, 0.8 * Math.sin(Math.PI * ph));
      }
    }
    // Now and then a mote rises off the hull and burns out.
    info.emberAcc += dt * 8 * q;
    if (info.emberAcc >= 1) {
      info.emberAcc = 0;
      ctx.embers.setParticleTint?.(color);
      ctx.embers.emitParticleAt(X + (Math.random() - 0.5) * PPM * s, Y + (Math.random() - 0.5) * PPM * s, 1);
    }
  }

  function drawMagnet(pid, core, X, Y, s, t, dt, q, now) {
    const st = magnets.get(pid);
    if (!st || now - st.t > MAG_HOLD_MS) return;
    st.sa += angleDiff(st.a, st.sa) * (1 - Math.exp(-14 * dt));
    const R = st.r || MAG_RANGE * s, Rpx = R * PPM, aim = st.sa, cx = Math.cos(aim), cy = Math.sin(aim), cosCone = Math.cos(MAG_HALF), min = MAG_MIN * s;
    // The field: exactly the cone it pulls in, fading out at its true range.
    const flick = 0.92 + 0.08 * Math.sin(t * 31) * Math.sin(t * 7);
    fx.place(fx.img(cone.key, D_FIELD), X, Y, aim, Rpx / cone.w, Rpx / cone.w, MAG_COLOR, 0.42 * flick, 0, 0.5);
    // Pulses running in from the range to the mech.
    for (let j = 0; j < 3; j++) {
      const p = (t * 1.2 + j / 3) % 1, rr = Rpx * Math.pow(1 - p, 1.2);
      fx.place(fx.img(coneArc.key, D_FIELD), X, Y, aim, rr / coneArc.w, rr / coneArc.w, MAG_LIGHT, 0.45 * Math.sin(Math.PI * p), 0, 0.5);
    }
    // Streaks along the field lines, falling inwards, faster and thicker near the mech.
    const n = Math.round(14 * q);
    for (let i = 0; i < n; i++) {
      const h1 = hash(i + pid * 13), h2 = hash(i + 71), th = aim + (h1 * 2 - 1) * MAG_HALF * 0.9;
      const ph = (t * (0.5 + 0.45 * h2) + h2) % 1, r = R * Math.pow(1 - ph, 1.7);
      if (r < min) continue;
      const k = 1 - r / R, L = (0.25 + 0.9 * k) * PPM * s;
      fx.place(fx.img(FX_TEX.streak, D_FIELD), X + Math.cos(th) * r * PPM, Y + Math.sin(th) * r * PPM, th + Math.PI, L / FX_SIZE.streak, 0.35 + 0.35 * k, MAG_LIGHT, Math.min(1, ph * 6) * (0.3 + 0.55 * k));
    }
    ctx.lamp(st.key ??= 'mg' + pid, MAG_COLOR, X + cx * 0.5 * s * PPM, Y + cy * 0.5 * s * PPM, 0.5 * flick, LAMP_MAG);
    // What it has hold of: everything loose in the cone (not its own pieces, rounds or sparks), as the sim picks it.
    let held = 0;
    for (const v of client.views.values()) {
      if (held >= 10) break;
      const kind = v.kind;
      if (!v.ready || v.hidden || v.mechPid === pid || kind.cat === 'proj' || kind.fx || (kind.type && kind.type !== 'dynamic') || !kind.shapes?.length) continue;
      const dx = v.x - core.x, dy = v.y - core.y, d = Math.hypot(dx, dy);
      if (d >= R || d < min || (dx * cx + dy * cy) / d < cosCone) continue;
      held++;
      const k = 1 - d / R, vx = v.x * PPM, vy = v.y * PPM, size = Math.min(1.6, 0.5 + 0.4 * (v.scale || 1));
      glow(D_OVER, vx, vy, size * (0.8 + 0.4 * k), MAG_COLOR, 0.25 + 0.45 * k);
      // A tether to each loose thing and each mech's core; another mech's limbs only glow.
      if (v.mechPid == null || v.core) {
        const w = (0.05 + 0.12 * k) * PPM * (0.85 + 0.15 * Math.sin(t * 40 + v.id));
        beam(D_OVER, X + cx * min * 0.6 * PPM, Y + cy * min * 0.6 * PPM, vx, vy, w * 2.4, MAG_COLOR, 0.18 + 0.3 * k);
        beam(D_OVER, X + cx * min * 0.6 * PPM, Y + cy * min * 0.6 * PPM, vx, vy, Math.max(1.5, w * 0.6), MAG_LIGHT, 0.35 + 0.45 * k);
      }
    }
  }

  function drawJet(pid, b, X, Y, s, dt, q) {
    const ease = 1 - Math.exp(-18 * dt);
    b.sx += (b.dx - b.sx) * ease; b.sy += (b.dy - b.sy) * ease;
    const l = Math.hypot(b.sx, b.sy) || 1, bx = -b.sx / l, by = -b.sy / l, rot = Math.atan2(by, bx);
    const ox = X + bx * 0.42 * s * PPM, oy = Y + by * 0.42 * s * PPM, flick = 0.82 + 0.18 * Math.random(), k = s * PPM;
    flame(ox, oy, rot, 1.8 * flick * k, 0.6 * k, 0x3d86ff, 0.7);
    flame(ox, oy, rot, 1.15 * flick * k, 0.4 * k, 0x9fd8ff, 0.85);
    flame(ox, oy, rot, 0.55 * flick * k, 0.2 * k, 0xffffff, 1);
    glow(D_JET, ox, oy, 0.75 * s, 0x7fc8ff, 0.55 * flick);
    ctx.lamp(b.key ??= 'bn' + pid, 0x7fc8ff, ox, oy, 0.75 * flick, LAMP_JET);
    b.acc += dt * 16 * q;
    while (b.acc >= 1) {
      b.acc--;
      ctx.puff((ox + bx * 1.5 * k) / PPM, (oy + by * 1.5 * k) / PPM, 1, bx, by, TRAIL);
    }
  }

  // Flame Exhaust: a broad tongue of fire out of the back of the chassis while nitro burns, over all it can burn. Which
  // end is the back: scene.js notes it for the nitro's own flame (m.nitroBack).
  function drawExhaust(pid, m, info, core, X, Y, s) {
    const back = m.nitroBack || -1, a = (core.a || 0) + (back < 0 ? Math.PI : 0), c = Math.cos(a), n = Math.sin(a), k = s * PPM;
    const ox = X + c * info.exhaust * k, oy = Y + n * info.exhaust * k, flick = 0.88 + 0.12 * Math.random(), L = (FLAME_REACH + FLAME_R) * k * flick, W = FLAME_R * 2 * k;
    flame(ox, oy, a, L, W, 0xff4a10, 0.6);
    flame(ox, oy, a, L * 0.8, W * 0.65, 0xff9a2a, 0.8);
    flame(ox, oy, a, L * 0.5, W * 0.35, 0xfff0b0, 0.9);
    ctx.lamp(info.exKey ??= 'ex' + pid, 0xff8a2a, ox + c * L * 0.4, oy + n * L * 0.4, 0.8 * flick, LAMP_EXHAUST);
  }

  // Dynamo Hubs: how fast it goes along its chassis, from how far it was drawn to move (eased, as drawFire does),
  // gives the share the sim uses; the hubs light by it.
  const LAMP_DYNAMO = { radius: 0.5, reach: 3, halo: 0.3 }, HUB_LOW = [0x2a6cd8, 0x6fb8ff], HUB_HIGH = [0x4a9cff, 0xcfeeff];
  const mix = (a, b, k) => (((a >> 16) + ((b >> 16) - (a >> 16)) * k) << 16) | ((((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * k) << 8) | ((a & 255) + ((b & 255) - (a & 255)) * k);
  function drawDynamo(pid, m, core, X, Y, s, ca, sa, t, dt, near) {
    let o = dynamos.get(pid);
    if (!o) dynamos.set(pid, o = { x: X, y: Y, vx: 0, vy: 0, k: 0, key: 'dy' + pid });
    if (dt > 0) {
      const e = 1 - Math.exp(-8 * dt), vx = (X - o.x) / PPM / dt, vy = (Y - o.y) / PPM / dt;
      if (Math.hypot(vx, vy) < 120) { o.vx += (vx - o.vx) * e; o.vy += (vy - o.vy) * e; }
    }
    o.x = X; o.y = Y;
    const want = dynamoShare(Math.abs(o.vx * ca + o.vy * sa));
    o.k += (want - o.k) * (1 - Math.exp(-(want > o.k ? 10 : 4) * dt));
    const k = o.k;
    if (k < 0.02 || !near) return;
    const ids = m.ids || [];
    const hubCol = mix(HUB_LOW[0], HUB_HIGH[0], k), coreCol = mix(HUB_LOW[1], HUB_HIGH[1], k);
    for (const id of ids) {
      const v = client.views.get(id);
      if (!v?.ready || v.hidden || v.dieAt || !v.kind.name.endsWith('Wheel')) continue;
      const r = (v.kind.shapes?.[0]?.r || 0.44) * (v.scale || 1), hx = v.x * PPM, hy = v.y * PPM, R = r * PPM;
      // The hub: a glow that grows and whitens with the share, and three spokes of light turning with the wheel.
      glow(D_OVER, hx, hy, r * (1.2 + 0.8 * k), hubCol, 0.12 + 0.22 * k);
      glow(D_OVER, hx, hy, r * (0.3 + 0.25 * k), coreCol, 0.5 + 0.4 * k);
      for (let i = 0; i < 3; i++) {
        const a = (v.a || 0) + i * (Math.PI * 2 / 3);
        beam(D_OVER, hx, hy, hx + Math.cos(a) * R * 0.72, hy + Math.sin(a) * R * 0.72, R * 0.1, coreCol, 0.3 + 0.5 * k);
      }
      // Near full, arcs jump from the hub to the chassis, in two jagged legs that change every frame.
      if (k > 0.45 && Math.random() < 0.35 + 0.6 * k) {
        const mx = (hx + X) / 2 + (Math.random() - 0.5) * R * 1.4, my = (hy + Y) / 2 + (Math.random() - 0.5) * R * 1.4;
        beam(D_OVER, hx, hy, mx, my, R * 0.06, 0xbfe4ff, 0.4 + 0.4 * k);
        beam(D_OVER, mx, my, X, Y, R * 0.06, 0xbfe4ff, 0.4 + 0.4 * k);
      }
    }
    // Mending: a soft green shimmer over the hull.
    glow(D_OVER, X, Y, 1.4 * s, 0x7dff8a, (0.08 + 0.06 * Math.sin(t * 6 + pid)) * k);
    ctx.lamp(o.key, 0x6fb8ff, X, Y, 0.25 + 0.4 * k, LAMP_DYNAMO);
  }

  // A mech on fire: flames licking up off every part, a blaze of fire and smoke rising and trailing behind as it
  // moves (world-space particles), cinders spat out, and the hull lit orange. All of it grows with o.k.
  const FIRE = { dir: -Math.PI / 2, spread: 0.9, drag: 2 }, LICK = { dir: -Math.PI / 2, spread: 0.5, tint: 0xff4a10, tint2: 0xffa236, drag: 1.5, sj: 0.35 }, SMOKE = { dir: -Math.PI / 2, spread: 0.8, tint: 0x1c1816, tint2: 0x4a423a, fin: 0.2, drag: 1.2 };
  const CINDER = { dir: -Math.PI / 2, spread: 1.6, s0: 0.42, s1: 0.14, drag: 1.2 }, partsOn = [];
  const pickPart = () => partsOn[(Math.random() * partsOn.length) | 0];
  const tongue = (x, y, rot, len, w, tint, a) => fx.place(fx.img(FX_TEX.flame, D_OVER), x, y, rot, len / FX_SIZE.flameW, w / FX_SIZE.flameH, tint, a, 0.03, 0.5);
  function drawFire(pid, o, m, X, Y, s, t, dt, q, now) {
    // How fast it goes (m/s, eased), from how far it was drawn to move: the wind lays the flames back along its way,
    // and at speed it is putting them out (guns.js windOf), so they smoke more.
    if (o.x != null && dt > 0) {
      const e = 1 - Math.exp(-10 * dt), vx = (X - o.x) / PPM / dt, vy = (Y - o.y) / PPM / dt;
      if (Math.hypot(vx, vy) < 120) { o.vx += (vx - o.vx) * e; o.vy += (vy - o.vy) * e; }   // (not a blink's jump)
    }
    o.x = X; o.y = Y;
    const back = Math.atan2(-FIRE_RISE - o.vy, -o.vx), wind = windOf(Math.hypot(o.vx, o.vy)) / WIND;
    const lit = now - o.t < FIRE_HOLD_MS, want = lit ? Math.min(FIRE_MAX, Math.sqrt(o.r / FIRE_REF)) : 0;
    o.k += (want - o.k) * (1 - Math.exp(-(want > o.k ? 12 : 1000 / FIRE_FADE_MS * 2.2) * dt));
    const k = o.k;
    if (k < 0.02 || !ctx.onScreen(X, Y, 4 * s * PPM)) return;
    firesSeen++;
    // q: the quality's share of its particles, less again with many fires on screen at once (fireK: three burning
    // mechs at full blaze would otherwise fill the flame and smoke emitters by themselves).
    const low = q < 1;
    q *= fireK;
    const k1 = Math.min(1, k), P = FX_SIZE.puff, sp = s * PPM;
    // The parts it burns on (its limbs and weapons), the core first.
    partsOn.length = 0;
    const most = low ? 6 : 10, ids = m.ids;
    if (ids) for (let i = 0; i < ids.length && partsOn.length < most; i++) {
      const v = client.views.get(ids[i]);
      if (v?.ready && !v.hidden && !v.dieAt) partsOn.push(v);
    }
    if (!partsOn.length) return;
    // Tongues standing on each part, flickering on their own beat, leaning a little with the wind of its going.
    const flick = 0.85 + 0.15 * Math.sin(t * 23 + pid) * Math.sin(t * 9.7 + pid * 3);
    for (let i = 0; i < partsOn.length; i++) {
      const v = partsOn[i], h = hash(pid * 31 + i), px = v.x * PPM, py = v.y * PPM;
      const f = 0.7 + 0.3 * Math.sin(t * (14 + 7 * h) + h * 40), lean = back + 0.25 * Math.sin(t * 3.1 + h * 9);
      const L = (0.45 + 0.75 * k) * (1 + 0.5 * wind) * sp * f * (v.core ? 1.3 : 1), W = (0.24 + 0.2 * k) * sp, y0 = py - 0.08 * sp;
      tongue(px, y0, lean, L, W, 0xff4a10, 0.75 * k1 + 0.2 * (k - k1));
      tongue(px, y0 - 0.1 * L, lean, L * 0.6, W * 0.55, 0xff9a30, 0.7 * k1);
      if (k > 0.6 && !low) tongue(px, y0 - 0.2 * L, lean, L * 0.3, W * 0.3, 0xffd890, Math.min(0.7, k - 0.6));
      // The metal under it glows: each tongue sits in a pool of its own light (seen with or without a lamp to spare).
      glow(D_OVER, px, py, (0.4 + 0.2 * k1) * s, 0xff6a1c, 0.2 * k1 * f);
    }
    // The light of it, on the hull and round it.
    glow(D_OVER, X, Y, (1 + 1.1 * k) * s, 0xff5410, (0.07 + 0.09 * k) * flick);
    ctx.lamp(o.key ??= 'fr' + pid, 0xff6a20, X, Y - 0.3 * sp, (0.3 + 0.4 * k) * flick, LAMP_FIRE);
    // Licks of flame, a few hot puffs, smoke and cinders off the parts, as many as it burns hard.
    const acc = o.acc, pick = pickPart;
    acc[3] += dt * (10 + 42 * k) * q;
    LICK.v0 = 0.8 * PPM; LICK.v1 = (1.6 + 1.6 * k) * PPM; LICK.life0 = 0.22; LICK.life1 = 0.35 + 0.2 * k; LICK.a = 0.7 + 0.3 * k1; LICK.jr = 0.26 * sp;
    LICK.s0 = (0.45 + 0.55 * k) * sp / FX_SIZE.flameW; LICK.sy = (0.2 + 0.14 * k) * sp / FX_SIZE.flameH; LICK.lift = -(2 + 3 * k) * PPM;
    for (; acc[3] >= 1; acc[3]--) { const v = pick(); LICK.rot = back + (Math.random() - 0.5) * 0.5; fx.spray(fx.flames, v.x * PPM, (v.y - 0.12 * s) * PPM, 1, LICK); }
    acc[0] += dt * (3 + 12 * k) * q;
    FIRE.v0 = 0.5 * PPM; FIRE.v1 = (1.2 + 1.4 * k) * PPM; FIRE.life0 = 0.2; FIRE.life1 = 0.35 + 0.2 * k;
    FIRE.s0 = (0.1 + 0.08 * k) * sp / P; FIRE.s1 = (0.22 + 0.2 * k) * sp / P; FIRE.a = 0.25 + 0.15 * k1; FIRE.lift = -(3 + 4 * k) * PPM; FIRE.jr = 0.2 * sp;
    for (; acc[0] >= 1; acc[0]--) { const v = pick(); fx.spray(fx.fire, v.x * PPM, (v.y - 0.3 * s) * PPM, 1, FIRE); }
    acc[1] += dt * (2.5 + 9 * k) * (1 + wind) * q;   // (its puffs are the biggest and longest-lived of the four)
    SMOKE.v0 = 0.4 * PPM; SMOKE.v1 = (1 + k) * PPM; SMOKE.life0 = 0.9; SMOKE.life1 = 1.5 + 0.6 * k;
    SMOKE.s0 = 0.22 * sp / P; SMOKE.s1 = (0.7 + 0.7 * k) * sp / P; SMOKE.a = 0.28 + 0.22 * k1; SMOKE.lift = -2.2 * PPM; SMOKE.jr = 0.25 * sp;
    for (; acc[1] >= 1; acc[1]--) { const v = pick(); fx.spray(fx.smoke, v.x * PPM, (v.y - 0.45 * s) * PPM, 1, SMOKE); }
    acc[2] += dt * (2 + 12 * k) * q;
    CINDER.v0 = 2 * PPM; CINDER.v1 = (4 + 5 * k) * PPM; CINDER.life0 = 0.5; CINDER.life1 = 0.9 + 0.4 * k; CINDER.jr = 0.3 * sp;
    for (; acc[2] >= 1; acc[2]--) { const v = pick(); fx.spray(fx.cinders, v.x * PPM, v.y * PPM, 1, CINDER); }
  }

  function drawStreaks(dt) {
    for (let i = streaks.length - 1; i >= 0; i--) {
      const o = streaks[i];
      o.life -= dt;
      if (o.life <= 0) { for (const bar of o.bars) fx.dropBar(bar); streaks.splice(i, 1); continue; }
      const k = o.life / o.max, f = k ** 1.4, X1 = o.x1 * PPM, Y1 = o.y1 * PPM, X2 = o.x2 * PPM, Y2 = o.y2 * PPM;
      fx.placeBar(o.bars[0], X1, Y1, X2, Y2, 0.9 * PPM * (0.5 + 0.5 * k), o.color, 0.3 * f);
      fx.placeBar(o.bars[1], X1, Y1, X2, Y2, 0.36 * PPM * (0.4 + 0.6 * k), o.color, 0.75 * f);
      fx.placeBar(o.bars[2], X1, Y1, X2, Y2, Math.max(2, 0.14 * PPM * k), 0xffffff, f);
    }
  }

  function drawBraces(dt) {
    for (let i = braces.length - 1; i >= 0; i--) {
      const o = braces[i];
      o.life -= dt;
      if (o.life <= 0) { braces.splice(i, 1); continue; }
      let plate = null;
      for (const id of client.mechs.get(o.pid)?.ids || []) { const v = client.views.get(id); if (v?.ready && v.kind.name in PLATE_KINDS) { plate = v; break; } }
      if (!plate) continue;
      const k = o.life / o.max, R = (PLATE_R + 0.1) * (plate.scale || 1) * PPM * (1 + 0.08 * (1 - k));
      fx.place(fx.img(braceArcs[plate.kind.name], D_OVER), plate.x * PPM, plate.y * PPM, plate.a, R / FX_SIZE.arc, R / FX_SIZE.arc, 0x8fd0ff, k ** 1.5);
    }
  }

  // The module events. True when it was one of these (the scene draws nothing else for it).
  function onFx(ev) {
    // A cloaked mech's module events are its own business: taken (so the scene draws nothing either) and dropped.
    if (ev.pid != null && MODULE_EVENTS.has(ev.t) && ctx.hidden?.(ev.pid)) return true;
    if (actives.onFx(ev)) return true;
    switch (ev.t) {
      case 'magnet': {
        const st = magnets.get(ev.pid);
        if (st) { st.a = ev.a; st.r = ev.r; st.t = performance.now(); } else magnets.set(ev.pid, { a: ev.a, sa: ev.a, r: ev.r, t: performance.now() });
        return true;
      }
      case 'burn': {
        const b = burners.get(ev.pid), until = performance.now() + BURN_HOLD_MS;
        if (b) { b.dx = ev.dx; b.dy = ev.dy; b.until = until; }
        else {
          burners.set(ev.pid, { dx: ev.dx, dy: ev.dy, sx: ev.dx, sy: ev.dy, until, acc: 0 });
          // Lighting up: a puff out of the nozzle side.
          ctx.puff(ev.x - ev.dx * 0.5, ev.y - ev.dy * 0.5, Math.round(4 * ctx.q()), -ev.dx, -ev.dy, BURN_PUFF);
        }
        return true;
      }
      case 'dash': {
        // The burst: a tongue of flame in the pilot's colour and sparks thrown back the way it came from, a small ring.
        const dx = ev.dx ?? 0, dy = ev.dy ?? -1, rot = Math.atan2(-dy, -dx), X = ev.x * PPM, Y = ev.y * PPM;
        if (!ctx.onScreen(X, Y, 6 * PPM)) return true;   // out of sight: nothing of it would be seen
        const color = ctx.brighten(client.players.get(ev.pid)?.color ?? 0xffffff), q = ctx.q();
        const kick = (len, w, tint, a, life) => {
          JET.rot = rot; JET.s0 = (len * PPM) / FX_SIZE.flameW; JET.sy = (w * PPM) / FX_SIZE.flameH; JET.tint = tint; JET.a = a; JET.life0 = JET.life1 = life;
          fx.spray(fx.flames, X - dx * len * 0.45 * PPM, Y - dy * len * 0.45 * PPM, 1, JET);
        };
        kick(1.7, 0.55, color, 0.8, 0.16);
        kick(0.8, 0.24, 0xffffff, 1, 0.11);
        ctx.sparkSpray(ev.x, ev.y, Math.round(8 * q), -dx, -dy, 0.7, 6, 18);
        ctx.puff(ev.x, ev.y, Math.round(4 * q), -dx, -dy, DASH_PUFF);
        ctx.ring(ev.x, ev.y, 1.1, color, 0.2, 0.45);
        return true;
      }
      case 'blink': {
        // Phase Blink: from where it left to where it arrived, a streak of light; rings at both ends.
        const d = ev.d || 0, x1 = ev.x - (ev.dx || 0) * d, y1 = ev.y - (ev.dy || 0) * d, color = ev.c ?? 0x9fdcff;
        const seen = ctx.onScreen(ev.x * PPM, ev.y * PPM, 2 * PPM) || ctx.onScreen(x1 * PPM, y1 * PPM, 2 * PPM) || ctx.onScreen((ev.x + x1) * 0.5 * PPM, (ev.y + y1) * 0.5 * PPM, 2 * PPM);
        if (seen && streaks.length < 8) streaks.push({ x1, y1, x2: ev.x, y2: ev.y, color, life: 0.32, max: 0.32, bars: [fx.bar(), fx.bar(), fx.bar()] });
        ctx.ring(x1, y1, 1.2, color, 0.25, 0.5);
        ctx.ring(ev.x, ev.y, 1.6, color, 0.3, 0.6);
        ctx.flash(ev.x, ev.y, color, 3.5, 2, 0.14);
        return true;
      }
      case 'ram': {
        // Ram Dash connecting: a hard white snap, sparks every way, a ring, by how fast it came on.
        const n = Math.min(1, (ev.d || 6) / 20), q = ctx.q();
        ctx.flash(ev.x, ev.y, 0xffe6c0, 2.5 + 3 * n, 2.2, 0.12);
        ctx.ring(ev.x, ev.y, 1.2 + 1.4 * n, 0xffd8a0, 0.22, 0.6);
        ctx.sparkSpray(ev.x, ev.y, Math.round((10 + 12 * n) * q), 0, -1, TAU, 8, 26);
        if (ev.pid === client.me?.pid) ctx.shake(10 + 14 * n);
        return true;
      }
      case 'onFire': {
        const o = fires.get(ev.pid), now = performance.now();
        if (o) { o.r = ev.r || 0; o.t = now; }
        else fires.set(ev.pid, { r: ev.r || 0, k: 0, t: now, acc: [0, 0, 0, 0], x: null, y: null, vx: 0, vy: 0 });
        return true;
      }
      case 'propFire': {
        const o = propFires.get(ev.id), now = performance.now();
        if (o) { o.r = ev.r || 0; o.t = now; }
        else propFires.set(ev.id, { r: ev.r || 0, k: 0, t: now, acc: [0, 0, 0, 0], x: null, y: null, vx: 0, vy: 0, m: { ids: [ev.id] } });
        return true;
      }
      case 'repairOn': {
        // Nanobots let loose (the repair kicking in): a ring of their colour off the hull, and its light on the metal.
        const m = client.mechs.get(ev.pid), color = m ? infoOf(m, ev.pid).repair[0] : REPAIR_LOOK.repair[0];
        ctx.ring(ev.x, ev.y, 1.5, color, 0.4, 0.5);
        ctx.flash(ev.x, ev.y, color, 2.2, 1.1, 0.25);
        return true;
      }
      case 'brace':
        if (braces.length < 12) braces.push({ pid: ev.pid, life: 0.4, max: 0.4 });
        return true;
    }
    return false;
  }

  // What is alight, for the fire sound (scene.js): fn(x, y (metres), k (how hard it burns, 0..FIRE_MAX)) for each.
  function eachFire(fn) {
    for (const o of fires.values()) if (o.x != null && o.k > 0.02) fn(o.x / PPM, o.y / PPM, o.k);
    if (typeof propFires !== 'undefined') for (const o of propFires.values()) if (o.x != null && o.k > 0.02) fn(o.x / PPM, o.y / PPM, o.k);
  }
  return { draw, onFx, eachFire };
}
