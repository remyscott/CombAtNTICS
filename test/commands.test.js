// Chat commands (src/game/commands.js) against a real Game with fake sockets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { COMMANDS, lookup } from '../src/game/commands.js';
import { PARTS } from '../shared/parts/index.js';

function join(game, name, { role = 'player', local = false, id = null } = {}) {
  const ws = { readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } };
  const p = game.addClient(ws, { sid: `t:${name}`, id, name, guest: id == null, role, loadout: null, chatBanned: false }, { local });
  p.chat = () => ws.sent.filter((m) => m.t === 'chat');
  p.last = () => p.chat().at(-1);
  p.say = (text) => { p.lastChat = 0; ws.sent.length = 0; game._onChat(p, text); };
  return p;
}

function arena() {
  const game = new Game({ bots: 0 });
  const admin = join(game, 'Root', { role: 'admin', id: 1 });
  const bob = join(game, 'Bob');
  for (let i = 0; i < 60; i++) game.tick();
  assert.ok(admin.mech && bob.mech, 'both spawned');
  return { game, admin, bob };
}

test('the table is well formed', () => {
  for (const c of COMMANDS) {
    assert.equal(typeof c.run, 'function', c.name);
    assert.equal(typeof c.help, 'string', c.name);
    assert.equal(lookup(c.name), c);
    for (const a of c.aliases || []) assert.equal(lookup(a), c);
  }
});

test('unknown commands, bad usage and admin gating answer with an error line', () => {
  const { bob, game } = arena();
  bob.say('/nope');
  assert.equal(bob.last().role, 'error');
  assert.match(bob.last().text, /Unknown command/);
  bob.say('/kick Root');                       // not an admin: looks unknown
  assert.match(bob.last().text, /Unknown command/);
  assert.ok(game.players.has(1));
  bob.say('/whisper');
  assert.equal(bob.last().role, 'error');
  assert.match(bob.last().text, /^Usage: \/whisper/);
});

test('help and the completion list show only what the player may run', () => {
  const { admin, bob } = arena();
  bob.say('/help');
  assert.ok(bob.chat().every((m) => m.role === 'system'));
  assert.ok(!bob.chat().some((m) => /\/kick/.test(m.text)));
  admin.say('/help');
  assert.ok(admin.chat().some((m) => /\/kick/.test(m.text)));
  admin.say('/help tp');
  assert.match(admin.chat()[0].text, /^\/tp <player>/);
  bob.say('/help tp');
  assert.equal(bob.last().role, 'error');

  bob.say('/commands');
  assert.equal(bob.last().role, 'cmds');
  const names = bob.last().list.map((c) => c.name);
  assert.ok(names.includes('whisper') && !names.includes('kick') && !names.includes('commands'));
  admin.say('/commands');
  assert.ok(admin.last().list.some((c) => c.name === 'kick'));
});

test('a local connection is trusted', () => {
  const game = new Game({ bots: 0 });
  const me = join(game, 'Host', { local: true });
  me.say('/bots 3');
  assert.equal(game.botTarget, 4);
  me.say('/bots 99');
  assert.equal(me.last().role, 'error');
});

test('whisper reaches only the two of them; mute stops it', () => {
  const { game, admin, bob } = arena();
  const eve = join(game, 'Eve');
  admin.ws.sent.length = 0; eve.ws.sent.length = 0;
  bob.say('/w root hello   there');
  assert.deepEqual([admin.last().role, admin.last().from, admin.last().text], ['whisper', 'Bob', 'hello there']);
  assert.equal(bob.last().to, 'Root');
  assert.equal(eve.chat().length, 0);
  admin.say('/mute bob');
  bob.say('/w root again');
  assert.equal(bob.last().role, 'error');
  bob.say('plain chat');
  assert.match(bob.last().text, /muted/);
  admin.say('/unmute #' + bob.pid);
  bob.say('/w root again');
  assert.equal(bob.last().role, 'whisper');
});

