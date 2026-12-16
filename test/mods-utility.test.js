// The utility module families brought back from the shelf: the Grappling Hook, the Aegis Plate, the Electromagnet
// and the Rocket Booster. Each on its own key, each measured in the sim, each predicted by the browser as the server
// runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout, rootOf } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';

// A flat test range: floor at y = 20, walls far away; `ceiling` adds a slab whose underside is at y = 4.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const ceiling = { ...range, solids: [...range.solids, R(-80, 2, 80, 4)] };
const lo = (body, w0 = 'none', w1 = 'none', modules = []) =>
  normalizeLoadout({ body, material: 'steel', modules: Array.isArray(modules) ? modules : [modules], weapons: [w0, w1] }, 99);

function drive(sim, mech, buttons, ticks, aim = [1, 0]) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    const a = typeof aim === 'function' ? aim(i) : aim;
    mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: a[0], aimY: a[1] };
    sim.step();
    for (const e of sim.events) events.push({ ...e, tick: sim.tick });
    sim.events.length = 0;
  }
  return events;
}
const hitsOn = (events, pid) => events.filter((e) => e.t === 'hit' && e.pid === pid);
const count = (events, t) => events.filter((e) => e.t === t).length;
function weightless(mech) { for (const e of mech.ents) e.body.setGravityScale(0); }
function dummyAt(sim, x, y, loadout = lo('hover'), pid = 2) {
  const d = new Mech(sim, pid, loadout, x, y);
  d.hp = 1e9;
  return d;
}
function predictionPair(loadout, x, y, map = range) {
  const server = new Sim({ map }), client = new Sim({ map, authoritative: false });
  const sm = new Mech(server, 1, loadout, x, y);
  const cm = new Mech(client, 1, loadout, x, y, sm.ids);
  assert.equal(cm.getVars().length, sm.getVars().length);
  return { server, client, sm, cm };
}
const maxErr = (a, b) => Math.max(...a.ents.map((e, i) => { const p = e.body.getPosition(), q = b.ents[i].body.getPosition(); return Math.hypot(p.x - q.x, p.y - q.y); }));

// ---- registry --------------------------------------------------------------------------------------------------

test('utility modules: four new families, each its own root, price and key, fitted beside any other family', () => {
  const want = { grapple: ['Grappling Hook', 'GRAPPLE'], aegis: ['Aegis Plate', 'BRACE'], magnet: ['Electromagnet', 'MAGNET'], afterburner: ['Rocket Booster', 'BURN'] };
  const keys = new Set([BTN.ABILITY, BTN.SHIELD, BTN.REPAIR]);
  for (const [id, [name, btn]] of Object.entries(want)) {
    const m = PARTS[id]?.meta;
    assert.ok(m, `${id} is registered`);
    assert.deepEqual([m.slot, m.name, m.family, m.btn, rootOf(id)], ['module', name, id, btn, id]);
    assert.ok(m.cost === 2 && m.desc && m.facts && m.tags.length, id);
    assert.ok(CATALOG.modules.some((e) => e.id === id && e.total === 2), `${id} in the hangar`);
    assert.ok(BTN[btn] && !keys.has(BTN[btn]), `${id} has a key of its own`);
    keys.add(BTN[btn]);
    // Beside the dash, the deflector field and the nanobots alike: one per family, two families.
    for (const other of ['dash', 'shield', 'repair']) assert.deepEqual(lo('hover', 'sword', 'none', [id, other]).modules, [id, other]);
    const mech = new Mech(new Sim({ map: range }), 1, lo('hover', 'sword', 'none', ['dash', id]), 0, 0);
    assert.deepEqual(mech.modules.map((p) => p.btn), [BTN.ABILITY, BTN[btn]]);
  }
  // 'shield' is still the deflector field; the plate does not take its place or its key.
  assert.equal(PARTS.shield.meta.name, 'Shield Generator');
  assert.deepEqual(lo('hover', 'none', 'none', ['shield', 'aegis']).modules, ['shield', 'aegis']);
  // Every bit a button can have fits the float32 the snapshot keeps them in.
  assert.ok(Object.values(BTN).every((b) => b <= 2 ** 23));
});

