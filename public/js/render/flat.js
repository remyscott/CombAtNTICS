// Minimal graphics (Settings > Graphics > Minimal): the arena drawn as flat shapes, for machines that cannot keep up
// with the lit metal, the lights and the particles. What is drawn is each thing's real collision shape, so what you
// see is exactly what can hit and be hit. It stays readable: every mech in its pilot's colour (the core full, armour
// darker, weapons lighter, cutting edges white), yours ringed in white, an eye showing which way each core faces,
// rounds in their tracer's colour and never smaller than a dot, wrecks grey, hazards red, belts amber, and a ring
// for every blast. Names, bars, numbers, ropes, beams and the crosshair are drawn as ever (scene.js).
//
//   const flat = createFlat(scene, { depth, groundDepth });
//   flat.setOn(true); flat.map(client.map);                 // the terrain, drawn once per map (and again after a
//                                                           // dig: flat.rev is the map.drift.rev it was drawn at)
//   every frame: flat.begin(); flat.thing(...) per thing; flat.end(dt);
//   flat.ring(x, y, r, color) for a blast (metres)

import { PPM } from './metal.js';

export const FLAT = {
  bg: 0x101318,         // behind everything (no backdrop)
  solid: 0x272c34, solidEdge: 0x7d8794,
  decor: 0x181b21,      // scenery behind the play: barely there
  belt: 0xffc040,       // a conveyor's edge
  hazard: 0xff4d3a,     // spikes and anything else in the map that hurts
  prop: 0x5e5546, propEdge: 0xc8b48a,
  wreck: 0x3e3c3a, wreckEdge: 0x6e6964,
  round: 0xffd25e,      // a round with no colour of its own
  dark: 0x0b0d10,
  own: 0xffffff,        // the ring round your own core
};

