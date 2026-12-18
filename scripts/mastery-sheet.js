// Renders a weapon's kill-streak mastery skins to a PNG, without a browser: the weapon as a mech carries it, four
// times across (stock, then tiers 1 to 3), baked by the game's own texture baker and lit simply. For checking a
// weapon's skins while writing them (see .claude/skills/weapon-mastery-skins).
//
//   node scripts/mastery-sheet.js <weapon id>... [--out dir] [--ppm 96] [--color 5ccaf0] [--paint paint-arctic]
//   node scripts/mastery-sheet.js --all            every weapon, one PNG each
//   node scripts/mastery-sheet.js --list           the weapon ids, and the kinds each is made of
//
// Writes <out>/<weapon id>.png (default out: mastery-sheets/, git-ignored) and prints each path.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The browser's absolute imports ('/shared/...') resolved from the repository.
registerHooks({ resolve(spec, ctx, next) { return spec.startsWith('/shared/') ? next(pathToFileURL(path.join(root, spec)).href, ctx) : next(spec, ctx); } });

const { PARTS, normalizeLoadout } = await import('../shared/parts/index.js');
const { Sim } = await import('../shared/sim/sim.js');
const { Mech } = await import('../shared/sim/mech.js');
const { MAPS } = await import('../shared/maps.js');
const { MATERIALS } = await import('../shared/materials.js');
const { masteryLook } = await import('../shared/masterylook.js');
const { MASTERY, masteryFinish, paintFinish, DEFAULT_ACCENT } = await import('../shared/cosmetics.js');
const { bakePart, shapeBounds } = await import('../public/js/render/textures.js');

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const flag = (name) => { const i = args.indexOf(`--${name}`); if (i < 0) return false; args.splice(i, 1); return true; };
const OUT = path.resolve(root, opt('out', 'mastery-sheets'));
const PPM = Number(opt('ppm', 96));
const COLOR = parseInt(opt('color', DEFAULT_ACCENT.toString(16)), 16);
const PAINT = opt('paint', null);
const ALL = flag('all'), LIST = flag('list');

export const WEAPONS = Object.values(PARTS).filter((P) => P.meta?.slot === 'weapon').map((P) => P.meta.id);

// The entities a weapon is made of, as a mech at rest carries it: [{ kind, x, y, a (from the core), scale, mat }].
function weaponEnts(id) {
  const sim = new Sim({ map: Object.values(MAPS)[0] });
  const mech = new Mech(sim, 1, normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [id, 'none'] }, 999), 0, 0);
  const c = mech.core.body.getPosition();
  return mech.ents.filter((e) => e.partSlot === 'weapon').map((e) => {
    const p = e.body.getPosition();
    return { kind: e.kind, x: p.x - c.x, y: p.y - c.y, a: e.body.getAngle(), scale: e.scale || 1, mat: e.mat };
  });
}

// What scene.js viewLook bakes for a weapon's kind (no hull finish): its shapes and finish, in a paint and a skin.
function lookOf(kind, mat, tier) {
  const m = mat ? MATERIALS[mat] : null;
  const finish = { metal: 'steel', detail: 'plate', rust: 0.3, ...kind.finish };
  if (m) { finish.metal = m.id; finish.rust = m.rust; }
  let shapes = kind.look || kind.shapes;
  const paint = PAINT ? paintFinish(PAINT, COLOR) : null;
  if (paint) {
    Object.assign(finish, paint);
    if (paint.tint == null) delete finish.tint;
    shapes = shapes.map((s) => (s.finish ? { ...s, finish: { tint: null, ...s.finish } } : s));
  }
  const mastery = masteryFinish(tier, COLOR);
  if (mastery) shapes = masteryLook(kind, shapes, finish, mastery);
  return { shapes, finish };
}

