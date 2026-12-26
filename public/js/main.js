// Page controller: gate -> the site shell (Play, Hangar, Leaderboard) -> game, and the glue between the UI, the
// GameClient, the scene and sound. body[data-state] is 'gate', 'lobby' (a page of the shell), 'hangar' or 'game'.
//
//   boot     api.me(): signed in -> Play, otherwise -> gate
//   gate     guest or account -> Play (a guest making an account, and its Back: the page they came from). No shell
//   shell    ui/shell.js: the sidebar and one page (showPage). Play: the lobbies (GET /api/lobbies, ui/lobby.js);
//            Join on one -> its own tab under Play: the hangar headed by that game (its name, map, who is in it),
//            at its points, its map to the warm-up.
//            Leaderboard: everyone ranked (ui/leaderboard.js). The pilot chip: a profile dialog (ui/profile.js).
//            Settings: a page of its own, with the account in it (ui/overlays.js; in a match, a popover from the
//            HUD's Settings key or the hangar's top bar)
//   hangar   beside the sidebar (narrowed to its icon rail), for the lobby picked last or else the default one: a
//            planner of builds, each a loadout per level (shared/builds.js). Drop in: new GameClient for that lobby
//            (/ws?lobby=), connect(), setLoadout() with the active build's loadout for the lobby's start level, wait
//            for 'welcome', then startScene() + HUD, and the shell goes
//   game     Esc opens the hangar as an overlay (a change to the level being flown goes to client.setLoadout and
//            applies on respawn); Leave match goes back to Play. The socket closing shows a dialog with Reconnect /
//            Back to lobby. Every death opens the hangar too, on the level the pilot flies next (one more point for
//            dying) with that level's loadout of the active build, and one quiet line about the run
//            (ui/debrief.js runLine); closing it drops them back in. Dying at the top level ends the run: the run
//            report shows every life and the rating's move, and the points start over.
// Builds are kept in this browser ('combantics.builds') and, for an account, on the server (PUT /api/builds).
//
// The client and the scene (and with them Phaser) are imported only on the first Drop in, so the gate is quick.
// ?mock=1 replaces the GameClient with public/dev/mock-client.js and skips the scene, to work on the HUD alone.
import { api, onUnauthorized } from './auth-client.js';
import { settings } from './settings.js';
import { sound, playFx } from './sound.js';
import { announcer } from './announcer.js';
import { HULL_LOW } from './ghostbar.js';
import { h, store, isTyping } from './ui/dom.js';
import { createGate } from './ui/gate.js';
import { createHangar } from './ui/hangar.js';
import { setPreviewStage } from './ui/preview.js';
import { createBoardsPopover } from './ui/boards.js';
import { createLeaderboard } from './ui/leaderboard.js';
import { createBuildsPage } from './ui/buildspage.js';
import { createChatPage } from './ui/chatpage.js';
import { createLobby } from './ui/lobby.js';
import { createShell } from './ui/shell.js';
import { showNewChanges, showChangelog } from './ui/changelog.js';
import { createHud } from './ui/hud.js';
import { createSettings, showDialog } from './ui/overlays.js';
import { createControls } from './ui/controls.js';
import { createProfile } from './ui/profile.js';
import { runLine, showRunReport } from './ui/debrief.js';
import { createCosmetics } from './ui/cosmetics.js';
let myEmotes = [], onEmotes = null;   // the emotes the pilot owns, for the HUD's picker (shared/cosmetics.js EMOTES)
import { setLook } from './ui/theme.js';
import { claimable, emotesOf } from '/shared/cosmetics.js';
import { rankOf } from '/shared/rank.js';
import { keybinds } from './keybinds.js';
import { createWarm } from './warm.js';
import { perfLog, perfMark } from './perf.js';
import { perfRec, onPerfSaved } from './perfrec.js';
import { createBench } from './render/bench.js';
import { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, loadoutCost } from '/shared/parts/index.js';
import { cleanBuilds, blankBuilds } from '/shared/builds.js';

const BUILDS_KEY = 'combantics.builds';
const LOADOUT_KEY = 'combantics.loadout';   // before builds: one loadout, read once as a one-build document
const MOCK = new URLSearchParams(location.search).has('mock');
const CONNECT_TIMEOUT_MS = 10000;
const SERVER_WAIT_MS = 180000;   // how long a dropped match keeps trying to get the server back by itself
const SERVER_POLL_MS = 2000;
const HANGAR_DELAY_MS = 1500;    // how long a pilot watches their wreck before the hangar opens
const SPAWN_WAIT_MS = 2500;     // the most a drop-in keeps the hangar up waiting for the mech to spawn

