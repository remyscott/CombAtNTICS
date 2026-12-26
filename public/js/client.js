// The game client: the socket, the entity views, and client-side prediction.
//
// Everything is drawn on ONE timeline: the server's, INTERP_TICKS in the past, interpolated from a buffer of
// snapshots. My mech, everyone else's, their blades, the rounds, the platforms, the loose props. So what is on
// screen is a moment that really happened on the server, with everything where it was relative to everything
// else: a blade that is seen to reach a mech reached it, and a crate moves when my mech is seen to hit it.
// (Drawing other mechs and props from the local sim, run ahead of the server, while mine was drawn in the past
// put them a round trip and more apart in time: melee hit what it was not seen to touch, and crates moved before
// I was seen to reach them.)
// The browser still runs the same simulation code as the server (shared/sim): its own mech on its own inputs,
// every other mech rebuilt from its loadout (with idle inputs), and props as free bodies. Each snapshot resets
// them all to the server's state and replays the inputs the server had not yet seen. That local "now" drives
// the HUD and the aim origin; nothing is drawn from it unless PREDICT_SELF is on.
// Everything that happens to
// those, or that they do, is queued to the tick it happened at on that delayed timeline rather than applied when
// the message arrives (_defer): a projectile is not shown until the past reaches its first position (so it never
// hangs at the muzzle) and not removed until the past reaches its removal (so it is seen to arrive); what it did
// (events marked `late`: sparks, numbers, health, the kill) and what it destroyed (a prop, a whole mech) wait for
// the same moment. So does everything done to or by my own mech: being hit, dying, respawning, what my blade
// breaks, and the health on the HUD.

import { Vec2 } from 'planck';
import { Sim } from '/shared/sim/sim.js';
import { Mech } from '/shared/sim/mech.js';
import { MAPS } from '/shared/maps.js';
import { KINDS } from '/shared/kinds.js';
import { MSG_SNAPSHOT, encodeInput, decodeSnapshot, snapshotState } from '/shared/protocol.js';
import { DT, TICK_RATE, SNAPSHOT_EVERY } from '/shared/constants.js';
import { perfRec } from './perfrec.js';
import { BALL_MIN_CHARGE } from '/shared/parts/weapons/energy.js';

// Draw my own mech from local prediction (answers keys at once, but sits ~100 ms ahead of the rounds it fires,
// which are drawn in the past with everything else)? Off: it is drawn in the past like every other mech, so its
// rounds leave the muzzle exactly, at the price of the same delay on the controls. The local sim still runs
// (the HUD, the aim origin and the props it pushes come from it).
const PREDICT_SELF = false;
const INTERP_TICKS = 6;          // remote entities are shown 100 ms behind the server
const MAX_PENDING = 90;          // unacknowledged inputs kept for replay (1.5 s)
const MAX_CATCHUP = 6;           // most prediction ticks run in one frame
const SIM_BUDGET_MS = 12;        // past this much sim work in a frame (replay included), no more catch-up ticks
// The replay after a snapshot stops for the frame past this much work and goes on in the next. After a gap in the
// snapshots (a stall on the server, a lost packet) far more inputs wait to be replayed than usual, and doing them
// all in one frame cost 20-25 ms frames, a visible hitch on top of the gap. Nothing is drawn from the local sim
// (PREDICT_SELF), so finishing a frame or two later only delays the HUD and the aim origin.
const REPLAY_BUDGET_MS = 5;      // (twice that once one has taken REPLAY_SLOW frames, so it does end)
const REPLAY_SLOW = 4;
// The local sim is set back to the server's state and replayed from every second snapshot, not every one (or once
// the first of them is REPLAY_WAIT_MS old, if the next is late). Each replay re-runs every unacknowledged input for
// the whole world, which was most of the browser's physics work and of its garbage (planck allocates as it
// solves). Nothing is drawn from the local sim, so this only gives the HUD and the aim origin a correction 15
// times a second instead of 30. Snapshot states wait for the replay rather than being written into the sim when
// they arrive, so between replays the local sim stays in the present.
const REPLAY_EVERY = 2;
const REPLAY_WAIT_MS = 45;
// What is this far from what the camera follows is left out of the local sim's steps (its body is made inactive), and
// comes back inside the nearer one: it can touch neither my mech nor anything in view before then, and a big arena has
// a good share of its bodies out there. (The widest view, zoomed all the way out with a scope up, reaches some 70 m to a side.)
const FAR_OUT = 82, FAR_IN = 75; // metres
const ERR_DECAY = 14;            // per second; how fast a prediction error is blended out
const HEAR_RADIUS = 45;          // metres at which sounds fade to nothing
const MAX_LATER = 600;           // deferred things kept while nothing is drawing (hidden tab) before the oldest are let go
const STALE_TICKS = 60;          // deferred this long past its time (the tab was hidden): applied without effects
const IDLE_MS = 1000;            // no frame for this long: nothing is drawing (a hidden tab, a covered window)
// The server clock is read off the snapshots as they arrive (_onSnapshot). One this many ticks later than the clock
// says is held to be late, not the clock wrong, until they have all been so for LATE_FOR_MS (the server itself lost time).
const CLOCK_JUMP = 30;
const LATE_FOR_MS = 250;
// My own actions are heard the tick the local sim does them ('fxNow'), not when the past being drawn gets there:
// a shot sounds on the click. The server's copy of each one, arriving later, then plays its picture only (ev.heard).
const HEARD_FOR_MS = 1500;       // a predicted sound still waiting for its server copy this long is forgotten
// Hit-stop (hitStop(ms), the scene's kill impact): for a moment the past being drawn creeps on at HITSTOP_RATE of
// real time, then catches up at 1 + HITSTOP_CATCHUP times it. Presentation only: the inputs, the prediction ticks
// and the socket run as ever; everything drawn (and every deferred event) simply reaches its tick a little later.
const HITSTOP_RATE = 0.1;
const HITSTOP_CATCHUP = 0.6;
const HITSTOP_MAX_LAG = 6;       // ticks the drawn past may fall behind (the snapshot buffers hold far more)
// The events whose listeners the performance recorder times (perfrec.js).
const TIMED = new Set(['fx', 'fxNow', 'kill', 'death', 'spawn', 'hurt', 'dealt', 'players', 'down', 'over', 'emote']);

