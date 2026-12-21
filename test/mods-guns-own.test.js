// The mods of one gun or one branch (OWN in shared/parts/weapons/guns.js): each measured in the sim with and without it.
// The shared ones (Extended Magazine, AP Rounds and so on) are in mods-guns.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, OFFERS, normalizeLoadout, modsIn } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';
import { KINDS } from '../shared/kinds.js';
import { entRec } from '../shared/protocol.js';
import {
  BELT_SPIN, TIGHT_JITTER, CHOKE, CROSS_JITTER, LONGER_BARRELS, RECOIL_BRACE, CONCUSSIVE, EMBER_CATCH_R, WIDE_EMBERS, HOT_LOAD, FLAME_DMG, FLAME_BURN, FLAME_TTL, flameRadius,
  JET_WIDTH, THICK_SEAR, THICK_FUEL, SCRAP_SKIPS, SKIPPING, HE_BLAST, WIDE_BLAST, FUSE_R, SAW_BOUNCES, SAW_HITS, SAW_SPEED,
  MORE_BOUNCES, MORE_HITS, LONG_BARREL, LONG_BARREL_DMG, MAX_SPEED,
  LANCE_DMG, LANCE_BURN, RIP_DMG, RIP_OUT, LONG_THROW, KEEN_RETURN,
} from '../shared/parts/weapons/guns.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// The mods are fitted after normalizing, so any the part defines stays on, offered or not.
const lo = (body, weapon = 'none', mods = [], extra = {}) => {
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons: [weapon, 'none'], ...extra }, 99);
  l.mods = { ...l.mods, weapon0: mods };
  return l;
};
const rounds = (sim) => [...sim.ents.values()].filter((e) => e.kind.cat === 'proj' && !e.gone);
function armed(weapon, mods = [], { map = range, x = 0, y = 0, size = 0 } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, lo('hover', weapon, mods, { size }), x, y);
  return { sim, mech, gun: mech.parts.find((p) => p.slot === 'weapon') };
}
function dummyAt(sim, x, y = 0, pid = 2, loadout = lo('hover')) {
  const d = new Mech(sim, pid, loadout, x, y);
  d.hp = d.maxHp = 1e9;
  return d;
}
function drive(sim, mech, buttons, ticks, aim = [10, 0], each = null) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: aim[0], aimY: aim[1] };
    sim.step();
    for (const e of sim.events) events.push({ ...e, tick: sim.tick });
    sim.events.length = 0;
    each?.(i);
  }
  return events;
}
const once = (i) => (i < 1 ? BTN.FIRE1 : 0);
const hold = (mech) => () => { for (const e of mech.ents) { e.body.setLinearVelocity({ x: 0, y: 0 }); e.body.setAngularVelocity(0); } };
const hitsOn = (events, pid = 2) => events.filter((e) => e.t === 'hit' && e.pid === pid);
const total = (hits) => hits.reduce((s, e) => s + e.d, 0);
const speedOf = (mech) => {
  let vx = 0, m = 0;
  for (const e of mech.ents) { const k = e.body.getMass(); vx += e.body.getLinearVelocity().x * k; m += k; }
  return vx / m;
};
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
const textOf = (id, mod) => PARTS[id].meta.mods.find((m) => m.id === mod).desc;

// Where each round of `ticks` of fire leaves to (angles off the aim line, the gun held still).
function angles(weapon, mods, ticks) {
  const { sim, mech } = armed(weapon, mods), seen = new Map();
  drive(sim, mech, BTN.FIRE1, ticks, [10, 0], () => {
    hold(mech)();
    for (const r of rounds(sim)) if (!seen.has(r.id + ':' + r.born)) { const v = r.body.getLinearVelocity(); seen.set(r.id + ':' + r.born, Math.atan2(v.y, v.x)); }
  });
  return [...seen.values()];
}
const width = (list) => Math.max(...list) - Math.min(...list);
const recoil = (weapon, mods) => { const { sim, mech } = armed(weapon, mods); drive(sim, mech, 0, 5); const v0 = speedOf(mech); drive(sim, mech, BTN.FIRE1, 1); return v0 - speedOf(mech); };

// ---- the list ------------------------------------------------------------------------------------------------------

