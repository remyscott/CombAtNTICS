// The Cosmetics page of the shell (shared/cosmetics.js has the rules): the pilot's XP on the track, what they wear and
// what else they own (one row of choices per slot, a preview of their name tag over it), the track's rewards row by
// row, and the service record. A reward that has been reached is claimed here; the claim drops its items into the
// inventory with a burst and a chime, and offers to wear them at once.
//
// The inventory's showcase follows what the pilot is looking at, so nothing has to be owned (or fitted in the hangar)
// to be seen. Two pieces of state say what it shows:
//   trying   what is selected or pinned: { weapon, tier } (a weapon and a skin tier on the Weapon skins tab; the
//            hangar build with that one weapon fitted) or { slot, item } (a choice pinned by clicking one not owned)
//   hover    { slot, item } while the pointer or focus is on a choice (debounced; leaving falls back to `trying`)
// cur() = hover ?? trying; the loadout and the look override the preview is given both derive from it, and nothing
// trying means the hangar build in what is worn, as before. Hover must never call render() (it would destroy the
// element being hovered): it repaints the status line, the name tag and the preview in place (applyTrying).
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
  lookOf, masteryWorn, itemSource,
} from '/shared/cosmetics.js';
import { PARTS, rootOf, normalizeLoadout } from '/shared/parts/index.js';

// The weapons, in the order the hangar lists them: each has a mastery skin (shared/cosmetics.js MASTERY).
const WEAPONS = Object.values(PARTS).filter((P) => P.meta?.slot === 'weapon').map((P) => P.meta);
const ROMAN = ['I', 'II', 'III'];
// A weapon's family is its root's name (a Greatsword is under Sword), so 52 weapons read as a dozen groups.
const familyOf = (w) => PARTS[rootOf(w.id)]?.meta?.name || w.name;
// The inventory's tabs, in groups: what each one dresses. (A tab id is a slot, or 'skins'.)
const TAB_GROUPS = [
  ['Weapons', ['skins', 'paint', 'lights']],
  ['Hull', ['color', 'care', 'pattern', 'decal']],
  ['Name', ['tag', 'badge', 'feed']],
  ['Effects', ['trail', 'wreck', 'mark', 'emote']],
];
const TAB_LABEL = { skins: 'Weapon skins' };
// Slots whose try-on shows in the name tag over the mech, not on the mech.
const TAG_SLOTS = new Set(['tag', 'badge', 'feed']);
const TRY_DELAY = 120;
// Tabs whose item is painted on a weapon, where a worn mastery skin covers it.
const SKIN_TABS = new Set(['paint', 'lights']);
// Where a locked item comes from, one short line (shared/cosmetics.js itemSource).
function sourceLine(id) {
  const s = itemSource(id);
  if (!s) return 'Not available yet';
  if (s.kind === 'track') return `Track tier ${s.tier}`;
  if (s.kind === 'record') return `Service record: ${fmt(s.need)} ${s.stat === 'runs' ? 'runs' : 'kills'}`;
  return `${s.name}, track tier ${s.tier}`;
}
// Locked items in the order they come: by the XP they need, the service record after.
const sourceRank = (id) => { const s = itemSource(id); return !s ? 1e12 : s.kind === 'track' ? s.xp : s.kind === 'record' ? 1e9 + s.need : 2e9 + s.xp; };

