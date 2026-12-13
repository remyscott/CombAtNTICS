// Balance audit: every registered weapon measured in the real sim, headless, at its total tree cost.
//
//   node scripts/balance-audit.js                 baseline tables (markdown on stdout)
//   node scripts/balance-audit.js --proposed      the same with PROPOSED (below) patched in at runtime, as base -> new
//   node scripts/balance-audit.js --only=gun,sword --json
//   node scripts/balance-audit.js --bare --only=sword --set='{"meta":{"sword":{"drag":0.12}}}'   try one change alone
//
// Nothing here edits the game: the proposed changes are applied to the in-memory registry (part metas, kind shapes)
// so they can be tried before anyone touches a part file. Deterministic: planck is, the parts roll their spread from
// hash01, and Math.random (only the line blast's tie-break uses it) is replaced by a seeded generator reset before
// every run, so each measurement is the same whatever else runs or in what order.
//
// What is measured (all against a steel Hover Sphere with no modules, 100 hull, held where it is):
//   ranged   the attacker is a steel hover with the weapon, held in place (recoil cancelled), firing at the target's
//            core from a sensible range (0.6 x the weapon's meta.range, 3..20 m). 30 s with the trigger held (guns
//            reload by themselves). Burst = first 2 s; DPS over 10 s and 30 s; steady = 20..30 s; TTK = time to 100.
//   energy   the same with the real power system (thorium + cell unless said), standing or strafing along the line of
//            fire (the hover's own thrust drawing as it would moving; the target keeps station), and plutonium +
//            capacitor. The Pulse family is charged to a threshold and released; every threshold in PULSE_THRESHOLDS
//            is tried and the best kept per figure.
//   melee    on a free-floating hover (its light core swings round the shared centre of mass): spin-up and energy;
//            per-hit damage against spin speed (spun up on a full battery, then coasting into the target); sustained
//            damage against a free target that a hit knocks away and that is put back in reach (at once, or after
//            0.5 s, or holding a Gun whose barrel is in the blade's way); and the approach: a hover with the blade
//            flying 15 m at a held Gun or SMG user that tracks it (no lead), with and without Dash, spinning or
//            holding the blade braked in front (sword aim to cursor), straight or weaving; then 4 s at arm's length.
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, normalizeLoadout, partCost } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';
import { KINDS } from '../shared/kinds.js';
import { Part } from '../shared/parts/part.js';
import { ricochet, QUIET } from '../shared/parts/weapons/guns.js';
import { system } from '../shared/upgrades.js';
import '../shared/props.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const ONLY = opt('only') ? new Set(opt('only').split(',')) : null;

// ---- determinism ---------------------------------------------------------------------------------------------------
let seed = 1;
Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const reseed = () => { seed = 0x5eed; };

// ---- the proposal, applied at runtime with --proposed ------------------------------------------------------------
// meta: merged into PARTS[id].meta (objects are merged one level deep: { power: { rated } } keeps power.label). Each
// part's meta is its own object, so patching the sword's leaves the katana (which spread it) alone.
// kinds: shape fields per kind (a blade's double '<kind>2' is patched to match, at its 0.7 multiplier).
// blasts: the HE rounds' burst [radius, damage, impulse], which guns.js binds into a closure (burst(...) at
//   guns.js:163, MORTAR_BLAST at guns.js:166): their hit (and the mortar's fuse) are rebuilt here the same way.
// drainK: a part whose cost is a module constant (the Repeater's TWIN_COST) has its drain() scaled by this.
const PROPOSED = {
  meta: {
    // (i) energy: applied in shared/parts/weapons/energy.js (Prism, Torch, Leech, Tractor, Lance, Atomizer, Nova).
    // (ii) guns: the top of each branch.
  },
  kinds: {
  },
  blasts: {},
  minCharge: {},   // e.g. { pulseLance: 1 }: a Pulse-family release below this charge fizzles (Lance, Atomizer, Nova have it in meta now)
  drainK: {},   // e.g. { pulseAuto: 16 / 14 } for TWIN_COST 14 -> 16; the Repeater already runs dry (see the tables)
};

// guns.js's burst(), rebuilt for a patched blast.
function heBurst([r, dmg, impulse]) {
  return (sim, ent, other, point) => {
    if (ricochet(sim, ent, other, point)) return;
    if (sim.auth) sim.mark(ent, point.x, point.y);
    sim.explode(point.x, point.y, r, dmg, impulse, ent.owner);
    sim.despawn(ent);
  };
}

// --set='{"meta":{"sword":{"drag":0.12}}}' tries a change on top of PROPOSED (entries replace PROPOSED's per id);
// --bare starts from an empty PROPOSED. Either implies --proposed.
if (opt('set') || flag('bare')) {
  const extra = opt('set') ? JSON.parse(args.find((a) => a.startsWith('--set=')).slice(6)) : {};
  for (const key of ['meta', 'kinds', 'blasts', 'minCharge', 'drainK']) {
    if (flag('bare')) PROPOSED[key] = {};
    Object.assign(PROPOSED[key], extra[key] || {});
  }
}

