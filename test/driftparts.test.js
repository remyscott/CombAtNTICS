// The Drift's parts: ground that is more than a wall (one-way decks, soft ground, bounce caps, grates), liquids, and
// the kinds in shared/driftparts.js (terrain that breaks, loose props, machines) with spawnFeature, which places them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim, LIQUIDS } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import '../shared/parts/index.js';
import { KINDS } from '../shared/kinds.js';
import { BTN, TICK_RATE } from '../shared/constants.js';
import { ignite } from '../shared/parts/weapons/guns.js';
import { kindle, isAlight } from '../shared/props.js';
import { BIOME_MAKERS } from '../shared/biomes/parts.js';
import { spawnFeature, FEATURE_TYPES as ALL_TYPES, PROP_KINDS, CRUMBLE_AFTER } from '../shared/driftparts.js';

const FLOOR = 20;
const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const mapOf = (solids = [], liquids = undefined, floor = {}) => ({
  id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 },
  solids: [rect(-60, FLOOR, 60, FLOOR + 2, floor), ...solids], ...(liquids && { liquids }),
});
const simOf = (solids, liquids, floor) => new Sim({ map: mapOf(solids, liquids, floor) });
const hover = { body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] };
const walker = { ...hover, body: 'walker' }, rover = { ...hover, body: 'rover' };
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const hold = (mech, buttons) => { mech.input = { buttons, aimX: 1, aimY: 0 }; };
const pos = (ent) => ent.body.getPosition();
const round = (sim, x, y, vx, vy) => sim.spawn('bullet', { x, y, vx, vy, angle: Math.atan2(vy, vx), owner: 9 });

// ---- ground ----------------------------------------------------------------------------------------------------

test('a one-way deck lets a thing up through it and holds it when it comes back down', () => {
  const sim = simOf([rect(-5, 14, 5, 14.4, { oneWay: true })]);
  const crate = sim.spawn('crate', { x: 0, y: 18, vy: -22 });
  let top = Infinity;
  run(sim, 4, () => { top = Math.min(top, pos(crate).y); });
  assert.ok(top < 12, `it went up through the deck, to ${top}`);
  assert.ok(Math.abs(pos(crate).y - (14 - 0.78)) < 0.1, `and came to rest on it, at ${pos(crate).y}`);
});

test('a mech lands on a one-way deck, drops through it on down, and rounds fly through it', () => {
  for (const loadout of [walker, rover]) {
    const sim = simOf([rect(-6, 14, 6, 14.4, { oneWay: true })]);
    const mech = new Mech(sim, 1, loadout, 0, 11);
    run(sim, 2);
    assert.ok(mech.y < 14 && mech.y > 12, `${loadout.body} stands on the deck, at ${mech.y}`);
    assert.ok(Math.abs(mech.core.body.getLinearVelocity().y) < 0.5, 'at rest');
    hold(mech, BTN.DOWN);
    run(sim, 0.5);
    assert.ok(mech.y > 14.4, `${loadout.body} dropped through with down held, to ${mech.y}`);
    hold(mech, 0);
    run(sim, 2);
    assert.ok(mech.y > 17 && mech.y < FLOOR, `and stands on the floor under it, at ${mech.y}`);
    // and back up through it from below
    for (const e of mech.ents) e.body.setLinearVelocity({ x: 0, y: -20 });
    run(sim, 3);
    assert.ok(mech.y < 14, `${loadout.body} came up through the deck and landed on it, at ${mech.y}`);
  }
  const sim = simOf([rect(-6, 14, 6, 14.4, { oneWay: true })]);
  const shot = round(sim, 0, 10, 0, 50), up = round(sim, 2, 18, 0, -50);
  let low = -Infinity, high = Infinity;
  run(sim, 0.5, () => { if (!shot.gone) low = Math.max(low, pos(shot).y); if (!up.gone) high = Math.min(high, pos(up).y); });
  assert.ok(low > 14.4, `a round from above flies through the deck (${low})`);
  assert.ok(high < 14, `and so does one from below (${high})`);
});

test('the browser\'s sim treats a one-way deck the same way', () => {
  const at = [true, false].map((authoritative) => {
    const sim = new Sim({ map: mapOf([rect(-6, 14, 6, 14.4, { oneWay: true })]), authoritative });
    const mech = new Mech(sim, 1, walker, 0, 11);
    run(sim, 2);
    hold(mech, BTN.DOWN);
    run(sim, 0.4);
    hold(mech, 0);
    run(sim, 1);
    return [mech.x, mech.y];
  });
  assert.deepEqual(at[0], at[1]);
  assert.ok(at[0][1] > 15);
});

