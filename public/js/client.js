// The game client: the socket, the entity views, and client-side prediction.
//
// Remote entities are drawn in the past: each keeps a short buffer of snapshot states and is interpolated at
// (server time - INTERP_TICKS). The local player's mech is drawn in the present: the browser runs the same
// simulation code as the server (shared/sim) on its own inputs, and every snapshot rewinds the mech to the
// server's state and replays the inputs the server had not yet seen. Nearby entities exist in that local
// simulation as "ghosts" reset from each snapshot, so swinging into a crate or another player is predicted too.
// What is left over after a correction is blended away over a few frames instead of snapping.

import { Vec2 } from 'planck';
import { Sim } from '/shared/sim/sim.js';
import { Mech } from '/shared/sim/mech.js';
import { MAPS } from '/shared/maps.js';
import { KINDS } from '/shared/kinds.js';
import { MSG_SNAPSHOT, encodeInput, decodeSnapshot } from '/shared/protocol.js';
import { DT, TICK_RATE, SNAPSHOT_EVERY } from '/shared/constants.js';

const INTERP_TICKS = 6;          // remote entities are shown 100 ms behind the server
const MAX_PENDING = 90;          // unacknowledged inputs kept for replay (1.5 s)
const ERR_DECAY = 14;            // per second; how fast a prediction error is blended out
const HEAR_RADIUS = 45;          // metres at which sounds fade to nothing

export class GameClient {
  constructor() {
    this._on = new Map();
    this.ws = null;
    this.me = null;
    this.map = null;
    this.players = new Map();
    this.views = new Map();        // id -> view (everything drawable)
    this.mechs = new Map();        // pid -> { loadout, ids, core }
    this.sim = null;               // prediction sim
    this.mech = null;              // own predicted mech
    this.hud = { alive: false, hp: 0, maxHp: 100, energy: 0, maxEnergy: 100, respawnIn: 0, ping: 0, fps: 0, slots: [] };
    this.focus = { x: 60, y: 30 }; // what the camera follows, metres
    this.input = null;             // set by the scene: () => ({ buttons, aimX, aimY }) with aim in world metres
    this.onViewAdd = null;         // set by the scene
    this.onViewRemove = null;
    this._pending = [];
    this._seq = 0;
    this._acc = 0;
    this._last = 0;
    this._tickOffset = null;       // server tick minus local tick clock
    this._respawnAt = 0;
    this._kinds = [];
    this._pingTimer = null;
    this._wantLoadout = null;
  }

  on(type, fn) { (this._on.get(type) || this._on.set(type, new Set()).get(type)).add(fn); }
  off(type, fn) { this._on.get(type)?.delete(fn); }
  _emit(type, arg) { for (const fn of this._on.get(type) || []) { try { fn(arg); } catch (err) { console.error(err); } } }

  // ---- connection ----------------------------------------------------------------------------------------

