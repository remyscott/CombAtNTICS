// Component icons: one simple line symbol per part family, with a pip for every upgrade step above the root.
// partIcon(id) -> an element for one component; buildIcons(loadout) -> a strip for a whole build, used on the
// scoreboard and in the hangar. Colour says what kind of thing it is (CSS: .ic-body, .ic-weapon, .ic-module,
// .ic-power); the hull material is a dot in its own metal's colour.
import { CATALOG } from '/shared/parts/index.js';

const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

// 24 x 24, drawn with a round 1.8 stroke and no fill. Keyed by part id; an upgrade without its own drawing
// uses its parent's.
const PATHS = {
  // bodies
  hover: `${C(12, 10, 6.5)} M7 20h10 M9.5 22.5h5`,
  walker: 'M8 3h8v9H8z M12 12v6 M7.5 20.5h9',
  springLegs: 'M8 3h8v8H8z M12 11l-2.5 2 5 2-5 2 2.5 2 M7.5 21h9',
  jumpJets: 'M8 2.5h8v8H8z M12 10.5v4 M8.5 15.5h7 M9.5 18.5v3 M12 18.5v4 M14.5 18.5v3',
  rover: `M3 13l3-6h12l3 6z ${C(7.5, 17, 3)} ${C(16.5, 17, 3)}`,
  roverMonster: `M5 10l2-5h10l2 5z ${C(7, 16.5, 4.5)} ${C(17, 16.5, 4.5)}`,
  // melee
  roverDragster: `M2 15l6-4h13v4z ${C(18, 16.5, 4)} ${C(5, 18.5, 2)}`,
  roverTreads: `M3 9l2-4h14l2 4z M5.5 12h13a3.5 3.5 0 0 1 0 7h-13a3.5 3.5 0 0 1 0-7z ${C(7, 15.5, 1.2)} ${C(12, 15.5, 1.2)} ${C(17, 15.5, 1.2)}`,
  roverUnicycle: `M8 3h8v6H8z M12 9v2 ${C(12, 16, 5.5)} ${C(12, 16, 1.2)}`,
  hoverGravity: `${C(12, 9, 5.5)} M12 15v6 M8.5 18l3.5 3.5 3.5-3.5`,
  pogo: 'M8 2.5h8v7H8z M12 9.5l-2.5 1.7 5 1.7-5 1.7 5 1.7-2.5 1.7v2 M8 21.5h8',
  jetpack: 'M9 3h7v9H9z M5 5h3v8H5z M6.5 13l-1 4 1 3 1-3z M12.5 12v6 M9 20.5h7',
  spiderLegs: 'M8.5 8h7v7h-7z M8.5 10L4 6l-1.5 5 M8.5 13L4 17l-1.5 4 M15.5 10L20 6l1.5 5 M15.5 13L20 17l1.5 4',
  railgun: 'M2 9h20 M2 15h20 M2 9v6 M6 9v6 M10 9v6 M14 9v6 M5 15l-1.500 5',
  mortar: `M5 19l9-13 4 3-9 13z M3 20.500h12 ${C(19, 4, 1.800)}`,
  sword: 'M7 17L20 4 M20 4l-4.5 1 M20 4l-1 4.5 M5 13l6 6 M3.5 20.5l4-4',
  katana: 'M7.5 16.5Q15 11 21 3 M5 13.5l5.5 5.5 M3.5 20.5l3.5-3.5',
  twinKatana: 'M7 13Q13 9 19 2 M17 11Q11 15 5 22 M4.5 9.5l5 5 M14.5 9.5l5 5',
  // ballistic
  gun: 'M3 8h17v4.5H10.5L9 19H4.5L6 12.5H3z',
  smg: 'M3 8h17v4H3z M6 12l-1.5 6 M12 12v7h3.5v-7 M20 10h2',
  minigun: 'M3 6h6v12H3z M9 8.5h12 M9 12h12 M9 15.5h12',
  vulcan: 'M3 5h6v14H3z M9 7h12 M9 10.3h12 M9 13.7h12 M9 17h12 M18.5 5.5v13',
  shotgun: 'M3 9h18 M3 13h18 M3 9v4 M7 13l-2 6.5',
  sawedOff: 'M3 9h10 M3 13h10 M3 9v4 M6.5 13l-2 6.5 M16 7l4.5-2.5 M16.5 11h5 M16 15l4.5 2.5',
  ultraShotgun: 'M3 6h18 M3 10h18 M3 14h18 M3 6v8 M7 14l-2 6',
  ultraUltraShotgun: 'M3 4h18 M3 8h18 M3 12h18 M3 16h18 M3 4v12 M7 16l-2 5.5',
  heavy: 'M3 8h18v6H3z M7.5 14l-1.5 6 M17 8v6',
  cannon: `M3 6.5h13v8H3z M16 4.5h4.5v12H16z ${C(8, 18.5, 3)}`,
  howitzer: `M2.5 9h10v7h-10z M12.5 7.5h3v10h-3z ${C(6.5, 19.5, 2.5)} M19.5 4v3 M19.5 13v3 M15.5 10h-0.01 M17 6.5l1 1.5 M22 6.5l-1 1.5 M17 13.5l1-1.5 M22 13.5l-1-1.5 M22.5 10h-1.5`,
  sniper: `M2 13h20 M7 13l-1.5 6 ${C(12, 8, 2.6)} M9.4 8H6 M14.6 8H17`,
  amr: `M2 13h17 M19 10v6 M22 10v6 M6 13l-1.5 6 M15 13l2 6 M15 13l-2 6 ${C(10, 8, 2.6)}`,
  // energy
  plasma: `${C(12, 12, 4)} M12 2.5v3 M12 18.5v3 M2.5 12h3 M18.5 12h3`,
  beam: `M3 12h12 ${C(17.5, 12, 2.5)} M17.5 5v2.5 M17.5 16.5V19 M21.5 7.5l-1.5 1.5 M21.5 16.5L20 15`,
  pulseAuto: `${C(8, 12, 2)} ${C(8, 12, 5)} ${C(17.5, 7, 1.6)} ${C(17.5, 17, 1.6)} M12.5 9.5l3-1.5 M12.5 14.5l3 1.5 M20.5 7h2 M20.5 17h2`,
  pulse: `${C(12, 12, 2.2)} ${C(12, 12, 5.8)} M12 1.5v2.5 M12 20v2.5 M1.5 12H4 M20 12h2.5 M4.5 4.5l2 2 M17.5 17.5l2 2 M19.5 4.5l-2 2 M6.5 17.5l-2 2`,
  // modules
  dash: 'M4 6l6 6-6 6 M11 6l6 6-6 6 M19.5 9v6',
  shield: 'M12 3l7.5 3v5.5c0 5-3.2 8-7.5 9.5c-4.3-1.5-7.5-4.5-7.5-9.5V6z',
  shieldHard: 'M12 3l7.5 3v5.5c0 5-3.2 8-7.5 9.5c-4.3-1.5-7.5-4.5-7.5-9.5V6z M12 7.5l3.5 1.5v2.8c0 2.4-1.5 3.9-3.5 4.7c-2-.8-3.5-2.3-3.5-4.7V9z',
  repair: 'M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z',
  coreTitanium: 'M4.5 4.5h15v15h-15z M9 9h6v6H9z',
  coreTungsten: 'M4.5 4.5h15v15h-15z M8 8h8v8H8z M8 8l8 8 M16 8l-8 8',
  grapple: `${C(12, 3.5, 1.5)} M12 5v14 M5 13a7 7 0 0 0 14 0 M5 13l2.5-1.5 M19 13l-2.5-1.5`,
  aegis: `${C(7, 12, 2.5)} M14.5 3.5a11 11 0 0 1 0 17 M18 5.5a9 9 0 0 1 0 13`,
  magnet: 'M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z M5 8h4 M15 8h4',
  afterburner: 'M12 2.5c3 2.5 4 6 4 10v3H8v-3c0-4 1-7.5 4-10z M8 13l-3 3v2.5l3-1.5 M16 13l3 3v2.5l-3-1.5 M10 18.5l2 3.5 2-3.5',
  // power
  reactor: `${C(12, 12, 1.8)} M3 12a9 4 0 1 0 18 0a9 4 0 1 0-18 0 M12 3a4 9 0 1 0 0 18a4 9 0 1 0 0-18`,
  dynamo: `${C(12, 12, 7.5)} ${C(12, 12, 1.5)} M12 4.5v4 M12 15.5v4 M4.5 12h4 M15.5 12h4`,
  battery: 'M3.5 8h15v8h-15z M18.5 10.5h2v3h-2 M7 10.5v3 M10.5 10.5v3',
  leaky: 'M3.5 8h15v8h-15z M18.5 10.5h2v3h-2 M9 10.5l3 3 M12 10.5l-3 3 M7 19.5v1.5 M11 19v2.5',
  size: 'M3.5 20.5V10h10.5v10.5z M9 4h11v11 M14.5 9.5L20 4 M20 4h-4 M20 4v4',
  none: 'M6 12h12',
};