const DOUBLE_DMG = 0.7;   // shared/parts/weapons/sword.js
function applyProposed() {
  for (const [id, patch] of Object.entries(PROPOSED.meta)) {
    const meta = PARTS[id].meta;
    for (const [k, v] of Object.entries(patch)) meta[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...meta[k], ...v } : v;
  }
  // kinds: { name: { density?, <shape index>: { dmg?, min?, pts? } } }
  for (const [name, byShape] of Object.entries(PROPOSED.kinds)) {
    const dbl = KINDS[name + '2'], n = KINDS[name].shapes.length;
    for (const [i, fields] of Object.entries(byShape)) {
      if (i === 'density') { KINDS[name].density = fields; if (dbl) dbl.density = fields; continue; }
      Object.assign(KINDS[name].shapes[i], fields);
      if (!dbl) continue;
      const soft = fields.dmg != null ? { ...fields, dmg: fields.dmg * DOUBLE_DMG } : { ...fields };
      Object.assign(dbl.shapes[+i], soft);
      Object.assign(dbl.shapes[+i + n], soft.pts ? { ...soft, pts: soft.pts.map(([x, y]) => [-x, -y]) } : soft);
    }
  }
}
function applyBlasts() {
  for (const [name, blast] of Object.entries(PROPOSED.blasts)) {
    const hit = heBurst(blast);
    for (const k of [KINDS[name], KINDS[name + QUIET]]) {
      if (!k) continue;
      k.hit = hit;
      if (k.tick) k.tick = (sim, ent) => { if (ent.data.fuse != null && sim.tick - ent.born >= ent.data.fuse) hit(sim, ent, ent, ent.body.getPosition()); };
    }
  }
}
function hookPart(mech) {
  for (const p of mech.parts) {
    const min = PROPOSED_ON && PROPOSED.minCharge[p.meta.id];
    if (min) { const step = p.step.bind(p); p.step = (input) => { if (!p.held() && p.v[1] > 0 && p.v[1] < min && p.v[0] === 0) p.v[1] = 0; return step(input); }; }
    const k = PROPOSED_ON && PROPOSED.drainK[p.meta.id];
    if (k) p.drain = (perSecond) => Part.prototype.drain.call(p, perSecond * k);
  }
}
let PROPOSED_ON = false;

// ---- the range -------------------------------------------------------------------------------------------------------
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const RANGE = { id: 'range', solids: [R(-120, 20, 120, 24)], bounds: { x0: -120, y0: -80, x1: 120, y1: 24, killY: 40 } };
const TARGET_HP = 100;   // a steel hover's hull
const T = 60;            // ticks a second

const loadoutOf = (weapon, { reactor = 'thorium', battery = 'cell', modules = [], config = {} } = {}) => {
  const l = normalizeLoadout({ body: 'hover', material: 'steel', modules, weapons: [weapon, 'none'], reactor, battery, config }, 99);
  if (l.weapons[0] !== weapon) throw new Error(`${weapon} did not fit`);
  return l;
};
const DUMMY = () => normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] }, 99);

// Hold a mech where it is: move every piece back by the core's drift and take the core's velocity off every piece
// (a Galilean shift), so a spinning blade or a swinging gun keeps its motion relative to the core.
// free 'x': x is left alone (a mech strafing along the line of fire moves back and forth freely). vel: the velocity
// to leave it with (a target that keeps station with a strafing attacker moves with it).
function pin(mech, home, { free = null, vel = null } = {}) {
  const c = mech.core.body, p = c.getPosition(), v = c.getLinearVelocity();
  const dx = free === 'x' ? 0 : home.x - p.x, dy = home.y - p.y;
  const vx = free === 'x' ? 0 : v.x - (vel ? vel.x : 0), vy = v.y - (vel ? vel.y : 0);
  for (const e of mech.ents) {
    const b = e.body, q = b.getPosition(), u = b.getLinearVelocity();
    b.setTransform(Vec2(q.x + dx, q.y + dy), b.getAngle());
    b.setLinearVelocity(Vec2(u.x - vx, u.y - vy));
  }
}
function drainSim(sim) {
  sim.spawned.length = 0; sim.despawned.length = 0; sim.marks.length = 0; sim.lateGone.length = 0; sim.goneBy.length = 0;
}
// Attacker held (only in y while strafing along x), the target kept at the same offset from it, moving with it.
function keepStation(A, D, homeA, offD, move) {
  if (!move) { pin(A, homeA); pin(D, { x: homeA.x + offD.x, y: homeA.y + offD.y }); return; }
  pin(A, homeA, { free: 'x' });
  const p = A.core.body.getPosition(), v = A.core.body.getLinearVelocity();
  pin(D, { x: p.x + offD.x, y: p.y + offD.y }, { vel: { x: v.x, y: 0 } });
}
const weaponOf = (mech) => mech.parts.find((p) => p.slot === 'weapon');
// Strafing: back and forth along the line of fire, half a second each way. (Across it, a hover's acceleration swings
// every turret ~0.1 rad off its aim, which is a separate effect from the energy this is here to show.)
// Kept within 4 m of where it started (recoil would otherwise walk it off the range).
const strafe = (i, mech = null) => {
  const x = mech ? mech.core.body.getPosition().x : 0;
  if (x > 4) return BTN.LEFT;
  if (x < -4) return BTN.RIGHT;
  return Math.floor(i / 30) % 2 ? BTN.LEFT : BTN.RIGHT;
};
const sum = (a, i0 = 0, i1 = a.length) => { let s = 0; for (let i = i0; i < Math.min(i1, a.length); i++) s += a[i]; return s; };

// One ranged measurement. `policy(i, part, mech)` gives the trigger bits (default: held).
function rangedRun({ id, dist, ticks = 30 * T, reactor, battery, move = false, policy = null }) {
  reseed();
  const sim = new Sim({ map: RANGE });
  const A = new Mech(sim, 1, loadoutOf(id, { reactor, battery }), 0, 0);
  hookPart(A);
  A.hp = 1e9;
  const D = new Mech(sim, 2, DUMMY(), dist, 0);
  D.hp = 1e9;
  const homeA = { x: 0, y: 0 }, homeD = { x: dist, y: 0 }, part = weaponOf(A);
  const dmg = new Float64Array(ticks), energy = new Float64Array(ticks), draw = new Float64Array(ticks);
  let self = 0;
  for (let i = 0; i < ticks; i++) {
    keepStation(A, D, homeA, homeD, move);
    const fire = policy ? policy(i, part, A) : BTN.FIRE1;
    A.input = { buttons: fire | (move ? strafe(i, A) : 0), aimX: dist, aimY: 0 };
    D.input = { buttons: 0, aimX: -1, aimY: 0 };
    const e0 = A.energy, gain = Math.min(A.maxEnergy, e0 + A.regen / T) - e0;
    sim.step();
    for (const e of sim.events) if (e.t === 'hit') { if (e.pid === 2) dmg[i] += e.d; else if (e.pid === 1) self += e.d; }
    sim.events.length = 0; drainSim(sim);
    energy[i] = A.energy; draw[i] = e0 + gain - A.energy;
  }
  return { dmg, energy, draw, self, max: A.maxEnergy, regen: A.regen };
}

