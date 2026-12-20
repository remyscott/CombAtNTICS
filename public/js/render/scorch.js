// The shapes of scorch marks (ultrafx.js): a mark is not a picture laid near a wall but a mesh cut to the rock itself.
// From where the heat was, rays go out all the way round; each enters the rock somewhere and the burn goes on into it
// a little way. Joined up, they cover exactly the rock that faced the blast: round corners, under ledges, into a
// crack, and never over the air or behind what stood in the way.
//
// The textures are polar to match: u is the way round (0..1), v how far the burn has carried (0 at the heat's nearest,
// 1 where it gives out; going through rock uses it up `rock` times as fast as going through air).
//   blast   a charred star: long and short rays thrown out from the middle, pale ash scoured between them
//   fire    no rays: blotches of brown-black char with a scorched tan edge, its outline in soft tongues
//   hot     white, for the glow of either while it cools
import { vnoise, fbm, clamp01, smoothstep } from './noise.js';

const TAU = Math.PI * 2;
const ROCK = 2;                      // a metre of rock stops as much of the burn as this many of air, unless told otherwise
const RAYS = 40, SPLITS = 7;         // rays to start with; how often the gap between two is halved to find a corner
const SNAP = 0.015, SNAP_V = 0.04;   // how far (m, and along v) a straight join may miss the ray between its two
const SEAM = 0.03;                   // rocks this near each other (m) are one rock

/**
 * Where the ray from (x, y) along (dx, dy) first enters rock and comes out of it again, metres along it: [in, out],
 * or null within `far`. polys: convex outlines [[x, y], ...]; those that touch or overlap count as one.
 */
export function throughRock(polys, x, y, dx, dy, far) {
  const spans = [];
  for (const pts of polys) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      // which side of the ray's line each end is on
      const sa = (a[0] - x) * dy - (a[1] - y) * dx, sb = (b[0] - x) * dy - (b[1] - y) * dx;
      if ((sa > 0) === (sb > 0)) continue;
      const k = sa / (sa - sb), t = (a[0] + (b[0] - a[0]) * k - x) * dx + (a[1] + (b[1] - a[1]) * k - y) * dy;
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    }
    if (hi > Math.max(lo, 0) + 1e-6 && lo < far) spans.push([Math.max(0, lo), hi]);
  }
  if (!spans.length) return null;
  spans.sort((p, q) => p[0] - q[0]);
  const out = spans[0];
  for (let i = 1; i < spans.length && spans[i][0] <= out[1] + SEAM; i++) out[1] = Math.max(out[1], spans[i][1]);
  return out;
}

/**
 * The mesh of a burn from (x, y) reaching R metres: { vertices: [x, y, u, v, ...] (metres), indices: [a, b, c, 0, ...],
 * near (how far off the nearest rock is, m) }, or null when nothing is in reach. `turn`: where round the circle the
 * texture starts (radians). `rise`: how much further it reaches upwards (fire climbs), a share of R. `rock`: how fast rock uses the burn up.
 */
export function scorchMesh(polys, x, y, R, { turn = 0, rise = 0, rock = ROCK } = {}) {
  const far = (dy) => R * (1 + rise * Math.max(0, -dy));
  const cast = (a) => { const dx = Math.cos(a), dy = Math.sin(a), L = far(dy); return { a, dx, dy, L, hit: throughRock(polys, x, y, dx, dy, L) }; };
  const rays = [];
  let near = Infinity;
  for (let i = 0; i <= RAYS; i++) {
    const r = cast(turn + (i / RAYS) * TAU);
    rays.push(r);
    if (r.hit && r.hit[0] < near) near = r.hit[0];
  }
  if (near === Infinity) return null;
  // The burn is counted from a little short of the nearest rock, so a blast in the air still marks its wall properly.
  const from = near * 0.75;
  const ends = (r) => {
    if (r.hit === undefined || r.p !== undefined) return r;
    r.p = null;
    if (r.hit) {
      const [t0, t1] = r.hit, room = r.L - from, v0 = (t0 - from) / room, end = Math.min(t1, t0 + (r.L - t0) / rock);
      r.p = { x0: x + r.dx * t0, y0: y + r.dy * t0, x1: x + r.dx * end, y1: y + r.dy * end, v0, v1: v0 + ((end - t0) * rock) / room };
    }
    return r;
  };
  const vertices = [], indices = [];
  const off = (p, q, m, k) => Math.hypot((p['x' + k] + q['x' + k]) / 2 - m['x' + k], (p['y' + k] + q['y' + k]) / 2 - m['y' + k]) > SNAP
    || Math.abs((p['v' + k] + q['v' + k]) / 2 - m['v' + k]) > SNAP_V;
  const put = (r, k) => { vertices.push(r.p['x' + k], r.p['y' + k], (r.a - turn) / TAU, clamp01(r.p['v' + k])); return vertices.length / 4 - 1; };
  const join = (a, b, left) => {
    const m = ends(cast((a.a + b.a) / 2));
    if (!a.p && !b.p && !m.p) return;
    if (!a.p || !b.p || !m.p || off(a.p, b.p, m.p, 0) || off(a.p, b.p, m.p, 1)) {
      if (left > 0) { join(a, m, left - 1); join(m, b, left - 1); }
      return;   // (what is left is a sliver across a corner: nothing to draw)
    }
    const i = put(a, 0), j = put(a, 1), k = put(b, 1), l = put(b, 0);
    indices.push(i, j, k, 0, i, k, l, 0);
  };
  for (let i = 0; i < RAYS; i++) join(ends(rays[i]), ends(rays[i + 1]), SPLITS);
  return indices.length ? { vertices, indices, near } : null;
}