// ---- grappling hook -------------------------------------------------------------------------------------------

test('grapple: the hook flies to the ceiling, holds, reels in while held, lets go on a tap', () => {
  const sim = new Sim({ map: ceiling });
  const mech = new Mech(sim, 1, lo('walker', 'none', 'none', 'grapple'), 0, 18.8);
  const g = mech.modules[0];
  drive(sim, mech, 0, 60, [0, -1]);
  const y0 = mech.y, e0 = mech.energy;
  // Press and hold: it fires, lands on the ceiling's underside (y = 4) and reels straight in.
  let ev = drive(sim, mech, BTN.GRAPPLE, 1, [0, -1]);
  assert.equal(count(ev, 'grappleFire'), 1);
  assert.ok(Math.abs(e0 - mech.energy - 10) < 1, 'ten energy a shot');
  ev = drive(sim, mech, BTN.GRAPPLE, 30, [0, -1]);
  assert.equal(count(ev, 'grappleHit'), 1);
  const hit = ev.find((e) => e.t === 'grappleHit');
  assert.ok(Math.abs(hit.y - 4) < 0.05 && Math.abs(hit.x) < 1, `hooked at ${hit.x.toFixed(2)}, ${hit.y.toFixed(2)}`);
  assert.ok(g.active() && g.v[1] === 0, 'tied to the map');
  ev = drive(sim, mech, BTN.GRAPPLE, 50, [0, -1]);
  assert.ok(y0 - mech.y > 9, `reeled up ${(y0 - mech.y).toFixed(1)} m`);
  // Let go of the key: it hangs on the rope, no lower than where the reel left it.
  const hang = mech.y;
  drive(sim, mech, 0, 60, [0, -1]);
  assert.ok(g.active() && mech.y < 4 + g.v[4] + 0.3, `hangs at ${mech.y.toFixed(2)} on a ${g.v[4].toFixed(2)} m rope (was ${hang.toFixed(2)})`);
  // A tap lets go, and it falls; then a cooldown before the next shot.
  ev = drive(sim, mech, (i) => (i < 3 ? BTN.GRAPPLE : 0), 4, [0, -1]);
  assert.equal(count(ev, 'grappleOff'), 1);
  assert.ok(!g.active() && g.cooldown() > 0);
  drive(sim, mech, 0, 30, [0, -1]);
  assert.ok(mech.y > hang + 3, 'falls once let go');
  assert.equal(count(drive(sim, mech, BTN.GRAPPLE, 1, [0, -1]), 'grappleFire'), 0, 'not straight away');
});

