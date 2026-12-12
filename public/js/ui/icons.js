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
  sword: 'M7 17L20 4 M20 4l-4.5 1 M20 4l-1 4.5 M5 13l6 6 M3.5 20.5l4-4',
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
  // power
  reactor: `${C(12, 12, 1.8)} M3 12a9 4 0 1 0 18 0a9 4 0 1 0-18 0 M12 3a4 9 0 1 0 0 18a4 9 0 1 0 0-18`,
  dynamo: `${C(12, 12, 7.5)} ${C(12, 12, 1.5)} M12 4.5v4 M12 15.5v4 M4.5 12h4 M15.5 12h4`,
  battery: 'M3.5 8h15v8h-15z M18.5 10.5h2v3h-2 M7 10.5v3 M10.5 10.5v3',
  leaky: 'M3.5 8h15v8h-15z M18.5 10.5h2v3h-2 M9 10.5l3 3 M12 10.5l-3 3 M7 19.5v1.5 M11 19v2.5',
  size: 'M3.5 20.5V10h10.5v10.5z M9 4h11v11 M14.5 9.5L20 4 M20 4h-4 M20 4v4',
  none: 'M6 12h12',
};

const MATERIAL_COLOURS = { steel: '#9aa3ad', aluminium: '#dfe6ec', silicone: '#6fd6c2', titanium: '#8fb0e0', tungsten: '#596270' };

// id -> { path, depth (upgrade steps above the root), name, cls }
const INFO = new Map();
function index(list, cls, fallback) {
  const byId = new Map(list.map((e) => [e.id, e]));
  for (const e of list) {
    let depth = 0, path = PATHS[e.id];
    for (let p = e, guard = 0; p && guard < 16; p = byId.get(p.parent), guard++) {
      if (p !== e) depth++;
      path ??= PATHS[p.id];
    }
    INFO.set(`${cls}:${e.id}`, { path: path || PATHS[fallback] || PATHS.none, depth, name: e.name, cls });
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

function svgIcon(path, depth) {
  const svg = el('svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = el('path');
  p.setAttribute('d', path);
  svg.append(p);
  // One pip per upgrade step, along the top right.
  for (let i = 0; i < Math.min(depth, 3); i++) {
    const pip = el('circle');
    pip.setAttribute('class', 'ic-pip');
    pip.setAttribute('cx', String(22 - i * 4)); pip.setAttribute('cy', '2.2'); pip.setAttribute('r', '1.5');
    svg.append(pip);
  }
  return svg;
}

// kind: 'body' | 'weapon' | 'module' | 'reactor' | 'battery' | 'material'. Returns a <span class="ic ...">.
export function partIcon(kind, id, { title = true } = {}) {
  const span = document.createElement('span');
  if (kind === 'material') {
    const m = CATALOG.materials.find((x) => x.id === id);
    span.className = 'ic ic-mat';
    span.style.setProperty?.('--mat', MATERIAL_COLOURS[id] || MATERIAL_COLOURS.steel);
    if (title) span.title = `${m?.name || id} hull`;
    return span;
  }
  const info = INFO.get(`${kind}:${id}`) || { path: PATHS.none, depth: 0, name: id === 'none' ? 'Empty' : id, cls: kind };
  span.className = `ic ic-${kind === 'reactor' || kind === 'battery' ? 'power' : kind}${id === 'none' ? ' ic-none' : ''}`;
  if (title) span.title = info.name;
  span.append(svgIcon(info.path, info.depth));
  return span;
}

// The whole build as a strip: body and hull, weapons, modules, then the reactor and battery when they are
// not the free ones (`all: true` shows those too).
export function buildIcons(loadout, { all = false } = {}) {
  const strip = document.createElement('span');
  strip.className = 'ic-strip';
  if (!loadout) return strip;
  const names = [];
  const add = (kind, id) => { const ic = partIcon(kind, id); names.push(ic.title); strip.append(ic); };
  add('body', loadout.body);
  if (all || (loadout.material && loadout.material !== 'steel')) add('material', loadout.material);
  if (loadout.size > 0) add('size', loadout.size);
  for (const w of loadout.weapons || []) if (w && w !== 'none') add('weapon', w);
  for (const m of loadout.modules || []) add('module', m);
  if (all || (loadout.reactor && loadout.reactor !== CATALOG.reactor[0].id)) add('reactor', loadout.reactor);
  if (all || (loadout.battery && loadout.battery !== CATALOG.battery[0].id)) add('battery', loadout.battery);
  strip.setAttribute('aria-label', names.join(', '));
  return strip;
}
