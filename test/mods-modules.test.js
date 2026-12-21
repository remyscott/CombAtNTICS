// The utility-module mods (Long Cable, Fast Winch, Barbed Head, Quick Reload, Wide Plate, Light Brace, Long Cone,
// Cool Coils, Big Nozzle, Lean Fuel, Quick Cloak, Steady Cloak, Long Blink, Hard Nose), each measured in the sim with
// and without, plus the wide plate predicted, and the unmodded numbers left as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout } from '../shared/parts/index.js';
import { OFFERS } from '../shared/parts/offers.js';
import { BTN, sec } from '../shared/constants.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (body, w0, module, mods = []) =>
  normalizeLoadout({ body, material: 'steel', modules: [module], weapons: [w0, 'none'], mods: mods.length ? { [PARTS[module].meta.family ?? module]: mods } : {} });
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
const weightless = (mech) => { for (const e of mech.ents) e.body.setGravityScale(0); };
// A weightless hover carrying one module (and a weapon), with `mods` fitted.
function rig(module, mods = [], { w0 = 'none', x = 0, y = 0, map = range } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, lo('hover', w0, module, mods), x, y);
  weightless(mech);
  mech.regen = 0;
  return { sim, mech, part: mech.modules[0] };
}
function dummyAt(sim, x, y) {
  const d = new Mech(sim, 2, lo('hover', 'none', 'dash'), x, y);
  d.hp = 1e9;
  weightless(d);
  return d;
}
const maxErr = (a, b) => Math.max(...a.ents.map((e, i) => { const p = e.body.getPosition(), q = b.ents[i].body.getPosition(); return Math.hypot(p.x - q.x, p.y - q.y); }));
const offered = (id) => CATALOG.modules.find((m) => m.id === id).mods.map((m) => m.id);

test('the mods are defined where offers.js lists them, each part with its own, and the ids stay fixed', () => {
  const want = {
    grapple: ['longCable', 'fastWinch'], harpoon: ['barbed', 'quickReload'], aegis: ['widePlate', 'lightBrace'], magnet: ['longCone', 'coolCoils'],
    afterburner: ['bigNozzle', 'leanFuel'], cloak: ['quickCloak', 'steadyCloak'],
  };
  for (const [id, ids] of Object.entries(want)) {
    assert.deepEqual(PARTS[id].meta.mods.map((m) => m.id), ids, id);
    assert.deepEqual(offered(id), ids, `${id} offers them`);
    for (const m of PARTS[id].meta.mods) assert.ok(m.name && m.cost >= 1 && /\d/.test(m.desc), `${id}.${m.id} has a name, a cost and numbers in its text`);
  }
  assert.equal(PARTS.harpoon.meta.mods.some((m) => m.id === 'longCable'), false, 'the harpoon does not carry the grapple\'s');
  const shared = ['secondCharge', 'groundRecharge', 'afterimage'];
  assert.deepEqual(PARTS.dash.meta.mods.map((m) => m.id), shared, 'plain dash has none of the new ones');
  assert.deepEqual(PARTS.blinkDash.meta.mods.map((m) => m.id), [...shared, 'longBlink']);
  assert.deepEqual(PARTS.phaseBlink.meta.mods.map((m) => m.id), [...shared, 'longBlink']);
  assert.deepEqual(PARTS.ramDash.meta.mods.map((m) => m.id), [...shared, 'hardNose']);
  const blink = PARTS.blinkDash.meta.mods.find((m) => m.id === 'longBlink'), phase = PARTS.phaseBlink.meta.mods.find((m) => m.id === 'longBlink');
  assert.notEqual(blink.desc, phase.desc, 'the phase blink has its own text');
  assert.match(phase.desc, /6\.5/);
  assert.match(blink.desc, /34/);
  for (const id of ['blinkDash', 'phaseBlink', 'ramDash']) assert.deepEqual(OFFERS[id].slice(0, 2), ['secondCharge', 'groundRecharge']);
});

