// What the Drift's strip is made of, and the noise it is drawn with: what shared/drift.js and every biome share.
import { AIR, ROCK, DECK, STEEL, CELL } from '../cavern.js';
export { AIR, ROCK, DECK, STEEL, CELL };
export const LIQUID = 5, SCAFFOLD = 6, ICE = 7, SOFT = 8, CRUMBLE = 9, GRATE = 10, GLASS = 11, BOUNCE = 12;
export const N = 14;                 // cells in one square: 21 m

export function h3(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  return next;
}
export const fr = (x) => x - Math.floor(x);
export function vn(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = h3(xi, yi, s), b = h3(xi + 1, yi, s), c = h3(xi, yi + 1, s), d = h3(xi + 1, yi + 1, s);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
// What a body passes through; `pass` counts decks too.
export const open = (m) => m === AIR || m === LIQUID || m === SCAFFOLD;
// decks are drop-through: stand on them, jump up through them, so they never wall anything off
export const pass = (m) => m === AIR || m === DECK || m === LIQUID || m === SCAFFOLD;
export const solid = (m) => m === ROCK || m === STEEL || m >= ICE;
