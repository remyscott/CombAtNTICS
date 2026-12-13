// Page controller: gate -> lobby -> hangar -> game, and the glue between the UI, the GameClient, the scene and sound.
//
//   boot     api.me(): signed in -> lobby, otherwise -> gate
//   gate     guest or account -> lobby (Back, for a guest making an account: to the page they came from)
//   lobby    the lobbies (GET /api/lobbies, ui/lobby.js), events, the boards. Queue on a lobby -> hangar for it: its
//            points, its name in the hangar's top bar, its map to the warm-up
//   hangar   Drop in: new GameClient for the picked lobby (/ws?lobby=), connect(), setLoadout(), wait for 'welcome',
//            then startScene() + HUD. The top bar's Lobby key goes back to the lobby page
//   game     Esc opens the hangar as an overlay (loadout changes go to client.setLoadout and apply on respawn);
//            Leave match goes back to the lobby page. The socket closing shows a dialog with Reconnect / Back to lobby.
//            Every death opens the hangar too, with the points the pilot has now (one more for dying) and a band
//            over it saying how the run is going (ui/debrief.js); closing it drops them back in. Dying at the top
//            level ends the run: the run report shows every life and the rating's move, and the points start over.
//
// The client and the scene (and with them Phaser) are imported only on the first Drop in, so the gate is quick.
// ?mock=1 replaces the GameClient with public/dev/mock-client.js and skips the scene, to work on the HUD alone.
import { api } from './auth-client.js';
import { settings } from './settings.js';
import { sound, playFx } from './sound.js';
import { announcer } from './announcer.js';
import { HULL_LOW } from './ghostbar.js';
import { store, isTyping } from './ui/dom.js';
import { installSkin } from './ui/skin.js';
import { createGate } from './ui/gate.js';
import { createHangar } from './ui/hangar.js';
import { setPreviewStage } from './ui/preview.js';
import { createBoards, createBoardsPopover } from './ui/boards.js';
import { createLobby } from './ui/lobby.js';
import { createHud } from './ui/hud.js';
import { createSettings, showDialog } from './ui/overlays.js';
import { createControls } from './ui/controls.js';
import { createProfile } from './ui/profile.js';
import { lifeStrip, showRunReport } from './ui/debrief.js';
import { rankOf } from '/shared/rank.js';
import { keybinds } from './keybinds.js';
import { createWarm } from './warm.js';
import { perfLog, perfMark } from './perf.js';
import { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, randomLoadout, loadoutCost } from '/shared/parts/index.js';

const LOADOUT_KEY = 'combantics.loadout';
const MOCK = new URLSearchParams(location.search).has('mock');
const CONNECT_TIMEOUT_MS = 10000;
const SERVER_WAIT_MS = 180000;   // how long a dropped match keeps trying to get the server back by itself
const SERVER_POLL_MS = 2000;
const HANGAR_DELAY_MS = 1500;    // how long a pilot watches their wreck before the hangar opens

// The server build this page was loaded from (null if it could not be asked): see waitForServer.
// The same answer names the map the server is running, so the hangar can bake it ahead (warm.js).
// Once a lobby is picked, its map is the one to bake (pickLobby); until then the default lobby's.
const getBuild = () => fetch('/api/build', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.map && !lobby) warm.setMap(j.map); return j?.build ?? null; }, () => null);
let lobby = null;         // the lobby picked on the lobby page (its /api/lobbies summary): Drop in joins it
let build = null;
getBuild().then((b) => { build = b; });
// sw.js shows /updating.html in place of the host's 502 page while a deploy restarts the server.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

installSkin();   // the pages' metal, baked in idle time (css/base.css has the flat fallbacks)
const $ = (id) => document.getElementById(id);
const body = document.body;
const gameEl = $('game'), hudEl = $('hud'), gateEl = $('gate'), lobbyEl = $('lobby'), hangarEl = $('hangar'), layer = $('overlays');
// From the hangar on: the game modules, Phaser (booted behind the hangar), the map and the fitted build's textures.
const warm = createWarm({ parent: gameEl, load: () => loadGame(), enabled: !MOCK });
setPreviewStage(() => warm.stage());   // the hangar's mech is drawn by that game once it is up (ui/preview-stage.js)