test('soft ground slows what drives over it, by how soft it is', () => {
  const far = (soft, loadout) => {
    const sim = simOf([], undefined, soft ? { soft } : {});
    const mech = new Mech(sim, 1, loadout, 0, 17.5);
    run(sim, 1);
    const x0 = mech.x;
    hold(mech, BTN.RIGHT);
    run(sim, 3);
    return mech.x - x0;
  };
  for (const loadout of [rover, walker]) {
    const hard = far(0, loadout), mud = far(1, loadout), sand = far(0.4, loadout);
    assert.ok(hard > 8, `${loadout.body} goes ${hard} m on hard ground`);
    assert.ok(mud < hard * 0.75, `${loadout.body}: ${mud} m in mud against ${hard} m`);
    assert.ok(sand > mud && sand < hard, `${loadout.body}: sand (${sand}) is between mud (${mud}) and hard ground (${hard})`);
  }
  // a loose thing sliding over it stops short too
  const slide = (soft) => { const sim = simOf([], undefined, soft ? { soft } : {}); const c = sim.spawn('iceBlock', { x: 0, y: FLOOR - 0.71, vx: 10 }); run(sim, 2); return pos(c).x; };
  assert.ok(slide(1) < slide(0) * 0.6);
});

test('a bounce cap throws what lands on it the same height however far it fell', () => {
  for (const [h, bounce] of [[6, 6], [9, true]]) {
    for (const drop of [2, 14]) {
      const sim = simOf([rect(-3, FLOOR - 0.5, 3, FLOOR, { bounce })]);
      const rest = FLOOR - 0.5 - 0.78, crate = sim.spawn('crate', { x: 0, y: rest - drop });
      let top = Infinity, landed = false;
      run(sim, 4, () => { const v = crate.body.getLinearVelocity().y; if (v < -5) landed = true; if (landed) top = Math.min(top, pos(crate).y); });
      const got = rest - top;
      assert.ok(landed && Math.abs(got - h) < h * 0.2, `dropped ${drop} m on a ${h} m cap it rose ${got} m`);
    }
  }
  const sim = simOf([rect(-3, FLOOR - 0.5, 3, FLOOR, { bounce: 9 })]);
  const mech = new Mech(sim, 1, walker, 0, 15);
  let top = Infinity;
  run(sim, 3, () => { top = Math.min(top, mech.y); });
  assert.ok(top < 12.5, `a mech is thrown too, to ${top}`);
});

test('a grate holds bodies up and lets rounds, rays and blasts through', () => {
  const sim = simOf([rect(-6, 14, 6, 14.4, { grate: true })]);
  const crate = sim.spawn('crate', { x: 0, y: 12 });
  const mech = new Mech(sim, 1, walker, 3, 11);
  const shot = round(sim, -3, 10, 0, 50);
  let low = -Infinity;
  run(sim, 2, () => { if (!shot.gone) low = Math.max(low, pos(shot).y); });
  assert.ok(Math.abs(pos(crate).y - (14 - 0.78)) < 0.1, `the crate rests on it (${pos(crate).y})`);
  assert.ok(mech.y < 14, 'so does a mech');
  assert.ok(low > 18, `the round went through, to ${low}`);
  const ray = sim.raycast(-3, 10, -3, 30);
  assert.ok(ray && Math.abs(ray.y - FLOOR) < 0.01, 'a ray ends on the floor under it');
  sim.solidRays = true;
  assert.ok(Math.abs(sim.raycast(-3, 10, -3, 30).y - 14) < 0.02, 'but footing rays stop at it');
  sim.solidRays = false;
  assert.equal(sim.blastCover(0, 18, crate), 1, 'a blast under it reaches what stands on it');
  const wall = simOf([rect(-6, 14, 6, 14.4)]), behind = wall.spawn('crate', { x: 0, y: 12 });
  assert.equal(wall.blastCover(0, 18, behind), 0, '(a plain deck is cover)');
});