function figures(r) {
  let acc = 0, ttk = null;
  for (let i = 0; i < r.dmg.length; i++) { acc += r.dmg[i]; if (ttk == null && acc >= TARGET_HP) ttk = (i + 1) / T; }
  const n = r.dmg.length, empty = r.energy.findIndex((e) => e < 0.05 * r.max);
  return {
    burst2: sum(r.dmg, 0, 2 * T), dps10: sum(r.dmg, 0, 10 * T) / 10, dps30: sum(r.dmg) / (n / T),
    steady: sum(r.dmg, n - 10 * T) / 10, ttk,
    draw1: sum(r.draw, 0, T), drawSteady: sum(r.draw, n - 10 * T) / 10,
    tEmpty: empty < 0 ? null : (empty + 1) / T, batt: r.energy[n - 1] / r.max, self: r.self,
  };
}

// The Pulse family: hold until the charge reaches `c` (or stops building), release for a tick.
const PULSE_THRESHOLDS = [0.05, 0.15, 0.3, 0.5, 1, 1.5, 2, 3, 99];
const pulsePolicy = (c) => {
  let prev = 0, rel = false;
  return (i, part) => {
    const now = part.v[1];
    if (rel) { rel = false; prev = 0; return 0; }
    if (now >= c || (now > Math.min(c, 0.3) && now - prev < 0.0004)) { rel = true; prev = now; return 0; }
    prev = now;
    return BTN.FIRE1;
  };
};
const isPulse = (id) => PARTS[id].meta.chargeMax && PARTS[id].meta.class === 'energy' && id !== 'pulseAuto';

// Best of every pulse threshold, figure by figure (burst and TTK want a different trigger than 30 s does).
function measureRanged(id, dist, conf = {}) {
  if (!isPulse(id)) return figures(rangedRun({ id, dist, ...conf }));
  let best = null;
  for (const c of PULSE_THRESHOLDS) {
    const f = figures(rangedRun({ id, dist, ...conf, policy: pulsePolicy(c) }));
    f.c = c;
    if (!best) { best = { ...f, cSus: c }; continue; }
    best.burst2 = Math.max(best.burst2, f.burst2);
    best.dps10 = Math.max(best.dps10, f.dps10);
    if (f.ttk != null && (best.ttk == null || f.ttk < best.ttk)) best.ttk = f.ttk;
    if (f.dps30 > best.dps30) Object.assign(best, { dps30: f.dps30, steady: f.steady, draw1: f.draw1, drawSteady: f.drawSteady, tEmpty: f.tEmpty, batt: f.batt, cSus: c });
  }
  return best;
}

const sensible = (id) => {
  const r = PARTS[id].meta.range || 10;
  return Math.max(3, Math.min(20, Math.round(r * 0.6 * 10) / 10));
};

// ---- melee ------------------------------------------------------------------------------------------------------------
// Blades are measured on a hover floating free, as it is in a game: the core is light and the blade heavy, so the pair
// turns about their shared centre of mass and the core swings round it (a held core would make the blade's tip move
// far faster than it ever does). Distances are from that centre of mass.
const reachOf = (id) => {
  const k = KINDS[PARTS[id].meta.kind || id];
  let r = 0;
  for (const s of k.shapes) for (const [x, y] of s.pts || []) r = Math.max(r, Math.hypot(x, y));
  return r;
};
const relSpin = (mech, body) => body.getAngularVelocity() - mech.core.body.getAngularVelocity();
const isKatana = (id) => typeof PARTS[id].prototype.iaido === 'function';
function comOf(mech) {
  let x = 0, y = 0, vx = 0, vy = 0, m = 0;
  for (const e of mech.ents) { const c = e.body.getWorldCenter(), v = e.body.getLinearVelocity(), em = e.body.getMass(); x += c.x * em; y += c.y * em; vx += v.x * em; vy += v.y * em; m += em; }
  return { x: x / m, y: y / m, vx: vx / m, vy: vy / m };
}
// Move a free mech so its centre of mass is at (x, y) and at rest, keeping every piece's motion relative to it.
function recentre(mech, x = 0, y = 0) {
  const c = comOf(mech);
  for (const e of mech.ents) {
    const b = e.body, q = b.getPosition(), u = b.getLinearVelocity();
    b.setTransform(Vec2(q.x - c.x + x, q.y - c.y + y), b.getAngle());
    b.setLinearVelocity(Vec2(u.x - c.vx, u.y - c.vy));
  }
}
// The blade's tip, its distance from the centre of mass, and the angle it is at from there.
function tipOf(mech, body, id) {
  const c = comOf(mech), r = reachOf(id), p = body.getWorldPoint(Vec2(r, 0));
  return { r: Math.hypot(p.x - c.x, p.y - c.y), a: Math.atan2(p.y - c.y, p.x - c.x), c };
}
// The hover's own draw while moving, without moving it (so the blade's geometry stays as measured): what its thrust
// would take this tick at the battery's level, taken first, as the body is fed first.
function moveDraw(mech) { mech.energy = Math.max(0, mech.energy - mech.body.wantedRate() / T); }
function putAt(mech, x, y) {
  const p = mech.core.body.getPosition();
  for (const e of mech.ents) { const q = e.body.getPosition(); e.body.setTransform(Vec2(q.x - p.x + x, q.y - p.y + y), 0); e.body.setLinearVelocity(Vec2(0, 0)); e.body.setAngularVelocity(0); }
}