test('unmodded numbers are as they were', () => {
  const { mech: g } = rig('grapple');
  assert.deepEqual([g.modules[0].flight, g.modules[0].reelTop, g.modules[0].reelAccel], [sec(0.45), 18, 60]);
  assert.equal(rig('harpoon').part.coolTicks, sec(1.5));
  assert.equal(rig('aegis').part.ent.kind.name, 'aegisPlate');
  assert.equal(rig('aegis').part.braceDrain, 20);
  const m = rig('magnet').part, a = rig('afterburner').part, c = rig('cloak').part;
  assert.deepEqual([m.range, m.drainRate, a.top, a.thrust, a.drainRate, c.coolTicks, c.flickerTicks], [14, 24, 22, 42, 85, sec(2), sec(0.5)]);
  assert.equal(rig('blinkDash').part.speed, 26);
  assert.equal(rig('phaseBlink').part.blinkDist, 5);
  assert.equal(rig('ramDash').part.ramDmg, 1.4);
  assert.equal(rig('dash').part.speed, 20);
});

// ---- grapple ------------------------------------------------------------------------------------------------

// Fire into open air and report how far the hook got from the muzzle.
function hookReach(id, mods) {
  const { sim, mech, part } = rig(id, mods);
  let far = 0;
  for (let i = 0; i < 80; i++) {
    drive(sim, mech, i === 0 ? BTN.GRAPPLE : 0, 1);
    if (part.v[1 - 1] === 1) far = Math.max(far, Math.hypot(part.v[7] - mech.x, part.v[8] - mech.y));
  }
  return far;
}

test('Long Cable: the hook flies about 36 m, not 28, at the same speed', () => {
  const base = hookReach('grapple', []), long = hookReach('grapple', ['longCable']);
  assert.ok(base > 26 && base < 31, `plain reach ${base.toFixed(1)}`);
  assert.ok(long > 34 && long < 39, `long reach ${long.toFixed(1)}`);
});

test('Long Cable: the aim assist picks a mech out to the longer reach', () => {
  const pick = (mods) => {
    const { sim, mech, part } = rig('grapple', mods);
    dummyAt(sim, 38, 0);
    drive(sim, mech, 0, 5);
    mech.input = { buttons: 0, aimX: 38, aimY: 0 };
    return !!part.hovered();
  };
  assert.equal(pick([]), false, '38 m is past the plain reach');
  assert.equal(pick(['longCable']), true, '38 m is inside the long one');
});

test('Fast Winch: reels in faster, up to 24 m/s', () => {
  const peak = (mods) => {
    const { sim, mech } = rig('grapple', mods, { y: -4 });
    drive(sim, mech, BTN.GRAPPLE, 1, [0, 1]);
    let top = 0;
    for (let i = 0; i < 60; i++) { drive(sim, mech, BTN.GRAPPLE, 1, [0, 1]); top = Math.max(top, mech.core.body.getLinearVelocity().length()); }
    return top;
  };
  const base = peak([]), fast = peak(['fastWinch']);
  assert.ok(fast > base + 3, `peak speed ${base.toFixed(1)} -> ${fast.toFixed(1)}`);
  assert.ok(fast > 20, `fast winch reaches ${fast.toFixed(1)} m/s`);
});

// ---- harpoon ------------------------------------------------------------------------------------------------

test('Barbed Head: the spear hits for 32, not 22', () => {
  const spear = (mods) => {
    const { sim, mech } = rig('harpoon', mods);
    dummyAt(sim, 12, 0);
    const ev = drive(sim, mech, (i) => (i === 0 ? BTN.GRAPPLE : 0), 40);
    return ev.find((e) => e.t === 'hit' && e.pid === 2)?.d;
  };
  assert.ok(Math.abs(spear([]) - 22) < 1e-6, `${spear([])}`);
  assert.ok(Math.abs(spear(['barbed']) - 32) < 1e-6, `${spear(['barbed'])}`);
});

