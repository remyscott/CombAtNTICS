// The admin's lobby controls on the Play page (ui/lobby.js): the settings of a lobby inside its details, and under the
// list how many bots there are server-wide and a New lobby key. Only the owner account sees them (the session's `owner`, src/accounts.js), and the server
// checks again (src/app.js /api/admin/lobbies). Changes are kept by the server and last through restarts.
//
//   createAdmin({ onChange }) -> { el, setOwner(on), mount(slot, id) }
//     el             the bots setting, and the New lobby key and its form (under the list)
//     setOwner(on)   show the controls or not
//     mount(slot,id) the settings form of lobby `id` into `slot` (left alone while it is already there)
//     onChange()     a lobby was saved, made or removed: the page fetches the list again
// Styles: css/lobby.css (.la-*).
import { h } from './dom.js';
import { sound } from '../sound.js';

async function call(method, path = '', body) {
  const res = await fetch(`/api/admin/lobbies${path}`, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `The server said ${res.status}`);
  return json;
}

const NUMBERS = [
  ['capacity', 'Most players', 'Bots not counted', 1, 64],
  ['bots', 'Bots fill to', 'Players plus bots', 0, 64],
  ['startPoints', 'First level', null, 1, 30],
  ['maxPoints', 'Last level', null, 1, 30],
  ['leaveFree', 'Free to leave after', 'Levels played; 0 = always', 0, 30],
];

