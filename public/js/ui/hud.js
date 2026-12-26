// The in-game HUD: DOM layered over the scene's canvas. It reads client.hud every animation frame and listens to the
// client's events; it never touches the socket or the scene. Key hints come from keybinds.js and follow rebinds.
import { h, clear, hex, reducedMotion } from './dom.js';
import { settings } from '../settings.js';
import { perfRec } from '../perfrec.js';
import { streakCall, streakLine } from '/shared/streaks.js';
import { keybinds } from '../keybinds.js';
import { swordHint, firstKey } from './keyhints.js';
import { buildIcons } from './icons.js';
import { contextMenu, closeContextMenu, copyText } from './contextmenu.js';
import { levelBadgeURL } from './levelbadge.js';
import { rankBadge, rankBadgeURL } from './rankbadge.js';
import { createEmoteWheel, mousePos } from './emotewheel.js';
import { styledName, sigilSVG } from './nametag.js';
import { parseWear, ITEMS, EMOTES } from '/shared/cosmetics.js';
import { createMinimap } from './minimap.js';
import { runAt, deathWords, runPips } from './runtrack.js';
import { ghostBar, HULL_WARN, HULL_LOW, HULL_COLOR } from '../ghostbar.js';

const slotRank = (s) => (s.slot === 'body' ? 0 : s.slot.startsWith('weapon') ? 1 + +s.slot.slice(6) : 10 + +s.slot.slice(6));
// (A module's key is the action key it sits on: keybinds.moduleAction, shared/actionkeys.js.)
// A powered slot's level as the HUD shows it: percent of the part's rating (it follows the charge).
const powerText = (p) => `${Math.round(p.throttle * 100)}%`;
// The tag beside the energy bar, by what matters most: [text, class].
const powerTag = (hud) => (hud.starved ? ['Reactor only', 'is-bad'] : hud.low ? ['Low power', 'is-hot'] : ['', '']);
const FEED_MS = 5000;
const FEED_MAX = 4;
// Your kill's confirmation (top centre, clear of the crosshair): on screen this long, plus a little per streak tier.
const CONFIRM_MS = 1900, CONFIRM_TIER_MS = 250;
const CHAT_KEEP = 60;       // scrollback lines; closed, the console shows only the newest few (hud.css)
const CHAT_HISTORY = 40;    // sent lines Up / Down walk through
const CHAT_IDLE_MS = 8000;
// How long a line stays on screen while the console is closed: people talking stay up long enough to read and answer;
// the server's notices (joins, runs, ranks) and command answers make room for them sooner. Open, every line shows.
const CHAT_TALK_MS = 25000;
const CHAT_NOTICE_MS = 7000;
const CHAT_FADE_MS = 600;
const CHAT_MAX_LEN = 200;
const CHAT_ROLES = new Set(['player', 'guest', 'admin', 'system', 'error', 'whisper', 'echo', 'global']);
// Tab completes these until the server's own list arrives (it answers a hidden /commands once per match with the
// commands this player may run, as a chat frame with role 'cmds').
const BASE_COMMANDS = ['help', 'players', 'whisper', 'info', 'parts', 'respawn', 'leave', 'clear'].map((name) => ({ name, aliases: [], usage: '', help: '' }));

// The key hint for a HUD slot: by part where the part has its own controls, else by slot.
const SPUN = new Set(['sword', 'bigSword', 'greatsword']);   // the blades on the spin keys
function slotHint(s) {
  if (SPUN.has(s.id)) return swordHint();
  if (s.slot === 'weapon0') return firstKey('fire1');
  if (s.slot === 'weapon1') return firstKey('fire2');
  if (s.slot.startsWith('module')) { const id = keybinds.moduleAction(+s.slot.slice(6)); return id ? firstKey(id) : ''; }
  return '';
}

