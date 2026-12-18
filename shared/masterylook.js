// What a kill-streak mastery skin (shared/cosmetics.js MASTERY) does to a weapon's shapes and finish before they are
// baked. Pure, no DOM: the arena (public/js/scene.js viewLook), the hangar and scripts/mastery-sheet.js all use it.
//
// The layers themselves are drawn by the texture baker (public/js/render/textures.js, `mastery`), piece by piece
// from each piece's own outline: gold trim (tier 1), gold chevrons or a diamond (tier 2), solid gold with the trim
// line and marks etched in and lit in the pilot's colour (tier 3). This module does the rest of tier 3: every piece
// turned to gold, and the gold fittings bolted on.
//
// One rule dresses every weapon. A kind that the rule does not suit says so in its definition (shared/kinds.js
// defineKind), with `mastery`:
//   mastery: { fittings: false }              no fittings on this kind (a weapon's arm, a mount, a magazine drum)
//   mastery: { fittings: 'blade' | 'gun' }    which rule lays them out, when the kind's finish does not say
//                                             (default: 'blade' when finish.detail is 'blade', else 'gun')
//   mastery: { fittings: [shapes] }           the fittings themselves ({ t: 'poly', pts } in the kind's frame),
//                                             for a weapon neither rule suits
//   mastery: { plain: true }                  no skin at all on this kind (it is drawn as it always is)
// A single shape opts out of the trim and marks with `finish: { mastery: null }`; `finish: { marks: 'stud' }` gives its
// piece a diamond instead of chevrons however long it is (a magazine).

// Bumped when the look changes, so textures baked under the old rule are not reused (it is part of their key).
export const MASTERY_LOOK = 7;

// Plain polished gold: the fittings are too small to etch.
const FITTING = { metal: 'gold', detail: 'plain', rust: 0, polish: 0.6, mastery: null };

/**
 * A weapon kind's shapes in a mastery skin. `finish` (the kind's resolved finish) is changed in place; the shapes to
 * bake are returned. mastery: { tier, rgb } (masteryFinish).
 */
export function masteryLook(kind, shapes, finish, mastery) {
  const hint = kind.mastery || {};
  if (!mastery || hint.plain) return shapes;
  finish.mastery = mastery;
  // A piece that opts out of the trim (finish.mastery null) is still kept as well as the rest: the baker cuts the
  // rust of the pieces it dresses, so cut it here for those it does not.
  const care = mastery.tier === 1 ? 0.35 : 0;
  shapes = shapes.map((s) => (s.finish && s.finish.mastery === null && s.finish.rust ? { ...s, finish: { ...s.finish, rust: s.finish.rust * care } } : s));
  if (mastery.tier < 3) return shapes;
  // The top tier is solid gold, fittings and all, whatever paint is worn.
  finish.metal = 'gold';
  delete finish.tint;
  // (`piece` keeps pieces apart that differed only by their metal: each still gets its own trim and marks.)
  shapes = shapes.map((s) => (s.finish ? { ...s, finish: { ...s.finish, piece: s.finish.metal ?? '', metal: 'gold', tint: null } } : s));
  if (hint.fittings === false) return shapes;
  if (Array.isArray(hint.fittings)) return [...shapes, ...hint.fittings.map((s) => ({ ...s, finish: FITTING }))];
  const blade = hint.fittings ? hint.fittings === 'blade' : finish.detail === 'blade';
  return [...shapes, ...masteryFittings(shapes, blade)];
}

// The fittings, laid out from the weapon's shapes, for the eye only (the hitbox is the kind's own). A blade gets a
// pair of horns swept forward from its base; a gun gets two prongs flanking each muzzle and three raked fins along
// the barrel's back.
export function masteryFittings(shapes, blade) {
  const polys = shapes.filter((s) => s.t === 'poly' && !s.sensor && s.pts?.length >= 3);
  const out = [], put = (f, pts) => out.push({ t: 'poly', pts: pts.map(([a, v]) => [f.cx + f.ux * a - f.uy * v, f.cy + f.uy * a + f.ux * v]), finish: FITTING });
  // A frame along `pts`' longest edge, pointing away from the pivot: a point is (a along it, v across it) from its middle.
  const frame = (pts) => {
    let ux = 1, uy = 0, best = 0;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > best) { best = l; ux = (q[0] - p[0]) / l; uy = (q[1] - p[1]) / l; } });
    const ext = () => { const A = pts.map((p) => p[0] * ux + p[1] * uy), B = pts.map((p) => p[1] * ux - p[0] * uy); return [Math.min(...A), Math.max(...A), Math.min(...B), Math.max(...B)]; };
    let e = ext();
    if (e[0] + e[1] < 0) { ux = -ux; uy = -uy; e = ext(); }
    const am = (e[0] + e[1]) / 2, bm = (e[2] + e[3]) / 2;
    return { ux, uy, L: (e[1] - e[0]) / 2, W: (e[3] - e[2]) / 2, cx: am * ux - bm * uy, cy: am * uy + bm * ux };
  };
  if (blade) {
    // Each way a blade points from the pivot (a Double Blade has two): horns at the base, either side.
    for (const dir of [1, -1]) {
      const side = polys.filter((s) => s.pts.reduce((t, p) => t + p[0], 0) * dir > 0);
      if (!side.length) continue;
      const xs = side.flatMap((s) => s.pts.map((p) => p[0] * dir)), x0 = Math.min(...xs);
      const near = side.flatMap((s) => s.pts).filter((p) => p[0] * dir < x0 + 0.3).map((p) => p[1]);
      const y0 = Math.min(...near), y1 = Math.max(...near), W = (y1 - y0) / 2, k = Math.min(1.5, Math.max(0.7, W / 0.22));
      const f = { ux: dir, uy: 0, cx: x0 * dir, cy: (y0 + y1) / 2 };
      for (const sg of [1, -1]) put(f, [[0, sg * (W - 0.03)], [0.28 * k, sg * (W - 0.03)], [0.5 * k, sg * (W + 0.2 * k)], [0.22 * k, sg * (W + 0.1 * k)]]);
    }
    return out;
  }
  const frames = polys.map((s) => frame(s.pts)), longest = Math.max(0, ...frames.map((f) => f.L));
  for (const f of frames) {
    if (f.L < longest * 0.95 || f.L < 0.28 || f.L < f.W * 2.5) continue;
    const { L, W } = f, k = Math.min(1.8, Math.max(0.8, W / 0.1));
    for (const sg of [1, -1]) put(f, [[L - 0.2 * k, sg * (W - 0.015)], [L + 0.02 * k, sg * (W - 0.015)], [L + 0.15 * k, sg * (W + 0.035 * k)], [L - 0.06 * k, sg * (W + 0.075 * k)]]);
    // The fins: on the barrel's upper side (its outer side, for one of a pair), smaller towards the muzzle.
    const off = f.cy * f.ux - f.cx * f.uy, up = Math.abs(off) > 0.02 ? Math.sign(off) : (f.ux >= 0 ? -1 : 1);
    for (let i = 0; i < 3; i++) {
      const a = -L + (0.06 + i * 0.17) * k, hgt = (0.14 - 0.03 * i) * k;
      if (a + 0.16 * k > L - 0.24 * k) break;
      put(f, [[a, up * (W - 0.015)], [a + 0.16 * k, up * (W - 0.015)], [a - 0.05 * k, up * (W + hgt)]]);
    }
  }
  return out;
}