let user = null;
let client = null;        // GameClient (or MockClient) while in a match
let scene = null;         // { destroy, setQuality } while in a match
let closeDialog = null;   // the open connection-lost dialog
let saveTimer = 0;
let downTimer = 0;        // the hangar opening after a death
let pulseTimer = 0;       // the low-hull heartbeat
let runOver = null;       // the 'over' of the run that just ended, until the hangar has shown its report
let lastDown = null;      // the latest 'respawn' (the life just lost, the run so far), for the between-lives band
let closeReport = null;   // the open run report

const setState = (s) => { body.dataset.state = s; };
const inGame = () => body.dataset.state === 'game';

// ---- settings ---------------------------------------------------------------------------------------------

const controlsEd = createControls(layer, keybinds);
const settingsPop = createSettings(layer, settings, { onControls: () => controlsEd.open() });
settings.on('quality', (q) => scene?.setQuality(q));
settings.on('showFps', (on) => hud.setShowFps(on));

// ---- profile ----------------------------------------------------------------------------------------------

const profile = createProfile(layer, {
  api,
  getUser: () => user,
  onSignOut: () => signOut(),
  onCreateAccount: () => { if (client) leaveMatch(); showGate({ user }); },
  onDeleted: () => { if (client) teardownMatch(); user = null; showGate({ mode: 'register' }); },
});

// ---- gate -------------------------------------------------------------------------------------------------

const gate = createGate(gateEl, {
  api,
  onUser: (u) => enterLobby(u),
  onBack: () => (gateFrom === 'hangar' ? openHangar() : showLobby()),
});

let gateFrom = 'lobby';   // the page a guest opened the gate from to make an account (its Back goes there)
function showGate(opts) {
  gateFrom = body.dataset.state === 'hangar' ? 'hangar' : 'lobby';
  hangar.hide();
  lobbyPage.hide();
  setState('gate');
  gate.show(opts);
}

// ---- boards: best runs and ranks, opened from the hangar's top bar ----------------------------------------

const boards = createBoardsPopover(layer, {
  getUser: () => user,
  onProfile: (who) => { settingsPop.close(false); profile.open(who); },
});

// ---- lobby: the lobbies, events and the boards, between the gate and the hangar ---------------------------

const lobbyBoards = createBoards({ getUser: () => user, onProfile: (who) => { settingsPop.close(false); profile.open(who); } });
const lobbyPage = createLobby(lobbyEl, {
  getUser: () => user,
  boards: lobbyBoards.el,
  fetchLobbies: () => fetch('/api/lobbies', { cache: 'no-store', credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error(`lobbies ${r.status}`); return r.json(); }),
  // Until one is picked, bake the default lobby's map: the one nearly everyone queues for.
  onLobbies: (data) => { if (!lobby) { const d = data.lobbies.find((l) => l.id === data.default); if (d) warm.setMap(d.map.id); } },
  onQueue: (l) => pickLobby(l),
  onProfile: (who) => { settingsPop.close(false); profile.open(who); },
  onSettings: (anchor) => settingsPop.toggle(anchor),
  onSignOut: () => signOut(),
  onCreateAccount: () => showGate({ user }),
});

// ---- hangar -----------------------------------------------------------------------------------------------

const hangar = createHangar(hangarEl, {
  data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, randomLoadout, loadoutCost },
  onChange: (loadout) => {
    store.set(LOADOUT_KEY, loadout);
    warm.setBuild(loadout);
    if (client) client.setLoadout(loadout);    // in a match: the server applies it on the next respawn
    queueSave(loadout);
  },
  onDrop: (loadout) => dropIn(loadout),
  onResume: () => closeMenu(),
  onLeave: () => leaveMatch(),
  onSignOut: () => signOut(),
  onCreateAccount: () => { if (client) leaveMatch(); showGate({ user }); },
  onSettings: (anchor) => settingsPop.toggle(anchor),
  onControls: () => { settingsPop.close(false); controlsEd.open(); },
  onProfile: (who) => { settingsPop.close(false); boards.close(false); profile.open(who); },
  onBoards: (anchor) => { settingsPop.close(false); boards.toggle(anchor); },
  onLobby: () => showLobby(),
});

