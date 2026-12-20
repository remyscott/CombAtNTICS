// Where the furnaces above drain: black basalt, cooled into columns, over a river of slag.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in slagfall.parts.js, what the browser draws of its own
// in public/js/render/biomes/slagfall.js, its tests in test/biomes/slagfall.test.js.
//
// The ground is a Giant's Causeway in storeys. Everything is cut from upright columns three to five cells wide, and a
// column's top and foot move in steps of three rows, so every floor climbs like a stair and every ceiling hangs like
// organ pipes. There are no tiles: the whole of it is worked out along the strip, a column at a time (ground()):
//   the river    under the road all the way along, between the columns that carry it and stumps that do not reach
//   storeys      causeways one over another, STOREY rows apart, broken by gaps, one every three squares at the least;
//                trunks of columns tie them together
//   lips         a crust one row thick reaches out over some of the gaps; it gives way under a mech
//   slag lakes   let into the causeways, rimmed by columns
//   slagfalls    over some of the lakes, a chute cut up through everything: slag pours down it, on and off (parts)
//   necks        the throat of a dead vent, straight up from the road through every storey, the stub of a column every six rows
import { AIR, ROCK, LIQUID, CRUMBLE, N, solid } from './cells.js';
import { IRON, ZINC, ASH, PAD, cells } from './finishes.js';

const W = 4;                        // cells to a column, give or take one
const STOREY = 18;                  // rows from one causeway to the next
const SPAN = 3;                     // squares to a lake, a trunk and a gap in each storey
const CHUTE = 24;                   // rows a slagfall drops at most
const Q = 3;                        // rows to a step
const snap = (v) => Q * Math.round(v / Q);

// where column c starts, and which one cell x is in
const edge = (c, kit) => c * W + (kit.h(c, 0, 1) < 0.34 ? 1 : 0);
const colOf = (x, kit) => { const c = Math.floor(x / W); return x < edge(c, kit) ? c - 1 : c; };

const first = (i) => Math.ceil((i * SPAN * N) / W);   // the first column of span i
// The gap in storey j over span i: two or three columns from here on, clear of the lake in the first storey.
const gap = (j, i, kit) => kit.event('slagfall:gap' + j, i, SPAN, () => first(i) + (j === 1 ? 7 : Math.floor(kit.h(i, j, 13) * 8)));
const inGap = (j, c, kit) => { const i = Math.floor((c * W) / (SPAN * N)), a = c - gap(j, i, kit); return a >= 0 && a < (j === 1 ? 2 : 2 + (i & 1)); };
// Lake i: a run of `n` columns from `c0` sunk into causeway `j`, its slag a row under the rim. `fall`: slag pours into it.
const lake = (i, kit) => kit.event('slagfall:lake', i, SPAN, () => {
  const c0 = first(i) + 1 + Math.floor(kit.h(i, 1, 2) * 2), n = 2 + (kit.h(i, 2, 2) < 0.6 ? 1 : 0), cm = c0 + (n > 2 ? 1 : Math.floor(kit.h(i, 6, 2) * 2));
  const mid = (edge(cm, kit) + edge(cm + 1, kit)) / 2, R = kit.roadY(mid), top = Math.max(9, snap(R) - 15 - Q * Math.floor(kit.h(i, 3, 2) * 2));
  // (no lake where the road runs too near the roof to have a causeway between them)
  return R - top < 13 ? null : { i, c0, c1: c0 + n, cm, mid, top, fall: kit.h(i, 4, 2) < 0.6, up: kit.h(i, 5, 2) < 0.5 ? -1 : 1 };
});
// The slagfall of square k's stretch, or null: { x (the cell its middle line is left of), top (the lake's rim) }.
export const fallNear = (k, kit) => { const l = lake(Math.floor(k / SPAN), kit); return l?.fall ? l : null; };