// The server build this page was loaded from (null if it could not be asked): see waitForServer.
// The same answer names the map the server is running, so the hangar can bake it ahead (warm.js).
// Once a lobby is picked, its map is the one to bake (pickLobby); until then the default lobby's.
const getBuild = () => fetch('/api/build', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.map && !lobby) warm.setMap(j.map); return j?.build ?? null; }, () => null);
let lobby = null;         // the lobby picked on the lobby page (its /api/lobbies summary): Drop in joins it
let build = null;
getBuild().then((b) => { build = b; });
// sw.js shows /updating.html in place of the host's 502 page while a deploy restarts the server.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

const $ = (id) => document.getElementById(id);
const body = document.body;
const gameEl = $('game'), hudEl = $('hud'), gateEl = $('gate'), shellEl = $('shell'), hangarEl = $('hangar'), layer = $('overlays');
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
const settingsPop = createSettings(layer, settings, {
  onControls: () => controlsEd.open(),
  // The account lives here: a guest's Create account; an account's password, sign out, delete.
  account: {
    api,
    getUser: () => user,
    onSignOut: () => signOut(),
    onCreateAccount: () => createAccount(),
    onDeleted: () => { profile.close(); if (client) teardownMatch(); user = null; setLook(null); showGate({ mode: 'register' }); },
  },
});
settings.on('quality', (q) => scene?.setQuality(q));
settings.on('showFps', (on) => hud.setShowFps(on));
// The developer's performance recorder (perfrec.js): one report a run, written out as the run ends.
const perfMeta = (c) => ({ lobby: c.lobby || 'default', map: c.map?.name || c.map?.id, sandbox: !!c.rules?.sandbox, build });
settings.on('perfRecord', (on) => { if (on && client && scene) perfRec.begin(perfMeta(client)); else if (!on) perfRec.end('recorder turned off'); });
onPerfSaved((text) => hud.system(text));

// ---- profile ----------------------------------------------------------------------------------------------

const profile = createProfile(layer, { api, getUser: () => user });

// ---- gate -------------------------------------------------------------------------------------------------

const gate = createGate(gateEl, {
  api,
  onUser: (u) => enterLobby(u, gateFrom),
  onBack: () => showPage(gateFrom),
});

let gateFrom = 'play';   // the shell page the gate goes to next: where a guest making an account came from
function showGate(opts, from = 'play') {
  gateFrom = from;
  hangar.hide();
  shell.hide();
  lobbyPage.setActive(false);
  chatPage.setActive(false);   // (both chats poll as the pilot: not from the gate)
  playChat.setActive(false);
  settingsPop.close(false);
  setState('gate');
  gate.show(opts);
}
// A guest's Create account (the sidebar, their profile): the gate, and back to the page they were on.
function createAccount() {
  const from = client ? 'play' : shell.page;
  if (client) leaveMatch();
  showGate({ user }, from);
}

// ---- boards: the Leaderboard page (everyone), and a popover in the in-match hangar's top bar (the top ten) --------

const openProfile = (who) => { settingsPop.close(false); boards.close(false); profile.open(who); };
const boards = createBoardsPopover(layer, { getUser: () => user, onProfile: openProfile });
// Someone's best-run build ({ levels }) copied into this pilot's builds, named for them, and put in use.
function copyPilotBuild(name, plan) {
  if (!plan?.levels || !Object.keys(plan.levels).length) return { ok: false, text: 'No build was kept with that run.' };
  if (hangar.buildsFull) return { ok: false, text: 'Your builds are full: delete one in the Hangar first.' };
  const kept = hangar.copyBuild(plan, `${name}’s build`);
  return kept ? { ok: true, text: `Copied as “${kept}” and put in use. Open the Hangar to fly or change it.` }
    : { ok: false, text: 'Could not copy that build.' };
}
const leaderboard = createLeaderboard({
  api, getUser: () => user, onProfile: openProfile,
  // A row's build: its whole plan comes from the Builds endpoint, one place at a time.
  onCopy: async (row) => {
    const page = await api.topBuilds(1, row.place - 1);
    const hit = page?.ranks?.[0];
    if (!hit || hit.name !== row.name) return { ok: false, text: 'The standings moved: try again.' };
    return copyPilotBuild(hit.name, hit.best?.plan);
  },
});
const buildsPage = createBuildsPage({ api, onProfile: openProfile, onCopy: (row) => copyPilotBuild(row.name, row.best?.plan) });

// ---- the lobbies: the Play page --------------------------------------------------------------------------------

