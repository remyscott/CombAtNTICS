// The Builds page: the top ten of the standings, each with the whole build their best run was flown with (a loadout
// for every level they reached), and a button that copies it into the pilot's own builds (and puts it in use).
// Beside the list (above it on a narrow page) the mech itself, drawn as the hangar draws it (ui/preview.js), at one
// step of one pilot's build: pick a card or one of its levels, or step through the levels with the arrows (or the
// arrow keys) or Play, which walks the whole run a level at a time and loops.
//
//   createBuildsPage({ api, onProfile, onCopy }) -> { el, refresh(), setActive(on) }
//     api.topBuilds(limit)  GET /api/builds/top: { ranks: [{ place, name, rating, bot, look, best: { score, perLife, lives, kills, plan } }] }
//                     plan: { levels: { level: loadout } } or null (no build kept with that run)
//     onProfile(row)  a pilot's name was picked
//     onCopy(row)     copy row.best.plan -> { ok, text } a line to show under the card
//     refresh()       fetch the board again (main.js: each time the page opens)
//     setActive(on)   the page is showing or not: Play stops when it goes
// Styles: css/builds.css.
import { h, clear, reducedMotion } from './dom.js';
import { sound } from '../sound.js';
import { buildIcons } from './icons.js';
import { rankClass, rankBadge, rankTip } from './rankbadge.js';
import { styledName } from './nametag.js';
import { createPreview } from './preview.js';

const TOP = 10;
const STEP_MS = 1600;   // Play: how long each level shows
const score = (n) => (Math.round(n * 100) / 100).toFixed(2);
const levelsOf = (r) => (r.best?.plan ? Object.entries(r.best.plan.levels).map(([k, l]) => [Number(k), l]).sort((a, b) => a[0] - b[0]) : []);