export function createAdmin({ onChange }) {
  let meta = null;   // { lobbies, maps, ranks } from the server
  let owner = false;
  const load = async () => (meta = await call('GET'));

  // A lobby's settings as a form. entry: the lobby as the server keeps it (null: a new one).
  function form(entry, { onDone } = {}) {
    const isNew = !entry;
    const e = entry || { name: '', map: meta.maps[0]?.id, bots: 7, capacity: 8, startPoints: meta.defaults?.startPoints ?? 1, maxPoints: meta.defaults?.maxPoints ?? 14, leaveFree: 4, ranked: true, minRank: null, blurb: '' };
    const field = (label, hint, input) => h('label.field.la-field', h('span.lbl', label, hint ? h('span.hint', hint) : null), input);
    const idIn = h('input.input', { name: 'id', required: true, pattern: '[a-z0-9][a-z0-9_\\-]{0,31}', placeholder: 'flux-league', autocomplete: 'off' });
    const nameIn = h('input.input', { name: 'name', value: e.name || '', maxLength: 40, placeholder: 'Flux League' });
    const mapIn = h('select.input', { name: 'map' }, ...meta.maps.map((m) => h('option', { value: m.id, selected: m.id === e.map }, m.name)));
    const rankIn = h('select.input', { name: 'minRank' },
      h('option', { value: '', selected: !e.minRank }, 'Anyone'),
      ...meta.ranks.filter((r) => r.min > 0).map((r) => h('option', { value: r.tier, selected: r.tier === e.minRank }, `${r.name} and up`)));
    const nums = NUMBERS.map(([key, label, hint, min, max]) => {
      const input = h('input.input', { name: key, type: 'number', min, max, step: 1, value: String(e[key] ?? ''), required: true });
      return { key, input, el: field(label, hint, input) };
    });
    // A map that drifts (the Drift): how tall its world is, how fast it moves, and which strip it travels. Shown only for such a map.
    const heightIn = h('select.input', { name: 'driftHeight' }, ...[3, 4, 5, 6].map((n) => h('option', { value: String(n), selected: n === (e.drift?.height ?? 4) }, `${n} squares, ${n * 21} m`)));
    const seedIn = h('input.input', { name: 'driftSeed', type: 'number', min: 0, max: 999999999, step: 1, value: e.drift?.seed != null ? String(e.drift.seed) : '', placeholder: 'The shared world' });
    const speedIn = h('input.input', { name: 'driftSpeed', type: 'number', min: 0.25, max: 5, step: 0.25, value: String(e.drift?.speed ?? 1), required: true });
    const speedEl = field('Drift speed', '1 = a square in 3 min', speedIn);
    const heightEl = field('World height', 'Changing it restarts the lobby', heightIn), seedEl = field('World seed', 'Blank: the shared world', seedIn);
    const drifts = () => !!meta.maps.find((m) => m.id === mapIn.value)?.drift;
    const showDrift = () => { heightEl.hidden = speedEl.hidden = seedEl.hidden = speedIn.disabled = !drifts(); };
    mapIn.addEventListener('change', showDrift);
    showDrift();
    const rankedIn = h('input', { type: 'checkbox', name: 'ranked', checked: e.ranked !== false });
    const blurbIn = h('input.input', { name: 'blurb', value: e.blurb || '', maxLength: 160, placeholder: 'A line about it for its card' });
    const msg = h('p.la-msg', { role: 'status' });
    const save = h('button.btn.btn-hot.btn-sm', { type: 'submit' }, isNew ? 'Make lobby' : 'Save');
    const cancel = h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => onDone?.() }, 'Cancel');
    const remove = isNew || entry.default ? null : h('button.btn.btn-danger.btn-sm', { type: 'button', onclick: () => armRemove() }, 'Remove lobby');
    const f = h('form.la-form', { novalidate: false, onsubmit: (ev) => { ev.preventDefault(); submit(); } },
      h('div.la-grid',
        isNew ? field('Id', 'a to z 0 to 9 _ -', idIn) : null,
        field('Name', null, nameIn),
        field('Map', null, mapIn),
        field('Who may join', 'By rating', rankIn),
        ...nums.map((n) => n.el),
        heightEl, speedEl, seedEl,
        field('Blurb', null, blurbIn),
        h('label.la-check', rankedIn, h('span', 'Runs here move ratings'))),
      h('div.la-keys', save, isNew ? cancel : null, remove), msg);

    let armed = 0;
    const disarm = () => { armed = 0; remove.classList.remove('is-armed'); remove.textContent = 'Remove lobby'; };
    function armRemove() {
      if (!armed) {
        remove.classList.add('is-armed'); remove.textContent = 'Click again to remove';
        armed = setTimeout(disarm, 3000);
        return;
      }
      clearTimeout(armed);
      disarm();
      run(() => call('DELETE', `/${encodeURIComponent(entry.id)}`), 'Removed');
    }
    function values() {
      const v = { name: nameIn.value.trim(), map: mapIn.value, minRank: rankIn.value || null, ranked: rankedIn.checked, blurb: blurbIn.value.trim() };
      for (const n of nums) v[n.key] = Number(n.input.value);
      v.drift = drifts() ? { ...(e.drift?.only && { only: e.drift.only }), height: Number(heightIn.value), speed: Number(speedIn.value), seed: seedIn.value === '' ? null : Number(seedIn.value) } : null;
      if (isNew) v.id = idIn.value.trim();
      return v;
    }
    function submit() {
      if (!f.reportValidity()) return;
      const v = values();
      run(() => (isNew ? call('POST', '', { entry: v }) : call('PATCH', `/${encodeURIComponent(entry.id)}`, { changes: v })), isNew ? 'Made' : 'Saved');
    }
    async function run(fn, done) {
      save.disabled = true;
      msg.classList.remove('is-bad'); msg.textContent = 'Saving';
      try {
        meta = await fn();
        sound.play('click');
        msg.textContent = done;
        onChange?.();
        if (isNew || done === 'Removed') onDone?.();
      } catch (err) {
        msg.classList.add('is-bad'); msg.textContent = err.message;
      } finally { save.disabled = false; }
    }
    return f;
  }

  // ---- How many bots there are, server-wide (every lobby draws on them), under the list ----
  const rosterIn = h('input.input', { name: 'roster', type: 'number', min: 0, max: 128, step: 1, required: true });
  const rosterMsg = h('p.la-msg', { role: 'status' });
  const rosterSave = h('button.btn.btn-hot.btn-sm', { type: 'submit' }, 'Save');
  const rosterForm = h('form.la-form.la-bots', { onsubmit: (ev) => { ev.preventDefault(); saveRoster(); } },
    h('h3.la-title', 'Bots'),
    h('div.la-row',
      h('label.field.la-field', h('span.lbl', 'Bots on the server', h('span.hint', 'Each lobby fills from these')), rosterIn),
      rosterSave),
    rosterMsg);
  function showRoster() {
    if (!meta?.bots) return;
    rosterIn.max = String(meta.bots.max);
    if (document.activeElement !== rosterIn) rosterIn.value = String(meta.bots.roster);
  }
  async function saveRoster() {
    if (!rosterForm.reportValidity()) return;
    rosterSave.disabled = true;
    rosterMsg.classList.remove('is-bad'); rosterMsg.textContent = 'Saving';
    try {
      meta = await call('PUT', '/roster', { roster: Number(rosterIn.value) });
      sound.play('click');
      rosterMsg.textContent = 'Saved';
      showRoster();
      onChange?.();
    } catch (err) {
      rosterMsg.classList.add('is-bad'); rosterMsg.textContent = err.message;
    } finally { rosterSave.disabled = false; }
  }

  // ---- New lobby, under the list ----
  const newSlot = h('div.la-new-slot');
  const newKey = h('button.btn.btn-sm.la-new', { type: 'button', onclick: () => openNew() }, '+ New lobby');
  const el = h('section.la', { hidden: true, 'aria-label': 'Lobby admin' }, rosterForm, newKey, newSlot);
  async function openNew() {
    try { await load(); } catch (err) { newSlot.replaceChildren(h('p.la-msg.is-bad', err.message)); return; }
    newKey.hidden = true;
    const close = () => { newSlot.replaceChildren(); newKey.hidden = false; };
    const f = form(null, { onDone: close });
    newSlot.replaceChildren(h('h3.la-title', 'New lobby'), f);
    f.querySelector('input')?.focus();
  }

  return {
    el,
    setOwner(on) {
      const was = owner;
      owner = !!on; el.hidden = !owner;
      if (owner && !was) load().then(showRoster, (err) => { rosterMsg.classList.add('is-bad'); rosterMsg.textContent = err.message; });
    },
    async mount(slot, id) {
      if (!owner || slot.dataset.lobby === id) return;
      slot.dataset.lobby = id;
      try { await load(); } catch (err) { slot.replaceChildren(h('p.la-msg.is-bad', err.message)); delete slot.dataset.lobby; return; }
      const it = meta.lobbies.find((l) => l.id === id);
      if (!it) { slot.replaceChildren(); delete slot.dataset.lobby; return; }
      showRoster();
      slot.replaceChildren(h('h3.la-title', 'Settings'), form({ ...it.entry, default: it.default }));
    },
  };
}
