// The in-game HUD: DOM layered over the scene's canvas. It reads client.hud every animation frame and listens to the
// client's events; it never touches the socket or the scene. Key hints come from keybinds.js and follow rebinds.
import { h, clear, hex } from './dom.js';
import { keybinds } from '../keybinds.js';
import { swordHint, firstKey } from './keyhints.js';
import { BROWNOUT_RECOVER } from '/shared/upgrades.js';

const SLOT_ORDER = ['body', 'weapon0', 'weapon1', 'module'];
// Which power keys move a slot's setting.
const POWER_KEYS = { body: ['movePowerDown', 'movePowerUp'], weapon0: ['weaponPowerDown', 'weaponPowerUp'], weapon1: ['weaponPowerDown', 'weaponPowerUp'] };
// Mirrors the server's brownout recovery point (a fraction of capacity); only used to draw the mark.
const powerText = (p) => (p.mode === 'pct' ? `${p.value}%` : `${p.value}/s`);
const FEED_MS = 5000;
const FEED_MAX = 4;
const CHAT_KEEP = 6;
const CHAT_IDLE_MS = 8000;
const CHAT_MAX_LEN = 200;
const STREAKS = { 3: 'Triple', 5: 'Rampage', 7: 'Unstoppable', 10: 'Wrecking machine' };

// The key hint for a HUD slot: by part where the part has its own controls, else by slot.
function slotHint(s) {
  if (s.id === 'sword' || s.id === 'bigSword') return swordHint();
  if (s.slot === 'weapon0') return firstKey('fire1');
  if (s.slot === 'weapon1') return firstKey('fire2');
  if (s.slot === 'module') return firstKey('dash');
  return '';
}