test('low friction ground is slippery, for loose things and for mechs', () => {
  const slide = (friction) => { const sim = simOf([], undefined, { friction }); const c = sim.spawn('crate', { x: 0, y: FLOOR - 0.79, vx: 10 }); run(sim, 3); return pos(c).x; };
  assert.ok(slide(0.2) > slide(0.7) * 1.5, `${slide(0.2)} m on ice, ${slide(0.7)} m on rock`);
  // a mech at speed that lets go of the keys coasts further on ice
  const coast = (friction) => {
    const sim = simOf([], undefined, { friction }), mech = new Mech(sim, 1, rover, 0, 17.5);
    run(sim, 1);
    for (const e of mech.ents) e.body.setLinearVelocity({ x: 12, y: 0 });
    const x0 = mech.x;
    hold(mech, BTN.LEFT);
    let far = 0;
    run(sim, 3, () => { far = Math.max(far, mech.x - x0); });
    return far;
  };
  assert.ok(coast(0.2) > coast(0.7) * 1.15, `braking from 12 m/s: ${coast(0.2)} m on ice, ${coast(0.7)} m on rock`);
});

// ---- liquids ---------------------------------------------------------------------------------------------------

const pool = (kind) => [{ x0: -10, y0: 12, x1: 10, y1: FLOOR, kind }];

test('water floats light things, sinks heavy ones and slows both; the browser\'s sim agrees', () => {
  for (const authoritative of [true, false]) {
    const sim = new Sim({ map: mapOf([], pool('water')), authoritative });
    const crate = sim.spawn('crate', { x: -3, y: 17 }), ingot = sim.spawn('ingot', { x: 3, y: 13 });
    const dry = sim.spawn('ingot', { x: 20, y: 13 });
    let fast = 0, dryFast = 0;
    run(sim, 8, () => { fast = Math.max(fast, ingot.body.getLinearVelocity().y); dryFast = Math.max(dryFast, dry.body.getLinearVelocity().y); });
    assert.ok(pos(crate).y > 11.6 && pos(crate).y < 13, `the crate floats at the surface (${pos(crate).y})`);
    assert.ok(pos(ingot).y > 19, `the ingot lies on the bottom (${pos(ingot).y})`);
    assert.ok(fast < dryFast * 0.7, `and sank slower than it falls in air (${fast} against ${dryFast})`);
    assert.equal(crate.hp, crate.maxHp);
  }
});

test('the map may put a new list of liquids in place at any time', () => {
  const sim = simOf([]);
  const crate = sim.spawn('crate', { x: 0, y: FLOOR - 0.8 });
  run(sim, 1);
  sim.map.liquids = pool('water');
  crate.body.setAwake(true);
  run(sim, 5);
  assert.ok(pos(crate).y < 13.2, `it floated up (${pos(crate).y})`);
  sim.map.liquids = [];
  run(sim, 3);
  assert.ok(pos(crate).y > 19, 'and fell when the water went');
});

test('coolant drags harder than water and puts out fires', () => {
  const sink = (kind) => { const sim = simOf([], pool(kind)); const i = sim.spawn('ingot', { x: 0, y: 12.5 }); run(sim, 1); return pos(i).y; };
  assert.ok(sink('coolant') < sink('water') - 0.2);
  const sim = simOf([], pool('coolant'));
  const mech = new Mech(sim, 1, hover, 0, 16), dry = new Mech(sim, 2, hover, 30, 16);
  const crate = sim.spawn('crate', { x: 4, y: 14 });
  ignite(sim, mech, 60, 0); ignite(sim, dry, 60, 0); kindle(sim, crate, 20, 0);
  assert.ok(isAlight(sim, crate));
  run(sim, 1.5);
  const hp = mech.hp;
  run(sim, 2);
  assert.equal(mech.hp, hp, 'the mech in the coolant has stopped burning');
  assert.ok(mech.hp > dry.hp + 10, `and lost less than the one in the open (${mech.hp} against ${dry.hp})`);
  assert.ok(!isAlight(sim, crate) && !crate.gone, 'the crate is out too');
});

