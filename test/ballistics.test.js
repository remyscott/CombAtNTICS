// The laser sights: the path shared/ballistics.js predicts for every scoped gun against the rounds the real gun fires
// in a real Sim, and the sights-are-on flag's way from one player to another (the real Game and the real browser client).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({
  resolve(spec, ctx, next) {
    return next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx);
  },
});
let clock = 1000;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true });
globalThis.location = { protocol: 'http:', host: 'test' };

const { Sim } = await import('../shared/sim/sim.js');
const { Mech } = await import('../shared/sim/mech.js');
const { PARTS, normalizeLoadout } = await import('../shared/parts/index.js');
const { sizeScale } = await import('../shared/upgrades.js');
const { flightPath, tracePath, along } = await import('../shared/ballistics.js');
const { BTN, FLAG } = await import('../shared/constants.js');
const { Game } = await import('../src/game/game.js');
const { GameClient } = await import('../public/js/client.js');
const { createSights, hitShape, hitCircle, crosses, paceOf } = await import('../public/js/sights.js');

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const open = { id: 'range', solids: [R(-400, 300, 400, 304)], bounds: { x0: -400, y0: -300, x1: 400, y1: 304, killY: 400 } };
const build = (weapon, size, mods = []) => normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [weapon, 'none'], size, mods: { weapon0: mods }, points: 99 });

// The biggest frame (up to 2 steps) the gun can be carried on: the dearest leave no points for two.
const bigFor = (id) => [2, 1].find((n) => build(id, n).weapons[0] === id && build(id, n).size === n);

const SCOPED = Object.values(PARTS).filter((P) => P.meta.slot === 'weapon' && P.meta.scope).map((P) => P.meta.id);
const GUNS = SCOPED.filter((id) => PARTS[id].meta.gun), LANCES = SCOPED.filter((id) => !PARTS[id].meta.gun);

// Fires the gun for real from (0, 0), the barrel at `angle` and the mech at (vx, vy): the path predicted, and where
// the middle of the volley was tick by tick (its first slug is the one at the muzzle).
function shoot(id, { size = 0, angle = 0, vx = 0, vy = 0, mods = [], map = open, ticks = 200 }) {
  const sim = new Sim({ map });
  const m = new Mech(sim, 1, build(id, size, mods), 0, 0), part = m.parts.find((p) => p.meta.id === id);
  assert.ok(part, id);
  for (const k of mods) assert.ok(part.has(k), `${id} takes ${k}`);
  part.gun.jitter = 0; part.gun.spread = 0;
  for (const e of m.ents) e.body.setLinearVelocity({ x: vx, y: vy });
  part.ent.body.setTransform(part.ent.body.getPosition(), angle);
  const predicted = flightPath(part), traced = tracePath(predicted, (a, b, c, d) => sim.raycast(a, b, c, d, (e) => e.isGround));
  sim.spawned.length = 0;
  part.fire();
  const round = sim.spawned.find((e) => e.kind.cat === 'proj'), flown = [];
  assert.ok(round, `${id} fired`);
  for (let i = 0; i < ticks && !round.gone && !round.data.spent; i++) {
    const p = round.body.getPosition();
    flown.push({ x: p.x, y: p.y });
    sim.step();
  }
  return { predicted, traced, flown, round, sim, part };
}
// How far a point is from a polyline.
function off(pts, p) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], ex = b.x - a.x, ey = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return best;
}

test('every scoped gun is one of the two sorts the sights know', () => {
  assert.deepEqual(GUNS.sort(), ['amr', 'cannon', 'heavy', 'howitzer', 'railgun', 'sniper']);
  assert.deepEqual(LANCES.sort(), ['pulse', 'pulseAtomizer', 'pulseLance']);
});

test('the sights\' line is the way the round goes: every gun, angle, speed and size', () => {
  for (const id of GUNS) for (const size of [0, bigFor(id)]) for (const angle of [0, -0.6, 0.5, Math.PI - 0.3, -Math.PI / 2]) for (const [vx, vy] of [[0, 0], [14, -6], [-18, 9]]) {
    const { predicted, flown } = shoot(id, { size, angle, vx, vy });
    let far = 0, worst = 0;
    for (const p of flown) {
      far = Math.hypot(p.x - flown[0].x, p.y - flown[0].y);
      if (far > 60) break;
      worst = Math.max(worst, off(predicted.pts, p));
    }
    // (a shell lobbed straight up comes down before it is 25 m away at some speeds: the whole of it is checked)
    assert.ok(far > 25 || angle === -Math.PI / 2, `${id} flew ${far.toFixed(1)} m`);
    assert.ok(worst < 0.05, `${id} size ${size} at ${angle.toFixed(2)}, mech at ${vx}, ${vy}: ${worst.toFixed(3)} m off the line`);
  }
});

