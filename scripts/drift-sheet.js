// A picture of a biome of the Drift without a browser: its ground and everything standing in it, as the sim has them.
//   node scripts/drift-sheet.js <biome id | all> [out.png] [--seed 7031] [--height 4] [--from 1] [--squares 10] [--secs 0] [--px 8]
// Ground is drawn by what it is made of (rock grey, steel blue-grey, decks tan, ice pale, soft brown, grate dotted,
// glass cyan, bounce teal, liquids their own), the road's floor as a yellow line, things in the colour of their
// material, what a biome calls dangerous boxed in red. --secs runs the sim first, so what moves has moved.
// `all` gives every biome a row of the same strip.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { drift } from '../shared/maps.js';
import { Sim } from '../shared/sim/sim.js';
import { BIOMES } from '../shared/drift.js';
import { SQ, LIVE, populateSquare } from '../shared/driftmap.js';
import { CELL } from '../shared/cavern.js';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf('--' + n); return i < 0 ? d : Number(args.splice(i, 2)[1]); };
const seed = opt('seed', 7031), height = opt('height', 4), from = opt('from', 1), secs = opt('secs', 0);
const all = args[0] === 'all', squares = Math.min(LIVE, opt('squares', 10)), px = opt('px', all ? 5 : 8);
const ids = all ? BIOMES.map((b) => b.id) : [args[0]];
if (!all && !BIOMES.some((b) => b.id === args[0])) { console.error('biomes: all, ' + BIOMES.map((b) => b.id).join(', ')); process.exit(1); }
const out = args[1] || `drift-${args[0]}.png`;

const W = Math.round(squares * SQ * px), ROW = Math.round(height * SQ * px) + (all ? 6 : 0), H = ROW * ids.length, img = new Uint8Array(W * H * 3);
const dot = (x, y, c, a = 1) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const p = (y * W + x) * 3; for (let i = 0; i < 3; i++) img[p + i] = img[p + i] * (1 - a) + c[i] * a; };
const METAL = { wood: [176, 124, 70], steel: [150, 160, 172], crystal: [176, 110, 255], ice: [190, 230, 255], fungus: [90, 220, 160], hazard: [240, 190, 40], painted: [80, 140, 200], rock: [150, 140, 130], clay: [200, 120, 80], brass: [240, 200, 90], copper: [220, 130, 80], sand: [220, 190, 120], silicone: [60, 130, 120], mesh: [130, 140, 120], glass: [130, 220, 230], dark: [90, 90, 100], panel: [210, 220, 225] };
const GROUND = [[74, 76, 82], [176, 140, 84], [104, 124, 146], [170, 215, 245], [150, 116, 70], [120, 130, 90], [40, 180, 160]];
const LIQ = { water: [30, 110, 150], coolant: [60, 210, 240], slag: [255, 110, 20], rot: [120, 135, 40] };

for (const [row, id] of ids.entries()) {
  const map = drift.instance({ seed, height, only: id, k0: from }), sim = new Sim({ map }), X0 = from * SQ, oy = row * ROW;
  for (let k = from; k < from + squares; k++) populateSquare(sim, map.drift.strip, k);
  for (let i = 0; i < secs * 60; i++) sim.step();
  const poly = (pts, c, a = 1) => {
    const q = pts.map(([x, y]) => [(x - X0) * px, y * px]);
    const y0 = Math.max(0, Math.floor(Math.min(...q.map((p) => p[1])))), y1 = Math.min(height * SQ * px, Math.ceil(Math.max(...q.map((p) => p[1]))));
    for (let y = y0; y < y1; y++) {
      const xs = [], yy = y + 0.5;
      for (let i = 0; i < q.length; i++) { const A = q[i], B = q[(i + 1) % q.length]; if ((A[1] > yy) !== (B[1] > yy)) xs.push(A[0] + ((yy - A[1]) / (B[1] - A[1])) * (B[0] - A[0])); }
      xs.sort((m, n) => m - n);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.round(xs[i])); x < Math.min(W, Math.round(xs[i + 1])); x++) dot(x, y + oy, c, a);
    }
  };
  const rect = (x0, y0, x1, y1, c, a) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], c, a);
  rect(X0, 0, X0 + squares * SQ, height * SQ, [18, 20, 26]);
  for (const l of map.liquids) rect(l.x0, l.y0, l.x1, l.y1, LIQ[l.kind] || LIQ.water, 0.8);
  for (const d of map.decor) if (d.pts) poly(d.pts, [70, 62, 48], 0.7);
  const strip = map.drift.strip, N = Math.round(SQ / CELL), cellColour = { 1: 0, 2: 1, 3: 2, 7: 3, 8: 4, 10: 5, 12: 6 };
  for (const s of map.solids) if (s.pts && !s.bulkhead && !s.frame) {
    let cx = 0, cy = 0; for (const p of s.pts) { cx += p[0] / s.pts.length; cy += p[1] / s.pts.length; }
    const m = s.oneWay ? 2 : s.conveyor ? 12 : s.soft ? 8 : s.grate ? 10 : s.bounce ? 12 : strip.cell(Math.floor(cx / CELL), Math.floor(cy / CELL));
    poly(s.pts, GROUND[cellColour[m] ?? 0]);
  }
  for (let x = from * N; x < (from + squares) * N; x++) { const y = strip.floorAt(x) * CELL; rect(x * CELL, y, (x + 1) * CELL, y + 0.2, [250, 220, 60]); }
  for (const e of sim.ents.values()) {
    if (e.gone) continue;
    const p = e.body.getPosition(), a = e.body.getAngle(), co = Math.cos(a), si = Math.sin(a), k = e.scale || 1;
    for (const s of e.kind.look || e.kind.shapes) {
      const pts = s.t === 'circle' ? Array.from({ length: 12 }, (_, i) => [(s.x || 0) + s.r * Math.cos(i * Math.PI / 6), (s.y || 0) + s.r * Math.sin(i * Math.PI / 6)]) : s.pts;
      const f = s.finish || e.kind.finish || {}, c = f.tint != null ? [(f.tint >> 16) & 255, (f.tint >> 8) & 255, f.tint & 255] : METAL[f.metal] || [220, 220, 220];
      poly(pts.map(([x, y]) => [p.x + (x * co - y * si) * k, p.y + (x * si + y * co) * k]), c, e.kind.sensor ? 0.6 : 1);
    }
  }
  for (const d of map.danger) for (const [a, b, c, e] of [[d.x0, d.y0, d.x1, d.y0 + 0.15], [d.x0, d.y1 - 0.15, d.x1, d.y1], [d.x0, d.y0, d.x0 + 0.15, d.y1], [d.x1 - 0.15, d.y0, d.x1, d.y1]]) rect(a, b, c, e, [255, 50, 50]);
  if (all) console.log(`row ${row + 1}: ${id}`);
}

const crc = (b) => { let c = -1; for (const v of b) { c ^= v; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
const chunk = (t, data) => { const b = Buffer.concat([Buffer.from(t), data]), n = Buffer.alloc(4), e = Buffer.alloc(4); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(b)); return Buffer.concat([n, b, e]); };
const raw = Buffer.alloc((W * 3 + 1) * H), hd = Buffer.alloc(13);
for (let y = 0; y < H; y++) Buffer.from(img.buffer, y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1);
hd.writeUInt32BE(W, 0); hd.writeUInt32BE(H, 4); hd[8] = 8; hd[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(`${out}: ${W} by ${H}`);
