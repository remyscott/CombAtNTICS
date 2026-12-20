// The wire format between server and browser.
//
// The socket is /ws?lobby=<id> (src/app.js): which lobby to join (GET /api/lobbies lists them); left out, the default
// lobby. A lobby that cannot be joined (closed, not open yet, full) sends `kicked` with the reason and closes.
//
// Text frames are JSON objects with a `t` field:
//   server -> client
//     welcome  { pid, tick, map, drift?, dig?, lobby, rules:{ start, max }, kinds:[name by kind id], players:[Player], ents:[EntRec] }
//                                                             lobby: its id; rules: the points a run starts at / ends at
//                                                             drift: { k0, speed, seed, height, only? } on the Drift: its strip and
//                                                             where its window stands. dig: all that has been dug in that window
//                                                             (map.drift.digState(), shared/terrain/index.js), only when anything is;
//                                                             loaded before the ground is made
//     kicked   { reason }                                     you were taken out (or refused); the socket closes
//     tick     { tick, add:[EntRec], del:[id], at:[[id, x, y, angle]], late:[id] | 1, by:[[id, pid]], mech:[Spawn], ev:[event] }
//                                                             what happened in one tick (each part only when there is some), taken
//                                                             in that order and always sent before the snapshot that uses it.
//                                                             at: where rounds were at an impact or removal. late: removals a round
//                                                             caused (1: all of del); by: removals a player caused (both are held
//                                                             by the browser until the past it draws reaches `tick`).
//                                                             Spawn = { pid, loadout, ids:[entity ids in build order], x, y, hp, maxHp }:
//                                                             a player (re)spawned; ids[0] is the core.
//                                                             ev: see docs/events in shared/sim: hit, kill, break, boom, clang, spark,
//                                                             shot, swing, dash... an event with `late` is something a round did
//     drift    { k0, open }                                   the Drift's window has stepped on to square k0 (the browser rebuilds
//                                                             the same); open: the last square in play
//     dig      { tick, d:[X, Y, R, S, X, Y, R, S, ...] }      the digs that changed the Drift's ground in step `tick`, in the order
//                                                             taken, four whole numbers each (quantDig: centre and radius in 1/8 m,
//                                                             strength 1..255). Sent before that tick's `tick` and any `drift`; the
//                                                             browser takes them on its copy in the same order, so its ground is
//                                                             the server's point for point
//     players  { up:[Player, only pid and the fields that changed], del:[pid] }   changes to the list in welcome
//                                                             Player = { pid, name, color, bot, guest, role, kills, deaths, streak, bestStreak, alive, loadout,
//                                                             points (to build with), level (points when its mech dropped),
//                                                             score (this run: per kill, victim level / own level),
//                                                             paint, care, tag, badge (cosmetic item ids or null: shared/cosmetics.js),
//                                                             wear (the other worn items, comma-joined, or null: cosmetics.js wearOf) }
//     respawn  { at, points }                                 you died: the tick you may drop in again from, and your points now
//     over     { score, kills, deaths, bestStreak, rank, seconds, lives, levels, place, xp }
//                                                             you died at the top level: that run's report (you start over).
//                                                             xp: { gained, parts:[{ label, xp }], before, after, runs, kept }
//     chat     { from, text, role }                           role: 'player' | 'admin' | 'bot' | 'system'
//     pong     { c, tick, pings:[[pid, ms]] }                    every human's last reported round trip
//     emote    { pid, id }                                     a player's emote (shared/cosmetics.js EMOTES), over their mech
//   client -> server
//     loadout  { loadout }                                    applies at the next spawn (trimmed to your points)
//     hold     { on }                                         on: stay out while dead (menu open). The server sets it
//                                                             at every death; off drops you back in
//     chat     { text }
//     emote    { id }                                         one of your emotes (owned; at most one every 1.5 s)
//     ping     { c, rtt }                                      rtt: this client's last measured round trip, ms
//   EntRec = [id, kindId, ownerPid, scale, material | 0, hp | -1]
//
// Binary frames:
//   client -> server  INPUT:    u8 2, u32 seq, u32 buttons, i16 aimX*100, i16 aimY*100   (aim is relative to the core, metres)
//   server -> client  SNAPSHOT: u8 1, uv tick, uv ack (last input seq applied), then two sections. Every snapshot is
//                               coded against the one before it on the same socket (the socket is reliable and in
//                               order), so both ends keep a little state: snapshotState() here, the Game's there.
//                               uv / sv: unsigned / zigzag-signed varint, 7 bits a byte, low bits first.
//     own (the receiver's mech): u8 mode. 0: no mech.
//                               1 (a mech not sent before): u8 nVars, u8 nOwn, nOwn x u16 id, f32 hp, f32[nVars] (Mech.getVars)
//                               2: 1 + nVars bits (low bit first) of which of those floats changed, then the ones that did
//                               1 and 2: then nOwn x body, to 0.05 mm (FINE below)
//     shared (the same bytes for everyone):
//                               uv m, m x { uv pid, u8 mask, the fields in mask: u8 hp/maxHp*255 (1), u8 energy/maxEnergy*255 (2),
//                                           uv flags (4; FLAG bits: one byte for the first seven, two up to FLAG_BITS),
//                                           u8 aim (8; 256ths of a turn) }   (mechs whose status changed)
//                               uv n, n x { sv id - the id before it, body }   (COARSE: x, y to the cm, each value an i16)
//     body: u8 head, then an sv for each field in head, velocity first. head bits 0..5: x, y, angle, vx, vy, w.
//                               bit 7: not sent before (the values themselves). Otherwise a velocity is its change,
//                               and a position how far it is from where the velocities, old and new, would have
//                               carried it in one snapshot interval (two with bit 6): mostly nothing, so mostly not sent.
// Entities absent from a snapshot have not moved since they were last sent.