// Accounts keep their build on the server; guests and everyone else keep it in this browser (silently).
// The status line only speaks while a save is in flight, then clears itself; failures stay until the next change.
function queueSave(loadout) {
  clearTimeout(saveTimer);
  if (!user || user.guest) { hangar.setSaveStatus(''); return; }
  hangar.setSaveStatus('Saving…');
  saveTimer = setTimeout(async () => {
    try {
      await api.saveLoadout(loadout);
      user.loadout = loadout;
      hangar.setSaveStatus('Saved');
      saveTimer = setTimeout(() => hangar.setSaveStatus(''), 1800);
    } catch (e) {
      hangar.setSaveStatus(e.message || 'Could not save the build.', true);
    }
  }, 700);
}

// The boards (ui/boards.js): fetched whenever the full-page hangar opens, pushed by the server in a match.
function refreshRuns() {
  api.runs().then((r) => { boards.setRuns(r.runs); lobbyBoards.setRuns(r.runs); }, () => { /* keeps the last board it had */ });
  refreshRanks();
}
function refreshRanks() {
  api.ranks().then((r) => { boards.setRanks(r.ranks); lobbyBoards.setRanks(r.ranks); }, () => {});
}
// "Gold II 1840 → 1912 (+72)", or the placement after a first run.
function rankLine(r) {
  if (!r) return '';
  const now = rankOf(r.after), d = r.before == null ? null : Math.round(r.after) - Math.round(r.before);
  if (d == null) return ` You are ranked ${now.name} (${Math.round(r.after)}).`;
  const was = rankOf(r.before);
  const moved = now.index > was.index ? ` Promoted to ${now.name}.` : now.index < was.index ? ` Dropped to ${now.name}.` : '';
  return ` Rating ${Math.round(r.before)} → ${Math.round(r.after)} (${d >= 0 ? '+' : '−'}${Math.abs(d)}), ${now.name}.${moved}`;
}

// The build this pilot keeps: an account's on the server, anyone else's in this browser.
const savedBuild = () => (user && !user.guest && user.loadout) || store.get(LOADOUT_KEY, null) || DEFAULT_LOADOUT;

// Signed in (boot or the gate): the lobby page, with the pilot's build fitted in the hangar behind it.
function enterLobby(u) {
  user = u;
  hangar.setUser(u);
  lobbyPage.setUser(u);
  lobbyBoards.refresh();
  hangar.setLoadout(savedBuild());
  warm.setBuild(savedBuild());
  hangar.setSaveStatus('');
  showLobby();
}

// The lobby page (never during a match: leaving one comes here). The warm-up starts here, so the game is booting
// while the pilot picks a lobby and fits a build.
function showLobby() {
  if (client) teardownMatch();
  gate.hide();
  hangar.hide();
  settingsPop.close(false);
  boards.close(false);
  setState('lobby');
  lobbyPage.show();
  warm.start();
  refreshRuns();
}

// Queue on a lobby: the hangar for it, at its points, and its map to the warm-up.
function pickLobby(l) {
  lobby = l;
  warm.setMap(l.map.id);
  hangar.setLobby(l.name);
  const before = hangar.budget, start = l.rules?.start ?? CATALOG.startPoints;
  hangar.setBudget(start);   // fewer points: the build is stepped down, as at the start of any run
  if (start > before) hangar.setLoadout(savedBuild());   // more (an event): the kept build, as much of it as fits
  openHangar();
}

function openHangar() {
  warm.start();
  gate.hide();
  lobbyPage.hide();
  setState('hangar');
  hangar.show({ mode: 'full' });
  refreshRuns();
}

async function signOut() {
  profile.close();
  if (client) leaveMatch();
  try { await api.logout(); } catch { /* the session is dropped on this side regardless */ }
  user = null;
  showGate({ mode: 'login' });
}

// ---- match ------------------------------------------------------------------------------------------------

const hud = createHud(hudEl, { onMenu: () => openMenu() });
hud.setShowFps(settings.get('showFps'));

