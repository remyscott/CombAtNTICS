// Builds: named sets of loadouts, one per level. A pilot's level is the points they have to build with
// (shared/upgrades.js START_POINTS..MAX_POINTS, or a lobby's own range), so a build is a plan for the whole run: what
// to fly at level 2, at level 3, and so on. Plain data and pure functions, the same in the browser (ui/hangar.js)
// and on the server (src/accounts.js), so node can test them (test/builds.test.js).
//
// The document, as stored (localStorage 'combantics.builds', and users.loadout for accounts):
//   { v: 2, active: 0, builds: [{ name: 'Build 1', levels: { '2': loadout, '5': loadout, ... } }, ...] }
// A level with no loadout of its own inherits: the nearest lower level that has one, normalized to its own points
// (it always fits: a lower level spends fewer). With nothing below it, the lowest level above, stepped down to fit;
// with nothing at all, DEFAULT_LOADOUT. Every stored loadout is normalized at its own level's points.
//
// An old value (a single loadout, from before builds) reads as a one-build document: that loadout at the start level.
import { normalizeLoadout, DEFAULT_LOADOUT, START_POINTS } from './parts/index.js';

export const BUILDS_VERSION = 2;
export const MAX_BUILDS = 6;
export const NAME_MAX = 24;
export const LEVEL_MIN = 0, LEVEL_MAX = 40;    // what a stored level may be (lobbies pick their range inside this)
export const BUILDS_MAX_BYTES = 48 * 1024;     // the whole document as JSON

export class BuildsError extends Error {}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const bytes = (text) => new TextEncoder().encode(text).length;
const levelKey = (k) => { const n = Number(k); return Number.isInteger(n) && n >= LEVEL_MIN && n <= LEVEL_MAX && String(n) === String(k).trim() ? n : null; };
const clampIndex = (i, n) => (Number.isInteger(i) && i >= 0 && i < n ? i : 0);

export const isBuildsDoc = (v) => isObj(v) && v.v === BUILDS_VERSION && Array.isArray(v.builds);
// Something saved before builds existed: one loadout.
export const looksLikeLoadout = (v) => isObj(v) && !('v' in v) && ['body', 'weapons', 'modules', 'material', 'module', 'core'].some((k) => k in v);

// A name as kept: a string, spaces folded, at most NAME_MAX characters; `fallback` when nothing is left.
export function cleanName(name, fallback = 'Build') {
  const s = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim() : '';
  return s || fallback;
}

// A new document with one build: `loadout` at `level`.
export function blankBuilds(loadout = DEFAULT_LOADOUT, level = START_POINTS, name = 'Build 1') {
  return { v: BUILDS_VERSION, active: 0, builds: [{ name: cleanName(name, 'Build 1'), levels: { [level]: normalizeLoadout(loadout, level) } }] };
}

function cleanLevels(raw) {
  const levels = {};
  if (!isObj(raw)) return levels;
  for (const [k, l] of Object.entries(raw)) {
    const n = levelKey(k);
    if (n != null && isObj(l)) levels[n] = normalizeLoadout(l, n);
  }
  return levels;
}

// Anything (a stored document, an old single loadout, its JSON text, junk) as a valid document, or null when there
// is nothing in it to keep. Lenient: what does not fit is dropped (builds past MAX_BUILDS, bad levels), names are cut.
export function cleanBuilds(raw, { start = START_POINTS } = {}) {
  let v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  if (looksLikeLoadout(v)) return blankBuilds(v, start);
  if (!isBuildsDoc(v)) return null;
  const builds = v.builds.filter(isObj).slice(0, MAX_BUILDS).map((b, i) => ({ name: cleanName(b.name, `Build ${i + 1}`), levels: cleanLevels(b.levels) }));
  if (!builds.length) return null;
  return { v: BUILDS_VERSION, active: clampIndex(v.active, builds.length), builds };
}

// What the server takes: the same as cleanBuilds, but refusing (BuildsError) what is too big or not a document
// rather than quietly trimming it, so a client never believes it saved something that was cut.
export function validateBuilds(raw) {
  if (!isBuildsDoc(raw)) throw new BuildsError('Builds must be a version 2 builds document.');
  let text;
  try { text = JSON.stringify(raw); } catch { throw new BuildsError('Those builds could not be read.'); }
  if (bytes(text) > BUILDS_MAX_BYTES) throw new BuildsError('Those builds are too large to save.');
  if (!raw.builds.length) throw new BuildsError('Keep at least one build.');
  if (raw.builds.length > MAX_BUILDS) throw new BuildsError(`At most ${MAX_BUILDS} builds.`);
  for (const b of raw.builds) {
    if (!isObj(b)) throw new BuildsError('Each build must be an object.');
    if (typeof b.name !== 'string' || b.name.trim().length > NAME_MAX) throw new BuildsError(`Build names are at most ${NAME_MAX} characters.`);
    if (b.levels != null && !isObj(b.levels)) throw new BuildsError('A build\'s levels must be an object.');
    for (const [k, l] of Object.entries(b.levels || {})) {
      if (levelKey(k) == null) throw new BuildsError(`Levels go from ${LEVEL_MIN} to ${LEVEL_MAX}.`);
      if (!isObj(l)) throw new BuildsError('Each level must hold a loadout.');
    }
  }
  return cleanBuilds(raw);
}