// Little line drawings for the effects (trails, wreck effects, kill marks), 24 x 24, stroked; and each one's colour
// ('accent': the wearer's).
const SVG_NS = 'http://www.w3.org/2000/svg';
const FX_ICONS = {
  trail: 'M3 12h10M5 7.5h8M5 16.5h8M15 12l6-4.5v9z',
  wreck: 'M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8',
  mark: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7',
  lock: 'M7.5 11V8a4.5 4.5 0 0 1 9 0v3M5 11h14v9H5z',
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
  // What the showcase is showing (kept in place, never rebuilt) and the way back to the pilot's own build.
  const showMsg = h('span.cos-show-msg');
  const showBack = h('button.btn.btn-sm', { type: 'button', hidden: true, onclick: () => { sound.play('click'); resetTry(); } }, 'Back to my build');
  const showHint = h('figcaption.dim');
  // T over the showcase: the emote wheel round the mouse (ui/emotewheel.js), said over the mech in it.
  const showcase = h('figure.cos-show', { tabIndex: 0, 'aria-label': 'Your mech: drag it to throw it, T for emotes' },
    h('div.cos-show-st', showMsg, showBack), h('div.cos-show-stage', showCanvas, showTag), showHint);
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
  let state = null, loading = null, active = false, err = '';
  let noSkin = false, trying = null, hover = null, aimed = null, aimT = null, pilotName = '', entered = null, shownKey = null, tab = null;

  // ---- what the showcase shows ----
  const cur = () => hover || trying;
  // The hangar build as it is, or with one weapon alone on it: the same body, material, modules and size, its own mods
  // dropped (they belong to the weapon that was there). The budget is lifted: the preview draws what it is given, and
  // normalizeLoadout would otherwise step a costly weapon down its tree to fit the rest.
  function buildFor(base, c) {
    if (!c?.weapon) return base;
    const { weapon0, weapon1, ...mods } = base.mods || {};
    try { return normalizeLoadout({ ...base, weapons: [c.weapon, 'none'], mods }, Infinity); } catch { return base; }
  }
  // The look the preview dresses its mech in: null when nothing is being tried (then it follows what is worn).
  function lookNow() {
    const c = cur();
    if (!c || !state) return null;
    if (noSkin && !c.weapon && SKIN_TABS.has(tab)) return { ...lookOf(triedEquipped()), skins: null };
    const eq = { ...state.equipped };
    if (c.slot) { if (c.item) eq[c.slot] = c.item; else delete eq[c.slot]; }
    return { ...lookOf(eq), skins: masteryWorn(c.weapon ? { [c.weapon]: { worn: c.tier } } : state.mastery) };
  }
  const triedEquipped = () => { const c = cur(), eq = { ...(state?.equipped || {}) }; if (c?.slot) { if (c.item) eq[c.slot] = c.item; else delete eq[c.slot]; } return eq; };
  // The status line, the hint, and the name tag riding over the mech: all repainted in place.
  function paintShow() {
    const c = cur();
    let msg = 'Your hangar build', same = !c;
    if (c?.weapon) {
      const w = PARTS[c.weapon]?.meta, m = state?.mastery?.[c.weapon], t = MASTERY.find((x) => x.tier === c.tier);
      const wornT = m?.worn ?? 0, isWorn = wornT === c.tier && (c.tier > 0 || !!m), got = !t || (m && m.tier >= t.tier);
      let base = null;
      try { base = getLoadout?.(); } catch { base = null; }
      const carried = (base?.weapons || []).filter((x) => x && x !== 'none');
      same = isWorn && carried.length === 1 && carried[0] === c.weapon;   // this IS the hangar build as worn
      if (!same) msg = `${isWorn ? '' : 'Previewing '}${w?.name ?? c.weapon} · ${t ? t.name : 'Stock'}${isWorn ? ', worn' : got ? '' : ', not earned'}`;
    } else if (c?.slot) {
      const it = ITEMS[c.item], mine = !c.item || state?.owned?.includes(c.item);
      msg = c.item ? `Trying on ${it.name}${mine ? '' : ` · ${sourceLine(c.item)}`}` : `Trying on the default ${SLOTS[c.slot].name.toLowerCase()}`;
    }
    showMsg.textContent = msg;
    showMsg.title = msg;
    showBack.hidden = !trying || same;
    showcase.classList.toggle('is-trying', !!c && !same);
    showHint.textContent = `Drag it to throw it about, T for emotes.${tab === 'trail' ? ' Trails show while it moves.' : ''}${tab === 'wreck' || tab === 'mark' ? ' Wreck effects and kill marks show in a match.' : ''}`;
    if (state) { clear(showTag); showTag.append(tagPreview(pilotName, triedEquipped())); }
  }
  // Push cur() to the preview: another build when the weapon changed, otherwise only a new coat of paint.
  function applyTrying() {
    paintShow();
    const key = cur()?.weapon ?? '';
    if (!preview) return;
    if (key !== shownKey) showBuild(); else preview.restyle?.();
  }
  function showBuild() {
    let loadout = null;
    try { loadout = getLoadout?.(); } catch { loadout = null; }   // (before the hangar is made)
    if (!loadout) return;
    try {
      preview ??= createPreview(showCanvas, { hd: true, play: true, onCore: placeTag, look: lookNow });
      preview.set(buildFor(loadout, cur()));
      shownKey = cur()?.weapon ?? '';   // (set() dresses with the current look itself; a restyle() here would re-set the old build)
    } catch (e) { console.warn('[cosmetics] no preview', e); }
  }
  // Hover and focus aim at a choice (or at nothing); the showcase follows 120 ms later, so a pointer crossing a row
  // of choices does not make the mech flicker through every one.
  function aim(next) {
    aimed = next;
    clearTimeout(aimT);
    aimT = setTimeout(() => { aimT = null; if (hover !== aimed) { hover = aimed; applyTrying(); } }, TRY_DELAY);
  }
  function dropHover() { clearTimeout(aimT); aimT = null; aimed = hover = null; }
  function setTrying(next) { dropHover(); trying = next; applyTrying(); }
  function resetTry() { setTrying(null); render(); }
  // What a tab starts on: its first weapon with a skin earned (the hangar's own first), else the plain hangar build.
  function defaultTry(id) {
    if (id !== 'skins' || !state) return null;
    const mastery = state.mastery || {};
    let base = null;
    try { base = getLoadout?.(); } catch { base = null; }
    const w = (base?.weapons || []).find((x) => mastery[x]) || WEAPONS.find((x) => mastery[x.id])?.id;
    const m = mastery[w];
    return w ? { weapon: w, tier: m.worn || m.tier } : null;
  }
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
    err = '';   // (what went wrong last time is over once the pilot tries something else)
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
    err = '';
    // Shown at once; put back if the server says no.
    const was = state.equipped;
    if (trying?.slot === slot) { trying = null; applyTrying(); }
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
    err = '';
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
    err = '';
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
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); close(); return; }
        if (e.key !== 'Tab') return;   // focus stays in the dialog
        const keys = [...box.querySelectorAll('button:not([disabled])')], i = keys.indexOf(document.activeElement);
        e.preventDefault();
        keys[(i + (e.shiftKey ? -1 : 1) + keys.length) % keys.length]?.focus();
      },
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
  // Every choice of a slot is listed, owned or not: a locked one says where it comes from and can be tried on.
  function inventory(name) {
    pilotName = name;
    const owned = new Set(state.owned), eq = state.equipped, mastery = state.mastery || {};
    const color = eq.color ? ITEMS[eq.color].value : DEFAULT_ACCENT;
    const of = (slot) => { const all = Object.values(ITEMS).filter((i) => i.slot === slot); return { all, mine: all.filter((i) => owned.has(i.id)) }; };
    const tabs = TAB_GROUPS.flatMap(([, ids]) => ids).map((id) => id === 'skins'
      ? { id, name: TAB_LABEL.skins, have: Object.keys(mastery).length, total: WEAPONS.length }
      : { id, name: SLOTS[id].name, have: of(id).mine.length, total: of(id).all.length });
    tab ??= (tabs.find((t) => t.have) || tabs[1]).id;
    // Arriving on a tab (or the page) starts its own try-on, or none; what was tried on the last tab is dropped.
    if (entered !== tab) { entered = tab; dropHover(); trying = defaultTry(tab); }
    const go = (id, focus) => {
      if (tab !== id) { sound.play('click'); tab = id; famScroll = 0; noSkin = false; render(); }
      if (focus) requestAnimationFrame(() => el.querySelector('.cos-tab.is-sel')?.focus());
    };
    const tabKeys = (e) => {
      const i = tabs.findIndex((t) => t.id === tab), n = tabs.length;
      const to = { ArrowRight: (i + 1) % n, ArrowDown: (i + 1) % n, ArrowLeft: (i + n - 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
      if (to == null) return;
      e.preventDefault();
      go(tabs[to].id, true);
    };
    const tabBtn = (t) => h(`button.cos-tab${t.id === tab ? '.is-sel' : ''}${t.have ? '' : '.is-none'}`, {
      type: 'button', role: 'tab', 'aria-selected': String(t.id === tab), tabIndex: t.id === tab ? 0 : -1, 'data-k': `tab:${t.id}`, onclick: () => go(t.id),
    }, t.name, h('span.num', `${t.have}/${t.total}`));
    const tabRow = h('div.cos-tabs', { role: 'tablist', 'aria-label': 'Inventory', onkeydown: tabKeys }, TAB_GROUPS.map(([label, ids]) =>
      h('div.cos-tabgrp', { role: 'group', 'aria-label': label }, h('span.cos-tabgrp-l.lbl', label), h('div.cos-tabgrp-b', ids.map((id) => tabBtn(tabs.find((t) => t.id === id)))))));

    let panel;
    if (tab === 'skins') {
      // A weapon's skin: its three tiers as pips (an earned tier is worn with a click; the worn one comes off with
      // another), and the weapon itself selectable, to see it on the mech with any tier, earned or not.
      const pick = (w, tier) => { sound.play('click'); setTrying({ weapon: w.id, tier }); render(); };
      const cell = (w) => {
        const m = mastery[w.id], disabled = busy.has(`skin:${w.id}`), sel = trying?.weapon === w.id;
        return h(`li.cos-skin${m ? '' : '.is-none'}${sel ? '.is-sel' : ''}`,
          h('button.cos-skin-n', { type: 'button', 'aria-pressed': String(sel), 'data-k': `w:${w.id}`, title: `Show the ${w.name} on the mech`, onclick: () => pick(w, m ? (m.worn || m.tier) : 0) }, w.name),
          h('span.cos-pips', MASTERY.map((t) => {
            const earned = !!m && m.tier >= t.tier, on = earned && m.worn === t.tier;
            return h(`button.cos-pip${on ? '.is-sel' : ''}`, {
              type: 'button', disabled: !earned || disabled, 'aria-pressed': String(on),
              title: earned ? `${t.name}: ${on ? 'worn (click to take off)' : 'click to wear'}` : `${t.name}: ${t.kills} kills in one life`,
              'aria-label': `${w.name}, ${t.name}${earned ? (on ? ', worn' : '') : ', not earned'}`,
              onclick: () => { sound.play('click'); setTrying({ weapon: w.id, tier: on ? 0 : t.tier }); wearSkin(w.id, on ? 0 : t.tier); },
            }, ROMAN[t.tier - 1]);
          })));
      };
      // The tier strip of the selected weapon: Stock and the three skins by name, each previewable.
      const tierPanel = () => {
        const w = PARTS[trying.weapon].meta, m = mastery[w.id], best = m?.tier ?? 0, worn = m?.worn ?? 0, tryT = trying.tier, working = busy.has(`skin:${w.id}`);
        const opts = [{ tier: 0, name: 'Stock', sub: 'no skin' }, ...MASTERY.map((t) => ({ tier: t.tier, name: t.name, sub: `${t.kills} kills` }))];
        const strip = h('div.cos-tiers', { role: 'group', 'aria-label': `${w.name} skins` }, opts.map((o) => {
          const got = best >= o.tier, isWorn = worn === o.tier;
          return h(`button.cos-tierbtn${tryT === o.tier ? '.is-sel' : ''}${got ? '' : '.is-locked'}`, {
            type: 'button', 'aria-pressed': String(tryT === o.tier), 'data-k': `t:${o.tier}`,
            'aria-label': `${o.name}${o.tier ? `, ${o.sub}` : ''}${isWorn ? ', worn' : o.tier ? (got ? ', earned' : ', not earned') : ''}`,
            onclick: () => pick(w, o.tier),
          }, h('b', o.name), h('span.num', o.sub), h('span.cos-tierst', isWorn ? 'Worn' : !o.tier ? '' : got ? 'Earned' : 'Not earned'));
        }));
        const t = MASTERY.find((x) => x.tier === tryT);
        let note, act = null;
        if (!t) { note = 'The weapon as it comes.'; if (worn) act = h('button.btn.btn-sm', { type: 'button', disabled: working, onclick: () => { sound.play('click'); wearSkin(w.id, 0); } }, 'Take off skin'); }
        else if (best >= t.tier) {
          note = t.desc;
          act = worn === t.tier
            ? h('button.btn.btn-sm', { type: 'button', disabled: working, onclick: () => { sound.play('click'); setTrying({ weapon: w.id, tier: 0 }); wearSkin(w.id, 0); } }, 'Take off')
            : h('button.btn.btn-sm.btn-hot', { type: 'button', disabled: working, onclick: () => { sound.play('click'); wearSkin(w.id, t.tier); } }, 'Wear');
        } else note = `Not earned yet: ${t.kills} kills in one life. ${t.desc}`;
        return h('div.cos-tierp', h('h3.cos-fam-h', `${w.name} · ${familyOf(w) === w.name ? 'skins' : familyOf(w)}`), strip,
          h('div.cos-tier-act', h('p.dim', note), act));
      };
      // The weapons by family (the root's name), a family with something earned first, the earned first within it.
      const fams = new Map();
      for (const w of WEAPONS) { const f = familyOf(w); if (!fams.has(f)) fams.set(f, []); fams.get(f).push(w); }
      const famList = [...fams].map(([f, ws]) => ({ f, ws: [...ws.filter((w) => mastery[w.id]), ...ws.filter((w) => !mastery[w.id])], got: ws.filter((w) => mastery[w.id]).length }))
        .sort((a, b) => !!b.got - !!a.got);
      const list = h('div.cos-fams.cos-scroll', { tabIndex: -1, 'aria-label': 'Weapons', onscroll: (e) => { famScroll = e.target.scrollTop; } },
        famList.map(({ f, ws, got }) => h('section.cos-fam', h('h3.cos-fam-h', f, h('span.num', `${got}/${ws.length}`)), h('ul.cos-skins', ws.map(cell)))));
      panel = [
        h('p.dim.cos-hint', { title: `Earned with the weapon itself: ${MASTERY.map((t) => `${t.kills} kills for ${t.name}`).join(', ')}, in one life, in a ranked lobby, with at least ${MASTERY_RULES.victims} different pilots among them. A kill counts for every weapon you are carrying.` },
          `${MASTERY.map((t) => t.kills).join(', ')} kills in one life with the weapon, in a ranked lobby, against ${MASTERY_RULES.victims} or more pilots. Pick any weapon to see it.`),
        trying?.weapon ? tierPanel() : null,
        h('p.cos-sum.num', `Earned ${Object.keys(mastery).length} / ${WEAPONS.length} weapons`),
        list,
      ];
    } else if (tab === 'emote') {
      // Emotes are owned, not worn: all of them are on the picker in a match. The rest say how to get them.
      const { all } = of('emote'), mine = all.filter((i) => owned.has(i.id)), rest = all.filter((i) => !owned.has(i.id)).sort((a, b) => sourceRank(a.id) - sourceRank(b.id));
      panel = [
        h('ul.cos-picks', [...mine, ...rest].map((i) => h(`li.cos-emote${owned.has(i.id) ? '' : '.is-locked'}`, { title: i.desc }, itemSwatch(i.id, color),
          h('span.cos-pick-tx', h('span.cos-pick-t', i.name), owned.has(i.id) ? null : h('span.cos-pick-src', sourceLine(i.id)))))),
        h('p.dim.cos-hint', 'Press T in a match (rebind it in Controls) and pick one by number.'),
      ];
    } else {
      const slot = tab, { all } = of(slot);
      const mine = all.filter((i) => owned.has(i.id)), rest = all.filter((i) => !owned.has(i.id)).sort((a, b) => sourceRank(a.id) - sourceRank(b.id));
      const choice = (id, label, swatch) => {
        const on = (eq[slot] ?? null) === id, locked = id != null && !owned.has(id), pinned = trying?.slot === slot && trying.item === id;
        const src = locked ? sourceLine(id) : null;
        const pickBtn = h(`button.cos-pick${on ? '.is-sel' : ''}${locked ? '.is-locked' : ''}${pinned ? '.is-pin' : ''}`, {
          type: 'button', 'aria-pressed': String(locked ? pinned : on), title: locked ? `${label}: ${src}. Click to keep it on the mech.` : label, disabled: !locked && busy.has(slot), 'data-k': `p:${id}`,
          'aria-label': locked ? `${label}, locked, ${src}` : null,
          onclick: () => {
            sound.play('click');
            if (locked) { setTrying(pinned ? null : { slot, item: id }); render(); return; }
            trying = null;   // a pick of its own ends a pinned try-on
            if (!on) equip(slot, id); else { applyTrying(); render(); }
          },
          onpointerenter: () => aim({ slot, item: id }), onpointerleave: () => aim(null),
          onfocus: () => aim({ slot, item: id }), onblur: () => aim(null),
        }, swatch, locked ? h('span.cos-pick-tx', h('span.cos-pick-t', label), h('span.cos-pick-src', src)) : h('span.cos-pick-t', label), locked ? fxIcon('lock', 'currentColor') : null);
        if (locked) pickBtn.querySelector(':scope > svg')?.classList.add('cos-lock');
        // Right-click: wear it, or (worn, and not the default) take it off.
        if (!locked) contextMenu(pickBtn, () => (busy.has(slot) ? null : [
          { label: on ? `Wearing ${label}` : `Wear ${label}`, disabled: on, run: () => { sound.play('click'); trying = null; equip(slot, id); } },
          on && id != null ? { label: `Take off (back to default)`, run: () => { sound.play('click'); trying = null; equip(slot, null); } } : null,
        ]));
        return h('li', pickBtn);
      };
      let skinned = null;
      if (SKIN_TABS.has(slot)) {
        let base = null;
        try { base = getLoadout?.(); } catch { base = null; }
        const w = (base?.weapons || []).find((x) => x && x !== 'none' && mastery[x]?.worn > 0);
        if (w) skinned = h('p.dim.cos-hint', `Your ${PARTS[w]?.meta?.name ?? w} wears ${MASTERY[mastery[w].worn - 1].name}, which covers ${slot === 'paint' ? 'paint' : 'light color'}. `,
          h('button.btn.btn-sm', { type: 'button', 'aria-pressed': String(noSkin), 'data-k': 'noskin', onclick: () => { sound.play('click'); noSkin = !noSkin; applyTrying(); render(); } }, noSkin ? 'Preview with skin' : 'Preview without skin'));
      }
      panel = [
        skinned,
        h('p.dim.cos-hint', `${SLOTS[slot].desc} Point at any choice to try it on${TAG_SLOTS.has(slot) ? ' your name tag' : ''}; click one you do not own to keep it there.`),
        h('div.cos-scroll', { onscroll: (e) => { famScroll = e.target.scrollTop; } }, h('ul.cos-picks', choice(null, 'Default', h('span.cos-sw.cos-sw-none', { 'aria-hidden': 'true' })), [...mine, ...rest].map((i) => choice(i.id, i.name, itemSwatch(i.id, slot === 'color' ? i.value : color))))),
      ];
    }
    applyTrying();
    return h('section.cos-inv', { 'aria-labelledby': 'cos-inv-h' },
      h('div.cos-sec-h', h('h2.lbl', { id: 'cos-inv-h' }, 'Inventory')),
      tabRow,
      h('div.cos-inv-grid', showcase, h('div.cos-slots', h('section.cos-slot', { role: 'tabpanel', 'aria-label': tabs.find((t) => t.id === tab).name }, panel))));
  }

  // A rebuild loses what the pointer was on (and the focus, and the list's scroll): the hover is let go, and the focused
  // choice (data-k) and the weapon list's scroll are put back.
  let famScroll = 0;
  function render() {
    const user = getUser?.();
    const fk = el.contains(document.activeElement) ? document.activeElement?.dataset?.k : null;
    // The page's scroll is kept: a rebuild briefly shortens it, which would otherwise move the page under the pointer.
    let sc = el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const top = sc ? sc.scrollTop : window.scrollY;
    dropHover();
    clear(el);
    build(user);
    const tr = el.querySelector('.cos-tabs'), st = tr?.querySelector('.is-sel');
    if (tr && st) tr.scrollLeft = st.offsetLeft - (tr.clientWidth - st.offsetWidth) / 2;   // (the strip scrolls on a narrow page)
    if (sc) sc.scrollTop = top; else window.scrollTo(window.scrollX, top);
    const list = el.querySelector('.cos-scroll');
    if (list) list.scrollTop = famScroll;
    if (fk) el.querySelector(`[data-k="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
    if (sc) sc.scrollTop = top; else window.scrollTo(window.scrollX, top);
  }
  // The header's reward count goes to the first Claim key of the track.
  function toClaim() {
    const btn = el.querySelector('.cos-track .cos-claim:not([disabled])');
    if (!btn) return;
    btn.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    btn.focus({ preventScroll: true });
  }
  function build(user) {
    if (!user) return;
    // Nothing known yet: a track at 0 XP would read as everything lost.
    if (!user.guest && !state) {
      if (err) el.append(h('p.error', { role: 'alert' }, err), h('div', h('button.btn.btn-sm', { type: 'button', onclick: () => { err = ''; render(); refresh(); } }, 'Try again')));
      else el.append(h('p.dim.cos-loading', 'Loading…'));
      return;
    }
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
      ready ? h('button.cos-ready', { type: 'button', onclick: toClaim }, h('i', { 'aria-hidden': 'true' }), `${ready} ${ready === 1 ? 'reward' : 'rewards'} to claim`, h('span.cos-ready-go', 'Go to the track')) : null));

    if (err) el.append(h('p.error', { role: 'alert' }, err));

    if (user.guest) {
      el.append(h('section.cos-guest',
        h('p', h('b', 'Cosmetics belong to accounts.'), ' Every run earns XP for the track: a reactor color after your first, then paints, name styles and level badges. Guests’ XP is not kept.'),
        h('button.btn.btn-hot', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account')));
    } else el.append(inventory(user.name));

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
    setActive(on) {
      active = on;
      dropHover();
      trying = null; entered = null; shownKey = null;   // the hangar may have changed while away; start from the build
      if (on) { refresh(); showBuild(); } else wheel.close();
    },
    get active() { return active; },
    showUnlock,
  };
}