// Column c from the roof down: its solid spans [[from, to)], the storeys' tops, and the slag standing on them.
const column = (c, kit) => kit.event('slagfall:col', c, W / N, () => {
  const x = edge(c, kit) + 2, R = kit.roadY(x), spans = [], tops = [], st = [], i = Math.floor(x / (SPAN * N));
  const step = (salt, most = 2) => Q * Math.floor(kit.h(c, salt, 3) * most);
  // the roof's pipes
  const roof = 2 + snap(5 * kit.noise(c * 0.17, 3.5, 4)) + step(1, 3);
  spans.push([0, roof]);
  // a lake (and its rim) is always on solid ground
  let l = null;
  for (let j = i - 1; j <= i + 1 && !l; j++) { const m = j < 0 ? null : lake(j, kit); if (m && c >= m.c0 - 2 && c <= m.c1 + 1) l = m; }
  for (let j = 1; ; j++) {
    const mid = R - 1 - STOREY * j + 9 * (kit.noise(c * 0.13, j * 9.1, 5) - 0.5);
    const own = j === 1 ? l : null;
    if (mid < 7 && !own) break;
    let th = 26 * (kit.noise(c * 0.11, j * 5.7, 6) - 0.36);
    if (th > 11) th = 11;
    if (own) th = Math.max(th, 6);
    if (th < 2.5 || (!own && inGap(j, c, kit))) { tops.push(null); st.push(null); continue; }
    let t = snap(mid - th * 0.45) - step(j * 2) - (kit.h(c, j, 12) < 0.14 ? 2 * Q : 0), u = snap(mid + th * 0.4) + step(j * 2 + 1, 3), wet = 0;
    if (own) {
      const bed = c >= own.c0 && c < own.c1, rim = c === own.c0 - 1 || c === own.c1;
      t = bed ? own.top + 3 : rim ? own.top - ((c < own.c0) === (own.up < 0) ? Q : 0) : own.top - step(9);
      if (bed) wet = own.top + 1;
      u = Math.max(u, own.top + 6 + step(8));
    }
    u = Math.min(u, Math.floor(R) - 7);
    if (u - t < Q) t = u - Q;
    spans.push([t, u]); tops.push(t); st.push(spans.at(-1));
    if (own) spans.own = [t, u, wet || t, own.fall && c === own.cm, c >= own.c0 - 1 && c <= own.c1, own.top];
  }
  // a storey comes no nearer the one over it than six rows
  for (let j = 1; j < spans.length; j++) for (const s of spans) if (s !== spans[j] && s[0] < spans[j][0] && s[1] > spans[j][0] - 6) s[1] = Math.max(s[0], spans[j][0] - 6);
  // a trunk: from the roof down into the first or the second causeway
  const tr = trunk(Math.floor(x / (SPAN * N)), kit);
  if (tr && Math.abs(c - tr.c) <= tr.hw && !l && !inGap(1, c, kit) && !inGap(2, c, kit)) spans.trunk = spans.push([0, Math.floor(R) - 8 - 2 * Q * Math.abs(c - tr.c) - step(11) - (tr.long ? 0 : STOREY)]);
  // under the road: a column that carries it, a stump, or open river
  const p = kit.noise(c * 0.21, 1.5, 7), foot = p > 0.6 ? 0 : p > 0.44 ? 3 + step(10) : 99;
  return { spans, tops, st, tied: !!spans.trunk, roof, foot, own: spans.own || null };
});
const trunk = (i, kit) => kit.event('slagfall:trunk', i, SPAN, () => (i < 0 || kit.h(i, 1, 8) > 0.8 ? null : {
  c: first(i) + Math.floor(kit.h(i, 2, 8) * 10), hw: 1 + (kit.h(i, 3, 8) < 0.4 ? 1 : 0), long: kit.h(i, 4, 8) < 0.6,
}));