test('a shot leaves along the barrel however the mech is moving, and is never slower for it', () => {
  for (const id of GUNS) for (const angle of [0, -0.6, -Math.PI / 2, Math.PI - 0.3]) for (const [vx, vy] of [[18, 0], [-18, 0], [12, -14]]) {
    const { predicted: { pts }, round } = shoot(id, { angle, vx, vy, ticks: 0 });
    const v = round.body.getLinearVelocity(), dx = Math.cos(angle), dy = Math.sin(angle);
    assert.ok(Math.abs(v.x * dy - v.y * dx) < 1e-6, `${id} at ${angle}, mech at ${vx}, ${vy}: ${v.x}, ${v.y} is off the barrel`);
    assert.ok(Math.abs(v.length() - PARTS[id].meta.gun.speed - Math.max(0, vx * dx + vy * dy)) < 1e-6, `${id} speed`);
    // The line sags under the barrel's as the round falls, and goes to neither side of it.
    const p = along(pts, 5), t = (p.x - pts[0].x) * dx + (p.y - pts[0].y) * dy;
    assert.ok(Math.hypot(p.x - pts[0].x - dx * t, p.y - pts[0].y - dy * t) < 0.5, `${id} line`);
  }
});

test('mods that change the flight change the line', () => {
  for (const [id, mods] of [['sniper', ['longBarrel']], ['sniper', ['suppressor']], ['sniper', ['longBarrel', 'suppressor']], ['amr', ['longBarrel']]]) {
    const { predicted, flown } = shoot(id, { angle: -0.2, mods });
    for (const p of flown) assert.ok(off(predicted.pts, p) < 0.05, `${id} ${mods}`);
    assert.ok(Math.abs(along(predicted.pts, 60).y - along(shoot(id, { angle: -0.2 }).predicted.pts, 60).y) > 0.05, `${mods} makes a difference`);
  }
});

test('a cannon drops well below its barrel\'s line and a sniper hardly at all', () => {
  const drop = (id) => { const { predicted } = shoot(id, {}); return along(predicted.pts, 30).y - predicted.pts[0].y; };
  assert.ok(drop('cannon') > 1.5, `cannon ${drop('cannon')}`);
  assert.ok(drop('sniper') > 0.1 && drop('sniper') < 0.4, `sniper ${drop('sniper')}`);
  assert.ok(drop('howitzer') > drop('heavy'));
});

test('the end mark is where the round lands', () => {
  const map = { ...open, solids: [R(-400, 6, 400, 10), R(45, -40, 49, 10)] };
  for (const id of GUNS) for (const size of [0, bigFor(id)]) for (const angle of [0, 0.15, -0.3]) {
    const { traced, flown } = shoot(id, { size, angle, map });
    assert.ok(traced.hit, `${id} meets the map`);
    const end = traced.pts[traced.pts.length - 1], path = [...flown];
    // The round is stopped within a tick of the last place it was seen free: the mark lies on that last stride.
    const a = path[path.length - 1], stride = path.length > 1 ? Math.hypot(a.x - path[path.length - 2].x, a.y - path[path.length - 2].y) : 2.1;
    const gap = Math.hypot(end.x - a.x, end.y - a.y);
    assert.ok(gap < stride + 0.6 * (size ? sizeScale(size) : 1), `${id} size ${size} at ${angle}: ${gap.toFixed(2)} m from where it stopped, stride ${stride.toFixed(2)}`);
  }
});

test('a lance is a straight line from the muzzle to what it strikes', () => {
  const map = { ...open, solids: [R(20, -50, 24, 50)] };
  for (const id of LANCES) {
    const sim = new Sim({ map }), m = new Mech(sim, 1, build(id, 0), 0, 0), part = m.parts.find((p) => p.meta.id === id);
    const { pts, hit } = tracePath(flightPath(part, { x: 0, y: 0, angle: 0.3, vx: 20, vy: 5 }), (a, b, c, d) => sim.raycast(a, b, c, d, (e) => e.isGround));
    assert.equal(pts.length, 2, id);
    assert.ok(hit && Math.abs(pts[1].x - 20) < 0.01 && Math.abs(pts[1].y - 20 * Math.tan(0.3)) < 0.01, id);
    assert.ok(Math.abs(pts[0].x - 1.4 * Math.cos(0.3)) < 0.01, `${id} starts at its muzzle`);
  }
});

test('a fat shell\'s line stops at a ledge only its edge would clip', () => {
  const cast = (y) => (x1, y1, x2, y2) => ((x1 < 5 && x2 >= 5 && y1 + (y2 - y1) * ((5 - x1) / (x2 - x1)) > y) ? { fraction: (5 - x1) / (x2 - x1), x: 5, y } : null);
  const pathOf = (half) => ({ pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }], muzzle: { x: 0, y: 0 }, half, straight: false });
  assert.ok(tracePath(pathOf(0.2), cast(0.15)).hit, 'the shell clips it');
  assert.equal(tracePath(pathOf(0.05), cast(0.15)).hit, null, 'a thin round does not');
});