export class GameClient {
  constructor() {
    this._on = new Map();
    this.ws = null;
    this.me = null;
    this.map = null;
    this.players = new Map();
    this.pings = new Map();         // pid -> round trip in ms, as each player last reported it
    this.views = new Map();        // id -> view (everything drawable)
    this.mechs = new Map();        // pid -> { loadout, ids, core }
    this.sim = null;               // prediction sim
    this.mech = null;              // own predicted mech
    this.remote = new Map();       // pid -> other players' mechs, rebuilt locally
    this.hud = { alive: false, hp: 0, maxHp: 100, energy: 0, maxEnergy: 100, showEnergy: false, respawnIn: 0, ping: 0, fps: 0, slots: [] };
    this.focus = { x: 60, y: 30 }; // what the camera follows, metres
    this.input = null;             // set by the scene: () => ({ buttons, aimX, aimY }) with aim in world metres
    this.onViewAdd = null;         // set by the scene
    this.onViewRemove = null;
    this._pending = [];
    this._seq = 0;
    this._acc = 0;
    this._last = 0;
    this._replay = null;           // a replay to do or under way (see _onSnapshot, _reconcile)
    this._nextReplay = null;       // snapshots that came in while it was under way: the replay after it
    this._ackLater = null;         // the newest ack seen meanwhile: inputs up to it go once it is done
    this._stepped = 0;             // the newest input seq the local sim has stepped at least once (its events were heard)
    this._tickOffset = null;       // server tick minus local tick clock
    this._snapAt = 0;              // when the last snapshot came, in ticks of the local clock
    this._late = null;             // snapshots coming CLOCK_JUMP late: { since (ms), offset (the freshest of them) }
    this._respawnAt = 0;
    this._kinds = [];
    this._pingTimer = null;
    this._wantLoadout = null;
    this._dying = [];              // interpolated views waiting for the past to reach their removal
    this._later = [];              // everything else waiting for the same: { at (server tick), fn(stale) }, in tick order
    this._heard = new Map();       // event type -> times (ms) my own predicted events of that type were heard early
    this._net = snapshotState();   // what the snapshots so far have said (each is coded against the one before)
    this._lag = 0;                 // ticks the drawn past is held back by a hit-stop (hitStop)
    this._stopUntil = 0;           // performance.now() until which a hit-stop holds
  }

  // A brief freeze of what is drawn (a kill you made): see HITSTOP_RATE. Never touches the sim or the network.
  hitStop(ms) { this._stopUntil = Math.max(this._stopUntil, performance.now() + ms); }
  // How fast the drawn world moves against real time right now (the scene slows its own effects to match).
  get presentRate() { return performance.now() < this._stopUntil ? HITSTOP_RATE : 1; }
  // The same, counting the catch-up after it (for speeds measured from what is drawn, as the near misses are).
  get drawRate() { return performance.now() < this._stopUntil ? HITSTOP_RATE : this._lag > 0 ? 1 + HITSTOP_CATCHUP : 1; }

  on(type, fn) { (this._on.get(type) || this._on.set(type, new Set()).get(type)).add(fn); }
  off(type, fn) { this._on.get(type)?.delete(fn); }
  _emit(type, arg) {
    // Recording (perfrec.js): what each kind of event costs its listeners (the scene's effects, the sounds, the HUD).
    const timed = perfRec.on && TIMED.has(type);
    const t0 = timed ? performance.now() : 0;
    for (const fn of this._on.get(type) || []) { try { fn(arg); } catch (err) { console.error(err); } }
    if (timed) {
      const key = type === 'fx' || type === 'fxNow' ? `${type}:${arg?.t}${arg?.s ? ':' + arg.s : ''}` : type;
      perfRec.ev(key); perfRec.cost(key, performance.now() - t0);
    }
  }

  // ---- connection ----------------------------------------------------------------------------------------

