// The profile: a pilot's rank (emblem, rating, how far to the next rank), their numbers, their recent runs and the
// whole ladder with each rank's fixed rating. Your own also manages the account: change the password, sign other
// browsers out, sign out, delete it. Anyone's can be opened from the rank board; bots have one too.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankStyle } from './rankbadge.js';
import { rankOf, RANKS, RATING_PER_POINT } from '/shared/rank.js';

const fmt = (n, d = 0) => (Number(n) || 0).toFixed(d);
const rating = (n) => String(Math.round(n));
const date = (t) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
function played(seconds) {
  const m = Math.floor((seconds || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// createProfile(layer, { api, getUser, onSignOut, onCreateAccount, onDeleted }) -> { open(who?), close(), isOpen }
//   who: { name, bot } for someone else; nothing for the signed-in pilot.
export function createProfile(layer, { api, getUser, onSignOut, onCreateAccount, onDeleted }) {
  let scrim = null, before = null, token = 0;

  function close() {
    if (!scrim) return;
    token++;
    scrim.remove();
    scrim = null;
    if (before?.isConnected) before.focus?.();
  }

  // ---- pieces ----
  function rankHead(name, tags, rank) {
    const r = rank ? rankOf(rank.rating) : null;
    const to = r?.next != null ? Math.max(1, Math.ceil(r.next - rank.rating)) : 0;
    return h('header.pf-head', { class: rankClass(rank?.rating ?? null), style: rankStyle(name) },
      h('span.pf-mark', { 'aria-hidden': 'true' }, r ? r.name : 'Unranked'),
      h('div.pf-id',
        h('h2.pf-name', name, tags),
        h('p.pf-rank', r ? r.name : 'Unranked', r ? h('span.pf-rating.num', rating(rank.rating)) : null),
        r ? h('div.pf-bar', { role: 'meter', 'aria-label': 'Progress to the next rank', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(r.progress * 100)) },
          h('i', { style: { transform: `scaleX(${r.progress})` } })) : null,
        h('p.pf-next', !r ? 'Finish a run (die at the top level) to be placed.'
          : r.next == null ? 'Top of the ladder.'
          : [h('b.num', String(to)), ` to ${RANKS[r.index + 1].name}`],
          rank?.peak != null && r ? h('span.pf-peak', ' · peak ', h('b.num', rating(rank.peak)), rank.place ? [' · ', h('b.num', `#${rank.place}`), ` of ${rank.of}`] : null) : null),
      ),
    );
  }

  const stat = (label, value) => h('div', h('dt.lbl', label), h('dd.num', value));
  function statGrid(p) {
    const s = p.stats, r = p.rank, cells = [];
    if (r) {
      cells.push(stat('Runs', String(r.runs)), stat('Best run', fmt(r.bestScore, 2)));
      if (r.totalScore != null) cells.push(stat('Avg run', fmt(r.totalScore / Math.max(1, r.runs), 2)));
    }
    if (s) {
      cells.push(stat('Kills', String(s.kills)), stat('Deaths', String(s.deaths)),
        stat('K/D', fmt(s.kills / Math.max(1, s.deaths), 2)), stat('Best streak', String(s.bestStreak)), stat('Played', played(s.playSeconds)));
    }
    if (p.createdAt) cells.push(stat('Joined', date(p.createdAt)));
    return cells.length ? h('dl.pf-stats', cells) : null;
  }

  // The rating after each recent run, oldest first, as a line.
  function spark(recent) {
    const pts = recent.map((x) => x.after).reverse();
    if (pts.length < 2) return null;
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1, W = 200, H = 36;
    const xy = pts.map((v, i) => `${(i / (pts.length - 1) * W).toFixed(1)},${(H - 3 - (v - lo) / span * (H - 6)).toFixed(1)}`).join(' ');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'pf-spark');
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Rating over the last ${pts.length} runs: ${rating(pts[0])} to ${rating(pts.at(-1))}`);
    const line = document.createElementNS(svg.namespaceURI, 'polyline');
    line.setAttribute('points', xy); line.setAttribute('fill', 'none'); line.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(line);
    return svg;
  }

  function recentRuns(recent) {
    if (!recent?.length) return null;
    return h('section.pf-sec',
      h('div.pf-sec-h', h('p.lbl', 'Recent runs'), spark(recent)),
      h('ol.pf-runs', recent.slice(0, 8).map((x) => {
        const d = x.before == null ? null : Math.round(x.after) - Math.round(x.before);
        return h('li', { title: x.kind === 'left' ? 'Left the match early in a run: a flat penalty' : x.kind === 'early' ? 'Left mid-run: worked out early on the lives played' : null },
          h('span.pf-runs-s.num', fmt(x.score, 2)),
          h('span.pf-runs-k', x.kind === 'left' ? 'left early' : `${x.kills} ${x.kills === 1 ? 'kill' : 'kills'}${x.kind === 'early' ? ' · left' : ''}`),
          h('span.pf-runs-t', ago(x.at)),
          h('span.pf-runs-r.num', rating(x.after)),
          h(`span.pf-runs-d.num${d == null ? '' : d > 0 ? '.is-up' : d < 0 ? '.is-down' : ''}`, d == null ? 'placed' : `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d)}`));
      })));
  }

  // Every rank with its fixed rating: the targets.
  function ladder(current) {
    const mine = current == null ? -1 : rankOf(current).index;
    return h('section.pf-sec',
      h('div.pf-sec-h', h('p.lbl', 'Ladder'), h('span.pf-hint', `rating = ${RATING_PER_POINT} × score per level`)),
      h('ol.pf-ladder', RANKS.map((r) => h(`li.rank-${r.tier}${r.index === mine ? '.is-me.rank-card' : r.index < mine ? '.is-done' : ''}`,
        { title: `${r.name}: ${r.min} and up (${(r.min / RATING_PER_POINT).toFixed(2)} score a level)` },
        h('span.pf-ladder-n', r.name),
        h('span.num', String(r.min))))),
      h('p.pf-note', 'Each finished run moves your rating towards that run\'s score per level × 1000. Runs against a lobby ranked above you count for more, against one ranked below you for less.'));
  }

  // ---- your own account ----
  function accountSection(user) {
    if (user.guest) {
      return h('section.pf-sec',
        h('div.pf-sec-h', h('p.lbl', 'Account')),
        h('p.pf-note', 'You are playing as a guest: this rank lasts only while you stay in the arena. An account keeps your rank, kills and build.'),
        h('div.pf-actions', h('button.btn.btn-hot', { type: 'button', onclick: () => { close(); onCreateAccount?.(); } }, 'Create account')));
    }
    const msg = h('p.pf-msg', { role: 'status' });
    const say = (text, bad = false) => { msg.textContent = text || ''; msg.classList.toggle('is-bad', bad); };
    const field = (id, label, auto) => {
      const input = h('input.input', { id, type: 'password', maxlength: '200', autocomplete: auto });
      return [h('label.field', { for: id }, h('span.lbl', label), input), input];
    };
    const [curF, cur] = field('pf-cur', 'Current password', 'current-password');
    const [nextF, next] = field('pf-new', 'New password', 'new-password');
    const saveBtn = h('button.btn', { type: 'submit' }, 'Change password');
    let busy = false;
    const run = async (btn, work) => {
      if (busy) return;
      busy = true; btn.disabled = true; say('');
      try { await work(); } catch (e) { say(e.message || 'Could not reach the server. Try again.', true); } finally { busy = false; btn.disabled = false; }
    };
    const pwForm = h('form.pf-form', { novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      if (next.value.length < 6) { say('Passwords are 6 characters or more.', true); next.focus(); return; }
      run(saveBtn, async () => {
        await api.changePassword(cur.value, next.value);
        cur.value = ''; next.value = '';
        say('Password changed. Other browsers were signed out.');
      });
    } }, curF, nextF, saveBtn);

    const othersBtn = h('button.btn.btn-quiet', { type: 'button', onclick: () => run(othersBtn, async () => {
      const { ended } = await api.signOutOthers();
      say(ended ? `Signed out ${ended} other ${ended === 1 ? 'browser' : 'browsers'}.` : 'No other browser was signed in.');
    }) }, 'Sign out everywhere else');
    const outBtn = h('button.btn.btn-quiet', { type: 'button', onclick: () => { close(); onSignOut?.(); } }, 'Sign out');

    // Deleting asks for the password in place, and says what goes.
    const [delF, delPw] = field('pf-del', 'Password, to confirm', 'current-password');
    const delGo = h('button.btn.pf-danger', { type: 'submit' }, 'Delete for good');
    const delForm = h('form.pf-form.pf-del', { hidden: true, novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      run(delGo, async () => { await api.deleteAccount(delPw.value); close(); onDeleted?.(); });
    } },
      h('p.pf-note', `This deletes ${user.name}: the rank, the runs, the kills and the saved build. It cannot be undone.`),
      delF,
      h('div.pf-actions', h('button.btn.btn-quiet', { type: 'button', onclick: () => { delForm.hidden = true; delBtn.hidden = false; } }, 'Keep it'), delGo));
    const delBtn = h('button.btn.btn-quiet.pf-danger-q', { type: 'button', onclick: () => { delForm.hidden = false; delBtn.hidden = true; delPw.focus(); } }, 'Delete account');

    return h('section.pf-sec',
      h('div.pf-sec-h', h('p.lbl', 'Account')),
      pwForm, msg,
      h('div.pf-actions', othersBtn, outBtn, delBtn),
      delForm);
  }

  // ---- the dialog ----
  function render(box, p, own) {
    const tags = [
      p.bot ? h('span.tag', 'bot') : p.guest ? h('span.tag', 'guest') : null,
      p.role === 'admin' ? h('span.tag.tag-admin', 'admin') : null,
      own ? h('span.tag.tag-you', 'you') : null,
    ];
    clear(box).append(
      h('button.pop-x.pf-x', { type: 'button', 'aria-label': 'Close profile', onclick: close }, '×'),
      rankHead(p.name, tags, p.rank),
      h('div.pf-body',
        statGrid(p),
        recentRuns(p.recent),
        ladder(p.rank?.rating ?? null),
        own ? accountSection(getUser()) : null,
      ),
    );
  }

  async function open(who = null) {
    close();
    before = document.activeElement;
    const user = getUser();
    const own = !who || (!who.bot && user && !user.guest && who.name === user.name);
    const box = h('div.dialog.pf', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Profile' });
    scrim = h('div.scrim', {
      onpointerdown: (e) => { if (e.target === scrim) close(); },
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); close(); return; }
        if (e.key !== 'Tab') return;
        const items = [...box.querySelectorAll('button, input')].filter((el) => !el.disabled && el.offsetParent);
        if (!items.length) return;
        const first = items[0], last = items.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      },
    }, box);
    layer.append(scrim);
    sound.play('click');
    const mine = ++token;
    // What is known already (your own session), then the full profile from the server.
    const base = own && user
      ? { name: user.name, guest: user.guest, role: user.role, bot: false, stats: user.guest ? null : user.stats, rank: user.rank, createdAt: user.createdAt, recent: [] }
      : { name: who.name, bot: !!who.bot, role: who.bot ? 'bot' : 'player', stats: null, rank: who.rating != null ? { rating: who.rating } : null, recent: [] };
    render(box, base, own);
    box.querySelector('.pf-x').focus();
    if (own && user?.guest) return;
    try {
      const { profile } = await api.profile(base.name, base.bot);
      if (mine !== token) return;
      render(box, profile, own);
      box.querySelector('.pf-x').focus();
    } catch (e) {
      if (mine !== token) return;
      box.querySelector('.pf-body')?.prepend(h('p.error', { role: 'alert' }, e.message || 'Could not load this profile.'));
    }
  }

  return { open, close, get isOpen() { return !!scrim; } };
}