test('grapple: a hooked mech is leashed and dragged in; a blade closes from 14 m in about a second', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'sword', 'none', 'grapple'), 0, 0);
  const foe = dummyAt(sim, 14, 0);
  weightless(mech); weightless(foe);
  mech.regen = 0;
  drive(sim, mech, 0, 10);
  // Fire at it and keep holding: hooked within a quarter second, then the two are hauled together until they are
  // within sword reach.
  let closed = null, hit = null;
  for (let i = 0; i < 120 && closed == null; i++) {
    const ev = drive(sim, mech, BTN.GRAPPLE, 1, [foe.x - mech.x, foe.y - mech.y]);
    hit ??= ev.find((e) => e.t === 'grappleHit') && { ...ev.find((e) => e.t === 'grappleHit'), i };
    if (Math.hypot(foe.x - mech.x, foe.y - mech.y) < 3) closed = i;
  }
  assert.ok(hit && hit.id > 0 && foe.ents.some((e) => e.id === hit.id), 'hooked the mech, not the map');
  assert.ok(hit.i < 16, `hooked after ${hit.i} ticks`);
  assert.ok(closed != null && closed < 75, `within sword reach after ${closed} ticks`);
  // Leashed: shoved hard away, it gets no further than the rope (plus a little give).
  const sim3 = new Sim({ map: range });
  const c = new Mech(sim3, 1, lo('hover', 'none', 'none', 'grapple'), 0, 0), d = dummyAt(sim3, 8, 0);
  weightless(c); weightless(d);
  drive(sim3, c, BTN.GRAPPLE, 1, [1, 0]);
  drive(sim3, c, 0, 20, [1, 0]);
  const g = c.modules[0];
  assert.ok(g.active() && g.v[1] > 0, 'hooked');
  const len = g.v[4];
  for (const e of d.ents) e.body.setLinearVelocity(Vec2(15, 0));
  let far = 0;
  for (let i = 0; i < 40; i++) { drive(sim3, c, 0, 1, [1, 0]); far = Math.max(far, Math.hypot(d.x - c.x, d.y - c.y)); }
  assert.ok(far < len + 1.5, `got ${far.toFixed(2)} m away on a ${len.toFixed(2)} m rope`);
  assert.ok(c.core.body.getLinearVelocity().x > 2, 'and drags the hooker along');
});

test('grapple: the rope lets go when what it held is destroyed, and after six seconds at most', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'grapple'), 0, 0);
  const foe = dummyAt(sim, 8, 0);
  weightless(mech); weightless(foe);
  drive(sim, mech, BTN.GRAPPLE, 1); drive(sim, mech, 0, 20);
  const g = mech.modules[0];
  assert.ok(g.active());
  assert.ok([...sim.ents.values()].some((e) => e.kind.name === 'grappleHook'), 'a marker shows the hook to everyone');
  foe.destroy();
  const ev = drive(sim, mech, 0, 3);
  assert.ok(!g.active() && count(ev, 'grappleOff') === 1);
  assert.ok(![...sim.ents.values()].some((e) => e.kind.name === 'grappleHook' && !e.gone), 'and the marker goes');
  // To the map: six seconds, then it lets go by itself.
  const s2 = new Sim({ map: ceiling });
  const m2 = new Mech(s2, 1, lo('hover', 'none', 'none', 'grapple'), 0, 10);
  drive(s2, m2, BTN.GRAPPLE, 1, [0, -1]);
  drive(s2, m2, 0, 30, [0, -1]);
  assert.ok(m2.modules[0].active());
  drive(s2, m2, 0, sec(6), [0, -1]);
  assert.ok(!m2.modules[0].active());
});

// ---- harpoon (the grapple's upgrade) ----------------------------------------------------------------------------

test('harpoon: spears a mech once for about 22, yanks it into blade reach by itself, then lets go', () => {
  const sim = new Sim({ map: range });
  // No blade, so the only hit is the spear's.
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'harpoon'), 0, 0);
  const foe = dummyAt(sim, 14, 0);
  weightless(mech); weightless(foe);
  const h = mech.modules[0];
  assert.equal(h.meta.id, 'harpoon');
  assert.equal(h.btn, BTN.GRAPPLE, 'on the grapple key');
  drive(sim, mech, 0, 10);
  mech.regen = 0;
  const e0 = mech.energy;
  // One press, then the key stays up: the yank needs no key.
  const ev = drive(sim, mech, BTN.GRAPPLE, 1, [1, 0]);
  assert.ok(Math.abs(e0 - mech.energy - 18) < 1, 'eighteen energy a shot');
  let gap = null;
  for (let i = 0; i < 120 && gap == null; i++) {
    const e = drive(sim, mech, 0, 1, [0, -1]);
    ev.push(...e);
    if (count(e, 'grappleOff')) gap = Math.hypot(foe.x - mech.x, foe.y - mech.y);
  }
  const hit = ev.find((e) => e.t === 'grappleHit');
  assert.ok(hit && foe.ents.some((e) => e.id === hit.id), 'speared the mech');
  assert.equal(count(ev, 'harpoonHit'), 1, 'an impact to show it');
  const hits = hitsOn(ev, 2);
  assert.equal(hits.length, 1, 'one hit');
  assert.ok(hits[0].d > 18 && hits[0].d < 26, `for ${hits[0].d.toFixed(1)}`);
  const off = ev.find((e) => e.t === 'grappleOff');
  assert.ok(off, 'lets go by itself');
  assert.ok(off.tick - hit.tick <= sec(1.2) + 1, `after ${off.tick - hit.tick} ticks`);
  assert.ok(gap < 3.6, `in blade reach (${gap.toFixed(2)} m apart) when it lets go`);
  assert.ok(!h.active() && h.cooldown() > 0.9, 'and reloads');
  // Never thrown anywhere near the speed limit.
  for (const e of foe.ents) assert.ok(e.body.getLinearVelocity().length() < 30);
});

