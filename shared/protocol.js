// The wire format between server and browser.
//
// Text frames are JSON objects with a `t` field:
//   server -> client
//     welcome  { pid, tick, map, kinds:[name by kind id], players:[Player], ents:[EntRec] }
//     ents     { tick, add:[EntRec], del:[id], at:[[id, x, y, angle]], late:[id], by:[[id, pid]] }
//                                                             always sent before the snapshot that uses them. at: where
//                                                             rounds were at an impact or removal. late: removals a round
//                                                             caused; by: removals a player caused (both are held by the
//                                                             browser until the past it draws reaches `tick`)
//     mech     { tick, pid, loadout, ids:[entity ids in build order], x, y }   a player (re)spawned; ids[0] is the core
//     players  { list:[Player] }                              Player = { pid, name, color, bot, guest, role, kills, deaths, streak, bestStreak, alive, loadout,
//                                                             points (to build with), level (points when its mech dropped),
//                                                             score (this run: per kill, victim level / own level) }
//     ev       { tick, list:[event] }                         see docs/events in shared/sim: hit, kill, break, boom, clang, spark, shot, swing, dash...
//                                                             an event with `late` is something a round did
//     respawn  { at, points }                                 you died: the tick you may drop in again from, and your points now
//     over     { score, kills, deaths, bestStreak }                  you died at the top level: that run's score (you start over)
//     chat     { from, text, role }                           role: 'player' | 'admin' | 'bot' | 'system'
//     pong     { c, tick, pings:[[pid, ms]] }                    every human's last reported round trip
//   client -> server
//     loadout  { loadout }                                    applies at the next spawn (trimmed to your points)
//     hold     { on }                                         on: stay out while dead (menu open). The server sets it
//                                                             at every death; off drops you back in
//     chat     { text }
//     ping     { c, rtt }                                      rtt: this client's last measured round trip, ms
//   EntRec = [id, kindId, ownerPid, scale, material | 0, hp | -1]
//
// Binary frames:
//   client -> server  INPUT:    u8 2, u32 seq, u32 buttons, i16 aimX*100, i16 aimY*100   (aim is relative to the core, metres)
//   server -> client  SNAPSHOT: u8 1, u32 tick, u32 ack (last input seq applied), f32 hp,
//                               u8 nVars, f32[nVars] (Mech.getVars),
//                               u8 nOwn, nOwn x { u16 id, f32 x, y, angle, vx, vy, w }   (the receiver's own mech, exact)
//                               u8 m, m x { u16 pid, u8 hp/maxHp*255, u8 energy/maxEnergy*255, u8 flags, u8 aim }   (every living mech; FLAG bits; aim angle in 256ths of a turn)
//                               u16 n, n x { u16 id, i16 x*100, y*100, angle*10430, vx*100, vy*100, w*200 }
// Entities absent from a snapshot have not moved since they were last sent.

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

// The shared section (mech status + entities) is the same for every client, so the server encodes it once.
const frac255 = (a, b) => Math.max(0, Math.min(255, Math.round((a / (b || 1)) * 255)));
export function encodeEntities(ents, mechs = []) {
  const out = new Uint8Array(1 + mechs.length * 6 + 2 + ents.length * 14), v = new DataView(out.buffer);
  let o = 0;
  v.setUint8(o++, mechs.length);
  for (const m of mechs) {
    v.setUint16(o, m.pid); v.setUint8(o + 2, frac255(m.hp, m.maxHp)); v.setUint8(o + 3, frac255(m.energy, m.maxEnergy));
    v.setUint8(o + 4, m.flags ? m.flags() : 0);
    v.setUint8(o + 5, m.input ? Math.round(Math.atan2(m.input.aimY, m.input.aimX) / (Math.PI * 2) * 256) & 255 : 0);
    o += 6;
  }
  v.setUint16(o, ents.length);
  o += 2;
  for (const ent of ents) {
    const b = ent.body, p = b.getPosition(), lv = b.getLinearVelocity();
    v.setUint16(o, ent.id);
    v.setInt16(o + 2, i16(p.x * 100)); v.setInt16(o + 4, i16(p.y * 100));
    v.setInt16(o + 6, i16(wrap(b.getAngle()) * ANG));
    v.setInt16(o + 8, i16(lv.x * 100)); v.setInt16(o + 10, i16(lv.y * 100));
    v.setInt16(o + 12, i16(b.getAngularVelocity() * 200));
    o += 14;
  }
  return out;
}