test('slag burns a mech for about 12% of its hull a second, sets wood alight and is thick', () => {
  assert.ok(LIQUIDS.slag.drag > LIQUIDS.water.drag * 2);
  const sim = simOf([], pool('slag'));
  const mech = new Mech(sim, 1, hover, 0, 16);
  const crate = sim.spawn('crate', { x: 5, y: 14 }), steel = sim.spawn('crateSteel', { x: -5, y: 14 });
  run(sim, 1);
  assert.ok(isAlight(sim, crate), 'the wooden crate is alight');
  run(sim, 2);
  const lost = (mech.maxHp - mech.hp) / mech.maxHp / 3;
  assert.ok(lost > 0.1 && lost < 0.14, `${(lost * 100).toFixed(1)}% a second`);
  assert.ok(steel.hp < steel.maxHp, 'a steel one melts slowly');
  const events = sim.events.filter((e) => e.t === 'hit' && e.pid === 1);
  assert.ok(events.length && events.every((e) => e.e === 'fire' && e.k === 'energy'));
  run(sim, 8);
  assert.ok(!mech.alive, 'it kills in the end');
  // nothing is decided in the browser's sim
  const ghost = new Sim({ map: mapOf([], pool('slag')), authoritative: false }), g = new Mech(ghost, 1, hover, 0, 16);
  run(ghost, 3);
  assert.equal(g.hp, g.maxHp);
});

test('rot eats a mech for about 4% of its hull a second', () => {
  const sim = simOf([], pool('rot'));
  const mech = new Mech(sim, 1, hover, 0, 16), out = new Mech(sim, 2, hover, 30, 16);
  run(sim, 5);
  const lost = (mech.maxHp - mech.hp) / mech.maxHp / 5;
  assert.ok(lost > 0.032 && lost < 0.048, `${(lost * 100).toFixed(1)}% a second`);
  assert.equal(out.hp, out.maxHp);
});

// ---- kinds -----------------------------------------------------------------------------------------------------

const NEW_KINDS = {
  crumbleBlock: {}, glassPane: {}, shardCluster: {}, lantern: {}, iceBlock: {}, sporePod: {}, sporeCloud: {}, quenchBarrel: {},
  boulder: {}, log: {}, clayPot: {}, cableDrum: {}, sandbag: {}, puffball: {},
  pistonPress: { x: 0, y: 10, h: 3 }, fanDuct: { w: 3, h: 8, dir: 'up' }, gravLift: { w: 3, h: 8 },
  laserGate: { len: 5, dir: 'right', period: 2 }, blastDoor: { x: 0, y: 10, lead: true, door: { h: 1.5, up: 0 } },
  railCar: { x0: 0, x1: 8, y: 10 }, launchPad: { dir: 1 },
};
const METALS = new Set(['steel', 'titanium', 'aluminium', 'tungsten', 'silicone', 'gold', 'plastic', 'glass', 'brass', 'copper', 'dark', 'hazard', 'wood', 'concrete', 'painted', 'galvanised', 'gunmetal', 'enamel', 'anodised', 'chrome', 'heatblue', 'flake', 'dazzle', 'wall',
  'rock', 'basalt', 'brick', 'tile', 'ice', 'crystal', 'fungus', 'sand', 'clay', 'corrugated', 'mesh', 'panel']);

test('every new kind spawns and runs five seconds, alone and in a crowd', () => {
  for (const [name, data] of Object.entries(NEW_KINDS)) {
    assert.ok(KINDS[name], name);
    assert.ok(METALS.has(KINDS[name].finish.metal), `${name} is made of ${KINDS[name].finish.metal}`);
    const sim = simOf([]);
    const ent = sim.spawn(name, { x: 0, y: 10, data: { ...data, ...(data.door && { door: { ...data.door } }) } });
    const mech = new Mech(sim, 1, walker, 0.5, 6);
    sim.spawn('crate', { x: -0.5, y: 4 });
    hold(mech, BTN.RIGHT);
    run(sim, 5);
    assert.ok(ent.gone || Number.isFinite(pos(ent).y), name);
  }
  for (const name of PROP_KINDS) assert.ok(KINDS[name] && KINDS[name].type !== 'kinematic', name);
});

test('a lantern carries its light, an ice block slides, a puffball bounces', () => {
  assert.ok(KINDS.lantern.glow.radius > 4 && KINDS.lantern.type === 'dynamic');
  const sim = simOf([]);
  const ice = sim.spawn('iceBlock', { x: -20, y: FLOOR - 0.71, vx: 8 }), crate = sim.spawn('crate', { x: -40, y: FLOOR - 0.79, vx: 8 });
  const puff = sim.spawn('puffball', { x: 10, y: 14 }), bag = sim.spawn('sandbag', { x: 20, y: 14 });
  let up = 0, bagUp = 0, landed = false;
  run(sim, 3, () => { up = Math.min(up, puff.body.getLinearVelocity().y); bagUp = Math.min(bagUp, bag.body.getLinearVelocity().y); });
  assert.ok(pos(ice).x + 20 > (pos(crate).x + 40) * 3, `ice went ${pos(ice).x + 20} m, a crate ${pos(crate).x + 40} m`);
  assert.ok(up < -8 && bagUp > -1.5, `the puffball came back up at ${-up} m/s, the sandbag at ${-bagUp}`);
});