test('the sights of another player\'s gun are known to the browser, on and off again', () => {
  const queue = [], later = (fn) => queue.push([clock + 40, fn]);
  const server = {
    readyState: 1, handlers: {}, on(t, fn) { this.handlers[t] = fn; }, close() {},
    send(f) { later(() => socket.onmessage?.({ data: typeof f === 'string' ? f : f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) })); },
  };
  const socket = { readyState: 1, close() {}, send(f) { later(() => server.handlers.message(Buffer.from(f), typeof f !== 'string')); } };
  globalThis.WebSocket = function () { return socket; };
  const game = new Game({ bots: 0 }), client = new GameClient();
  const who = (name, loadout) => ({ sid: name, id: null, name, guest: true, role: 'guest', loadout, chatBanned: false });
  const none = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });
  client.connect();
  clearInterval(client._pingTimer);
  client.setLoadout(none);
  client.input = () => ({ buttons: 0, aimX: 0, aimY: 0 });
  const me = game.addClient(server, who('Me', none), { local: true });
  const other = game.addClient({ readyState: 1, on() {}, send() {}, close() {} }, who('Other', build('cannon', 0)), { local: true });
  other.points = 15; other.loadout = build('cannon', 0);
  const run = (n, buttons) => {
    for (let i = 0; i < n; i++) {
      clock += 1000 / 60;
      while (queue.length && queue[0][0] <= clock) queue.shift()[1]();
      other.inputs.length = 0; other.input = { seq: 0, buttons, aimX: 10, aimY: 0 };
      game.tick(); client.update(clock);
    }
  };
  run(90, 0);
  const inView = { x0: -1e4, y0: -1e4, x1: 1e4, y1: 1e4 }, sights = createSights(client, { ppm: 1, tex: {}, size: {}, hidden: () => cloaked, view: () => box });
  let box = inView, cloaked = false, beam = null;
  // The one beam drawn, as the points its line is stroked through.
  const g = new Proxy({}, { get: (_t, k) => (...a) => { if (k === 'strokePoints') beam = a[0]; return g; } }), fx = { img: () => null, place() {} };
  const laser = () => { beam = null; clock += 200; sights.update(clock); sights.draw(g, fx, 1, clock); return beam; };
  const seen = () => client.remote.get(other.pid).scoping(), drawn = () => (client.mechs.get(other.pid).flags & FLAG.SCOPE) !== 0;
  assert.ok(client.remote.get(other.pid).scopes.length, 'the browser knows it carries a scoped gun');
  assert.deepEqual([seen(), drawn()], [false, false]);
  run(30, BTN.BRAKE);
  assert.deepEqual([seen(), drawn()], [true, true], 'the key goes down');
  // Drawn out of its muzzle where the mech is drawn, and not my own sights.
  const line = laser(), core = client.views.get(client.mechs.get(other.pid).core), gun = client.remote.get(other.pid).scopes[0];
  assert.ok(line, 'its laser is drawn');
  assert.ok(Math.abs(Math.hypot(line[0].x - core.x, line[0].y - core.y) - gun.gun.len) < 0.6, 'from the muzzle');
  assert.equal(sights.own(), false, 'and it is not mine: no camera, no reticle change');
  box = { x0: 900, y0: 900, x1: 901, y1: 901 };
  laser();
  assert.equal(laser(), null, 'nor drawn once it cannot reach the screen');
  box = inView; assert.ok(laser());
  cloaked = true;
  assert.equal(laser(), null, 'nor from a cloaked mech');
  cloaked = false;
  run(30, 0);
  assert.deepEqual([seen(), drawn()], [false, false], 'and up');
  game.removePlayer(other); game.removePlayer(me);
});

test('the drawn world: what a laser meets, what reaches the view, and how fast a thing is drawn moving', () => {
  const near = (a, b) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a}, want ${b}`);
  const box = { t: 'poly', pts: [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]] }, wound = { t: 'poly', pts: [...box.pts].reverse() };
  for (const sh of [box, wound]) {
    near(hitShape(sh, { x: 10, y: 0, a: 0 }, 0, 0, 20, 0), 9 / 20);
    near(hitShape(sh, { x: 10, y: 0, a: Math.PI / 2 }, 0, 0, 20, 0), 9.5 / 20);
    assert.equal(hitShape(sh, { x: 10, y: 2, a: 0 }, 0, 0, 20, 0), null);
    assert.equal(hitShape(sh, { x: 10, y: 0, a: 0 }, 0, 0, 8, 0), null, 'it stops short');
    near(hitShape(sh, { x: 0, y: 0, a: 0 }, 0, 0, 8, 0), 0);
  }
  near(hitCircle(10, 0, 2, 0, 0, 20, 0), 8 / 20);
  assert.equal(hitCircle(0, 0, 2, 0, 0, 20, 0), null, 'a field is left freely from inside');
  const view = { x0: 0, y0: 0, x1: 10, y1: 10 };
  assert.ok(crosses(view, -50, 5, 50, 6), 'a beam from off screen to off screen, through it');
  assert.ok(!crosses(view, -50, 12, 50, 12) && !crosses(view, -50, 5, -10, 5));
  const buf = [0, 2, 4, 6, 8, 10].map((t) => ({ t, x: t * 0.2, y: -t * 0.1, a: 0 })), v = paceOf(buf, 5);
  near(v.vx, 12); near(v.vy, -6);
  assert.deepEqual(paceOf([{ t: 0, x: 3, y: 3, a: 0 }], 5), { vx: 0, vy: 0 });
});