test('every gun defines every mod the table offers it, with its own text', () => {
  let seen = 0;
  for (const P of Object.values(PARTS)) {
    // (the Railgun's own are in railgun.js)
    if (P.meta.class !== 'ballistic' || P.meta.id === 'railgun') continue;
    for (const id of OFFERS[P.meta.id]) {
      const defs = P.meta.mods.filter((m) => m.id === id);
      assert.equal(defs.length, 1, `${P.meta.id}: ${id} defined ${defs.length} times`);
      assert.ok(!/NaN|undefined|Infinity/.test(defs[0].desc), `${P.meta.id}: ${defs[0].desc}`);
      seen++;
    }
  }
  assert.ok(seen > 60, `${seen}`);
  // The numbers in a text are that gun's.
  assert.match(textOf('shotgun', 'choke'), /12° fan instead of 20°/);
  assert.match(textOf('ultraShotgun', 'choke'), /15.4° fan instead of 25.7°/);
  assert.match(textOf('napalm', 'highPressure'), /13 m instead of 10 m/);
  assert.match(textOf('howitzer', 'wideBlast'), /6 m instead of 4.5 m.*105 damage instead of 130/);
});

test('Recoil Brace and Recoil Booster exclude each other', () => {
  const fit = (ids) => modsIn(normalizeLoadout({ body: 'hover', modules: [], weapons: ['ultraUltraShotgun', 'none'], mods: { weapon0: ids } }, 99), 'weapon0').map((m) => m.id);
  assert.deepEqual(fit(['recoilBooster']), ['recoilBooster']);
  assert.equal(fit(['recoilBrace', 'recoilBooster']).length, 1);
  for (const [a, b] of [['recoilBrace', 'recoilBooster'], ['recoilBooster', 'recoilBrace']]) assert.ok(PARTS.ultraUltraShotgun.meta.mods.find((m) => m.id === a).excludes.includes(b), a);
});

// ---- the guns' numbers -----------------------------------------------------------------------------------------------

test('Belt Feed on the rotary guns: a quarter more fire over time than with reloads, as its text says', () => {
  for (const id of ['minigun', 'vulcan']) {
    const count = (mods) => {
      const { sim, mech } = armed(id, mods);
      const ev = drive(sim, mech, BTN.FIRE1, 3600, [10, 0], () => { hold(mech)(); for (const r of rounds(sim)) sim.despawn(r); });
      return { n: ev.filter((e) => e.t === 'shot').length / 60, first: ev.find((e) => e.t === 'shot').tick, reloads: ev.filter((e) => e.t === 'reload').length };
    };
    const plain = count([]), belt = count(['beltFed']);
    assert.ok(plain.reloads > 1 && belt.reloads === 0 && belt.first === BELT_SPIN, id);
    near(belt.n / plain.n, 1.25, 0.07, `${id}: ${belt.n.toFixed(1)} a second against ${plain.n.toFixed(1)}`);
    assert.ok(textOf(id, 'beltFed').includes(`steady ${Math.round(belt.n)} shots`), `${id}: ${belt.n} a second; ${textOf(id, 'beltFed')}`);
  }
});

test('Tight Barrel and Stabiliser: half the scatter', () => {
  for (const [id, mod, k] of [['smg', 'tightBarrel', TIGHT_JITTER / 0.055], ['vulcan', 'stabiliser', 0.5]]) {
    const plain = width(angles(id, [], 120)), tight = width(angles(id, [mod], 120));
    near(tight / plain, k, 0.03, `${id}: ${tight.toFixed(4)} rad against ${plain.toFixed(4)}`);
  }
});

test('Choke: a fan 40% narrower', () => {
  for (const id of ['shotgun', 'ultraShotgun', 'ultraUltraShotgun']) {
    const g = PARTS[id].meta.gun, plain = angles(id, [], 1), tight = angles(id, ['choke'], 1);
    assert.equal(plain.length, g.pellets);
    // Pellet by pellet: each keeps its own error, so what differs is the fan.
    near(width(plain.map((a, i) => a - tight[i])), g.spread * (1 - CHOKE), 1e-3, id);
  }
});