  connect() {
    this.disconnect();
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    let reason = null;
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      if (typeof e.data !== 'string') { if (new Uint8Array(e.data, 0, 1)[0] === MSG_SNAPSHOT) this._onSnapshot(decodeSnapshot(e.data)); return; }
      const msg = JSON.parse(e.data);
      if (msg.t === 'kicked') reason = msg.reason;
      else this._onMessage(msg);
    };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      this.ws = null;
      clearInterval(this._pingTimer);
      this._emit('close', { reason: reason || (this.me ? 'Lost the connection to the server.' : 'Could not reach the server.') });
    };
    this._pingTimer = setInterval(() => this._send({ t: 'ping', c: performance.now() }), 2000);
  }

  disconnect() {
    const ws = this.ws;
    this.ws = null;
    clearInterval(this._pingTimer);
    if (ws) { try { ws.close(); } catch {} }
    this._reset();
  }

  _reset() {
    for (const view of this.views.values()) this.onViewRemove?.(view);
    this.views.clear(); this.mechs.clear(); this.players.clear();
    this.sim = null; this.mech = null; this.me = null;
    this._pending.length = 0; this._tickOffset = null;
    this.hud.alive = false;
  }

  _send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  sendChat(text) { this._send({ t: 'chat', text }); }
  setLoadout(loadout) { this._wantLoadout = loadout; this._send({ t: 'loadout', loadout }); }

  // ---- messages ------------------------------------------------------------------------------------------

  _onMessage(msg) {
    switch (msg.t) {
      case 'welcome': {
        this._kinds = msg.kinds.map((name) => KINDS[name]);
        this.map = MAPS[msg.map];
        this.sim = new Sim({ map: this.map, authoritative: false });
        this.me = { pid: msg.pid, name: '' };
        this._setPlayers(msg.players);
        this._addEnts(msg.ents);
        for (const m of msg.mechs) this._onMech(m);
        if (this._wantLoadout) this._send({ t: 'loadout', loadout: this._wantLoadout });
        this._emit('welcome');
        break;
      }
      case 'ents':
        this._removeEnts(msg.del);
        this._addEnts(msg.add);
        break;
      case 'mech': this._onMech(msg); break;
      case 'players': this._setPlayers(msg.list); break;
      case 'ev': for (const ev of msg.list) this._onEvent(ev); break;
      case 'respawn': this._respawnAt = msg.at; break;
      case 'chat': this._emit('chat', msg); break;
      case 'pong': this.hud.ping = Math.round(performance.now() - msg.c); break;
    }
  }

  _setPlayers(list) {
    this.players = new Map(list.map((p) => [p.pid, p]));
    const mine = this.players.get(this.me.pid);
    if (mine) this.me.name = mine.name;
    this._emit('players', this.players);
  }

  _addEnts(recs) {
    for (const [id, kindId, owner, scale, mat, hp] of recs) {
      const kind = this._kinds[kindId];
      if (!kind || this.views.has(id)) continue;
      const view = {
        id, kind, owner, scale, mat: mat || null, hp: hp < 0 ? null : hp, maxHp: hp < 0 ? null : hp,
        x: 0, y: 0, a: 0, ready: false, buf: [], ent: null, own: false,
        ex: 0, ey: 0, ea: 0, px: 0, py: 0, pa: 0,   // prediction error offset, previous-tick state
        mechPid: 0, core: false, born: performance.now(),
      };
      this.views.set(id, view);
      // Ghost: a stand-in body in the prediction sim. It stays out of the world until its first state arrives.
      if (kind.predict !== false) {
        view.ent = this.sim.spawn(kind, { id, scale, mat, owner, group: kind.cat === 'part' && owner ? -owner : 0 });
        view.ent.body.setActive(false);
      }
      this.onViewAdd?.(view);
    }
  }

  _removeEnts(ids) {
    for (const id of ids) {
      const view = this.views.get(id);
      if (!view) continue;
      if (view.own && this.mech) this._dropMech();
      else if (view.ent && !view.own) this.sim.despawn(view.ent);
      this.views.delete(id);
      this.onViewRemove?.(view);
    }
  }

  _onMech({ pid, loadout, ids }) {
    this.mechs.set(pid, { loadout, ids, core: ids[0] });
    for (const id of ids) {
      const view = this.views.get(id);
      if (view) { view.mechPid = pid; view.core = id === ids[0]; }
    }
    if (pid !== this.me.pid) return;
    // My own mech: swap the ghosts for the real thing, built by the same code the server ran.
    this._dropMech();
    for (const id of ids) { const v = this.views.get(id); if (v?.ent) this.sim.despawn(v.ent); }
    try {
      this.mech = new Mech(this.sim, pid, loadout, 0, 0, ids);
    } catch (err) {
      console.error('could not build own mech', err);
      this.mech = null;
      return;
    }
    for (const ent of this.mech.ents) {
      const view = this.views.get(ent.id);
      if (!view) continue;
      view.ent = ent; view.own = true; view.ready = false; view.ex = view.ey = view.ea = 0;
      ent.body.setActive(false);
    }
    // Inputs already on their way will be applied to this mech by the server, so they stay queued for replay.
    this._fresh = true;
    this.hud.maxHp = this.mech.maxHp;
    this.hud.maxEnergy = this.mech.maxEnergy;
    this.hud.slots = this.mech.parts.filter((p) => p.slot !== 'body').map((part) => ({
      slot: part.slot === 'module' ? 'module' : `weapon${part.index}`, id: part.meta.id, name: part.meta.name, cooldown: 0, charge: 0, part,
    }));
    this._emit('spawn');
  }

  _dropMech() {
    if (!this.mech) return;
    for (const ent of this.mech.ents) { const v = this.views.get(ent.id); if (v) { v.ent = null; v.own = false; } }
    this.mech.destroy();
    this.mech = null;
    this.hud.slots = [];
  }

  _onEvent(ev) {
    const me = this.me.pid;
    if (ev.t === 'hit') {
      const view = this.views.get(ev.id);
      if (view && !ev.pid) view.hp = ev.hp;
      if (view) view.hitAt = performance.now();
      if (ev.pid === me) { this.hud.hp = ev.hp; this._emit('hurt', { amount: ev.d, by: this.players.get(ev.by) || null }); }
      else if (ev.by === me && ev.pid) this._emit('dealt', { amount: ev.d, victim: this.players.get(ev.pid) || null });
    } else if (ev.t === 'kill') {
      const victim = this.players.get(ev.pid) || null, killer = this.players.get(ev.by) || null;
      this._emit('kill', { victim, killer, x: ev.x, y: ev.y });
      if (ev.pid === me) { this.hud.alive = false; this.hud.hp = 0; this._emit('death', { killer }); }
    }
    // The owner already heard and saw its own predicted effects.
    if (ev.own && ev.pid === me) return;
    this._fx(ev);
  }

  _fx(ev) {
    if (ev.x == null && ev.pid) {
      const core = this.views.get(this.mechs.get(ev.pid)?.core);
      if (core) { ev.x = core.x; ev.y = core.y; }
    }
    const d = ev.x == null ? 0 : Math.hypot(ev.x - this.focus.x, ev.y - this.focus.y);
    ev.vol = Math.max(0, 1 - d / HEAR_RADIUS);
    this._emit('fx', ev);
  }

  // ---- snapshots and reconciliation ------------------------------------------------------------------------

  _onSnapshot(snap) {
    if (!this.sim) return;
    const local = (performance.now() / 1000) * TICK_RATE;
    const offset = snap.tick - local;
    // Follow the freshest arrivals quickly and drift back slowly, so one late packet does not shift time.
    if (this._tickOffset == null || Math.abs(offset - this._tickOffset) > 30) this._tickOffset = offset;
    else this._tickOffset += (offset - this._tickOffset) * (offset > this._tickOffset ? 0.2 : 0.02);

    for (const s of snap.ents) {
      const view = this.views.get(s.id);
      if (!view || view.own) continue;
      const buf = view.buf, last = buf[buf.length - 1];
      // It sat still and unsent for a while: pin where it was until just before this snapshot.
      if (last && snap.tick - last.t > SNAPSHOT_EVERY * 2) buf.push({ t: snap.tick - SNAPSHOT_EVERY, x: last.x, y: last.y, a: last.a });
      buf.push({ t: snap.tick, x: s.x, y: s.y, a: s.a });
      if (buf.length > 24) buf.splice(0, buf.length - 24);
      if (!view.ready) { view.ready = true; view.x = s.x; view.y = s.y; view.a = s.a; }
      if (view.ent) setBody(view.ent.body, s);
    }

    const mech = this.mech;
    if (!mech) return;
    if (!snap.own.length) return;
    if (snap.own[0].id !== mech.ents[0].id) return;   // a snapshot from before this mech existed
    // Where prediction had put things, to measure how wrong it was.
    const before = mech.ents.map((e) => { const p = e.body.getPosition(); return [p.x, p.y, e.body.getAngle()]; });
    for (let i = 0; i < snap.own.length && i < mech.ents.length; i++) setBody(mech.ents[i].body, snap.own[i]);
    mech.setVars(snap.vars);
    mech.hp = snap.hp;
    this.hud.hp = snap.hp;
    while (this._pending.length && this._pending[0].seq <= snap.ack) this._pending.shift();
    this.sim.replaying = true;
    for (const input of this._pending) { mech.input = input; this.sim.step(); }
    this.sim.replaying = false;
    this.sim.events.length = 0;
    const fresh = this._fresh;
    this._fresh = false;
    mech.ents.forEach((e, i) => {
      const view = this.views.get(e.id);
      if (!view) return;
      const p = e.body.getPosition(), a = e.body.getAngle();
      if (fresh || !view.ready) { view.ready = true; view.ex = view.ey = view.ea = 0; view.px = p.x; view.py = p.y; view.pa = a; return; }
      view.ex += before[i][0] - p.x; view.ey += before[i][1] - p.y; view.ea += before[i][2] - a;
      // Too far off to blend (teleport, long stall): accept the correction outright.
      if (Math.hypot(view.ex, view.ey) > 4) { view.ex = view.ey = view.ea = 0; }
      view.px = p.x; view.py = p.y; view.pa = a;
    });
  }

  // ---- per-frame -------------------------------------------------------------------------------------------

  // Called by the scene every animation frame. Runs fixed 60 Hz input/prediction ticks, then positions views.
  update(now) {
    if (!this.sim || !this.me) return;
    const dt = Math.min(0.25, this._last ? (now - this._last) / 1000 : 0);
    this._last = now;
    this.hud.fps += ((dt > 0 ? 1 / dt : 60) - this.hud.fps) * 0.05;
    this._acc += dt;
    let steps = 0;
    while (this._acc >= DT && steps++ < 6) { this._acc -= DT; this._tick(); }
    if (this._acc >= DT) this._acc = 0;
    const alpha = this._acc / DT;
    const decay = Math.exp(-ERR_DECAY * dt);

    const serverTick = (now / 1000) * TICK_RATE + (this._tickOffset ?? 0);
    const rt = serverTick - INTERP_TICKS;
    for (const view of this.views.values()) {
      if (view.own && view.ent) {
        const p = view.ent.body.getPosition(), a = view.ent.body.getAngle();
        view.ex *= decay; view.ey *= decay; view.ea *= decay;
        view.x = view.px + (p.x - view.px) * alpha + view.ex;
        view.y = view.py + (p.y - view.py) * alpha + view.ey;
        view.a = view.pa + (a - view.pa) * alpha + view.ea;
      } else sample(view, rt);
    }

    const mech = this.mech, hud = this.hud;
    hud.alive = !!mech;
    if (mech) {
      const core = this.views.get(mech.core.id);
      if (core?.ready) { this.focus.x = core.x; this.focus.y = core.y; }
      hud.energy = mech.energy;
      hud.respawnIn = 0;
      for (const slot of hud.slots) {
        slot.cooldown = slot.part.cooldown ? clamp01(slot.part.cooldown()) : 0;
        slot.charge = slot.part.charge ? clamp01(slot.part.charge()) : 0;
      }
    } else {
      hud.energy = 0;
      hud.respawnIn = this._respawnAt ? Math.max(0, (this._respawnAt - serverTick) / TICK_RATE) : 0;
    }
  }

  _tick() {
    const mech = this.mech;
    const raw = this.input ? this.input() : { buttons: 0, aimX: 1, aimY: 0 };
    const input = { seq: ++this._seq, buttons: raw.buttons, aimX: 1, aimY: 0 };
    if (mech) {
      // Aim is sent relative to the core so the server needs no idea of the camera.
      const p = mech.core.body.getPosition();
      input.aimX = Math.round((raw.aimX - p.x) * 100) / 100;
      input.aimY = Math.round((raw.aimY - p.y) * 100) / 100;
      if (!input.aimX && !input.aimY) input.aimX = 0.01;
    }
    if (this.ws && this.ws.readyState === 1) this.ws.send(encodeInput(input.seq, input.buttons, input.aimX, input.aimY));
    this._pending.push(input);
    if (this._pending.length > MAX_PENDING) this._pending.shift();
    if (mech) {
      for (const ent of mech.ents) {
        const view = this.views.get(ent.id);
        if (view) { const p = ent.body.getPosition(); view.px = p.x; view.py = p.y; view.pa = ent.body.getAngle(); }
      }
      mech.input = input;
    }
    this.sim.step();
    for (const ev of this.sim.events) if (ev.own && ev.pid === this.me.pid) this._fx(ev);
    this.sim.events.length = 0;
    this.sim.spawned.length = 0;
    this.sim.despawned.length = 0;
  }
}

function setBody(body, s) {
  if (!body.isActive()) body.setActive(true);
  body.setTransform(Vec2(s.x, s.y), s.a);
  body.setLinearVelocity(Vec2(s.vx, s.vy));
  body.setAngularVelocity(s.w);
  body.setAwake(true);
}

// Position a remote view at render tick `rt` from its snapshot buffer.
function sample(view, rt) {
  const buf = view.buf, n = buf.length;
  if (!n) return;
  if (rt >= buf[n - 1].t) { const s = buf[n - 1]; view.x = s.x; view.y = s.y; view.a = s.a; return; }
  if (rt <= buf[0].t) { const s = buf[0]; view.x = s.x; view.y = s.y; view.a = s.a; return; }
  let i = n - 2;
  while (i > 0 && buf[i].t > rt) i--;
  const a = buf[i], b = buf[i + 1], k = (rt - a.t) / (b.t - a.t);
  view.x = a.x + (b.x - a.x) * k;
  view.y = a.y + (b.y - a.y) * k;
  let da = (b.a - a.a) % (Math.PI * 2);
  if (da > Math.PI) da -= Math.PI * 2; else if (da < -Math.PI) da += Math.PI * 2;
  view.a = a.a + da * k;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
