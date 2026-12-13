// How the run is going, between lives and at its end. Both are made from what the server sends with a death
// (src/game/game.js: 'respawn' carries the life just lost and the run so far, 'over' the whole run and the rating).
//
//   runLine(run)                       the one quiet line in the hangar between lives: the run's score, its time and
//                                      its pace against your rating (the level about to be flown is the hangar's
//                                      level rail; how the last life went is left to the end-of-run report)
//   showRunReport(layer, over, opts)   the run-over screen: the account XP the run earned (counting up along the
//                                      track, with any reward it reached), the totals, the rating before and after (and
//                                      why it moved that far), and every life of the run side by side. It leads back
//                                      to the lobby; Run again stays in the match for a new run.
import { h, hex } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankStyle } from './rankbadge.js';
import { rankOf, RANK_STEP, RATING_PER_POINT } from '/shared/rank.js';
import { TRACK, MILESTONES, trackState, ITEMS, DEFAULT_ACCENT } from '/shared/cosmetics.js';
import { itemSwatch } from './cosmetics.js';
import { reducedMotion } from './dom.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const score = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const signed = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
export function clock(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
}

// What ended a life, as words: { text, who } (who: the killer's name chip, or null).
function endedBy(life) {
  if (life.by) return { text: 'Destroyed by', who: life.by };
  if (life.cause === 'command') return { text: 'Scrapped', who: null };
  return { text: 'Wrecked by the arena', who: null };
}
const killerChip = (by) => h('span.db-who', { style: `--who:${hex(by.color)}` }, h('i', { 'aria-hidden': 'true' }), by.name, h('span.db-lvl.num', `L${by.level}`));

// The hangar's line between lives. run: the run so far (from 'respawn'), or null (a run that just started: there is
// nothing to say yet). Pace is what the run is worth to the rating so far: score per life x RATING_PER_POINT (the
// lobby's strength is weighed at the end), set against the rating you have.
export function runLine(run) {
  if (!run) return null;
  const vs = run.rating == null ? null : run.pace - run.rating;
  const pair = (k, v, extra = null, attrs = null) => h('span.db-pair', attrs, h('span.lbl', k), h('b.num', v), extra);
  return h('p.db-line', { 'aria-label': 'This run so far' },
    pair('Score', score(run.score)),
    pair('Time', clock(run.seconds)),
    pair('Pace', String(run.pace),
      vs == null ? null : h(`span.db-vs${vs >= 0 ? '.is-up' : '.is-down'}`, `${vs >= 0 ? 'ahead of' : 'behind'} your ${run.rating}`),
      { title: `This run so far is worth ${run.pace} to your rating (score per life × ${RATING_PER_POINT}, before the lobby is weighed). Finish ahead of your rating to climb.` }));
}