// Aim assist: a press with the cursor over a mech aims at it (fully for the Harpoon, which also homes in flight;
// part of the way for the plain grapple). A cursor well off any mech gets no help.
function hookAt(id, aim, foeVel = null) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', id), 0, 0);
  const foe = dummyAt(sim, 14, 0);
  weightless(mech); weightless(foe);
  drive(sim, mech, 0, 10);
  if (foeVel) for (const e of foe.ents) e.body.setLinearVelocity(Vec2(...foeVel));
  const ev = drive(sim, mech, BTN.GRAPPLE, 1, aim);
  ev.push(...drive(sim, mech, (i) => (id === 'grapple' ? BTN.GRAPPLE : 0), 40, aim));
  const hit = ev.find((e) => e.t === 'grappleHit');
  return !!(hit && foe.ents.some((e) => e.id === hit.id));
}

test('aim assist: the harpoon spears a mech the cursor is near, even moving; not one the cursor is far from', () => {
  assert.ok(!hookAt('harpoon', [14, -8]), 'cursor 8 m off: a plain miss');
  assert.ok(hookAt('harpoon', [14, -4]), 'cursor 4 m above it');
  assert.ok(hookAt('harpoon', [11, 3]), 'cursor below and short of it');
  assert.ok(hookAt('harpoon', [14, -3], [0, -12]), 'a mech flying up past the cursor');
});

test('aim assist: the grapple gets a lighter touch', () => {
  assert.ok(hookAt('grapple', [14, -2]), 'cursor 2 m above it');
  assert.ok(!hookAt('grapple', [14, -4]), 'cursor 4 m above it: out of its radius');
});

test('harpoon: the yank closes the distance quickly, stops at about 2.5 m and is handed over gently', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'harpoon'), 0, 0);
  const foe = dummyAt(sim, 14, 0);
  weightless(mech); weightless(foe);
  const h = mech.modules[0];
  drive(sim, mech, 0, 10);
  drive(sim, mech, BTN.GRAPPLE, 1, [1, 0]);
  let fast = 0, released = null, gap = null, speed = null;
  for (let i = 0; i < 90 && released == null; i++) {
    const ev = drive(sim, mech, 0, 1, [1, 0]);
    const rel = foe.core.body.getLinearVelocity().x - mech.core.body.getLinearVelocity().x;
    fast = Math.max(fast, -rel);
    if (count(ev, 'grappleOff')) { released = i; gap = Math.hypot(foe.x - mech.x, foe.y - mech.y); speed = -rel; }
  }
  assert.ok(released != null && released < 72, `let go after ${released} ticks`);
  assert.ok(fast > 12 && fast < 20, `hauled in at up to ${fast.toFixed(1)} m/s`);
  assert.ok(gap < 3.6, `let go ${gap.toFixed(2)} m apart`);
  assert.ok(speed < 9, `arriving at ${speed.toFixed(1)} m/s`);
  assert.ok(!h.active() && h.cooldown() > 0.9, 'the cooldown starts');
});