test('players, info, parts, clear', () => {
  const { admin, bob } = arena();
  bob.say('/players');
  assert.match(bob.last().text, /#1 Root \[admin\]/);
  bob.say('/info root');
  assert.match(bob.chat()[0].text, /admin/);
  assert.match(bob.chat()[1].text, /^Build: /);
  bob.say('/parts');
  assert.equal(bob.chat().length, 4);
  bob.say('/clear');
  assert.equal(bob.last().role, 'clear');
  admin.say('/info nobody');
  assert.equal(admin.last().role, 'error');
});

test('respawn, kill, heal, god', () => {
  const { game, admin, bob } = arena();
  bob.say('/respawn');
  assert.equal(bob.mech, null);
  bob.say('/respawn');
  assert.equal(bob.last().role, 'error');
  // Down means back in the hangar: out until the browser says to drop in again.
  for (let i = 0; i < 400; i++) game.tick();
  assert.equal(bob.mech, null);
  game._onMessage(bob, { t: 'hold', on: false });
  for (let i = 0; i < 400 && !bob.mech; i++) game.tick();
  assert.ok(bob.mech);

  bob.mech.hp = 1; bob.mech.invuln = 0;
  admin.say('/heal bob');
  assert.equal(bob.mech.hp, bob.mech.maxHp);
  admin.say('/god bob');
  assert.ok(bob.mech.invuln > 1e5);
  game.sim.damage(bob.mech.core, 1e6, admin.pid);
  assert.ok(bob.mech, 'survived');
  admin.say('/god bob');
  assert.equal(bob.mech.invuln, 0);
  admin.say('/kill bob');
  assert.equal(bob.mech, null);
});

test('tp moves the whole mech and the sim keeps running', () => {
  const { game, admin, bob } = arena();
  admin.say('/where bob');
  assert.match(admin.last().text, /Bob is at/);
  const b = game.map.bounds, x = Math.round((b.x0 + b.x1) / 2), y = Math.round(b.y0 + 6);
  const offsets = bob.mech.ents.map((e) => [e.body.getPosition().x - bob.mech.x, e.body.getPosition().y - bob.mech.y]);
  admin.say(`/tp bob ${x} ${y}`);
  assert.equal(admin.last().role, 'system', admin.last().text);
  assert.ok(Math.abs(bob.mech.x - x) < 1e-6 && Math.abs(bob.mech.y - y) < 1e-6);
  bob.mech.ents.forEach((e, i) => {
    assert.ok(Math.abs(e.body.getPosition().x - bob.mech.x - offsets[i][0]) < 1e-6);
    assert.ok(Math.abs(e.body.getPosition().y - bob.mech.y - offsets[i][1]) < 1e-6);
  });
  admin.say('/tp @s bob');
  assert.ok(Math.hypot(admin.mech.x - bob.mech.x, admin.mech.y - bob.mech.y) < 3);
  admin.say('/tp bob 99999 0');
  assert.equal(admin.last().role, 'error');
  for (let i = 0; i < 30; i++) game.tick();
});

test('build swaps the mech in place and rejects unknown parts', () => {
  const { game, admin, bob } = arena();
  const bodies = Object.keys(PARTS).filter((id) => PARTS[id].meta.slot === 'body');
  const other = bodies.find((id) => id !== bob.loadout.body) || bodies[0];
  const x = bob.mech.x, y = bob.mech.y, deaths = bob.deaths;
  admin.say(`/build bob ${other}`);
  assert.equal(admin.last().role, 'system', admin.last().text);
  assert.equal(bob.loadout.body, other);
  assert.equal(bob.mech.loadout.body, other);
  assert.equal(bob.deaths, deaths);
  assert.ok(Math.hypot(bob.mech.x - x, bob.mech.y - y) < 1e-6);
  admin.say('/build bob notapart');
  assert.equal(admin.last().role, 'error');
  admin.say('/build bob');
  assert.ok(bob.mech);
  for (let i = 0; i < 30; i++) game.tick();
});

test('kick, role, leave', () => {
  const { game, admin, bob } = arena();
  admin.say('/role bob admin');
  assert.equal(admin.last().role, 'error');     // a guest has no account
  admin.say('/kick bob being loud');
  assert.ok(!game.players.has(bob.pid));
  assert.ok(bob.ws === null);
  admin.say('/leave');
  assert.ok(!game.players.has(admin.pid));
});

test('progression: two points to start, one more per death, a kill scores the victim\'s level over the killer\'s, and level 15 is the last life', async () => {
  const { loadoutCost, START_POINTS, MAX_POINTS } = await import('../shared/parts/index.js');
  const { game, admin, bob } = arena();
  const drop = (p) => { game._onMessage(p, { t: 'hold', on: false }); for (let i = 0; i < 200 && !p.mech; i++) game.tick(); assert.ok(p.mech, 'dropped in'); };
  const kill = (victim, by) => { victim.mech.invuln = 0; game.sim.killMech(victim.mech, by ? by.pid : 0, 'test'); };
  assert.deepEqual([START_POINTS, MAX_POINTS], [2, 15]);
  assert.deepEqual([bob.points, bob.level, loadoutCost(bob.loadout)], [2, 2, 2]);
  // A build that costs more than the pilot has is trimmed to what they have.
  game._onMessage(bob, { t: 'loadout', loadout: { body: 'hoverHO', modules: ['blinkDash'], weapons: ['minigun', 'cannon'], reactor: 'cesium' } });
  assert.ok(loadoutCost(bob.nextLoadout) <= 2 && bob.nextLoadout.weapons[0] !== 'none', JSON.stringify(bob.nextLoadout));
  // Dying: one more point, and out until the pilot drops in again.
  kill(bob, null);
  assert.deepEqual([bob.points, bob.deaths], [3, 1]);
  assert.equal(game._playerList().find((x) => x.pid === bob.pid).points, 3);
  game._onMessage(bob, { t: 'loadout', loadout: { body: 'hover', modules: ['dash'], weapons: ['sword', 'gun'] } });
  drop(bob);
  assert.deepEqual([bob.level, loadoutCost(bob.mech.loadout)], [3, 3]);
  // A kill adds the victim's level divided by the killer's to the killer's score, and buys nothing.
  kill(bob, admin);
  assert.deepEqual([admin.points, admin.score, bob.points, bob.score], [2, 3 / 2, 4, 0]);
  drop(bob);
  // Damage between them counts on both lives; the hit that kills counts too.
  bob.mech.invuln = 0; admin.mech.invuln = 0;
  game.sim.damage(bob.mech.core, 7, admin.pid);
  game.tick();
  bob.ws.sent.length = 0;
  kill(bob, admin);
  assert.deepEqual([admin.points, admin.score, bob.points], [2, 3 / 2 + 4 / 2, 5]);
  // Each death tells the pilot how that life went and where the run stands.
  const down = bob.ws.sent.find((m) => m.t === 'respawn');
  assert.deepEqual([down.life.n, down.life.level, down.life.by.name, down.run.lives, down.run.deaths, down.points], [3, 4, admin.name, MAX_POINTS - START_POINTS + 1, 3, 5]);
  assert.ok(down.life.taken >= 7, JSON.stringify(down.life));
  assert.deepEqual([admin.life.kills, admin.life.score], [2, 3 / 2 + 4 / 2]);
  assert.ok(admin.life.dealt >= 7);
  assert.equal(game._playerList().find((x) => x.pid === admin.pid).score, 3.5);
  // Points stop at the top, and dying in a level 15 mech ends the run: the score goes out and everything starts over.
  admin.points = 14;
  kill(admin, bob);
  assert.deepEqual([admin.points, admin.score, bob.score], [15, 3.5, 2 / 4]);
  drop(admin);
  assert.equal(admin.level, 15);
  admin.ws.sent.length = 0;
  kill(admin, null);
  const over = admin.ws.sent.find((m) => m.t === 'over');
  assert.equal(over.score, 3.5);
  // The run report has every life the run had, the last one at the top level.
  assert.deepEqual([over.levels, over.lives.at(-1).level, over.lives.at(-1).by, over.lives[0].kills], [MAX_POINTS - START_POINTS + 1, 15, null, 2]);
  assert.deepEqual(admin.lives, []);
  assert.deepEqual([admin.points, admin.score, admin.kills, admin.deaths, admin.runs], [2, 0, 0, 0, 1]);
  assert.ok(loadoutCost(admin.loadout) <= 2);
  drop(admin);
  assert.deepEqual([admin.level, loadoutCost(admin.mech.loadout) <= 2], [2, true]);
});

test('/all and the All channel post to the global chat, which every arena hears', async () => {
  const { Lobbies } = await import('../src/game/lobbies.js');
  const { mainLobby } = await import('../src/game/lobby-config.js');
  const { createChat } = await import('../src/chat.js');
  const lobbies = new Lobbies({ main: { ...mainLobby(), bots: 0 }, events: [], enable: [] });
  let t = 0;
  const chat = createChat(null, { now: () => (t += 5000) });
  lobbies.chat = chat;
  chat.onPost((m) => lobbies.sayGlobal(m));
  const game = lobbies.default.game;
  const ann = join(game, 'Ann', { id: 7 });
  ann.say('/all hello everyone');
  assert.equal(chat.since(0).at(-1).text, 'hello everyone');
  const line = ann.last();
  assert.equal(line.role, 'global');
  assert.equal(line.from, 'Ann');
  assert.deepEqual(line.lobby, { id: game.id, name: game.name });
  ann.lastChat = 0; ann.ws.sent.length = 0;
  game._onChat(ann, 'via the channel', true);
  assert.equal(chat.since(0).at(-1).text, 'via the channel');
  assert.equal(lobbies.whereabouts().get('t:Ann').pilot, 'Ann');
  // Muted pilots stay muted on the global chat too.
  ann.user.chatBanned = true;
  ann.say('/all still here?');
  assert.equal(chat.since(0).length, 2);
  lobbies.shutdown();
});

test('/clearchat: admins only; empties every console and the global chat, and says so', async () => {
  const { createChat } = await import('../src/chat.js');
  const { game, admin, bob } = arena();
  bob.say('/clearchat');
  assert.match(bob.last().text, /Unknown command/);

  // On its own, the arena clears itself.
  admin.say('/clearchat');
  for (const p of [admin, bob]) {
    const [clear, line] = p.chat().slice(-2);
    assert.equal(clear.role, 'clear');
    assert.equal(line.role, 'system');
    assert.match(line.text, /cleared by Root/);
  }

  // With the global chat, the history goes too and the arena hears it back (as Lobbies.sayGlobal does).
  let t = 1000;
  const chat = createChat(null, { now: () => (t += 1000) });
  chat.onPost((m) => { if (m.role === 'clear') game.clearChat(m.text); });
  game.globalChat = () => chat;
  chat.post(bob.user, { text: 'old news' });
  bob.ws.sent.length = 0;
  admin.say('/clearchat');
  assert.deepEqual(chat.since(0).map((m) => m.role), ['clear']);
  assert.deepEqual(bob.chat().map((m) => m.role), ['clear', 'system']);
  bob.say('/clearchat');
  assert.deepEqual(chat.since(0).map((m) => m.role), ['clear']);
});
