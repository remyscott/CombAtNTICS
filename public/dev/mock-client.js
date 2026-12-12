// A stand-in for GameClient (public/js/client.js) that needs no server or renderer: it invents an arena of players
// and plays out kills, chat, damage and cooldowns so the HUD can be built and checked on its own.
// main.js uses it for "Drop in" when the page is opened with ?mock=1. window.__mock exposes a few levers:
//   __mock.die(name?)  __mock.kill()  __mock.drain()  __mock.chat(text, role?)  __mock.drop(reason?)  __mock.pause()
const NAMES = ['Ironside', 'Kettle', 'Vasquez', 'rotor_9', 'Halberd', 'Mordant', 'Pixel-Monk', 'Gristle', 'Lathe'];
const COLORS = [0xff6b1a, 0x5ccaf0, 0x93d06c, 0xf2c14e, 0xd96bff, 0xff4f6d, 0x4fd1b5, 0x9aa7ff, 0xc8c8c8];
const LINES = ['gg', 'stop spinning at spawn', 'that brake parry was clean', 'nice one', 'hover is so slippery', 'brb'];
import { PARTS, normalizeLoadout, partIn, ballastOf } from '/shared/parts/index.js';
import { system, powerRange } from '/shared/upgrades.js';

export class MockClient {
  constructor() {
    this._on = new Map();
    this.me = null;
    this.players = new Map();
    this.map = null;
    this.views = new Map();
    this.focus = { x: 0, y: 0 };
    this.hud = { alive: false, hp: 0, maxHp: 100, energy: 0, maxEnergy: 100, showEnergy: false, brownout: false, respawnIn: 0, ping: 0, fps: 0, slots: [] };
    this._timers = [];
    this._raf = 0;
    this._loadout = null;
    this._paused = false;
    this._respawnAt = 0;
  }

  on(type, fn) { (this._on.get(type) || this._on.set(type, new Set()).get(type)).add(fn); }
  off(type, fn) { this._on.get(type)?.delete(fn); }
  _emit(type, arg) { for (const fn of this._on.get(type) || []) { try { fn(arg); } catch (err) { console.error(err); } } }

  sendChat(text) {
    if (text === '/commands') return;   // the HUD asking for its completion list: the mock has none
    if (text.startsWith('/')) { this._emit('chat', { from: '', text: 'Commands: /respawn', role: 'system' }); return; }
    this._emit('chat', { from: this.me.name, pid: this.me.pid, text, role: 'player' });
  }
  setLoadout(loadout) { this._loadout = loadout; }
  update() {}

  connect() {
    this.disconnect();
    this._live = true;
    this._later(180, () => {
      const me = { pid: 1, name: 'You', color: COLORS[0], bot: false, guest: true, role: 'player', kills: 0, deaths: 0, streak: 0, alive: false };
      this.me = { pid: 1, name: 'You' };
      try { const u = JSON.parse(localStorage.getItem('combantics.guestName')); if (u) me.name = this.me.name = u; } catch {}
      this.players.set(1, me);
      NAMES.slice(0, 7).forEach((name, i) => this.players.set(i + 2, {
        pid: i + 2, name, color: COLORS[(i + 1) % COLORS.length], bot: i % 3 !== 1, guest: i === 4, role: i === 1 ? 'admin' : 'player',
        kills: Math.floor(Math.random() * 9), deaths: Math.floor(Math.random() * 7), streak: 0, alive: true,
      }));
      this.map = { id: 'foundry', name: 'The Foundry' };
      this._emit('welcome');
      this._emit('players', this.players);
      this._emit('chat', { from: '', text: `${me.name} joined.`, role: 'system' });
      this._later(600, () => this._spawn());
      this._every(1700, () => this._randomEvent());
      this._every(2000, () => { this.hud.ping = 28 + Math.round(Math.random() * 20); });
      const tick = (now) => { this._raf = requestAnimationFrame(tick); this._frame(now); };
      this._raf = requestAnimationFrame(tick);
    });
    globalThis.__mock = {
      die: (name) => this._die(name ? [...this.players.values()].find((p) => p.name === name) : null),
      kill: () => this._myKill(),
      drain: () => { this.hud.energy = 0; },   // force a brownout
      chat: (text, role = 'player') => this._emit('chat', role === 'system' ? { from: '', text, role } : { from: 'Kettle', pid: 3, text, role }),
      drop: (reason) => this._close(reason || 'Lost the connection to the server.'),
      pause: () => { this._paused = !this._paused; },
      client: this,
    };
  }

  disconnect() {
    this._live = false;
    for (const t of this._timers) { clearTimeout(t); clearInterval(t); }
    this._timers = [];
    cancelAnimationFrame(this._raf);
    this.players.clear();
    this.me = null;
    this.hud.alive = false;
  }

  _later(ms, fn) { this._timers.push(setTimeout(fn, ms)); }
  _every(ms, fn) { this._timers.push(setInterval(() => { if (!this._paused) fn(); }, ms)); }
  _close(reason) { this.disconnect(); this._emit('close', { reason }); }