test('Crossfire: both barrels\' shots meet at the cursor\'s range; a cursor in the mech\'s face does not cross them wildly', () => {
  // Pair each shot with the same shot of a plain gun: the scatter is the same but for CROSS_JITTER, the rest is the turn.
  const shot = (mods, aim) => {
    const { sim, mech } = armed('akimbo', mods), out = [];
    drive(sim, mech, BTN.FIRE1, 20, aim, () => { hold(mech)(); for (const r of rounds(sim)) if (r.born === sim.tick) { const v = r.body.getLinearVelocity(), p = r.body.getPosition(); out.push({ a: Math.atan2(v.y, v.x), x: p.x, y: p.y }); } });
    return out;
  };
  for (const dist of [8, 20]) {
    const plain = shot([], [dist, 0]), cross = shot(['crossfire'], [dist, 0]);
    assert.ok(plain.length >= 6 && plain.length === cross.length);
    for (let i = 0; i < plain.length; i++) {
      const toe = cross[i].a - plain[i].a * CROSS_JITTER;
      const y0 = plain[i].y - Math.tan(plain[i].a) * (plain[i].x - 1.2);   // (where it left the muzzle)
      near(y0 + Math.tan(toe) * (dist - 1.2), 0, 0.04, `cursor at ${dist} m: shot ${i} off the cursor, its scatter taken out`);
      assert.ok(Math.abs(y0) > 0.1);
    }
  }
  const close = shot(['crossfire'], [0.5, 0]), flat = shot([], [0.5, 0]);
  for (let i = 0; i < close.length; i++) assert.ok(Math.abs(close[i].a - flat[i].a * CROSS_JITTER) < 0.05, `turned in ${close[i].a - flat[i].a * CROSS_JITTER} rad`);
});

test('Longer Barrels: the Sawed-Off\'s pellets fly 40% further', () => {
  const reach = (mods) => {
    const { sim, mech } = armed('sawedOff', mods); let far = 0, life = 0;
    drive(sim, mech, once, 40, [10, 0], () => { for (const r of rounds(sim)) { far = Math.max(far, r.body.getPosition().x - 1.1); life = sim.tick - r.born; } });
    return { far, life };
  };
  const plain = reach([]), long = reach(['longerBarrels']);
  near(long.far / plain.far, LONGER_BARRELS, 0.07, `${long.far.toFixed(1)} m against ${plain.far.toFixed(1)} m`);
});

test('Recoil Brace: 40% less kick, the same damage', () => {
  for (const id of ['ultraShotgun', 'ultraUltraShotgun', 'cannon', 'amr']) near(recoil(id, ['recoilBrace']) / recoil(id, []), RECOIL_BRACE, 0.01, id);
});

// ---- what a round does -------------------------------------------------------------------------------------------------

test('Concussive: a shell shoves what it hits half as hard again, for the same damage', () => {
  for (const size of [0, 2]) {
    const hit = (mods) => {
      const { sim, mech } = armed('cannon', mods, { size }); dummyAt(sim, 9);
      return total(hitsOn(drive(sim, mech, once, 60)));
    };
    const push = (mods) => {
      const { sim, mech } = armed('cannon', mods, { size }), d = dummyAt(sim, 9); let peak = 0;
      drive(sim, mech, once, 40, [10, 0], () => { peak = Math.max(peak, speedOf(d)); });
      return peak;
    };
    const a = push([]), b = push(['concussive']);
    near(b / a, 1 + CONCUSSIVE, 0.06, `size ${size}: ${b.toFixed(1)} m/s against ${a.toFixed(1)}`);
    near(hit(['concussive']), hit([]), hit([]) * 0.02, 'damage');
  }
});