test('a spore pod leaves a cloud that lingers; a quench barrel puts out the fires round it', () => {
  const sim = simOf([]);
  const pod = sim.spawn('sporePod', { x: 0, y: FLOOR - 0.5 });
  sim.damage(pod, 50);
  run(sim, 0.1);
  assert.ok(pod.gone);
  const cloud = [...sim.ents.values()].find((e) => e.kind.name === 'sporeCloud');
  assert.ok(cloud && sim.events.some((e) => e.t === 'steam' && e.dur >= 4) && sim.events.some((e) => e.t === 'break'));
  run(sim, 4);
  assert.ok(!cloud.gone);
  run(sim, 3);
  assert.ok(cloud.gone, 'and then clears');

  const mech = new Mech(sim, 1, hover, 10, 16), far = new Mech(sim, 2, hover, 40, 16);
  const crate = sim.spawn('crate', { x: 12, y: FLOOR - 0.8 }), barrel = sim.spawn('quenchBarrel', { x: 11, y: FLOOR - 0.62 });
  ignite(sim, mech, 80, 0); ignite(sim, far, 80, 0); kindle(sim, crate, 20, 0);
  run(sim, 0.5);
  sim.damage(barrel, 50);
  run(sim, 0.3);
  const hp = mech.hp, farHp = far.hp;
  run(sim, 1);
  assert.equal(mech.hp, hp, 'the mech beside it is out');
  assert.ok(far.hp < farHp, 'the one far off still burns');
  assert.ok(!isAlight(sim, crate) && !crate.gone);
});

test('a crumble block gives way under a mech that stays on it, and under damage; glass shatters', () => {
  const sim = simOf([]);
  const [block] = spawnFeature(sim, { type: 'crumble', x: 0, y: FLOOR - 0.75 }), [other] = spawnFeature(sim, { type: 'crumble', x: 10, y: FLOOR - 0.75 });
  const [pane] = spawnFeature(sim, { type: 'glass', x: 20, y: FLOOR - 0.75 });
  const crate = sim.spawn('crate', { x: 10, y: FLOOR - 1.5 - 0.8 });
  const mech = new Mech(sim, 1, walker, 0, FLOOR - 3);
  let stood = -1, gone = -1;
  run(sim, 4, (i) => {
    if (stood < 0 && block.data.stood > 0) stood = i;
    if (gone < 0 && block.gone) gone = i;
  });
  assert.ok(stood >= 0 && gone > stood, 'it broke after the mech landed on it');
  assert.ok(Math.abs((gone - stood) / TICK_RATE - CRUMBLE_AFTER) < 0.15, `${(gone - stood) / TICK_RATE} s after`);
  assert.ok(sim.events.some((e) => e.t === 'break' && e.kind === KINDS.crumbleBlock.id));
  assert.ok(mech.y > FLOOR - 2, 'and the mech stands where it was');
  assert.ok(!other.gone, 'a crate does not bring one down');
  assert.ok(Math.abs(pos(crate).y - (FLOOR - 1.5 - 0.78)) < 0.1, 'it holds things up');
  sim.damage(other, 100);
  sim.events.length = 0;
  const shot = round(sim, 15, FLOOR - 0.75, 60, 0);
  run(sim, 0.5);
  assert.ok(other.gone && pane.gone, 'damage breaks one; a single round breaks glass');
  assert.ok(sim.events.some((e) => e.t === 'break' && e.kind === KINDS.glassPane.id));
});

// ---- machines --------------------------------------------------------------------------------------------------