import { TICK_RATE, SNAPSHOT_EVERY, FLAG_BITS } from './constants.js';

export const MSG_SNAPSHOT = 1, MSG_INPUT = 2;
const ANG = 32768 / Math.PI;
const i16 = (v) => (v > 32767 ? 32767 : v < -32768 ? -32768 : Math.round(v));
function wrap(a) {
  a %= Math.PI * 2;
  if (a >= Math.PI) a -= Math.PI * 2; else if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function encodeInput(seq, buttons, aimX, aimY) {
  const buf = new ArrayBuffer(13), v = new DataView(buf);
  v.setUint8(0, MSG_INPUT); v.setUint32(1, seq); v.setUint32(5, buttons >>> 0);
  v.setInt16(9, i16(aimX * 100)); v.setInt16(11, i16(aimY * 100));
  return buf;
}

export function decodeInput(data) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (v.byteLength < 13 || v.getUint8(0) !== MSG_INPUT) return null;
  return { seq: v.getUint32(1), buttons: v.getUint32(5), aimX: v.getInt16(9) / 100, aimY: v.getInt16(11) / 100 };
}

class Writer {
  constructor() { this.b = new Uint8Array(1024); this.v = new DataView(this.b.buffer); this.o = 0; }
  need(n) {
    if (this.o + n <= this.b.length) return;
    const b = new Uint8Array(Math.max(this.b.length * 2, this.o + n));
    b.set(this.b); this.b = b; this.v = new DataView(b.buffer);
  }
  u8(x) { this.need(1); this.b[this.o++] = x; }
  u16(x) { this.need(2); this.v.setUint16(this.o, x); this.o += 2; }
  f32(x) { this.need(4); this.v.setFloat32(this.o, x); this.o += 4; }
  uv(x) { this.need(5); while (x >= 128) { this.b[this.o++] = (x % 128) | 128; x = Math.floor(x / 128); } this.b[this.o++] = x; }
  sv(x) { this.uv(x < 0 ? -2 * x - 1 : 2 * x); }
  bytes(a) { this.need(a.length); this.b.set(a, this.o); this.o += a.length; }
  take() { const out = this.b.slice(0, this.o); this.o = 0; return out; }
}
class Reader {
  constructor(buffer) { this.b = new Uint8Array(buffer); this.v = new DataView(buffer); this.o = 0; }
  u8() { return this.b[this.o++]; }
  u16() { this.o += 2; return this.v.getUint16(this.o - 2); }
  f32() { this.o += 4; return this.v.getFloat32(this.o - 4); }
  uv() { let x = 0, m = 1, c; do { c = this.b[this.o++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; }
  sv() { const x = this.uv(); return x % 2 ? -(x + 1) / 2 : x / 2; }
}
const W = new Writer();

// What both ends remember of the snapshots so far. The server keeps one for the shared section (ents by entity,
// mechs by Mech) and an `own` per player; a browser keeps one per connection (ents by id, mechs by pid).
export const snapshotState = () => ({ ents: new Map(), mechs: new Map(), own: null });
export const sharedState = () => ({ ents: new WeakMap(), mechs: new WeakMap() });

const wrap16 = (d) => ((((d + 32768) % 65536) + 65536) % 65536) - 32768;
// Two scales (units per metre, radian, m/s, rad/s). COARSE for what everyone is told of everything: each value an
// i16, the angle wrapping. FINE for a player's own mech, which its prediction starts from: 0.05 mm, as varints.
const COARSE = { p: 100, a: ANG, v: 50, w: 100, i16: true }, FINE = { p: 20000, a: 20000, v: 2000, w: 2000, i16: false };
// How far velocity carries a position field (x, y, angle) over a snapshot interval, in that field's units. The
// physics moves a body by its new velocity each tick, so across the interval the newer velocity counts for more.
for (const S of [COARSE, FINE]) { const k = SNAPSHOT_EVERY / (4 * TICK_RATE); S.carry = [S.p / S.v * k, S.p / S.v * k, S.a / S.w * k]; }
const drift = (S, i, from, to, twice) => Math.round((from[i + 3] + 3 * to[i + 3]) * S.carry[i] * (twice ? 2 : 1));
function quantize(ent, S) {
  const b = ent.body, p = b.getPosition(), lv = b.getLinearVelocity(), n = S.i16 ? i16 : Math.round;
  // (positions are not held to an i16: they go out as varint changes, and the Drift's arena travels far past 327 m)
  return [Math.round(p.x * S.p), Math.round(p.y * S.p), n((S.i16 ? wrap(b.getAngle()) : b.getAngle()) * S.a), n(lv.x * S.v), n(lv.y * S.v), n(b.getAngularVelocity() * S.w)];
}
const FLAG_MASK = (1 << FLAG_BITS) - 1;
const frac255 = (a, b) => Math.max(0, Math.min(255, Math.round((a / (b || 1)) * 255)));
const status = (m) => [frac255(m.hp, m.maxHp), frac255(m.energy, m.maxEnergy), m.flags ? m.flags() & FLAG_MASK : 0, m.input ? Math.round(Math.atan2(m.input.aimY, m.input.aimX) / (Math.PI * 2) * 256) & 255 : 0];

const ORDER = [3, 4, 5, 0, 1, 2], ZERO = [0, 0, 0, 0, 0, 0];
// One body: u8 head, then an sv for each field in it. from: what the reader has (null: nothing). twice: it was
// last sent two snapshots ago, not one.
function writeBody(S, from, to, twice = false) {
  let head = from ? (twice ? 64 : 0) : 128;
  const d = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i++) {
    d[i] = to[i] - (from ? from[i] : 0);
    if (i < 3 && from) d[i] -= drift(S, i, from, to, twice);
    if (i === 2 && S.i16) d[i] = wrap16(d[i]);
    if (d[i]) head |= 1 << i;
  }
  W.u8(head);
  for (const i of ORDER) if (d[i]) W.sv(d[i]);
}
function readBody(r, S, was) {
  const head = r.u8(), abs = head & 128, s = abs ? [0, 0, 0, 0, 0, 0] : was.slice();
  for (const k of ORDER) {
    if (head & (1 << k)) s[k] += r.sv();
    if (k < 3 && !abs) s[k] += drift(S, k, was, s, head & 64);
  }
  if (S.i16) s[2] = wrap16(s[2]);
  return s;
}
const bodyOf = (S, id, s) => ({ id, x: s[0] / S.p, y: s[1] / S.p, a: s[2] / S.a, vx: s[3] / S.v, vy: s[4] / S.v, w: s[5] / S.w });
function writeMech(pid, from, to) {
  let mask = 0;
  for (let i = 0; i < 4; i++) if (!from || from[i] !== to[i]) mask |= 1 << i;
  if (!mask) return 0;
  W.uv(pid); W.u8(mask);
  // The flags (field 2) are a varint: more than eight of them now, the common ones still a byte.
  for (let i = 0; i < 4; i++) if (mask & (1 << i)) { if (i === 2) W.uv(to[i]); else W.u8(to[i]); }
  return 1;
}

// The shared section (mech status + entities) is the same for every client, so the server encodes it once.
// ents: what moved; mechs: every living mech. state (sharedState) is brought up to date with what was sent.
export function encodeEntities(ents, mechs, state, tick = 0) {
  const body = new Writer();
  let n = 0;
  // (The count goes first but is known last: the records are written to W, then copied behind it.)
  for (const m of mechs) { const to = status(m); n += writeMech(m.pid, state.mechs.get(m), to); state.mechs.set(m, to); }
  body.uv(n); body.bytes(W.take());
  let prev = 0;
  for (const ent of ents) {
    const from = state.ents.get(ent), to = quantize(ent, COARSE);
    to.tick = tick;
    W.sv(ent.id - prev);
    writeBody(COARSE, from, to, !!from && tick - from.tick === SNAPSHOT_EVERY * 2);
    state.ents.set(ent, to);
    prev = ent.id;
  }
  body.uv(ents.length); body.bytes(W.take());
  return body.take();
}

// The same section for someone who has just connected: everything there is, as everyone else last heard of it
// (so the changes that follow mean the same to them), or as it is now if it was never sent. state is not changed.
export function encodeEverything(ents, mechs, state) {
  const body = new Writer();
  for (const m of mechs) writeMech(m.pid, null, state.mechs.get(m) || status(m));
  body.uv(mechs.length); body.bytes(W.take());
  let prev = 0;
  for (const ent of ents) { W.sv(ent.id - prev); writeBody(COARSE, null, state.ents.get(ent) || quantize(ent, COARSE)); prev = ent.id; }
  body.uv(ents.length); body.bytes(W.take());
  return body.take();
}

// mech may be null (dead or spectating). own: what this player was last sent of its mech ({ mech, f, q } or null);
// returns { frame, own } with the frame to send and what to remember.
export function encodeSnapshot(tick, ack, mech, entitySection, own = null) {
  W.u8(MSG_SNAPSHOT); W.uv(tick); W.uv(ack >>> 0);
  if (!mech) W.u8(0);
  else {
    const vars = mech.getVars(), ents = mech.ents;
    const f = Float32Array.of(mech.hp, ...vars), q = ents.map((ent) => quantize(ent, FINE));
    const fresh = !own || own.mech !== mech || own.f.length !== f.length || own.q.length !== q.length;
    if (fresh) {
      W.u8(1); W.u8(vars.length); W.u8(ents.length);
      for (const ent of ents) W.u16(ent.id);
      for (const x of f) W.f32(x);
    } else {
      W.u8(2);
      const old = own.f;
      for (let i = 0; i < f.length; i += 8) {
        let bits = 0;
        for (let j = 0; j < 8 && i + j < f.length; j++) if (f[i + j] !== old[i + j]) bits |= 1 << j;
        W.u8(bits);
      }
      for (let i = 0; i < f.length; i++) if (f[i] !== old[i]) W.f32(f[i]);
    }
    for (let i = 0; i < q.length; i++) writeBody(FINE, fresh ? null : own.q[i], q[i]);
    own = { mech, f, q };
  }
  W.bytes(entitySection);
  return { frame: W.take(), own: mech ? own : null };
}

// Returns { tick, ack, hp, vars:[], own:[{id,x,y,a,vx,vy,w}], mechs:[{pid,hp,energy (fractions 0..1),flags,aim (radians)}], ents:[...] }.
// mechs: the ones whose status changed (each complete). state: this connection's snapshotState().
export function decodeSnapshot(buffer, state) {
  const r = new Reader(buffer);
  r.u8();
  const snap = { tick: r.uv(), ack: r.uv(), hp: 0, vars: [], own: [], mechs: [], ents: [] };
  const mode = r.u8();
  if (mode === 1) {
    const nVars = r.u8(), ids = [];
    for (let i = r.u8(); i > 0; i--) ids.push(r.u16());
    const f = new Float32Array(1 + nVars);
    for (let i = 0; i < f.length; i++) f[i] = r.f32();
    state.own = { ids, f, q: ids.map(() => null) };
  } else if (mode === 2) {
    const f = state.own.f, at = r.o;
    r.o += Math.ceil(f.length / 8);
    for (let i = 0; i < f.length; i++) if (r.b[at + (i >> 3)] & (1 << (i & 7))) f[i] = r.f32();
  } else state.own = null;
  if (state.own) {
    const { ids, f, q } = state.own;
    snap.hp = f[0];
    for (let i = 1; i < f.length; i++) snap.vars.push(f[i]);
    for (let i = 0; i < ids.length; i++) snap.own.push(bodyOf(FINE, ids[i], q[i] = readBody(r, FINE, q[i])));
  }
  for (let i = r.uv(); i > 0; i--) {
    const pid = r.uv(), mask = r.u8();
    const s = state.mechs.get(pid) || state.mechs.set(pid, [0, 0, 0, 0]).get(pid);
    for (let k = 0; k < 4; k++) if (mask & (1 << k)) s[k] = k === 2 ? r.uv() : r.u8();
    snap.mechs.push({ pid, hp: s[0] / 255, energy: s[1] / 255, flags: s[2], aim: s[3] / 256 * Math.PI * 2 });
  }
  let id = 0;
  for (let i = r.uv(); i > 0; i--) {
    id += r.sv();
    const s = readBody(r, COARSE, state.ents.get(id));
    state.ents.set(id, s);
    snap.ents.push(bodyOf(COARSE, id, s));
  }
  return snap;
}

export const entRec = (ent) => [ent.id, ent.kind.id, ent.owner, ent.scale, ent.mat || 0, ent.hp == null ? -1 : Math.round(ent.hp)];