const MATERIAL_COLOURS = { steel: '#9aa3ad', aluminium: '#dfe6ec', silicone: '#6fd6c2', titanium: '#8fb0e0', tungsten: '#596270', gold: '#e2b93b', plastic: '#e8787c', glass: '#bfe9f2' };

// id -> { path, depth (upgrade steps above the root), name, cls }
const INFO = new Map();
// "Grapple Hook" -> "GH", "Magnet" -> "MA": what stands in for a missing drawing.
export function initialsOf(name) {
  const words = String(name ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  const text = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
  return text.toUpperCase();
}
function index(list, cls, fallback) {
  const byId = new Map(list.map((e) => [e.id, e]));
  for (const e of list) {
    let depth = 0, path = PATHS[e.id];
    for (let p = e, guard = 0; p && guard < 16; p = byId.get(p.parent), guard++) {
      if (p !== e) depth++;
      path ??= PATHS[p.id];
    }
    // A part with no drawing anywhere up its tree (a new family) shows its initials until it gets one.
    INFO.set(`${cls}:${e.id}`, { path: path || PATHS[fallback] || null, initials: initialsOf(e.name || e.id), depth, name: e.name, cls });
  }
}
index(CATALOG.bodies, 'body');
index(CATALOG.weapons, 'weapon');
index(CATALOG.modules, 'module');
index(CATALOG.reactor, 'reactor', 'reactor');
index(CATALOG.battery, 'battery', 'battery');
index(CATALOG.sizes, 'size', 'size');

const SVG = 'http://www.w3.org/2000/svg';
const el = (tag) => (document.createElementNS ? document.createElementNS(SVG, tag) : document.createElement(tag));

function svgIcon(path, depth, initials) {
  const svg = el('svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (path) {
    const p = el('path');
    p.setAttribute('d', path);
    svg.append(p);
  } else {
    // No drawing: the part's initials, filled in the icon's colour.
    const t = el('text');
    t.setAttribute('class', 'ic-txt');
    t.setAttribute('x', '12'); t.setAttribute('y', '16.5'); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', '12'); t.setAttribute('font-weight', '700');
    t.setAttribute('fill', 'currentColor'); t.setAttribute('stroke', 'none');
    t.textContent = initials || '?';
    svg.append(t);
  }
  // One pip per upgrade step, along the top right.
  for (let i = 0; i < Math.min(depth, 3); i++) {
    const pip = el('circle');
    pip.setAttribute('class', 'ic-pip');
    pip.setAttribute('cx', String(22 - i * 4)); pip.setAttribute('cy', '2.2'); pip.setAttribute('r', '1.5');
    svg.append(pip);
  }
  return svg;
}

// The name an icon stands for, as its tooltip reads.
export function partName(kind, id) {
  if (kind === 'material') return `${CATALOG.materials.find((x) => x.id === id)?.name || id} hull`;
  return INFO.get(`${kind}:${id}`)?.name || (id === 'none' ? 'Empty' : String(id));
}

// kind: 'body' | 'weapon' | 'module' | 'reactor' | 'battery' | 'size' | 'material'. Returns a <span class="ic ...">.
// title: true puts the name in a native tooltip; 'data' puts it in data-tip instead, for a view that draws its own
// (the scoreboard rebuilds its rows too often for a native tooltip ever to appear).
export function partIcon(kind, id, { title = true } = {}) {
  const span = document.createElement('span');
  const name = partName(kind, id);
  if (title === 'data') span.dataset.tip = name;
  else if (title) span.title = name;
  if (kind === 'material') {
    span.className = 'ic ic-mat';
    span.style.setProperty?.('--mat', MATERIAL_COLOURS[id] || MATERIAL_COLOURS.steel);
    return span;
  }
  const info = INFO.get(`${kind}:${id}`) || (id === 'none' || id == null ? { path: PATHS.none, depth: 0 } : { path: null, initials: initialsOf(id), depth: 0 });
  span.className = `ic ic-${kind === 'reactor' || kind === 'battery' ? 'power' : kind}${id === 'none' ? ' ic-none' : ''}`;
  span.append(svgIcon(info.path, info.depth, info.initials));
  return span;
}

// The whole build as a strip: body and hull, weapons, modules, then the reactor and battery when they are
// not the free ones (`all: true` shows those too). `title` is passed on to partIcon.
export function buildIcons(loadout, { all = false, title = true } = {}) {
  const strip = document.createElement('span');
  strip.className = 'ic-strip';
  if (!loadout) return strip;
  const names = [];
  const add = (kind, id) => { names.push(partName(kind, id)); strip.append(partIcon(kind, id, { title })); };
  add('body', loadout.body);
  if (all || (loadout.material && loadout.material !== 'steel')) add('material', loadout.material);
  if (loadout.size) add('size', loadout.size);
  for (const w of loadout.weapons || []) if (w && w !== 'none') add('weapon', w);
  for (const m of loadout.modules || []) add('module', m);
  if (all || (loadout.reactor && loadout.reactor !== CATALOG.reactor[0].id)) add('reactor', loadout.reactor);
  if (all || (loadout.battery && loadout.battery !== CATALOG.battery[0].id)) add('battery', loadout.battery);
  strip.setAttribute('aria-label', names.join(', '));
  return strip;
}