// ---- the textures

export const SCORCH_LOOKS = 3;       // each kind is baked this many ways
export const SCORCH_TEX = { blast: 'scorch-blast', fire: 'scorch-fire', hot: 'scorch-hot' };   // + the number of the look
const W = 1024, H = 128;

// Noise that closes on itself round the circle: `n` lumps round it, wandering slowly along v.
const round = (u, n, v, seed) => {
  const at = u * n, f = smoothstep(0, 1, clamp01((u - 0.9) / 0.1));
  const a = vnoise(at, v, seed);
  return f > 0 ? a + (vnoise(at - n, v, seed) - a) * f : a;
};

// One pixel of a kind: [r, g, b, a], colours 0..255, a 0..1.
const PIXEL = {
  blast(u, v, seed) {
    // How far each ray gets: broad lobes, with fine streaks on them, a few of which outrun the rest. A ray thins to
    // nothing along its length (soot thrown, not a blade cut out of it).
    const lobe = round(u, 11, 0.5, seed), spike = round(u, 88, v * 0.5, seed + 7), hair = round(u, 260, v, seed + 13);
    const len = 0.34 + 0.26 * lobe + 0.5 * spike ** 2.2 + 0.1 * (hair - 0.5);
    const gaps = smoothstep(0.1, 0.5, v) * (1 - smoothstep(0.25, 0.7, 0.6 * spike + 0.4 * hair));
    const rays = clamp01(1.25 * (1 - v / len)) ** 0.75 * (1 - 0.75 * gaps);
    // The char in the middle, its edge ragged, and a haze of soot under it all, wider where the blast threw more.
    const core = smoothstep(0.3 + 0.16 * lobe, 0.1, v + 0.07 * (hair - 0.5)), haze = 0.5 * smoothstep(0.5 + 0.45 * lobe, 0, v);
    const a = 1 - (1 - rays) * (1 - core) * (1 - haze);
    // A little pale ash blown between the rays, close in.
    const ash = smoothstep(0.66, 0.9, round(u, 120, v * 0.8, seed + 21)) * smoothstep(0.06, 0.2, v) * smoothstep(0.5, 0.25, v);
    const l = 8 + 12 * hair;
    return [l + 46 * ash, l * 0.9 + 41 * ash, l * 0.82 + 36 * ash, a * (0.95 - 0.2 * ash)];
  },
  fire(u, v, seed) {
    const tongue = round(u, 7, 0.5, seed) * 0.65 + round(u, 17, v * 1.5, seed + 3) * 0.35;
    const len = 0.5 + 0.5 * tongue, q = v / len;
    const blotch = round(u, 22, v * 4.5, seed + 9) * 0.6 + round(u, 50, v * 10, seed + 11) * 0.4;
    const a = smoothstep(1, 0.5, q + (blotch - 0.5) * 0.6) * (0.78 + 0.22 * blotch);
    // Black in the middle, then brown, then the tan of something only singed.
    const singe = smoothstep(0.45, 1, q + (blotch - 0.5) * 0.5);
    return [16 + 74 * singe, 11 + 38 * singe, 9 + 13 * singe, a * (0.94 - 0.3 * singe)];
  },
  hot(u, v, seed) {
    const len = 0.42 + 0.5 * round(u, 30, v, seed) ** 1.6;
    return [255, 255, 255, smoothstep(len, 0, v) ** 1.5 * (0.7 + 0.3 * fbm(u * 60, v * 6, seed))];
  },
};

/** One look of a kind ('blast', 'fire', 'hot') as RGBA pixels: { data, w, h }. */
export function bakeScorch(kind, look = 0) {
  const data = new Uint8ClampedArray(W * H * 4), px = PIXEL[kind], seed = 31 + look * 57;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H, edge = smoothstep(1, 0.86, v);
    for (let x = 0; x < W; x++) {
      const c = px((x + 0.5) / W, v, seed), j = (y * W + x) * 4;
      data[j] = c[0]; data[j + 1] = c[1]; data[j + 2] = c[2]; data[j + 3] = c[3] * edge * 255;
    }
  }
  return { data, w: W, h: H };
}