test('Wide Embers: the fire catches further out; Hot Load: a hotter burn', () => {
  // An ember into the floor, and a mech with its core r metres from where it lands.
  const caught = (mods, r) => {
    const { sim, mech, gun } = armed('dragonsBreath', mods, { x: -20 });
    dummyAt(sim, Math.sqrt(r * r - 1.45 * 1.45), 18.5);
    gun.launch({ x: 0, y: 19.2, angle: Math.PI / 2, vx: 0, vy: 30 });
    return hitsOn(drive(sim, mech, 0, 120)).length > 0;
  };
  const between = (EMBER_CATCH_R + WIDE_EMBERS) / 2;
  assert.ok(!caught([], between) && caught(['wideEmbers'], between), `at ${between} m`);
  assert.ok(caught([], EMBER_CATCH_R - 0.1) && !caught(['wideEmbers'], WIDE_EMBERS + 0.1));
  assert.equal(armed('dragonsBreath', ['hotLoad']).gun.launch({ x: 0, y: 0, angle: 0, vx: 1, vy: 0 }).data.burn, HOT_LOAD);
  const burnt = (mods) => {
    const s = armed('dragonsBreath', mods), d = dummyAt(s.sim, 3);   // (held still: moving would blow the fire out)
    const hits = hitsOn(drive(s.sim, s.mech, once, 400, [10, 0], hold(d))), at = hits[0].tick + 2;
    return { direct: total(hits.filter((h) => h.tick <= at)), burn: total(hits.filter((h) => h.tick > at)) };
  };
  const a = burnt([]), b = burnt(['hotLoad']);
  near(a.direct, b.direct, a.direct * 0.1, 'the hit itself');
  assert.ok(b.burn > a.burn * 1.15 && b.burn < a.burn * 1.5, `burned for ${b.burn.toFixed(1)} against ${a.burn.toFixed(1)}`);
});

test('High Pressure: the jet reaches 13 m instead of 10, a quarter narrower, and the browser draws the puff it is', () => {
  const jet = (mods) => {
    const { sim, mech } = armed('napalm', mods); let far = 0, puff = null;
    drive(sim, mech, once, 60, [10, 0], () => { for (const r of rounds(sim)) { puff = r; far = Math.max(far, r.body.getPosition().x - 1.55); } });
    return { far, puff };
  };
  const plain = jet([]), high = jet(['highPressure']);
  near(plain.far, 10.2, 0.5, 'plain'); near(high.far, 13.2, 0.6, 'high pressure');
  // All the browser hears of a puff is its kind and scale, and it draws it by the kind's flame (modfx.js drawPuffs).
  const kind = Object.values(KINDS).find((k) => k.id === entRec(high.puff)[1]);
  assert.equal(kind.name, 'flameJet');
  for (const t of [0, 0.3, 1]) near(kind.flame.radius(t), JET_WIDTH * flameRadius(t), 1e-9, `radius at ${t}`);
  assert.equal(kind.flame.ttl, FLAME_TTL);
  assert.equal(high.puff.ttl, sec(FLAME_TTL), 'drawn for as long as it lives');
  // It burns as wide as it is drawn: something at the side of the plain jet is clear of the narrow one.
  const side = (mods) => {
    const { sim, mech } = armed('napalm', mods); dummyAt(sim, 10, 1.75);
    return hitsOn(drive(sim, mech, (i) => (i < 40 ? BTN.FIRE1 : 0), 80, [10, 0], hold(mech))).filter((h) => h.d === FLAME_DMG).length;
  };
  assert.ok(side([]) > 5 && side(['highPressure']) < side([]) / 2, `${side(['highPressure'])} burns against ${side([])}`);
  const far = (mods) => { const { sim, mech } = armed('napalm', mods); dummyAt(sim, 14.3); return hitsOn(drive(sim, mech, (i) => (i < 40 ? BTN.FIRE1 : 0), 90, [10, 0], hold(mech))).length; };
  assert.ok(far([]) === 0 && far(['highPressure']) > 5, 'out where the plain jet does not reach');
});

test('Thick Fuel: a puff sears for less and leaves more to burn', () => {
  const burnt = (mods) => {
    const { sim, mech } = armed('napalm', mods); dummyAt(sim, 4);
    const hits = hitsOn(drive(sim, mech, once, 300));
    return { sear: hits[0].d, rest: total(hits.slice(1)) };
  };
  const a = burnt([]), b = burnt(['thickFuel']);
  near(a.sear, FLAME_DMG, 1e-6, 'plain'); near(a.rest, FLAME_BURN, 0.01, 'plain burn');
  near(b.sear, FLAME_DMG * THICK_SEAR, 1e-6, 'thick'); near(b.rest, FLAME_BURN * THICK_FUEL, 0.01, 'thick burn');
});