// Spin for `spinTicks`, then keep spinning for `ticks` against a free-floating target put `dist` from the centre of
// mass, 1 rad ahead of the tip. A hit knocks it away (a held target would only be ground against, not struck); once
// out of reach (or after 1 s) it is put back the same way after `reclose` more ticks: 0 = a pilot who stays on it
// perfectly. move: the hover's movement draw is taken too. iaido: tap fire whenever the Iaido is ready (katana).
function meleeRun({ id, dist, ticks = 30 * T, spinTicks = 2 * T, reactor, battery, move = false, iaido = false, reclose = 0, armed = null }) {
  reseed();
  const sim = new Sim({ map: RANGE });
  const A = new Mech(sim, 1, loadoutOf(id, { reactor, battery }), 0, 0);
  hookPart(A);
  A.hp = 1e9;
  const part = weaponOf(A), body = part.ent.body;
  const step = (extra = 0) => {
    if (move) moveDraw(A);
    A.input = { buttons: BTN.SPIN_CW | extra, aimX: 1, aimY: 0 };
    sim.step();
  };
  for (let i = 0; i < spinTicks; i++) { step(); sim.events.length = 0; drainSim(sim); }
  // armed: the target carries that weapon (not fired), kept aimed at the blade mech's centre of mass.
  const D = new Mech(sim, 2, armed ? loadoutOf(armed) : DUMMY(), 100, -60);
  D.hp = 1e9;
  let reachR = 0;
  const aimD = () => { const c = comOf(A), p = D.core.body.getPosition(); D.input = { buttons: 0, aimX: c.x - p.x, aimY: c.y - p.y }; return Math.atan2(c.y - p.y, c.x - p.x); };
  const place = () => {
    recentre(A);
    const t = tipOf(A, body, id);
    reachR = t.r;
    putAt(D, t.c.x + Math.cos(t.a + 1) * dist, t.c.y + Math.sin(t.a + 1) * dist);
    if (armed) { const a = aimD(); for (const e of D.ents) if (e !== D.core) e.body.setTransform(e.body.getPosition(), a); }
  };
  const park = () => putAt(D, 100, -60);
  place();
  const dmg = new Float64Array(ticks), energy = new Float64Array(ticks), hits = [];
  let tap = false, placed = 0, away = -1;
  for (let i = 0; i < ticks; i++) {
    let extra = 0;
    if (iaido) { if (tap) tap = false; else if (part.iaidoReady()) { extra = BTN.FIRE1; tap = true; } }
    const w = relSpin(A, body);
    if (armed) aimD();
    step(extra);
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) { dmg[i] += e.d; hits.push({ d: e.d, w }); }
    sim.events.length = 0; drainSim(sim);
    energy[i] = A.energy;
    if (away >= 0) { if (i - away >= reclose) { place(); placed = i; away = -1; } continue; }
    const c = comOf(A), p = D.core.body.getPosition();
    if (Math.hypot(p.x - c.x, p.y - c.y) > reachR + 1.2 || i - placed >= T) { park(); away = i; if (reclose === 0) { place(); placed = i; away = -1; } }
  }
  return { dmg, energy, hits, max: A.maxEnergy, reachR };
}

// Spin-up on a free hover: from rest, keys held; spin over time and energy with the real battery (move: plus the
// hover's movement draw). full: the battery kept full.
function spinUp(id, { ticks = 30 * T, move = false, reactor, battery, full = false } = {}) {
  reseed();
  const sim = new Sim({ map: RANGE });
  const A = new Mech(sim, 1, loadoutOf(id, { reactor, battery }), 0, 0);
  hookPart(A);
  const body = weaponOf(A).ent.body, curve = [], energy = [];
  let drawn = 0, tipR = 0;
  for (let i = 0; i < ticks; i++) {
    if (full) A.energy = A.maxEnergy;
    if (i % T === 0) recentre(A);
    const e0 = A.energy, gain = Math.min(A.maxEnergy, e0 + A.regen / T) - e0;
    if (move) moveDraw(A);
    A.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 };
    sim.step(); sim.events.length = 0; drainSim(sim);
    if (i < T) drawn += e0 + gain - A.energy;
    curve.push(Math.abs(relSpin(A, body))); energy.push(A.energy / A.maxEnergy);
    if (i === 3 * T - 1) tipR = tipOf(A, body, id).r;
  }
  const at = (sec_) => curve[Math.min(curve.length - 1, Math.round(sec_ * T) - 1)];
  const to = (w) => { const i = curve.findIndex((x) => x >= w); return i < 0 ? null : (i + 1) / T; };
  const empty = energy.findIndex((e) => e < 0.05);
  return { to6: to(6), top3: at(3), w30: at(30), draw1: drawn, batt30: energy[energy.length - 1], tEmpty: empty < 0 ? null : (empty + 1) / T, tipR };
}