const lobbyPage = createLobby({
  fetchLobbies: () => fetch('/api/lobbies', { cache: 'no-store', credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error(`lobbies ${r.status}`); return r.json(); }),
  onLobbies: (data) => {
    // Until one is picked, bake the default lobby's map: the one nearly everyone queues for.
    // The lobby picked earlier is gone (it closed): the sidebar's Hangar goes back to the default one.
    gotLobbies(data);
    if (!lobby) { const d = defaultLobby(); if (d) warm.setMap(d.map.id); }
  },
  onQueue: (l) => pickLobby(l),
  getUser: () => user,
});
const defaultLobby = () => lobbyPage.data?.lobbies.find((l) => l.id === lobbyPage.data.default) || null;
// A fresh list: the picked lobby's heading in the hangar follows it (who is in it now). The lobby picked earlier is gone
// (it closed): its tab goes, and the sidebar's Hangar goes back to the default one.
function gotLobbies(data) {
  if (!lobby) return;
  const now = data.lobbies.find((l) => l.id === lobby.id);
  if (now) { lobby = now; hangar.setLobby(now); return; }
  if (client) return;
  lobby = null; hangar.setLobby(null); shell.setLobby(null); hangar.setRange(lobbyRange(null));
}
// While the hangar shows (the lobby's tab, the Hangar, the overlay in a match), its heading's list of who is in the game
// is kept fresh; the Play page polls on its own.
const LOBBY_POLL_MS = 5000;
let lobbyPoll = 0;
function pollLobby() {
  clearTimeout(lobbyPoll);
  if (!hangar.visible || lobbyPage.active || document.visibilityState !== 'visible') { lobbyPoll = 0; return; }
  fetch('/api/lobbies', { cache: 'no-store', credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.lobbies) gotLobbies(d); }, () => {})
    .finally(() => { lobbyPoll = hangar.visible ? setTimeout(pollLobby, LOBBY_POLL_MS) : 0; });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && hangar.visible && !lobbyPoll) pollLobby(); });

// ---- the site shell: the sidebar and the pages out of a match (ui/shell.js) ------------------------------------

const shell = createShell(shellEl, {
  getUser: () => user,
  onNav: (id) => showPage(id),
  onProfile: () => openProfile(),
  onCreateAccount: () => createAccount(),
  onNews: () => showChangelog(),
});
// Play: the lobbies, with the global chat docked beside them, so who is around and where shows while picking one.
const playChat = createChatPage({ api, getUser: () => user, getBuilds: () => savedBuilds(), onProfile: (...a) => openProfile(...a),
  onCopy: (name, plan) => copyPilotBuild(name, plan), onJoin: (id) => joinLobbyById(id), docked: true });
shell.addPage('play', { label: 'Play', width: 'full', content: h('div.play-split', h('div.play-lobbies', lobbyPage.el), h('aside.play-chat', { 'aria-label': 'Chat' }, playChat.el)) });
shell.addPage('leaderboard', { label: 'Leaderboard', width: 'full', content: leaderboard.el });
shell.addPage('builds', { label: 'Builds', width: 'page', content: buildsPage.el });
const chatPage = createChatPage({ api, getUser: () => user, getBuilds: () => savedBuilds(), onProfile: openProfile, onCopy: (name, plan) => copyPilotBuild(name, plan), onJoin: (id) => joinLobbyById(id) });
shell.addPage('chat', { label: 'Chat', width: 'full', content: chatPage.el });
shell.addPage('settings', { label: 'Settings', width: 'col', content: settingsPop.page });

// ---- cosmetics: the track, the inventory, the site's theme (ui/cosmetics.js, ui/theme.js) ----------------------
const cosmetics = createCosmetics({
  api,
  getUser: () => user,
  getLoadout: () => hangar.getLoadout(),
  onCreateAccount: () => createAccount(),
  // Every load, claim and equip: the site wears the account colour, and the sidebar counts what is waiting.
  onState: (state) => {
    if (user && state) user.equipped = state.equipped;
    setLook(state ? state.equipped : null, state ? state.mastery : undefined);
    shell.setCount('cosmetics', state ? claimable(state, state.claimed).length : 0);
    myEmotes = state ? emotesOf(new Set(state.owned)) : [];
    onEmotes?.(myEmotes);   // (the HUD is made further down: it takes them then)
  },
});
shell.addPage('cosmetics', { label: 'Cosmetics', width: 'page', content: cosmetics.el });

// ---- hangar -----------------------------------------------------------------------------------------------

// A loadout as it is flown: how the sword answers the mouse is a controls option (keybinds.js), not the build's.
const flown = (loadout) => ({ ...loadout, config: { ...loadout.config, swordAim: keybinds.option('swordMouse') ? 'mouse' : 'off' } });
// A loadout to the server, with the level it is for (a sandbox flies whatever level the hangar has picked).
const sendLoadout = (c, loadout) => c.setLoadout(flown(loadout), hangar.playLevel);
// The option changed mid-match: the server takes it with the loadout, on the next respawn.
let swordMouseSent = keybinds.option('swordMouse');
keybinds.on(() => {
  if (swordMouseSent === keybinds.option('swordMouse')) return;
  swordMouseSent = keybinds.option('swordMouse');
  if (client) sendLoadout(client, hangar.getLoadout());
});