/** a -> b by k (0..1), 0xRRGGBB. */
export function mix(a, b, k) {
  const ch = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/**
 * The look of one thing in minimal graphics, from what it is: { fill, fillA, edge, edgeW (screen px), cut (the
 * edge of its damaging shapes, or null), dot (min radius in screen px, rounds), order (draw pass 0..3) }.
 *   kind: its KINDS entry; pilot: its pilot's colour (null if no mech's); own: it is part of your mech;
 *   core: it is a core; weapon: it is part of a weapon.
 */
export function flatStyle(kind, { pilot = null, own = false, core = false, weapon = false } = {}) {
  if (kind.wreck) return { fill: FLAT.wreck, fillA: 0.9, edge: FLAT.wreckEdge, edgeW: 1, cut: null, dot: 0, order: 0 };
  if (kind.name === 'spark') return { fill: 0xffd25e, fillA: 1, edge: 0xffffff, edgeW: 0, cut: null, dot: 1.5, order: 3 };
  if (kind.cat === 'proj' || kind.cat === 'fx') {
    const c = kind.tracer?.color ?? kind.trail?.color ?? kind.glow?.color ?? FLAT.round;
    return { fill: c, fillA: 1, edge: mix(c, 0xffffff, 0.65), edgeW: 1, cut: null, dot: 2.5, order: 3 };
  }
  if (pilot != null) {
    if (core) return { fill: pilot, fillA: 1, edge: own ? FLAT.own : mix(pilot, 0xffffff, 0.55), edgeW: own ? 2.5 : 1.5, cut: null, dot: 0, order: 2 };
    if (weapon) return { fill: mix(pilot, 0xffffff, 0.45), fillA: 1, edge: mix(pilot, FLAT.dark, 0.5), edgeW: 1.5, cut: 0xffffff, dot: 0, order: 1 };
    return { fill: mix(pilot, FLAT.dark, 0.5), fillA: 1, edge: own ? mix(pilot, 0xffffff, 0.5) : pilot, edgeW: 1.5, cut: 0xffffff, dot: 0, order: 1 };
  }
  // A thing with no pilot: a crate, a ball, a dummy's loose part.
  return { fill: FLAT.prop, fillA: 1, edge: FLAT.propEdge, edgeW: 1, cut: kind.shapes?.some((s) => s.dmg) ? FLAT.hazard : null, dot: 0, order: 0 };
}

export function createFlat(scene, { depth, groundDepth = 0 }) {
  const ground = scene.add.graphics().setDepth(groundDepth).setVisible(false);
  const planks = scene.add.graphics().setDepth(groundDepth).setVisible(false);   // the one-way decks, which thin out
  const g = scene.add.graphics().setDepth(depth).setVisible(false);
  let decks = [];
  const rings = [];     // blasts: { x, y, r (px), color, life, max }
  let on = false, px = 1, rev = -1;
  const pts = (list, X, Y, c, s) => list.map(([x, y]) => ({ x: X + (x * c - y * s) * PPM, y: Y + (x * s + y * c) * PPM }));

  // One shape of a thing at (X, Y) px turned by a (c = cos a, s = sin a).
  function shape(sh, X, Y, c, s, fill, fillA, edge, edgeW, edgeA) {
    if (sh.t === 'circle') {
      const x = sh.x || 0, y = sh.y || 0, cx = X + (x * c - y * s) * PPM, cy = Y + (x * s + y * c) * PPM, r = sh.r * PPM;
      if (fillA > 0) g.fillStyle(fill, fillA).fillCircle(cx, cy, r);
      if (edgeW > 0) g.lineStyle(edgeW * px, edge, edgeA).strokeCircle(cx, cy, r);
    } else {
      const p = pts(sh.pts, X, Y, c, s);
      if (fillA > 0) g.fillStyle(fill, fillA).fillPoints(p, true);
      if (edgeW > 0) g.lineStyle(edgeW * px, edge, edgeA).strokePoints(p, true);
    }
  }

  return {
    get on() { return on; },
    get rev() { return rev; },
    setOn(v) { on = !!v; ground.setVisible(on); planks.setVisible(on); g.setVisible(on); if (!on) { g.clear(); rings.length = 0; } },

    /** Draw the map's terrain (metres): scenery faint, solids filled with a light edge, hazards red, belts amber. */
    map(map) {
      ground.clear(); planks.clear();
      rev = map?.drift?.rev ?? -1;
      decks = (map?.solids || []).filter((s) => s.oneWay && s.pts).map((s) => ({ q: s.pts.map(([x, y]) => ({ x: x * PPM, y: y * PPM })), x0: Math.min(...s.pts.map((p) => p[0])), x1: Math.max(...s.pts.map((p) => p[0])), y: Math.min(...s.pts.map((p) => p[1])) }));
      if (!map) return;
      const poly = (s) => (s.pts || (Array.isArray(s) ? s : null));
      for (const d of map.decor || []) { const p = poly(d); if (p) ground.fillStyle(FLAT.decor, 1).fillPoints(p.map(([x, y]) => ({ x: x * PPM, y: y * PPM })), true); }
      const rock = [];
      for (const s of map.solids || []) {
        if (s.oneWay && s.pts) continue;   // (decks())
        // the Drift's rock is many pieces: filled here, and only its surface edged (below)
        if (s.rock && s.pts) { rock.push(s); ground.fillStyle(FLAT.solid, 1).fillPoints(s.pts.map(([x, y]) => ({ x: x * PPM, y: y * PPM })), true); continue; }
        const hurt = s.dmg || s.finish?.detail === 'spikes';
        if (s.t === 'circle') {
          ground.fillStyle(hurt ? mix(FLAT.hazard, FLAT.dark, 0.5) : FLAT.solid, 1).fillCircle((s.x || 0) * PPM, (s.y || 0) * PPM, s.r * PPM);
          ground.lineStyle(2, hurt ? FLAT.hazard : FLAT.solidEdge, 1).strokeCircle((s.x || 0) * PPM, (s.y || 0) * PPM, s.r * PPM);
          continue;
        }
        const p = poly(s);
        if (!p) continue;
        const q = p.map(([x, y]) => ({ x: x * PPM, y: y * PPM }));
        if (s.sensor) { ground.lineStyle(1.5, FLAT.solidEdge, 0.35).strokePoints(q, true); continue; }
        ground.fillStyle(hurt ? mix(FLAT.hazard, FLAT.dark, 0.55) : FLAT.solid, 1).fillPoints(q, true);
        ground.lineStyle(2, hurt ? FLAT.hazard : s.conveyor ? FLAT.belt : FLAT.solidEdge, 1).strokePoints(q, true);
      }
      // An edge two pieces of rock share is a seam inside it, and so is one on a square's border with rock past it.
      if (rock.length) {
        const key = (a, b) => { const ka = Math.round(a[0] * 100) + ',' + Math.round(a[1] * 100), kb = Math.round(b[0] * 100) + ',' + Math.round(b[1] * 100); return ka < kb ? ka + '|' + kb : kb + '|' + ka; };
        const n = new Map();
        for (const s of rock) for (let i = 0; i < s.pts.length; i++) { const k = key(s.pts[i], s.pts[(i + 1) % s.pts.length]); n.set(k, (n.get(k) || 0) + 1); }
        ground.lineStyle(2, FLAT.solidEdge, 1).beginPath();
        for (const s of rock) {
          const p = s.pts;
          let area = 0;
          for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; area += a[0] * b[1] - b[0] * a[1]; }
          for (let i = 0; i < p.length; i++) {
            const a = p[i], b = p[(i + 1) % p.length];
            if (n.get(key(a, b)) > 1) continue;
            // (outward: the side away from the piece)
            if (a[0] === b[0] && map.drift?.solidAt?.(a[0] + (b[1] > a[1] ? 1 : -1) * Math.sign(area) * 0.05, (a[1] + b[1]) / 2)) continue;
            ground.moveTo(a[0] * PPM, a[1] * PPM).lineTo(b[0] * PPM, b[1] * PPM);
          }
        }
        ground.strokePath();
      }
    },

    /** The one-way decks, each as solid as it is to you: `fade` (render/deckfade.js), (x, y) m the view's middle, `reach` m round it. */
    decks(fade, x, y, reach) {
      planks.clear();
      for (const d of decks) {
        if (d.x1 < x - reach || d.x0 > x + reach || Math.abs(d.y - y) > reach) continue;
        const a = fade.alpha(Math.max(d.x0, Math.min(d.x1, fade.x)), d.y);
        planks.fillStyle(FLAT.solid, a).fillPoints(d.q, true);
        planks.lineStyle(2, FLAT.solidEdge, a).strokePoints(d.q, true);
      }
    },

    /** Start a frame; `screenPx` is one screen pixel in world units (cssPx). */
    begin(screenPx) { px = screenPx; g.clear(); },

    /**
     * A thing: its collision `shapes` (metres, its own frame) at (X, Y) px turned by `a`, in look `st` (flatStyle),
     * `alpha` its share drawn (a cloak's fade), `hot` it was just hit (a white flash). `eye`: a core's [x, y] eye
     * (metres, its frame), drawn as a dark-ringed white dot so the way it faces reads.
     */
    thing(shapes, X, Y, a, st, alpha = 1, hot = false, eye = null) {
      const c = Math.cos(a), s = Math.sin(a);
      const fill = hot ? 0xffffff : st.fill;
      for (const sh of shapes) {
        if (sh.sensor) continue;
        const cut = sh.dmg && st.cut != null;
        shape(sh, X, Y, c, s, fill, st.fillA * alpha, cut ? st.cut : st.edge, cut ? Math.max(st.edgeW, 1.5) : st.edgeW, alpha);
      }
      if (st.dot > 0) g.fillStyle(fill, alpha).fillCircle(X, Y, st.dot * px);   // a round is never too small to see
      if (eye) {
        const ex = X + (eye[0] * c - eye[1] * s) * PPM, ey = Y + (eye[0] * s + eye[1] * c) * PPM, r = Math.max(2.5 * px, 0.13 * PPM);
        g.fillStyle(FLAT.dark, alpha).fillCircle(ex, ey, r * 1.45);
        g.fillStyle(0xffffff, alpha).fillCircle(ex, ey, r);
      }
    },

    /** A line (px), e.g. a burning mech's outline flicker. */
    line(x1, y1, x2, y2, w, color, a = 1) { g.lineStyle(w * px, color, a).lineBetween(x1, y1, x2, y2); },
    circle(x, y, r, w, color, a = 1) { g.lineStyle(w * px, color, a).strokeCircle(x, y, r); },

    /** A blast at (x, y) metres, `r` metres across at its widest, in `color`: a ring that swells and fades. */
    ring(x, y, r, color = 0xffa040, life = 0.4) {
      if (!on) return;
      if (rings.length > 40) rings.shift();
      rings.push({ x: x * PPM, y: y * PPM, r: r * PPM, color, life, max: life });
    },

    /** End a frame: the blasts, `dt` seconds on. */
    end(dt) {
      for (let i = rings.length - 1; i >= 0; i--) {
        const o = rings[i];
        o.life -= dt;
        if (o.life <= 0) { rings.splice(i, 1); continue; }
        const k = 1 - o.life / o.max, R = o.r * (0.3 + 0.7 * Math.sqrt(k));
        if (k < 0.35) g.fillStyle(o.color, 0.22 * (1 - k / 0.35)).fillCircle(o.x, o.y, R);
        g.lineStyle(Math.max(2 * px, o.r * 0.08 * (1 - k)), o.color, 0.9 * (1 - k)).strokeCircle(o.x, o.y, R);
      }
    },

    destroy() { ground.destroy(); planks.destroy(); g.destroy(); },
  };
}