let loaded = null;
function loadGame() {
  loaded ??= (MOCK
    ? import('/dev/mock-client.js').then((m) => ({ Client: m.MockClient, startScene: null }))
    : Promise.all([import('./client.js'), import('./scene.js')]).then(([c, s]) => ({ Client: c.GameClient, startScene: s.startScene, scene: s }))
  ).catch((e) => { loaded = null; throw e; });
  return loaded;
}

// Resolves on 'welcome', rejects with the server's reason if the socket closes first.
function joined(c) {
  return new Promise((resolve, reject) => {
    const done = (fn, arg) => { clearTimeout(timer); c.off('welcome', ok); c.off('close', bad); fn(arg); };
    const ok = () => done(resolve);
    const bad = ({ reason } = {}) => done(reject, new Error(reason || 'Could not reach the server.'));
    const timer = setTimeout(() => { c.disconnect(); done(reject, new Error('The server did not answer. Try again.')); }, CONNECT_TIMEOUT_MS);
    c.on('welcome', ok);
    c.on('close', bad);
  });
}

async function dropIn(loadout) {
  sound.unlock();
  sound.play('click');
  const t0 = performance.now();
  perfMark('drop: pressed');
  let mods;
  try { mods = await loadGame(); } catch (e) {
    console.error(e);
    throw new Error('The game files did not load. Reload the page and try again.');
  }
  perfLog('drop: game modules', t0);
  const c = new mods.Client();
  c.lobby = lobby?.id ?? null;   // the picked lobby; none: the server's default one
  wire(c);
  c.connect();
  c.setLoadout(loadout);
  // The game booted behind the hangar (warm.js), its warm-up turned up while the socket connects; null: none.
  const staged = mods.startScene ? warm.forDrop() : Promise.resolve(null);
  try {
    await joined(c);
  } catch (e) {
    warm.calm();
    c.disconnect();
    // A refused socket is often an expired session: send them back through the gate.
    const me = await api.me().then((r) => r.user, () => undefined);
    if (me === null) { user = null; showGate({ mode: 'login' }); }
    lobbyPage.refresh();   // a refusal (full, closed) may mean the list has moved on
    throw e;
  }
  perfLog('drop: welcome', t0);
  const stage = await staged;
  client = c;
  hangar.hide();
  settingsPop.close(false);
  setState('game');
  hud.attach(c);
  if (c.map?.name) hud.say(c.map.name, 'info');
  if (mods.startScene) {
    try {
      scene = mods.startScene(c, gameEl, { quality: settings.get('quality'), stage });
      perfLog('drop: scene started', t0);
    } catch (e) {
      console.error('scene failed to start', e);
      hud.system('The arena could not be drawn on this device. Try Low graphics in Settings, or another browser.');
    }
  }
  releaseFocus();
}

// Whose sound it is decides how it is heard. Your own actions: centred and loud, your gun loudest of all. Other
// players' actions: much quieter, placed left or right, and darker the further off they are. Hits: the one you take
// is the 'hurt' cue (not the world's thud), the ones you deal are the hit marker on top of a thud at the target.
// World events (blasts, wrecks, breaking crates) by distance alone. Returns false for a sound not to play.
const SELF_GAIN = { shot: 1.5 }, SELF_DEFAULT = 1.1;
const OTHER_GAIN = { shot: 0.3, swing: 0.45, thrust: 0.4, burn: 0.4 }, OTHER_DEFAULT = 0.5;
const panOf = (c, ev) => (ev.x != null && c.focus ? Math.max(-0.8, Math.min(0.8, (ev.x - c.focus.x) / 22)) : 0);
function mix(c, ev) {
  const me = c.me?.pid, near = ev.vol ?? 1;
  // A part venting is only worth hearing for your own mech; a suppressed shot (guns.js) by its shooter alone.
  if ((ev.t === 'vent' || (ev.t === 'shot' && ev.quiet)) && ev.pid !== me) return false;
  if (ev.mine || (ev.own && ev.pid === me)) {
    ev.mine = 1; ev.pan = 0; ev.muffle = 0;
    ev.vol = Math.max(near, 0.8) * (SELF_GAIN[ev.t] ?? SELF_DEFAULT);
    return true;
  }
  ev.pan = panOf(c, ev);
  if (ev.t === 'hit') {
    if (ev.pid === me) return false;
    if (ev.by === me) { ev.mine = 1; ev.vol = near * 0.75; ev.muffle = 0; return true; }
    ev.vol = near * 0.4; ev.muffle = (1 - near) * 0.85;
    return true;
  }
  if (ev.t === 'clang' && (ev.pid === me || ev.by === me)) { ev.mine = 1; ev.muffle = 0; return true; }
  // A wreck you made, or your own: heard in full however far off (the kill confirm and death cues go on top).
  if (ev.t === 'kill' && (ev.by === me || ev.pid === me)) { ev.mine = 1; ev.muffle = 0; ev.vol = Math.max(near, 0.75); return true; }
  if (ev.own) { ev.vol = near * (OTHER_GAIN[ev.t] ?? OTHER_DEFAULT); ev.muffle = (1 - near) * 0.85; return true; }
  ev.muffle = (1 - near) * 0.7;
  return true;
}