test('Quick Reload: the next shot is ready half a second sooner', () => {
  const gap = (mods) => {
    const { sim, mech } = rig('harpoon', mods);
    const ev = drive(sim, mech, (i) => {
      mech.energy = mech.maxEnergy;
      return i % 2 ? BTN.GRAPPLE : 0;
    }, 400, [0, -1]).filter((e) => e.t === 'grappleFire');
    return ev[1].tick - ev[0].tick;
  };
  const base = gap([]), quick = gap(['quickReload']);
  assert.equal(base - quick, sec(1.5) - sec(1), `${base} ticks between shots, ${quick} quick`);
});

// ---- aegis --------------------------------------------------------------------------------------------------

test('Wide Plate: the plate is a second kind, 95° across; the plain kind keeps its shapes', () => {
  const base = rig('aegis').part.ent, wide = rig('aegis', ['widePlate']).part.ent;
  assert.equal(base.kind.name, 'aegisPlate');
  assert.equal(wide.kind.name, 'aegisPlateWide');
  assert.equal(base.kind.shapes.length, wide.kind.shapes.length);
  // Bullets from about 35° off the plate's facing: at the plain plate's edge, well inside the wide one's.
  const through = (mods, ang) => {
    const sim = new Sim({ map: range });
    const shooter = new Mech(sim, 1, lo('hover', 'gun', 'dash'), 9 * Math.cos(ang), 9 * Math.sin(ang));
    const target = new Mech(sim, 2, lo('hover', 'none', 'aegis', mods), 0, 0);
    target.hp = 1e9; weightless(shooter); weightless(target);
    let taken = 0;
    // (A second of fire: past that the hits have pushed the target metres off, and the angle is no longer `ang`.)
    for (let i = -60; i < 60; i++) {
      shooter.input = { buttons: i >= 0 ? BTN.FIRE1 : 0, aimX: -shooter.x, aimY: -shooter.y };
      target.input = { buttons: BTN.BRACE, aimX: 1, aimY: 0 };
      target.energy = target.maxEnergy;
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) taken += e.d;
      sim.events.length = 0;
    }
    return taken;
  };
  const open = through([], 0.6) + through([], 0.65), wideTaken = through(['widePlate'], 0.6) + through(['widePlate'], 0.65);
  assert.ok(open > 20, `the plain plate leaves a flank open (${open.toFixed(0)})`);
  assert.ok(wideTaken < open * 0.25, `the wide plate covers it (${wideTaken.toFixed(0)} vs ${open.toFixed(0)})`);
});

test('Wide Plate: predicted exactly', () => {
  const l = lo('hover', 'sword', 'aegis', ['widePlate']);
  const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
  const sm = new Mech(server, 1, l, 0, 0), cm = new Mech(client, 1, l, 0, 0, sm.ids);
  assert.equal(sm.modules[0].ent.kind.name, 'aegisPlateWide');
  assert.equal(cm.getVars().length, sm.getVars().length);
  for (let i = 0; i < 240; i++) {
    const a = i * 0.05;
    sm.input = cm.input = { buttons: (i % 60 < 25 ? BTN.BRACE : 0) | (i % 40 < 20 ? BTN.RIGHT : BTN.LEFT), aimX: Math.cos(a) * 5, aimY: Math.sin(a) * 5 };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
    assert.ok(maxErr(sm, cm) < 0.02, `tick ${i}`);
  }
  assert.deepEqual(cm.getVars(), sm.getVars());
});

test('Light Brace: bracing costs 12 energy a second, not 20', () => {
  const spent = (mods) => {
    const { sim, mech } = rig('aegis', mods);
    drive(sim, mech, 0, 10);
    const e0 = mech.energy;
    drive(sim, mech, BTN.BRACE, 60);
    return e0 - mech.energy;
  };
  assert.ok(Math.abs(spent([]) - 20) < 1.5, `${spent([])}`);
  assert.ok(Math.abs(spent(['lightBrace']) - 12) < 1.5, `${spent(['lightBrace'])}`);
});

// ---- magnet -------------------------------------------------------------------------------------------------