test('a piston press shuts the gap under it on a timer and crushes what is there', () => {
  const sim = simOf([]);
  const [press] = spawnFeature(sim, { type: 'press', x: 0, y: 14, h: 6, period: 4 });
  const foot = () => pos(press).y + 0.75, up = press.data.y + 0.75;
  assert.ok(up > 14 && up < 16.5 && Math.abs(foot() - up) < 0.01, 'it starts drawn up, hung just under the ceiling (pistonpress.test.js has more)');
  const crate = sim.spawn('crate', { x: 0, y: FLOOR - 0.8 }), safe = sim.spawn('crate', { x: 6, y: FLOOR - 0.8 });
  const mech = new Mech(sim, 1, rover, 0.4, 17.5);
  run(sim, 1.7);
  assert.ok(Math.abs(foot() - up) < 0.08 && !crate.gone && mech.hp === mech.maxHp, 'still up at 1.7 s (shivering: it is about to go)');
  let low = 0;
  run(sim, 1, () => { low = Math.max(low, foot()); });
  assert.ok(Math.abs(low - FLOOR) < 0.05, `it came down to the floor (${low})`);
  assert.ok(crate.gone && !safe.gone, 'the crate under it is crushed, the one beside it is not');
  assert.ok(mech.hp < mech.maxHp - 30, `the mech under it took ${mech.maxHp - mech.hp}`);
  run(sim, 1.3);
  assert.ok(Math.abs(foot() - up) < 0.05, 'and it is drawn back up');
});

test('a fan duct lifts what is over it and holds it near the top; a side fan blows along', () => {
  const sim = simOf([]);
  spawnFeature(sim, { type: 'fan', x: 0, y: FLOOR, w: 3, h: 10, dir: 'up' });
  spawnFeature(sim, { type: 'fan', x: 20, y: FLOOR - 1, w: 3, h: 8, dir: 'right' });
  spawnFeature(sim, { type: 'fan', x: -20, y: FLOOR - 1, w: 3, h: 8, dir: 'left' });
  spawnFeature(sim, { type: 'fan', x: 40, y: FLOOR, w: 3, h: 10, dir: 'up' });
  const crate = sim.spawn('crate', { x: 0, y: FLOOR - 0.8 }), out = sim.spawn('crate', { x: 5, y: FLOOR - 0.8 });
  const right = sim.spawn('tire', { x: 21, y: FLOOR - 0.56 }), left = sim.spawn('tire', { x: -21, y: FLOOR - 0.56 });
  const mech = new Mech(sim, 1, walker, 40.5, 14);
  let top = Infinity;
  run(sim, 6, () => { top = Math.min(top, pos(crate).y); });
  assert.ok(pos(crate).y < FLOOR - 5 && top > FLOOR - 16, `the crate rides at ${pos(crate).y} (highest ${top})`);
  assert.ok(mech.y < FLOOR - 5, `and the mech at ${mech.y}`);
  assert.ok(Math.abs(pos(out).y - (FLOOR - 0.78)) < 0.05, 'beside the column nothing stirs');
  assert.ok(pos(right).x > 27 && pos(left).x < -27, `side fans: ${pos(right).x}, ${pos(left).x}`);
});

test('a grav lift floats things up its shaft, and lets a pilot holding down sink', () => {
  const sim = simOf([]);
  spawnFeature(sim, { type: 'gravlift', x: 0, y: FLOOR, w: 3, h: 12 });
  const crate = sim.spawn('crate', { x: 0.6, y: FLOOR - 0.8 });
  run(sim, 1);
  const v = crate.body.getLinearVelocity().y;
  assert.ok(v < -5 && v > -9, `it rises steadily, at ${-v} m/s`);
  run(sim, 3);
  assert.ok(pos(crate).y < FLOOR - 9, `to the top of the shaft (${pos(crate).y})`);
  const mech = new Mech(sim, 1, walker, 0, FLOOR - 8);
  hold(mech, BTN.DOWN);
  run(sim, 2);
  assert.ok(mech.y > FLOOR - 2, `the pilot holding down came down (${mech.y})`);
  hold(mech, 0);
  run(sim, 2);
  assert.ok(mech.y < FLOOR - 8, 'and went up on letting go');
});