function wire(c) {
  c.on('fx', (ev) => {
    if (ev.heard) return;   // your own action, heard already the moment you did it (fxNow)
    if (mix(c, ev)) playFx(ev);
  });
  c.on('fxNow', (ev) => { if (mix(c, ev)) playFx(ev); });
  c.on('dealt', ({ amount }) => sound.play('hitmark', { amount }, 1.4));   // it must cut through your own gunfire
  c.on('hurt', ({ amount }) => sound.play('hurt', { amount }));
  c.on('kill', (k) => {
    const me = c.me?.pid;
    if (k.killer && k.killer.pid === me && k.victim && k.victim.pid !== me) sound.play('confirm', { n: k.streak || 1 });
    const called = announcer.kill(k, me);
    if (called) hud.banner(called.text, called.tier, called.mine);
  });
  announcer.prime();
  c.on('death', () => {
    sound.play('death');
    clearTimeout(downTimer);
    downTimer = setTimeout(() => { if (client === c && !c.mech) openHangarDown(); }, HANGAR_DELAY_MS);
  });
  // My points: what the hangar lets a build spend.
  c.on('players', (players) => { const mine = players.get(c.me?.pid); if (mine?.points != null) hangar.setBudget(mine.points); });
  c.on('runs', (runs) => { if (client === c) { boards.setRuns(runs); lobbyBoards.setRuns(runs); refreshRanks(); } });
  c.on('over', (score) => {
    runOver = score;
    if (client !== c) return;
    hud.say('RUN OVER', 'call');
    // My rating moved with the run: the hangar's emblem and the profile follow.
    if (score.rank && user) {
      const was = user.rank;
      user.rank = { rating: score.rank.after, peak: Math.max(score.rank.after, was?.peak ?? 0), runs: (was?.runs ?? 0) + 1 };
      hangar.setUser(user);
      if (score.rank.before != null && rankOf(score.rank.after).index > rankOf(score.rank.before).index) hud.say(`PROMOTED: ${rankOf(score.rank.after).name}`, 'call');
    }
  });
  c.on('down', (msg) => { if (client === c) lastDown = msg; });
  c.on('spawn', () => sound.play('respawn'));
  // Low on hull: a warning as you drop into the red, then a heartbeat that quickens the lower you go.
  clearInterval(pulseTimer);
  let beatAt = 0, wasLow = false;
  pulseTimer = setInterval(() => {
    const hud = c.hud, frac = hud.alive ? (hud.hp || 0) / (hud.maxHp || 1) : 1, low = frac > 0 && frac <= HULL_LOW;
    if (low && !wasLow) sound.play('lowHull');
    wasLow = low;
    const now = performance.now();
    if (low && now - beatAt >= 520 + 480 * (frac / HULL_LOW)) { beatAt = now; sound.play('heartbeat', {}, 0.85); }
  }, 50);
  c.on('close', ({ reason, kicked } = {}) => { if (client === c) kicked ? connectionLost(reason) : waitForServer(); });
}

