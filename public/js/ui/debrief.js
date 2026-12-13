// How the run is going, between lives and at its end. Both are made from what the server sends with a death
// (src/game/game.js: 'respawn' carries the life just lost and the run so far, 'over' the whole run and the rating).
//
//   lifeStrip({ next, lives, level, last, run })   the band across the top of the hangar after a death: which life is next,
//                                           how many are left, a pip per life of the run, how the last one went
//   showRunReport(layer, over, opts)        the end-of-run report: the totals, the rating before and after (and why
//                                           it moved that far), and every life of the run side by side
import { h, hex } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankStyle } from './rankbadge.js';
import { rankOf, RANK_STEP, RATING_PER_POINT } from '/shared/rank.js';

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

// A pip per life of the run. log: the lives played (oldest first); next: the life about to start (1-based), or 0 when
// the run is over; lives: lives in a run. A pip shows the kills of its life, and how much it scored as its fill.
function pips(log, next, lives, start) {
  const best = Math.max(0.01, ...log.map((l) => l.score));
  const byN = new Map(log.map((l) => [l.n, l]));
  const out = [];
  for (let n = 1; n <= lives; n++) {
    const l = byN.get(n);
    const last = n === lives;
    if (l) {
      const tip = `Life ${n} · level ${l.level}: ${plural(l.kills, 'kill')}, +${score(l.score)}, ${Math.round(l.dealt)} dealt / ${Math.round(l.taken)} taken, ${clock(l.seconds)}${l.by ? ` · destroyed by ${l.by.name}` : ''}`;
      out.push(h(`li.db-pip.is-done${l.kills ? '.has-kills' : ''}${last ? '.is-final' : ''}`, { title: tip, style: `--fill:${(l.score / best).toFixed(3)}` },
        h('span.num', l.kills ? String(l.kills) : '·')));
    } else if (n === next) {
      out.push(h(`li.db-pip.is-next${last ? '.is-final' : ''}`, { title: `Life ${n}: level ${n + start - 1}, next` }, h('span.num', `L${n + start - 1}`)));
    } else {
      out.push(h(`li.db-pip${last ? '.is-final' : ''}`, { title: `Life ${n}: level ${n + start - 1}${last ? ', the last' : ''}` }, h('span.num', String(n + start - 1))));
    }
  }
  return h('ol.db-pips', { 'aria-label': 'Lives of this run' }, out);
}

