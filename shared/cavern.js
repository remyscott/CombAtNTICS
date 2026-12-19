// Cavern maps: a map kept as a grid of 1.5 m cells (scripts/gen-caverns.js draws them; shared/caverns.data.js holds
// them as rows of text: '#' rock, '.' air, '=' a timber deck, '-' a steel bridge), turned here into the convex polygons a map is made of.
// The server and the browser both build them, from integers only, so both get exactly the same geometry.
//
// Rock is softened as it is built: a one-cell step in a floor becomes a ramp of one in two (wheels drive it), an
// inside corner gets a 45° fillet and an outside corner is cut back, so the grid does not read as blocks. Full rock
// cells are merged into rectangles; every edge two pieces share is split where the other piece's corners fall on it,
// so the renderer sees each seam as shared and draws its worn trim only where rock meets air.
export const CELL = 1.5;
export const AIR = 0, ROCK = 1, DECK = 2, STEEL = 3;
export const DECK_DEPTH = 1;   // m: a deck is the top of its cell, so there is a little more room under it than the grid says
export const BRIDGE_DEPTH = 0.7;
export const MAX_VERTS = 12;   // planck keeps at most this many points of a polygon
export const MAX_RECT = 6;     // cells: merged rectangles stay small enough that their split edges stay under MAX_VERTS

const CODE = { '#': ROCK, '.': AIR, '=': DECK, '-': STEEL };
export const CHARS = ['.', '#', '=', '-'];

export function parseGrid(rows) {
  const h = rows.length, w = rows[0].length, a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    if (rows[y].length !== w) throw new Error(`cavern row ${y} is ${rows[y].length} long, not ${w}`);
    for (let x = 0; x < w; x++) a[y * w + x] = CODE[rows[y][x]] ?? ROCK;
  }
  return { w, h, a, at: (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? ROCK : a[y * w + x]) };
}

// Rock and the air pieces that fill corners, in half-cell units (a cell spans 2 of them), each wound like rect().
// Returns { full: Uint8Array (1: a rock cell left square), shaped: [[pts]] }.
export function shapeCells(g) {
  const { w, h, at } = g;
  const full = new Uint8Array(w * h), claimed = new Uint8Array(w * h), shaped = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y) === ROCK) full[y * w + x] = 1;
  const air = (x, y) => at(x, y) === AIR && !(x >= 0 && y >= 0 && x < w && y < h && claimed[y * w + x]);
  const rock = (x, y) => at(x, y) === ROCK;
  const isFull = (x, y) => x < 0 || y < 0 || x >= w || y >= h || full[y * w + x] === 1;

  // Ramps: the top cell of a one-cell step and the air cell at its foot become one slope of one in two.
  const rampTo = (x, y, d) => rock(x, y) && rock(x, y + 1) && air(x, y - 1) && air(x + d, y) && air(x + d, y - 1)
    && rock(x + d, y + 1) && air(x + 2 * d, y) && air(x + 2 * d, y - 1) && rock(x + 2 * d, y + 1);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const r = rampTo(x, y, 1), l = rampTo(x, y, -1);
    if (r === l) continue;
    const d = r ? 1 : -1, X = 2 * x, Y = 2 * y;
    if (claimed[y * w + x + d]) continue;
    full[y * w + x] = 0; claimed[y * w + x + d] = 1;
    if (d > 0) {
      shaped.push([[X, Y], [X + 2, Y + 1], [X + 2, Y + 2], [X, Y + 2]]);
      shaped.push([[X + 2, Y + 1], [X + 4, Y + 2], [X + 2, Y + 2]]);
    } else {
      shaped.push([[X, Y + 1], [X + 2, Y], [X + 2, Y + 2], [X, Y + 2]]);
      shaped.push([[X, Y + 1], [X, Y + 2], [X - 2, Y + 2]]);
    }
  }

  // Fillets: an air cell in an inside corner of rock gets the half of it against the corner.
  const fillets = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!air(x, y)) continue;
    for (const [dx, dy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      if (!(rock(x + dx, y) && rock(x, y + dy) && rock(x + dx, y + dy) && isFull(x + dx, y) && isFull(x, y + dy))) continue;
      if (!(air(x - dx, y) && air(x, y - dy))) continue;
      fillets.push([x, y, dx, dy]);
      break;
    }
  }
  for (const [x, y, dx, dy] of fillets) {
    claimed[y * w + x] = 1;
    const X = 2 * x, Y = 2 * y;
    // the corner the fillet sits in, and the two cell corners either side of it
    const cx = dx < 0 ? X : X + 2, cy = dy > 0 ? Y + 2 : Y;
    shaped.push([[cx, cy], [cx === X ? X + 2 : X, cy], [cx, cy === Y ? Y + 2 : Y]]);
  }

  // Cuts: a rock corner with air on both sides of it and across it is cut back; one corner by the whole diagonal,
  // two or more by half of it each.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!full[y * w + x]) continue;
    const cut = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => air(x + dx, y) && air(x, y + dy) && air(x + dx, y + dy));
    const n = cut.filter(Boolean).length;
    if (!n) continue;
    const X = 2 * x, Y = 2 * y, corner = [[X, Y], [X + 2, Y], [X + 2, Y + 2], [X, Y + 2]];
    let pts;
    if (n === 1) pts = corner.filter((_, i) => !cut[i]);
    else {
      const half = [[[X, Y + 1], [X + 1, Y]], [[X + 1, Y], [X + 2, Y + 1]], [[X + 2, Y + 1], [X + 1, Y + 2]], [[X + 1, Y + 2], [X, Y + 1]]];
      pts = [];
      corner.forEach((c, i) => { for (const p of cut[i] ? half[i] : [c]) if (!pts.length || pts[pts.length - 1][0] !== p[0] || pts[pts.length - 1][1] !== p[1]) pts.push(p); });
      if (pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    }
    full[y * w + x] = 0;
    shaped.push(pts);
  }
  return { full, shaped };
}

