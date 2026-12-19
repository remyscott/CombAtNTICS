// The settings popover and the modal dialogs (connection lost) that sit above every screen.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { perfRec } from '../perfrec.js';

// createSettings(layer, settings, { onControls, account }) -> { open(anchor), close(), toggle(anchor), isOpen, page, renderPage() }
//   The game's settings, then an Account group. Two ways in: a popover hung from a key (open: the in-match hangar's top
//   bar, the HUD's Settings key) and the shell's Settings page (`page`, an element; renderPage() fills it afresh each
//   time it shows, so the account part follows who is signed in).
//   The account group:
//   account: { api, getUser, onSignOut, onCreateAccount, onDeleted }. A guest gets the way to make an account; an
//   account changes its password, signs its other browsers out, signs out, or is deleted (password asked in place).
export function createSettings(layer, settings, { onControls, account = null } = {}) {
  let el = null, anchor = null, offs = [];
  // The page's own listeners and the element it is drawn in; `sink` is where seg() and the volume row put theirs.
  let pageOffs = [], sink = offs, idp = 'set-';
  const pageEl = h('div.set-page');

  const pct = (v) => `${Math.round(v * 100)}`;

  function seg(key, options, label, onPick) {
    const buttons = options.map(([value, text]) => h('button', {
      type: 'button', 'aria-pressed': String(settings.get(key) === value),
      onclick: () => { settings.set(key, value); onPick?.(value); sound.play('click'); },
    }, text));
    sink.push(settings.on(key, (v) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)))));
    return h('div.seg', { role: 'group', 'aria-label': label }, buttons);
  }

  // Under the graphics row: what Ultra adds, and how this machine did in the benchmark (render/bench.js).
  function ultraNote() {
    const note = h('span.set-note');
    const say = () => {
      const b = settings.get('ultraBench');
      note.textContent = 'Ultra adds scorch marks, and metal, rock and shields that glow when heated. ' + (!b ? 'It turns itself on if a match shows this machine can hold its frame rate.'
        : b.ok ? `Measured here: ${b.hz} Hz, holding steady.` : `Measured here: frames dropping (slow frames ${b.p95} ms at ${b.hz} Hz).`);
    };
    say();
    sink.push(settings.on('ultraBench', say));
    return note;
  }

  const onOff = (key, label) => h('div.set-row.set-inline', h('span.set-l', label), seg(key, [[false, 'Off'], [true, 'On']], label));

  // The rows, for the popover or the page (idp keeps their ids apart: both may be in the document at once).
  function rows() {
    const vol = settings.get('volume');
    const volNum = h('span.num', pct(vol));
    const range = h('input', {
      id: idp + 'volume', type: 'range', min: '0', max: '100', step: '1', value: pct(vol),
      oninput: (e) => settings.set('volume', Number(e.target.value) / 100),
      onchange: () => sound.play('click'),
    });
    range.style.setProperty('--fill', `${pct(vol)}%`);
    sink.push(settings.on('volume', (v) => {
      volNum.textContent = pct(v);
      range.style.setProperty('--fill', `${pct(v)}%`);
      if (document.activeElement !== range) range.value = pct(v);
    }));
    return [
        h('label.set-row', { for: idp + 'volume' }, h('span.set-l', 'Volume', volNum), range),
        h('div.set-row.set-inline.set-3', h('span.set-l', 'Graphics'), seg('quality', [['minimal', 'Minimal'], ['low', 'Low'], ['high', 'High'], ['ultra', 'Ultra']], 'Graphics quality', () => settings.set('qualityPicked', true)), ultraNote()),
        onOff('nearMiss', 'Near-miss sounds'),
        onOff('killFx', 'Kill impact'),
        onOff('showFps', 'Ping & FPS'),
        onOff('hitboxes', 'Hitboxes'),
        onControls ? h('div.set-row.set-inline', h('span.set-l', 'Controls'),
          h('button.btn.btn-sm', { type: 'button', onclick: () => { close(false); onControls(); } }, 'Edit keys')) : null,
        devGroup(),
        accountGroup(),
    ];
  }

  function build() {
    sink = offs; idp = 'set-';
    return h('div.popover.set-pop', { role: 'dialog', 'aria-label': 'Settings', onkeydown: onKey },
      h('button.pop-x', { type: 'button', onclick: close, 'aria-label': 'Close settings' }, '×'),
      h('div.popover-b', ...rows()));
  }

  // The Settings page: drawn afresh (its listeners too) every time the shell shows it.
  function renderPage() {
    for (const off of pageOffs) off();
    pageOffs = [];
    sink = pageOffs; idp = 'setp-';
    try { clear(pageEl).append(...rows().filter(Boolean)); } finally { sink = offs; idp = 'set-'; }
  }

  // ---- developer: the performance recorder (perfrec.js) ----
  function devGroup() {
    const last = h('button.btn.btn-quiet.btn-sm', { type: 'button', disabled: !perfRec.lastReport, onclick: () => perfRec.download() }, 'Download last report');
    return h('section.set-grp', { 'aria-labelledby': idp + 'dev-h' },
      h('p.lbl', { id: idp + 'dev-h' }, 'Developer'),
      onOff('perfRecord', 'Performance recorder'),
      h('p.set-note', 'Records frame drops, frame costs, effects and network timing through each run, and writes a report at its end (perf-reports/ on a local server, a download anywhere else).'),
      last);
  }

  // ---- the account ----
  function accountGroup() {
    const user = account?.getUser?.();
    if (!user) return null;
    if (user.guest) {
      return h('section.set-grp', { 'aria-labelledby': idp + 'acct-h' },
        h('p.lbl', { id: idp + 'acct-h' }, 'Account'),
        h('p.set-note', `You are playing as ${user.name}, a guest: your rank lasts only while you stay in the arena. An account keeps your rank, kills and build.`),
        h('button.btn.btn-hot.btn-block', { type: 'button', onclick: () => { close(false); account.onCreateAccount?.(); } }, 'Create account'));
    }
    const { api } = account;
    const msg = h('p.set-msg', { role: 'status' });
    const say = (text, bad = false) => { msg.textContent = text || ''; msg.classList.toggle('is-bad', bad); };
    let busy = false;
    const run = async (btn, work) => {
      if (busy) return;
      busy = true; btn.disabled = true; say('');
      try { await work(); } catch (e) { say(e.message || 'Could not reach the server. Try again.', true); } finally { busy = false; btn.disabled = false; }
    };
    const field = (id, label, auto) => {
      const input = h('input.input', { id, type: 'password', maxlength: '200', autocomplete: auto });
      return [h('label.field', { for: id }, h('span.lbl', label), input), input];
    };
    // One form open at a time, under the key that opened it. focus: what takes the focus after (the form's first field
    // when it opens, its key when it closes).
    const forms = [];   // { form, opener }
    const shut = () => { for (const f of forms) { f.form.hidden = true; f.opener.setAttribute('aria-expanded', 'false'); } };
    const toggle = (form, focus) => {
      const opening = form.hidden;
      shut();
      if (opening) { form.hidden = false; forms.find((f) => f.form === form)?.opener.setAttribute('aria-expanded', 'true'); }
      say('');
      place();
      if (focus && !focus.closest('[hidden]')) focus.focus();
    };

    const [curF, cur] = field(idp + 'cur', 'Current password', 'current-password');
    const [nextF, next] = field(idp + 'new', 'New password', 'new-password');
    const saveBtn = h('button.btn.btn-sm', { type: 'submit' }, 'Save');
    const pwForm = h('form.set-form', { hidden: true, novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      if (next.value.length < 6) { say('Passwords are 6 characters or more.', true); next.focus(); return; }
      run(saveBtn, async () => {
        await api.changePassword(cur.value, next.value);
        cur.value = ''; next.value = '';
        shut();
        place();
        pwBtn.focus();
        say('Password changed. Your other browsers were signed out.');
      });
    } }, curF, nextF, h('div.row', h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => toggle(pwForm, pwBtn) }, 'Cancel'), saveBtn));
    const pwBtn = h('button.btn.btn-quiet', { type: 'button', 'aria-expanded': 'false', onclick: () => toggle(pwForm, cur) }, 'Change password');

    const othersBtn = h('button.btn.btn-quiet', { type: 'button', onclick: () => run(othersBtn, async () => {
      const { ended } = await api.signOutOthers();
      say(ended ? `Signed out ${ended} other ${ended === 1 ? 'browser' : 'browsers'}.` : 'No other browser was signed in.');
    }) }, 'Sign out everywhere else');
    const outBtn = h('button.btn.btn-quiet', { type: 'button', onclick: () => { close(false); account.onSignOut?.(); } }, 'Sign out');

    // Deleting asks for the password in place, and says what goes.
    const [delF, delPw] = field(idp + 'del', 'Password, to confirm', 'current-password');
    const delGo = h('button.btn.btn-danger.is-armed.btn-sm', { type: 'submit' }, 'Delete for good');
    const delForm = h('form.set-form.is-danger', { hidden: true, novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      run(delGo, async () => { await api.deleteAccount(delPw.value); close(false); account.onDeleted?.(); });
    } },
      h('p.set-note', `This deletes ${user.name} for good: the rank, the runs, the kills and the saved build. It cannot be undone.`),
      delF,
      h('div.row', h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => toggle(delForm, delBtn) }, 'Keep it'), delGo));
    const delBtn = h('button.btn.btn-danger', { type: 'button', 'aria-expanded': 'false', onclick: () => toggle(delForm, delPw) }, 'Delete account');
    forms.push({ form: pwForm, opener: pwBtn }, { form: delForm, opener: delBtn });

    return h('section.set-grp', { 'aria-labelledby': idp + 'acct-h' },
      h('p.lbl', { id: idp + 'acct-h' }, 'Account'),
      h('div.set-acts', pwBtn, pwForm, othersBtn, outBtn, delBtn, delForm),
      msg);
  }

  function onKey(e) {
    e.stopPropagation();   // nothing typed here should reach the game
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }

  function outside(e) {
    if (el && !el.contains(e.target) && !e.target.closest?.('.ctx') && !(anchor && anchor.contains(e.target))) close(false);
  }

  function place() {
    if (!el) return;
    const r = anchor?.getBoundingClientRect();
    const w = el.offsetWidth, hgt = el.offsetHeight, pad = 8;
    let x = r ? r.right - w : (innerWidth - w) / 2;
    let y = r ? r.bottom + 6 : (innerHeight - hgt) / 2;
    if (r && r.left < innerWidth / 2) x = r.left;
    if (y + hgt > innerHeight - pad) y = Math.max(pad, (r ? r.top - hgt - 6 : pad));
    el.style.left = `${Math.max(pad, Math.min(innerWidth - w - pad, x))}px`;
    el.style.top = `${Math.max(pad, y)}px`;
  }

  // keepFocus: false for a key in the middle of play (the HUD's), so closing does not leave the focus on it, where the
  // game's Space would press it again.
  let keepFocus = true;
  function open(from, { refocus = true } = {}) {
    if (el) close(false);
    anchor = from || null;
    keepFocus = refocus;
    el = build();
    layer.append(el);
    place();
    anchor?.setAttribute('aria-expanded', 'true');
    el.querySelector('input')?.focus();
    addEventListener('pointerdown', outside, true);
    addEventListener('resize', place);
  }

  function close(refocus = true) {
    if (!el) return;
    removeEventListener('pointerdown', outside, true);
    removeEventListener('resize', place);
    for (const off of offs) off();
    offs = [];
    el.remove();
    el = null;
    anchor?.setAttribute('aria-expanded', 'false');
    if (refocus && keepFocus && anchor?.isConnected && anchor.offsetParent) anchor.focus();
    else if (!keepFocus && document.activeElement === anchor) anchor.blur();
    anchor = null;
  }

  return {
    open, close,
    toggle(from, opts) { if (el && anchor === from) close(); else open(from, opts); },
    get isOpen() { return !!el; },
    page: pageEl,
    renderPage,
  };
}

// showDialog(layer, { title, label, body, actions: [{ text, hot, onClick }] }) -> close()
// A modal with a focus trap. The first hot action takes focus.
export function showDialog(layer, { title, label, body, actions }) {
  const before = document.activeElement;
  const buttons = actions.map((a) => h(`button.btn${a.hot ? '.btn-hot' : ''}`, {
    type: 'button',
    onclick: () => { sound.play('click'); a.onClick?.(); },
  }, a.text));
  const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
  const box = h('div.dialog', { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('div.dialog-b',
      label ? h('p.lbl', label) : null,
      h('h2', { id: titleId }, title),
      body ? h('p.dialog-text', body) : null,
      h('div.row', buttons),
    ),
  );
  const scrim = h('div.scrim', {
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key !== 'Tab') return;
      const i = buttons.indexOf(document.activeElement);
      const next = buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length];
      e.preventDefault();
      next.focus();
    },
  }, box);
  layer.append(scrim);
  (buttons.find((_, i) => actions[i].hot) || buttons[0])?.focus();
  return function close() {
    scrim.remove();
    if (before?.isConnected) before.focus?.();
  };
}

export function clearLayer(layer) { clear(layer); }