// The band over the hangar after a death.
//   next: the life about to start (1-based). lives: lives in a run. level: the level it will be played at.
//   last: the life just lost (from 'respawn'), or null at the start of a run. run: the run so far, or null.
//   fresh: true when the last death ended a run (the band then introduces the new one).
export function lifeStrip({ next, lives, level, start = 2, last = null, run = null, fresh = false }) {
  const left = Math.max(0, lives - next);
  const final = next >= lives;
  const head = h('div.db-life',
    h('p.lbl', fresh ? 'New run' : final ? 'Last life' : 'Next life'),
    h('p.db-life-n.num', String(next), h('span', ` / ${lives}`)),
    h('p.db-life-s', final ? 'Make it count: dying now ends the run.' : `${plural(left, 'life', 'lives')} left after this one · level ${level}`),
  );
  const log = fresh ? [] : run?.log ?? (last ? [last] : []);
  const mid = h('div.db-mid', pips(log, next, lives, start));
  if (last && !fresh) {
    const e = endedBy(last);
    mid.append(h('p.db-last',
      h('span.lbl', `Life ${last.n}`),
      h('span', e.text, e.who ? [' ', killerChip(e.who)] : null),
      h('span.num', plural(last.kills, 'kill'), last.score > 0 ? h('b', ` +${score(last.score)}`) : null),
      h('span.num', `${Math.round(last.dealt)} dealt · ${Math.round(last.taken)} taken`),
      h('span.num', clock(last.seconds)),
    ));
  } else {
    mid.append(h('p.db-last.is-quiet', fresh ? `A new run: ${start} points to build with, one more for every death. Kills score the victim's level over yours.` : 'Every death brings you back here with one more point.'));
  }
  const tail = h('dl.db-run');
  if (run && !fresh) {
    const cell = (k, v, tip) => h('div', tip ? { title: tip } : null, h('dt.lbl', k), h('dd.num', v));
    tail.append(
      cell('Score', score(run.score)),
      cell('Kills', String(run.kills)),
      cell('Streak', `×${run.bestStreak}`),
      cell('Time', clock(run.seconds)),
    );
    // What the run is worth to the rating so far: score per life x 1000 (the lobby's strength is weighed at the end).
    const vs = run.rating == null ? null : run.pace - run.rating;
    tail.append(h(`div.db-pace${vs == null ? '' : vs >= 0 ? '.is-up' : '.is-down'}`,
      { title: `This run so far is worth ${run.pace} to your rating (score per life × ${RATING_PER_POINT}, before the lobby is weighed). Finish it ahead of your rating to climb.` },
      h('dt.lbl', 'Pace'), h('dd.num', String(run.pace), vs == null ? null : h('span', ` ${vs >= 0 ? '▲' : '▼'} ${run.rating}`))));
  }
  return h(`section.db-strip${final ? '.is-final' : ''}${fresh ? '.is-fresh' : ''}`, { 'aria-label': 'This run' }, head, mid, tail);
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
      was ? card(was, rank.before, '.is-was') : h('div.rr-card.rank-card.rank-unranked.is-was', h('span.rr-card-t', 'Unranked'), h('span.rr-card-n.num', '—')),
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
      h('td.num', String(l.n)), h('td.num', String(l.level)), h('td.num', String(l.kills)), h('td.num', l.score ? score(l.score) : '—'),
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

// showRunReport(layer, over, { name, onClose }) -> close(). over: the server's 'over' message.
export function showRunReport(layer, over, { name = '', onClose } = {}) {
  const before = document.activeElement;
  const lives = Array.isArray(over.lives) ? over.lives : [];
  const levels = over.levels || lives.length || 14;
  const dealt = lives.reduce((t, l) => t + (l.dealt || 0), 0), taken = lives.reduce((t, l) => t + (l.taken || 0), 0);
  const stat = (k, v, cls = '') => h(`div${cls}`, h('dt.lbl', k), h('dd.num', v));
  const okBtn = h('button.btn.btn-hot.rr-ok', { type: 'button', onclick: () => { sound.play('click'); close(); } }, 'New run');
  const titleId = `rr-${Math.random().toString(36).slice(2, 8)}`;
  const box = h('div.dialog.rr', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('header.rr-head',
      h('div', h('p.lbl', 'Run report'), h('h2', { id: titleId }, 'Run over')),
      over.place ? h('p.rr-place', { title: 'Where this run sits on the best-runs board' }, h('span.lbl', 'Best runs'), h('b.num', `#${over.place}`)) : null),
    h('div.rr-body',
      h('dl.rr-stats',
        stat('Score', score(over.score), '.is-big'),
        stat('Kills', String(over.kills ?? 0)),
        stat('Deaths', String(over.deaths ?? lives.length)),
        stat('Best streak', `×${over.bestStreak ?? 0}`),
        stat('Dealt / taken', `${Math.round(dealt)} / ${Math.round(taken)}`, '.is-dmg'),
        stat('Time', clock(over.seconds))),
      ratingPanel(over.rank, name),
      livesPanel(lives, levels)),
    h('div.rr-foot', h('p.dim', 'A new run starts at level 2.'), okBtn));
  const scrim = h('div.scrim.rr-scrim', {
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); close(); }
      else if (e.key === 'Tab') { e.preventDefault(); okBtn.focus(); }
    },
    onpointerdown: (e) => { if (e.target === scrim) close(); },
  }, box);
  layer.append(scrim);
  okBtn.focus({ preventScroll: true });
  let open = true;
  function close() {
    if (!open) return;
    open = false;
    scrim.remove();
    if (before?.isConnected) before.focus?.({ preventScroll: true });
    onClose?.();
  }
  return close;
}
