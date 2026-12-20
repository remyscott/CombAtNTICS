// A one-way deck (shared/sim/decks.js), drawn as what it is: a catwalk. A plank to stand on along its top, and under
// it an open truss (a bottom chord, end posts and diagonal braces) that the far wall shows through, so it reads at a
// glance as something you come up through and shoot through, not a wall. Picture only: the sim's deck is still the
// one solid rectangle. trussOf(solid) -> the pieces to draw in its place, each a solid like it ({ t, pts, finish, sq }).

const TREAD = 0.2;    // m: the plank along the top
const CHORD = 0.1;    // m: the rail along the bottom
const POST = 0.14;    // m: the uprights at either end
const BRACE = 0.13;   // m: a diagonal's width, measured across
const BAY = 1.1;      // m: about how far apart the braces cross

export function trussOf(solid) {
  const pts = solid.pts;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const h = y1 - y0, piece = (p) => ({ ...solid, t: 'poly', pts: p });
  // (a deck too thin for a truss stays a plank)
  if (h < TREAD + CHORD + 0.3 || x1 - x0 < 1) return [solid];
  const rect = (a, b, c, d) => piece([[a, b], [c, b], [c, d], [a, d]]);
  const out = [rect(x0, y0, x1, y0 + TREAD), rect(x0, y1 - CHORD, x1, y1), rect(x0, y0 + TREAD, x0 + POST, y1 - CHORD), rect(x1 - POST, y0 + TREAD, x1, y1 - CHORD)];
  const ia = x0 + POST, ib = x1 - POST, n = Math.max(1, Math.round((ib - ia) / BAY)), bay = (ib - ia) / n;
  const top = y0 + TREAD, bot = y1 - CHORD, rise = bot - top;
  const w = BRACE * Math.hypot(bay, rise) / rise;   // its width along the level, for BRACE across
  for (let i = 0; i < n; i++) {
    const a = ia + i * bay, b = a + bay;
    // zigzag: down to the right, then up to the right
    out.push(i % 2 === 0 ? piece([[a, top], [a + w, top], [b, bot], [b - w, bot]]) : piece([[b - w, top], [b, top], [a + w, bot], [a, bot]]));
    if (i > 0 && i % 2 === 0) out.push(rect(a - POST / 2, top, a + POST / 2, bot));   // an upright where two braces meet the plank
  }
  return out;
}
