// The gate: play as a guest (fastest), or sign in / create an account.
import { h, clear, store, logo } from './dom.js';
import { sound } from '../sound.js';

const NAME_KEY = 'combantics.guestName';
const USER_KEY = 'combantics.username';
const NAME_RULE = /^[A-Za-z0-9_-]{3,16}$/;
// fetch() rejects with a TypeError ("Failed to fetch") when the server cannot be reached: say that in plain words.
const errorText = (err) => (err instanceof TypeError || !err?.message ? 'Could not reach the server. Check your connection and try again.' : err.message);

// createGate(root, { api, onUser(user), onBack() }) -> { show({ mode, user }), hide() }
export function createGate(root, { api, onUser, onBack }) {
  let mode = 'login';       // 'login' | 'register'
  let busy = false;

  // ---- guest ----
  const guestName = h('input.input', {
    id: 'gate-guest-name', name: 'guest-name', type: 'text', maxlength: '16', autocomplete: 'nickname',
    spellcheck: 'false', placeholder: 'Leave blank for a number',
  });
  const guestBtn = h('button.btn.btn-hot.gate-go', { type: 'submit' }, 'Play as guest');
  const guestErr = h('p.error', { role: 'alert', hidden: true });
  const guestForm = h('form.gate-guest', { novalidate: true, onsubmit: submitGuest },
    h('label.field', { for: 'gate-guest-name' },
      h('span.lbl', 'Call sign', h('span.hint', 'optional')),
      guestName),
    guestBtn,
    guestErr,
    h('p.gate-note', 'Straight into the arena. Your build is kept in this browser; kills and deaths are not recorded.'),
  );

  // ---- account ----
  const tabLogin = h('button.gate-tab', { type: 'button', role: 'tab', id: 'gate-tab-login', 'aria-controls': 'gate-account', onclick: () => setMode('login') }, 'Sign in');
  const tabRegister = h('button.gate-tab', { type: 'button', role: 'tab', id: 'gate-tab-register', 'aria-controls': 'gate-account', onclick: () => setMode('register') }, 'Create account');
  const tabs = h('div.gate-tabs', { role: 'tablist', 'aria-label': 'Account', onkeydown: tabKeys }, tabLogin, tabRegister);

  const username = h('input.input', {
    id: 'gate-username', name: 'username', type: 'text', maxlength: '16', autocomplete: 'username',
    spellcheck: 'false', autocapitalize: 'none',
  });
  const password = h('input.input', { id: 'gate-password', name: 'password', type: 'password', maxlength: '200' });
  const userHint = h('span.hint');
  const passHint = h('span.hint');
  const accountBtn = h('button.btn.gate-go', { type: 'submit' });
  const accountErr = h('p.error', { role: 'alert', hidden: true });
  const accountNote = h('p.gate-note');
  const accountForm = h('form.gate-account', { id: 'gate-account', novalidate: true, role: 'tabpanel', onsubmit: submitAccount },
    h('label.field', { for: 'gate-username' }, h('span.lbl', 'Username', userHint), username),
    h('label.field', { for: 'gate-password' }, h('span.lbl', 'Password', passHint), password),
    accountBtn,
    accountErr,
    accountNote,
  );

  const back = h('button.btn.btn-quiet.btn-sm.gate-back', { type: 'button', hidden: true, onclick: () => onBack?.() }, 'Back');
  const guestSection = h('section.gate-sec', h('h2.lbl', 'Guest'), guestForm);

  clear(root).append(
    h('div.gate-frame',
      h('header.gate-brand',
        logo('h1'),
        h('p', 'Free-for-all physics combat. Build a robot, drop in.'),
      ),
      h('div.gate-panel',
        guestSection,
        h('section.gate-sec',
          h('h2.lbl', 'Account'),
          tabs,
          accountForm,
        ),
      ),
      h('footer.gate-foot', back, h('span.dim', 'No email needed. Guest sessions last a day.')),
    ),
  );

  for (const input of [username, password]) input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); });

  function setMode(next, focus = false) {
    mode = next;
    const register = mode === 'register';
    tabLogin.setAttribute('aria-selected', String(!register));
    tabRegister.setAttribute('aria-selected', String(register));
    tabLogin.tabIndex = register ? -1 : 0;
    tabRegister.tabIndex = register ? 0 : -1;
    accountForm.setAttribute('aria-labelledby', register ? 'gate-tab-register' : 'gate-tab-login');
    password.autocomplete = register ? 'new-password' : 'current-password';
    userHint.textContent = register ? '3–16: letters, digits, _ and -' : '';
    passHint.textContent = register ? '6 characters or more' : '';
    accountNote.textContent = register ? 'There is no password reset, so pick one you will remember.' : '';
    accountNote.hidden = !register;
    showError(accountErr, null);
    setBusy(false);
    if (focus) (register ? tabRegister : tabLogin).focus();
  }

  function tabKeys(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setMode(mode === 'login' ? 'register' : 'login', true);
  }

  function showError(el, message) {
    el.textContent = message || '';
    el.hidden = !message;
  }

  function setBusy(on, which) {
    busy = on;
    for (const el of [guestBtn, accountBtn, tabLogin, tabRegister]) el.disabled = on;
    guestBtn.textContent = on && which === 'guest' ? 'Opening hangar…' : 'Play as guest';
    const idle = mode === 'register' ? 'Create account' : 'Sign in';
    const working = mode === 'register' ? 'Creating account…' : 'Signing in…';
    accountBtn.textContent = on && which === 'account' ? working : idle;
  }

  async function submitGuest(e) {
    e.preventDefault();
    if (busy) return;
    showError(guestErr, null);
    const name = guestName.value.trim();
    if (name && !NAME_RULE.test(name)) {
      showError(guestErr, 'Call signs are 3 to 16 letters, digits, _ or -. Leave it blank to get a number.');
      guestName.focus();
      return;
    }
    sound.play('click');
    setBusy(true, 'guest');
    try {
      const { user } = await api.guest(name || undefined);
      store.set(NAME_KEY, name);
      onUser(user);
    } catch (err) {
      showError(guestErr, errorText(err));
    } finally {
      setBusy(false);
      if (!root.hidden && document.activeElement === document.body) guestBtn.focus();   // (disabled, the key let the focus go)
    }
  }

  async function submitAccount(e) {
    e.preventDefault();
    if (busy) return;
    showError(accountErr, null);
    const name = username.value.trim();
    const pass = password.value;
    const fail = (input, message) => {
      input.setAttribute('aria-invalid', 'true');
      showError(accountErr, message);
      input.focus();
    };
    if (!NAME_RULE.test(name)) return fail(username, 'Usernames are 3 to 16 letters, digits, _ or -.');
    if (pass.length < 6) return fail(password, 'Passwords are 6 characters or more.');
    sound.play('click');
    setBusy(true, 'account');
    try {
      const { user } = await (mode === 'register' ? api.register(name, pass) : api.login(name, pass));
      store.set(USER_KEY, name);
      password.value = '';
      onUser(user);
    } catch (err) {
      showError(accountErr, errorText(err));
      password.select();
    } finally {
      setBusy(false);
    }
  }

  return {
    // mode: which account tab to open on. user: a signed-in guest coming from the hangar to make an account.
    show({ mode: m = 'login', user = null } = {}) {
      root.hidden = false;
      const upgrading = !!user;
      guestSection.hidden = upgrading;
      back.hidden = !upgrading;
      guestName.value = store.get(NAME_KEY, '') || '';
      username.value = store.get(USER_KEY, '') || '';
      password.value = '';
      showError(guestErr, null);
      setMode(upgrading ? 'register' : m);
      (upgrading ? username : guestName.value ? guestBtn : guestName).focus();
    },
    hide() { root.hidden = true; },
  };
}
