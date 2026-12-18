// The Cosmetics page of the shell (shared/cosmetics.js has the rules): the pilot's XP on the track, what they wear and
// what else they own (one row of choices per slot, a preview of their name tag over it), the track's rewards row by
// row, and the service record. A reward that has been reached is claimed here; the claim drops its items into the
// inventory with a burst and a chime, and offers to wear them at once.
//
//   createCosmetics({ api, getUser, getLoadout, onCreateAccount, onState }) -> { el, refresh(), state, setActive(on) }
//     getLoadout()     the build fitted in the hangar: shown beside the inventory in what the pilot wears (the
//                      hangar's own preview, ui/preview.js, which follows ui/theme.js's look as it changes)
//     onState(state)   after every load, claim and equip: { xp, runs, kills, claimed, drawn, owned, equipped } or null (a
//                      guest). main.js themes the site from it and counts the claimable rewards for the sidebar.
//
//   itemSwatch(id, color)     a small picture of an item (the run-over screen shows the same)
//   rewardRow(...)            (internal) a track or service-record row
import { h, clear, hex, reducedMotion } from './dom.js';
import { sound } from '../sound.js';
import { levelBadgeURL } from './levelbadge.js';
import { contextMenu } from './contextmenu.js';
import { styledName, sigilSVG, drawEmote, drawRankEmote } from './nametag.js';
import { rankOf } from '/shared/rank.js';
import { RANK_COLORS } from '/shared/rankart.js';
import { rankBadgeURL } from './rankbadge.js';
import { createPreview } from './preview.js';
import { createEmoteWheel, mousePos } from './emotewheel.js';
import {
  ITEMS, SLOTS, SLOT_IDS, TRACK, MILESTONES, EMOTES, PACKS, MASTERY, MASTERY_RULES, packLeft, progressOf, trackState, claimable, DEFAULT_ACCENT, paintFinish, mixColor,
} from '/shared/cosmetics.js';
import { PARTS } from '/shared/parts/index.js';

// The weapons, in the order the hangar lists them: each has a mastery skin (shared/cosmetics.js MASTERY).
const WEAPONS = Object.values(PARTS).filter((P) => P.meta?.slot === 'weapon').map((P) => P.meta);
const ROMAN = ['I', 'II', 'III'];

// Little line drawings for the effects (trails, wreck effects, kill marks), 24 x 24, stroked; and each one's colour
// ('accent': the wearer's).
const SVG_NS = 'http://www.w3.org/2000/svg';
const FX_ICONS = {
  trail: 'M3 12h10M5 7.5h8M5 16.5h8M15 12l6-4.5v9z',
  wreck: 'M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8',
  mark: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7',
};
const FX_COLORS = {
  'trail-smoke': '#7a7470', 'trail-sparks': '#ffd25e', 'trail-ion': 'accent', 'trail-embers': '#ff7a2a',
  'wreck-confetti': 'accent', 'wreck-breach': '#ffffff', 'wreck-blackout': '#4a4f58',
  'mark-ring': 'accent', 'mark-bolt': '#b8a4ff', 'mark-sigil': '#ffd24a',
  'trail-afterglow': 'accent', 'trail-frost': '#bfe8ff', 'wreck-shockwave': 'accent', 'wreck-payout': '#ffd24a',
  'mark-cross': 'accent', 'mark-pyre': 'accent',
};
function fxIcon(slot, color) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', FX_ICONS[slot]);
  for (const [k, v] of [['fill', 'none'], ['stroke', color], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) path.setAttribute(k, v);
  svg.append(path);
  return svg;
}

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const METAL_FACE = { gunmetal: ['#56627a', '#10141c'], chrome: ['#ffffff', '#6f7a88'], copper: ['#f0ad84', '#7a3e22'], gold: ['#ffe08a', '#9a6a10'], brass: ['#f2d48a', '#7a5a1c'], concrete: ['#b3b0a8', '#5c5a55'], hazard: null, heatblue: null, dazzle: null };
const PAINT_ART = new Set(['hazard', 'heatblue', 'dazzle']);   // swatches drawn by css/cosmetics.css, not as two tones

