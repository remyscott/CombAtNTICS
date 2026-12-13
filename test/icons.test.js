// Part icons: every catalog part has a drawing of its own, no two are the same, and each stays in its 24 x 24 box.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { CATALOG } from '../shared/parts/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx) });
const { ICON_PATHS, iconPath } = await import('../public/js/ui/icons.js');

const LISTS = ['bodies', 'weapons', 'modules', 'materials', 'sizes', 'reactor', 'battery'];
const ids = LISTS.flatMap((k) => CATALOG[k].map((e) => String(e.id)));

test('every catalog part has a drawing of its own', () => {
  for (const k of LISTS) assert.ok(CATALOG[k].length > 0, `CATALOG.${k} is empty`);
  assert.equal(new Set(ids).size, ids.length, 'two catalog parts share an id');
  const missing = ids.filter((id) => !Object.hasOwn(ICON_PATHS, id));
  assert.deepEqual(missing, [], 'parts without a drawing');
  for (const id of ids) assert.equal(iconPath(id), ICON_PATHS[id]);
});

test('no two parts share a drawing', () => {
  const seen = new Map();
  for (const id of ids) {
    const p = ICON_PATHS[id];
    assert.ok(!seen.has(p), `${id} is drawn the same as ${seen.get(p)}`);
    seen.set(p, id);
  }
});

test('iconPath takes numeric ids and returns null for unknown ones', () => {
  assert.equal(iconPath(3), ICON_PATHS['3']);
  assert.equal(iconPath('noSuchPart'), null);
});

// A small path walker: the points a path visits (arcs and curves sampled), to check the drawing's bounds.
function points(d) {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g);
  const out = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
  const num = () => { const v = Number(toks[i++]); assert.ok(Number.isFinite(v), `bad number in ${d}`); return v; };
  const bez = (pts) => { for (let t = 0; t <= 1.0001; t += 0.05) {
    let p = pts.slice();
    while (p.length > 1) p = p.slice(1).map((q, j) => [p[j][0] + (q[0] - p[j][0]) * t, p[j][1] + (q[1] - p[j][1]) * t]);
    out.push(p[0]);
  } };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { x = sx; y = sy; continue; }
    if (C === 'M') { x = ox + num(); y = oy + num(); sx = x; sy = y; cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') { x = ox + num(); y = oy + num(); }
    else if (C === 'H') x = ox + num();
    else if (C === 'V') y = (rel ? y : 0) + num();
    else if (C === 'Q') { const a = [ox + num(), oy + num()], b = [ox + num(), oy + num()]; bez([[x, y], a, b]); [x, y] = b; }
    else if (C === 'C') { const a = [ox + num(), oy + num()], b = [ox + num(), oy + num()], c = [ox + num(), oy + num()]; bez([[x, y], a, b, c]); [x, y] = c; }
    else if (C === 'A') {
      let rx = Math.abs(num()), ry = Math.abs(num());
      const phi = (num() * Math.PI) / 180, large = num(), sweep = num(), x2 = ox + num(), y2 = oy + num();
      // Endpoint to centre parameterisation (SVG implementation notes F.6.5).
      const cs = Math.cos(phi), sn = Math.sin(phi);
      const dx = (x - x2) / 2, dy = (y - y2) / 2;
      const x1p = cs * dx + sn * dy, y1p = -sn * dx + cs * dy;
      const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
      if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
      const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
      let co = Math.sqrt(Math.max(0, num2 / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
      if (large === sweep) co = -co;
      const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
      const cx = cs * cxp - sn * cyp + (x + x2) / 2, cy = sn * cxp + cs * cyp + (y + y2) / 2;
      const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
      let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
      if (!sweep && dt > 0) dt -= 2 * Math.PI;
      if (sweep && dt < 0) dt += 2 * Math.PI;
      for (let k = 0; k <= 40; k++) {
        const t = t1 + (dt * k) / 40;
        out.push([cx + rx * Math.cos(t) * cs - ry * Math.sin(t) * sn, cy + rx * Math.cos(t) * sn + ry * Math.sin(t) * cs]);
      }
      x = x2; y = y2;
    } else assert.fail(`unsupported path command ${cmd} in ${d}`);
    out.push([x, y]);
  }
  return out;
}

test('every drawing stays inside its 24 x 24 box, stroke included', () => {
  const HALF = 0.9; // half the 1.8 stroke
  for (const [id, d] of Object.entries(ICON_PATHS)) {
    for (const [x, y] of points(d)) {
      assert.ok(x >= HALF - 0.05 && x <= 24 - HALF + 0.05 && y >= HALF - 0.05 && y <= 24 - HALF + 0.05,
        `${id} reaches (${x.toFixed(2)}, ${y.toFixed(2)})`);
    }
  }
});