// One blow at spin `w`: spun up on a full battery to w, keys off, a target put `ahead` rad in front of the tip at
// `dist` from the centre of mass.
function hitAt(id, w, dist, ahead) {
  reseed();
  const sim = new Sim({ map: RANGE });
  const A = new Mech(sim, 1, loadoutOf(id), 0, 0);
  hookPart(A);
  const body = weaponOf(A).ent.body;
  for (let i = 0; i < 6 * T && relSpin(A, body) < w; i++) {
    A.energy = A.maxEnergy;
    A.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); sim.events.length = 0; drainSim(sim);
  }
  if (relSpin(A, body) < w) return null;
  recentre(A);
  const t = tipOf(A, body, id);
  const D = new Mech(sim, 2, DUMMY(), t.c.x + Math.cos(t.a + ahead) * dist, t.c.y + Math.sin(t.a + ahead) * dist);
  D.hp = 1e9;
  for (let j = 0; j < 60; j++) {
    const ws = relSpin(A, body);
    A.input = { buttons: 0, aimX: 1, aimY: 0 }; sim.step();
    const h = sim.events.find((e) => e.t === 'hit' && e.pid === 2 && e.k === 'kinetic');
    sim.events.length = 0; drainSim(sim);
    if (h) return { d: h.d, w: ws };
  }
  return { d: 0, w };
}
// The tip's distance from the centre of mass once spinning (for placing targets).
const tipR = {};
const tipFor = (id) => (tipR[id] ??= spinUp(id, { ticks: 3 * T, full: true }).tipR);

// The approach: a blade-carrying hover flies at a held shooter 15 m away that tracks its core and fires all the way.
// mode 'spin' spins the blade (CW); 'guard' holds fire with sword aim on the cursor, so the blade is held braked
// pointing at the shooter. Katana family: spins, and Flash Cuts (brake + fire) the moment the target is in its reach.
// Arrived: the core within the blade's length + 0.9 m of the shooter's (tip on its hull), or the first damage on it. Then 4 s at arm's length
// with the shooter let go (it still fires, does not move, and is knocked about by what hits it) and the blade chasing
// it, spinning (katana: and Iaido).
function approach(id, gun, { dash = false, mode = 'spin', weave = false, start = 15, y0 = 0, maxT = 8 * T, brawlT = 4 * T } = {}) {
  reseed();
  const sim = new Sim({ map: RANGE });
  const kat = isKatana(id);
  const M = new Mech(sim, 1, loadoutOf(id, { modules: dash ? ['dash'] : [], config: { dashAim: 'mouse', swordAim: mode === 'guard' ? 'mouse' : 'off' } }), 0, y0);
  hookPart(M);
  M.hp = 1e9;
  const S = new Mech(sim, 2, loadoutOf(gun), start, 0);
  S.hp = 1e9;
  const sHome = { x: start, y: 0 }, part = weaponOf(M), reach = reachOf(id) + 0.9, close = tipFor(id) - 0.4;
  let taken = 0, dealt = 0, t = null, eArrive = null, takenB = 0, dealtB = 0, tap = false;
  for (let i = 0; i < maxT + brawlT; i++) {
    if (t == null) pin(S, sHome);
    const m = M.core.body.getPosition(), sp = S.core.body.getPosition(), dx = sp.x - m.x, dy = sp.y - m.y, d = Math.hypot(dx, dy);
    if (t == null && (d <= reach || dealt > 0)) { t = i / T; eArrive = M.energy / M.maxEnergy; }
    const arrived = t != null;
    if (!arrived && i >= maxT) break;
    let b = 0;
    // Steer at the shooter: right (or left), and up/down to close the vertical gap; weaving zigzags instead while
    // more than 6 m out and within 2 m of the line. At arm's length: keep the centre of mass within the spinning
    // blade's reach of it.
    const c = comOf(M), dc = Math.hypot(sp.x - c.x, sp.y - c.y);
    if (arrived ? dc > close : true) {
      const ux = arrived ? sp.x - c.x : dx, uy = arrived ? sp.y - c.y : dy;
      if (Math.abs(ux) > 0.4) b |= ux > 0 ? BTN.RIGHT : BTN.LEFT;
      if (weave && !arrived && d > 6 && Math.abs(uy) < 2) b |= Math.floor(i / 24) % 2 ? BTN.UP : BTN.DOWN;
      else if (Math.abs(uy) > 0.4) b |= uy > 0 ? BTN.DOWN : BTN.UP;
    }
    if (mode === 'guard' && !arrived) b |= BTN.FIRE1; else b |= BTN.SPIN_CW;
    if (dash && !arrived && i % 2 === 0) b |= BTN.ABILITY;
    if (kat) {
      if (!arrived && d <= PARTS[id].meta.strike.range && part.strikeReady() && i % 2 === 0) b = (b & ~BTN.SPIN_CW) | BTN.BRAKE | BTN.FIRE1;
      else if (arrived) { if (tap) tap = false; else if (part.iaidoReady()) { b |= BTN.FIRE1; tap = true; } }
    }
    M.input = { buttons: b, aimX: dx, aimY: dy };
    S.input = { buttons: BTN.FIRE1, aimX: m.x - sp.x, aimY: m.y - sp.y };
    sim.step();
    for (const e of sim.events) {
      if (e.t !== 'hit') continue;
      if (e.pid === 1) { if (t == null) taken += e.d; else takenB += e.d; }
      if (e.pid === 2) { if (t == null) dealt += e.d; else dealtB += e.d; }
    }
    sim.events.length = 0; drainSim(sim);
    if (t != null && i / T - t >= brawlT / T) break;
  }
  // A Flash Cut lands inside the step: the arrival is the tick it happened.
  return { t, taken, dealt, eArrive, takenB: takenB / (brawlT / T), dealtB: dealtB / (brawlT / T) };
}

// The approach from five starting heights (-2..2 m off the shooter's line): the mean of those that arrived (time,
// battery, the exchange at arm's length), and damage taken closing over all five (a run that never arrives counts
// what it took in 8 s).
const Y0 = [-2, -1, 0, 1, 2];
function approachAvg(id, gun, v) {
  const rs = Y0.map((y0) => approach(id, gun, { ...v, y0 })), ok = rs.filter((r) => r.t != null);
  const mean = (list, f) => (list.length ? list.reduce((s, r) => s + f(r), 0) / list.length : null);
  return { n: ok.length, of: rs.length, t: mean(ok, (r) => r.t), taken: mean(rs, (r) => r.taken), worst: Math.max(...rs.map((r) => r.taken)), eArrive: mean(ok, (r) => r.eArrive), dealtB: mean(ok, (r) => r.dealtB), takenB: mean(ok, (r) => r.takenB) };
}