test('harpoon: on the map it is the grappling hook (held to reel, no damage, no yank)', () => {
  const sim = new Sim({ map: ceiling });
  const mech = new Mech(sim, 1, lo('walker', 'none', 'none', 'harpoon'), 0, 18.8);
  const h = mech.modules[0];
  drive(sim, mech, 0, 60, [0, -1]);
  const y0 = mech.y;
  let ev = drive(sim, mech, BTN.GRAPPLE, 30, [0, -1]);
  assert.equal(count(ev, 'grappleHit'), 1);
  assert.equal(count(ev, 'harpoonHit'), 0);
  assert.ok(h.active() && h.v[1] === 0 && !h.yanking(), 'tied to the map');
  ev = drive(sim, mech, BTN.GRAPPLE, 50, [0, -1]);
  assert.ok(y0 - mech.y > 9, `reeled up ${(y0 - mech.y).toFixed(1)} m`);
  drive(sim, mech, 0, 60, [0, -1]);
  assert.ok(h.active(), 'hangs on the rope with the key up');
  ev = drive(sim, mech, (i) => (i < 3 ? BTN.GRAPPLE : 0), 4, [0, -1]);
  assert.equal(count(ev, 'grappleOff'), 1, 'a tap lets go');
  assert.ok(h.cooldown() > 0.9, 'the longer reload');
});

test('harpoon: the browser spears, yanks and lets go on the same ticks as the server', () => {
  const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
  const L = lo('hover', 'sword', 'none', ['harpoon', 'dash']), D = lo('hover');
  const sm = new Mech(server, 1, L, 0, 0), cm = new Mech(client, 1, L, 0, 0, sm.ids);
  const sd = new Mech(server, 2, D, 12, 0), cd = new Mech(client, 2, D, 12, 0, sd.ids);
  sd.hp = cd.hp = 1e9;
  let yanks = 0;
  for (let i = 0; i < 300; i++) {
    const t = i % 120;
    const aim = [sd.x - sm.x, sd.y - sm.y];
    sm.input = cm.input = { buttons: t === 10 ? BTN.GRAPPLE : 0, aimX: aim[0], aimY: aim[1] };
    sd.input = cd.input = { buttons: 0, aimX: 1, aimY: 0 };
    server.step(); client.step();
    if (server.events.some((e) => e.t === 'harpoonHit')) yanks++;
    server.events.length = client.events.length = 0;
    cm.hp = sm.hp;
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}: off by ${maxErr(sm, cm).toFixed(3)} m`);
    assert.ok(maxErr(sd, cd) < 0.02, `tick ${i}: the hooked mech off by ${maxErr(sd, cd).toFixed(3)} m`);
    assert.deepEqual(cm.getVars(), sm.getVars(), `tick ${i}`);
  }
  assert.ok(yanks >= 2, `${yanks} spears`);
});

test('grapple: the browser hooks, reels and lets go on the same ticks as the server', () => {
  const { server, client, sm, cm } = predictionPair(lo('walker', 'sword', 'none', ['grapple', 'dash']), 0, 18.8, ceiling);
  for (let i = 0; i < 400; i++) {
    const t = i % 130;
    const buttons = (t >= 10 && t < 60 ? BTN.GRAPPLE : 0) | (t >= 90 && t < 93 ? BTN.GRAPPLE : 0) | (i % 50 < 25 ? BTN.RIGHT : BTN.LEFT) | (i % 77 === 5 ? BTN.ABILITY : 0);
    const a = 0.6 * Math.sin(i * 0.02) - Math.PI / 2;
    sm.input = cm.input = { buttons, aimX: Math.cos(a) * 8, aimY: Math.sin(a) * 8 };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
    cm.hp = sm.hp;
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}: off by ${maxErr(sm, cm).toFixed(3)} m`);
    assert.deepEqual(cm.getVars(), sm.getVars(), `tick ${i}`);
  }
});

// ---- Aegis Plate ----------------------------------------------------------------------------------------------