// Square k, all of it but the road, the halls and the necks: N * H cells, row by row.
const ground = (k, kit) => kit.event('slagfall:ground', k, 1, () => {
  const { H } = kit, g = new Uint8Array(N * H), x0 = k * N, col = (c) => column(c, kit);
  for (let x = x0; x < x0 + N; x++) {
    const c = colOf(x, kit), o = col(c), fl = kit.floorAt(x), at = (y) => y * N + x - x0;
    for (const [a, b] of o.spans) for (let y = Math.max(0, a); y < Math.min(b, H); y++) g[at(y)] = ROCK;
    if (o.own) for (let y = o.own[2]; y < o.own[0]; y++) g[at(y)] = LIQUID;
    // a lip of crust out over a gap two columns wide or more
    if (o.tops[0] === null && kit.h(c, 1, 9) < 0.6) {
      const side = [c - 1, c + 1].filter((i) => col(i).tops[0] != null);
      if (side.length === 1) g[at(col(side[0]).tops[0])] = CRUMBLE;
    }
    for (let y = fl; y < H; y++) g[at(y)] = y >= fl + o.foot || y >= H - 2 ? ROCK : AIR;
  }
  // the chute of a slagfall, from its lake up
  const l = fallNear(k, kit);
  if (l) for (let x = Math.max(x0, edge(l.cm, kit)); x < Math.min(x0 + N, edge(l.cm + 1, kit)); x++) for (let y = Math.max(3, l.top + 1 - CHUTE); y <= l.top; y++) g[y * N + x - x0] = AIR;
  return g;
});

// The neck of a dead vent: a throat two columns wide.
const neck = (k, h, p, x, y, kit) => {
  const a = colOf(x, kit) - colOf(p.cx, kit), up = p.fl - y;
  if (a < 0 || a > 1 || y < 4 || up <= 0) return -1;
  if (up <= 6 || up % 6 > 1 || (Math.floor(up / 6) & 1) !== a) return AIR;
  // (a stub stands out of the rock beside it, and only there)
  const top = y - 1 + (up % 6), c = colOf(x, kit) + (a ? 1 : -1), beside = column(c, kit).spans;
  if ((top >= h.top - 1 && edge(c + 2, kit) > h.x0 && edge(c - 1, kit) < h.x1) || stranded(k, h, p, kit)(c, top)) return AIR;
  return beside.some(([p0, p1]) => p0 <= top && p1 > top + 1) ? ROCK : AIR;
};

// The hall: a sea cave. A vault of hanging pipes, long at its ends and short over the middle, and one or two great
// stacks of them hung down into it, or a lake's causeway standing through it.
const hallCell = (g, x, y, ry, kit) => {
  if (y < g.top || y >= Math.floor(ry)) return -1;
  // (a lake's causeway stands on through the hall where there is room over it, and what pours into it comes down from the roof)
  const c = colOf(x, kit), near = column(c, kit).own, lk = near && near[5] - g.top >= 7 ? near : null, own = lk?.[4] ? lk : null;
  if (own && y >= own[2] && y < own[5] + 6) return y < own[0] ? LIQUID : ROCK;
  if (lk) return AIR;   // (no pipes over it: they would shut it in)
  const cx = edge(c, kit) + 2, u = Math.abs(cx - g.mid) / ((g.x1 - g.x0) / 2), room = g.fy - g.top;
  let drop = snap(room * 0.35 * Math.min(1, u) ** 4) + Q * Math.floor(kit.h(c, 1, 10) * 2.3);
  const wide = (g.x1 - g.x0) / W, at = (cx - g.x0) / W, n = wide > 8 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    const s = (wide * (n === 1 ? 0.5 : i ? 0.7 : 0.3)) + 2 * (kit.h(g.i, i, 11) - 0.5), d = Math.abs(at - s);
    if (d < 1.1 && u < 0.75) drop = Math.max(drop, Math.min(room - 8, snap(room * 0.52)) - 2 * Q * Math.floor(d + kit.h(c, 2, 10) * 0.8));
  }
  return y - g.top < drop && y < ry - 7 ? ROCK : AIR;
};