test('a laser gate blinks on its timer and burns what stands in the beam', () => {
  const sim = simOf([]);
  const [gate] = spawnFeature(sim, { type: 'laser', x: -3, y: 16, len: 6, dir: 'right', period: 2 });
  const [down] = spawnFeature(sim, { type: 'laser', x: 30, y: 10, len: 9, dir: 'down', period: 2, phase: 1 });
  const mech = new Mech(sim, 1, hover, 0, 16), clear = new Mech(sim, 2, hover, 0, 11);
  const crate = sim.spawn('crate', { x: 30, y: FLOOR - 0.8 });
  const beams = () => [...sim.ents.values()].filter((e) => e.kind.name === 'laserBeam' && !e.gone);
  run(sim, 0.9);
  assert.equal(beams().length, 1, 'one is lit, the other (half a period out of step) dark');
  assert.equal(beams()[0].scale, 6);
  const lost = mech.maxHp - mech.hp;
  assert.ok(lost > 25 && lost < 50, `0.9 s in the beam cost ${lost}`);
  assert.equal(crate.hp, crate.maxHp);
  run(sim, 0.9);
  assert.equal(mech.maxHp - mech.hp, mech.maxHp - mech.hp, 'dark');
  const then = mech.hp;
  assert.ok(crate.hp < crate.maxHp, 'the second gate burns the crate under it while the first is dark');
  assert.equal(beams().length, 1);
  assert.equal(clear.hp, clear.maxHp, 'out of the beam, nothing');
  assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid === 1 && e.b === 1 && e.k === 'energy'));
  assert.ok(then < mech.maxHp && !gate.gone && !down.gone);
  // a sweeping one stays lit and swings
  const [sw] = spawnFeature(sim, { type: 'laser', x: -30, y: 10, len: 5, dir: 'down', period: 2, sweep: 1 });
  let lo = Infinity, hi = -Infinity;
  run(sim, 2.2, () => { const b = sw.data.beam; if (b) { lo = Math.min(lo, b.body.getAngle()); hi = Math.max(hi, b.body.getAngle()); } });
  assert.ok(hi - lo > 0.9 && hi - lo < 1.1, `it swung through ${hi - lo} rad`);
});

test('a blast door blocks the way, then opens, and never shuts on anything', () => {
  const sim = simOf([rect(-1, 10, 1, FLOOR - 3)]);   // the wall over the doorway
  const door = spawnFeature(sim, { type: 'door', x: 0, y: FLOOR, h: 3, period: 6, phase: 2.4 });   // shut for 3.6 s, then open for 2.4
  assert.equal(door.length, 2);
  const mech = new Mech(sim, 1, hover, -5, FLOOR - 1.5);
  hold(mech, BTN.RIGHT);
  run(sim, 3.4);
  assert.ok(mech.x < -0.4, `shut: the mech is held at ${mech.x}`);
  assert.ok(Math.abs(pos(door[0]).y - (FLOOR - 0.75)) < 0.01 && Math.abs(pos(door[1]).y - (FLOOR - 2.25)) < 0.01);
  run(sim, 1.2);
  assert.ok(Math.abs(pos(door[0]).y - (FLOOR - 3.75)) < 0.01, 'open: drawn up by its own height');
  run(sim, 1);
  assert.ok(mech.x > 1, `and the mech is through, at ${mech.x}`);
  // something left in the doorway holds it open
  hold(mech, 0);
  const crate = sim.spawn('crate', { x: 0, y: FLOOR - 0.8 });
  run(sim, 2);
  assert.ok(pos(door[0]).y < FLOOR - 2.2, `it waits over the crate (${pos(door[0]).y})`);
  assert.equal(crate.hp, crate.maxHp);
  sim.despawn(crate);
  run(sim, 1);
  assert.ok(Math.abs(pos(door[0]).y - (FLOOR - 0.75)) < 0.01, 'and shuts once the doorway is clear');
});

test('a rail car shuttles between its stops and carries what stands on it', () => {
  const sim = simOf([]);
  const [car] = spawnFeature(sim, { type: 'railcar', x0: -10, x1: 10, y: FLOOR, period: 8 });
  const crate = sim.spawn('crate', { x: -10, y: FLOOR - 2 });
  run(sim, 1);
  assert.ok(Math.abs(pos(car).x + 10) < 0.01, 'it waits at the first stop');
  run(sim, 3.5);
  assert.ok(Math.abs(pos(car).x - 10) < 0.05, `then stands at the second (${pos(car).x})`);
  assert.ok(Math.abs(pos(crate).x - 10) < 1.5, `with the crate still aboard (${pos(crate).x})`);
  run(sim, 4);
  assert.ok(Math.abs(pos(car).x + 10) < 0.05, 'and is back for the next round');
  assert.ok(Math.abs(pos(car).y - (FLOOR - 0.6)) < 0.01);
});

