// Warm-up: get the first drop-in ready while the pilot is still in the hangar.
//
// Dropping in used to do everything at once, on the frame the match started: import Phaser and the game modules,
// boot Phaser, compile its GPU programs, bake the whole map (~2 s of procedural textures for the Foundry), then
// bake every prop and mech in view on first sight. Now, from the moment the hangar opens:
//
//   1. the game modules are imported and Phaser is booted hidden behind the hangar (scene.js bootStage), in idle
//      time, after the hangar has painted;
//   2. a BakeQueue (render/store.js) is filled, highest priority first: the map's backdrop plates and terrain
//      tiles; the textures of the build fitted now (again whenever it changes, debounced: setBuild); the map's
//      props, every projectile, and the wrecks of the fitted build;
//   3. the queue is drained a few milliseconds per idle callback (never a long task: every bake is resumable);
//   4. once it is empty, one frame of everything the arena draws is drawn unseen to compile the GPU programs and
//      upload the atlases; later bakes upload a page per idle callback.
//
// Everything baked lives in the game's MetalStore for the whole session, so leaving and re-entering a match bakes
// nothing again. Dropping in before the warm-up is done still works: forDrop() turns the slices up while the
// socket connects, the arena finishes whatever terrain is left synchronously as it builds the map, and anything
// else is baked on first sight with a stand-in (scene.js lookSprite).
//
// API (main.js):
//   createWarm({ parent, load, enabled }) -> warm
//     parent   the element the game's canvas goes in (#game)
//     load     () => Promise of the game modules ({ Client, startScene, scene }); main.js loadGame
//   warm.start()          on hangar entry; idempotent
//   warm.setMap(id)       the map the server is running (from /api/build); defaults to shared/maps.js DEFAULT_MAP
//   warm.setBuild(lo)     the loadout fitted now; re-warmed after BUILD_DEBOUNCE_MS without changes
//   warm.forDrop()        Promise of the stage (or null: no early game, start one as before), boosting the warm-up
//   warm.calm()           the drop-in failed: back to idle-time slices
//   warm.stage()          Promise of the stage once booted (null if it could not be): see scene.js bootStage for
//                         what it holds (game, scene, metal, store, queue, awake, warmShaders)
//   warm.owns(el)         true for the stage's canvas (it stays in #game between matches)
import { settings } from './settings.js';
import { perfLog, perfMark } from './perf.js';

const SLICE_MS = 6;              // most work per idle callback in the hangar
const BOOST_MS = 24;             // per task while dropping in (the hangar is going away anyway)
const BUILD_DEBOUNCE_MS = 400;
const STAGE_TIMEOUT_MS = 15000;  // a boot that has not finished by then is given up (drop-in makes its own game)
const DROP_WAIT_MS = 8000;       // the most a drop-in waits for a booting stage
const LANE = { map: 1, build: 2, later: 3 };
const EMPTY_MAP = { solids: [], bounds: { x0: -50, y0: -50, x1: 50, y1: 50, killY: 1e9 } };

const idle = (fn, timeout) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout }) : setTimeout(() => fn(null), 40));
const timeout = (p, ms, what) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(what + ' timed out')), ms))]);