// What stands in square k (slagfall.parts.js): the pour of a slagfall, crust over still slag, a hornito, a column.
const features = (f, kit) => {
  const { x0, at, M, u, clear, offRoad, apart, floors } = f, wet = (x, y) => at(x, y) === LIQUID && at(x, y - 1) === AIR;
  const l = fallNear(f.k, kit);
  if (l && Math.floor(l.mid / N) === f.k) {
    // two cells of the chute, all the way up
    const xa = Math.max(x0, Math.min(x0 + N - 2, Math.round(l.mid) - 1)), y = l.top + 1;
    let h = 0;
    while (wet(xa, y) && wet(xa + 1, y) && at(xa, y - 1 - h) === AIR && at(xa + 1, y - 1 - h) === AIR) h++;
    if (h >= 6 && solid(at(xa, y - 1 - h)) && solid(at(xa + 1, y - 1 - h))) {
      const b = [M(xa), M(y - h), M(xa + 2), M(y)];
      f.put({ type: 'slagfallFall', x: M(xa + 1), y: b[1], h: M(h), period: 8 + Math.floor(u(1) * 4), phase: +(u(2) * 8).toFixed(1), box: b, danger: b }, xa, y - 3);
    }
  }
  // crust: over every lake nothing pours into, and over some of the river where there is headroom under the road
  for (let y = 4, n = 0; y < kit.H - 1 && n < 3; y++) for (let x = x0; x < x0 + N && n < 3; x++) {
    let e = x;
    while (e < x0 + N && wet(e, y) && clear(e, y - 3, e, y - 1) && offRoad(e, y - 3, e, y)) e++;
    const river = y > kit.floorAt(x), still = river ? kit.h(x >> 3, y, 20) < 0.7 : !(l && Math.abs(x - l.mid) < 16);
    const plates = Math.floor((e - x) / 2);
    if (plates && still) { f.put({ type: 'slagfallCrust', x: M(x), y: M(y), n: plates, box: [M(x), M(y - 1), M(x + plates * 2), M(y)] }, x, y); n++; }
    x = Math.max(x, e);
  }
  const firm = (x, y) => at(x, y) === ROCK && y !== kit.floorAt(x) && at(x, y - 1) === AIR;
  if (u(3) < 0.6) {
    const s = f.pick(floors.filter(([x, y]) => x > x0 + 1 && x < x0 + N - 2 && apart(x, y) && firm(x - 1, y) && firm(x, y) && firm(x + 1, y)
      && clear(x - 1, y - 5, x + 1, y - 1) && clear(x - 3, y - 5, x + 3, y - 4) && offRoad(x - 3, y - 5, x + 3, y)), 4);
    if (s) {
      const x = M(s[0] + 0.5), y = M(s[1]);
      f.put({ type: 'slagfallHornito', x, y, period: 6 + Math.floor(u(5) * 4), phase: +(u(6) * 6).toFixed(1), box: [x - 2.25, y - 7.5, x + 2.25, y], danger: [x - 5.25, y - 7.5, x + 5.25, y] }, s[0], s[1]);
    }
  }
  if (u(7) < 0.7) {
    // a column that can be brought down: near an edge or a lake for choice
    const list = floors.filter(([x, y]) => x < x0 + N - 2 && apart(x, y) && firm(x, y) && firm(x + 1, y) && clear(x, y - 5, x + 1, y - 1) && offRoad(x, y - 5, x + 1, y));
    const over = (x, y) => at(x, y) === LIQUID || (at(x, y) === AIR && at(x, y + 2) === AIR && at(x, y + 4) === AIR);
    const brink = list.filter(([x, y]) => over(x - 2, y) || over(x + 3, y) || over(x - 1, y) || over(x + 2, y)), s = f.pick(brink.length ? brink : list, 8);
    if (s) f.put({ type: 'slagfallColumn', x: M(s[0] + 1), y: M(s[1]), dir: over(s[0] + 3, s[1]) || over(s[0] + 2, s[1]) ? 1 : -1, box: [M(s[0]), M(s[1] - 5), M(s[0] + 2), M(s[1])] }, s[0], s[1]);
  }
};

// Columns of square k that a hall or a neck has opened from the causeways down, and what that would leave hanging by
// itself: a run of one or two columns of a storey, or the lip of one. `gone(c, y)`: the cell goes too.
const stranded = (k, h, p, kit) => kit.event('slagfall:stranded', k, 1, () => {
  const cut = (c, j) => {
    if (p) { const a = c - colOf(p.cx, kit); if (a === 0 || a === 1) return true; }
    return edge(c + 2, kit) > h.x0 && edge(c - 1, kit) < h.x1 && !column(c, kit).own && column(c, kit).st[j]?.[0] > h.top - 2;
  };
  const alone = (c, j) => {
    const there = (i) => !!column(i, kit).st[j] && !cut(i, j);
    if (!there(c)) return true;
    let a = c, b = c;
    while (b - a < 2 && there(a - 1)) a--;
    while (b - a < 2 && there(b + 1)) b++;
    if (b - a >= 2) return false;
    for (let i = a; i <= b; i++) if (column(i, kit).tied) return false;
    return true;
  };
  const memo = new Map(), is = (c, j) => { const key = c * 8 + j; let v = memo.get(key); if (v == null) memo.set(key, v = alone(c, j)); return v; };
  return (c, y) => {
    const { st } = column(c, kit);
    for (let j = 0; j < st.length; j++) if (st[j] && y >= st[j][0] && y < st[j][1]) return !column(c, kit).tied && is(c, j);
    return false;
  };
});