test('a launch pad throws what lands on it up and forward', () => {
  for (const dir of [1, -1]) {
    const sim = simOf([]);
    spawnFeature(sim, { type: 'pad', x: 0, y: FLOOR, dir });
    const crate = sim.spawn('crate', { x: 0, y: FLOOR - 3 });
    let top = Infinity;
    run(sim, 2, () => { top = Math.min(top, pos(crate).y); });
    assert.ok(top < FLOOR - 8, `thrown up to ${top}`);
    assert.ok(pos(crate).x * dir > 8, `and ${pos(crate).x} m along`);
    const mech = new Mech(sim, 1, walker, 0, FLOOR - 3);
    top = Infinity;
    run(sim, 2, () => { top = Math.min(top, mech.y); });
    assert.ok(top < FLOOR - 8 && mech.x * dir > 5, `a mech goes too (${top}, ${mech.x})`);
  }
});

// ---- spawnFeature ----------------------------------------------------------------------------------------------

// (a biome's own features are tried in test/biomes/)
const FEATURE_TYPES = ALL_TYPES.filter((t) => !BIOME_MAKERS[t]);
const SAMPLES = {
  prop: { kind: 'boulder', x: -30, y: FLOOR }, crumble: { x: -25, y: FLOOR - 0.75 }, glass: { x: -22, y: FLOOR - 0.75 },
  lift: { x: -18, y0: 8, y1: 16 }, spinner: { x: 40, y: 0 }, ball: { x: -8, y: 2, links: 5 }, vent: { x: -4, y: FLOOR, h: 10, phase: 1 },
  press: { x: 0, y: 14, h: 6 }, fan: { x: 5, y: FLOOR, w: 3, h: 8, dir: 'up' }, gravlift: { x: 10, y: FLOOR, w: 3, h: 9 },
  laser: { x: 14, y: 12, len: 5, dir: 'down' }, door: { x: 18, y: FLOOR, h: 4.5 }, railcar: { x0: 24, x1: 32, y: FLOOR },
  pad: { x: 36, y: FLOOR, dir: -1 }, hopper: { x: 44, y: 8 }, incinerator: { x: 50, y: FLOOR, w: 5, h: 3 },
};

test('spawnFeature places every kind of feature, and shrugs at what it does not know', () => {
  assert.deepEqual([...FEATURE_TYPES].sort(), Object.keys(SAMPLES).sort());
  const sim = simOf([]);
  for (const type of FEATURE_TYPES) {
    const made = spawnFeature(sim, { type, ...SAMPLES[type] });
    assert.ok(made.length >= 1 && made.every((e) => sim.ents.get(e.id) === e), type);
  }
  for (const kind of PROP_KINDS) {
    const [ent] = spawnFeature(sim, { type: 'prop', kind, x: -50 + PROP_KINDS.indexOf(kind) * 0.1, y: 5 });
    // it is stood on the floor it was given: its lowest point is just above y
    let low = -Infinity;
    for (const s of ent.kind.shapes) low = Math.max(low, s.t === 'circle' ? s.y + s.r : Math.max(...s.pts.map((p) => p[1])));
    assert.ok(Math.abs(pos(ent).y + low - 5) < 0.05, kind);
    sim.despawn(ent);
  }
  const n = sim.ents.size;
  for (const f of [{ type: 'nonsense', x: 0, y: 0 }, { type: 'prop', kind: 'nonsense', x: 0, y: 0 }, { type: 'prop', kind: 'spinner', x: 0, y: 0 }, { type: 'toString' }, {}, null]) assert.deepEqual(spawnFeature(sim, f), []);
  assert.equal(sim.ents.size, n);
  assert.equal(spawnFeature(sim, { type: 'door', x: -40, y: FLOOR, h: 4.5 }).length, 3, 'a door is a piece for every 1.5 m');
  const mech = new Mech(sim, 1, walker, 20, FLOOR - 3);
  hold(mech, BTN.RIGHT | BTN.JUMP);
  run(sim, 6);
  assert.ok(sim.ents.size > 20);
});

test('a thing somebody has thrown hurts on the thrower\'s account, not its victim\'s', () => {
  const sim = simOf([]), m = new Mech(sim, 2, walker, 0, 17.5);
  run(sim, 1);
  const p = m.core.body.getPosition(), box = sim.spawn('crateSteel', { x: p.x - 6, y: p.y, vx: 34, owner: 1 }), hits = [];
  for (let i = 0; i < 40; i++) { sim.step(); hits.push(...sim.events.filter((e) => e.t === 'hit' && e.pid === 2)); sim.events.length = 0; }
  assert.ok(hits.length && hits[0].by === 1, `${hits.length} hits, by ${hits[0]?.by}`);
  assert.equal(box.owner, 2, 'and is then whose it last touched');
});