test('Inferno Lance: Thick Fuel works by its own numbers, Recoil Brace softens its shove', () => {
  const burnt = (mods) => {
    const { sim, mech } = armed('infernoLance', mods), d = dummyAt(sim, 4);
    const hits = hitsOn(drive(sim, mech, once, 300, [10, 0], hold(d)));
    return { sear: hits[0].d, rest: total(hits.slice(1)) };
  };
  const a = burnt([]), b = burnt(['thickFuel']);
  near(a.sear, LANCE_DMG, 1e-6, 'plain'); near(a.rest, LANCE_BURN, 0.01, 'plain burn');
  near(b.sear, LANCE_DMG * THICK_SEAR, 1e-6, 'thick'); near(b.rest, LANCE_BURN * THICK_FUEL, 0.01, 'thick burn');
  near(recoil('infernoLance', ['recoilBrace']) / recoil('infernoLance', []), RECOIL_BRACE, 0.05, 'recoil');
});

test('Ripper: Long Throw sends the saw further and it is still home for the next shot; Keen Return bites harder only on the way back', () => {
  // `when`: a target held in the saw's path (8 m out), from the start ('out') or only once the saw has turned ('back').
  const thrown = (mods, when = '') => {
    const { sim, mech } = armed('ripper', mods, { x: -60 }), d = when ? dummyAt(sim, -52, when === 'out' ? 0 : -40) : null;
    let far = 0, gone = 0;
    const events = drive(sim, mech, once, sec(PARTS.ripper.meta.gun.reload) + 20, [10, 0], (i) => {
      for (const m of sim.mechs.values()) hold(m)();
      const saw = rounds(sim)[0];
      if (saw) far = Math.max(far, saw.body.getPosition().x + 60); else if (i > 2 && !gone) gone = i;
      if (when === 'back' && saw?.data.back && d.y < -20) for (const e of d.ents) { const q = e.body.getPosition(); e.body.setTransform({ x: q.x, y: q.y + 40 }, e.body.getAngle()); }
    });
    return { far, gone, hits: hitsOn(events).map((h) => h.d) };
  };
  const a = thrown([]), b = thrown(['longThrow']), reload = PARTS.ripper.meta.gun.reload;
  near(b.far / a.far, LONG_THROW / RIP_OUT, 0.08, `${b.far.toFixed(1)} m against ${a.far.toFixed(1)} m`);
  assert.ok(b.gone <= sec(reload) + 2, `back after ${b.gone} ticks`);
  assert.deepEqual([thrown([], 'out').hits[0], thrown(['keenReturn'], 'out').hits[0]], [RIP_DMG, RIP_DMG], 'on the way out');
  near(thrown([], 'back').hits[0], RIP_DMG, 1e-6, 'on the way back'); near(thrown(['keenReturn'], 'back').hits[0], RIP_DMG * KEEN_RETURN, 1e-6, 'on the way back, keen');
  assert.match(textOf('ripper', 'keenReturn'), new RegExp(`${Math.round(RIP_DMG * KEEN_RETURN)} damage instead of ${RIP_DMG}`));
});

test('Twin Miniguns: Belt Feed holds a steady 30 a second and never runs dry; Stabiliser halves the spread', () => {
  const { sim, mech, gun } = armed('twinMiniguns', ['beltFed']); let shots = 0;
  drive(sim, mech, BTN.FIRE1, 60, [10, 0], hold(mech));
  shots = drive(sim, mech, BTN.FIRE1, 600, [10, 0], hold(mech)).filter((e) => e.t === 'shot').length;
  near(shots / 10, 30, 1, 'shots a second'); assert.ok(gun.v[2] === 0, 'never reloads');
  assert.match(textOf('twinMiniguns', 'beltFed'), /a steady 30 shots a second, where reloading averages 24/);
  near(width(angles('twinMiniguns', ['stabiliser'], 100)) / width(angles('twinMiniguns', [], 100)), 0.5, 0.02, 'spread');
});