function teardownMatch() {
  clearTimeout(downTimer); clearInterval(pulseTimer); runOver = null; lastDown = null;
  closeReport?.(); closeReport = null;
  hangar.setBudget(lobby?.rules?.start ?? CATALOG.startPoints);   // a new match is a new run
  closeDialog?.(); closeDialog = null;
  try { scene?.destroy(); } catch (e) { console.error(e); }
  scene = null;
  const c = client;
  client = null;
  c?.disconnect();
  hud.detach();
  for (const el of [...gameEl.children]) if (!warm.owns(el)) el.remove();   // the early-booted game's canvas stays
}

// Out of the match, back to the lobby page (another lobby, an event, the boards; the hangar is one key away).
function leaveMatch() {
  teardownMatch();
  showLobby();
  // Leaving mid-run moves the rating (the server works it out as the socket closes): pick the new one up.
  setTimeout(() => {
    refreshRuns();
    lobbyPage.refresh();
    api.me().then((r) => { if (r.user && user && !client) { user.rank = r.user.rank; user.stats = r.user.stats; hangar.setUser(user); lobbyPage.setUser(user); } }, () => {});
  }, 400);
}

function connectionLost(reason) {
  if (closeDialog) return;
  closeMenu();
  settingsPop.close(false);
  hud.closeChat();
  closeDialog = showDialog(layer, {
    title: 'Disconnected',
    body: reason || 'Lost the connection to the server.',
    actions: [
      { text: 'Back to lobby', onClick: () => leaveMatch() },
      { text: 'Reconnect', hot: true, onClick: () => reconnect() },
    ],
  });
}

// The socket dropped and nobody was kicked: nearly always the server restarting for an update. Wait for it to
// answer again without being asked. A new build means new game files, so the page reloads into them; the same
// build was only a dropped connection, and the match is rejoined.
async function waitForServer() {
  if (closeDialog) return;
  closeMenu();
  settingsPop.close(false);
  hud.closeChat();
  const c = client;
  let waiting = true;
  const close = showDialog(layer, {
    title: 'Updating',
    body: 'An update is deploying. It usually takes less than a minute, and you will be back in automatically.',
    actions: [{ text: 'Back to lobby', onClick: () => leaveMatch() }],
  });
  closeDialog = () => { waiting = false; close(); };
  const still = () => waiting && client === c;
  const until = performance.now() + SERVER_WAIT_MS;
  while (still() && performance.now() < until) {
    await new Promise((r) => setTimeout(r, SERVER_POLL_MS));
    if (!still()) return;
    const now = await getBuild();
    if (!still()) return;
    if (now == null) continue;   // not back yet
    if (build != null && now !== build) { location.reload(); return; }
    return reconnect();
  }
  if (!still()) return;
  closeDialog(); closeDialog = null;
  connectionLost('The server has not come back yet. Try again in a moment.');
}

// The same client reconnects, so the scene and the HUD stay attached to it.
async function reconnect() {
  closeDialog?.(); closeDialog = null;
  const c = client;
  if (!c) return;
  hud.system('Reconnecting…');
  c.connect();
  c.setLoadout(hangar.getLoadout());
  try { await joined(c); hud.system('Reconnected.'); } catch (e) { if (client === c && !closeDialog) connectionLost(e.message); }
}

// ---- in-match menu (the hangar as an overlay) --------------------------------------------------------------

function openMenu() {
  if (!client || hangar.visible) return;
  hud.closeChat();
  hud.setBoard(false);
  client.holdRespawn(true);   // dead with the menu open: stay out until it is closed
  hangar.show({ mode: 'overlay' });
}