export function createBuildsPage({ api, onProfile, onCopy } = {}) {
  let token = 0;
  let cards = [];            // [{ row, levels, el, steps: [li button] }]
  let sel = -1, step = 0;    // the card shown, and its level (an index into its levels)
  let preview = null, timer = 0;

  // ---- the preview: the mech, whose build it is, the levels to step through ----
  const canvas = h('canvas.bld-show-cv', { 'aria-hidden': 'true' });
  const who = h('p.bld-show-who');
  const lvNow = h('span.bld-show-lv.num');
  const parts = h('div.bld-show-parts');
  const prevBtn = h('button.bld-step-btn', { type: 'button', 'aria-label': 'Previous level', onclick: () => { stop(); go(step - 1, true); } }, '‹');
  const nextBtn = h('button.bld-step-btn', { type: 'button', 'aria-label': 'Next level', onclick: () => { stop(); go(step + 1, true); } }, '›');
  const playBtn = h('button.btn.btn-sm.bld-play', { type: 'button', 'aria-pressed': 'false', onclick: () => (timer ? stop() : play()) }, 'Play');
  const track = h('ol.bld-track', { 'aria-label': 'Levels of this build' });
  const show = h('figure.bld-show', { tabIndex: 0, 'aria-label': 'Build preview: the arrow keys step through the levels' },
    canvas,
    h('figcaption',
      h('div.bld-show-head', who, lvNow),
      parts,
      h('div.bld-stepper', prevBtn, track, nextBtn, playBtn)));
  show.hidden = true;
  show.addEventListener('keydown', (e) => {
    if (sel < 0) return;
    const n = cards[sel].levels.length;
    const to = { ArrowLeft: step - 1, ArrowRight: step + 1, Home: 0, End: n - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    stop();
    go(to, true);
  });

  const list = h('ol.bld-l');
  const el = h('section.bld', { 'aria-label': 'Top builds' },
    h('header.bld-head',
      h('h1', 'Builds'),
      h('p.dim', `The top ${TOP} pilots and the build of their best run, level by level. Copy one to fly and change it in the Hangar.`)),
    h('div.bld-grid', show, list));

  const note = (text, action = null) => { cards = []; sel = -1; show.hidden = true; stop(); clear(list).append(h('li.bld-note', h('p', text), action)); };

  // Card i at level index s: lit in the list, drawn in the preview, its levels on the track.
  function select(i, s = 0, click = false) {
    const c = cards[i];
    if (!c || !c.levels.length) return;
    if (click) sound.play('click');
    if (i !== sel) {
      cards[sel]?.el.classList.remove('is-sel');
      sel = i;
      c.el.classList.add('is-sel');
      who.replaceChildren(h('b', `#${c.row.place}`), ' ', c.row.look ? styledName(c.row.name, c.row.look) : c.row.name);
      clear(track).append(...c.levels.map(([lv], k) => h('li', h('button.bld-track-b.num', {
        type: 'button', 'aria-label': `Level ${lv}`, onclick: () => { stop(); go(k, true); },
      }, String(lv)))));
      playBtn.disabled = c.levels.length < 2;
      // On a narrow page the preview sits above the list: bring it back when a card picked down the list changes it.
      if (click && !show.hidden && show.getBoundingClientRect().bottom < 0) {
        show.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    }
    go(s, click);
  }
  // Level index s of the card shown (wrapping round), drawn.
  function go(s, click = false) {
    const c = cards[sel];
    if (!c) return;
    const n = c.levels.length;
    step = ((s % n) + n) % n;
    if (click) sound.play('click');
    const [lv, loadout] = c.levels[step];
    lvNow.textContent = `Level ${lv} · ${step + 1} of ${n}`;
    parts.replaceChildren(buildIcons(loadout));
    track.querySelectorAll('.bld-track-b').forEach((b, k) => b.setAttribute('aria-current', k === step ? 'step' : 'false'));
    // A long run's track scrolls sideways: keep the level shown in it (without moving the page).
    const cur = track.children[step];
    if (cur && track.scrollWidth > track.clientWidth) {
      const t = track.getBoundingClientRect(), b = cur.getBoundingClientRect();
      if (b.left < t.left || b.right > t.right) track.scrollLeft += b.left - t.left - (t.width - b.width) / 2;
    }
    c.steps.forEach((b, k) => b.setAttribute('aria-current', k === step ? 'step' : 'false'));
    prevBtn.disabled = nextBtn.disabled = n < 2;
    show.hidden = false;
    try {
      preview ??= createPreview(canvas, { hd: true });
      preview.set(loadout);
    } catch (e) { console.warn('[builds] no preview', e); }
  }
  function play() {
    if (sel < 0 || cards[sel].levels.length < 2) return;
    sound.play('click');
    playBtn.textContent = 'Pause';
    playBtn.setAttribute('aria-pressed', 'true');
    if (step === cards[sel].levels.length - 1) go(0);
    timer = setInterval(() => (el.offsetParent ? go(step + 1) : stop()), reducedMotion() ? STEP_MS * 1.5 : STEP_MS);
  }
  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = 0;
    playBtn.textContent = 'Play';
    playBtn.setAttribute('aria-pressed', 'false');
  }

  function card(r, i) {
    const levels = levelsOf(r);
    const status = h('p.bld-status', { role: 'status' });
    const copy = h('button.btn.btn-hot.btn-sm', {
      type: 'button', disabled: !levels.length,
      onclick: (e) => {
        e.stopPropagation();
        const res = onCopy?.(r) || { ok: false, text: 'Could not copy that build.' };
        sound.play(res.ok ? 'click' : 'deny');
        status.textContent = res.text;
        status.classList.toggle('is-bad', !res.ok);
      },
    }, 'Copy build');
    const name = h('button.bld-name', {
      type: 'button', class: rankClass(r.rating), title: rankTip(r.rating),
      onclick: (e) => { e.stopPropagation(); sound.play('click'); onProfile?.(r); },
    }, rankBadge(r.rating, { tip: false }), h('span.bld-name-t', r.look ? styledName(r.name, r.look) : r.name));
    const kills = r.best ? `${r.best.kills} ${r.best.kills === 1 ? 'kill' : 'kills'}` : '';
    // Each level is a button: it shows this build at that step.
    const steps = levels.map(([lv, l], k) => h('button.bld-lv-b', {
      type: 'button', 'aria-label': `Preview ${r.name}’s build at level ${lv}`,
      onclick: (e) => { e.stopPropagation(); stop(); select(i, k, true); },
    }, h('span.bld-lv-n.num', `Lv ${lv}`), buildIcons(l, { title: false })));
    const el = h(`li.bld-c${levels.length ? '.has-plan' : ''}`,
      h('div.bld-top',
        h('span.bld-place.num', String(r.place)),
        h('div.bld-who', name, r.bot ? h('span.bld-bot', 'bot') : null),
        h('dl.bld-stats',
          h('div', h('dt.lbl', 'Rating'), h('dd.num', String(Math.round(r.rating)))),
          h('div', h('dt.lbl', 'Best run'), h('dd.num', { title: 'Points per life' }, r.best?.perLife != null ? score(r.best.perLife) : '–', r.best ? h('small.dim', ` · ${kills}`) : null))),
        copy),
      levels.length
        ? h('ol.bld-lv', { 'aria-label': `${r.name}’s build by level` }, steps.map((b) => h('li', b)))
        : h('p.bld-none.dim', 'No build was kept with this run.'),
      status);
    // Anywhere else on the card: show it from its first level.
    if (levels.length) el.addEventListener('click', () => { if (sel !== i) { stop(); select(i, 0, true); } });
    return { row: r, levels, el, steps };
  }

  async function refresh() {
    const mine = ++token;
    if (!cards.length) note('Loading the top builds…');
    try {
      const page = await api.topBuilds(TOP);
      if (mine !== token) return;
      const rows = Array.isArray(page?.ranks) ? page.ranks : [];
      if (!rows.length) { note('Nobody is ranked yet. A pilot is placed when their first run ends.'); return; }
      // The same pilot stays in the preview across a refresh, at the same level when it is still there.
      const was = cards[sel]?.row.name, wasLv = cards[sel]?.levels[step]?.[0];
      stop();
      cards = rows.map(card);
      sel = -1;
      clear(list).append(...cards.map((c) => c.el));
      const keep = cards.findIndex((c) => c.row.name === was && c.levels.length);
      const at = keep >= 0 ? keep : cards.findIndex((c) => c.levels.length);
      if (at < 0) { show.hidden = true; return; }
      select(at, Math.max(0, cards[at].levels.findIndex(([lv]) => lv === wasLv)));
    } catch (e) {
      if (mine !== token || cards.length) return;   // a failed refresh keeps the board it already has
      note(`Could not load the builds: ${e.message || 'the server did not answer'}`,
        h('button.btn.btn-sm', { type: 'button', onclick: () => refresh() }, 'Try again'));
    }
  }

  return { el, refresh, setActive: (on) => { if (!on) stop(); } };
}