  _spawn() {
    // Same shape as GameClient: body (only when powered), weapons, module; each with power | null.
    const l = normalizeLoadout(this._loadout);
    const reactor = system('reactor', l.reactor), battery = system('battery', l.battery), core = ballastOf(l) || {};
    this.hud.slots = ['body', 'weapon0', 'weapon1'].map((slot) => {
      const P = partIn(l, slot);
      if (!P || (slot === 'body' && !P.meta.power)) return null;
      const pw = P.meta.power, set = l.power[slot], gun = P.meta.gun;
      const power = pw && set ? { label: pw.label, mode: set.mode, value: set.value, rate: 0, ...powerRange(pw, reactor) } : null;
      return { slot, id: P.meta.id, name: P.meta.name, cooldown: 0, charge: 0, power, ammo: gun ? { n: gun.mag, max: gun.mag, reload: 0 } : null, active: false, btn: null };
    }).filter(Boolean);
    l.modules.forEach((id, i) => {
      const m = PARTS[id].meta;
      if (m.passive) return;
      this.hud.slots.push({ slot: `module${i}`, id: m.id, name: m.name, cooldown: 0, charge: 0, power: null, ammo: null, active: false, btn: m.btn || null });
    });
    this.hud.showEnergy = true;
    this.hud.maxEnergy = battery.capacity;
    // A dynamo makes energy from speed; the mock pretends the mech cruises at about 8 m/s.
    this._regen = reactor.dynamo ? reactor.dynamo * 8 : reactor.regen;
    this.hud.maxHp = Math.round((PARTS[l.body]?.meta.hp || 100) * (core.hp || 1));
    this.hud.brownout = false;
    this.hud.alive = true;
    this.hud.hp = this.hud.maxHp;
    this.hud.energy = this.hud.maxEnergy;
    this.players.get(1).alive = true;
    this._emit('players', this.players);
    this._emit('spawn');
  }

  _frame(now) {
    const hud = this.hud;
    hud.fps += (60 - hud.fps) * 0.1;
    if (this._paused) return;
    if (!hud.alive) {
      hud.respawnIn = Math.max(0, (this._respawnAt - now) / 1000);
      if (hud.respawnIn <= 0 && this._respawnAt) { this._respawnAt = 0; this._spawn(); }
      return;
    }
    // Powered parts draw in bursts (as if moving / spinning on and off); the reactor refills in between.
    const dt = Math.min(0.1, this._last ? (now - this._last) / 1000 : 0);
    this._last = now;
    let drawn = 0;
    for (const s of hud.slots) {
      if (s.id === 'dash' || s.id === 'blinkDash') {
        // The dash goes off every 2.6 s, so its one-second cooldown sweep is visible.
        const t = (now % 2600) / 1000;
        s.cooldown = t < 1 ? 1 - t : 0;
      }
      const p = s.power;
      if (!p) continue;
      const on = Math.sin(now / (s.slot === 'body' ? 700 : 1100)) > 0.1 && hud.energy > 0 && !hud.brownout;
      const want = p.mode === 'pct' ? (p.value / 100) * hud.energy : p.value;
      p.rate = on ? Math.max(p.min, Math.min(p.max, want)) : 0;
      drawn += p.rate;
    }
    if (hud.showEnergy) {
      hud.energy = Math.max(0, Math.min(hud.maxEnergy, hud.energy + ((this._regen || 12) - drawn) * dt));
      // Brownout, as the server does it: empty pool -> powered parts off until the battery is back to 20%.
      if (!hud.brownout && hud.energy <= 0) { hud.brownout = true; this._emit('fx', { t: 'brownout', own: 1, pid: 1, vol: 1 }); }
      else if (hud.brownout && hud.energy >= hud.maxEnergy * 0.2) hud.brownout = false;
    }
  }

  _randomEvent() {
    if (!this._live) return;
    const others = [...this.players.values()].filter((p) => p.pid !== 1);
    const pick = () => others[Math.floor(Math.random() * others.length)];
    const r = Math.random();
    if (r < 0.35) {
      const killer = pick(); let victim = pick();
      if (victim === killer) victim = others.find((p) => p !== killer);
      this._score(killer, victim);
    } else if (r < 0.55 && this.hud.alive) {
      const by = pick(), amount = 6 + Math.round(Math.random() * 18);
      this.hud.hp = Math.max(1, this.hud.hp - amount);
      this.hud.energy = Math.max(0, this.hud.energy - 20);
      this._emit('hurt', { amount, by });
      this._emit('fx', { t: 'hit', pid: 1, by: by.pid, d: amount, vol: 1, x: 0, y: 0 });
    } else if (r < 0.7) {
      this._emit('chat', { from: pick().name, pid: pick().pid, text: LINES[Math.floor(Math.random() * LINES.length)], role: 'player' });
    } else if (r < 0.85 && this.hud.alive) {
      const victim = pick();
      this._emit('dealt', { amount: 14, victim });
      this._emit('fx', { t: 'clang', f: 10 + Math.random() * 40, vol: 0.8, x: 2, y: 0 });
    } else {
      this._emit('fx', { t: ['swing', 'swing', 'break', 'dash'][Math.floor(Math.random() * 4)], pid: pick().pid, vol: Math.random(), x: (Math.random() - 0.5) * 40, y: 0 });
    }
  }

  _score(killer, victim) {
    if (killer) { killer.kills++; killer.streak++; }
    victim.deaths++; victim.streak = 0; victim.alive = false;
    this._emit('kill', { victim, killer, x: 0, y: 0 });
    this._emit('fx', { t: 'kill', pid: victim.pid, vol: 0.5, x: 0, y: 0 });
    this._emit('players', this.players);
    this._later(3000, () => { victim.alive = true; this._emit('players', this.players); });
  }

  _myKill() {
    const victim = [...this.players.values()].find((p) => p.pid !== 1 && p.alive) || this.players.get(2);
    this._score(this.players.get(1), victim);
  }

  _die(killer) {
    if (!this.hud.alive) return;
    const me = this.players.get(1);
    killer ||= [...this.players.values()].find((p) => p.pid !== 1);
    this._score(killer, me);
    this.hud.alive = false;
    this.hud.hp = 0;
    this.hud.slots = [];
    this._respawnAt = performance.now() + 3000;
    this._emit('death', { killer });
  }
}
