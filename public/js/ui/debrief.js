// How the run is going, between lives and at its end. Both are made from what the server sends with a death
// (src/game/game.js: 'respawn' carries the life just lost and the run so far, 'over' the whole run and the rating).
//
//   runLine(run)                       the one quiet line in the hangar between lives: the run's score, its time and
//                                      its pace against your rating (the level about to be flown is the hangar's
//                                      level rail; how the last life went is left to the end-of-run report)
//   showRunReport(layer, over, opts)   the run-over screen, one step at a time over the dimmed arena: that the
//                                      run is finished and the points start over, the rating change on a wash, then the XP the run earned, then the totals and
//                                      every life of the run side by side. It ends back in the lobby (in Cosmetics, if
//                                      the run unlocked a reward); Run again stays in the match for a new run.
import { h, hex, reducedMotion } from './dom.js';
import { sound } from '../sound.js';
import { RATING_PER_POINT } from '/shared/rank.js';
import { TRACK, MILESTONES } from '/shared/cosmetics.js';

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
  if (life.cause === 'scour') return { text: 'Ground up by the Scour', who: null };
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

// The rewards the run's XP reached (over.xp: src/game/game.js _awardXp): track tiers passed and run milestones hit.
function rewardsReached(xp) {
  if (!xp?.kept) return [];
  const out = TRACK.filter((r) => r.xp > xp.before && r.xp <= xp.after);
  for (const r of MILESTONES) if (r.stat === 'runs' && r.need === xp.runs) out.push(r);
  return out;
}

