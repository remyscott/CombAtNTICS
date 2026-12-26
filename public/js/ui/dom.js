// Tiny DOM builder: h('button.btn.btn-hot', { type: 'button', onclick }, 'Drop in').
// Children may be strings, nodes, arrays, or null/false (skipped). Text is always set as text, never as HTML.
// The wordmark: comb + ANTICS, with the letters of COMBAT in red.
export function logo(spec = 'span') {
  const r = (t) => h('b', t);
  return h(spec + '.logo', { 'aria-label': 'Combantics' }, r('comb'), r('A'), 'N', r('T'), 'ICS');
}

export function h(spec, attrs, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
      else if (key === 'class') el.className += (el.className ? ' ' : '') + value;
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key in el && key !== 'list' && typeof value !== 'string') el[key] = value;
      else el.setAttribute(key, value === true ? '' : value);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

// Makes `el` hold exactly these nodes, in this order, touching only what changed: a node that stays keeps its focus, the
// text selected in it and its place under the pointer.
export function arrange(el, nodes) {
  const keep = new Set(nodes);
  for (const n of [...el.childNodes]) if (!keep.has(n)) n.remove();
  nodes.forEach((n, i) => { if (el.childNodes[i] !== n) el.insertBefore(n, el.childNodes[i] || null); });
}

// 0xRRGGBB -> '#rrggbb'
export const hex = (n) => `#${((Number(n) || 0) & 0xffffff).toString(16).padStart(6, '0')}`;

// localStorage that never throws (private windows, blocked storage).
export const store = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable: keep going in memory */ }
  },
};

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const isTyping = (target) => !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