// A small picture of an item. color: the wearer's account colour (signal badge and coat, glow and chrome names).
export function itemSwatch(id, color = DEFAULT_ACCENT) {
  const item = ITEMS[id];
  if (!item) return h('span.cos-sw');
  if (item.slot === 'color') return h('span.cos-sw.cos-sw-color', { style: `--sw:${hex(item.value)}`, 'aria-hidden': 'true' }, h('i'));
  if (item.slot === 'paint') {
    const f = paintFinish(id, color);
    const face = f.tint == null && f.metal in METAL_FACE ? METAL_FACE[f.metal] : (f.tint != null ? [hex(mixColor(f.tint, 0xffffff, 0.25)), hex(mixColor(f.tint, 0x000000, 0.45))] : ['#9aa3ad', '#3a4048']);
    return h(`span.cos-sw.cos-sw-paint${PAINT_ART.has(f.metal) ? `.is-${f.metal}` : ''}${f.metal === 'flake' ? '.is-flake' : ''}`, { style: face ? `--a:${face[0]};--b:${face[1]}` : null, 'aria-hidden': 'true' }, h('i'));
  }
  if (item.slot === 'care') return h(`span.cos-sw.cos-sw-care.is-${id.slice(5)}`, { 'aria-hidden': 'true' }, h('i'));
  if (item.slot === 'tag') return h('span.cos-sw.cos-sw-tag', { 'aria-hidden': 'true' }, styledName('Aa', { color, tag: id }));
  if (item.slot === 'feed' || item.slot === 'decal') return h(`span.cos-sw.cos-sw-sigil.is-${item.slot}`, { 'aria-hidden': 'true' }, sigilSVG(item.sigil, color));
  if (item.slot === 'lights') return h('span.cos-sw.cos-sw-lights', { style: `--sw:${hex(item.reactor ? color : item.value)}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
  if (FX_ICONS[item.slot]) return h('span.cos-sw.cos-sw-fx', { 'aria-hidden': 'true' }, fxIcon(item.slot, FX_COLORS[id] === 'accent' ? hex(color) : FX_COLORS[id]));
  if (item.slot === 'pattern') return h(`span.cos-sw.cos-sw-pat.is-${item.pattern}`, { 'aria-hidden': 'true' }, h('i'));
  if (item.slot === 'emote') return id === 'emote-rank'
    ? h('span.cos-sw.cos-sw-emote.is-rank', { 'aria-hidden': 'true' }, h('img', { src: rankBadgeURL(null), alt: '' }))
    : h('span.cos-sw.cos-sw-emote', { 'aria-hidden': 'true' }, EMOTES[id]);
  return h('span.cos-sw.cos-sw-badge', { 'aria-hidden': 'true' }, h('img', { src: levelBadgeURL(8, id, color), alt: '' }));
}

// A pack tier not opened yet: a sealed crate (what comes out is not known until it is claimed).
const packSwatch = () => h('span.cos-sw.cos-sw-pack', { 'aria-hidden': 'true' }, h('i', '?'));

// The pilot's name as it shows over their mech (approximately: the arena draws it on canvas), with their badge.
function tagPreview(name, equipped) {
  const color = equipped.color ? ITEMS[equipped.color].value : DEFAULT_ACCENT;
  return h('div.cos-tagpv', { 'aria-label': 'How your name shows in the arena' },
    equipped.feed ? sigilSVG(ITEMS[equipped.feed].sigil, color) : null,
    h('img', { src: levelBadgeURL(12, equipped.badge || null, color), alt: 'Level 12' }),
    styledName(name, { color, tag: equipped.tag || null }, 'span'));
}

export function createCosmetics({ api, getUser, getLoadout, onCreateAccount, onState } = {}) {
  const el = h('div.cos');
  // The showcase: the pilot's build in what they wear, made once and kept across renders (the canvas the preview
  // draws into must stay the same element). Started the first time the page is opened.
  const showCanvas = h('canvas.cos-show-cv', { 'aria-label': 'Your mech, in what you wear' });
  const showTag = h('div.cos-show-tag');
  // T over the showcase: the emote wheel round the mouse (ui/emotewheel.js), said over the mech in it.
  const showcase = h('figure.cos-show', { tabIndex: 0, 'aria-label': 'Your mech: drag it to throw it, T for emotes' }, showCanvas, showTag,
    h('figcaption.dim', 'Your hangar build, in what you wear. Drag it to throw it about and see your trail; press T for emotes. Wreck effects and kill marks show in a match.'));
  let preview = null;
  let overShow = false;
  showcase.addEventListener('pointerenter', () => { overShow = true; });
  showcase.addEventListener('pointerleave', () => { overShow = false; });
  const myEmoteIds = () => Object.values(ITEMS).filter((i) => i.slot === 'emote' && state?.owned?.includes(i.id)).map((i) => i.id);
  const myRating = () => getUser?.()?.rank?.rating ?? null;
  function sayEmote(id) {
    const text = EMOTES[id];
    if (!text || !preview) return;
    const color = state?.equipped?.color ? ITEMS[state.equipped.color].value : DEFAULT_ACCENT;
    if (id === 'emote-rank') {
      const rating = myRating(), tier = rating == null ? 'unranked' : rankOf(rating).tier;
      drawRankEmote(text, rankBadgeURL(rating), RANK_COLORS[tier] || RANK_COLORS.unranked).then((cv) => preview?.emote(cv, 0.75));
    } else preview.emote(drawEmote(text, color), 0.5);
  }
  const wheel = createEmoteWheel({
    onPick: sayEmote,
    face: (id) => id === 'emote-rank'
      ? h('span.ewheel-face.is-rank', h('img', { src: rankBadgeURL(myRating()), alt: '' }), h('b', EMOTES[id]))
      : h('span.ewheel-face', h('b', EMOTES[id])),
  });
  document.body.append(wheel.el);
  document.addEventListener('keydown', (e) => {
    if (!active || e.code !== 'KeyT' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || wheel.isOpen()) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
    if (!overShow && !showcase.contains(document.activeElement)) return;
    e.preventDefault();
    let { x, y } = mousePos();
    if (!overShow) { const r = showCanvas.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; }
    wheel.open(myEmoteIds(), x, y, e.code);
  });
  // The name tag rides over the mech, as in the arena.
  function placeTag(p) {
    if (!p) { showTag.style.transform = ''; showTag.classList.remove('is-riding'); return; }
    showTag.classList.add('is-riding');
    showTag.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
  }
  function showBuild() {
    let loadout = null;
    try { loadout = getLoadout?.(); } catch { loadout = null; }   // (before the hangar is made)
    if (!loadout) return;
    try {
      preview ??= createPreview(showCanvas, { hd: true, play: true, onCore: placeTag });
      preview.set(loadout);
    } catch (e) { console.warn('[cosmetics] no preview', e); }
  }
  let state = null, loading = null, active = false, err = '';
  const busy = new Set();       // reward ids being claimed, slot ids being changed

  function setState(next) {
    state = next;
    onState?.(state);
    render();
  }

  async function refresh() {
    const user = getUser?.();
    if (!user || user.guest) { setState(null); return; }
    loading ??= api.cosmetics().then((r) => { err = ''; setState(r.cosmetics); }, (e) => { err = e.message || 'Could not load your cosmetics.'; render(); })
      .finally(() => { loading = null; });
    return loading;
  }

  // ---- claim ----
  async function claim(reward, row, btn) {
    if (busy.has(reward.id)) return;
    busy.add(reward.id);
    btn.disabled = true;
    btn.textContent = 'Claiming…';
    try {
      const res = await api.claimReward(reward.id);
      sound.play('claim');
      row.classList.add('is-claiming');
      // The row bursts while the inventory catches up; the popup offers to wear what came out.
      await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 520));
      busy.delete(reward.id);
      setState(res.cosmetics);
      showUnlock(reward, res.items);
    } catch (e) {
      busy.delete(reward.id);
      sound.play('deny');
      err = e.message || 'Could not claim that.';
      render();
    }
  }

  async function equip(slot, item) {
    if (busy.has(slot) || !state) return;
    busy.add(slot);
    // Shown at once; put back if the server says no.
    const was = state.equipped;
    state = { ...state, equipped: { ...was } };
    if (item) state.equipped[slot] = item; else delete state.equipped[slot];
    onState?.(state);
    render();
    try {
      const res = await api.equip(slot, item);
      busy.delete(slot);
      setState(res.cosmetics);
    } catch (e) {
      busy.delete(slot);
      state = { ...state, equipped: was };
      err = e.message || 'Could not change that.';
      onState?.(state);
      render();
    }
  }

  // Wear a tier of a weapon's mastery skin (0: none).
  async function wearSkin(weapon, tier) {
    const key = `skin:${weapon}`;
    if (busy.has(key) || !state) return;
    busy.add(key);
    const was = state.mastery;
    state = { ...state, mastery: { ...was, [weapon]: { ...was[weapon], worn: tier } } };
    onState?.(state);
    render();
    try {
      const res = await api.wearMastery(weapon, tier);
      busy.delete(key);
      setState(res.cosmetics);
    } catch (e) {
      busy.delete(key);
      state = { ...state, mastery: was };
      err = e.message || 'Could not change that.';
      onState?.(state);
      render();
    }
  }

  // Everything that is ready, claimed in one go; the popup lists what came out.
  async function claimAll(rewards) {
    if (busy.has('all') || !rewards.length) return;
    busy.add('all');
    render();
    const items = [];
    let last = null, n = 0;
    try {
      for (const r of rewards) { const res = await api.claimReward(r.id); items.push(...res.items); last = res.cosmetics; n++; }
    } catch (e) { err = e.message || 'Could not claim everything.'; sound.play('deny'); }
    busy.delete('all');
    if (last) { sound.play('claim'); setState(last); showUnlock({ id: 'all', name: `${n} ${n === 1 ? 'reward' : 'rewards'} claimed` }, items); } else render();
  }

  // ---- the unlock popup ----
  let closeUnlock = null;
  function showUnlock(reward, items) {
    closeUnlock?.();
    const before = document.activeElement;
    const color = state?.equipped?.color ? ITEMS[state.equipped.color].value : DEFAULT_ACCENT;
    const doneBtn = h('button.btn', { type: 'button', onclick: () => close() }, 'Done');
    const list = h('ul.cos-unl-items', items.map((id) => {
      const item = ITEMS[id];
      const wearing = () => state?.equipped?.[item.slot] === id;
      const wear = h('button.btn.btn-sm', { type: 'button', onclick: async () => { sound.play('click'); await equip(item.slot, id); wear.textContent = wearing() ? 'Wearing' : 'Wear'; wear.disabled = wearing(); } }, wearing() ? 'Wearing' : 'Wear');
      wear.disabled = wearing();
      return h('li', itemSwatch(id, item.slot === 'color' ? item.value : color),
        h('div', h('b', item.name), h('span.dim', `${SLOTS[item.slot].name} · ${item.desc}`)), wear);
    }));
    const titleId = `cos-unl-${reward.id}`;
    const box = h('div.dialog.cos-unl', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div.cos-unl-burst', { 'aria-hidden': 'true' }),
      h('div.dialog-b',
        h('p.lbl', reward.pack ? 'Pack opened' : 'Unlocked'),
        h('h2', { id: titleId }, reward.pack && items.length ? ITEMS[items[0]].name : reward.name),
        h('p.dialog-text', reward.pack
          ? (items.length ? `Drawn from the ${reward.name}: ${packLeft(reward.pack, state?.owned).length} of ${PACKS[reward.pack].pool.length} still in it. Added to your inventory.` : 'You already own everything in this pack.')
          : items.length > 1 ? 'Added to your inventory. Wear one now, or pick later from Inventory.' : 'Added to your inventory.'),
        list,
        h('div.row', doneBtn)));
    const scrim = h('div.scrim.cos-unl-scrim', {
      onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } },
      onpointerdown: (e) => { if (e.target === scrim) close(); },
    }, box);
    document.getElementById('overlays').append(scrim);
    (list.querySelector('button:not([disabled])') || doneBtn).focus({ preventScroll: true });
    function close() {
      scrim.remove();
      closeUnlock = null;
      if (before?.isConnected) before.focus?.({ preventScroll: true });
    }
    closeUnlock = close;
  }

  // ---- render ----
  function rewardRow(reward, stats, claimedSet, kind) {
    const p = progressOf(reward, stats), claimed = claimedSet.has(reward.id), ready = p.done && !claimed && stats.signedIn;
    const color = stats.color;
    const need = kind === 'track' ? `${fmt(reward.xp)} XP` : `${fmt(reward.need)} ${reward.stat === 'runs' ? 'runs' : 'kills'}`;
    const row = h(`li.cos-row${claimed ? '.is-claimed' : ready ? '.is-ready' : p.done ? '' : '.is-locked'}`);
    let act;
    if (claimed) act = h('span.cos-done', h('span.cos-check', { 'aria-hidden': 'true' }), 'Claimed');
    else if (ready) {
      act = h('button.btn.btn-hot.cos-claim', { type: 'button', 'aria-label': `Claim ${reward.name}` }, busy.has(reward.id) ? 'Claiming…' : 'Claim');
      act.addEventListener('click', () => claim(reward, row, act));
      if (busy.has(reward.id)) act.disabled = true;
      contextMenu(row, () => [{ label: `Claim ${reward.name}`, disabled: act.disabled, run: () => claim(reward, row, act) }]);
    } else {
      const frac = Math.min(1, p.have / p.need);
      act = h('div.cos-prog', h('span.num', `${fmt(Math.min(p.have, p.need))} / ${fmt(p.need)}`),
        h('span.gauge', { role: 'meter', 'aria-label': `Progress to ${reward.name}`, 'aria-valuemin': '0', 'aria-valuemax': String(p.need), 'aria-valuenow': String(Math.min(p.have, p.need)) },
          h('i', { style: { width: `${frac * 100}%` } })));
    }
    // A pack tier: sealed until it is claimed, then what it drew.
    const got = reward.pack && claimed ? stats.drawn?.[reward.id] : null;
    const shown = reward.pack ? (ITEMS[got] ? [got] : []) : reward.items;
    let line = reward.desc;
    if (reward.pack) {
      const pool = PACKS[reward.pack].pool, have = pool.length - packLeft(reward.pack, stats.owned).length;
      line = claimed ? (ITEMS[got] ? `You drew ${ITEMS[got].name}: ${ITEMS[got].desc}` : 'Opened.') : `${reward.desc} You have ${have} of its ${pool.length}.`;
    }
    row.append(
      h('span.cos-tier.num', kind === 'track' ? String(TRACK.indexOf(reward) + 1) : '★'),
      h('span.cos-sws', reward.pack && !shown.length ? packSwatch() : shown.map((id) => itemSwatch(id, ITEMS[id].slot === 'color' ? ITEMS[id].value : color))),
      h('div.cos-rt', h('b', reward.name), h('span.dim', line), h('span.cos-need.lbl', need)),
      h('div.cos-act', act));
    return row;
  }

  // The inventory: one panel, a tab for each slot (and the weapon skins, and the emotes), so the page is not a wall
  // of cards. The tab shown is kept across renders; it starts on the first thing the pilot has something for.
  let tab = null;
  function inventory(name) {
    const owned = new Set(state.owned), eq = state.equipped, mastery = state.mastery || {};
    const color = eq.color ? ITEMS[eq.color].value : DEFAULT_ACCENT;
    const of = (slot) => { const all = Object.values(ITEMS).filter((i) => i.slot === slot); return { all, mine: all.filter((i) => owned.has(i.id)) }; };
    const tabs = [
      { id: 'skins', name: 'Weapon skins', have: Object.keys(mastery).length, total: WEAPONS.length },
      ...[...SLOT_IDS, 'emote'].map((slot) => ({ id: slot, name: SLOTS[slot].name, have: of(slot).mine.length, total: of(slot).all.length })),
    ];
    tab ??= (tabs.find((t) => t.have) || tabs[1]).id;
    const tabRow = h('div.cos-tabs', { role: 'tablist', 'aria-label': 'Inventory' }, tabs.map((t) => h(`button.cos-tab${t.id === tab ? '.is-sel' : ''}${t.have ? '' : '.is-none'}`, {
      type: 'button', role: 'tab', 'aria-selected': String(t.id === tab), onclick: () => { if (tab !== t.id) { sound.play('click'); tab = t.id; render(); } },
    }, t.name, h('span.num', `${t.have}/${t.total}`))));

    let panel;
    if (tab === 'skins') {
      // A weapon's skin: its three tiers as pips. An earned tier is worn with a click; the worn one comes off with another.
      const cell = (w) => {
        const m = mastery[w.id], disabled = busy.has(`skin:${w.id}`);
        return h(`li.cos-skin${m ? '' : '.is-none'}`, h('span.cos-skin-n', w.name),
          h('span.cos-pips', MASTERY.map((t) => {
            const earned = !!m && m.tier >= t.tier, on = earned && m.worn === t.tier;
            return h(`button.cos-pip${on ? '.is-sel' : ''}`, {
              type: 'button', disabled: !earned || disabled, 'aria-pressed': String(on),
              title: earned ? `${t.name}: ${on ? 'worn (click to take off)' : 'click to wear'}` : `${t.name}: ${t.kills} kills in one life`,
              'aria-label': `${w.name}, ${t.name}${earned ? (on ? ', worn' : '') : ', not earned'}`,
              onclick: () => { sound.play('click'); wearSkin(w.id, on ? 0 : t.tier); },
            }, ROMAN[t.tier - 1]);
          })));
      };
      const mine = WEAPONS.filter((w) => mastery[w.id]), rest = WEAPONS.filter((w) => !mastery[w.id]);
      panel = [
        h('p.dim.cos-hint', `Earned with the weapon itself: ${MASTERY.map((t) => `${t.kills} kills for ${t.name}`).join(', ')}, in one life, in a ranked lobby, with at least ${MASTERY_RULES.victims} different pilots among them. A kill counts for every weapon you are carrying.`),
        mine.length ? h('ul.cos-skins', mine.map(cell)) : null,
        h('ul.cos-skins', rest.map(cell)),
      ];
    } else if (tab === 'emote') {
      // Emotes are owned, not worn: all of them are on the picker in a match.
      const { mine } = of('emote');
      panel = mine.length
        ? [h('ul.cos-picks', mine.map((i) => h('li.cos-emote', { title: i.desc }, itemSwatch(i.id, color), h('span.cos-pick-t', i.name)))),
          h('p.dim.cos-hint', 'Press T in a match (rebind it in Controls) and pick one by number.')]
        : h('p.cos-empty.dim', 'Said over your mech in a match. Earn them on the track below.');
    } else {
      const slot = tab, { mine } = of(slot);
      const choice = (id, label, swatch) => {
        const on = (eq[slot] ?? null) === id;
        const pick = h(`button.cos-pick${on ? '.is-sel' : ''}`, {
          type: 'button', 'aria-pressed': String(on), title: label, disabled: busy.has(slot),
          onclick: () => { if (!on) { sound.play('click'); equip(slot, id); } },
        }, swatch, h('span.cos-pick-t', label));
        // Right-click: wear it, or (worn, and not the default) take it off.
        contextMenu(pick, () => (busy.has(slot) ? null : [
          { label: on ? `Wearing ${label}` : `Wear ${label}`, disabled: on, run: () => { sound.play('click'); equip(slot, id); } },
          on && id != null ? { label: `Take off (back to default)`, run: () => { sound.play('click'); equip(slot, null); } } : null,
        ]));
        return h('li', pick);
      };
      panel = [
        h('p.dim.cos-hint', SLOTS[slot].desc),
        mine.length
          ? h('ul.cos-picks', choice(null, 'Default', h('span.cos-sw.cos-sw-none', { 'aria-hidden': 'true' })), mine.map((i) => choice(i.id, i.name, itemSwatch(i.id, slot === 'color' ? i.value : color))))
          : h('p.cos-empty.dim', 'Nothing here yet. Earn one on the track below.'),
      ];
    }
    clear(showTag);
    showTag.append(tagPreview(name, eq));
    return h('section.cos-inv', { 'aria-labelledby': 'cos-inv-h' },
      h('div.cos-sec-h', h('h2.lbl', { id: 'cos-inv-h' }, 'Inventory')),
      h('div.cos-inv-grid', showcase, h('div.cos-slots', tabRow, h('section.cos-slot', { role: 'tabpanel', 'aria-label': tabs.find((t) => t.id === tab).name }, panel))));
  }

  function render() {
    const user = getUser?.();
    clear(el);
    if (!user) return;
    const signedIn = !user.guest && !!state;
    const xp = state?.xp ?? 0;
    const stats = { xp, runs: state?.runs ?? 0, kills: state?.kills ?? 0, signedIn, drawn: state?.drawn ?? {}, owned: state?.owned ?? [], color: state?.equipped?.color ? ITEMS[state.equipped.color].value : DEFAULT_ACCENT };
    const claimedSet = new Set(state?.claimed ?? []);
    const ts = trackState(xp);
    const ready = signedIn ? claimable(stats, claimedSet).length : 0;

    // The header: where the pilot is on the track.
    el.append(h('header.cos-head',
      h('div.cos-lvl', h('span.lbl', 'Track tier'), h('b.num', `${ts.tier}`), h('span.dim.num', `of ${TRACK.length}`)),
      h('div.cos-xp',
        h('div.cos-xp-t', h('span.num', `${fmt(xp)} XP`), h('span.dim', ts.next ? `${fmt(ts.next.xp - xp)} to ${ts.next.name}` : 'The whole track is yours.')),
        h('span.gauge.cos-xp-bar', { role: 'meter', 'aria-label': 'XP to the next tier', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(ts.frac * 100)) }, h('i', { style: { width: `${ts.frac * 100}%` } }))),
      h('dl.cos-stat', h('div', h('dt.lbl', 'Runs'), h('dd.num', fmt(stats.runs))), h('div', h('dt.lbl', 'Kills'), h('dd.num', fmt(stats.kills)))),
      ready ? h('p.cos-ready', { role: 'status' }, h('i', { 'aria-hidden': 'true' }), `${ready} ${ready === 1 ? 'reward' : 'rewards'} to claim`) : null));

    if (err) el.append(h('p.error', { role: 'alert' }, err));

    if (user.guest) {
      el.append(h('section.cos-guest',
        h('p', h('b', 'Cosmetics belong to accounts.'), ' Every run earns XP for the track: a reactor colour after your first, then paints, name styles and level badges. Guests’ XP is not kept.'),
        h('button.btn.btn-hot', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account')));
    } else if (state) el.append(inventory(user.name));
    else if (!err) el.append(h('p.dim.cos-loading', 'Loading…'));

    el.append(
      h('section.cos-track', { 'aria-labelledby': 'cos-track-h' },
        h('div.cos-sec-h', h('h2.lbl', { id: 'cos-track-h' }, 'Track'), h('span.dim', 'XP from every run: finishing it, each kill, its score. Past the named tiers, packs: each draws one item you do not have.')),
        rowsOf(TRACK, stats, claimedSet, 'track')),
      h('section.cos-track', { 'aria-labelledby': 'cos-rec-h' },
        h('div.cos-sec-h', h('h2.lbl', { id: 'cos-rec-h' }, 'Service record'), h('span.dim', 'For runs played to the end and wrecks made, however long it takes.')),
        rowsOf(MILESTONES, stats, claimedSet, 'record')));
  }

  // A list of rewards, trimmed to what is new: those ready to claim and the next few ahead. What is claimed, and what
  // lies further on, is a click away.
  const NEXT_SHOWN = 2, READY_SHOWN = 3;
  const expand = { track: { claimed: false, more: false, ready: false }, record: { claimed: false, more: false, ready: false } };
  function rowsOf(list, stats, claimedSet, kind) {
    const ex = expand[kind];
    const claimed = list.filter((r) => claimedSet.has(r.id));
    const open = list.filter((r) => !claimedSet.has(r.id));
    const reached = open.filter((r) => progressOf(r, stats).done), ahead = open.filter((r) => !progressOf(r, stats).done);
    const shownAhead = ex.more ? ahead : ahead.slice(0, NEXT_SHOWN);
    const canClaim = stats.signedIn ? reached : [], shownReady = ex.ready ? reached : reached.slice(0, READY_SHOWN);
    const shown = new Set([...(ex.claimed ? claimed : []), ...shownReady, ...shownAhead]);
    const toggle = (key, label) => h('button.btn.btn-sm.cos-more', { type: 'button', 'aria-expanded': String(ex[key]), onclick: () => { ex[key] = !ex[key]; render(); } }, label);
    const all = canClaim.length > 1 ? h('button.btn.btn-sm.btn-hot.cos-more', { type: 'button', disabled: busy.has('all'), onclick: () => claimAll(canClaim) }, busy.has('all') ? 'Claiming…' : `Claim all ${canClaim.length}`) : null;
    const tools = [
      all,
      reached.length > READY_SHOWN ? toggle('ready', ex.ready ? 'Show fewer to claim' : `Show ${reached.length - READY_SHOWN} more to claim`) : null,
      claimed.length ? toggle('claimed', ex.claimed ? 'Hide claimed' : `Show ${claimed.length} claimed`) : null,
      ahead.length > NEXT_SHOWN ? toggle('more', ex.more ? 'Show fewer' : `Show ${ahead.length - NEXT_SHOWN} more ahead`) : null,
    ].filter(Boolean);
    return [
      shown.size ? h('ol.cos-rows', list.filter((r) => shown.has(r)).map((r) => rewardRow(r, stats, claimedSet, kind))) : h('p.dim.cos-empty', 'All claimed.'),
      tools.length ? h('div.cos-more-row', tools) : null,
    ];
  }

  return {
    el,
    refresh,
    render,
    get state() { return state; },
    setActive(on) { active = on; if (on) { refresh(); showBuild(); } else wheel.close(); },
    get active() { return active; },
    showUnlock,
  };
}