// The rating panel of the report: the card before and after, the change, and how far the run moved it.
function ratingPanel(rank, name) {
  if (!rank) return null;
  const now = rankOf(rank.after), was = rank.before == null ? null : rankOf(rank.before);
  const d = was ? Math.round(rank.after) - Math.round(rank.before) : null;
  const moved = was && now.index !== was.index ? (now.index > was.index ? 'up' : 'down') : null;
  const card = (r, rating, cls = '') => h(`div.rr-card${cls}`, { class: rankClass(rating), style: rankStyle(name) },
    h('span.rr-card-t', r.name), h('span.rr-card-n.num', String(Math.round(rating))));
  // The bar: the new rating inside its rank, with where it was (if in the same rank) as a ghost.
  const fill = Math.round(now.progress * 1000) / 10;
  const ghost = was && was.index === now.index ? Math.round(was.progress * 1000) / 10 : null;
  const bar = h('div.rr-bar', { class: rankClass(rank.after), role: 'meter', 'aria-label': `Progress to ${now.next == null ? 'the top' : 'the next rank'}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(fill)) },
    ghost != null ? h('b', { style: { width: `${Math.min(ghost, fill)}%` } }) : null,
    h('i', { style: { width: `${fill}%` } }),
    ghost != null && ghost > fill ? h('s', { style: { left: `${fill}%`, width: `${ghost - fill}%` } }) : null);
  const steps = Math.max(1, rank.runs ?? 1) - 1;   // ranked runs before this one
  const share = Math.round(Math.max(RANK_STEP, 1 / (steps + 1)) * 100);
  const par = rank.par || 1;   // the lobby's average score a life, which the run is read against
  const perLife = rank.target / RATING_PER_POINT / (rank.factor || 1) * par;
  const against = par !== 1 ? ` (the lobby averages ${par.toFixed(2)})` : '';
  const lobbyAvg = Math.round(RATING_PER_POINT * (rank.factor || 1));   // what a point a life was worth in that lobby (shared/rank.js)
  const why = was
    ? `This run was worth ${Math.round(rank.target)}: ${perLife.toFixed(2)} a life${against} × ${lobbyAvg}${rank.factor !== 1 ? ', the average rating of the lobby you played' : ''}. Each run moves your rating ${share}% of the way to what it was worth${share > RANK_STEP * 100 ? ' (more while you are new)' : ''}.`
    : `Your first run places you: ${perLife.toFixed(2)} a life${against} × ${lobbyAvg}${rank.factor !== 1 ? ', the average rating of the lobby you played' : ''}. From here each run moves your rating part of the way to what it was worth.`;
  const next = now.next == null ? 'The top of the ladder.' : `${Math.ceil(now.next - rank.after)} to ${rankOf(now.next).name}.`;
  return h('section.rr-rating', { 'aria-label': 'Rating' },
    h('div.rr-cards',
      was ? card(was, rank.before, '.is-was') : h('div.rr-card.rank-card.rank-unranked.is-was', h('span.rr-card-t', 'Unranked'), h('span.rr-card-n.num', '–')),
      h('span.rr-arrow', { 'aria-hidden': 'true' }, '→'),
      card(now, rank.after),
      h(`p.rr-delta.num${d == null ? '' : d >= 0 ? '.is-up' : '.is-down'}`, d == null ? 'Placed' : signed(d)),
      moved ? h(`p.rr-moved.is-${moved}`, moved === 'up' ? `Promoted to ${now.name}` : `Dropped to ${now.name}`) : null,
    ),
    bar,
    h('p.rr-next', h('span.num', next), ' ', why));
}

// Every life of the run: a column chart of the score each made (kills on top), then the numbers in a table.
function livesPanel(lives, levels) {
  if (!lives.length) return null;
  const best = Math.max(0.01, ...lives.map((l) => l.score));
  const top = lives.reduce((a, l) => (l.score > a.score || (l.score === a.score && l.kills > a.kills) ? l : a), lives[0]);
  const byN = new Map(lives.map((l) => [l.n, l]));
  const cols = [];
  for (let n = 1; n <= levels; n++) {
    const l = byN.get(n);
    cols.push(h(`li${l === top && l.score > 0 ? '.is-best' : ''}${l ? '' : '.is-none'}`, { title: l ? `Life ${n} · level ${l.level}: +${score(l.score)}, ${plural(l.kills, 'kill')}` : `Life ${n}: not played` },
      h('span.rr-col-k.num', l?.kills ? String(l.kills) : ''),
      h('i', { style: { height: `${l ? Math.max(3, (l.score / best) * 100) : 0}%` } }),
      h('span.rr-col-n.num', String(n))));
  }
  const rows = lives.map((l) => {
    const e = endedBy(l);
    return h(`tr${l === top && l.score > 0 ? '.is-best' : ''}`,
      h('td.num', String(l.n)), h('td.num', String(l.level)), h('td.num', String(l.kills)), h('td.num', l.score ? score(l.score) : '–'),
      h('td.num', String(Math.round(l.dealt))), h('td.num', String(Math.round(l.taken))), h('td.num', clock(l.seconds)),
      h('td.rr-by', e.who ? killerChip(e.who) : h('span.dim', e.text)));
  });
  return h('section.rr-lives', { 'aria-label': 'Life by life' },
    h('div.rr-sec-h', h('p.lbl', 'Life by life'), top.score > 0 ? h('span.dim', `best: life ${top.n}, +${score(top.score)}`) : null),
    h('ol.rr-cols', { 'aria-hidden': 'true' }, cols),
    h('div.rr-table-wrap', h('table.rr-table',
      h('thead', h('tr', ['#', 'Lvl', 'Kills', 'Score', 'Dealt', 'Taken', 'Time', 'Ended by'].map((t) => h('th', t)))),
      h('tbody', rows))));
}

// The XP the run earned (over.xp: src/game/game.js _awardXp): the total counting up, what it was for, the track bar
// filling from where the pilot was to where they are, and the rewards that came within reach. A guest is told their
// XP was not kept. -> { el, start() } (start runs the count once the panel is on screen).
function xpPanel(xp, { color = DEFAULT_ACCENT, onCosmetics, onCreateAccount } = {}) {
  if (!xp) return null;
  const was = trackState(xp.before), now = trackState(xp.after);
  const total = h('b.num.rr-xp-n', '+0');
  const fill = h('i', { style: { width: `${(xp.kept ? was.frac : 0) * 100}%` } });
  const reached = [];
  if (xp.kept) {
    for (const r of TRACK) if (r.xp > xp.before && r.xp <= xp.after) reached.push(r);
    for (const r of MILESTONES) if (r.stat === 'runs' && r.need === xp.runs) reached.push(r);
  }
  const tierLine = xp.kept
    ? (now.next ? `Track tier ${now.tier} · ${(now.next.xp - xp.after).toLocaleString('en-US')} XP to ${now.next.name}` : `Track tier ${now.tier} · the whole track is yours`)
    : 'Guests\u2019 XP is not kept.';
  const unlocks = reached.length ? h('div.rr-unl',
    h('p.lbl', reached.length > 1 ? `${reached.length} rewards unlocked` : 'Reward unlocked'),
    h('ul', reached.map((r) => h('li', h('span.cos-sws', r.items.map((id) => itemSwatch(id, ITEMS[id].slot === 'color' ? ITEMS[id].value : color))),
      h('div', h('b', r.name), h('span.dim', r.desc))))),
    h('button.btn.btn-hot.btn-sm', { type: 'button', onclick: () => { sound.play('click'); onCosmetics?.(); } }, 'Claim in Cosmetics')) : null;
  const el = h('section.rr-xp', { 'aria-label': 'Account XP' },
    h('div.rr-xp-top',
      h('div.rr-xp-h', h('p.lbl', 'XP earned'), total),
      h('ul.rr-xp-parts', xp.parts.map((p) => h('li', h('span', p.label), h('b.num', `+${p.xp}`))))),
    h('div.rr-xp-track',
      h('span.gauge.rr-xp-bar', { role: 'meter', 'aria-label': 'XP to the next tier', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(now.frac * 100)) }, fill),
      h('p.dim', tierLine),
      xp.kept ? null : h('button.btn.btn-sm', { type: 'button', onclick: () => { sound.play('click'); onCreateAccount?.(); } }, 'Create account')),
    unlocks);
  el.setAttribute('aria-description', `${xp.gained} XP`);
  // The count: the number climbs and the bar fills (through any tier it passes, which flashes). Instant when motion is
  // reduced.
  function start() {
    const end = () => { total.textContent = `+${xp.gained}`; fill.style.width = `${(xp.kept ? now.frac : 0) * 100}%`; if (unlocks) unlocks.classList.add('is-in'); };
    if (reducedMotion() || !xp.gained) { end(); return; }
    const ms = Math.min(1600, 500 + xp.gained), t0 = performance.now();
    let lastTick = 0, lastTier = was.tier;
    const step = (t) => {
      if (!el.isConnected) return;
      const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
      const v = Math.round(xp.gained * e);
      total.textContent = `+${v}`;
      if (xp.kept) {
        const st = trackState(xp.before + v);
        fill.style.width = `${st.frac * 100}%`;
        if (st.tier > lastTier) { lastTier = st.tier; el.classList.remove('is-tier'); void el.offsetWidth; el.classList.add('is-tier'); }
      }
      if (t - lastTick > 70 && k < 1) { lastTick = t; sound.play('xpTick'); }
      if (k < 1) requestAnimationFrame(step); else { end(); if (unlocks) sound.play('claim'); }
    };
    requestAnimationFrame(step);
  }
  return { el, start };
}

// showRunReport(layer, over, { name, color, onLobby, onAgain, onCosmetics, onCreateAccount }) -> close().
// over: the server's 'over' message. Back to lobby (Enter) leaves the match; Run again (Esc) stays for a new run.
export function showRunReport(layer, over, { name = '', color = DEFAULT_ACCENT, onLobby, onAgain, onCosmetics, onCreateAccount } = {}) {
  const before = document.activeElement;
  const lives = Array.isArray(over.lives) ? over.lives : [];
  const levels = over.levels || lives.length || 14;
  const dealt = lives.reduce((t, l) => t + (l.dealt || 0), 0), taken = lives.reduce((t, l) => t + (l.taken || 0), 0);
  const stat = (k, v, cls = '') => h(`div${cls}`, h('dt.lbl', k), h('dd.num', v));
  const okBtn = h('button.btn.btn-hot.rr-ok', { type: 'button', onclick: () => { sound.play('click'); close(onLobby); } }, 'Back to lobby');
  const againBtn = h('button.btn.rr-again', { type: 'button', onclick: () => { sound.play('click'); close(onAgain); } }, 'Run again');
  const xpBox = xpPanel(over.xp, { color, onCosmetics: () => close(onCosmetics), onCreateAccount: () => close(onCreateAccount) });
  const titleId = `rr-${Math.random().toString(36).slice(2, 8)}`;
  const box = h('div.dialog.rr', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('header.rr-head',
      h('div', h('p.lbl', 'Run report'), h('h2', { id: titleId }, 'Run over')),
      over.place ? h('p.rr-place', { title: 'Where this run sits on the best-runs board' }, h('span.lbl', 'Best runs'), h('b.num', `#${over.place}`)) : null),
    h('div.rr-body',
      xpBox?.el,
      h('dl.rr-stats',
        stat('Score', score(over.score), '.is-big'),
        stat('Kills', String(over.kills ?? 0)),
        stat('Deaths', String(over.deaths ?? lives.length)),
        stat('Best streak', `×${over.bestStreak ?? 0}`),
        stat('Dealt / taken', `${Math.round(dealt)} / ${Math.round(taken)}`, '.is-dmg'),
        stat('Time', clock(over.seconds))),
      ratingPanel(over.rank, name),
      livesPanel(lives, levels)),
    h('div.rr-foot', h('p.dim', 'Run again starts a new run here at level 2.'), h('div.rr-acts', againBtn, okBtn)));
  const scrim = h('div.scrim.rr-scrim', {
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(onAgain); }
      else if (e.key === 'Tab') {
        // Focus stays in the screen: round its keys.
        const keys = [...box.querySelectorAll('button:not([disabled])')];
        const i = keys.indexOf(document.activeElement);
        e.preventDefault();
        keys[(i + (e.shiftKey ? -1 : 1) + keys.length) % keys.length]?.focus();
      }
    },
  }, box);
  layer.append(scrim);
  okBtn.focus({ preventScroll: true });
  xpBox?.start();
  let open = true;
  // then: what to do once it is gone (Back to lobby, Run again, Cosmetics...). Closed any other way: Run again.
  function close(then = onAgain) {
    if (!open) return;
    open = false;
    scrim.remove();
    if (before?.isConnected) before.focus?.({ preventScroll: true });
    then?.();
  }
  return close;
}