const hangar = createHangar(hangarEl, {
  // Between lives the match chat comes along into the hangar, so the lobby can still talk while builds are picked.
  onShown: (m) => hud.mountChat(m === 'overlay' && client ? hangarEl : null),
  data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, loadoutCost },
  // The loadout flown next changed (an edit, another build, another level reached in the run).
  onChange: (loadout) => {
    warm.setBuild(flown(loadout));
    if (client) sendLoadout(client, loadout);    // in a match: the server applies it on the next respawn (a sandbox: as the menu closes)
  },
  onBuilds: (doc) => {
    store.set(BUILDS_KEY, doc);
    queueSave(doc);
  },
  onDrop: (loadout) => dropIn(loadout),
  onResume: () => closeMenu(),
  onLeave: () => leaveMatch(),
  // The in-match overlay's top bar (before a match these are in the shell's sidebar).
  onSettings: (anchor) => settingsPop.toggle(anchor),
  onControls: () => { settingsPop.close(false); controlsEd.open(); },
  onBoards: (anchor) => { settingsPop.close(false); boards.toggle(anchor); },
});

// Accounts keep their builds on the server; guests and everyone else keep them in this browser (silently).
// The status line only speaks while a save is in flight, then clears itself; failures stay until the next change.
function queueSave(doc) {
  clearTimeout(saveTimer);
  if (!user || user.guest) { hangar.setSaveStatus(''); return; }
  hangar.setSaveStatus('Saving…');
  saveTimer = setTimeout(async () => {
    try {
      const res = await api.saveBuilds(doc);
      if (res?.builds) user.builds = res.builds;
      hangar.setSaveStatus('Saved');
      saveTimer = setTimeout(() => hangar.setSaveStatus(''), 1800);
    } catch (e) {
      hangar.setSaveStatus(e.message || 'Could not save the build.', true);
    }
  }, 700);
}

// The in-match boards (ui/boards.js): fetched when the hangar opens, pushed by the server in a match. The
// Leaderboard page fetches its own, whole, each time it opens.
function refreshRuns() {
  api.runs().then((r) => boards.setRuns(r.runs), () => { /* keeps the last board it had */ });
  refreshRanks();
}
function refreshRanks() {
  api.ranks().then((r) => boards.setRanks(r.ranks), () => {});
}
// "Rating 1840 → 1912 (+72), Turbine I.", or the placement after a first run.
function rankLine(r) {
  if (!r) return '';
  const now = rankOf(r.after), d = r.before == null ? null : Math.round(r.after) - Math.round(r.before);
  if (d == null) return ` You are ranked ${now.name} (${Math.round(r.after)}).`;
  const was = rankOf(r.before);
  const moved = now.index > was.index ? ` Promoted to ${now.name}.` : now.index < was.index ? ` Dropped to ${now.name}.` : '';
  return ` Rating ${Math.round(r.before)} → ${Math.round(r.after)} (${d >= 0 ? '+' : '−'}${Math.abs(d)}), ${now.name}.${moved}`;
}

// The builds this pilot keeps: an account's on the server, then this browser's, then a first build of the default
// loadout. (An old single loadout, on either side, reads as a one-build document.)
const savedBuilds = () => (user && !user.guest && cleanBuilds(user.builds))
  || cleanBuilds(store.get(BUILDS_KEY, null)) || cleanBuilds(store.get(LOADOUT_KEY, null)) || blankBuilds();

// Signed in (boot or the gate): a page of the shell (Play, or where a guest making an account came from), with the
// pilot's builds in the hangar.
function enterLobby(u, page = 'play') {
  user = u;
  setLook(u.guest ? null : u.equipped);
  cosmetics.refresh();   // what is worn, and the rewards waiting to be claimed (the sidebar's count)
  hangar.setUser(u);
  shell.setUser(u);
  boards.boards.refresh();
  leaderboard.markUser();
  hangar.setBuilds(savedBuilds());
  warm.setBuild(hangar.getLoadout());
  hangar.setSaveStatus('');
  showPage(page);
  showNewChanges();   // the changelog entries this browser has not been shown
}

// A page of the shell: 'play', 'leaderboard', or 'hangar' (never during a match: leaving one comes to Play). The
// warm-up starts on the first of them, so the game is booting while the pilot picks a lobby and fits a build.
// /api/lobbies is polled only while Play shows; the leaderboard is fetched each time it opens.
function showPage(id = 'play') {
  if (client) teardownMatch();
  if (id === 'hangar') { navHangar(); return; }
  if (id === 'lobby') { if (lobby) openHangar('lobby'); else showPage('play'); return; }
  gate.hide();
  hangar.hide();
  settingsPop.close(false);
  boards.close(false);
  setState('lobby');
  shell.show(id);
  lobbyPage.setActive(shell.page === 'play');
  cosmetics.setActive(shell.page === 'cosmetics');
  if (shell.page === 'leaderboard') leaderboard.refresh();
  buildsPage.setActive(shell.page === 'builds');
  chatPage.setActive(shell.page === 'chat');
  playChat.setActive(shell.page === 'play');
  if (shell.page === 'builds') buildsPage.refresh();
  if (shell.page === 'settings') settingsPop.renderPage();
  warm.start();
}
const showLobby = () => showPage('play');