// The levels a build has a loadout of its own for, lowest first.
export const levelsOf = (build) => Object.keys(build?.levels || {}).map(Number).filter(Number.isInteger).sort((a, b) => a - b);

// The loadout a build flies at `level`: { loadout (normalized to the level), from (the level it comes from, or null
// for the default), own (it is that level's own) }.
export function presetAt(build, level) {
  const have = levelsOf(build);
  if (have.includes(level)) return { loadout: normalizeLoadout(build.levels[level], level), from: level, own: true };
  const below = have.filter((n) => n < level).pop();
  const from = below ?? have.find((n) => n > level) ?? null;
  return { loadout: normalizeLoadout(from == null ? DEFAULT_LOADOUT : build.levels[from], level), from, own: false };
}

export const activeBuild = (doc) => doc.builds[clampIndex(doc.active, doc.builds.length)];
// What the active build flies at `level`.
export const playLoadout = (doc, level) => presetAt(activeBuild(doc), level).loadout;

const withBuild = (doc, i, build) => ({ ...doc, builds: doc.builds.map((b, j) => (j === i ? build : b)) });

// `loadout` becomes level `level`'s own in build `i` (normalized to the level).
export function withPreset(doc, i, level, loadout) {
  const b = doc.builds[i];
  return withBuild(doc, i, { ...b, levels: { ...b.levels, [level]: normalizeLoadout(loadout, level) } });
}

// The levels above `level` (up to `max`) that inherit from it: up to, not past, the next level with its own.
export function carryTargets(build, level, max) {
  const out = [];
  for (let n = level + 1; n <= max; n++) { if (levelsOf(build).includes(n)) break; out.push(n); }
  return out;
}
// Level `level`'s loadout copied into each of carryTargets, so they keep it whatever happens to `level` later.
export function carryUp(doc, i, level, max) {
  const b = doc.builds[i], from = presetAt(b, level).loadout, levels = { ...b.levels };
  for (const n of carryTargets(b, level, max)) levels[n] = normalizeLoadout(from, n);
  return withBuild(doc, i, { ...b, levels });
}

// A name not used by another build: `base`, or `base 2`, `base 3`...
function freeName(doc, base) {
  const taken = new Set(doc.builds.map((b) => b.name.toLowerCase()));
  const root = cleanName(base);
  if (!taken.has(root.toLowerCase())) return root;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`, name = `${root.slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export const canAdd = (doc) => doc.builds.length < MAX_BUILDS;
// A new build (the default loadout at `level`), made active. Unchanged when there are MAX_BUILDS already.
export function addBuild(doc, level = START_POINTS) {
  if (!canAdd(doc)) return doc;
  const build = { name: freeName(doc, `Build ${doc.builds.length + 1}`), levels: { [level]: normalizeLoadout(DEFAULT_LOADOUT, level) } };
  return { ...doc, active: doc.builds.length, builds: [...doc.builds, build] };
}
// A copy of build `i`, after it, made active.
export function duplicateBuild(doc, i) {
  if (!canAdd(doc) || !doc.builds[i]) return doc;
  const b = doc.builds[i], copy = { name: freeName(doc, b.name), levels: JSON.parse(JSON.stringify(b.levels)) };
  const builds = [...doc.builds.slice(0, i + 1), copy, ...doc.builds.slice(i + 1)];
  return { ...doc, active: i + 1, builds };
}
// Build `i` gone (never the last one); the active one stays active, or its neighbour takes over.
export function deleteBuild(doc, i) {
  if (doc.builds.length <= 1 || !doc.builds[i]) return doc;
  const builds = doc.builds.filter((_, j) => j !== i);
  const active = doc.active > i ? doc.active - 1 : Math.min(doc.active, builds.length - 1);
  return { ...doc, active, builds };
}
export function renameBuild(doc, i, name) {
  if (!doc.builds[i]) return doc;
  const others = { ...doc, builds: doc.builds.filter((_, j) => j !== i) };
  return withBuild(doc, i, { ...doc.builds[i], name: freeName(others, cleanName(name, doc.builds[i].name)) });
}
export const selectBuild = (doc, i) => (doc.builds[i] ? { ...doc, active: i } : doc);

// `build` (the hangar's unsaved loadouts, { levels }) kept as a new build named `name` (or the next free "Build N"),
// after the others. The build in use does not change. Unchanged when there are MAX_BUILDS already.
export function saveAsBuild(doc, build, name) {
  if (!canAdd(doc)) return doc;
  const levels = cleanLevels(build?.levels);
  if (!Object.keys(levels).length) return doc;
  const kept = { name: freeName(doc, name ? cleanName(name) : `Build ${doc.builds.length + 1}`), levels };
  return { ...doc, builds: [...doc.builds, kept] };
}