// mech may be null (dead or spectating).
export function encodeSnapshot(tick, ack, mech, entitySection) {
  const vars = mech ? mech.getVars() : [];
  const own = mech ? mech.ents : [];
  const head = 15 + vars.length * 4 + own.length * 26;
  const out = new Uint8Array(head + entitySection.length), v = new DataView(out.buffer);
  v.setUint8(0, MSG_SNAPSHOT); v.setUint32(1, tick); v.setUint32(5, ack >>> 0);
  v.setFloat32(9, mech ? mech.hp : 0);
  v.setUint8(13, vars.length);
  let o = 14;
  for (const x of vars) { v.setFloat32(o, x); o += 4; }
  v.setUint8(o++, own.length);
  for (const ent of own) {
    const b = ent.body, p = b.getPosition(), lv = b.getLinearVelocity();
    v.setUint16(o, ent.id);
    v.setFloat32(o + 2, p.x); v.setFloat32(o + 6, p.y); v.setFloat32(o + 10, b.getAngle());
    v.setFloat32(o + 14, lv.x); v.setFloat32(o + 18, lv.y); v.setFloat32(o + 22, b.getAngularVelocity());
    o += 26;
  }
  out.set(entitySection, o);
  return out;
}

// Returns { tick, ack, hp, vars:[], own:[{id,x,y,a,vx,vy,w}], mechs:[{pid,hp,energy (fractions 0..1),flags,aim (radians)}], ents:[...] }.
export function decodeSnapshot(buffer) {
  const v = new DataView(buffer);
  const snap = { tick: v.getUint32(1), ack: v.getUint32(5), hp: v.getFloat32(9), vars: [], own: [], mechs: [], ents: [] };
  const nVars = v.getUint8(13);
  let o = 14;
  for (let i = 0; i < nVars; i++) { snap.vars.push(v.getFloat32(o)); o += 4; }
  const nOwn = v.getUint8(o++);
  for (let i = 0; i < nOwn; i++) {
    snap.own.push({
      id: v.getUint16(o), x: v.getFloat32(o + 2), y: v.getFloat32(o + 6), a: v.getFloat32(o + 10),
      vx: v.getFloat32(o + 14), vy: v.getFloat32(o + 18), w: v.getFloat32(o + 22),
    });
    o += 26;
  }
  const nm = v.getUint8(o++);
  for (let i = 0; i < nm; i++) { snap.mechs.push({ pid: v.getUint16(o), hp: v.getUint8(o + 2) / 255, energy: v.getUint8(o + 3) / 255, flags: v.getUint8(o + 4), aim: v.getUint8(o + 5) / 256 * Math.PI * 2 }); o += 6; }
  const n = v.getUint16(o); o += 2;
  for (let i = 0; i < n; i++) {
    snap.ents.push({
      id: v.getUint16(o), x: v.getInt16(o + 2) / 100, y: v.getInt16(o + 4) / 100, a: v.getInt16(o + 6) / ANG,
      vx: v.getInt16(o + 8) / 100, vy: v.getInt16(o + 10) / 100, w: v.getInt16(o + 12) / 200,
    });
    o += 14;
  }
  return snap;
}

export const entRec = (ent) => [ent.id, ent.kind.id, ent.owner, ent.scale, ent.mat || 0, ent.hp == null ? -1 : Math.round(ent.hp)];
