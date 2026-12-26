// The Chat page: one global room, laid out as Empires' chat tab (EmpVC2 views/tabs/chat.html): a toolbar with the
// channel and topic, the log as a three-column grid (author, message, time) with day dividers and runs of one
// sender's messages, the commands strip, hints, and the composer with its Send key glued on.
// A line "// build <name>" posts one of your saved builds (the Hangar's) as a card anyone can copy.
//
//   createChatPage({ api, getUser, getBuilds, onProfile, onCopy, onJoin, docked }) -> { el, setActive(on), refresh() }
//     getBuilds()           the pilot's builds document (shared/builds.js)
//     onCopy(name, plan)    copy a posted build -> { ok, text }
//     onJoin(lobbyId)       Join beside someone playing: queue for their lobby
//     docked                the narrow version beside the lobbies on the Play page
// Presence: the poll's `online` (src/chat.js) is who is on the site and where. The toolbar counts them and opens the
// list; beside an author's name, the arena they are in now (a key that joins it) or a dot when they are on the site.
// Admins get a Clear key (and "/clearchat" in the composer): the server keeps one 'clear' line, and a poll that brings
// one empties the log down to it, on every open page.
import { h, clear, arrange } from './dom.js';
import { sound } from '../sound.js';

const POLL_MS = 3000;
const MAX_LEN = 500;
const RUN_MS = 5 * 60000;
const GAP_MS = 10 * 60000;
const BUILD_LINE = /^\/\/\s*build\s+(.+)$/i;
const buildLine = (line) => { const m = BUILD_LINE.exec(line.trim()); return m ? m[1].trim() : null; };

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function dayName(t) {
  const d = new Date(t), today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday'
    : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

export function createChatPage({ api, getUser, getBuilds, onProfile, onCopy, onJoin, docked = false } = {}) {
  const log = h('div.chat-messages', { role: 'log', 'aria-live': 'polite', 'aria-label': 'Chat messages' },
    h('p.chat-empty', 'Loading…'));
  const commands = h('div.chat-commands', { hidden: true, id: 'chatCommands' },
    h('span', h('code', '// build name'), ' one of your saved builds, as a card anyone can copy'),
    h('span', 'One per line (Shift+Enter)'));
  const hints = h('div.chat-hints', { hidden: true });
  const input = h('textarea', { rows: 1, maxlength: String(MAX_LEN), placeholder: 'Message everyone · // build for your builds', 'aria-label': 'Message', 'aria-describedby': 'chatCommands' });
  const form = h('form.chat-form', input, h('button.btn.btn-hot', { type: 'submit' }, 'Send'));
  const count = h('p.chat-count', { hidden: true, 'aria-live': 'polite' });
  const pill = h('button.chat-new', { type: 'button', hidden: true, onclick: () => { log.scrollTop = log.scrollHeight; setBelow(0); } });
  const room = h('div.chat-room', log, pill, commands, hints, form, count);
  const whoCount = h('span.chat-who-count', '…');
  const whoList = h('ul.chat-who-list');
  const isAdmin = () => getUser?.()?.role === 'admin';
  const clearKey = h('button.btn.btn-sm.chat-clear', { type: 'button', hidden: true, title: 'Wipe the chat for everyone (admins)',
    onclick: () => clearAll() }, 'Clear chat');
  const who = h('details.chat-who', h('summary', h('i.chat-dot', { 'aria-hidden': 'true' }), whoCount), whoList);
  const toolbar = h('div.chat-toolbar',
    h('div.chat-modes', { role: 'group', 'aria-label': 'Chat channel' }, h('button.btn.btn-sm.on', { type: 'button', 'aria-pressed': 'true' }, 'Everyone')),
    who,
    clearKey,
    h('p.chat-topic', docked ? 'Also heard in every arena' : 'Everyone on Combantics, in every arena too · be kind'));
  const el = h(`div.chat-panel${docked ? '.is-docked' : ''}`, toolbar, room);

  let messages = [];
  let latest = 0;
  let me = null;
  let active = false;
  let timer = 0;
  let below = 0;
  let busy = false;
  let online = null;           // { count, playing, people } from the last poll
  let whereKey = '';           // what the log's presence chips were drawn from
  const rows = new Map();      // message id -> its drawn nodes, kept from poll to poll (render)
  const whoRows = new Map();   // sid -> their line in the who list, the same
  const placeOf = (p) => (!p ? '' : p.lobby ? `${p.lobby.id}:${p.lobby.name}` : 'site');   // where someone is, to compare
  const whereOf = (sid) => online?.people.find((p) => p.sid === sid) || null;

  // The arena someone is in, as a key that queues for it; or a dot when they are on the site but not playing.
  function whereChip(person, short = false) {
    if (!person) return null;
    if (!person.lobby) return h('span.chat-here', { title: 'On the site now' }, h('i.chat-dot', { 'aria-hidden': 'true' }), short ? null : 'online');
    return h('button.chat-where', { type: 'button', title: `Playing in ${person.lobby.name}: join them`,
      onclick: (e) => { e.stopPropagation(); sound.play('click'); onJoin?.(person.lobby.id); } },
    h('i.chat-dot.is-playing', { 'aria-hidden': 'true' }), person.lobby.name, h('b', 'Join'));
  }
  function renderWho() {
    if (!online) return;
    whoCount.textContent = `${online.count} online${online.playing ? ` · ${online.playing} playing` : ''}`;
    const lines = online.people.map((p) => {
      const sig = `${p.name}|${placeOf(p)}|${p.sid === me}`;
      let row = whoRows.get(p.sid);
      if (row?.sig !== sig) {
        row = { sig, el: h('li',
          h('button.chat-who-name', { type: 'button', disabled: p.guest, onclick: () => onProfile?.({ name: p.name }) }, p.name, p.sid === me ? h('span.chat-role', 'You') : null),
          p.sid === me ? null : whereChip(p)) };
        whoRows.set(p.sid, row);
      }
      return row.el;
    });
    const here = new Set(online.people.map((p) => p.sid));
    for (const sid of whoRows.keys()) if (!here.has(sid)) whoRows.delete(sid);
    if (online.count > online.people.length) lines.push(h('li.muted', `and ${online.count - online.people.length} more`));
    arrange(whoList, lines);
  }
  // The open list shuts with Escape or a press anywhere else, as the site's popovers do.
  const whoAway = (e) => { if (!who.contains(e.target)) who.open = false; };
  who.addEventListener('toggle', () => { if (who.open) addEventListener('pointerdown', whoAway, true); else removeEventListener('pointerdown', whoAway, true); });
  who.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !who.open) return;
    e.preventDefault(); e.stopPropagation();
    who.open = false;
    who.firstChild.focus();
  });

  function setBelow(n) { below = n; pill.hidden = !n; pill.textContent = n ? `${n} new` : ''; }
  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.addEventListener('scroll', () => { if (below && atBottom()) setBelow(0); }, { passive: true });

  // ---- the log ----
  function buildCard(ref, author) {
    const levels = Object.keys(ref.plan?.levels || {}).map(Number).sort((a, b) => a - b);
    const status = h('small');
    const copy = h('button.btn.btn-sm', { type: 'button', onclick: async () => {
      sound.play('click');
      const r = await onCopy?.(author, ref.plan);
      status.textContent = r?.text || '';
      status.className = r?.ok ? 'ok' : 'bad';
    } }, 'Copy build');
    return h('div.chat-reference.chat-build-reference',
      h('span.muted', 'Build'), h('b', ref.name),
      h('strong', levels.length ? (levels.length > 1 ? `Levels ${levels[0]}–${levels.at(-1)}` : `Level ${levels[0]}`) : ''),
      copy, status);
  }
  function body(m) {
    const out = [];
    m.text.split('\n').forEach((line, i) => {
      const ref = m.builds?.[i];
      if (ref) { out.push(buildCard(ref, m.name)); return; }
      if (out.length && !(out.at(-1) instanceof Node && out.at(-1).classList?.contains('chat-reference'))) out.push('\n');
      out.push(line);
    });
    return out;
  }
  // A message is drawn once and kept: a poll adds what is new and changes the presence beside a name, so what is being
  // read, selected or focused stays put (and a screen reader is not read the whole log again).
  function render() {
    const keep = atBottom();
    const all = [], shown = new Set(messages.map((m) => m.id));
    for (const id of rows.keys()) if (!shown.has(id)) rows.delete(id);
    messages.forEach((m, i) => {
      const prev = messages[i - 1];
      const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
      const gap = prev ? m.at - prev.at : Infinity;
      const stamped = newDay || gap >= GAP_MS;
      const cont = !newDay && prev?.sid === m.sid && gap < RUN_MS;
      const mine = m.sid === me;
      const sig = `${newDay ? dayName(m.at) : ''}|${stamped}|${cont}|${mine}`;
      let row = rows.get(m.id);
      if (row?.sig !== sig) { row = draw(m, { newDay, stamped, cont, mine }); row.sig = sig; rows.set(m.id, row); }
      if (row.author && !mine) {
        const person = whereOf(m.sid), at = placeOf(person);
        if (at !== row.at) {
          row.at = at;
          row.chip?.remove();
          row.chip = whereChip(person, true);
          if (row.chip) row.author.append(row.chip);
        }
      }
      all.push(...row.nodes);
    });
    arrange(log, all.length ? all : [h('p.chat-empty', 'No messages yet. Say hello.')]);
    if (keep) log.scrollTop = log.scrollHeight;
  }
  // One message's nodes, with the day or the time over it. author: where its presence goes (the first of a run only).
  function draw(m, { newDay, stamped, cont, mine }) {
    if (m.role === 'clear') return { nodes: [h('p.chat-notice', { role: 'status' }, m.text)] };
    const nodes = [];
    if (newDay) nodes.push(h('div.chat-day', { role: 'separator' }, h('span', dayName(m.at))));
    if (stamped) nodes.push(h('div.chat-break', { 'aria-hidden': 'true' }, clock(m.at)));
    const author = h('div.chat-author', cont ? null : h('button.chat-name', { type: 'button', class: m.role === 'guest' ? 'is-guest' : null,
      onclick: () => onProfile?.({ name: m.name }), disabled: m.role === 'guest' }, m.name,
      m.role === 'admin' ? h('span.chat-role', 'Admin') : m.role === 'guest' ? h('span.chat-role', 'Guest') : null));
    nodes.push(h(`article.chat-message${mine ? '.mine' : ''}${cont ? '.cont' : ''}${stamped ? '.stamped' : ''}`,
      author,
      h('div.chat-body.selectable', body(m)),
      h('div.chat-side', h('time', { datetime: new Date(m.at).toISOString(), title: new Date(m.at).toLocaleString() }, clock(m.at)))));
    return { nodes, author: cont ? null : author, at: '' };
  }

  async function poll() {
    clearTimeout(timer);
    // Left for the hangar or a match (which do not call setActive): stop until the page shows again.
    if (active && !el.offsetParent && messages.length) active = false;
    if (!active) return;
    clearKey.hidden = !isAdmin();
    try {
      const res = await api.chat(latest);
      me = res.me;
      if (res.online) { online = res.online; renderWho(); }
      const key = online ? online.people.map((p) => `${p.sid}:${p.lobby?.id ?? ''}`).join() : '';
      const fresh = res.messages.filter((m) => m.id > latest);
      if (!fresh.length && key !== whereKey && messages.length) { whereKey = key; render(); }
      whereKey = key;
      if (fresh.length) {
        const wasBottom = atBottom();
        messages = [...messages, ...fresh].slice(-200);
        const wiped = messages.findLastIndex((m) => m.role === 'clear');   // an admin cleared the chat: only what follows
        if (wiped > 0) messages = messages.slice(wiped);
        latest = fresh.at(-1).id;
        render();
        if (!wasBottom && latest) setBelow(below + fresh.filter((m) => m.sid !== me).length);
      } else if (!messages.length) render();
    } catch (err) {
      // The next poll tries again; until one gets through, the count of who is on says so (it is no longer known), and an
      // empty log says why instead of staying blank.
      whoCount.textContent = 'Reconnecting…';
      if (!messages.length) clear(log).append(h('p.chat-empty', err?.message || 'Could not reach the chat. Trying again…'));
    }
    if (active) timer = setTimeout(poll, document.hidden ? POLL_MS * 4 : POLL_MS);
  }

  async function clearAll() {
    if (!isAdmin() || busy) return;
    if (!window.confirm('Clear the chat for everyone? The history is deleted for good.')) return;
    busy = true;
    try { await api.clearChat(); sound.play('click'); await poll(); }
    catch (err) { count.hidden = false; count.textContent = err.message; }
    finally { busy = false; }
  }

  // ---- the composer ----
  const savedBuilds = () => getBuilds?.()?.builds || [];
  function showHelp() {
    const text = input.value;
    commands.hidden = !text.startsWith('/');
    // On a "// build" line: the pilot's builds that match what is typed, to pick with a click or Tab.
    const line = text.slice(text.lastIndexOf('\n', input.selectionStart - 1) + 1, input.selectionStart);
    const m = /^\/\/\s*build\s*(.*)$/i.exec(line);
    clear(hints);
    if (m) {
      const q = m[1].toLowerCase();
      for (const b of savedBuilds().filter((b) => b.name.toLowerCase().startsWith(q))) {
        hints.append(h('button', { type: 'button', onclick: () => pickHint(b.name) }, b.name, ' ', h('code', `${Object.keys(b.levels).length} level(s)`)));
      }
      if (!hints.childElementCount) hints.append(h('span.muted', savedBuilds().length ? 'No saved build by that name.' : 'No saved builds yet: make one in the Hangar.'));
    }
    hints.hidden = !m;
    const left = MAX_LEN - text.length;
    count.hidden = left > 100;
    count.textContent = `${left} left`;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 160)}px`;
  }
  function pickHint(name) {
    const at = input.selectionStart;
    const start = input.value.lastIndexOf('\n', at - 1) + 1;
    let end = input.value.indexOf('\n', at); if (end < 0) end = input.value.length;
    const line = `// build ${name}`;
    input.value = input.value.slice(0, start) + line + input.value.slice(end);
    input.setSelectionRange(start + line.length, start + line.length);
    input.focus();
    showHelp();
  }
  input.addEventListener('input', showHelp);
  input.addEventListener('click', showHelp);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    else if (e.key === 'Tab' && !hints.hidden) { const b = hints.querySelector('button'); if (b) { e.preventDefault(); b.click(); } }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    if (/^\/(clearchat|wipechat)$/i.test(text) && isAdmin()) { input.value = ''; showHelp(); clearAll(); return; }
    const builds = {};
    const missing = [];
    text.split('\n').forEach((line, i) => {
      const name = buildLine(line);
      if (name == null) return;
      const b = savedBuilds().find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (b) builds[i] = { name: b.name, plan: { levels: b.levels } }; else missing.push(name);
    });
    if (missing.length) { count.hidden = false; count.textContent = `No saved build called “${missing[0]}”.`; return; }
    busy = true;
    try {
      await api.sendChat(text, builds);
      input.value = '';
      showHelp();
      sound.play('click');
      log.scrollTop = log.scrollHeight;
      await poll();
    } catch (err) { count.hidden = false; count.textContent = err.message; }
    finally { busy = false; }
  });

  return {
    el,
    setActive(on) {
      if (on === active) return;
      active = on;
      if (on) { poll(); requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; }); } else clearTimeout(timer);
    },
    refresh: poll,
  };
}