// Down: the hangar, with what there is to spend now. Closing it (Drop in, Esc) is what puts the pilot back.
function openHangarDown() {
  if (!client || closeDialog) return;
  hud.closeChat();
  hud.setBoard(false);
  const over = runOver, down = lastDown;
  const pts = down?.points ?? hangar.budget, start = lobby?.rules?.start ?? CATALOG.startPoints, max = lobby?.rules?.max ?? CATALOG.maxPoints, lives = max - start + 1;
  runOver = null;
  const note = over
    ? `Run over: score ${over.score}.${rankLine(over.rank)} A new run starts with ${pts} points.`
    : pts >= max ? `Level ${max}: this is your last life. Make it count.`
    : `You have ${pts} points to build with.`;
  const debrief = lifeStrip({
    next: Math.min(lives, pts - start + 1), lives, level: pts, start, fresh: !!over,
    last: down?.life ?? null, run: down?.run ?? null,
  });
  hangar.show({ mode: 'overlay', down: true, note, debrief });
  if (over) closeReport = showRunReport(layer, over, { name: user?.name, onClose: () => { closeReport = null; hangar.focusDrop?.(); } });
}

function closeMenu() {
  if (!hangar.visible || hangar.mode !== 'overlay') return;
  client?.holdRespawn(false);
  hangar.hide();
  settingsPop.close(false);
  boards.close(false);
  releaseFocus();
}

// Back to the arena: nothing focused, so keys go to the game.
const releaseFocus = () => { if (document.activeElement && document.activeElement !== body) document.activeElement.blur(); };

// Keys the game reads (input.js listens on window) must not steer the mech while the menu is open.
hangarEl.addEventListener('keydown', (e) => { if (inGame()) e.stopPropagation(); });
layer.addEventListener('keydown', (e) => e.stopPropagation());

// Esc is fixed (menu), and so is "/" (console). Chat and scoreboard follow keybinds.js, so whatever key they are bound to has its browser
// default (Tab's focus change, a letter typed) suppressed, and a key bound to neither behaves normally.
addEventListener('keydown', (e) => {
  if (controlsEd.isOpen || profile.isOpen) return; // the editor (or the profile) owns every key while it is open
  if (!inGame() || !client) return;
  const typing = isTyping(e.target);
  const menuOpen = hangar.visible;
  if (e.key === 'Escape') {
    if (typing || closeDialog) return;             // chat cancels itself; the dialog has no Esc
    if (closeReport) { e.preventDefault(); closeReport(); return; }   // the run report closes first, the hangar stays
    if (settingsPop.isOpen) { e.preventDefault(); settingsPop.close(); return; }
    if (boards.isOpen) { e.preventDefault(); boards.close(); return; }
    e.preventDefault();
    if (menuOpen) closeMenu(); else openMenu();
    return;
  }
  if (menuOpen || closeDialog || typing) {
    // Focus left the menu (a click on empty space): keep the keys away from the mech anyway.
    if (menuOpen && !hangarEl.contains(e.target) && !layer.contains(e.target)) e.stopPropagation();
    return;
  }
  // "/" is fixed too: it opens the chat console with a command started. A game button bound to that key keeps it.
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !keybinds.bitsFor(e.code)) {
    e.preventDefault();                            // or the key would also type itself into the box
    e.stopPropagation();
    if (!e.repeat) hud.focusChat('/');
    return;
  }
  uiAction(keybinds.uiActionFor(e.code), e);
}, true);

function uiAction(action, e) {
  if (action === 'chat') {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) hud.focusChat();
  } else if (action === 'scoreboard') {
    e.preventDefault();
    hud.setBoard(true);
  }
}

addEventListener('keyup', (e) => { if (keybinds.uiActionFor(e.code) === 'scoreboard') hud.setBoard(false); }, true);
addEventListener('blur', () => hud.setBoard(false));
// Chat and scoreboard may be bound to a mouse button too (presses on the arena only).
gameEl.addEventListener('mousedown', (e) => {
  if (!inGame() || !client || hangar.visible || closeDialog || controlsEd.isOpen) return;
  const action = keybinds.uiActionFor('Mouse' + e.button);
  if (action) uiAction(action, e);
});
addEventListener('mouseup', (e) => { if (keybinds.uiActionFor('Mouse' + e.button) === 'scoreboard') hud.setBoard(false); });

// ---- boot -------------------------------------------------------------------------------------------------

async function boot() {
  let me = null;
  try { ({ user: me } = await api.me()); } catch { /* server unreachable: the gate reports it on submit */ }
  if (me) enterLobby(me);
  else showGate({ mode: 'login' });
}

boot();