// Join on a lobby: its own tab in the sidebar (under Play, its name), which is the hangar headed by that game: its name,
// its map, who is in it. The hangar takes its levels, and the warm-up its map.
const lobbyRange = (l) => ({ start: l?.rules?.start ?? CATALOG.startPoints, max: l?.rules?.max ?? CATALOG.maxPoints, leaveFree: l?.rules?.leaveFree ?? 4, sandbox: !!l?.sandbox });
function useLobby(l) {
  lobby = l;
  warm.setMap(l.map.id);
  hangar.setLobby(l);
  hangar.setRange(lobbyRange(l));   // Drop in flies the active build's loadout for this lobby's start level
}
// Join beside someone in the chat: that lobby's hangar, as its Join key would (refused the same way when it cannot be).
async function joinLobbyById(id) {
  let l = lobbyPage.data?.lobbies.find((x) => x.id === id);
  if (!l) {
    const d = await fetch('/api/lobbies', { cache: 'no-store', credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    l = d?.lobbies?.find((x) => x.id === id);
  }
  if (l && l.state !== 'upcoming' && l.state !== 'full') pickLobby(l);
}
function pickLobby(l) {
  useLobby(l);
  shell.setLobby(l.name);
  openHangar('lobby');
}

// The sidebar's Hangar: for the lobby picked last, or else the default one (as its Join key would).
function navHangar() {
  const d = lobby ? null : defaultLobby();
  if (d && d.state !== 'upcoming' && d.state !== 'full') useLobby(d);
  openHangar();
}

function openHangar(tab = 'hangar') {
  warm.start();
  gate.hide();
  settingsPop.close(false);
  lobbyPage.setActive(false);
  cosmetics.setActive(false);
  setState('hangar');
  shell.show(tab);   // its sidebar narrows to the rail: the hangar needs the width
  hangar.show({ mode: 'full' });
  refreshRuns();
  pollLobby();
}

async function signOut() {
  profile.close();
  if (client) leaveMatch();
  try { await api.logout(); } catch { /* the session is dropped on this side regardless */ }
  user = null;
  setLook(null);
  showGate({ mode: 'login' });
}

// The server no longer knows this page's session (a deploy on a host that keeps no database, a guest's day ran out,
// Sign out everywhere else) while it still shows a pilot: an API call got a 401. /api/me says whether that is so; a
// network failure or a guest refused an account's action is not. Never mid-match: the socket is the pilot's own, and
// leaving the match checks again.
let checkingSession = false;
async function checkSession() {
  if (!user || client || checkingSession) return;
  checkingSession = true;
  const me = await api.me().then((r) => r.user, () => undefined);
  checkingSession = false;
  if (me === null && user && !client) sessionGone();
}
onUnauthorized(checkSession);
// Signed out by the server: the gate, as after Sign out.
function sessionGone() {
  profile.close();
  user = null;
  setLook(null);
  showGate({ mode: 'login' });
}

// ---- match ------------------------------------------------------------------------------------------------

// A pilot's build saved from the scoreboard: kept in this pilot's builds, not put in use mid-match.
function savePilotBuild(name, plan) {
  if (!plan?.levels || !Object.keys(plan.levels).length) return { ok: false, text: 'They have no build to save.' };
  if (hangar.buildsFull) return { ok: false, text: 'Your builds are full: delete one in the Hangar first.' };
  const kept = hangar.keepBuild(plan, `${name}’s build`);
  return kept ? { ok: true, text: `Saved as “${kept}” in your builds.` } : { ok: false, text: 'Could not save that build.' };
}
const hud = createHud(hudEl, { onMenu: () => openMenu(), onSettings: (anchor) => settingsPop.toggle(anchor, { refocus: false }), onSaveBuild: savePilotBuild });
hud.setEmotes(myEmotes);
onEmotes = (ids) => hud.setEmotes(ids);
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
  let dropped = null;   // the socket went before the match was up: { reason }
  c.on('close', (e) => { dropped = e || {}; });
  c.lobby = lobby?.id ?? null;   // the picked lobby; none: the server's default one
  wire(c);
  c.connect();
  sendLoadout(c, loadout);
  // The game booted behind the hangar (warm.js), its warm-up turned up while the socket connects; null: none.
  const staged = mods.startScene ? warm.forDrop() : Promise.resolve(null);
  try {
    await joined(c);
  } catch (e) {
    warm.calm();
    c.disconnect();
    // A refused socket is often an expired session: send them back through the gate.
    const me = await api.me().then((r) => r.user, () => undefined);
    if (me === null) sessionGone();
    throw e;
  }
  perfLog('drop: welcome', t0);
  const stage = await staged;
  if (dropped) { warm.calm(); c.disconnect(); throw new Error(dropped.reason || 'Lost the connection to the server.'); }   // (nobody was listening yet: wire's 'close' is for a match under way)
  client = c;
  shell.hide();
  settingsPop.close(false);
  setState('game');
  hud.attach(c);
  hud.setSandbox(!!c.rules?.sandbox);
  if (c.map?.name) hud.say(c.map.name, 'info');
  c.on('drift', (m) => hud.say('Sector ' + String(m.open).padStart(4, '0') + ' open', 'info'));   // the Drift's bulkhead has moved on
  if (mods.startScene) {
    try {
      // The hangar overlay is opaque and covers the whole window: while it is up, the arena is not drawn.
      scene = mods.startScene(c, gameEl, { quality: settings.get('quality'), stage, covered: () => hangar.visible && hangar.mode === 'overlay', onFrame: (bench ||= createBench({ settings, say: (t) => hud.system(t) })).frame });
      perfRec.begin(perfMeta(c));
      perfLog('drop: scene started', t0);
    } catch (e) {
      console.error('scene failed to start', e);
      hud.system('The arena could not be drawn on this device. Try Low graphics in Settings, or another browser.');
    }
  }
  // The hangar stays up (the arena already drawing under it) until your mech is there, then goes at once, so the
  // cut lands on your mech with no empty arena between.
  if (scene) await spawned(c);
  if (client === c) hangar.hide();
  releaseFocus();
}

// Resolves once the client's own mech is in the world (now, or at its next 'spawn'), or after `ms` regardless.
function spawned(c, ms = SPAWN_WAIT_MS) {
  return new Promise((resolve) => {
    if (c.mech) { resolve(); return; }
    const done = () => { clearTimeout(timer); c.off('spawn', done); c.off('close', done); resolve(); };
    const timer = setTimeout(done, ms);
    c.on('spawn', done);
    c.on('close', done);
  });
}

// Whose sound it is decides how it is heard. Your own actions: centred and loud, your gun loudest of all. Other
// players' actions: much quieter, placed left or right, and darker the further off they are. Hits: the one you take
// is the 'hurt' cue (not the world's thud), the ones you deal are the hit marker on top of a thud at the target.
// World events (blasts, wrecks, breaking crates) by distance alone. Returns false for a sound not to play.
const SELF_GAIN = { shot: 1.5 }, SELF_DEFAULT = 1.1;
const OTHER_GAIN = { shot: 0.3, swing: 0.45, thrust: 0.4, burn: 0.4 }, OTHER_DEFAULT = 0.5;
// Someone else's sounds heard only close by: the share of the hearing radius (client.js HEAR_RADIUS, 45 m) they carry
// over, and how loud they are at their source. A cloak going up or down is a whisper: within about 9 m.
const CLOSE_ONLY = { cloakOn: [0.2, 0.6], cloakOff: [0.2, 0.6] };
const panOf = (c, ev) => (ev.x != null && c.focus ? Math.max(-0.8, Math.min(0.8, (ev.x - c.focus.x) / 22)) : 0);
let bench = null;   // the Ultra graphics gate (render/bench.js), fed each frame of a match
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
    if (ev.by === me) { ev.mine = 1; ev.vol = near * (ev.b ? 0.3 : 0.75); ev.muffle = 0; return true; }   // a beam's burn lands every 100 ms: its sizzle (hitmark) carries it
    ev.vol = near * 0.4; ev.muffle = (1 - near) * 0.85;
    return true;
  }
  if (ev.t === 'clang' && (ev.pid === me || ev.by === me)) { ev.mine = 1; ev.muffle = 0; return true; }
  // A wreck you made, or your own: heard in full however far off (the kill confirm and death cues go on top).
  if (ev.t === 'kill' && (ev.by === me || ev.pid === me)) { ev.mine = 1; ev.muffle = 0; ev.vol = Math.max(near, 0.75); return true; }
  const close = CLOSE_ONLY[ev.t];
  if (close) {
    const k = (near - (1 - close[0])) / close[0];   // 1 at the source, 0 at the edge of its little radius
    if (k <= 0) return false;
    ev.vol = k * close[1]; ev.muffle = (1 - k) * 0.5;
    return true;
  }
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
  c.on('dealt', ({ amount, kind }) => sound.play('hitmark', { amount, kind }, 1.4));   // it must cut through your own gunfire
  c.on('hurt', ({ amount, e }) => sound.play('hurt', { amount, e }));
  c.on('kill', (k) => {
    if (k.stale) return;   // it happened while the tab was hidden: the feed has it (hud.js), nothing is called out now
    const me = c.me?.pid;
    if (k.killer && k.killer.pid === me && k.victim && k.victim.pid !== me) sound.play('confirm', { n: k.streak || 1 });
    const called = announcer.kill(k, me);
    if (called) hud.banner(called.text, called.tier, called.mine);
  });
  announcer.prime();
  c.on('death', ({ stale } = {}) => {
    if (!stale) sound.play('death');
    clearTimeout(downTimer);
    if (hangar.range.sandbox) return;   // the sandbox drops you straight back in: Esc opens the hangar when you want it
    downTimer = setTimeout(() => { if (client === c && !c.mech) openHangarDown(); }, HANGAR_DELAY_MS);
  });
  // My points: what the hangar lets a build spend.
  // My points are the level I fly next: the hangar moves to that level's loadout of the active build (and sends it).
  c.on('players', (players) => { const mine = players.get(c.me?.pid); if (mine?.points != null) hangar.setRunLevel(mine.points); });
  c.on('runs', (runs) => { if (client === c) { boards.setRuns(runs); refreshRanks(); } });
  c.on('over', (score) => {
    runOver = score;
    if (client !== c) return;
    // The run is over: its performance report goes out, and the next run is recorded afresh.
    if (perfRec.on) { perfRec.end('run over'); perfRec.begin(perfMeta(c)); }
    hud.say('RUN OVER', 'call');
    sound.play('runOver');
    // My rating moved with the run: the hangar's emblem and the profile follow.
    if (score.rank && user) {
      const was = user.rank;
      user.rank = { rating: score.rank.after, peak: Math.max(score.rank.after, was?.peak ?? 0), runs: (was?.runs ?? 0) + 1 };
      hangar.setUser(user);
      shell.setUser(user);
      if (score.rank.before != null && rankOf(score.rank.after).index > rankOf(score.rank.before).index) { hud.say(`PROMOTED: ${rankOf(score.rank.after).name}`, 'call'); setTimeout(() => sound.play('promote'), 900); }
    }
  });
  c.on('down', (msg) => { if (client === c) lastDown = msg; });
  c.on('spawn', () => sound.play('respawn'));
  // The action keys follow the mech just spawned: its modules take them in slot order, turned by its build's rotation.
  c.on('spawn', () => { if (client === c) keybinds.fit(c.mech ? c.mech.modules.map((p) => p.meta) : [], hangar.buildName, c.mech?.loadout?.body); });
  // Low on hull: a warning as you drop into the red, then a heartbeat that quickens the lower you go.
  clearInterval(pulseTimer);
  let beatAt = 0, wasLow = false;
  pulseTimer = setInterval(() => {
    const st = c.hud, frac = st.alive ? (st.hp || 0) / (st.maxHp || 1) : 1, low = frac > 0 && frac <= HULL_LOW;
    if (low && !wasLow) sound.play('lowHull');
    wasLow = low;
    const now = performance.now();
    if (low && now - beatAt >= 520 + 480 * (frac / HULL_LOW)) { beatAt = now; sound.play('heartbeat', {}, 0.85); hud.hullBeat(1 - frac / HULL_LOW); }
  }, 50);
  c.on('close', ({ reason, kicked } = {}) => { if (client === c) { perfRec.end(kicked ? 'kicked' : 'disconnected'); kicked ? connectionLost(reason) : waitForServer(); } });
}