// Full rock cells merged into rectangles (half-cell units), at most MAX_RECT a side, or `split` cells smaller.
export function mergeRects(g, full, limit) {
  const { w, h } = g, used = new Uint8Array(w * h), out = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!full[y * w + x] || used[y * w + x]) continue;
    const lim = limit(x, y);
    let x1 = x;
    while (x1 + 1 < w && x1 + 1 - x < lim && full[y * w + x1 + 1] && !used[y * w + x1 + 1]) x1++;
    let y1 = y;
    grow: while (y1 + 1 < h && y1 + 1 - y < lim) {
      for (let i = x; i <= x1; i++) if (!full[(y1 + 1) * w + i] || used[(y1 + 1) * w + i]) break grow;
      y1++;
    }
    for (let j = y; j <= y1; j++) for (let i = x; i <= x1; i++) used[j * w + i] = 1;
    out.push({ x, y, x1, y1 });
  }
  return out;
}

// Splits every axis-aligned edge at the corners of other pieces that lie along it.
export function weld(polys) {
  const byX = new Map(), byY = new Map();
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  for (const p of polys) for (const [x, y] of p) { add(byX, x, y); add(byY, y, x); }
  const sorted = (m) => new Map([...m].map(([k, s]) => [k, [...s].sort((a, b) => a - b)]));
  const X = sorted(byX), Y = sorted(byY);
  return polys.map((p) => {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      out.push(a);
      let along = null, fixed, from, to, horiz;
      if (a[0] === b[0]) { along = X.get(a[0]); fixed = a[0]; from = a[1]; to = b[1]; horiz = false; }
      else if (a[1] === b[1]) { along = Y.get(a[1]); fixed = a[1]; from = a[0]; to = b[0]; horiz = true; }
      if (!along) continue;
      const lo = Math.min(from, to), hi = Math.max(from, to);
      const mid = along.filter((v) => v > lo && v < hi);
      if (from > to) mid.reverse();
      for (const v of mid) out.push(horiz ? [v, fixed] : [fixed, v]);
    }
    return out;
  });
}

