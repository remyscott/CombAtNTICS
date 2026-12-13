// The hangar's centre: the upgrade graph of one slot, drawn and kept moving. ui/hangar.js says what is in it (a
// model, below) and what a click means; ui/treelayout.js says where everything rests. This file is the DOM between
// the two: a round key per node with its name under it and its cost on its shoulder, conduit lines between them,
// a strip of the other families under the graph, springs that carry nodes to their places when the graph changes,
// and the arrow keys.
//
// createGraph({ onPick(data, el), onClear(data), onHover(data, el), onLeave() }) -> {
//   el,                         the element to mount
//   set(model, { animate }),    show this model; nodes that were already there (same key) glide to their new places
//   relayout(),                 the room changed (or the view was hidden when the model was set)
//   elOf(key), focus()
// }
// model: {
//   label, name, pts,           the heading: "Weapon 1" · "Katana", and what the slot costs
//   aria,                       the graph's label for a screen reader
//   anchor,                     key of the hub's child that points right (treelayout)
//   focus,                      key of the node the keyboard starts on
//   nodes: [{ key, parent (key | null: the hub), kind: 'hub' | 'node' | 'mod' | 'stub', icon: () => Element,
//             glyph (text in the key when there is no icon), name, cost (the readout's text), bad (the readout is a
//             refusal: "needs 2"), on, owned, short, taken, none, pressed (true / false for a toggle), aria, tip
//             (a native tooltip), data (handed back to the callbacks) }],
//   strip: [the same shape: the other families' roots, as chips],
//   stripLabel }
// Motion: springs run on requestAnimationFrame only while something is out of place, and stop. With
// prefers-reduced-motion (or no requestAnimationFrame) everything is simply put where it belongs.
import { h, clear, reducedMotion } from './dom.js';
import { layoutGraph, nodeBox, springStep, nudgeOffsets, navPick, METRICS, COMPACT } from './treelayout.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  return el;
};
const SETTLE_MS = 420;            // after this long a graph is put at rest whatever the springs say
const FALLBACK = { w: 720, h: 500 };   // the room assumed while the view has no size (hidden)
const r1 = (v) => Math.round(v * 10) / 10;