test('Skipping Scrap: three skips off the arena before a piece is spent', () => {
  // In a duct a metre high: off its floor, its ceiling, its floor.
  const duct = { ...range, id: 'duct', solids: [...range.solids, R(0, 18, 10, 19)] };
  const skips = (mods) => {
    const { sim, mech, gun } = armed('scrapCannon', mods, { map: duct });
    const r = gun.launch({ x: 5, y: 19.5, angle: 0, vx: 0, vy: 30 }); let n = 0, left = r.data.skip;
    drive(sim, mech, 0, 120, [10, 0], () => { if (r.data.skip < left) { n++; left = r.data.skip; } });   // (one a tick at most)
    return { n, left: r.data.skip, spent: r.data.spent, gone: r.gone };
  };
  const a = skips([]), b = skips(['skippingScrap']);
  assert.ok(a.n === SCRAP_SKIPS && a.spent === 1 && a.gone, JSON.stringify(a));
  assert.ok(b.left === 0 && b.n === SKIPPING && b.gone, JSON.stringify(b));
  // What it is for: a shot skipped off the floor still hurts where a plain one is spent.
  const skipped = (mods) => {
    const { sim, mech } = armed('scrapCannon', mods, { y: 18.6 }), d = dummyAt(sim, 12, 19.2);
    return total(hitsOn(drive(sim, mech, (i) => (i === 40 ? BTN.FIRE1 : 0), 130, [5, 1.4], () => { for (const e of d.ents) e.body.setTransform({ x: 12, y: 19.2 }, 0); })));
  };
  assert.ok(skipped(['skippingScrap']) > skipped([]) * 1.5, `${skipped(['skippingScrap']).toFixed(1)} against ${skipped([]).toFixed(1)}`);
});

test('Wrecker: three times the damage to a crate instead of two, and no more to a mech', () => {
  const crate = (mods) => {
    const { sim, mech, gun } = armed('scrapCannon', mods, { x: -20 });
    const c = sim.spawn('crate', { x: 0, y: 0 }); c.hp = c.maxHp = 1e6;
    c.body.setGravityScale(0);
    gun.launch({ x: -2, y: 0, angle: 0, vx: 30, vy: 0 });
    drive(sim, mech, 0, 30);
    return 1e6 - c.hp;
  };
  near(crate(['wrecker']) / crate([]), 1.5, 0.01, `${crate(['wrecker']).toFixed(1)} against ${crate([]).toFixed(1)}`);
  const mechHit = (mods) => { const { sim, mech } = armed('scrapCannon', mods); dummyAt(sim, 3); return total(hitsOn(drive(sim, mech, once, 40))); };
  near(mechHit(['wrecker']), mechHit([]), 1e-6, 'a mech');
  // What its extra hit breaks is the shooter's doing.
  const { sim, mech, gun } = armed('scrapCannon', ['wrecker'], { x: -20 });
  const c = sim.spawn('crate', { x: 0, y: 0 }); c.hp = crate([]) * 1.2;
  gun.launch({ x: -2, y: 0, angle: 0, vx: 30, vy: 0 });
  const broke = drive(sim, mech, 0, 30).find((e) => e.t === 'break');
  assert.ok(broke && broke.by === 1 && c.gone);
});

test('Wide Blast: a wider burst for less at its heart, told to the browser as wide as it is', () => {
  const boom = (mods, off, size = 0) => {
    const { sim, mech, gun } = armed('howitzer', mods, { x: -40, size });
    dummyAt(sim, off, 0);
    const shell = gun.launch({ x: 0, y: 0, angle: 0, vx: 0, vy: 0 });
    shell.kind.hit(sim, shell, null, { x: 0, y: 0 });
    const ev = drive(sim, mech, 0, 1);
    return { r: ev.find((e) => e.t === 'boom').r, d: total(hitsOn(ev)) };
  };
  assert.equal(boom([], 3).r, HE_BLAST[0]); assert.equal(boom(['wideBlast'], 3).r, WIDE_BLAST[0]);
  assert.ok(boom([], 5.2).d === 0 && boom(['wideBlast'], 5.2).d > 10, 'reaches where the plain one does not');
  assert.ok(boom(['wideBlast'], 0.8).d < boom([], 0.8).d * 0.9, 'less at its heart');
  const { mech } = armed('howitzer', [], { size: 2 });
  near(boom(['wideBlast'], 3, 2).r, WIDE_BLAST[0] * mech.scale, 0.1, 'grows with the mech');
});