function teardownMatch() {
  perfRec.end('left match');
  clearTimeout(downTimer); clearInterval(pulseTimer); runOver = null; lastDown = null;
  closeReport?.(); closeReport = null;
  closeDialog?.(); closeDialog = null;
  try { scene?.destroy(); } catch (e) { console.error(e); }
  scene = null;
  const c = client;
  client = null;
  c?.disconnect();
  hangar.setRunLevel(null);   // a new match is a new run, from the start level
  hangar.newRun();            // tried afresh: the unsaved loadouts keep only the start level
  hud.detach();
  keybinds.fit([]);           // no mech, no action keys
  for (const el of [...gameEl.children]) if (!warm.owns(el)) el.remove();   // the early-booted game's canvas stays
}

// Out of the match, back to Play (another lobby; the hangar and the leaderboard are in the sidebar).
function leaveMatch() {
  teardownMatch();
  showLobby();
  // Leaving mid-run moves the rating (the server works it out as the socket closes): pick the new one up.
  setTimeout(() => {
    refreshRuns();
    if (lobbyPage.active) lobbyPage.refresh();
    api.me().then((r) => { if (r.user === null && user && !client) sessionGone(); else if (r.user && user && !client) { user.rank = r.user.rank; user.stats = r.user.stats; user.xp = r.user.xp; hangar.setUser(user); shell.setUser(user); } }, () => {});
    cosmetics.refresh();   // the run's XP may have reached a reward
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
    body: `An update is deploying. It usually takes less than a minute, and you will be back in automatically.${c?.rules?.sandbox ? '' : ' The restart ends your run, so you will start a new one.'}`,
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
  const start = c.rules?.start, lost = !c.rules?.sandbox && hangar.runLevel > start;   // the server forgets a run with its socket
  c.connect();
  sendLoadout(c, hangar.getLoadout());
  try { await joined(c); hud.system(lost ? `Reconnected. Losing the connection ended your run, so this is a new one from ${start} points.` : 'Reconnected.'); } catch (e) { if (client === c && !closeDialog) connectionLost(e.message); }
}

// ---- in-match menu (the hangar as an overlay) --------------------------------------------------------------

function openMenu() {
  if (!client || hangar.visible) return;
  hud.closeChat();
  hud.setBoard(false, { force: true });
  client.holdRespawn(true);   // dead with the menu open: stay out until it is closed
  hangar.show({ mode: 'overlay' });
  pollLobby();
}

// Down: the hangar, on the level flown next. Closing it (Drop in, Esc) is what puts the pilot back.
function openHangarDown() {
  if (!client || closeDialog) return;
  hud.closeChat();
  hud.setBoard(false, { force: true });
  const over = runOver, down = lastDown;
  const pts = down?.points ?? hangar.runLevel ?? hangar.range.start;
  runOver = null;
  hangar.setRunLevel(pts);   // (the 'players' update usually got there first)
  // The run is over: its own screen, not the hangar. It leads back to the lobby; Run again opens the hangar here.
  if (over) {
    const done = (fn) => (...a) => { closeReport = null; fn(...a); };
    closeReport = showRunReport(layer, over, {
      range: client.rules?.max != null ? client.rules : hangar.range,
      save: hangar.canSaveRun ? () => hangar.saveRun() : null,
      buildsFull: hangar.buildsFull,
      // A reward unlocked: the lobby opens on Cosmetics, where it is claimed.
      onLobby: done(({ rewards } = {}) => { leaveMatch(); if (rewards) showPage('cosmetics'); }),
      onAgain: done(() => {
        if (!client) return;
        hangar.newRun();
        hangar.show({ mode: 'overlay', down: true, note: `Last run: score ${over.score}.${rankLine(over.rank)}`, run: null, fresh: true });
        hangar.focusDrop?.();
      }),
    });
    return;
  }
  // Which life is next, and whether it is the last, is the hangar's run strip (ui/runtrack.js).
  hangar.show({ mode: 'overlay', down: true, run: runLine(down?.run ?? null) });
  pollLobby();
}

// Dead (the between-lives hangar), the hangar stays until the mech respawns and then fades into it as it drops in.
let closing = false;
async function closeMenu() {
  if (closing || !hangar.visible || hangar.mode !== 'overlay') return;
  const c = client, dead = c && !c.mech;
  c?.holdRespawn(false);
  settingsPop.close(false);
  boards.close(false);
  if (dead) {
    closing = true;
    try { await spawned(c); } finally { closing = false; }
    if (client !== c || !hangar.visible || hangar.mode !== 'overlay') return;
  }
  hangar.hide();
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
    if (hud.emotesOpen()) { e.preventDefault(); hud.toggleEmotes(false); return; }   // the emote picker closes first
    if (closeReport) { e.preventDefault(); closeReport(); return; }   // the run report closes first, the hangar stays
    if (settingsPop.isOpen) { e.preventDefault(); settingsPop.close(); return; }
    if (boards.isOpen) { e.preventDefault(); boards.close(); return; }
    e.preventDefault();
    if (menuOpen) closeMenu(); else openMenu();
    return;
  }
  // In the hangar the chat key opens the match chat (it came along: hud.mountChat), unless a key of the hangar's has
  // the focus (Enter is Drop in there).
  if (menuOpen && !typing && !closeDialog && keybinds.uiActionFor(e.code) === 'chat' && !e.target.closest?.('button, a, input, select, textarea, [tabindex]')) {
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) hud.focusChat();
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
    hud.setBoard(true, { fresh: !e.repeat });
  } else if (action === 'emote') {
    // The emote wheel (ui/hud.js, ui/emotewheel.js): every emote the pilot owns, round the mouse.
    e.preventDefault();
    if (!e.repeat) hud.toggleEmotes(undefined, e.code);
  } else if (action === 'cycleActions') {
    // The modules move along the action keys (keybinds.cycle); the HUD's keycaps show where they went.
    e.preventDefault();
    if (!e.repeat && keybinds.cycle()) hud.cueKeys();
  }
}

addEventListener('keyup', (e) => { if (keybinds.uiActionFor(e.code) === 'scoreboard') hud.setBoard(false); }, true);
addEventListener('blur', () => hud.setBoard(false, { force: true }));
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