export function createWarm({ parent, load, enabled = true }) {
  let stagePromise = null, stage = null, failed = false;
  let m = null;                        // modules
  let mapId = null, mapQueued = null;
  let build = null, buildTimer = 0;
  let gen = 0, scheduled = false, boosting = false, shadersWarm = false, t0 = 0;
  let hurry = null;                    // ends the boot's current wait for an idle moment (a drop-in is waiting)
  const nextIdle = (ms) => (boosting ? Promise.resolve() : new Promise((r) => { hurry = r; idle(r, ms); }));

  async function boot() {
    t0 = performance.now();
    perfMark('warm: start');
    await nextIdle(1500);              // let the hangar paint first
    let t = performance.now();
    const game = await load();
    const [maps, terrain, backdrop, sim, mech, kinds, wrecks, looks, scour] = await Promise.all([
      import('/shared/maps.js'), import('./render/terrain.js'), import('./render/backdrop.js'),
      import('/shared/sim/sim.js'), import('/shared/sim/mech.js'), import('/shared/kinds.js'), import('/shared/wrecks.js'), import('/shared/driftlooks.js'), import('./render/scourfx.js'),
    ]);
    m = { ...game.scene, maps, terrain, backdrop, looks, scour, Sim: sim.Sim, Mech: mech.Mech, KINDS: kinds.KINDS, KIND_LIST: kinds.KIND_LIST, WRECK_SUFFIX: wrecks.WRECK_SUFFIX };
    perfLog('warm: modules imported', t);
    await nextIdle(1500);
    t = performance.now();
    const booting = m.bootStage(parent, { quality: settings.get('quality') });
    let s;
    try { s = await timeout(booting, STAGE_TIMEOUT_MS, 'stage boot'); } catch (e) {
      booting.then((late) => late.game.destroy(true), () => {});   // if it ever does finish, it is not wanted
      throw e;
    }
    perfLog('warm: stage booted', t);
    if (failed) { s.game.destroy(true); return null; }   // given up on meanwhile
    stage = s;
    stage.onLeave = () => calm();       // a match ended: back to idle-time work
    queueMap();
    if (build) queueBuild(build);
    queueLater();
    kick();
    return stage;
  }

  function start() {
    if (!enabled || stagePromise) return stagePromise;
    stagePromise = boot().catch((e) => {
      failed = true;
      console.warn('warm-up: the game could not be booted early; it will start on drop-in instead', e);
      return null;
    });
    return stagePromise;
  }

  // ---- what to bake ---------------------------------------------------------------------------------------

  function currentMap() {
    const { MAPS, DEFAULT_MAP } = m.maps;
    return MAPS[mapId] ? mapId : DEFAULT_MAP;
  }

  // The backdrop's plates and every terrain tile, trim and whole-baked solid of the map, in the order the arena
  // would bake them; a step function per terrain layer, so even listing them is spread out.
  function queueMap() {
    const id = currentMap();
    if (mapQueued === id) return;
    mapQueued = id;
    const map = m.maps.MAPS[id], store = stage.store, q = stage.queue;
    const p = m.backdrop.backdropPlates({}, store.texPPM);
    // Not reached before the drop-in? The arena has built the map by then (baking what was missing), so these
    // would only walk its geometry again, inside a match frame.
    q.add([...p.walls, ...p.cols, ...p.beams, p.cross, ...p.lamps].map((pl) => () => (stage.inMatch ? null : store.frameJob(pl.key, pl.make, pl.opts))), LANE.map);
    for (const c of m.terrainCalls(map)) q.add(() => (stage.inMatch ? null : m.terrain.terrainJobs(store, c.polys, c.finish, c.opts)), LANE.map);
    // The Drift: the far wall of every biome its window opens on (render/backdrop.js SETS), then every grade of
    // every finish those biomes have (the walk above bakes only the grades this window happens to show; the arena
    // lays each square with whichever its own noise picks). Biomes further along are baked by the arena as they
    // near (render/driftfx.js).
    if (map.drift) {
      const seen = new Set();
      for (let k = map.drift.k0; k < map.drift.k0 + 15; k++) seen.add(map.drift.strip.biomeAt(k).id);
      for (const id of seen) {
        const look = m.looks.driftLook(id), set = m.backdrop.backdropSetPlates(look.backdrop, {});
        if (set) q.add([...set.walls, ...set.cols, ...set.beams, set.cross, ...set.feats, ...set.sky].filter(Boolean).map((pl) => () => (stage.inMatch ? null : store.frameJob(pl.key, pl.make, pl.opts))), LANE.map);
        q.add(() => (stage.inMatch ? null : m.looks.lookFinishes(look).flatMap(([where, f]) => m.terrain.finishJobs(store, { ...m.TERRAIN_FINISH, ...f }, ['cells.scaffold', 'post', 'hang'].includes(where) ? { trim: false, cell: 2 } : {}))), LANE.later);
      }
    }
    if (map.drift) q.add(() => (stage.inMatch ? null : m.scour.scourJobs(store, m.TERRAIN_FINISH)), LANE.map);   // the machine behind it
    q.add(() => { perfLog(`warm: map "${id}" baked`, t0); }, LANE.map);
  }

  const jobsFor = (looks) => looks.flatMap((l) => (l.mirror ? [l, l.mirror] : [l])).map((l) => stage.store.textureJob(l.key, l.shapes, l.finish));

  // A loadout's looks: the real mech built in a throwaway sim (as the hangar preview does), each entity's kind in
  // its material, the core ballast; its wrecks go to the back of the queue.
  function buildLooks(loadout) {
    let mech;
    try { mech = new m.Mech(new m.Sim({ map: EMPTY_MAP, authoritative: false }), 1, loadout, 0, 0); } catch { return { looks: [], wrecks: [] }; }
    const looks = [], wrecks = [], seen = new Set();
    for (const e of mech.ents) {
      const k = e.kind.name + '|' + (e.mat || '');
      if (seen.has(k)) continue;
      seen.add(k);
      looks.push(m.viewLook(e.kind, e.mat));
      const wk = m.KINDS[e.kind.name + m.WRECK_SUFFIX];
      if (wk) wrecks.push(m.viewLook(wk, e.mat));
    }
    const ballast = m.ballastLook(loadout);
    if (ballast) looks.push(ballast);
    return { looks, wrecks };
  }

  function queueBuild(loadout) {
    stage.queue.add(() => {
      const { looks, wrecks } = buildLooks(loadout);
      stage.queue.add(() => jobsFor(wrecks), LANE.later);
      return jobsFor(looks);
    }, LANE.build);
    stage.queue.add(() => { perfLog('warm: build baked', t0); }, LANE.build);
  }

  // What everybody sees at once on joining: the map's props (placed by populate in a throwaway sim, as the server
  // places them), and every kind of projectile.
  function queueLater() {
    const q = stage.queue;
    q.add(() => {
      if (stage.inMatch) return null;    // in a match the props are in view already, baked as they were seen
      const map = m.maps.MAPS[currentMap()];
      const looks = new Map();
      try {
        const sim = new m.Sim({ map: { ...map, solids: [] }, authoritative: false });
        map.populate?.(sim);
        for (const e of sim.ents.values()) { const l = m.viewLook(e.kind, e.mat); looks.set(l.key, l); }
      } catch (e) { console.warn('warm-up: could not place the map props', e); }
      return jobsFor([...looks.values()]);
    }, LANE.later);
    q.add(() => jobsFor(m.KIND_LIST.filter((k) => k.cat === 'proj' && k.name !== 'spark').map((k) => m.viewLook(k, null))), LANE.later);
    q.add(() => { perfLog('warm: props and projectiles baked', t0); }, LANE.later);
  }

  // ---- when to bake ---------------------------------------------------------------------------------------

  function kick() {
    if (!stage || scheduled || stage.inMatch) return;
    scheduled = true;
    const g = gen;
    if (boosting) setTimeout(() => tick(g, null), 0);
    else idle((dl) => tick(g, dl), 1000);
  }

  function tick(g, deadline) {
    if (g !== gen) return;               // superseded by a reschedule (forDrop)
    scheduled = false;
    if (!stage || stage.inMatch) return; // the arena drains the queue itself, a few ms a frame
    const q = stage.queue;
    if (q.size) {
      const left = deadline && !deadline.didTimeout ? deadline.timeRemaining() : SLICE_MS;
      q.pump(boosting ? BOOST_MS : Math.max(2, Math.min(SLICE_MS, left)));
      if (!q.size) perfLog('warm: queue empty', t0);
    } else if (boosting) {
      boosting = false;
    } else if (!shadersWarm) {
      shadersWarm = true;
      stage.warmShaders().then(() => kick());
      return;
    } else if (stage.store.dirty) {
      const t = performance.now();
      stage.store.flushOne();
      perfLog('warm: atlas page uploaded', t);
    } else return;                       // nothing left: wait for new work
    kick();
  }

  // Back to idle-time slices (a drop-in that failed, a match that ended).
  function calm() {
    boosting = false;
    gen++; scheduled = false;
    kick();
  }

  settings.on('quality', (q) => {
    if (!stage) return;
    stage.metal.setQuality(q);
    shadersWarm = false;
    kick();
  });

  return {
    start,
    calm,
    stage: () => stagePromise || Promise.resolve(null),
    owns: (el) => !!stage && el === stage.game.canvas,

    setMap(id) {
      if (!id || id === mapId) return;
      mapId = id;
      if (stage) { queueMap(); kick(); }
    },

    setBuild(loadout) {
      if (!enabled || !loadout) return;
      build = loadout;
      clearTimeout(buildTimer);
      buildTimer = setTimeout(() => { if (stage) { queueBuild(build); kick(); } }, BUILD_DEBOUNCE_MS);
    },

    // Dropping in: work flat out (the hangar is about to go) and hand over the stage once it is booted.
    async forDrop() {
      if (!enabled || failed) return null;
      start();
      boosting = true;
      hurry?.();
      gen++; scheduled = false;
      kick();
      let s = null;
      try { s = await timeout(stagePromise, DROP_WAIT_MS, 'stage boot'); } catch (e) {
        failed = true;                     // too slow: the match makes its own game; drop the stage when it comes
        console.warn('warm-up:', e.message);
      }
      if (s) { gen++; scheduled = false; kick(); }
      return s;
    },
  };
}