test('Proximity Fuse: bursts as it passes an enemy in the open, at its nearest; not on the owner, the protected, the cloaked or through a wall', () => {
  const pass = (mods, { off = 1.8, setup = null, map = range, pid = 2, x = 15 } = {}) => {
    const { sim, mech } = armed('howitzer', mods, { map });
    const d = dummyAt(sim, x, off, pid);
    setup?.(d, sim);
    const ev = drive(sim, mech, once, 45, [10, 0], () => setup?.(d, sim));
    return { boom: ev.find((e) => e.t === 'boom'), hits: hitsOn(ev) };
  };
  const set = pass(['proximityFuse']);
  assert.ok(set.boom && Math.abs(set.boom.x - 15) < 1, `burst at ${set.boom?.x}`);
  assert.ok(total(set.hits) > 40, `${total(set.hits).toFixed(1)} damage`);
  assert.equal(pass([]).boom, undefined, 'a plain shell flies by');
  assert.equal(pass(['proximityFuse'], { off: FUSE_R + 0.5 + 0.6 }).boom, undefined, 'too wide of it');
  assert.equal(pass(['proximityFuse'], { setup: (d) => { d.invuln = 10; } }).boom, undefined, 'spawn protection');
  assert.equal(pass(['proximityFuse'], { setup: (d) => { d.cloak = { cloaked: () => true }; } }).boom, undefined, 'cloaked');
  assert.ok(pass(['proximityFuse'], { setup: (d) => { d.cloak = { cloaked: () => false }; } }).boom, 'a cloak that is not up is no cover');
  assert.equal(pass(['proximityFuse'], { setup: (d, sim) => { sim.canHurt = () => false; } }).boom, undefined, 'one it may not hurt');
  // A shelf between them.
  const shelf = { ...range, id: 'shelf', solids: [...range.solids, R(13, 1, 17, 1.15)] };
  assert.equal(pass(['proximityFuse'], { map: shelf, off: 1.95 }).boom, undefined, 'through a wall');
  // Dead ahead it strikes the mech as a plain one does.
  near(total(pass(['proximityFuse'], { off: 0 }).hits), total(pass([], { off: 0 }).hits), 0.5, 'a direct hit');
  // Fired past a mech standing behind the gun, and never set off by its own.
  assert.equal(pass(['proximityFuse'], { x: -1.5, off: 0 }).boom, undefined, 'a mech behind the gun');
  const { sim, mech, gun } = armed('howitzer', ['proximityFuse'], { x: 10, y: 1 });
  gun.launch({ x: 0, y: 0, angle: 0, vx: 44, vy: 0 });
  assert.equal(drive(sim, mech, 0, 30).find((e) => e.t === 'boom'), undefined, 'its own mech');
});

test('Extra Bounces and Deep Teeth: more of each', () => {
  // Between two walls, with nothing to hit.
  const hall = { ...range, id: 'hall', solids: [...range.solids, R(6, -40, 7, 20), R(-7, -40, -6, 20)] };
  const bounces = (mods) => {
    const { sim, mech, gun } = armed('buzzsaw', mods, { map: hall, y: -30 });
    // (Weightless here, so that it meets only the walls and never the floor.)
    const r = gun.launch({ x: 0, y: 0, angle: 0, vx: SAW_SPEED, vy: 0 }); let n = 0, was = 1;
    r.body.setGravityScale(0);
    drive(sim, mech, 0, 300, [10, 0], () => { if (r.gone) return; const s = Math.sign(r.body.getLinearVelocity().x); if (s && s !== was) { n++; was = s; } });
    return { n, count: r.data.bounces };
  };
  const a = bounces([]), b = bounces(['extraBounces']);
  assert.equal(a.n, SAW_BOUNCES); assert.equal(b.n, SAW_BOUNCES + MORE_BOUNCES);
  const cuts = (mods) => {
    const { sim, mech, gun } = armed('buzzsaw', mods, { x: -30 });
    const r = gun.launch({ x: 0, y: 0, angle: 0, vx: 0, vy: 0 }); let n = 0;
    for (let i = 0; i < 12 && !r.gone; i++) { const d = dummyAt(sim, 20 + i * 4, -20, 10 + i); sim.tick += 30; r.kind.hit(sim, r, d.core, { x: 0, y: 0 }); n++; }
    assert.ok(mech); return n;
  };
  assert.equal(cuts([]), SAW_HITS); assert.equal(cuts(['deepTeeth']), SAW_HITS + MORE_HITS);
});