  connect() {
    this.disconnect();
    // this.lobby (set by main.js): which lobby to join; left unset, the server's default one.
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${this.lobby ? `?lobby=${encodeURIComponent(this.lobby)}` : ''}`);
    ws.binaryType = 'arraybuffer';
    let reason = null;
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      const t0 = perfRec.on ? performance.now() : 0;
      if (typeof e.data !== 'string') {
        if (new Uint8Array(e.data, 0, 1)[0] === MSG_SNAPSHOT) {
          this._onSnapshot(decodeSnapshot(e.data, this._net));
          if (t0) { const ms = performance.now() - t0; perfRec.snapshot(e.data.byteLength, ms); perfRec.add('socket', ms); }
        }
        return;
      }
      const msg = JSON.parse(e.data);
      if (msg.t === 'kicked') reason = msg.reason;
      else this._onMessage(msg);
      if (t0) perfRec.add('socket', performance.now() - t0);
    };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      this.ws = null;
      clearInterval(this._pingTimer);
      // The world stands still from here (update): once what is queued has been shown, nobody is firing, charging or
      // burning any more, or their beams would be drawn and heard until the reconnect.
      this._defer(this._later.length ? this._later[this._later.length - 1].at : 0, () => { for (const m of this.mechs.values()) m.flags = 0; });
      this._emit('close', { kicked: !!reason, reason: reason || (this.me ? 'Lost the connection to the server.' : 'Could not reach the server.') });
    };
    this._pingTimer = setInterval(() => {
      if (this._idle()) this.rest();   // (again: the server drops an input that finds its queue full)
      this._send({ t: 'ping', c: performance.now(), rtt: this.hud.ping, ...(perfRec.on && { perf: 1 }) });
    }, 2000);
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
    this.views.clear(); this.mechs.clear(); this.players.clear(); this.pings.clear();
    this.sim = null; this.mech = null; this.me = null; this.remote.clear();
    this._pending.length = 0; this._tickOffset = null; this._late = null; this._respawnAt = 0; this._replay = this._nextReplay = this._ackLater = null; this._stepped = this._seq;
    this._dying.length = 0; this._later.length = 0; this._heard.clear();
    this._lag = 0; this._stopUntil = 0;
    this._net = snapshotState();
    this.hud.alive = false;
  }

  _send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  // all: to everyone on the site (the global chat), not just this arena.
  sendChat(text, all = false) { this._send({ t: 'chat', text, ...(all && { to: 'all' }) }); }
  sendEmote(id) { this._send({ t: 'emote', id }); }
  // Menu open: if dead (or when next dead), wait to respawn until it is closed.
  holdRespawn(on) { this._send({ t: 'hold', on: !!on }); }

  // level: the level to fly it at, which only a sandbox lobby reads (anywhere else the run decides the level).
  setLoadout(loadout, level = null) { this._wantLoadout = loadout; this._wantLevel = level; this._send({ t: 'loadout', loadout, level }); }

  // ---- messages ------------------------------------------------------------------------------------------

  _onMessage(msg) {
    switch (msg.t) {
      case 'welcome': {
        this._kinds = msg.kinds.map((name) => KINDS[name]);
        this.map = MAPS[msg.map];
        // a map that changes (the Drift) is this client's own copy, stood where the lobby's has got to
        if (this.map.instance) this.map = this.map.instance({ k0: msg.drift?.k0 ?? 0, speed: msg.drift?.speed ?? 1, ...(msg.drift?.seed != null && { seed: msg.drift.seed }), ...(msg.drift?.height && { height: msg.drift.height }), only: msg.drift?.only ?? null });
        if (msg.dig && this.map.drift) this.map.drift.setDigState(msg.dig);   // what has been dug there so far, before the sim makes the ground
        this.rules = msg.rules || {};   // { start, max, sandbox? }
        this.lobbyId = msg.lobby ?? null;   // (the HUD says which arena a global chat line came from when not this one)
        this.sim = new Sim({ map: this.map, authoritative: false });
        if (this.map.drift) {   // (as the server has them: src/game/game.js)
          this.sim.gateOf = () => this.map.drift?.gate(Math.floor(this.serverTick || 0));
          this.sim.hullOf = () => this.map.drift?.hull(Math.floor(this.serverTick || 0));
        }
        this._replay = this._nextReplay = this._ackLater = null;
        this.me = { pid: msg.pid, name: '' };
        this._setPlayers(msg.players);
        this._addEnts(msg.ents);
        for (const m of msg.mechs) this._onMech(m);
        if (this._wantLoadout) this._send({ t: 'loadout', loadout: this._wantLoadout, level: this._wantLevel });
        this._emit('welcome');
        if (msg.runs) this._emit('runs', msg.runs);
        break;
      }
      case 'tick': {
        const tick = msg.tick, del = msg.del || [];
        // Where rounds were at their impact or removal: an exact position at that tick, between snapshots.
        for (const [id, x, y, a] of msg.at || []) {
          const view = this.views.get(id);
          if (!view || view.ent) continue;
          const buf = view.buf;
          while (buf.length && buf[buf.length - 1].t >= tick) buf.pop();
          buf.push({ t: tick, x, y, a });
        }
        for (const id of del) this._net.ents.delete(id);
        this._removeEnts(del, tick, msg.late === 1 ? del : msg.late, msg.by);
        this._addEnts(msg.add || []);
        for (const m of msg.mech || []) this._onMech({ ...m, tick });
        for (const ev of msg.ev || []) this._onEvent(ev, tick);
        break;
      }
      case 'drift':   // the Drift's window has stepped on a square: the same rebuild the server has just done
        if (!this.map?.drift || !this.sim) break;
        this.map.drift.stand(msg.k0);
        this.sim.setSolids(this.map.solids);
        this._emit('drift', msg);
        break;
      case 'dig': {   // ground the server's last step dug away (blasts): the same digs here, then the sim's ground, then the drawing
        if (!this.map?.drift || !this.sim) break;
        const d = msg.d || [];
        let changed = false;
        for (let i = 0; i + 3 < d.length; i += 4) if (this.map.drift.dig(d[i], d[i + 1], d[i + 2], d[i + 3])) changed = true;
        if (changed) this.sim.setSolids(this.map.solids);
        this._emit('dig', msg);
        break;
      }
      case 'players': this._patchPlayers(msg); break;
      case 'respawn': this._respawnAt = msg.at; if (msg.life) this._emit('down', msg); break;   // how that life went, where the run stands
      case 'over': this._emit('over', msg); break;   // died at the top level: that run's score
      case 'runs': this._emit('runs', msg.runs); break;   // the best-runs board, after anyone's run ended
      case 'chat': this._emit('chat', msg); break;
      case 'emote': this._emit('emote', msg); break;   // a player's emote, over their mech (scene.js)
      case 'pong':
        this.hud.ping = Math.round(performance.now() - msg.c);
        perfRec.ping(this.hud.ping, msg.srv);
        if (Array.isArray(msg.pings)) { this.pings = new Map(msg.pings); this._emit('pings', this.pings); }
        break;
    }
  }

  _setPlayers(list) {
    this.players = new Map(list.map((p) => [p.pid, p]));
    const mine = this.players.get(this.me.pid);
    if (mine) this.me.name = mine.name;
    this._emit('players', this.players);
  }

  // Changes to the list: up, records with the fields that changed (all of them for someone new); del, pids gone.
  _patchPlayers({ up = [], del = [] }) {
    const next = new Map(this.players);
    for (const p of up) next.set(p.pid, { ...next.get(p.pid), ...p });
    for (const pid of del) next.delete(pid);
    this._setPlayers([...next.values()]);
    // Their mech's record goes too, once the past being drawn is done with it (or a long session keeps everyone's).
    if (del.length) this._defer(this._tickOffset == null ? 0 : this._rt() + 2 * INTERP_TICKS, () => { for (const pid of del) if (!this.players.has(pid)) this.mechs.delete(pid); });
  }

  _addEnts(recs) {
    for (const [id, kindId, owner, scale, mat, hp] of recs) {
      const kind = this._kinds[kindId];
      if (!kind || this.views.has(id)) continue;
      const view = {
        id, kind, owner, scale, mat: mat || null, hp: hp < 0 ? null : hp, maxHp: hp < 0 ? null : hp,
        x: 0, y: 0, a: 0, ready: false, buf: [], ent: null, own: false,
        ex: 0, ey: 0, ea: 0, px: 0, py: 0, pa: 0,   // prediction error offset, previous-tick state
        mechPid: 0, core: false, far: false, born: performance.now(),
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

  // The render tick: the moment in server time that things drawn in the past are drawn at.
  _rt(now = performance.now()) { return (now / 1000) * TICK_RATE + (this._tickOffset ?? 0) - INTERP_TICKS - this._lag; }

  // Has the scene stopped asking for frames (a hidden tab)?
  _idle(now = performance.now()) { return this._last > 0 && now - this._last > IDLE_MS; }

  // No more frames for now (the scene calls it as the tab is hidden): the server goes on with the last input it was
  // sent, so tell it that nothing is held, or the mech would fly and fire on its own until the tab is back.
  rest() { if (this.sim && this.me && this.ws) this._tick(true); }

  // Run fn when the past being drawn reaches server tick `at`. fn(stale): true when that was long ago (nothing was
  // drawing), so it should change state without sound or sparks.
  _defer(at, fn) {
    const q = this._later;
    let i = q.length;
    while (i > 0 && q[i - 1].at > at) i--;
    q.splice(i, 0, { at, fn });
    while (q.length > MAX_LATER) q.shift().fn(true);
  }

  // tick: the server tick of the removal (null: now, e.g. on reset). late: ids a round destroyed;
  // by: [id, pid] of what a player destroyed.
  _removeEnts(ids, tick = null, late = null, by = null) {
    const me = this.me?.pid;
    let own = null;
    for (const id of ids) {
      const view = this.views.get(id);
      if (!view) continue;
      if (tick != null && view.ready) {
        // Drawn in the past: it stays until the past reaches the tick it was removed at.
        if (!view.ent) {
          if (!view.dieAt) { view.dieAt = tick; this._dying.push(view); }
          continue;
        }
        // My own mech is drawn in the past too: it is still fighting on screen until then.
        if (view.own) {
          if (!PREDICT_SELF) { (own ||= []).push(id); continue; }
        // Another mech (drawn in the past), or something drawn in the present but destroyed by something drawn
        // in the past (a round, or my own mech).
        } else if (!isPresent(view) || late?.includes(id) || (!PREDICT_SELF && by?.some(([i, pid]) => i === id && pid === me))) {
          this._hold(view, tick);
          continue;
        }
      }
      if (view.own && this.mech) this._dropMech();
      else if (view.ent?.mech) this._dropRemote(view.ent.mech.pid);
      else if (view.ent) this.sim.despawn(view.ent);
      this.views.delete(id);
      this.onViewRemove?.(view);
    }
    if (own) this._defer(tick, () => this._removeEnts(own));
  }

  // A predicted thing (a prop, or the whole of another player's mech) destroyed by something drawn in the past:
  // it is gone from the physics now, but stays on screen, carrying on the way it was going, until the past
  // reaches the tick it went at and its destroyer is seen to get there.
  _hold(view, tick) {
    const mech = view.ent.mech;
    const views = mech ? mech.ents.map((e) => this.views.get(e.id)).filter(Boolean) : [view];
    const rt = this._rt(), k = Math.max(0, tick - rt) * DT;
    for (const v of views) {
      if (v.dieAt) continue;
      // Already drawn from its buffer (another player's mech): the buffer says where it really went.
      if (!isPresent(v)) { v.dieAt = tick; this._dying.push(v); continue; }
      v.buf = [{ t: rt, x: v.x, y: v.y, a: v.a }];
      const b = v.ent?.body;
      if (b && k > 0) { const lv = b.getLinearVelocity(); v.buf.push({ t: tick, x: v.x + lv.x * k, y: v.y + lv.y * k, a: v.a + b.getAngularVelocity() * k }); }
      v.dieAt = tick; this._dying.push(v);
    }
    if (mech) this._dropRemote(mech.pid);
    else { this.sim.despawn(view.ent); view.ent = null; }
  }

  _onMech({ pid, loadout, ids, hp, maxHp, tick }) {
    this.mechs.set(pid, { loadout, ids, core: ids[0], hp: hp ?? 100, maxHp: maxHp ?? 100 });
    for (const id of ids) {
      const view = this.views.get(id);
      if (view) { view.mechPid = pid; view.core = id === ids[0]; }
    }
    if (pid !== this.me.pid) return this._buildRemote(pid, loadout, ids);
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
      view.slot = ent.partSlot; view.part = ent.partId;   // which part built it: the scene paints the weapons and dresses each in its mastery skin (shared/cosmetics.js)
      view.ent = ent; view.own = true; view.ready = false; view.ex = view.ey = view.ea = 0;
      ent.body.setActive(false);
    }
    // Inputs already on their way will be applied to this mech by the server, so they stay queued for replay.
    this._fresh = true;
    // The server's hull, which grows with the pilot's level (shared/upgrades.js levelHull); Repair's cap reads it too.
    this.hud.maxHp = this.mech.maxHp = maxHp ?? this.mech.maxHp;
    this.hud.hp = this.mech.hp = hp ?? this.mech.maxHp;
    this.hud.maxEnergy = this.mech.maxEnergy;
    // Everything costs energy now, movement included.
    this.hud.showEnergy = true;
    // One slot per part the player drives: weapons, each module, and the body when it has a power setting.
    // power: { label, throttle (the level it runs at, 1 = rated), rate (energy/s drawn this tick), max (the most it can draw) } or null.
    // ammo: { n, max, reload 0..1 } for guns; active: a toggled module is on; btn: the BTN name of its key.
    this.hud.slots = this.mech.parts.filter((p) => !p.meta.passive && (p.slot !== 'body' || p.meta.power)).map((part) => ({
      slot: part.slotKey, id: part.meta.id, name: part.meta.name, cooldown: 0, charge: 0, power: null, ammo: null, active: false,
      btn: part.meta.btn || null, cls: part.meta.class || null, part,
      timed: !!part.cooldownLeft, cdLeft: 0,   // an active (no energy, a cooldown): the HUD counts its seconds down
      arm: part.meta.shotW === 'ballLightning' ? BALL_MIN_CHARGE : 0,   // a ball gun: the charge that throws (the HUD marks it)
    }));
    // The mech is drawn in the past: it is seen (and heard) to arrive when the past reaches its spawn.
    if (tick != null && !PREDICT_SELF) this._defer(tick, () => this._emit('spawn'));
    else this._emit('spawn');
  }

  // Another player's mech, built by the same part code so its joints hold it together between snapshots.
  _buildRemote(pid, loadout, ids) {
    this._dropRemote(pid);
    for (const id of ids) { const v = this.views.get(id); if (v?.ent) { this.sim.despawn(v.ent); v.ent = null; } }
    let mech;
    try { mech = new Mech(this.sim, pid, loadout, 0, 0, ids); } catch (err) { console.error('could not build mech', pid, err); return; }
    this.remote.set(pid, mech);
    mech.hp = mech.maxHp = this.mechs.get(pid)?.maxHp ?? mech.maxHp;   // as the server has it, level and all
    for (const ent of mech.ents) {
      const view = this.views.get(ent.id);
      if (!view) continue;
      view.slot = ent.partSlot; view.part = ent.partId;
      view.ent = ent; view.ex = view.ey = view.ea = 0;
      if (view.ready) { const s = view.buf[view.buf.length - 1]; setBody(ent.body, { x: s.x, y: s.y, a: s.a, vx: 0, vy: 0, w: 0 }); view.px = s.x; view.py = s.y; view.pa = s.a; }
      else ent.body.setActive(false);
    }
  }

  _dropRemote(pid) {
    const mech = this.remote.get(pid);
    if (!mech) return;
    this.remote.delete(pid);
    for (const ent of mech.ents) { const v = this.views.get(ent.id); if (v) v.ent = null; }
    mech.destroy();
  }

  _dropMech() {
    if (!this.mech) return;
    for (const ent of this.mech.ents) { const v = this.views.get(ent.id); if (v) { v.ent = null; v.own = false; } }
    this.mech.destroy();
    this.mech = null;
    this.hud.slots = [];
  }

  // When an event takes effect: all of it at once (health, flash, kill feed, death, sound, sparks), never the
  // bookkeeping now and the picture later.
  _onEvent(ev, tick) {
    const me = this.me.pid;
    // The owner already heard and saw its own predicted effects.
    if (PREDICT_SELF && ev.own && ev.pid === me) return;
    // Heard already when the local sim did it: what is left of it is the picture.
    if (!PREDICT_SELF && ev.own && ev.pid === me && this._consumeHeard(ev.t)) ev.heard = 1;
    // Everything is drawn in the past, so everything happens when the past reaches it.
    const past = ev.late || !PREDICT_SELF;
    if (past && tick != null) this._defer(tick, (stale) => this._applyEvent(ev, stale));
    else this._applyEvent(ev, false);
  }

  _applyEvent(ev, stale) {
    const me = this.me?.pid;
    if (me == null) return;
    if (ev.t === 'hit') {
      const view = this.views.get(ev.id);
      if (view && !ev.pid) view.hp = ev.hp;
      const m = ev.pid && this.mechs.get(ev.pid);
      if (m) m.hp = ev.hp;
      // (Not for fire on a crate: it is drawn alight, and a flash on every pulse of its burning would hide that.)
      if (view && !stale && !(ev.e === 'fire' && !ev.pid)) view.hitAt = performance.now();
      if (ev.pid === me) { this.hud.hp = ev.hp; if (!stale) this._emit('hurt', { amount: ev.d, e: ev.e, by: this.players.get(ev.by) || null }); }
      else if (ev.by === me && ev.pid && !stale) this._emit('dealt', { amount: ev.d, kind: ev.e || (ev.m ? 'melee' : ev.b ? 'beam' : ev.k), victim: this.players.get(ev.pid) || null });
    } else if (ev.t === 'kill') {
      const victim = this.players.get(ev.pid) || null, killer = this.players.get(ev.by) || null;
      this._emit('kill', { victim, killer, x: ev.x, y: ev.y, streak: ev.n || 0, stale });   // streak: the killer's, this kill included; stale: long past, not to be heard
      if (ev.pid === me) { this.hud.alive = false; this.hud.hp = 0; this._emit('death', { killer, stale }); }
    }
    if (!stale) this._fx(ev);
  }

  _fx(ev) {
    if (ev.x == null && ev.pid) {
      const core = this.views.get(this.mechs.get(ev.pid)?.core);
      if (core) { ev.x = core.x; ev.y = core.y; }
    }
    const d = ev.x == null ? 0 : Math.hypot(ev.x - this.focus.x, ev.y - this.focus.y);
    ev.vol = Math.max(0, 1 - d / HEAR_RADIUS);
    // A deflector field struck or broken: whether it was my blow on someone else's field (byMe) or my own field
    // taking it (onMe). sound.js gives each its own cue; the scene its own picture.
    if (ev.t === 'shieldHit' || ev.t === 'shieldOff') {
      const me = this.me?.pid;
      ev.onMe = ev.pid === me ? 1 : 0;
      ev.byMe = ev.by != null && ev.by === me && !ev.onMe ? 1 : 0;
    }
    this._emit('fx', ev);
  }

  // One of my own actions, as the local sim did it this tick: heard now, centred and at full volume.
  _fxNow(ev) {
    const now = performance.now();
    const list = this._heard.get(ev.t) || this._heard.set(ev.t, []).get(ev.t);
    while (list.length && now - list[0] > HEARD_FOR_MS) list.shift();
    list.push(now);
    ev.vol = 1; ev.mine = 1; ev.now = 1;
    this._emit('fxNow', ev);
  }

  _consumeHeard(type) {
    const list = this._heard.get(type);
    if (!list) return false;
    const now = performance.now();
    while (list.length && now - list[0] > HEARD_FOR_MS) list.shift();
    return !!list.shift();
  }

  // ---- snapshots and reconciliation ------------------------------------------------------------------------

  _onSnapshot(snap) {
    if (!this.sim) return;
    const local = (performance.now() / 1000) * TICK_RATE;
    const offset = snap.tick - local;
    // Follow the freshest arrivals quickly and drift back slowly, so one late packet does not shift time. Slowly by
    // the time gone by, not by the count: what a stall held back arrives all at once, every one of them late, and says
    // nothing of the clock. (Taking the first of them at its word set the drawn world back by over 100 ms.)
    const since = Math.min(1, (local - this._snapAt) / SNAPSHOT_EVERY), off = this._tickOffset == null ? 0 : offset - this._tickOffset;
    this._snapAt = local;
    if (off >= -CLOCK_JUMP) this._late = null;
    if (this._tickOffset == null) this._tickOffset = offset;
    else if (off > CLOCK_JUMP) { perfRec.resync(); this._tickOffset = offset; }
    else if (off < -CLOCK_JUMP) {
      const now = performance.now(), late = (this._late ??= { since: now, offset });
      late.offset = Math.max(late.offset, offset);
      if (now - late.since >= LATE_FOR_MS) { perfRec.resync(); this._tickOffset = late.offset; this._late = null; }
    } else this._tickOffset += off * (off > 0 ? 0.2 : 0.02 * since);

    // The replay this snapshot goes into: { before, fresh, i, frames, snaps, at, ents, own }.
    //   before    where the local sim had every present-drawn thing, to measure how wrong it was once replayed
    //             (recorded when the replay first begins, while the sim is still in the present)
    //   i         the next pending input to replay (0: not begun); frames: frames it has been worked on
    //   snaps, at how many snapshots it holds, and when the first came (performance.now())
    //   ents, own the newest server state of each predicted body, and of my own mech: written into the sim when
    //             the replay begins
    // A replay still under way finishes from its own snapshot, and this one goes into the replay after it. (It used
    // to start over from here instead, with twice the time a frame: with a high ping a snapshot came in before
    // each long replay ended, so it kept starting over, threw the work away and took 10 ms of every frame.)
    const newReplay = () => ({ before: null, fresh: false, i: 0, frames: 0, snaps: 0, at: performance.now(), ents: new Map(), own: null });
    const busy = this._replay?.i > 0;
    let r = busy ? (this._nextReplay ??= newReplay()) : (this._replay ??= newReplay());
    r.snaps++;
    for (const s of snap.ents) {
      const view = this.views.get(s.id);
      if (!view || (view.own && PREDICT_SELF)) continue;
      const buf = view.buf, last = buf[buf.length - 1];
      // It sat still and unsent for a while: pin where it was until just before this snapshot.
      if (last && last.t >= snap.tick) continue;   // an impact mark for this tick is already in: it is the truer one
      if (last && snap.tick - last.t > SNAPSHOT_EVERY * 2) buf.push({ t: snap.tick - SNAPSHOT_EVERY, x: last.x, y: last.y, a: last.a });
      buf.push({ t: snap.tick, x: s.x, y: s.y, a: s.a });
      if (buf.length > 24) buf.splice(0, buf.length - 24);
      if (!view.ready) {
        view.ready = true; view.x = s.x; view.y = s.y; view.a = s.a;
        view.px = s.x; view.py = s.y; view.pa = s.a; view.ex = view.ey = view.ea = 0;
      }
      if (view.ent && !view.own) r.ents.set(s.id, s);
    }

    const me = this.me.pid;
    let ownHp = null;
    for (const s of snap.mechs) {
      const m = this.mechs.get(s.pid);
      // (What is shown on a mech waits for the past to get here: below.)
      if (m && PREDICT_SELF) { m.energyFrac = s.energy; m.flags = s.flags; }
      // Other mechs are stepped here between snapshots; their weapons must keep tracking where they really aim.
      const other = this.remote.get(s.pid);
      if (other) {
        other.input = { buttons: 0, aimX: Math.cos(s.aim), aimY: Math.sin(s.aim) };
        // What the server says it is doing (shield up or not): its energy and keys are not known here.
        other.netFlags = s.flags;
      }
    }
    // (The replay under way still needs the inputs from its own snapshot on: these go when it is done.)
    if (busy) this._ackLater = snap.ack;
    else while (this._pending.length && this._pending[0].seq <= snap.ack) this._pending.shift();
    const mech = this.mech;
    const status = snap.mechs;
    // What is shown on a mech (health, energy, shield up) goes with the mech, which is drawn in the past.
    const showStatus = () => {
      for (const s of status) {
        const m = this.mechs.get(s.pid);
        if (!m) continue;
        m.hpFrac = s.hp;
        if (!PREDICT_SELF) { m.energyFrac = s.energy; m.flags = s.flags; }
      }
      if (ownHp != null && this.mech === mech) this.hud.hp = ownHp;
    };
    if (mech && snap.own.length && snap.own[0].id === mech.ents[0].id) {
      r.own = { mech, states: snap.own, vars: snap.vars, hp: snap.hp };
      if (PREDICT_SELF) this.hud.hp = snap.hp; else ownHp = snap.hp;
      const fresh = this._fresh;
      this._fresh = false;
      if (fresh) r.fresh = true;
      for (const e of mech.ents) {
        const view = this.views.get(e.id);
        if (view && (fresh || !view.ready)) { view.ready = true; view.ex = view.ey = view.ea = 0; }
      }
    }
    this._defer(snap.tick, showStatus);
    // Nothing is drawing: what the past has passed is still let go, silently, or every round fired while the tab is
    // hidden would be kept until it is back.
    if (this._idle()) this._settle(this._rt(), true);
    // The replay back up to now waits for a frame (_reconcile, from every REPLAY_EVERY snapshots), and is done once
    // however many snapshots came in meanwhile. Replaying on every arrival is a death spiral: a slow frame lets
    // snapshots pile up, each replays up to MAX_PENDING ticks, and that makes the next frame slower still.
  }

  // Which bodies are too far off to step (FAR_OUT). A mech goes or stays whole, by its core. One coming back takes up
  // where the server last had it (it may be asleep there, and in no snapshot since).
  _leaveFar() {
    const f = this.focus;
    for (const view of this.views.values()) {
      const ent = view.ent;
      if (!ent || view.own || !view.ready || isPresent(view)) continue;
      const at = (ent.mech && this.views.get(ent.mech.core.id)) || view;
      const far = Math.hypot(at.x - f.x, at.y - f.y) > (view.far ? FAR_IN : FAR_OUT);
      if (far) { if (ent.body.isActive()) ent.body.setActive(false); }
      else if (view.far) { const s = view.buf[view.buf.length - 1]; setBody(ent.body, { x: s.x, y: s.y, a: s.a, vx: 0, vy: 0, w: 0 }); }
      view.far = far;
    }
  }

  // Bring the local sim from the newest snapshot's tick back up to now, and measure how far each present-drawn
  // thing was off so the correction can be blended away. Stops at `deadline` (performance.now()) once it has done
  // at least one input, and goes on from there next frame; meanwhile _tick only queues inputs for it.
  _reconcile(deadline = Infinity) {
    const r = this._replay;
    if (!r) return;
    const mech = this.mech, fresh = r.fresh, pending = this._pending, sim = this.sim;
    if (r.i === 0) {
      if (!r.before) {
        r.before = [];
        for (const view of this.views.values()) {
          if (view.ent && view.ready && isPresent(view)) { const p = view.ent.body.getPosition(); r.before.push([view, p.x, p.y, view.ent.body.getAngle()]); }
        }
      }
      // Back to the newest server state, as each body was in the snapshots this replay holds.
      this._leaveFar();
      for (const [id, s] of r.ents) { const view = this.views.get(id), ent = view?.ent; if (ent && !ent.gone && !view.far) setBody(ent.body, s); }
      const own = r.own;
      if (own && own.mech === mech && mech.ents[0].id === own.states[0].id) {
        for (let i = 0; i < own.states.length && i < mech.ents.length; i++) setBody(mech.ents[i].body, own.states[i]);
        mech.setVars(own.vars);
        mech.hp = own.hp;
      }
    }
    r.frames++;
    let n = 0;
    while (r.i < pending.length) {
      if (n && performance.now() > deadline) return;
      const input = pending[r.i++];
      n++;
      if (mech) mech.input = input;
      // An input queued while the replay was unfinished is stepped here for the first time: its sounds are heard.
      const live = input.seq > this._stepped;
      sim.replaying = !live;
      sim.step();
      sim.replaying = false;
      if (live) this._stepped = input.seq;
      this._drainSim(live);
    }
    this._replay = this._nextReplay;
    this._nextReplay = null;
    if (this._ackLater != null) {
      while (pending.length && pending[0].seq <= this._ackLater) pending.shift();
      this._ackLater = null;
    }
    for (const [view, bx, by, ba] of r.before) {
      if (!view.ent || (fresh && view.own)) continue;
      const p = view.ent.body.getPosition(), a = view.ent.body.getAngle();
      view.ex += bx - p.x; view.ey += by - p.y; view.ea += angleDiff(ba, a);
      // Too far off to blend (teleport, long stall): accept the correction outright.
      if (Math.hypot(view.ex, view.ey) > 4) { view.ex = view.ey = view.ea = 0; }
    }
    for (const view of this.views.values()) {
      if (!view.ent || !isPresent(view)) continue;
      const p = view.ent.body.getPosition();
      view.px = p.x; view.py = p.y; view.pa = view.ent.body.getAngle();
    }
  }

  // Everything waiting for the past to reach render tick `rt`: what was deferred, and the views to be removed.
  _settle(rt, idle = false) {
    while (this._later.length && rt >= this._later[0].at) { const e = this._later.shift(); e.fn(idle || rt - e.at > STALE_TICKS); }
    if (!idle) perfRec.lap('client:events');
    for (let i = this._dying.length - 1; i >= 0; i--) {
      const view = this._dying[i];
      if (rt < view.dieAt) continue;
      this._dying.splice(i, 1);
      this.views.delete(view.id);
      this.onViewRemove?.(view);
    }
  }

  // ---- per-frame -------------------------------------------------------------------------------------------

  // Called by the scene every animation frame. Runs fixed 60 Hz input/prediction ticks, then positions views.
  update(now) {
    if (!this.sim || !this.me) return;
    const dt = Math.min(0.25, this._last ? (now - this._last) / 1000 : 0);
    this._last = now;
    this.hud.fps += ((dt > 0 ? 1 / dt : 60) - this.hud.fps) * 0.05;
    this._acc = this.ws ? this._acc + dt : 0;   // (no socket: no more of my own actions until there is one again)
    const t0 = performance.now();
    perfRec.lap('client:pre');
    const r = this._replay;
    if (r && (r.i > 0 || r.fresh || r.snaps >= REPLAY_EVERY || t0 - r.at >= REPLAY_WAIT_MS)) this._reconcile(t0 + (r.frames >= REPLAY_SLOW ? REPLAY_BUDGET_MS * 2 : REPLAY_BUDGET_MS));
    perfRec.lap('client:replay');
    // Catch up on missed ticks, but never at any price: past MAX_CATCHUP ticks, or once this frame's sim work has
    // run over its budget, the rest are dropped (the server repeats the last input meanwhile), so a slow machine
    // runs a little behind instead of spending ever longer frames trying to catch up.
    let steps = 0;
    while (this._acc >= DT && steps < MAX_CATCHUP && (steps === 0 || performance.now() - t0 < SIM_BUDGET_MS)) { this._acc -= DT; this._tick(); steps++; }
    if (this._acc >= DT) { perfRec.simBehind(Math.floor(this._acc / DT)); this._acc = 0; }
    perfRec.lap('client:predict');
    const alpha = this._acc / DT;
    const decay = Math.exp(-ERR_DECAY * dt);

    const serverTick = (now / 1000) * TICK_RATE + (this._tickOffset ?? 0);
    this.serverTick = serverTick;   // (the Drift's Scour is drawn from the lobby's clock: scene.js)
    if (now < this._stopUntil) this._lag = Math.min(HITSTOP_MAX_LAG, this._lag + dt * TICK_RATE * (1 - HITSTOP_RATE));
    else if (this._lag > 0) this._lag = Math.max(0, this._lag - dt * TICK_RATE * HITSTOP_CATCHUP);
    const rt = serverTick - INTERP_TICKS - this._lag;
    this._settle(rt);
    for (const view of this.views.values()) {
      if (view.ent && view.ready && isPresent(view)) {
        const p = view.ent.body.getPosition(), a = view.ent.body.getAngle();
        view.ex *= decay; view.ey *= decay; view.ea *= decay;
        view.x = view.px + (p.x - view.px) * alpha + view.ex;
        view.y = view.py + (p.y - view.py) * alpha + view.ey;
        view.a = view.pa + angleDiff(a, view.pa) * alpha + view.ea;
      } else sample(view, rt);
    }

    perfRec.lap('client:views');
    const mech = this.mech, hud = this.hud;
    hud.alive = !!mech;
    if (mech) {
      const core = this.views.get(mech.core.id);
      if (core?.ready) { this.focus.x = core.x; this.focus.y = core.y; }
      hud.energy = mech.energy;
      // Power: the battery empty with the powered parts living off the reactor, or low enough to slow them.
      hud.starved = mech.supply < 1 || mech.supplyBody < 1; hud.low = mech.energy < mech.maxEnergy * 0.35;
      // What the scene draws on my own mech comes from prediction, so it answers the key at once.
      const mine = this.mechs.get(mech.pid);
      if (mine && PREDICT_SELF) mine.flags = mech.flags();
      hud.respawnIn = 0;
      for (const slot of hud.slots) {
        slot.cooldown = slot.part.cooldown ? clamp01(slot.part.cooldown()) : 0;
        if (slot.timed) slot.cdLeft = slot.part.cooldownLeft();
        slot.charge = slot.part.charge ? clamp01(slot.part.charge()) : 0;
        const p = slot.part;
        if (p.ammo) slot.ammo = p.ammo();
        if (p.active) slot.active = p.active();
        if (p.meta.power) slot.power = { label: p.meta.power.label, throttle: p.throttle(), rate: p.rate, max: p.meta.power.rated };
      }
    } else {
      hud.energy = 0;
      hud.respawnIn = this._respawnAt ? Math.max(0, (this._respawnAt - serverTick) / TICK_RATE) : 0;
    }
  }

  // idle: with nothing held, whatever the keys say (rest).
  _tick(idle = false) {
    const mech = this.mech;
    const raw = this.input ? this.input() : { buttons: 0, aimX: 1, aimY: 0 };
    const input = { seq: ++this._seq, buttons: idle ? 0 : raw.buttons, aimX: 1, aimY: 0 };
    if (mech) {
      // Aim is sent relative to the core so the server needs no idea of the camera.
      const p = mech.core.body.getPosition();
      input.aimX = Math.round((raw.aimX - p.x) * 100) / 100;
      input.aimY = Math.round((raw.aimY - p.y) * 100) / 100;
      if (!input.aimX && !input.aimY) input.aimX = 0.01;
    }
    if (this.ws && this.ws.readyState === 1) this.ws.send(encodeInput(input.seq, input.buttons, input.aimX, input.aimY));
    this._pending.push(input);
    if (this._pending.length > MAX_PENDING) { this._pending.shift(); if (this._replay?.i > 0) this._replay.i--; }
    // A replay is under way: it steps this input when it gets to it. (One waiting to begin leaves the sim in the
    // present, so it steps on as ever.)
    if (this._replay?.i > 0) return;
    for (const view of this.views.values()) {
      if (!view.ent || !isPresent(view)) continue;
      const p = view.ent.body.getPosition();
      view.px = p.x; view.py = p.y; view.pa = view.ent.body.getAngle();
    }
    if (mech) mech.input = input;
    this.sim.step();
    this._stepped = input.seq;
    this._drainSim(true);
  }

  // After a step of the local sim: my own actions it did are heard now (hear), and what it made is let go.
  _drainSim(hear) {
    const sim = this.sim;
    if (hear && this.mech) {
      for (const ev of sim.events) {
        if (!ev.own || ev.pid !== this.me.pid) continue;
        if (PREDICT_SELF) this._fx(ev); else this._fxNow(ev);
      }
    }
    sim.events.length = 0;
    sim.spawned.length = 0;
    sim.despawned.length = 0; sim.lateGone.length = 0;
  }
}

// Drawn from the local sim (present) rather than from the snapshot buffer (past)? Nothing is, unless my own mech
// is being predicted on screen: then it, the kinematic movers it rides and the loose props are.
const isPresent = (view) => PREDICT_SELF && (view.own || view.kind.type === 'kinematic' || !view.kind.interp);

function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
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
  // Not there yet: the past has not reached its first position.
  view.hidden = rt < buf[0].t - 1 && !view.dieAt;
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