// A number that counts up to n (from 0) over a moment, with a tick as it goes. Instant when motion is reduced.
function countUp(el, n, fmt) {
  if (reducedMotion() || !n) { el.textContent = fmt(n); return; }
  const ms = Math.min(1400, 400 + Math.abs(n) * 4), t0 = performance.now();
  let lastTick = 0;
  const step = (t) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = fmt(Math.round(n * (1 - (1 - k) ** 3)));
    if (t - lastTick > 70 && k < 1) { lastTick = t; sound.play('xpTick'); }
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// showRunReport(layer, over, { onLobby, onAgain }) -> close().
// over: the server's 'over' message. The report comes one step at a time over the arena (dimmed, carrying on without
// you): the points going back to the start and why (range: the lobby's { start, max }), the rating change on
// a green (up) or red (down) wash, then the XP the run earned, then the overview. Each
// wash step is just its number and a word; a click, Enter or Continue moves on. The last step leads back to the lobby:
// onLobby({ rewards }) (rewards: the run unlocked something, so the lobby should open on Cosmetics). Run again (Esc
// there) stays in the match for a new run. Esc before the last step skips to it.
// save: () => the new build's name (or null), when the run was flown on unsaved loadouts that can be kept as a
// build; buildsFull: there were some to keep but no room for another build.
export function showRunReport(layer, over, { range, save = null, buildsFull = false, onLobby, onAgain } = {}) {
  const before = document.activeElement;
  const lives = Array.isArray(over.lives) ? over.lives : [];
  const levels = over.levels || lives.length || 14;
  const dealt = lives.reduce((t, l) => t + (l.dealt || 0), 0), taken = lives.reduce((t, l) => t + (l.taken || 0), 0);
  const stat = (k, v, cls = '') => h(`div${cls}`, h('dt.lbl', k), h('dd.num', v));
  const titleId = `rr-${Math.random().toString(36).slice(2, 8)}`;
  const rewards = rewardsReached(over.xp);

  // ---- the steps ----
  const steps = [];
  const rank = over.rank;
  // First, what players ask about most: the run is finished, so the points start over. What carries on is said too.
  // (Nothing but the builds is kept for a guest: xp.kept is false.)
  const keptText = over.xp?.kept ? `You keep your ${rank ? 'rating, ' : ''}XP and saved builds.`
    : 'You keep your saved builds. With an account you keep your rating and XP too.';
  steps.push({
    key: 'over', label: 'Run over', tint: 'over',
    el: h('section.rr-step.rr-flash',
      h('h2.rr-hero', { id: titleId }, 'Run over'),
      h('p.rr-big.rr-reset.num', { 'aria-label': `Points: ${range.max}, now ${range.start}` }, h('span.rr-was', String(range.max)), h('span.rr-to', '\u2192'), h('span', String(range.start))),
      h('p.rr-cap', 'Points start over'),
      h('p.rr-note', `A run is ${plural(levels, 'life', 'lives')}, and that was your last. Every new run starts at ${plural(range.start, 'point')}.`),
      h('p.rr-note.rr-kept', keptText)),
  });
  if (rank) {
    const placed = rank.before == null;
    const d = placed ? 0 : Math.round(rank.after) - Math.round(rank.before);
    const big = h('p.rr-big.num');
    steps.push({
      key: 'rating', label: 'Rating', tint: placed || d >= 0 ? 'up' : 'down',
      el: h('section.rr-step.rr-flash', { 'aria-live': 'polite' }, big, h('p.rr-cap', placed ? 'Rating placed' : 'Rating changed')),
      enter: () => {
        if (placed) { big.textContent = String(Math.round(rank.after)); sound.play('claim'); return; }
        countUp(big, d, signed);
        if (d > 0) sound.play('claim');
      },
    });
  }
  if (over.xp) {
    const xp = over.xp;
    const big = h('p.rr-big.num');
    steps.push({
      key: 'xp', label: 'XP', tint: 'xp',
      el: h('section.rr-step.rr-flash', { 'aria-live': 'polite' }, big,
        h('p.rr-cap', xp.kept ? 'XP earned' : 'XP earned \u00b7 guests\u2019 XP is not kept'),
        rewards.length ? h('p.rr-note', `Unlocked: ${rewards.map((r) => r.name).join(', ')}. It waits in Cosmetics when you leave.`) : null),
      enter: () => countUp(big, xp.gained, (v) => `+${v} XP`),
    });
  }
  const saveNote = h('p.dim.rr-save-note', { role: 'status' });
  const saveBtn = save ? h('button.btn.rr-save-btn', {
    type: 'button',
    onclick: () => {
      const kept = save();
      sound.play(kept ? 'click' : 'deny');
      saveBtn.disabled = true;
      saveNote.textContent = kept ? `Saved as ${kept}. Pick it from the build menu to fly it again.` : 'Could not save it as a build.';
    },
  }, 'Save as build') : null;
  if (save) saveNote.textContent = 'Keep the parts you picked this run, level by level, as a build.';
  else if (buildsFull) saveNote.textContent = 'Your build slots are full: delete one in the hangar to save a run as a build.';
  steps.push({
    key: 'overview', label: 'Overview',
    el: h('section.rr-step.rr-step-overview',
      h('header.rr-head',
        h('div', h('p.rr-kicker', 'Run report'), h('h2.rr-hero', 'Run over')),
        over.place ? h('p.rr-place', { title: 'Where this run sits on the best-runs board' }, h('span.lbl', 'Best runs'), h('b.num', `#${over.place}`)) : null),
      h('dl.rr-stats',
        stat('Score', score(over.score), '.is-big'),
        stat('Kills', String(over.kills ?? 0)),
        stat('Deaths', String(over.deaths ?? lives.length)),
        stat('Best streak', `×${over.bestStreak ?? 0}`),
        stat('Dealt / taken', `${Math.round(dealt)} / ${Math.round(taken)}`, '.is-dmg'),
        stat('Time', clock(over.seconds))),
      livesPanel(lives, levels),
      (save || buildsFull) ? h('div.rr-save', saveNote, saveBtn) : null),
  });

  // ---- the frame: the step on show, the dots, and the buttons ----
  const stage = h('div.rr-stage');
  const dots = h('ol.rr-dots', { 'aria-hidden': 'true' }, steps.map((s) => h('li', { title: s.label })));
  const nextBtn = h('button.btn.btn-hot.rr-ok', { type: 'button', onclick: () => { sound.play('click'); go(at + 1); } }, 'Continue');
  const okBtn = h('button.btn.btn-hot.rr-ok', { type: 'button', onclick: () => { sound.play('click'); close(() => onLobby?.({ rewards: rewards.length > 0 })); } }, 'Back to lobby');
  const againBtn = h('button.btn.rr-again', { type: 'button', title: 'Stay in this match and start a new run', onclick: () => { sound.play('click'); close(onAgain); } }, `New run at ${plural(range.start, 'point')}`);
  const acts = h('div.rr-acts');
  const box = h('div.rr', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    stage,
    h('div.rr-foot', dots, acts));
  let at = -1;
  function go(i) {
    i = Math.max(0, Math.min(steps.length - 1, i));
    if (i === at) return;
    at = i;
    const s = steps[i];
    stage.replaceChildren(s.el);
    scrim.dataset.tint = s.tint || '';
    s.el.classList.remove('is-in'); void s.el.offsetWidth; s.el.classList.add('is-in');
    [...dots.children].forEach((d, k) => { d.classList.toggle('is-on', k === i); d.classList.toggle('is-done', k < i); });
    const last = i === steps.length - 1;
    acts.replaceChildren(...(last ? [againBtn, okBtn] : [nextBtn]));
    if (!last) nextBtn.textContent = `Continue: ${steps[i + 1].label}`;
    (last ? okBtn : nextBtn).focus({ preventScroll: true });
    s.enter?.();
  }

  // A wash step moves on with a click anywhere on it.
  stage.addEventListener('click', () => { if (steps[at]?.tint && at < steps.length - 1) { sound.play('click'); go(at + 1); } });
  const scrim = h('div.scrim.rr-scrim', {
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (at < steps.length - 1) go(steps.length - 1); else close(onAgain);
      } else if (e.key === 'Tab') {
        // Focus stays in the screen: round its keys.
        const keys = [...box.querySelectorAll('button:not([disabled])')];
        const i = keys.indexOf(document.activeElement);
        e.preventDefault();
        keys[(i + (e.shiftKey ? -1 : 1) + keys.length) % keys.length]?.focus();
      }
    },
  }, box);
  layer.append(scrim);
  document.body.classList.add('is-run-report');
  go(0);
  let open = true;
  // then: what to do once it is gone (Back to lobby, Run again, Cosmetics...). Closed any other way: Run again.
  function close(then = onAgain) {
    if (!open) return;
    open = false;
    scrim.remove();
    document.body.classList.remove('is-run-report');
    if (before?.isConnected) before.focus?.({ preventScroll: true });
    then?.();
  }
  return close;
}