export function createGraph({ onPick, onClear, onHover, onLeave } = {}) {
  const slotEl = h('span.gg-slot.lbl'), nameEl = h('span.gg-name'), ptsEl = h('span.gg-pts.readout');
  const head = h('header.gg-head.strap', h('h2.gg-title', slotEl, h('span.gg-dot', { 'aria-hidden': 'true' }, ' · '), nameEl), ptsEl);
  const edgesEl = svg('svg', { class: 'gg-edges', 'aria-hidden': 'true' });
  const field = h('div.gg-field', { role: 'group' }, edgesEl);
  const view = h('div.gg-view', field);
  const stripLbl = h('span.gg-strip-l.lbl'), stripList = h('div.gg-strip-list');
  const strip = h('div.gg-strip.strap', { role: 'group', hidden: true }, stripLbl, stripList);
  const el = h('div.gg.plate-bare', head, view, strip);

  const recs = new Map();     // key -> a node's record
  const chips = new Map();    // key -> a chip's record
  let model = null, hot = null, raf = 0, lastT = 0, since = 0, quiet = false, byKeys = false;
  let size = { w: FALLBACK.w, h: FALLBACK.h };

  const classes = (n, base) => `${base}${n.on ? ' is-on' : ''}${n.owned ? ' is-owned' : ''}${n.short ? ' is-short' : ''}${n.taken ? ' is-taken' : ''}${n.none ? ' is-none' : ''}${!n.on && !n.owned && !n.short && !n.taken && n.kind !== 'stub' ? ' is-avail' : ''}`;
  const listen = (rec) => {
    const b = rec.el;
    b.addEventListener('click', () => onPick?.(rec.n.data, b));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); onClear?.(rec.n.data); });
    b.addEventListener('pointerenter', () => enter(rec));
    b.addEventListener('pointerleave', () => leave(rec));
    b.addEventListener('focus', () => { roving(rec.n.key); if (!quiet) enter(rec); });
    b.addEventListener('blur', () => leave(rec));
  };
  function enter(rec) {
    if (recs.has(rec.n.key) && hot !== rec.n.key) { hot = rec.n.key; retarget(); }
    onHover?.(rec.n.data, rec.el);
  }
  function leave(rec) {
    if (hot === rec.n.key) { hot = null; retarget(); }
    onLeave?.();
  }

  function fill(rec, n, chip) {
    rec.n = n;
    rec.el.className = classes(n, chip ? 'gc key-tile' : `gn gn-${n.kind}`) + (rec.fresh && !chip ? ' is-in' : '');
    rec.el.setAttribute('aria-label', n.aria || n.name || '');
    if (n.pressed != null || n.kind !== 'stub') rec.el.setAttribute('aria-pressed', String(n.pressed ?? !!n.on));
    if (n.kind === 'stub') rec.el.setAttribute('aria-expanded', 'false');
    if (n.tip) rec.el.title = n.tip;
    if (rec.nameEl) rec.nameEl.textContent = n.name || '';
    if (rec.glyphEl) rec.glyphEl.textContent = n.glyph || '';
    rec.costEl.textContent = n.cost || '';
    rec.costEl.className = `${chip ? 'gc-c' : 'gn-cost'} num${n.bad ? ' is-bad' : ''}`;
    rec.costEl.hidden = !n.cost;
  }
  function make(n, chip) {
    const icon = n.icon ? n.icon() : null;
    const rec = { n, fresh: true, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, rx: 0, ry: 0 };
    rec.costEl = h('span');
    if (chip) {
      rec.nameEl = h('span.gc-n');
      rec.el = h('button', { type: 'button', tabIndex: -1, 'data-key': n.key }, h('span.gc-ic', icon), rec.nameEl, rec.costEl);
    } else {
      rec.nameEl = n.kind === 'stub' ? null : h('span.gn-name');
      rec.glyphEl = icon ? null : h('span.gn-glyph.num');
      rec.el = h('button', { type: 'button', tabIndex: -1, 'data-key': n.key }, h('span.gn-key', icon, rec.glyphEl), rec.costEl, rec.nameEl);
      rec.edge = n.parent != null ? svg('path', {}) : null;
    }
    listen(rec);
    return rec;
  }

  // One tab stop: the node the keyboard was last on, or the one the model names.
  function roving(key) {
    for (const [k, r] of recs) r.el.tabIndex = k === key ? 0 : -1;
    for (const [k, r] of chips) r.el.tabIndex = k === key ? 0 : -1;
  }
  const recOf = (key) => recs.get(key) || chips.get(key) || null;
  const hubKey = () => model?.nodes.find((n) => n.parent == null)?.key ?? null;

  function set(next, { animate = true } = {}) {
    const active = document.activeElement, had = !!active && el.contains(active);
    const hadKey = had ? active.dataset?.key : null;
    const prevTab = [...recs].find(([, r]) => r.el.tabIndex === 0)?.[0];   // (a node's; a chip's does not outlive the model)
    model = next;
    clear(slotEl).append(next.label || '');
    nameEl.textContent = next.name || '';
    ptsEl.textContent = next.pts || '';
    ptsEl.hidden = !next.pts;
    field.setAttribute('aria-label', next.aria || next.label || '');

    const seen = new Set();
    for (const n of next.nodes) {
      seen.add(n.key);
      let rec = recs.get(n.key);
      if (rec && rec.n.kind !== n.kind) { drop(rec); rec = null; }
      if (!rec) {
        rec = make(n, false);
        recs.set(n.key, rec);
        field.append(rec.el);
        if (rec.edge) edgesEl.append(rec.edge);
      } else rec.fresh = false;
      fill(rec, n, false);
    }
    for (const [key, rec] of recs) if (!seen.has(key)) { drop(rec); recs.delete(key); }
    if (hot && !recs.has(hot)) hot = null;

    const kept = new Set();
    const items = next.strip || [];
    for (const n of items) {
      kept.add(n.key);
      let rec = chips.get(n.key);
      if (!rec) { rec = make(n, true); chips.set(n.key, rec); }
      fill(rec, n, true);
      stripList.append(rec.el);   // in the model's order
    }
    for (const [key, rec] of chips) if (!kept.has(key)) { rec.el.remove(); chips.delete(key); }
    strip.hidden = !items.length;
    stripLbl.textContent = next.stripLabel || 'Switch to';
    strip.setAttribute('aria-label', next.stripLabel || 'Switch to');

    place(animate);
    const tab = recOf(hadKey) ? hadKey : recs.has(prevTab) ? prevTab : recOf(next.focus) ? next.focus : hubKey();
    roving(tab);
    // The key that had the focus is gone (a chip that became the hub, a stub that opened): the focus stays in
    // the graph. After a click that says nothing; after a key press the new node speaks for itself.
    if (had && !el.contains(document.activeElement)) {
      const to = recOf(next.focus) || recOf(hubKey());
      quiet = !byKeys;
      to?.el.focus({ preventScroll: true });
      quiet = false;
      if (to) roving(to.n.key);
    }
  }
  function drop(rec) {
    rec.el.remove();
    rec.edge?.remove();
  }

  // Where everything rests, for the room there is: the usual sizes, or the compact ones when those do not fit.
  function place(animate) {
    if (!model) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const w = view.clientWidth || FALLBACK.w, hgt = view.clientHeight || FALLBACK.h;
    let res = null, compact = false;
    for (const c of [false, true]) {
      const M = c ? COMPACT : METRICS;
      const nodes = model.nodes.map((n) => ({ key: n.key, parent: n.parent, kind: n.kind, box: nodeBox(n.kind, n.name, rem, c) }));
      res = layoutGraph(nodes, { w, h: hgt }, { ring: M.ring * rem, gap: M.gap * rem, pad: M.pad * rem, anchor: model.anchor });
      compact = c;
      if (res.fits) break;
    }
    size = { w: res.w, h: res.h };
    el.classList.toggle('is-compact', compact);
    field.style.width = res.fits ? '' : `${res.w}px`;
    field.style.height = res.fits ? '' : `${res.h}px`;
    const still = !animate || reducedMotion() || typeof requestAnimationFrame !== 'function';
    for (const n of model.nodes) {
      const rec = recs.get(n.key), p = res.pos.get(n.key);
      if (!rec || !p) continue;
      rec.rx = p.x; rec.ry = p.y;
      if (rec.fresh) {
        // A new node grows out of its parent (from where that is now), or from the middle of an empty field.
        const from = recs.get(n.parent), src = from && !from.fresh ? from : null;
        rec.x = src ? src.x : res.w / 2;
        rec.y = src ? src.y : res.h / 2;
        rec.vx = 0; rec.vy = 0;
      }
    }
    retarget(still);
    for (const rec of recs.values()) rec.fresh = false;
  }

  // Targets: the rest pose, with the neighbours of the node under the pointer a little aside.
  function retarget(still = false) {
    const list = [...recs.values()];
    still ||= reducedMotion() || typeof requestAnimationFrame !== 'function';
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const push = hot && !still ? nudgeOffsets(list.map((r) => ({ key: r.n.key, x: r.rx, y: r.ry })), hot, 13 * rem, 0.6 * rem) : null;
    for (const r of list) {
      const o = push?.get(r.n.key);
      r.tx = r.rx + (o ? o.dx : 0);
      r.ty = r.ry + (o ? o.dy : 0);
    }
    if (still) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      for (const r of list) { r.x = r.tx; r.y = r.ty; r.vx = 0; r.vy = 0; }
      draw();
      return;
    }
    since = 0;
    if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); }
  }
  function frame(t) {
    const dt = lastT ? Math.min(0.034, (t - lastT) / 1000) : 1 / 60;
    lastT = t;
    since += dt * 1000;
    const list = [...recs.values()];
    let done = springStep(list, dt);
    if (!done && since > SETTLE_MS) { for (const r of list) { r.x = r.tx; r.y = r.ty; r.vx = 0; r.vy = 0; } done = true; }
    draw();
    raf = done ? 0 : requestAnimationFrame(frame);
  }
  function draw() {
    const hub = recs.get(hubKey());
    for (const r of recs.values()) {
      r.el.style.transform = `translate(${r1(r.x)}px, ${r1(r.y)}px)`;
      if (!r.edge) continue;
      const p = recs.get(r.n.parent);
      if (!p) { r.edge.setAttribute('d', ''); continue; }
      // A conduit with a slight bend, always the same way round as seen from the hub.
      const dx = r.x - p.x, dy = r.y - p.y;
      const side = hub && p !== hub ? Math.sign((p.x - hub.x) * dy - (p.y - hub.y) * dx) : 0;
      const mx = (p.x + r.x) / 2 - dy * 0.09 * side, my = (p.y + r.y) / 2 + dx * 0.09 * side;
      r.edge.setAttribute('d', `M${r1(p.x)} ${r1(p.y)}Q${r1(mx)} ${r1(my)} ${r1(r.x)} ${r1(r.y)}`);
      const lit = (n) => n.on || n.owned;
      r.edge.setAttribute('class', `gg-edge gg-edge-${r.n.kind}${r.n.kind === 'mod' ? (r.n.on ? ' is-on' : '') : lit(r.n) && lit(p.n) ? ' is-on' : r.n.short || r.n.taken ? ' is-dim' : ''}`);
    }
  }

  // Arrow keys: the nearest node that way. The chips sit in a row under the field.
  el.addEventListener('pointerdown', () => { byKeys = false; });
  el.addEventListener('keydown', (e) => {
    byKeys = true;
    const key = document.activeElement?.dataset?.key, cur = key != null && el.contains(document.activeElement) ? recOf(key) : null;
    if (!cur) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onClear?.(cur.n.data); return; }
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    let to = null;
    if (e.key === 'Home') to = hubKey();
    else if (dir) {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const pts = [...recs.values()].map((r) => ({ key: r.n.key, x: r.rx, y: r.ry }));
      let i = 0;
      for (const r of chips.values()) pts.push({ key: r.n.key, x: size.w * (++i) / (chips.size + 1), y: size.h + 3 * rem });
      to = navPick(pts, key, dir);
    } else return;
    e.preventDefault();
    e.stopPropagation();
    const rec = recOf(to);
    if (!rec) return;
    rec.el.focus({ preventScroll: true });
    rec.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  if (typeof ResizeObserver === 'function') {
    let w = 0, hgt = 0;
    new ResizeObserver(() => {
      if (view.clientWidth === w && view.clientHeight === hgt) return;
      w = view.clientWidth; hgt = view.clientHeight;
      if (w && hgt) place(false);
    }).observe(view);
  }

  return {
    el,
    set,
    relayout() { place(false); },
    elOf: (key) => recOf(key)?.el || null,
    focus() { const rec = [...recs.values(), ...chips.values()].find((r) => r.el.tabIndex === 0) || recOf(hubKey()); rec?.el.focus({ preventScroll: true }); },
    // For checks: where the nodes rest, and whether the springs are still running.
    get state() { return { moving: !!raf, size, nodes: [...recs.values()].map((r) => ({ key: r.n.key, x: r.rx, y: r.ry })) }; },
  };
}