// A gun (or anything that fires on FIRE1) at x = -9 aimed at a weightless target at the origin, for `ticks` after
// a second for the target to turn its plate round.
function shootAt(weapon, modules, { aimPlate = true, ticks = 240, brace = false } = {}) {
  const sim = new Sim({ map: range });
  const shooter = new Mech(sim, 1, lo('hover', weapon), -9, 0);
  const target = dummyAt(sim, 0, 0, lo('hover', 'none', 'none', modules));
  weightless(shooter); weightless(target);
  const events = [];
  for (let i = -60; i < ticks; i++) {
    shooter.input = { buttons: i >= 0 ? BTN.FIRE1 : 0, aimX: target.x - shooter.x, aimY: target.y - shooter.y };
    target.input = { buttons: brace ? BTN.BRACE : 0, aimX: aimPlate ? shooter.x - target.x : target.x - shooter.x, aimY: 0 };
    target.energy = target.maxEnergy;
    sim.step();
    events.push(...sim.events);
    sim.events.length = 0;
  }
  return hitsOn(events, 2).reduce((s, e) => s + e.d, 0);
}

test('Aegis Plate: faced at a gunner it stops rounds, bolts and beams; turned away it stops nothing', () => {
  for (const weapon of ['gun', 'smg', 'heavy', 'plasma', 'beam']) {
    const open = shootAt(weapon, []), plated = shootAt(weapon, ['aegis']), away = shootAt(weapon, ['aegis'], { aimPlate: false });
    assert.ok(open > 20, `${weapon} hits an open target (${open.toFixed(0)})`);
    assert.ok(plated < open * 0.1, `${weapon}: ${plated.toFixed(1)} of ${open.toFixed(0)} gets past the plate`);
    assert.ok(away > open * 0.5, `${weapon}: the plate turned away does not help (${away.toFixed(0)} of ${open.toFixed(0)})`);
  }
  // Braced against a cannon it holds its line too.
  const open = shootAt('cannon', []), braced = shootAt('cannon', ['aegis'], { brace: true });
  assert.ok(braced < open * 0.15, `cannon: ${braced.toFixed(1)} of ${open.toFixed(0)} through a braced plate`);
});

test('Aegis Plate: bracing costs energy while held and stiffens the plate; it never touches the map', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('walker', 'sword', 'none', 'aegis'), 0, 18.8);
  const plate = mech.modules[0];
  mech.regen = 0;
  drive(sim, mech, 0, 60);
  const e0 = mech.energy;
  const ev = drive(sim, mech, BTN.BRACE, 60);
  assert.ok(Math.abs(e0 - mech.energy - 20) < 1.5, `bracing for a second cost ${(e0 - mech.energy).toFixed(1)}`);
  assert.equal(count(ev, 'brace'), 1);
  assert.ok(plate.active());
  drive(sim, mech, 0, 1);
  assert.ok(!plate.active());
  // Pointed at the floor a walker stays on its feet: the plate goes through the map instead of levering it up.
  const y0 = mech.y;
  drive(sim, mech, BTN.BRACE, 90, [0, 5]);
  assert.ok(Math.abs(mech.y - y0) < 0.3, `walker moved ${(mech.y - y0).toFixed(2)} m with the plate in the floor`);
  // Turning it round (loose) takes a moment; braced it is there much sooner.
  const turn = (buttons) => {
    const s = new Sim({ map: range }), m = new Mech(s, 1, lo('hover', 'none', 'none', 'aegis'), 0, 0);
    weightless(m);
    drive(s, m, 0, 60, [1, 0]);
    for (let i = 0; i < 120; i++) {
      drive(s, m, buttons, 1, [-1, 0]);
      const a = m.modules[0].facing();
      if (Math.cos(a) < -0.95) return i;
    }
    return 999;
  };
  const loose = turn(0), braced = turn(BTN.BRACE);
  assert.ok(braced < loose && braced < 25, `half a turn: ${braced} ticks braced, ${loose} loose`);
});