const area2 = (pts) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; };
const RECT_SIGN = Math.sign(area2([[0, 0], [1, 0], [1, 1], [0, 1]]));
export const wind = (pts) => (Math.sign(area2(pts)) === RECT_SIGN ? pts : pts.slice().reverse());

// The grid's rock as convex polygons in half-cell units, welded.
export function rockPolys(g) {
  const { full, shaped } = shapeCells(g);
  const size = new Map();   // "x,y" of a rectangle's first cell -> the most cells a side it may have
  for (let pass = 0; pass < 8; pass++) {
    const rects = mergeRects(g, full, (x, y) => size.get(x + ',' + y) ?? MAX_RECT);
    const polys = rects.map(({ x, y, x1, y1 }) => [[2 * x, 2 * y], [2 * x1 + 2, 2 * y], [2 * x1 + 2, 2 * y1 + 2], [2 * x, 2 * y1 + 2]])
      .concat(shaped.map(wind));
    const welded = weld(polys);
    const over = rects.filter((r, i) => welded[i].length > MAX_VERTS);
    if (!over.length) return welded;
    for (const r of over) {
      const k = r.x + ',' + r.y, cur = Math.max(r.x1 - r.x, r.y1 - r.y) + 1;
      size.set(k, Math.max(1, Math.ceil(cur / 2)));
    }
  }
  throw new Error('cavern rock would not weld under ' + MAX_VERTS + ' points a piece');
}

// The decks and bridges: one plank per run of cells of a kind.
export function deckRuns(g, kind = DECK) {
  const out = [];
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    if (g.at(x, y) !== kind || g.at(x - 1, y) === kind) continue;
    let x1 = x;
    while (g.at(x1 + 1, y) === kind && x1 + 1 < g.w) x1++;
    out.push({ x0: x, x1: x1 + 1, y });
  }
  return out;
}

const poly = (pts, extra) => ({ t: 'poly', pts, ...extra });
const rectM = (x0, y0, x1, y1, extra) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], extra);

// The map's static parts from its grid: solids (rock, decks, bridges, the frame round the outside) and decor (props
// under the planks that have a floor close below them, chains above the ones that hang from a ceiling; a bridge
// gets them along its length too).
export function cavernGeometry(rows, look) {
  const g = parseGrid(rows);
  const W = g.w * CELL, H = g.h * CELL, half = CELL / 2;
  const solids = rockPolys(g).map((p) => poly(p.map(([x, y]) => [x * half, y * half]), look.rock));
  const decor = [];
  const planks = deckRuns(g, DECK).map((r) => ({ ...r, finish: look.deck, depth: DECK_DEPTH }))
    .concat(deckRuns(g, STEEL).map((r) => ({ ...r, finish: look.bridge || look.deck, depth: BRIDGE_DEPTH })));
  for (const { x0, x1, y, finish, depth } of planks) {
    const top = y * CELL;
    solids.push(rectM(x0 * CELL, top, x1 * CELL, top + depth, finish));
    const at = [x0 * CELL + 0.45, x1 * CELL - 0.65];
    if (depth === BRIDGE_DEPTH) for (let x = x0 * CELL + 6; x < x1 * CELL - 5; x += 6) at.push(x);
    for (const x of at) {
      const cx = Math.floor(x / CELL);
      let down = y + 1; while (down < g.h && g.at(cx, down) === AIR) down++;
      let up = y - 1; while (up >= 0 && g.at(cx, up) === AIR) up--;
      if (g.at(cx, down) === ROCK && down - y <= 6) decor.push(rectM(x, top + depth, x + 0.2, down * CELL, look.prop));
      else if (g.at(cx, up) === ROCK && y - up <= 9) decor.push(rectM(x + 0.04, (up + 1) * CELL, x + 0.16, top, look.chain));
    }
  }
  solids.push(rectM(-6, -6, W + 6, 0, look.frame), rectM(-6, H, W + 6, H + 6, look.frame),
    rectM(-6, 0, 0, H, look.frame), rectM(W, 0, W + 6, H, look.frame));
  return { W, H, solids, decor, grid: g };
}
