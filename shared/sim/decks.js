// One-way decks (a map solid with `oneWay`): what holds a thing up and what lets it by. Everything here goes by the
// map and by where the bodies are, and by two numbers of the mech's that are predicted with the rest of it
// (Mech.sysVars), so the browser's sim says the same as the server's.
//
// The rules, the same for every body:
//   - A deck is a floor to what is over it and nothing at all to the rest: from below and from the sides it is air.
//   - A mech goes by its whole hull. A piece that is over the deck and has sunk through its top means the mech is on
//     its way through, and no piece of it is held until all are clear. A piece past the deck's end does not count:
//     a wheel hanging over the edge, or still on the ramp up to it, lets nothing fall.
//   - Down, pressed while standing on a deck, goes through that deck, however short the press. The next one catches.
//     Down kept held goes on through the next after DROP_HOLD ticks stood on it. Held in the air it is a dive, and a
//     dive lands on a deck as on any floor.
//   - A body that floats (meta.passesDecks: the Hover Sphere and its like) is never held by one.

export const DECK_SLOP = 0.14;   // m: sunk this far or less into a deck's top, a thing is still on top of it
export const DROP_HOLD = 12;     // ticks stood on a deck with down still held from before, until it lets go
export const NO_DECK = 1e6;      // Mech.dropTop when it is dropping through none
const REACH = 0.15;              // m over a deck's top that still counts as standing on it (at scale 1)
const SIDE = 0.02;               // m: how far past a deck's ends a piece touching it is looked at

// The decks of a map as runs { x0, x1, top }: planks laid end to end at one height are one deck. Returns the list and,
// by solid, the run it is part of.
export function deckRuns(solids) {
  const runs = [], of = new Map(), planks = [];
  for (const solid of solids) {
    if (!solid.oneWay) continue;
    let x0 = Infinity, x1 = -Infinity, top = Infinity;
    for (const [x, y] of solid.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); top = Math.min(top, y); }
    planks.push({ solid, x0, x1, top: Math.fround(top) });
  }
  planks.sort((a, b) => a.top - b.top || a.x0 - b.x0);
  let run = null;
  for (const p of planks) {
    if (run && run.top === p.top && p.x0 <= run.x1 + 0.01) run.x1 = Math.max(run.x1, p.x1);
    else runs.push(run = { x0: p.x0, x1: p.x1, top: p.top });
    of.set(p.solid, run);
  }
  return { runs, of };
}

// The lowest point (the greatest y) of a body's solid shapes between x0 and x1, with the body at `at` ({ x, y, s, c }:
// position, sine and cosine of its angle). -Infinity when none of it is there.
export function lowestIn(body, at, x0, x1) {
  let low = -Infinity;
  for (let f = body.getFixtureList(); f; f = f.getNext()) {
    if (f.isSensor()) continue;
    const shape = f.getShape();
    if (shape.m_type === 'circle') {
      const p = shape.m_p, r = shape.m_radius, cx = at.x + at.c * p.x - at.s * p.y, cy = at.y + at.s * p.x + at.c * p.y;
      const d = Math.max(x0, Math.min(x1, cx)) - cx;
      if (Math.abs(d) < r) low = Math.max(low, cy + Math.sqrt(r * r - d * d));
      continue;
    }
    const pts = shape.m_vertices, n = pts.length;
    let px = at.x + at.c * pts[n - 1].x - at.s * pts[n - 1].y, py = at.y + at.s * pts[n - 1].x + at.c * pts[n - 1].y;
    for (let i = 0; i < n; i++) {
      const qx = at.x + at.c * pts[i].x - at.s * pts[i].y, qy = at.y + at.s * pts[i].x + at.c * pts[i].y;
      const a = Math.max(x0, Math.min(px, qx)), b = Math.min(x1, Math.max(px, qx));
      if (a <= b) {
        if (qx === px) low = Math.max(low, py, qy);
        else { const k = (qy - py) / (qx - px); low = Math.max(low, py + k * (a - px), py + k * (b - px)); }
      }
      px = qx; py = qy;
    }
  }
  return low;
}