test('Long Cone: pulls a mech 16 m out, which the plain cone leaves alone; its event carries the range', () => {
  const run = (mods) => {
    const { sim, mech } = rig('magnet', mods);
    const foe = dummyAt(sim, 16, 0);
    const ev = drive(sim, mech, BTN.MAGNET, 60);
    return { gap: foe.x - mech.x, r: ev.find((e) => e.t === 'magnet').r };
  };
  const base = run([]), long = run(['longCone']);
  assert.ok(base.gap > 15.9, `plain: ${base.gap.toFixed(2)}`);
  assert.ok(long.gap < 14, `long: ${long.gap.toFixed(2)}`);
  assert.deepEqual([base.r, long.r], [14, 18]);
});

test('Cool Coils: 16 energy a second, not 24', () => {
  const spent = (mods) => { const { sim, mech } = rig('magnet', mods); const e0 = mech.energy; drive(sim, mech, BTN.MAGNET, 60); return e0 - mech.energy; };
  assert.ok(Math.abs(spent([]) - 24) < 1.5);
  assert.ok(Math.abs(spent(['coolCoils']) - 16) < 1.5, `${spent(['coolCoils'])}`);
});

// ---- afterburner --------------------------------------------------------------------------------------------

test('Big Nozzle: a higher top speed (26, not 22) reached sooner', () => {
  const run = (mods) => {
    const { sim, mech } = rig('afterburner', mods);
    let top = 0, at10 = 0;
    for (let i = 0; i < 90; i++) {
      mech.energy = mech.maxEnergy;
      drive(sim, mech, BTN.BURN, 1);
      const sp = mech.core.body.getLinearVelocity().x;
      top = Math.max(top, sp);
      if (i === 9) at10 = sp;
    }
    return { top, at10 };
  };
  const base = run([]), big = run(['bigNozzle']);
  assert.ok(base.top > 21.5 && base.top < 24.5, `plain top ${base.top.toFixed(1)}`);
  assert.ok(big.top > 25.5 && big.top < 28.5, `big top ${big.top.toFixed(1)}`);
  assert.ok(big.at10 > base.at10 * 1.1, `10 ticks in: ${base.at10.toFixed(1)} vs ${big.at10.toFixed(1)}`);
});

test('Lean Fuel: 62 energy a second, not 85', () => {
  const spent = (mods) => { const { sim, mech } = rig('afterburner', mods); const e0 = mech.energy; drive(sim, mech, BTN.BURN, 30); return e0 - mech.energy; };
  assert.ok(Math.abs(spent([]) - 85 / 2) < 2, `${spent([])}`);
  assert.ok(Math.abs(spent(['leanFuel']) - 31) < 2, `${spent(['leanFuel'])}`);
});

// ---- cloak --------------------------------------------------------------------------------------------------

test('Quick Cloak: it comes back 1 s after a drop, not 2', () => {
  const wait = (mods) => {
    const { sim, mech, part } = rig('cloak', mods);
    mech.energy = mech.maxEnergy;
    drive(sim, mech, BTN.CLOAK, 1);
    drive(sim, mech, 0, 40);
    assert.ok(part.cloaked());
    drive(sim, mech, BTN.CLOAK, 1);   // the key drops it
    drive(sim, mech, 0, 1);
    assert.ok(!part.active());
    assert.ok(Math.abs(part.cooldown() - 1) < 0.05, `cooldown ${part.cooldown()}`);
    for (let n = 2; n < 400; n += 2) {   // a press every other tick
      mech.energy = mech.maxEnergy;
      drive(sim, mech, BTN.CLOAK, 1);
      if (part.active()) return n;
      drive(sim, mech, 0, 1);
    }
    return 999;
  };
  const base = wait([]), quick = wait(['quickCloak']);
  assert.ok(Math.abs(base - 120) < 6, `${base}`);
  assert.ok(Math.abs(quick - 60) < 6, `${quick}`);
});