function sheet(id) {
  const ents = weaponEnts(id);
  if (!ents.length) return null;
  const tiers = [0, ...MASTERY.map((m) => m.tier)];
  const cells = tiers.map((tier) => ents.map((e) => {
    const look = lookOf(e.kind, e.mat, tier), tex = bakePart(look.shapes, look.finish, PPM * e.scale);
    return { e, tex, b: shapeBounds(look.shapes.filter((s) => !s.sensor)) };
  }));
  // The frame every tier is drawn in: the top tier's reach (its fittings stand furthest out), in metres from the core.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { e, b } of cells.flat()) {
    const cos = Math.cos(e.a), sin = Math.sin(e.a);
    for (const [px, py] of [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]]) {
      const x = e.x + (px * cos - py * sin) * e.scale, y = e.y + (px * sin + py * cos) * e.scale;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const pad = 0.2, cw = Math.ceil((x1 - x0 + pad * 2) * PPM), ch = Math.ceil((y1 - y0 + pad * 2) * PPM);
  const W = cw * tiers.length, H = ch, img = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) { img[i * 4] = 10; img[i * 4 + 1] = 12; img[i * 4 + 2] = 16; img[i * 4 + 3] = 255; }
  const L = [-0.45, -0.6, 0.66];   // the light: up and to the left, towards the eye
  cells.forEach((cell, ci) => {
    for (const { e, tex } of cell) {
      const cos = Math.cos(e.a), sin = Math.sin(e.a), tppm = PPM * e.scale;
      for (let py = 0; py < ch; py++) for (let px = 0; px < cw; px++) {
        // This pixel in metres from the core, then in the entity's own frame, then in its texture.
        const wx = x0 - pad + (px + 0.5) / PPM - e.x, wy = y0 - pad + (py + 0.5) / PPM - e.y;
        const lx = (wx * cos + wy * sin) / e.scale, ly = (-wx * sin + wy * cos) / e.scale;
        const tx = Math.floor(lx * tppm + tex.originX), ty = Math.floor(ly * tppm + tex.originY);
        if (tx < 0 || ty < 0 || tx >= tex.w || ty >= tex.h) continue;
        const j = (ty * tex.w + tx) * 4, alpha = tex.diffuse[j + 3] / 255;
        if (alpha < 0.02) continue;
        const nx = tex.normal[j] / 127.5 - 1, ny = tex.normal[j + 1] / 127.5 - 1, nz = tex.normal[j + 2] / 127.5 - 1;
        // The normal is in the texture's frame: turn it with the entity.
        const wnx = nx * cos - ny * sin, wny = nx * sin + ny * cos;
        const lit = Math.max(0, wnx * L[0] + wny * L[1] + nz * L[2]), glow = tex.material[j + 2] / 255;
        const k = Math.min(1.6, 0.3 + 0.9 * lit + glow), o = (py * W + ci * cw + px) * 4;
        for (let c = 0; c < 3; c++) img[o + c] = Math.min(255, img[o + c] * (1 - alpha) + tex.diffuse[j + c] * k * alpha);
      }
    }
  });
  return { w: W, h: H, data: img, kinds: [...new Set(ents.map((e) => e.kind.name))] };
}

function png({ w, h, data }) {
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (buf) => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, body) => { const len = Buffer.alloc(4), t = Buffer.from(type), sum = Buffer.alloc(4); len.writeUInt32BE(body.length); sum.writeUInt32BE(crc(Buffer.concat([t, body]))); return Buffer.concat([len, t, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) data.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (LIST) {
    for (const id of WEAPONS) console.log(`${id.padEnd(20)} ${PARTS[id].meta.name.padEnd(22)} ${[...new Set(weaponEnts(id).map((e) => e.kind.name))].join(', ')}`);
  } else {
    const ids = ALL ? WEAPONS : args;
    if (!ids.length) { console.error('usage: node scripts/mastery-sheet.js <weapon id>... | --all | --list'); process.exit(1); }
    fs.mkdirSync(OUT, { recursive: true });
    for (const id of ids) {
      if (!WEAPONS.includes(id)) { console.error(`no weapon "${id}" (see --list)`); process.exitCode = 1; continue; }
      const s = sheet(id);
      if (!s) { console.error(`${id}: no entities`); continue; }
      const file = path.join(OUT, `${id}.png`);
      fs.writeFileSync(file, png(s));
      console.log(`${file}  (${s.w}x${s.h}; kinds: ${s.kinds.join(', ')})`);
    }
  }
}