test('Long Barrel: hits harder by what its text says and drops less, and never outruns the speed limit', () => {
  for (const id of ['sniper', 'amr']) {
    const shot = (mods) => {
      const { sim, mech } = armed(id, mods); dummyAt(sim, 12);
      return total(hitsOn(drive(sim, mech, once, 30)));
    };
    const a = shot([]), b = shot(['longBarrel']);
    near(b / a, 1 + LONG_BARREL_DMG, 0.015, `${id}: ${b.toFixed(1)} against ${a.toFixed(1)} (x${(b / a).toFixed(3)})`);
    const fly = (mods) => {
      const { sim, mech } = armed(id, mods); let r = null, top = 0, y0 = 0;
      drive(sim, mech, once, 30, [10, 0], (i) => { r ||= rounds(sim)[0]; top = Math.max(top, r.body.getLinearVelocity().length()); if (!i) y0 = r.body.getPosition().y; });
      return { top, x: r.body.getPosition().x, drop: r.body.getPosition().y - y0 };
    };
    const p = fly([]), q = fly(['longBarrel']);
    assert.ok(q.top <= MAX_SPEED + 1e-6, `${q.top} m/s`);
    near(q.x, p.x, 0.5, 'as far in the same time');
    near(q.drop / p.drop, 1 / LONG_BARREL ** 2, 0.03, `${id}: the drop`);
  }
  // With a Suppressor the room it leaves under the limit goes to speed first.
  const { gun } = armed('sniper', ['longBarrel', 'suppressor']);
  assert.ok(gun.gun.speed === MAX_SPEED && gun.gun.heft > 1 && gun.gun.heft < LONG_BARREL);
});

// ---- server and browser --------------------------------------------------------------------------------------------------

test('the server and the shooter\'s prediction agree with the guns\' own mods fitted', () => {
  const builds = [['minigun', ['beltFed', 'incendiary']], ['vulcan', ['beltFed', 'stabiliser']], ['smg', ['tightBarrel']], ['akimbo', ['crossfire', 'ricochet']], ['sawedOff', ['longerBarrels', 'recoilBooster']],
    ['ultraUltraShotgun', ['choke', 'recoilBrace']], ['dragonsBreath', ['wideEmbers', 'hotLoad']], ['napalm', ['highPressure', 'thickFuel']], ['scrapCannon', ['skippingScrap', 'wrecker']],
    ['cannon', ['recoilBrace', 'concussive']], ['howitzer', ['wideBlast', 'proximityFuse']], ['buzzsaw', ['extraBounces', 'deepTeeth']], ['infernoLance', ['thickFuel', 'recoilBrace']],
    ['ripper', ['longThrow', 'keenReturn']], ['twinMiniguns', ['beltFed', 'stabiliser']], ['amr', ['longBarrel', 'recoilBrace']]];
  for (const [id, mods] of builds) {
    const l = lo('hover', id, mods);
    assert.equal(new Set(OFFERS[id].filter((m) => mods.includes(m))).size, mods.length, `${id}: all on offer`);
    const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
    const sm = new Mech(server, 1, l, 0, 0), cm = new Mech(client, 1, l, 0, 0, sm.ids);
    let fired = 0;
    for (let i = 0; i < 300; i++) {
      sm.input = cm.input = { buttons: (i % 90 < 60 ? BTN.FIRE1 : 0) | (i % 130 === 70 ? BTN.RELOAD : 0), aimX: Math.cos(i * 0.01) * 9, aimY: -Math.abs(Math.sin(i * 0.01) * 9) };
      server.step(); client.step();
      fired += server.events.filter((e) => e.t === 'shot').length;
      server.events.length = client.events.length = 0;
      assert.deepEqual(cm.getVars(), sm.getVars(), `${id}: vars differ at tick ${i}`);
      near(cm.x, sm.x, 1e-9, `${id}: pushed the same at tick ${i}`);
      assert.equal(client.ents.size, cm.ents.length, `${id}: the prediction spawned something`);
    }
    assert.ok(fired >= 2, `${id}: fired ${fired} times`);
  }
});