// ---- output -----------------------------------------------------------------------------------------------------------
const f1 = (x) => (x == null ? '—' : Number.isFinite(x) ? x.toFixed(1) : '∞');
const f2 = (x) => (x == null ? '—' : x.toFixed(2));
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const out = [];
const print = (s = '') => { out.push(s); console.log(s); };

const weapons = Object.values(PARTS).filter((P) => P.meta.slot === 'weapon').map((P) => P.meta.id).filter((id) => !ONLY || ONLY.has(id));
const classOf = (id) => PARTS[id].meta.class || 'melee';
const usesEnergy = (id) => classOf(id) === 'energy' || PARTS[id].meta.energy != null;
const DAMAGING = (id) => id !== 'beamTractor';

function audit(label) {
  const result = { ranged: {}, energy: {}, melee: {}, approach: {} };
  print(`\n## ${label}\n`);
  // Ranged weapons at their sensible range, thorium + cell, standing.
  const ranged = weapons.filter((id) => classOf(id) !== 'melee');
  const rows = [];
  for (const id of ranged) {
    const dist = id === 'pulseNova' ? 3 : sensible(id);
    const f = measureRanged(id, dist);
    const cost = partCost(id);
    result.ranged[id] = { cost, dist, ...f };
    rows.push([PARTS[id].meta.name, cost, dist, f1(f.burst2), f1(f.dps10), f1(f.dps30), f1(f.steady), f1(f.ttk), f2(f.dps10 / cost), f2(f.dps30 / cost), f.self ? f1(f.self) : '', f.cSus != null ? `c ${f.cSus}` : '']);
  }
  print('### Ranged: steel hover target held at a sensible range, thorium + cell, attacker standing\n');
  print(table(['weapon', 'pts', 'm', 'burst 2 s', 'DPS 10 s', 'DPS 30 s', 'DPS 20-30 s', 'TTK s', 'DPS10/pt', 'DPS30/pt', 'self dmg', 'pulse release'], rows));

  // Range profile.
  const prof = [];
  for (const id of ranged.filter(DAMAGING)) {
    const r = [5, 10, 15, 25].map((d) => measureRanged(id, d, { ticks: 10 * T }).dps10);
    result.ranged[id].profile = r;
    prof.push([PARTS[id].meta.name, ...r.map(f1)]);
  }
  print('\n### Range profile: DPS over 10 s at 5 / 10 / 15 / 25 m (thorium + cell, standing)\n');
  print(table(['weapon', '5 m', '10 m', '15 m', '25 m'], prof));

  // Energy weapons: three supplies.
  const erows = [];
  const confs = [['thorium', 'cell', false], ['thorium', 'cell', true], ['plutonium', 'capacitor', true]];
  for (const id of ranged.filter(usesEnergy)) {
    const dist = id === 'pulseNova' ? 3 : sensible(id);
    const fs = confs.map(([reactor, battery, move]) => measureRanged(id, dist, { reactor, battery, move }));
    result.energy[id] = fs;
    const [a, b, c] = fs;
    erows.push([PARTS[id].meta.name, f1(a.draw1), f1(a.tEmpty), pct(a.batt), f1(a.burst2 / 2), f1(a.steady), f1(b.draw1), f1(b.tEmpty), pct(b.batt), f1(b.steady), f1(c.tEmpty), pct(c.batt), f1(c.steady), a.burst2 ? `${pct(b.steady / (a.burst2 / 2))} / ${pct(c.steady / (a.burst2 / 2))}` : '']);
  }
  print('\n### Energy: drawn in the first second of full use, seconds to < 5% battery (— = never), battery at 30 s, and DPS 20-30 s (steady state)\n');
  print('Columns: Th = thorium 12/s + cell 100; "mov" = strafing all the while (the hover draws up to 10/s itself); Pu = plutonium 24/s + capacitor 170, strafing. Peak = DPS over the first 2 s on a full battery. Last column: steady DPS moving, thorium / plutonium, as a share of that peak. A powered gun (meta.power) never quite empties the battery: its draw falls with the square of the charge, so it fades to where its draw meets the reactor instead.\n');
  print(table(['weapon', 'Th draw 1 s', 'Th empty s', 'Th batt 30 s', 'peak DPS', 'Th steady', 'Th mov draw 1 s', 'Th mov empty s', 'Th mov batt', 'Th mov steady', 'Pu mov empty s', 'Pu mov batt', 'Pu mov steady', 'mov steady / peak: Th / Pu'], erows));

  // Movement alone.
  {
    const hv = rangedRunHoverOnly();
    print(`\nMovement alone: a strafing steel hover draws ${f1(hv.draw1)} energy in its first second and ${f1(hv.drawSteady)}/s at steady state; battery at 30 s ${pct(hv.batt)} (thorium + cell). It never empties on its own.`);
    result.hover = hv;
  }

  // Melee.
  const melee = weapons.filter((id) => classOf(id) === 'melee');
  if (melee.length) {
    const srows = [];
    for (const id of melee) {
      const a = spinUp(id), b = spinUp(id, { move: true }), c = spinUp(id, { full: true, ticks: 4 * T }), p = spinUp(id, { move: true, reactor: 'plutonium', battery: 'capacitor' });
      result.melee[id] = { spin: { a, b, c, p }, reach: reachOf(id) };
      srows.push([PARTS[id].meta.name, partCost(id), `${f2(reachOf(id))} / ${f2(c.tipR)}`, f2(a.to6), f1(c.top3), f1(a.draw1), f1(a.tEmpty), pct(a.batt30), f1(a.w30), f1(b.w30), pct(b.batt30), f1(p.w30)]);
    }
    print('\n### Blades: spin on a hover (rad/s relative to the core)\n');
    print('Free-floating hover. top = after 3 s on a battery kept full; "30 s" = still spinning after 30 s on thorium + cell (standing / with the hover\'s movement draw), Pu = plutonium + capacitor with movement draw.\n');
    print(table(['blade', 'pts', 'reach m: pin / from c.o.m. spinning', 's to 6 rad/s', 'top (full)', 'draw 1 s', 'empty s', 'batt 30 s', 'spin 30 s', 'spin 30 s mov', 'batt 30 s mov', 'spin 30 s Pu mov'], srows));

    const hrows = [], WS = [4, 6, 8, 10, 12, 14];
    for (const id of melee) {
      const cells = [];
      const per = [];
      for (const w of WS) {
        const got = [];
        for (const dd of [tipFor(id) - 0.7, tipFor(id) - 0.3, tipFor(id) + 0.1]) for (const ah of [0.6, 0.9, 1.2]) { const h = hitAt(id, w, dd, ah); if (h) got.push(h.d); }
        const mean = got.length ? got.reduce((s, x) => s + x, 0) / got.length : null;
        per.push(mean); cells.push(got.length ? `${f1(mean)} / ${f1(Math.max(...got))}` : 'n/a');
      }
      result.melee[id].perHit = Object.fromEntries(WS.map((w, i) => [w, per[i]]));
      hrows.push([PARTS[id].meta.name, ...cells]);
    }
    print('\n### Blades: damage of one blow at a given spin (free hover; mean / best of 9: three distances from the centre of mass about the tip x three approach angles)\n');
    print(table(['blade', ...WS.map((w) => `${w} rad/s`)], hrows));

    const mrows = [];
    for (const id of melee) {
      const cost = partCost(id), kat = isKatana(id);
      let best = null;
      for (const dd of [tipFor(id) - 0.9, tipFor(id) - 0.5, tipFor(id) - 0.1, tipFor(id) + 0.3]) {
        const r = meleeRun({ id, dist: dd, iaido: kat }), dps30 = sum(r.dmg) / 30;
        if (!best || dps30 > best.dps30) best = { r, dps30, dd };
      }
      // Against a target holding a Gun (aimed at the blade mech, not fired): its barrel is in the blade's way. The mean
      // over the four distances, with the 0.5 s re-close.
      let gunSum = 0;
      for (const dd of [tipFor(id) - 0.9, tipFor(id) - 0.5, tipFor(id) - 0.1, tipFor(id) + 0.3]) gunSum += sum(meleeRun({ id, dist: dd, reclose: T / 2, iaido: kat, armed: 'gun' }).dmg) / 30;
      const r = best.r, n = r.hits.length;
      let acc = 0, ttk = null;
      for (let i = 0; i < r.dmg.length; i++) { acc += r.dmg[i]; if (ttk == null && acc >= TARGET_HP) ttk = (i + 1) / T; }
      const mov = meleeRun({ id, dist: best.dd, move: true, iaido: kat }), slow = meleeRun({ id, dist: best.dd, reclose: T / 2, iaido: kat });
      const spinOnly = kat ? meleeRun({ id, dist: best.dd }) : null;
      const row = { cost, dist: best.dd, burst2: sum(r.dmg, 0, 2 * T), dps10: sum(r.dmg, 0, 10 * T) / 10, dps30: best.dps30, steady: sum(r.dmg, 20 * T) / 10, ttk, hit: n ? sum(r.hits.map((h) => h.d)) / n : 0, hitsPerS: n / 30, movSteady: sum(mov.dmg, 20 * T) / 10, slow30: sum(slow.dmg) / 30, gun30: gunSum / 4, spinOnly30: spinOnly ? sum(spinOnly.dmg) / 30 : null };
      result.melee[id].dps = row;
      mrows.push([PARTS[id].meta.name, cost, f1(best.dd), f1(row.burst2), f1(row.dps10), f1(row.dps30), f1(row.steady), f1(row.movSteady), f1(row.slow30), f1(row.gun30), f1(row.ttk), f1(row.hit), f2(row.hitsPerS), f2(row.dps10 / cost), f2(row.dps30 / cost), kat ? f1(row.spinOnly30) : '']);
    }
    print('\n### Blades: sustained damage, re-engaging (free hover, 2 s spin-up; a target knocked away is put back in reach at once, or after 0.5 s; best of four distances from the centre of mass; thorium + cell; "mov" adds the hover\'s movement draw; katana family also taps Iaido when ready)\n');
    print(table(['blade', 'pts', 'm', 'burst 2 s', 'DPS 10 s', 'DPS 30 s', 'DPS 20-30 s', 'DPS 20-30 s mov', 'DPS 30 s, 0.5 s re-close', '... vs a Gun-armed target (mean of 4 distances)', 'TTK s', 'per hit', 'hits/s', 'DPS10/pt', 'DPS30/pt', 'katana: spin only DPS 30 s'], mrows));

    const arows = [];
    for (const id of melee) {
      for (const gun of ['gun', 'smg']) {
        const cells = [];
        const variants = isKatana(id)
          ? [{ mode: 'spin' }, { mode: 'spin', dash: true }, { mode: 'spin', weave: true }, { mode: 'spin', dash: true, weave: true }]
          : [{ mode: 'spin' }, { mode: 'spin', dash: true }, { mode: 'spin', weave: true }, { mode: 'guard' }, { mode: 'guard', dash: true }];
        const res = variants.map((v) => ({ v, r: approachAvg(id, gun, v) }));
        result.approach[`${id}/${gun}`] = res;
        for (const { v, r } of res) cells.push([`${v.mode}${v.dash ? '+dash' : ''}${v.weave ? '+weave' : ''}`, r]);
        for (const [name, r] of cells) arows.push([PARTS[id].meta.name, PARTS[gun].meta.name, name, `${r.n}/${r.of}`, f2(r.t), f1(r.taken), f1(r.worst), pct(r.eArrive), f1(r.dealtB), f1(r.takenB)]);
      }
    }
    print('\n### Blades: closing 15 m on a hover against a held shooter that tracks the core (no lead); then 4 s at arm\'s length\n');
    print('Five runs each, starting -2..2 m off the shooter\'s line. "guard" = blade held braked pointing at the shooter (sword aim to cursor, fire held); "weave" = zigzag while more than 6 m out; katana family Flash Cuts once in its 10-11 m reach. Arrived = tip on the shooter\'s hull or first blade damage. "taken closing" counts everything before arrival (a run that never arrives: its 8 s). The last two columns are per second over 4 s at arm\'s length with the shooter let go (it keeps firing, does not dodge, is knocked about) and the blade mech chasing it with a simple pilot.\n');
    print(table(['blade', 'vs', 'approach', 'arrived', 'arrive s', 'taken closing (mean)', 'worst', 'battery on arrival', 'dealt/s close', 'taken/s close'], arows));
  }
  return result;
}

