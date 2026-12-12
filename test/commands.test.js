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