export const biome = {
  id: 'slagfall', name: 'Slagfall', look: 'iron', arch: 'columns', hall: 'islands', sets: ['neck'], liquid: 'slag', open: 0.6, flood: true, vents: 0.5,
  relief: 0.7, cutters: [], machines: [], props: ['boulder', 'slagfallDrum'],
  tile() {},   // (the ground is ground()'s, laid by cut())
  hallCell, features,
  pieces: { neck: () => -1 },   // (laid by cut(), over the ground)
  cut(x, y, cur, c, kit) {
    const h = c.hall, n = c.piece ? neck(c.k, h, c.piece, x, y, kit) : -1;
    if (n >= 0) return n;
    if (y >= h.top && y < Math.floor(c.ry) && x > h.x0 - 10 && x < h.x1 + 10) {
      if (x >= h.x0 && x < h.x1) return cur;
      const i = colOf(x, kit);   // (a column is all in the hall or not at all)
      if (edge(i + 1, kit) > h.x0 && edge(i, kit) < h.x1) return hallCell(h, x, y, c.ry, kit);
      // and the one beside it stands clear, so every storey opens into the hall
      if (y > h.top + 4 && !column(i, kit).own && edge(i + 2, kit) > h.x0 && edge(i - 1, kit) < h.x1) return AIR;
    }
    const m = ground(c.k, kit)[y * N + x - c.k * N];
    if ((m !== ROCK && m !== CRUMBLE) || y >= c.ry) return m;
    const i = colOf(x, kit), gone = stranded(c.k, h, c.piece, kit);
    if (m === ROCK) return gone(i, y) ? AIR : m;
    const side = column(i - 1, kit).st[0] ? i - 1 : i + 1;   // what the lip is the lip of
    return gone(side, y) ? AIR : m;
  },
  // Slag whose bank or bed was cut away (by a hall, a neck or the road) has run out of there.
  dress(d, kit) {
    const { X0, at } = d, bed = (x, y) => { while (at(x, y) === LIQUID) y++; return solid(at(x, y)); };
    const held = (x, y, s) => { for (let i = 0; i <= 14; i++) { const m = at(x + s * i, y); if (m !== LIQUID) return solid(m); if (!bed(x + s * i, y)) return false; } return false; };
    for (let x = X0; x < X0 + N; x++) for (let y = 4; y < kit.floorAt(x) - 5; y++) {
      if (d.get(x, y) === LIQUID && !(held(x, y, -1) && held(x, y, 1))) d.set(x, y, AIR);
    }
  },
};

export const look = {
  palette: { core: [0x8e8480, 0x1c1a1a], accent: 0xff6416 },
  rock: { finish: { metal: 'basalt', tint: 0x8e8480, rust: 0.2, moss: 0.25, grow: 'soot', top: 'soot', under: 'drips' } },
  deck: { finish: { metal: 'mesh', rust: 0.7 } }, steel: { finish: IRON }, bridge: { finish: { metal: 'mesh', rust: 0.7 } },
  cells: cells({ metal: 'crystal', tint: 0x1c1a1a, rust: 0.2 }, ASH, { metal: 'mesh', rust: 0.7 }, PAD, ZINC),
  liquid: { color: 0xff6416, glow: 1 },
  lamps: [0xff8a3a, 0xffc070], lampWarm: 0xff8a3a,
  grade: { tint: 0xff9a5a, amount: 0.2 },
  air: ['embers', 'smoke', 'shafts'], backdrop: 'furnaces', scour: { color: 0xffb020 },
};