function rangedRunHoverOnly() {
  reseed();
  const sim = new Sim({ map: RANGE });
  const A = new Mech(sim, 1, DUMMY(), 0, 0);
  const energy = [], draw = [];
  for (let i = 0; i < 30 * T; i++) {
    pin(A, { x: 0, y: 0 });
    A.input = { buttons: strafe(i), aimX: 1, aimY: 0 };
    const e0 = A.energy, gain = Math.min(A.maxEnergy, e0 + A.regen / T) - e0;
    sim.step(); sim.events.length = 0; drainSim(sim);
    energy.push(A.energy); draw.push(e0 + gain - A.energy);
  }
  return { draw1: sum(draw, 0, T), drawSteady: sum(draw, 20 * T) / 10, batt: energy[energy.length - 1] / A.maxEnergy };
}

// ---- run ------------------------------------------------------------------------------------------------------------------
const t0 = Date.now();
print('# Combantics balance audit');
print(`\nReactor thorium ${system('reactor', 'thorium').regen}/s, plutonium ${system('reactor', 'plutonium').regen}/s; cell ${system('battery', 'cell').capacity}, capacitor ${system('battery', 'capacitor').capacity}. Target: steel Hover Sphere, ${TARGET_HP} hull.`);
const base = audit('Baseline');
let prop = null;
if (flag('proposed') || opt('set') || flag('bare')) {
  applyProposed();
  applyBlasts();
  for (const k in tipR) delete tipR[k];   // a blade's geometry may have changed
  PROPOSED_ON = true;
  prop = audit('Proposed (PROPOSED patched in at runtime)');
  // Side by side, the figures that moved.
  const rows = [];
  for (const id of Object.keys(base.ranged)) {
    const a = base.ranged[id], b = prop.ranged[id];
    if (Math.abs(a.dps10 - b.dps10) < 0.05 && Math.abs(a.dps30 - b.dps30) < 0.05 && Math.abs((a.steady || 0) - (b.steady || 0)) < 0.05) {
      const ea = base.energy[id], eb = prop.energy[id];
      if (!ea || Math.abs(ea[1].steady - eb[1].steady) < 0.05) continue;
    }
    const ea = base.energy[id], eb = prop.energy[id];
    rows.push([PARTS[id].meta.name, `${f1(a.dps10)} → ${f1(b.dps10)}`, `${f1(a.dps30)} → ${f1(b.dps30)}`, `${f1(a.ttk)} → ${f1(b.ttk)}`, `${f2(a.dps30 / a.cost)} → ${f2(b.dps30 / b.cost)}`,
      ea ? `${f1(ea[0].tEmpty)} → ${f1(eb[0].tEmpty)}` : '', ea ? `${f1(ea[1].steady)} → ${f1(eb[1].steady)}` : '', ea ? `${f1(ea[2].steady)} → ${f1(eb[2].steady)}` : '']);
  }
  print('\n## Baseline → proposed, what moved\n');
  print(table(['weapon', 'DPS 10 s', 'DPS 30 s', 'TTK s', 'DPS30/pt', 'Th empty s', 'Th mov steady', 'Pu mov steady'], rows));
  const mrows = [];
  for (const id of Object.keys(base.melee)) {
    const a = base.melee[id].dps, b = prop.melee[id].dps;
    if (Math.abs(a.dps30 - b.dps30) < 0.05) continue;
    const ca = base.approach[`${id}/gun`]?.[0]?.r, cb = prop.approach[`${id}/gun`]?.[0]?.r;
    mrows.push([PARTS[id].meta.name, `${f1(a.dps10)} → ${f1(b.dps10)}`, `${f1(a.slow30)} → ${f1(b.slow30)}`, `${f1(a.gun30)} → ${f1(b.gun30)}`, `${f1(a.movSteady)} → ${f1(b.movSteady)}`, `${f1(a.ttk)} → ${f1(b.ttk)}`, ca && cb ? `${f1(ca.dealtB)} / ${f1(ca.takenB)} → ${f1(cb.dealtB)} / ${f1(cb.takenB)}` : '']);
  }
  if (mrows.length) {
    print('');
    print(table(['blade', 'DPS 10 s (re-engaging)', 'DPS 30 s, 0.5 s re-close', 'vs Gun-armed', 'DPS 20-30 s mov', 'TTK s', 'vs Gun at arm\'s length, spinning: dealt / taken per s'], mrows));
  }
}
if (flag('json')) console.log(JSON.stringify({ base, prop }, (k, v) => (v instanceof Float64Array ? undefined : v)));
console.error(`\n(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