// The highest point (the least y) of a body's solid shapes, likewise.
function highest(body, at) {
  let high = Infinity;
  for (let f = body.getFixtureList(); f; f = f.getNext()) {
    if (f.isSensor()) continue;
    const s = f.getShape();
    if (s.m_type === 'circle') high = Math.min(high, at.y + at.s * s.m_p.x + at.c * s.m_p.y - s.m_radius);
    else for (const v of s.m_vertices) high = Math.min(high, at.y + at.s * v.x + at.c * v.y);
  }
  return high;
}

// Where a body is, as lowestIn wants it.
export function placeOf(body, out = {}) {
  const xf = body.getTransform();
  out.x = xf.p.x; out.y = xf.p.y; out.s = xf.q.s; out.c = xf.q.c;
  return out;
}

// Whether a touch of `ent` on the deck `run` is solid.
const here = {};
export function holds(run, ent) {
  const mech = ent.mech;
  if (mech && !(ent.kind.vital || ent.kind.hull)) return false;   // (weapons and modules never catch on a deck)
  if (lowestIn(ent.body, placeOf(ent.body, here), run.x0 - SIDE, run.x1 + SIDE) > run.top + DECK_SLOP) return false;
  return !mech || mech.drop.heldBy(run);
}

// A mech's dealings with decks. `mech.dropTop` (the height of the deck it is dropping through, or NO_DECK) and
// `mech.dropHold` (ticks stood on one with down held) are its state.
export class DeckDrop {
  constructor(mech) {
    this.mech = mech;
    this.passes = !!mech.body.meta.passesDecks;
    this.hull = mech.ents.filter((e) => e.kind.vital || e.kind.hull).map((ent) => ({ ent, at: placeOf(ent.body) }));
  }

  // Notes where the hull is. The world's step is judged by where it began: a piece that meets the deck part-way
  // through a step does so before the others have been stopped, and they would seem to have fallen through.
  mark() { if (!this.passes) for (const h of this.hull) if (!h.ent.gone) placeOf(h.ent.body, h.at); }

  // The lowest point of the hull over a deck.
  low(run) {
    let low = -Infinity;
    for (const h of this.hull) if (!h.ent.gone) low = Math.max(low, lowestIn(h.ent.body, h.at, run.x0, run.x1));
    return low;
  }

  // Whether a deck is a floor to this mech now.
  heldBy(run) { return !this.passes && run.top !== this.mech.dropTop && this.low(run) <= run.top + DECK_SLOP; }

  // Whether it is on its way through a deck, up or down: let go of it, or sunk into it, and not yet wholly `depth`
  // under its top.
  through(run, depth = 0) {
    const low = this.low(run);
    return low !== -Infinity && (run.top === this.mech.dropTop || low > run.top + DECK_SLOP) && !this.under(run.top + depth);
  }

  // Once a tick, before its parts step: `buttons` as the pilot holds them, `was` as they were last tick, DOWN the key.
  step(runs, buttons, was, DOWN) {
    const mech = this.mech;
    if (this.passes) return;
    const down = buttons & DOWN;
    this.mark();
    if (!down && mech.dropTop === NO_DECK) { mech.dropHold = 0; return; }
    const reach = (mech.body.deckReach ?? REACH) * mech.scale;
    let on = null, through = false;
    for (const run of runs) {
      const low = this.low(run);
      if (low === -Infinity) continue;
      const over = run.top - low;   // how far above the deck its lowest point is
      if (run.top === mech.dropTop) { if (over <= reach + REACH && !this.under(run.top)) through = true; }
      else if (over <= reach && over >= -DECK_SLOP && (!on || run.top < on.top)) on = run;
    }
    if (!through) mech.dropTop = NO_DECK;   // all of it is past the deck, or off it
    if (!down || !on) { mech.dropHold = 0; return; }
    if (was & DOWN && ++mech.dropHold < DROP_HOLD) return;
    mech.dropHold = 0;
    mech.dropTop = on.top;
    for (const e of mech.ents) e.body.setAwake(true);   // (a sleeping body's contacts are not looked at)
  }

  // Whether the whole hull is below a height.
  under(top) { return this.hull.every(({ ent, at }) => ent.gone || highest(ent.body, at) > top); }
}