// createHud(root, { onMenu }) -> { attach(client), detach(), setShowFps(on), chatFocused, closeChat(), ... }
export function createHud(root, { onMenu }) {
  let client = null;
  let raf = 0;
  let boardOpen = false;
  let myStreak = 0;
  let chatIdleTimer = 0;
  const bound = [];

  // ---- top left: menu button, optional ping / fps ----
  const ping = h('span.num', '–');
  const fps = h('span.num', '–');
  const readout = h('div.hud-readout', { 'aria-hidden': 'true', hidden: true }, h('span', ping, h('span.unit', 'ms')), h('span', fps, h('span.unit', 'fps')));
  const menuBtn = h('button.hud-btn', { type: 'button', onclick: () => onMenu?.() }, h('kbd', 'Esc'), 'Hangar');
  const topLeft = h('div.hud-tl', menuBtn, readout);

  // ---- top right: kill feed ----
  const feed = h('ol.hud-feed', { 'aria-live': 'off' });

  // ---- centre: announcements, death, scoreboard ----
  const announce = h('div.hud-announce', { 'aria-live': 'polite' });
  const vignette = h('div.hud-vignette', { 'aria-hidden': 'true' });

  const deathBy = h('span');
  const deathCount = h('span.num', '0.0');
  const death = h('div.hud-death', { hidden: true, role: 'status' },
    h('h2', 'Destroyed', deathBy),
    h('p.hud-death-sub', 'Respawn in ', deathCount, ' s', h('span.sep', '·'), h('kbd', 'Esc'), ' change build'),
  );

  const boardBody = h('tbody');
  const board = h('section.hud-board', { hidden: true, 'aria-label': 'Scoreboard' },
    h('table',
      h('thead', h('tr',
        h('th', { scope: 'col' }, 'Player'), h('th.r', { scope: 'col' }, 'K'), h('th.r', { scope: 'col' }, 'D'))),
      boardBody),
  );

  // ---- bottom left: chat ----
  const chatLines = h('ol.hud-chat-lines', { 'aria-live': 'polite' });
  const chatInput = h('input.hud-chat-input', {
    type: 'text', maxlength: String(CHAT_MAX_LEN), autocomplete: 'off', spellcheck: 'false',
    'aria-label': 'Chat message', enterkeyhint: 'send',
  });
  const chat = h('div.hud-chat.is-idle', chatLines, chatInput);

  // ---- bottom centre: slots, hull, energy ----
  const slotsRow = h('div.hud-slots');
  const hpFill = h('i.fill'), hpLag = h('i.lag');
  const hpNum = h('span.num', '0');
  const enFill = h('i.fill');
  const enNum = h('span.num', '0');
  const hpBar = h('div.hud-bar.hud-hp', { role: 'meter', 'aria-label': 'Hull', 'aria-valuemin': '0' }, h('span.track', hpLag, hpFill), hpNum);
  // Brownout: the pool hit zero, so every powered part is off until the battery is back to 20% (the mark).
  const enTag = h('span.hud-en-tag', { 'aria-hidden': 'true' }, 'Brownout');
  const enBar = h('div.hud-bar.hud-en', { role: 'meter', 'aria-label': 'Energy', 'aria-valuemin': '0', hidden: true },
    h('span.track', enFill, h('i.mark', { style: { left: `${BROWNOUT_RECOVER * 100}%` } })), enNum, enTag);
  // Energy sits above health.
  const status = h('div.hud-status', slotsRow, enBar, hpBar);

  clear(root).append(vignette, topLeft, feed, announce, death, board, chat, status);

  // ---- key hints follow the bindings ----
  function idlePlaceholder() {
    const k = firstKey('chat');
    return k ? `${k} to chat` : 'Chat';
  }
  chatInput.placeholder = idlePlaceholder();
  keybinds.on(() => {
    if (document.activeElement !== chatInput) chatInput.placeholder = idlePlaceholder();
    shown.sig = '';   // rebuild the slot widgets with the new hints
  });

  // ---- chat behaviour ----
  // Keys typed into the chat box must never reach the game's input handling.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    chatInput.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type !== 'keydown') return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = chatInput.value.trim();
        if (text) client?.sendChat(text.slice(0, CHAT_MAX_LEN));
        chatInput.value = '';
        chatInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        chatInput.value = '';
        chatInput.blur();
      } else if (e.key === 'Tab') {
        e.preventDefault();
      }
    });
  }
  chatInput.addEventListener('focus', () => { chat.classList.add('is-open'); wakeChat(); chatInput.placeholder = 'Enter sends, Esc cancels'; });
  chatInput.addEventListener('blur', () => { chat.classList.remove('is-open'); wakeChat(); chatInput.placeholder = idlePlaceholder(); });

  function wakeChat() {
    chat.classList.remove('is-idle');
    clearTimeout(chatIdleTimer);
    chatIdleTimer = setTimeout(() => chat.classList.add('is-idle'), CHAT_IDLE_MS);
  }

  function addChat({ from, text, role = 'player', pid }) {
    const p = pid != null ? client?.players?.get(pid) : null;
    const line = h(`li.chat-${role}`);
    if (role === 'system') {
      line.append(String(text ?? ''));
    } else {
      const name = h('b', { style: p ? { color: readable(p.color) } : null }, from ?? p?.name ?? 'Unknown');
      if (role === 'admin') line.append(h('span.chat-admin', 'Admin'));
      line.append(name, String(text ?? ''));
    }
    chatLines.append(line);
    while (chatLines.children.length > CHAT_KEEP) chatLines.firstChild.remove();
    wakeChat();
  }

  // ---- kill feed + announcements ----
  const nameTag = (p, cls) => h(`span.${cls}`, h('i.sw', { style: { background: hex(p.color) } }), p.name);

  function addKill({ victim, killer }) {
    if (!victim) return;
    const me = client?.me?.pid;
    const mine = killer && killer.pid === me, lost = victim.pid === me;
    const row = h('li', { class: mine ? 'is-mine' : lost ? 'is-lost' : null },
      killer && killer.pid !== victim.pid
        ? [nameTag(killer, 'k'), h('span.x', { 'aria-label': 'destroyed' }, '×'), nameTag(victim, 'v')]
        : [h('span.x', { 'aria-label': 'destroyed' }, '×'), nameTag(victim, 'v')],
    );
    feed.append(row);
    while (feed.children.length > FEED_MAX) feed.firstChild.remove();
    setTimeout(() => row.classList.add('is-out'), FEED_MS);
    setTimeout(() => row.remove(), FEED_MS + 600);

    if (mine && !lost) {
      myStreak = Math.max(myStreak + 1, 1);
      say(STREAKS[myStreak] ? `+1 ${victim.name} · ${STREAKS[myStreak]}` : `+1 ${victim.name}`, 'kill');
    }
  }

  function say(text, kind = 'info') {
    const el = h(`p.say-${kind}`, text);
    announce.append(el);
    while (announce.children.length > 2) announce.firstChild.remove();
    setTimeout(() => el.remove(), 2400);
  }

  // ---- scoreboard ----
  function renderBoard() {
    if (!client) return;
    const me = client.me?.pid;
    const rows = [...client.players.values()].sort((a, b) => (b.kills - a.kills) || (a.deaths - b.deaths) || String(a.name).localeCompare(String(b.name)));
    clear(boardBody);
    for (const p of rows) {
      boardBody.append(h('tr', { class: [p.pid === me ? 'me' : '', p.alive === false ? 'dead' : ''].join(' ').trim() || null },
        h('td', h('span.who',
          h('i.sw', { style: { background: hex(p.color) } }),
          h('span.nm', p.name),
          p.bot ? h('span.note', 'bot') : null,
        )),
        h('td.r.num', String(p.kills ?? 0)),
        h('td.r.num.dim', String(p.deaths ?? 0)),
      ));
    }
  }

  function setBoard(open) {
    if (open === boardOpen) return;
    boardOpen = open;
    board.hidden = !open;
    if (open) renderBoard();
  }

  // ---- per-frame ----
  const shown = { hp: -1, maxHp: -1, en: -1, maxEn: -1, showEn: null, brown: null, ping: -1, fps: -1, alive: null, sig: '', respawn: '' };
  let slotEls = [];

  // A slot: [key hint] NAME [power: "Spin 25/s" + its − / + keys], a cooldown sweep on the key, and a thin live draw
  // line along the bottom (energy/s being drawn this tick, against the top of the part's range).
  function buildSlots(slots) {
    clear(slotsRow);
    slotEls = slots.map((s) => {
      const sweep = h('i.sweep');
      const charge = h('i.charge');
      const draw = h('i.draw');
      const hint = slotHint(s);
      const pwVal = h('span.pw-v');
      const keys = POWER_KEYS[s.slot];
      const pk = keys ? [firstKey(keys[0]), firstKey(keys[1])] : null;
      const pw = s.power ? h('span.pw', { title: `${s.power.label} power${pk ? `: ${pk[0] || '—'} lower, ${pk[1] || '—'} raise` : ''}` },
        h('span.pw-l', s.power.label), pwVal,
        pk && (pk[0] || pk[1]) ? h('span.pw-k', `${pk[0] || '—'}·${pk[1] || '—'}`) : null) : null;
      const el = h('div.hud-slot', { 'data-slot': s.slot, class: s.power ? 'has-power' : null },
        hint ? h('span.key', sweep, h('span', hint)) : null,
        // The body's chip is about its power; its name would only repeat the hangar.
        s.slot === 'body' && s.power ? null : h('span.nm', s.name || s.id || ''),
        pw,
        charge, draw,
      );
      slotsRow.append(el);
      return { el, sweep, charge, draw, pwVal, cd: -1, ch: -1, pv: '', dr: -1 };
    });
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    const hud = client?.hud;
    if (!hud) return;

    const hp = Math.max(0, Math.ceil(hud.hp || 0)), maxHp = Math.max(1, Math.round(hud.maxHp || 1));
    if (hp !== shown.hp || maxHp !== shown.maxHp) {
      const frac = Math.min(1, hp / maxHp);
      hpFill.style.transform = hpLag.style.transform = `scaleX(${frac})`;
      hpNum.textContent = String(hp);
      hpBar.classList.toggle('is-low', frac <= 0.3);
      hpBar.setAttribute('aria-valuenow', hp);
      hpBar.setAttribute('aria-valuemax', maxHp);
      shown.hp = hp; shown.maxHp = maxHp;
    }
    const showEn = !!hud.showEnergy;
    if (showEn !== shown.showEn) { enBar.hidden = !showEn; shown.showEn = showEn; }
    const brown = showEn && !!hud.brownout && !!hud.alive;
    if (brown !== shown.brown) {
      enBar.classList.toggle('is-brownout', brown);
      status.classList.toggle('is-brownout', brown);
      enBar.setAttribute('aria-label', brown ? 'Energy, brownout: powered parts off until 20%' : 'Energy');
      shown.brown = brown;
    }
    if (showEn) {
      const en = Math.max(0, Math.floor(hud.energy || 0)), maxEn = Math.max(1, Math.round(hud.maxEnergy || 1));
      if (en !== shown.en || maxEn !== shown.maxEn) {
        enFill.style.transform = `scaleX(${Math.min(1, (hud.energy || 0) / maxEn)})`;
        enNum.textContent = String(en);
        enBar.setAttribute('aria-valuenow', en);
        enBar.setAttribute('aria-valuemax', maxEn);
        shown.en = en; shown.maxEn = maxEn;
      }
    }

    // Weapons first, then the module, whatever order the mech built them in.
    const slots = Array.isArray(hud.slots) ? [...hud.slots].sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)) : [];
    const sig = slots.map((s) => `${s.slot}:${s.id}:${s.name}:${s.power ? s.power.label : ''}`).join('|');
    if (sig !== shown.sig) { buildSlots(slots); shown.sig = sig; }
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i], w = slotEls[i];
      if (s.power) {
        const pv = powerText(s.power);
        if (pv !== w.pv) { w.pwVal.textContent = pv; w.pv = pv; }
        const dr = Math.round(Math.min(1, Math.max(0, (s.power.rate || 0) / (s.power.max || 1))) * 50) / 50;
        if (dr !== w.dr) {
          w.draw.style.transform = `scaleX(${dr})`;
          w.el.classList.toggle('is-drawing', dr > 0);
          w.dr = dr;
        }
      }
      const cd = Math.round(Math.min(1, Math.max(0, s.cooldown || 0)) * 200) / 200;
      const ch = Math.round(Math.min(1, Math.max(0, s.charge || 0)) * 100) / 100;
      if (cd !== w.cd) {
        w.sweep.style.setProperty('--cd', `${cd * 360}deg`);
        w.el.classList.toggle('is-cooling', cd > 0);
        w.cd = cd;
      }
      if (ch !== w.ch) {
        w.charge.style.transform = `scaleX(${ch})`;
        w.el.classList.toggle('is-charged', ch >= 1);
        w.ch = ch;
      }
    }

    const alive = !!hud.alive;
    if (alive !== shown.alive) {
      shown.alive = alive;
      status.classList.toggle('is-dead', !alive);
      if (alive) death.hidden = true;
    }
    if (!alive && !death.hidden) {
      const text = Math.max(0, hud.respawnIn || 0).toFixed(1);
      if (text !== shown.respawn) { deathCount.textContent = text; shown.respawn = text; }
    }

    if (!readout.hidden) {
      const pingNow = Math.round(hud.ping || 0), fpsNow = Math.round(hud.fps || 0);
      if (pingNow !== shown.ping) {
        ping.textContent = pingNow > 0 ? String(pingNow) : '–';
        readout.classList.toggle('is-laggy', pingNow > 150);
        shown.ping = pingNow;
      }
      if (fpsNow !== shown.fps) { fps.textContent = String(fpsNow); shown.fps = fpsNow; }
    }
  }

  // ---- client events ----
  function on(type, fn) { client.on(type, fn); bound.push([type, fn]); }

  function attach(next) {
    detach();
    client = next;
    myStreak = 0;
    root.hidden = false;
    on('players', () => { if (boardOpen) renderBoard(); });
    on('chat', addChat);
    on('kill', (ev) => { addKill(ev); if (boardOpen) renderBoard(); });
    on('spawn', () => { death.hidden = true; });
    on('death', ({ killer } = {}) => {
      myStreak = 0;
      clear(deathBy);
      if (killer && killer.pid !== client.me?.pid) deathBy.append(' by ', h('b', { style: { color: readable(killer.color) } }, killer.name));
      shown.respawn = '';
      death.hidden = false;
      setBoard(false);
    });
    on('hurt', ({ amount = 0 } = {}) => {
      vignette.style.setProperty('--hurt', String(Math.min(1, 0.35 + amount / 45)));
      vignette.classList.remove('is-on');
      void vignette.offsetWidth;   // restart the fade
      vignette.classList.add('is-on');
    });
    raf = requestAnimationFrame(frame);
  }

  function detach() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (client) for (const [type, fn] of bound) client.off(type, fn);
    bound.length = 0;
    client = null;
    clear(feed); clear(chatLines); clear(announce); clear(slotsRow);
    slotEls = [];
    Object.assign(shown, { hp: -1, maxHp: -1, en: -1, maxEn: -1, showEn: null, brown: null, ping: -1, fps: -1, alive: null, sig: '', respawn: '' });
    death.hidden = true;
    setBoard(false);
    chatInput.value = '';
    root.hidden = true;
  }

  return {
    attach, detach, say,
    setShowFps(on) { readout.hidden = !on; shown.ping = shown.fps = -1; },
    setBoard,
    get boardOpen() { return boardOpen; },
    get chatFocused() { return document.activeElement === chatInput; },
    focusChat() { chatInput.focus(); },
    closeChat() { chatInput.blur(); },
    system(text) { addChat({ text, role: 'system' }); },
  };
}

// Player colours are picked for the arena; lift the dark ones so names stay legible on the HUD.
function readable(color) {
  const n = (Number(color) || 0) & 0xffffff;
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum < 0.5) {
    const k = (0.5 - lum) / (1 - lum);
    r = Math.round(r + (255 - r) * k); g = Math.round(g + (255 - g) * k); b = Math.round(b + (255 - b) * k);
  }
  return `rgb(${r},${g},${b})`;
}