test('Aegis Plate: predicted exactly, braced or not', () => {
  const { server, client, sm, cm } = predictionPair(lo('hover', 'sword', 'none', ['aegis', 'dash']), 0, 0);
  for (let i = 0; i < 240; i++) {
    const a = i * 0.05;
    sm.input = cm.input = { buttons: (i % 60 < 25 ? BTN.BRACE : 0) | (i % 40 < 20 ? BTN.RIGHT : BTN.LEFT) | (i % 90 === 7 ? BTN.ABILITY : 0), aimX: Math.cos(a) * 5, aimY: Math.sin(a) * 5 };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}`);
  }
  assert.deepEqual(cm.getVars(), sm.getVars());
});

// ---- Electromagnet and Rocket Booster --------------------------------------------------------------------------

test('Electromagnet: hauls a mech in front of it in, leaves one behind it alone, costs energy only while held', () => {
  const run = (aim, ticks = 60) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'magnet'), 0, 0);
    const foe = dummyAt(sim, 8, 0);
    weightless(mech); weightless(foe);
    mech.regen = 0;
    const e0 = mech.energy;
    drive(sim, mech, BTN.MAGNET, ticks, aim);
    return { gap: foe.x - mech.x, spent: e0 - mech.energy, mech };
  };
  const pulled = run([1, 0]), behind = run([-1, 0]);
  assert.ok(pulled.gap < 5, `pulled from 8 m to ${pulled.gap.toFixed(2)} m`);
  assert.ok(behind.gap > 7.9, `behind the cone: ${behind.gap.toFixed(2)} m`);
  assert.ok(Math.abs(pulled.spent - 24) < 1.5, `a second of pull cost ${pulled.spent.toFixed(1)}`);
  // Predicted alone on the range (nothing to pull): the browser agrees.
  const { server, client, sm, cm } = predictionPair(lo('hover', 'none', 'none', 'magnet'), 0, 0);
  for (let i = 0; i < 120; i++) {
    sm.input = cm.input = { buttons: i % 30 < 15 ? BTN.MAGNET : 0, aimX: 1, aimY: 0 };
    server.step(); client.step();
  }
  assert.deepEqual(cm.getVars(), sm.getVars());
});

test('Rocket Booster: thrusts towards the cursor up to its top speed, flames out on empty, relights at 25', () => {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', 'none', 'none', 'afterburner'), 0, 0);
  weightless(mech);
  mech.regen = 0;
  const b = mech.modules[0];
  drive(sim, mech, BTN.BURN, 30, [1, -1]);
  const v = mech.core.body.getLinearVelocity();
  assert.ok(v.x > 8 && v.y < -8 && Math.hypot(v.x, v.y) < 23, `half a second of burn: ${v.x.toFixed(1)}, ${v.y.toFixed(1)} m/s`);
  const ev = drive(sim, mech, BTN.BURN, 60, [1, -1]);
  assert.equal(count(ev, 'flameout'), 1, 'runs dry within a second and a half');
  assert.ok(b.cooldown() > 0 && !b.active());
  mech.energy = 24;
  drive(sim, mech, BTN.BURN, 5, [1, 0]);
  assert.ok(!b.active(), 'not below 25');
  mech.energy = 30;
  drive(sim, mech, BTN.BURN, 1, [1, 0]);
  assert.ok(b.active(), 'relit');
  const { server, client, sm, cm } = predictionPair(lo('walker', 'none', 'none', ['afterburner', 'dash']), 0, 18.8);
  for (let i = 0; i < 300; i++) {
    const a = i * 0.03;
    sm.input = cm.input = { buttons: (i % 70 < 30 ? BTN.BURN : 0) | (i % 33 === 4 ? BTN.ABILITY : 0), aimX: Math.cos(a), aimY: Math.sin(a) };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}`);
  }
  assert.deepEqual(cm.getVars(), sm.getVars());
});