// createHud(root, { onMenu, onSettings(anchor) }) -> { attach(client), detach(), setShowFps(on), chatFocused, closeChat(), ... }
export function createHud(root, { onMenu, onSettings, onSaveBuild }) {
  let client = null;
  let raf = 0;
  let boardOpen = false;
  let boardPinned = false;   // a right-click on the board keeps it up after the scoreboard key is let go
  let buildShown = null;     // the pid whose build is opened under their row
  let myStreak = 0;
  let chatIdleTimer = 0;
  const bound = [];

  // ---- top left: menu button, optional ping / fps ----
  const ping = h('span.num', '–');
  const fps = h('span.num', '–');
  const dbg = h('span.hud-dbg');   // renderer and prediction figures from the scene, shown with the FPS
  const readout = h('div.hud-readout', { 'aria-hidden': 'true', hidden: true }, h('span', ping, h('span.unit', 'ms')), h('span', fps, h('span.unit', 'fps')), dbg);
  const menuBtn = h('button.hud-btn', { type: 'button', onclick: () => onMenu?.() }, h('kbd', 'Esc'), 'Hangar');
  // Settings without leaving the fight: the settings popover, hung from this key.
  const setBtn = h('button.hud-btn', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => { const b = e.currentTarget; onSettings?.(b); b.blur(); } }, 'Settings');
  // The sandbox's damage meter: what you dealt over the last few seconds, per second, and the burst so far (hits
  // with less than BURST_GAP between them). Only in a sandbox lobby (setSandbox).
  const BURST_GAP = 3000, DPS_WINDOW = 4000;
  const dpsNum = h('span.num', '0'), burstNum = h('span.num', '0'), hitNum = h('span.num', '0');
  const training = h('div.hud-training', { hidden: true, role: 'status', 'aria-label': 'Damage meter' },
    h('span.hud-training-tag', 'Sandbox'),
    h('span', { title: 'Damage per second over the last few seconds' }, dpsNum, h('span.unit', 'dps')),
    h('span', { title: 'Damage dealt since you started this burst of hits' }, burstNum, h('span.unit', 'dealt')),
    h('span', { title: 'The last hit' }, hitNum, h('span.unit', 'last')));
  let sandbox = false, hits = [], burst = 0, lastHitAt = 0, meterTimer = 0;
  function renderMeter() {
    const now = performance.now();
    hits = hits.filter(([t]) => now - t <= DPS_WINDOW);
    if (now - lastHitAt > BURST_GAP) burst = 0;
    // Over the window, or since the first hit in it if that is shorter (but never under a second: one hit is not 1000 dps).
    const span = hits.length ? Math.max(1000, now - hits[0][0]) : 1;
    const dps = hits.reduce((a, [, d]) => a + d, 0) / (span / 1000);
    dpsNum.textContent = String(Math.round(dps));
    burstNum.textContent = String(Math.round(burst));
  }
  // Which life of the run this is, and loudly when it is the last (dying in it ends the run and the points start over).
  const runEl = h('div.hud-run', { hidden: true });
  let runSig = '', finalSaid = false;
  const mine = () => client?.players.get(client.me?.pid);   // my roster entry (client.me is only a pid and a name)
  const runRange = () => { const r = client?.rules; return !sandbox && r?.max > r?.start ? r : null; };
  function renderRun() {
    const range = runRange(), me = mine();
    runEl.hidden = !range || me?.level == null;
    if (runEl.hidden) return;
    const { lives, life, final } = runAt(range, me.level);
    if (!final) finalSaid = false;
    else if (me.alive && !finalSaid) { finalSaid = true; say('Final life', 'call'); say('This run ends when you are destroyed', 'info'); }
    const sig = `${range.start}|${range.max}|${life}`;
    if (sig === runSig) return;
    runSig = sig;
    runEl.classList.toggle('is-final', final);
    runEl.replaceChildren(h('span', final ? 'Final life' : `Life ${life} of ${lives}`), runPips(range, me.level));
  }
  const topLeft = h('div.hud-tl', h('div.hud-keys', menuBtn, setBtn), runEl, readout, training);

  // ---- top right: kill feed ----
  const feed = h('ol.hud-feed', { 'aria-live': 'off' });

  // ---- centre: announcements, death, scoreboard ----
  const deathSub = h('p.hud-death-sub');
  const deathTitle = h('span.hud-death-t', 'Destroyed');
  const announce = h('div.hud-announce', { 'aria-live': 'polite' });
  const banners = h('div.hud-banners', { 'aria-live': 'polite' });
  const vignette = h('div.hud-vignette', { 'aria-hidden': 'true' });
  // A kill you made: a short pulse round the screen, a breath of white over it at first. Both only fade (opacity,
  // run by the compositor), restarted with the Web Animations API: restarting a CSS animation by reading
  // offsetWidth forced a layout of the whole page on every kill and every hit taken, and animating the
  // pulse's background repainted its full-screen blurred shadow every frame.
  const killBreath = h('div.hud-killbreath');
  const killPulse = h('div.hud-killpulse', { 'aria-hidden': 'true' }, killBreath);
  const restart = (el, keyframes, ms) => { el.getAnimations().forEach((a) => a.cancel()); el.animate(keyframes, { duration: ms, easing: 'ease-out' }); };

  const deathBy = h('span');
  const deathCount = h('span.num', '0.0');
  const death = h('div.hud-death', { hidden: true, role: 'status' },
    h('h2', deathTitle, deathBy),
    deathSub,
  );

  const boardBody = h('tbody');
  const boardMap = h('span.bh-map');
  const boardCount = h('span.bh-count');
  const boardRank = h('span.bh-rank');
  const boardFoot = h('footer.hud-board-foot');
  const board = h('section.hud-board', { hidden: true, 'aria-label': 'Scoreboard' },
    h('header.hud-board-head', boardMap, boardCount, boardRank),
    h('div.hud-board-scroll',
      h('table',
        h('caption.hud-board-hint', 'Right-click a pilot to see or save their build'),
        h('thead', h('tr',
          h('th.rk', { scope: 'col' }, '#'), h('th', { scope: 'col' }, 'Player'),
          h('th.r', { scope: 'col', title: 'Score this run: the levels of the mechs killed' }, 'Score'),
          h('th.r', { scope: 'col', title: 'Kills' }, 'K'), h('th.r', { scope: 'col', title: 'Deaths' }, 'D'),
          h('th.lv', { scope: 'col', title: 'Mech level' }, 'Lvl'),
          h('th.r', { scope: 'col', title: 'Round trip to the server' }, 'Ping'))),
        boardBody)),
    boardFoot,
  );
  // The board draws its own tooltip: its rows are rebuilt on every roster and ping update, which restarts a native
  // title tooltip's delay so it never appears. This one reads [data-tip] under the pointer, and again after a rebuild.
  const boardTip = h('div.hud-tip', { hidden: true, role: 'tooltip' });

  // ---- bottom left: chat console (scrollback, a hint line for commands, the prompt) ----
  const chatLines = h('ol.hud-chat-lines', { 'aria-live': 'polite' });
  const chatInput = h('input.hud-chat-input', {
    type: 'text', maxlength: String(CHAT_MAX_LEN), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': 'Chat message or /command', enterkeyhint: 'send',
    tabindex: '-1',   // the chat key opens it (focusChat); browser Tab must not
  });
  const chatHint = h('p.hud-chat-hint', { hidden: true });
  // Who a line goes to: this arena (Lobby) or everyone on the site (All, the global chat). Tab or a click switches.
  let channel = 'lobby';
  const chanKey = h('button.hud-chat-chan', { type: 'button', tabindex: '-1', title: 'Who hears you: this arena, or everyone on the site (Tab)',
    onmousedown: (e) => { e.preventDefault(); if (chatOpen()) setChannel(channel === 'all' ? 'lobby' : 'all'); } });
  function setChannel(c) {
    channel = c;
    chanKey.textContent = c === 'all' ? 'All' : 'Lobby';
    chanKey.classList.toggle('is-all', c === 'all');
    chanKey.setAttribute('aria-label', c === 'all' ? 'Talking to everyone on the site' : 'Talking to this arena');
  }
  setChannel('lobby');
  const chat = h('div.hud-chat.is-idle', chatLines, chatHint,
    h('label.hud-chat-row', chanKey, chatInput));

  // ---- bottom centre: slots, hull, energy ----
  const slotsRow = h('div.hud-slots');
  // Low on hull, the bar is damaged too: every heartbeat flashes it and throws sparks off its broken end (hullBeat).
  const hpFlash = h('i.flash'), hpFill = h('i.fill', hpFlash), hpLag = h('i.lag');
  hpFill.style.backgroundColor = `#${HULL_COLOR.toString(16).padStart(6, '0')}`;
  const hpSparks = Array.from({ length: 10 }, () => h('i')), hpGlow = h('span.hud-hp-glow');
  const hpEnd = h('span.hud-hp-sparks', hpSparks);
  const hpNum = h('span.num', '0');
  const enFill = h('i.fill');
  const enNum = h('span.num', '0');
  const hpGauge = h('span.hud-hp-bar', { 'aria-hidden': 'true' }, hpGlow, h('span.track', hpLag, hpFill), hpEnd);
  const hpBar = h('div.hud-bar.hud-hp', { role: 'meter', 'aria-label': 'Hull', 'aria-valuemin': '0' }, hpGauge, hpNum);
  // The tag left of the bar says what the power is doing: running low, or the battery empty and the
  // parts sharing what the reactor makes.
  const enTag = h('span.hud-en-tag', { 'aria-live': 'polite' });
  const enBar = h('div.hud-bar.hud-en', { role: 'meter', 'aria-label': 'Energy', 'aria-valuemin': '0', hidden: true },
    h('span.track', enFill), enNum, enTag);
  // Energy sits above health.
  const status = h('div.hud-status', slotsRow, enBar, hpBar);

  // ---- bottom right: minimap ----
  const minimap = createMinimap();

  // ---- emote wheel (the Emote key, T): the pilot's emotes (setEmotes) round the mouse (ui/emotewheel.js) ----
  let emoteIds = [];
  const wheel = createEmoteWheel({
    onPick: (id) => client?.sendEmote?.(id),
    face: (id) => id === 'emote-rank'
      ? h('span.ewheel-face.is-rank', h('img', { src: rankBadgeURL(client?.players?.get(client?.me?.pid)?.rank ?? null), alt: '' }), h('b', EMOTES[id]))
      : h('span.ewheel-face', h('b', EMOTES[id])),
  });
  function toggleEmotes(on = !wheel.isOpen(), key = null) {
    if (!on) { wheel.close(); return; }
    const m = mousePos();
    wheel.open(emoteIds, m.x, m.y, key);
  }

  clear(root).append(vignette, killPulse, topLeft, feed, banners, announce, death, board, boardTip, chat, status, minimap.el);
  document.body.append(wheel.el);

  // ---- key hints follow the bindings ----
  function idlePlaceholder() {
    if (chat?.classList.contains('in-hangar')) return 'Click here to chat with this game';
    const k = firstKey('chat');
    return k ? `${k} to chat · / for commands` : '/ for commands';
  }
  chatInput.placeholder = idlePlaceholder();
  keybinds.on(() => {
    if (document.activeElement !== chatInput) chatInput.placeholder = idlePlaceholder();
    shown.sig = '';   // rebuild the slot widgets with the new hints
  });

  const openPlaceholder = () => (channel === 'all' ? 'To everyone on the site · Tab for this arena' : 'To this arena · Tab for everyone · / for commands');
  // ---- chat behaviour ----
  // Keys typed into the chat box must never reach the game's input handling.
  let commands = BASE_COMMANDS;   // [{ name, aliases, usage, help }] this player may run
  const history = [];             // lines sent, oldest first
  let histAt = -1;                // where Up / Down stand in `history`; -1 is the line being written
  let draft = '';
  let tab = null;                 // { head, list, i }: the completion Tab is cycling through

  const chatOpen = () => chat.classList.contains('is-open');
  const findCommand = (word) => commands.find((c) => c.name === word || c.aliases.includes(word)) || null;
  function setInput(text) {
    chatInput.value = text;
    chatInput.setSelectionRange(text.length, text.length);
  }
  function scrollChatToEnd() { chatLines.scrollTop = chatLines.scrollHeight; }

  // What Tab may turn the last word into: command names for the first word, player names where the command's
  // usage has a player there. null when the line is not a command.
  function completions(text) {
    if (!text.startsWith('/')) return null;
    const words = text.slice(1).split(' ');
    const stem = words[words.length - 1].toLowerCase();
    const head = text.slice(0, text.length - stem.length);
    if (words.length === 1) {
      let list = commands.map((c) => c.name).filter((n) => n.startsWith(stem)).sort();
      if (!list.length) list = commands.flatMap((c) => c.aliases).filter((n) => n.startsWith(stem)).sort();
      return { head, list };
    }
    const slot = findCommand(words[0].toLowerCase())?.usage.split(' ')[words.length - 2] || '';
    if (!slot.includes('player')) return { head, list: [] };
    const names = [...(client?.players?.values() || [])].map((p) => String(p.name)).filter((n) => !/\s/.test(n) && n.toLowerCase().startsWith(stem));
    return { head, list: [...new Set(names)].sort((a, b) => a.localeCompare(b)) };
  }

  function complete(back) {
    if (!tab) {
      const c = completions(chatInput.value);
      if (!c || !c.list.length) return;
      tab = { ...c, i: back ? c.list.length : -1 };
    }
    const n = tab.list.length;
    tab.i = (tab.i + (back ? -1 : 1) + n) % n;
    setInput(tab.head + tab.list[tab.i] + (n === 1 ? ' ' : ''));
    if (n === 1) tab = null;
    showHint();
  }

  // The line above the prompt while a command is being written: the names that match, then the command's usage.
  function showHint() {
    const text = chatInput.value;
    let out = '';
    if (chatOpen() && text.startsWith('/')) {
      const word = text.slice(1).split(' ')[0].toLowerCase();
      const cmd = findCommand(word);
      const describe = (c) => `/${c.name}${c.usage ? ` ${c.usage}` : ''}${c.help ? `  ${c.help}` : ''}`;
      if (text.includes(' ')) out = cmd ? describe(cmd) : `No command /${word}. Try /help.`;
      else {
        const list = tab ? tab.list : completions(text).list;
        if (list.length === 1 && findCommand(list[0])) out = describe(findCommand(list[0]));
        else if (list.length) out = `${list.slice(0, 14).map((n) => `/${n}`).join('  ')}${list.length > 14 ? '  …' : ''}`;
        else out = cmd ? describe(cmd) : `No command /${word}. Try /help.`;
      }
    }
    chatHint.textContent = out;
    chatHint.hidden = !out;
  }

  function sendLine() {
    const text = chatInput.value.trim().slice(0, CHAT_MAX_LEN);
    if (!text) return;
    if (history[history.length - 1] !== text) history.push(text);
    if (history.length > CHAT_HISTORY) history.shift();
    // The server echoes chat back to everyone; a command is only ever seen by its author, so echo it here.
    if (text.startsWith('/')) addChat({ text, role: 'echo' });
    client?.sendChat(text, channel === 'all' && !text.startsWith('/'));
  }

  for (const type of ['keydown', 'keyup', 'keypress']) {
    chatInput.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type !== 'keydown' || e.isComposing) return;   // (an input method's own Enter picks a word, it does not send)
      if (e.key !== 'Tab' && e.key !== 'Shift') tab = null;
      if (e.key === 'Enter') {
        e.preventDefault();
        sendLine();
        chatInput.value = '';
        chatInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        chatInput.value = '';
        chatInput.blur();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        // A command completes; anything else switches who hears it.
        if (chatInput.value.startsWith('/')) complete(e.shiftKey);
        else { setChannel(channel === 'all' ? 'lobby' : 'all'); chatInput.placeholder = openPlaceholder(); }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!history.length) return;
        if (histAt < 0) { draft = chatInput.value; histAt = history.length; }
        if (histAt > 0) histAt--;
        setInput(history[histAt]);
        showHint();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (histAt < 0) return;
        histAt++;
        if (histAt >= history.length) { histAt = -1; setInput(draft); } else setInput(history[histAt]);
        showHint();
      } else if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault();
        chatLines.scrollTop += (e.key === 'PageUp' ? -0.8 : 0.8) * chatLines.clientHeight;
      }
    });
  }
  chatInput.addEventListener('input', () => { tab = null; histAt = -1; showHint(); });
  chatInput.addEventListener('focus', () => {
    chat.classList.add('is-open');
    wakeChat();
    chatInput.placeholder = openPlaceholder();
    scrollChatToEnd();
    showHint();
  });
  chatInput.addEventListener('blur', () => {
    chat.classList.remove('is-open');
    tab = null; histAt = -1;
    wakeChat();
    chatInput.placeholder = idlePlaceholder();
    showHint();
  });
  // Open, the scrollback takes the wheel and the scrollbar; a press on it must not take focus from the prompt
  // (that would close the console under the pointer).
  chatLines.addEventListener('mousedown', (e) => { if (chatOpen()) e.preventDefault(); });

  function wakeChat() {
    chat.classList.remove('is-idle');
    clearTimeout(chatIdleTimer);
    chatIdleTimer = setTimeout(() => chat.classList.add('is-idle'), CHAT_IDLE_MS);
  }

  function mentions(text, name) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\w])${esc}($|[^\\w])`, 'i').test(text);
  }
  // Roles: player / guest / admin (someone talking), whisper (private, with `to`), system and error (the server
  // answering), echo (a command this player just ran); 'cmds' and 'clear' drive the console and draw nothing.
  function addChat(msg) {
    const { from, text, pid } = msg || {};
    if (msg?.role === 'cmds') {
      if (Array.isArray(msg.list) && msg.list.length) {
        commands = msg.list.filter((c) => c && typeof c.name === 'string').map((c) => ({
          name: c.name, aliases: Array.isArray(c.aliases) ? c.aliases.map(String) : [], usage: String(c.usage || ''), help: String(c.help || ''),
        }));
      }
      return;
    }
    if (msg?.role === 'clear') { clear(chatLines); return; }
    const role = CHAT_ROLES.has(msg?.role) ? msg.role : 'player';
    const p = pid != null ? client?.players?.get(pid) : null;
    const line = h(`li.chat-${role}`);
    const body = String(text ?? '');
    // Lines about this player stand out: what they said, whispers to or from them, and any line naming them
    // (kills, streak calls, joins).
    const myPid = client?.me?.pid;
    const myName = myPid != null ? client?.players?.get(myPid)?.name : '';
    if (role === 'echo') { /* the player's own command: never a mention */ }
    else if (myPid != null && pid === myPid) line.classList.add('is-mine');
    else if ((role === 'whisper' && msg.toPid === myPid) || (myName && mentions(body, myName))) line.classList.add('is-me');
    if (role === 'system' || role === 'error') {
      line.append(body);
    } else if (role === 'echo') {
      line.append(h('span.chat-glyph', { 'aria-hidden': 'true' }, '>'), body);
    } else {
      // Their name in their name style (ui/nametag.js), in their colour.
      const name = styledName(from ?? p?.name ?? 'Unknown', { color: p ? readable(p.color) : null, tag: p?.tag }, 'b');
      if (role === 'admin') line.append(h('span.chat-admin', 'Admin'));
      if (role === 'global') {
        // The global chat: tagged, with the arena its author is in when that is not this one.
        const elsewhere = msg.lobby && msg.lobby.id !== client?.lobbyId ? ` · ${msg.lobby.name}` : '';
        line.append(h('span.chat-tag.chat-all', { title: 'Said to everyone on the site' }, `All${elsewhere}`), name, body);
      } else if (role === 'whisper') {
        const mine = pid != null && pid === client?.me?.pid;
        line.append(h('span.chat-tag', mine ? `to ${msg.to ?? '?'}` : 'whisper'));
        if (!mine) line.append(name);
        line.append(body);
      } else line.append(name, body);
    }
    // Follow new lines unless the reader has scrolled back.
    const follow = !chatOpen() || chatLines.scrollHeight - chatLines.scrollTop - chatLines.clientHeight < 24;
    chatLines.append(line);
    while (chatLines.children.length > CHAT_KEEP) chatLines.firstChild.remove();
    const talk = role === 'player' || role === 'guest' || role === 'admin' || role === 'whisper' || role === 'global' || line.classList.contains('is-me');
    const life = talk ? CHAT_TALK_MS : CHAT_NOTICE_MS;
    setTimeout(() => line.classList.add('is-fading'), life - CHAT_FADE_MS);
    setTimeout(() => line.classList.add('is-old'), life);
    if (follow) scrollChatToEnd();
    wakeChat();
  }

  // ---- kill feed + announcements ----
  // A name in the feed: their swatch, or the sigil of their kill-feed tag (shared/cosmetics.js 'feed') in their colour;
  // the name in their name style.
  const nameTag = (p, cls) => {
    const live = client?.players?.get(p.pid) || p, feed = parseWear(live.wear).feed;
    return h(`span.${cls}`, feed ? sigilSVG(ITEMS[feed].sigil, p.color) : h('i.sw', { style: { background: hex(p.color) } }),
      styledName(p.name, { color: readable(p.color), tag: live.tag }));
  };

  function addKill({ victim, killer, streak = 0 }) {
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
      // What the kill added to the score: their mech's level over ours (the server's sum in game.js _onKill).
      const gain = Math.round((victim.level ?? 1) / Math.max(1, killer.level ?? 1) * 100) / 100;
      confirmKill(victim, gain, streakCall(streak || myStreak));
    }
  }

  // Your kill, said once: the streak as a sentence ('You are on a Rampage!') when there is one (styled by its tier, as the banners are), then who
  // went down and what it added to your score. Top centre, clear of the crosshair; it slams in and fades out
  // quietly. (The announcer's voice calls the streak; its banner is not shown for your own kills: this is it.)
  // With Kill impact on (and no reduced motion), a short pulse round the edge of the screen goes with it.
  function confirmKill(victim, gain, call) {
    const tier = call?.tier ?? 1, ms = CONFIRM_MS + CONFIRM_TIER_MS * tier;
    const el = h(`div.hud-kc.tier-${tier}`, { style: `--life:${ms}ms` },   // (read out by the banners' aria-live)
      call ? h(`p.banner.kc-streak.tier-${tier}`, h('span', streakLine(call, null))) : null,
      h('p.kc-line',
        h('span.kc-x', { 'aria-hidden': 'true' }, '×'),
        h('b.kc-v', { style: { color: readable(victim.color) } }, victim.name),
        h('span.kc-pts.num', { 'aria-label': `${gain} points` }, `+${gain}`)),
    );
    banners.append(el);
    while (banners.children.length > 3) banners.firstChild.remove();
    setTimeout(() => el.remove(), ms);
    if (settings.get('killFx') !== false && !reducedMotion()) {
      restart(killPulse, [{ opacity: 1 }, { opacity: 0.8, offset: 0.25 }, { opacity: 0 }], 320);
      restart(killBreath, [{ opacity: 1 }, { opacity: 0, offset: 0.25 }, { opacity: 0 }], 320);
    }
  }

  // A kill-streak call (announcer.js): louder styling the higher the tier (1..5); `mine` marks your own, which the
  // kill confirm (confirmKill) already shows, so it is not shown twice.
  function banner(text, tier = 1, mine = false) {
    if (mine) return;
    const ms = 2000 + 350 * tier;
    const el = h(`p.banner.tier-${tier}`, { class: mine ? 'is-mine' : null, style: `--life:${ms}ms` }, h('span', text));
    banners.append(el);
    while (banners.children.length > 3) banners.firstChild.remove();
    setTimeout(() => el.remove(), ms);
  }

  function say(text, kind = 'info') {
    const el = h(`p.say-${kind}`, text);
    announce.append(el);
    while (announce.children.length > 2) announce.firstChild.remove();
    setTimeout(() => el.remove(), 2400);
  }

  // ---- scoreboard ----
  // Score: the levels of the mechs a player killed this run.
  const byScore = (a, b) => ((b.score ?? 0) - (a.score ?? 0)) || ((b.kills ?? 0) - (a.kills ?? 0)) || ((a.deaths ?? 0) - (b.deaths ?? 0));
  const COLS = 7;
  // What they fly now, as a build of one level: what the hangar keeps when it is saved.
  const buildOf = (p) => (p.loadout && p.level != null ? { levels: { [p.level]: p.loadout } } : null);
  function saveBuild(p) {
    const res = onSaveBuild?.(p.name, buildOf(p));
    if (res?.text) addChat({ text: res.text, role: 'system' });
  }
  function rowMenu(p, me) {
    const has = !!buildOf(p);
    return [
      has ? { label: buildShown === p.pid ? 'Hide build' : 'View build', run: () => { buildShown = buildShown === p.pid ? null : p.pid; renderBoard(); } } : null,
      has && p.pid !== me && onSaveBuild ? { label: 'Save build', hint: p.level != null ? `lvl ${p.level}` : null, run: () => saveBuild(p) } : null,
      { label: 'Copy pilot name', run: () => copyText(p.name) },
    ];
  }

  function renderBoard() {
    if (!client) return;
    const me = client.me?.pid;
    const rows = [...client.players.values()].sort((a, b) => byScore(a, b) || String(a.name).localeCompare(String(b.name)));
    // Equal scores share a place (1, 2, 2, 4); nobody leads until someone has a kill.
    const ranks = [];
    rows.forEach((p, i) => { ranks[i] = i && !byScore(rows[i - 1], p) ? ranks[i - 1] : i + 1; });
    const anyKills = rows.some((p) => p.kills > 0);

    boardMap.textContent = client.map?.name || 'Arena';
    const bots = rows.filter((p) => p.bot && !p.dummy).length, dummies = rows.filter((p) => p.dummy).length;
    const people = rows.length - dummies;
    boardCount.textContent = `${people} ${people === 1 ? 'player' : 'players'}${bots ? ` · ${bots} ${bots === 1 ? 'bot' : 'bots'}` : ''}${dummies ? ` · ${dummies} ${dummies === 1 ? 'dummy' : 'dummies'}` : ''}`;

    clear(boardBody);
    rows.forEach((p, i) => {
      const rank = anyKills ? ranks[i] : null;
      const ping = p.bot ? null : client.pings?.get(p.pid) ?? (p.pid === me ? client.hud.ping : 0);
      const tags = [
        p.pid === me ? h('span.tag.tag-you', 'you') : null,
        p.dummy ? h('span.tag', 'dummy') : p.bot ? h('span.tag', 'bot') : p.guest ? h('span.tag', 'guest') : null,
        p.role === 'admin' ? h('span.tag.tag-admin', 'admin') : null,
      ];
      const tr = h('tr', {
        class: [p.pid === me ? 'me' : '', p.alive === false ? 'dead' : '', rank && rank <= 3 ? `p${rank}` : '', buildShown === p.pid ? 'open' : ''].join(' ').trim() || null,
      },
        h('td.rk.num', rank ? String(rank) : '–'),
        h('td.pl', h('span.who',
          h('i.sw', { style: { background: hex(p.color) } }),
          rankBadge(p.rank ?? null, { tip: true }),
          h('span.nm', styledName(p.name, { color: readable(p.color), tag: p.tag })),
          tags,
          p.alive === false ? h('span.state', 'down') : null,
          p.streak >= 2 ? h('span.streak', { 'data-tip': `${p.streak} kills without dying` }, `${p.streak}×`) : null,
        )),
        h('td.r.num.k', String(p.score ?? 0)),
        h('td.r.num', String(p.kills ?? 0)),
        h('td.r.num.dim', String(p.deaths ?? 0)),
        h('td.lv', p.level != null ? h('img.lvl', { src: levelBadgeURL(p.level, p.badge, p.color), alt: `Level ${p.level}`, 'data-tip': `Level ${p.level}: the points this mech was built with, and what killing it is worth, divided by the killer's own level` }) : null),
        h('td.r.num.ping', { class: ping > 150 ? 'is-bad' : ping > 80 ? 'is-meh' : null }, p.bot ? '—' : ping > 0 ? String(ping) : '…'),
      );
      contextMenu(tr, () => rowMenu(p, me));
      boardBody.append(tr);
      if (buildShown === p.pid && buildOf(p)) {
        boardBody.append(h('tr.bd-row', h('td', { colSpan: COLS }, h('div.bd-wrap',
          h('span.bd', buildIcons(p.loadout, { title: 'data' })),
          p.pid !== me && onSaveBuild ? h('button.hud-btn.bd-save', { type: 'button', onclick: () => saveBuild(p) }, 'Save build') : null,
        ))));
      }
    });

    const i = rows.findIndex((p) => p.pid === me);
    const mine = rows[i];
    const tied = mine && ranks.some((r, j) => j !== i && r === ranks[i]);
    boardRank.textContent = mine && anyKills ? `You're ${tied ? 'tied ' : ''}${ranks[i] === 1 ? 'first' : `#${ranks[i]}`} of ${rows.length}` : '';
    clear(boardFoot);
    if (mine) {
      const leader = rows[0];
      const behind = anyKills && leader.pid !== me ? Math.round(((leader.score ?? 0) - (mine.score ?? 0)) * 100) / 100 : 0;
      boardFoot.append(...[
        h('span', 'score ', h('b.num', String(mine.score ?? 0))),
        h('span', h('b.num', String(mine.kills ?? 0)), ' kills'),
        h('span', h('b.num', String(mine.deaths ?? 0)), ' deaths'),
        h('span', 'best streak ', h('b.num', String(mine.bestStreak ?? 0))),
        behind > 0 ? h('span.behind', `${behind} behind ${leader.name}`) : null,
      ].filter(Boolean));
    }
    boardFoot.hidden = !mine;
    placeBoardTip();
  }

  let tipAt = null;   // where the pointer last was over the board
  function placeBoardTip() {
    const hit = tipAt && boardOpen ? document.elementFromPoint(tipAt.x, tipAt.y)?.closest?.('[data-tip]') : null;
    if (!hit || !board.contains(hit)) { boardTip.hidden = true; return; }
    if (boardTip.textContent !== hit.dataset.tip) boardTip.textContent = hit.dataset.tip;
    boardTip.hidden = false;
    const r = hit.getBoundingClientRect();
    const w = boardTip.offsetWidth, ht = boardTip.offsetHeight;
    const left = Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2));
    const top = r.bottom + 6 + ht > innerHeight ? r.top - 6 - ht : r.bottom + 6;
    boardTip.style.left = `${Math.round(left)}px`;
    boardTip.style.top = `${Math.round(top)}px`;
  }
  board.addEventListener('pointermove', (e) => { tipAt = { x: e.clientX, y: e.clientY }; placeBoardTip(); });
  board.addEventListener('pointerleave', () => { tipAt = null; boardTip.hidden = true; });

  // setBoard(open, { fresh, force }): fresh, a new press of the scoreboard key (it lets go of a pinned board, so
  // releasing the key shuts it); force, shut even a pinned board (death, the menu, leaving).
  function setBoard(open, { fresh = false, force = false } = {}) {
    if (open && fresh) boardPinned = false;
    if (!open && boardPinned && !force) return;
    if (!open) { boardPinned = false; buildShown = null; }
    if (open === boardOpen) return;
    boardOpen = open;
    board.hidden = !open;
    if (open) renderBoard();
    else { tipAt = null; boardTip.hidden = true; closeContextMenu(); }
  }
  board.addEventListener('contextmenu', () => { if (boardOpen) boardPinned = true; });
  // A pinned board shuts at a press anywhere but on it or its menu.
  addEventListener('pointerdown', (e) => {
    if (boardPinned && boardOpen && !board.contains(e.target) && !e.target.closest?.('.ctx')) setBoard(false, { force: true });
  }, true);

  // ---- per-frame ----
  const hpGhost = ghostBar();
  const shown = { ghost: '', flash: null, hp: -1, maxHp: -1, en: -1, maxEn: -1, showEn: null, tag: null, ping: -1, fps: -1, alive: null, sig: '', respawn: '' };
  let slotEls = [];
  let cueUntil = 0;   // cueKeys(): module keycaps built before this (performance.now()) flash the accent

  // A slot: [key hint] NAME [power: "Spin 100%", the level it runs at], a cooldown sweep on the key and a thin live
  // draw line along the bottom (energy/s being drawn this tick, against the most the part can draw).
  function buildSlots(slots) {
    clear(slotsRow);
    slotEls = slots.map((s) => {
      const sweep = h('i.sweep');
      const charge = h('i.charge');
      // A ball gun: a notch where its charge starts to throw (the bar turns from cold to hot past it).
      const armMark = s.arm ? h('i.arm', { style: `left: ${s.arm * 100}%` }) : null;
      const draw = h('i.draw');
      const hint = slotHint(s);
      const pwVal = h('span.pw-v');
      const key = (id) => firstKey(id) || 'unbound';
      const pw = s.power ? h('span.pw', { title: `${s.power.label}: runs at this share of its rating. It follows your charge.` },
        h('span.pw-l', s.power.label), pwVal) : null;
      // Guns: rounds left in the magazine, "RELOAD" (and the bar filling) while a new one goes in.
      const ammo = s.ammo ? h('span.ammo.num', { title: `Reload: ${firstKey('reload') || 'unbound'}` }) : null;
      // An active: the seconds until it is ready again (nothing once it is).
      const cdn = s.timed ? h('span.cdn.num') : null;
      const el = h('div.hud-slot', { 'data-slot': s.slot, class: s.power ? 'has-power' : null },
        hint ? h('span.key', sweep, h('span', hint)) : null,
        // The body's chip is about its power; its name would only repeat the hangar.
        s.slot === 'body' && s.power ? null : h('span.nm', s.name || s.id || ''),
        pw, ammo, cdn,
        charge, armMark, draw,
      );
      if (hint && s.slot.startsWith('module') && performance.now() < cueUntil) el.classList.add('is-rekeyed');
      slotsRow.append(el);
      return { el, sweep, charge, draw, pwVal, ammo, cdn, cd: -1, ch: -1, pv: '', dr: -1, am: '', act: null, cdt: '' };
    });
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const hud = client?.hud;
    if (!hud) return;
    if (perfRec.on) { const t0 = performance.now(); try { draw(hud, now); } finally { perfRec.add('hud', performance.now() - t0); } return; }
    draw(hud, now);
  }

  function draw(hud, now) {
    minimap.draw(client, now);

    const hp = Math.max(0, Math.ceil(hud.hp || 0)), maxHp = Math.max(1, Math.round(hud.maxHp || 1));
    if (hp !== shown.hp || maxHp !== shown.maxHp) {
      const frac = Math.min(1, hp / maxHp);
      hpFill.style.transform = `scaleX(${frac})`;   // your own bar is straight
      hpEnd.style.left = `${frac * 100}%`;
      hpNum.textContent = String(hp);
      // The fill keeps its colour; the border warns (hud.css): yellow from half, red and pulsing when low.
      hpBar.classList.toggle('is-warn', frac <= HULL_WARN && frac > HULL_LOW);
      hpBar.classList.toggle('is-low', hp > 0 && frac <= HULL_LOW);
      hpBar.setAttribute('aria-valuenow', hp);
      hpBar.setAttribute('aria-valuemax', maxHp);
      shown.hp = hp; shown.maxHp = maxHp;
    }
    // What was just lost stays behind the bar for a moment (white, then red), then drains away (ghostbar.js).
    {
      const g = hpGhost.update(Math.min(1, (hud.hp || 0) / maxHp), now);
      const gs = g.ghost.toFixed(4), fl = g.flash > 0;
      if (gs !== shown.ghost) { hpLag.style.transform = `scaleX(${gs})`; shown.ghost = gs; }
      if (fl !== shown.flash) { hpBar.classList.toggle('is-hit', fl); shown.flash = fl; }
    }
    const showEn = !!hud.showEnergy;
    if (showEn !== shown.showEn) { enBar.hidden = !showEn; shown.showEn = showEn; }
    const [tag, tagCls] = showEn && hud.alive ? powerTag(hud) : ['', ''];
    if (tag !== shown.tag) {
      enTag.textContent = tag;
      enTag.className = `hud-en-tag ${tagCls}`.trim();
      enBar.classList.toggle('is-starved', tagCls === 'is-bad');
      enBar.setAttribute('aria-label', tagCls === 'is-bad' ? 'Energy, empty: powered parts share the reactor' : 'Energy');
      shown.tag = tag;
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
    const slots = Array.isArray(hud.slots) ? [...hud.slots].sort((a, b) => slotRank(a) - slotRank(b)) : [];
    const sig = slots.map((s) => `${s.slot}:${s.id}:${s.name}:${s.power ? s.power.label : ''}:${s.ammo ? 'a' : ''}`).join('|');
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
        w.el.classList.toggle('is-over', s.power.throttle > 1.001);
      }
      let reloading = 0;
      if (s.ammo && w.ammo) {
        reloading = s.ammo.reload > 0 ? s.ammo.reload : 0;
        const am = reloading ? 'RELOAD' : `${s.ammo.n}/${s.ammo.max}`;
        if (am !== w.am) {
          w.ammo.textContent = am; w.am = am;
          w.el.classList.toggle('is-reloading', !!reloading);
          w.el.classList.toggle('is-low-ammo', !reloading && s.ammo.n <= Math.max(1, s.ammo.max * 0.25));
        }
      }
      const act = !!s.active;
      if (act !== w.act) { w.el.classList.toggle('is-active', act); w.act = act; }
      const cd = Math.round(Math.min(1, Math.max(0, s.cooldown || 0)) * 200) / 200;
      const ch = Math.round(Math.min(1, Math.max(0, reloading || s.charge || 0)) * 100) / 100;
      if (cd !== w.cd) {
        w.sweep.style.setProperty('--cd', `${cd * 360}deg`);
        w.el.classList.toggle('is-cooling', cd > 0);
        w.cd = cd;
      }
      if (w.cdn) {
        const left = s.cdLeft || 0, txt = left > 0 ? String(Math.ceil(left)) : '';
        if (txt !== w.cdt) {
          // Ready again: the chip lights up for a moment.
          if (!txt && w.cdt) { w.el.classList.remove('is-ready'); void w.el.offsetWidth; w.el.classList.add('is-ready'); }
          w.cdn.textContent = txt; w.cdt = txt;
        }
      }
      if (ch !== w.ch) {
        w.charge.style.transform = `scaleX(${ch})`;
        w.el.classList.toggle('is-charged', ch >= 1 && !s.ammo);
        if (s.arm) { w.el.classList.toggle('is-armed', ch >= s.arm); w.el.classList.toggle('is-cold', ch > 0 && ch < s.arm); }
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
      if (hud.dbg && hud.dbg !== shown.dbg) { dbg.textContent = hud.dbg; shown.dbg = hud.dbg; }
    }
  }

  // ---- client events ----
  function on(type, fn) { client.on(type, fn); bound.push([type, fn]); }

  function attach(next) {
    detach();
    client = next;
    myStreak = 0;
    root.hidden = false;
    on('players', () => { renderRun(); if (boardOpen) renderBoard(); });
    on('pings', () => { if (boardOpen) renderBoard(); });
    on('chat', addChat);
    commands = BASE_COMMANDS;
    client.sendChat?.('/commands');   // hidden: the answer (role 'cmds') feeds Tab completion and the usage hints
    on('kill', (ev) => { addKill(ev); if (boardOpen) renderBoard(); });
    on('dealt', ({ amount = 0 } = {}) => {
      if (!sandbox) return;
      const now = performance.now();
      if (now - lastHitAt > BURST_GAP) burst = 0;
      hits.push([now, amount]); burst += amount; lastHitAt = now;
      hitNum.textContent = amount >= 10 ? String(Math.round(amount)) : amount.toFixed(1);
      renderMeter();
    });
    on('spawn', () => { death.hidden = true; });
    on('death', ({ killer } = {}) => {
      myStreak = 0;
      clear(deathBy);
      // The level of the mech just lost says whether the run goes on: the last level's death ends it.
      const range = runRange(), level = mine()?.level, words = range && level != null ? deathWords(range, level) : null;
      deathTitle.textContent = words?.over ? 'Run over' : 'Destroyed';
      deathSub.textContent = sandbox ? 'Back in a moment: nothing lost' : words?.text ?? 'Back to the hangar';
      death.classList.toggle('is-over', !!words?.over);
      if (killer && killer.pid !== client.me?.pid) deathBy.append(words?.over ? ' destroyed by ' : ' by ', h('b', { style: { color: readable(killer.color) } }, killer.name));
      shown.respawn = '';
      death.hidden = false;
      setBoard(false, { force: true });
    });
    on('hurt', ({ amount = 0 } = {}) => {
      restart(vignette, [{ opacity: Math.min(1, 0.35 + amount / 45) }, { opacity: 0 }], 450);
    });
    raf = requestAnimationFrame(frame);
  }

  function detach() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (client) for (const [type, fn] of bound) client.off(type, fn);
    bound.length = 0;
    client = null;
    clear(feed); clear(chatLines); clear(announce); clear(banners); clear(slotsRow);
    killPulse.classList.remove('is-on');
    minimap.reset();
    slotEls = [];
    hpGhost.reset();
    Object.assign(shown, { ghost: '', flash: null, hp: -1, maxHp: -1, en: -1, maxEn: -1, showEn: null, brown: null, ping: -1, fps: -1, alive: null, sig: '', respawn: '' });
    death.hidden = true;
    setBoard(false, { force: true });
    chatInput.value = '';
    if (chat.parentNode !== root) { chat.classList.remove('in-hangar'); root.append(chat); }
    setSandbox(false);
    root.hidden = true;
  }

  function setSandbox(on) {
    sandbox = !!on;
    training.hidden = !sandbox;
    runSig = ''; finalSaid = false;
    renderRun();
    hits = []; burst = 0; lastHitAt = 0;
    dpsNum.textContent = burstNum.textContent = hitNum.textContent = '0';
    clearInterval(meterTimer);
    meterTimer = sandbox ? setInterval(renderMeter, 250) : 0;
  }

  // One beat of the low-hull warning, with the heartbeat's two thumps (main.js times it): the bar flashes white, the red
  // glow round it swells, the number kicks, and sparks jump off the end of what is left. k: 0 just low .. 1 nearly gone.
  function hullBeat(k) {
    if (root.hidden || reducedMotion()) return;   // the steady red glow stays (hud.css)
    const amp = 0.7 + 0.3 * k, jolt = 1 + 2 * k;
    // The thumps are 170 ms apart, as they are in the sound.
    hpFlash.animate([{ opacity: amp }, { opacity: 0.15, offset: 0.38 }, { opacity: amp * 0.75, offset: 0.42 }, { opacity: 0 }], 420);
    hpGlow.animate([{ opacity: 1 }, { opacity: 0.6, offset: 0.28 }, { opacity: 1, offset: 0.32 }, { opacity: 0.35 }], 540);
    hpGauge.animate([{ transform: `translate(${-jolt}px, ${jolt / 2}px)` }, { transform: `translate(${jolt}px, 0)`, offset: 0.3 }, { transform: `translate(${-jolt / 2}px, 0)`, offset: 0.6 }, { transform: 'none' }], 180);
    hpNum.animate([{ transform: 'scale(1)' }, { transform: `scale(${1.25 + 0.2 * k})`, offset: 0.2 }, { transform: 'scale(1)' }], 400);
    const n = Math.round(5 + 5 * k);
    for (let i = 0; i < n; i++) {
      const x = -14 + Math.random() * 62, up = 12 + Math.random() * 22, turn = Math.atan2(-up, x) * 180 / Math.PI;
      hpSparks[i].animate([
        { opacity: 1, transform: `translate(0, 0) rotate(${turn}deg)`, easing: 'ease-out' },
        { opacity: 1, transform: `translate(${x * 0.6}px, ${-up}px) rotate(${turn * 0.3}deg)`, offset: 0.5, easing: 'ease-in' },
        { opacity: 0, transform: `translate(${x}px, ${12 - up * 0.3}px) rotate(${x < 0 ? -240 : 60}deg)` },
      ], { duration: 380 + Math.random() * 320, delay: i % 2 ? 170 : 0 });
    }
  }

  return {
    attach, detach, say, banner, hullBeat,
    setShowFps(on) { readout.hidden = !on; shown.ping = shown.fps = -1; },
    // A sandbox lobby: the damage meter shows (and a death has no "back to the hangar" line).
    setSandbox,
    setBoard,
    get boardOpen() { return boardOpen; },
    get chatFocused() { return document.activeElement === chatInput; },
    // The cycle key moved the modules to other action keys: the module slots are rebuilt with their new keycaps, which
    // take the accent for a moment (hud.css .is-rekeyed).
    cueKeys() { cueUntil = performance.now() + 400; shown.sig = ''; },
    // focusChat('/') opens the console with a command started (unless something is already being written).
    focusChat(prefill = '') {
      if (prefill && !chatInput.value) setInput(prefill);
      chatInput.focus();
      showHint();
    },
    closeChat() { chatInput.blur(); },
    // The console lent to another screen (the hangar between lives: main.js), where a click on the prompt opens it;
    // null brings it back to the HUD.
    mountChat(parent = null) {
      const away = !!parent && parent !== root;
      if (away ? chat.parentNode === parent : chat.parentNode === root) return;
      chatInput.blur();
      chat.classList.toggle('in-hangar', away);
      (away ? parent : root).append(chat);
      chatInput.placeholder = idlePlaceholder();
      // In the hangar the last few lines stay up (there is time to read them); back in the arena they are old news.
      for (const li of chatLines.children) { li.classList.toggle('is-old', !away); li.classList.remove('is-fading'); }
      wakeChat();
    },
    system(text) { addChat({ text, role: 'system' }); },
    // The emotes the pilot owns (shared/cosmetics.js EMOTES ids), and the picker.
    setEmotes(ids) { emoteIds = [...(ids || [])]; },
    toggleEmotes,
    emotesOpen: () => wheel.isOpen(),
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
