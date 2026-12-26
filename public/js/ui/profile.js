// The profile: a pilot's rank (emblem, rating, how far to the next rank), their numbers, their best run with the
// build it ended with, and their recent runs. Anyone's can be opened from the leaderboard; bots have one too. The
// account itself (password, signing out, deleting it) is managed under Settings (ui/overlays.js).
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankBadge } from './rankbadge.js';
import { buildIcons } from './icons.js';
import { rankOf } from '/shared/rank.js';

const fmt = (n, d = 0) => (Number(n) || 0).toFixed(d);
const rating = (n) => String(Math.round(n));
const date = (t) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
function played(seconds) {
  const m = Math.floor((seconds || 0) / 60);
  if (m >= 6000) return `${Math.floor(m / 60)} h`;   // past 100 hours the minutes only crowd the cell
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// createProfile(layer, { api, getUser }) -> { open(who?), close(), isOpen }
//   who: { name, bot } for someone else; nothing for the signed-in pilot.
export function createProfile(layer, { api, getUser }) {
  let scrim = null, before = null, token = 0;

  function close() {
    if (!scrim) return;
    token++;
    scrim.remove();
    scrim = null;
    if (before?.isConnected) before.focus?.();
  }

  // ---- pieces ----
  // pending: the server has not answered yet (or did not: 'failed'), so having no rank here says nothing.
  function rankHead(name, tags, rank, pending = null) {
    const r = rank ? rankOf(rank.rating) : null;
    const to = r?.next != null ? Math.max(1, Math.ceil(r.next - rank.rating)) : 0;
    return h('header.pf-head', { class: rankClass(rank?.rating ?? null) },
      rankBadge(rank?.rating ?? null, { cls: 'pf-badge' }),
      h('div.pf-id',
        h('h2.pf-name', { title: name }, h('span.pf-name-t', name), tags),
        h('p.pf-rank', r ? r.name : pending ? '–' : 'Unranked', r ? h('span.pf-rating.num', rating(rank.rating)) : null),
        r ? h('div.pf-bar', { role: 'meter', 'aria-label': 'Progress to the next rank', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(r.progress * 100)) },
          h('i', { style: { transform: `scaleX(${r.progress})` } })) : null,
        h('p.pf-next', !r && pending ? (pending === 'failed' ? 'Rank not known' : 'Loading…') : !r ? 'Finish a run (die at the top level) to be placed.'
          : r.next == null ? 'Top of the ladder.'
          : [h('b.num', String(to)), ` to ${r.nextName}`],
          rank?.peak != null && r ? h('span.pf-peak', ' · peak ', h('b.num', rating(rank.peak)), rank.place ? [' · ', h('b.num', `#${rank.place}`), ` of ${rank.of}`] : null) : null),
      ),
    );
  }

  const stat = (label, value) => h('div', h('dt.lbl', label), h('dd.num', value));
  function statGrid(p) {
    const s = p.stats, r = p.rank, cells = [];
    if (r) {
      cells.push(stat('Runs', String(r.runs)));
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

  // The best kept run, with the build it ended with (runs from before builds were kept have none). With no kept run
  // the rank's best score still stands, without a build.
  function bestRun(p) {
    const run = p.best?.[0] || (p.rank?.bestScore > 0 ? { score: p.rank.bestScore } : null);
    if (!run) return null;
    // Ranked by points per life; a run from before lives were kept shows its score.
    const meta = [run.perLife != null ? `score ${fmt(run.score, 2)}` : null, run.kills != null ? `${run.kills} ${run.kills === 1 ? 'kill' : 'kills'}` : null, run.at ? date(run.at) : null].filter(Boolean).join(' · ');
    return h('section.pf-sec',
      h('div.pf-sec-h', h('p.lbl', 'Best run')),
      h('div.pf-best',
        h('span.pf-best-s.num', run.perLife != null ? [fmt(run.perLife, 2), h('small.dim', ' per life')] : fmt(run.score, 2)),
        meta ? h('span.pf-best-m', meta) : null,
        run.loadout ? buildIcons(run.loadout, { all: true }) : null));
  }

  // ---- the dialog ----
  function render(box, p, pending = null) {
    const tags = [
      p.bot ? h('span.tag', 'bot') : p.guest ? h('span.tag', 'guest') : null,
      p.role === 'admin' ? h('span.tag.tag-admin', 'admin') : null,
    ];
    clear(box).append(
      h('button.pop-x.pf-x', { type: 'button', 'aria-label': 'Close profile', onclick: close }, '×'),
      rankHead(p.name, tags, p.rank, pending),
      h('div.pf-body',
        statGrid(p),
        bestRun(p),
        recentRuns(p.recent),
      ),
    );
  }

  async function open(who = null) {
    close();
    if (!who && !getUser()) return;   // your own profile, signed out: there is nobody to show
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
    render(box, base, own && user?.guest ? null : 'loading');
    box.querySelector('.pf-x').focus();
    if (own && user?.guest) return;
    try {
      const { profile } = await api.profile(base.name, base.bot);
      if (mine !== token) return;
      render(box, profile);
      box.querySelector('.pf-x').focus();
    } catch (e) {
      if (mine !== token) return;
      render(box, base, 'failed');
      box.querySelector('.pf-x').focus();
      box.querySelector('.pf-body')?.prepend(h('p.error', { role: 'alert' }, e.message || 'Could not load this profile.'));
    }
  }

  return { open, close, get isOpen() { return !!scrim; } };
}