test('Steady Cloak: a hit shows it for 0.25 s, not 0.5', () => {
  const shown = (mods) => {
    const { sim, mech, part } = rig('cloak', mods);
    mech.energy = mech.maxEnergy;
    drive(sim, mech, BTN.CLOAK, 1);
    drive(sim, mech, 0, 40);
    assert.ok(part.cloaked());
    sim.damage(mech.core, 5, 2, 'kinetic');
    assert.ok(!part.cloaked());
    let n = 0;
    while (!part.cloaked() && n < 100) { mech.energy = mech.maxEnergy; drive(sim, mech, 0, 1); n++; }
    return n;
  };
  assert.ok(Math.abs(shown([]) - 30) <= 1, `${shown([])}`);
  assert.ok(Math.abs(shown(['steadyCloak']) - 15) <= 1, `${shown(['steadyCloak'])}`);
});

// ---- dash variants ------------------------------------------------------------------------------------------

const tap = (sim, mech) => { drive(sim, mech, BTN.ABILITY, 1); drive(sim, mech, 0, 1); };

test('Long Blink on a Blink Dash: the burst adds 34 m/s, not 26', () => {
  const speed = (mods) => { const { sim, mech } = rig('blinkDash', mods); mech.energy = mech.maxEnergy; tap(sim, mech); return mech.core.body.getLinearVelocity().length(); };
  const base = speed([]), long = speed(['longBlink']);
  assert.ok(base > 24 && base < 28, `${base}`);
  assert.ok(Math.abs(long / base - 34 / 26) < 0.05, `${base} -> ${long}`);
});

test('Long Blink on a Phase Blink: teleports 6.5 m, not 5; the fallback burst is faster too', () => {
  const jump = (mods) => { const { sim, mech } = rig('phaseBlink', mods); mech.energy = mech.maxEnergy; const x0 = mech.x; tap(sim, mech); return mech.x - x0; };
  const base = jump([]), long = jump(['longBlink']);
  assert.ok(Math.abs(base - 5) < 0.4, `${base}`);
  assert.ok(Math.abs(long - 6.5) < 0.4, `${long}`);
  // A wall right ahead (nowhere to land along the line): the fallback burst, into the wall, and faster with the mod.
  const walled = (mods) => {
    const wall = { ...range, solids: [...range.solids, R(0.6, -10, 30, 10)] };
    const { sim, mech } = rig('phaseBlink', mods, { map: wall, x: -0.2 });
    mech.energy = mech.maxEnergy;
    const ev = [...drive(sim, mech, BTN.ABILITY, 1), ...drive(sim, mech, 0, 1)];
    return { ev, v: mech.core.body.getLinearVelocity().length(), x: mech.x };
  };
  const wb = walled([]), wl = walled(['longBlink']);
  assert.ok(!wb.ev.some((e) => e.t === 'blink') && !wl.ev.some((e) => e.t === 'blink') && wb.ev.some((e) => e.t === 'dash'), 'no teleport, a burst instead');
  assert.ok(wl.v > wb.v * 1.2, `fallback ${wb.v.toFixed(1)} -> ${wl.v.toFixed(1)}`);
});

test('Hard Nose: a ram hits 40% harder', () => {
  const ramDmg = (mods) => {
    const { sim, mech } = rig('ramDash', mods);
    mech.energy = mech.maxEnergy;
    const foe = dummyAt(sim, 3, 0);
    const ev = [...drive(sim, mech, BTN.ABILITY, 1), ...drive(sim, mech, 0, 40)];
    return { hit: ev.filter((e) => e.t === 'hit' && e.pid === 2).reduce((s, e) => s + e.d, 0), rams: ev.filter((e) => e.t === 'ram') };
  };
  const base = ramDmg([]), hard = ramDmg(['hardNose']);
  assert.ok(base.rams.length >= 1 && hard.rams.length >= 1, 'both rams land');
  assert.ok(Math.abs(hard.rams[0].d / base.rams[0].d - 1) < 0.15, 'at about the same closing speed');
  assert.ok(Math.abs(hard.hit / base.hit - 1.4) < 0.12, `${base.hit.toFixed(1)} -> ${hard.hit.toFixed(1)}`);
});
