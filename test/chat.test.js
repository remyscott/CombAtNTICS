import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createChat, buildLine } from '../src/chat.js';
import { DEFAULT_LOADOUT, START_POINTS } from '../shared/parts/index.js';

const pilot = { sid: 'u:1', name: 'Ace', role: 'player', guest: false };

test('"// build <name>" lines are read', () => {
  assert.equal(buildLine('// build Rusher'), 'Rusher');
  assert.equal(buildLine('//build  Two words '), 'Two words');
  assert.equal(buildLine('build Rusher'), null);
});

for (const [label, db] of [['memory', null], ['sqlite', openDb(':memory:')]]) {
  test(`chat keeps messages and the builds they carry (${label})`, () => {
    let t = 1000;
    const chat = createChat(db, { now: () => (t += 1000) });
    chat.post(pilot, { text: 'hello' });
    const m = chat.post(pilot, { text: 'mine:\n// build Rusher', builds: { 1: { name: 'Rusher', plan: { levels: { [START_POINTS]: DEFAULT_LOADOUT } } }, 0: { name: 'x', plan: { levels: { 2: DEFAULT_LOADOUT } } } } });
    assert.deepEqual(Object.keys(m.builds), ['1']);
    assert.equal(m.builds[1].name, 'Rusher');
    const all = chat.since(0);
    assert.equal(all.length, 2);
    assert.equal(chat.since(all[0].id).length, 1);
    assert.equal(chat.since(0)[1].builds[1].name, 'Rusher');
    assert.throws(() => chat.post(pilot, { text: '   ' }), /Write a message/);
  });
}

test('chat slows down a flood', () => {
  const chat = createChat(null, { now: () => 5000 });
  chat.post(pilot, { text: 'a' });
  assert.throws(() => chat.post(pilot, { text: 'b' }), /Slow down/);
});

test('presence: who polled lately, and who is in an arena (people in arenas first)', () => {
  let t = 1000;
  const chat = createChat(null, { now: () => t });
  chat.touch(pilot);
  chat.touch({ sid: 'g:2', name: 'Guesty', guest: true });
  const where = new Map([['u:3', { id: 'main', name: 'Scrapyard', pilot: 'Zed', guest: false }]]);
  const on = chat.online(where);
  assert.equal(on.count, 3);
  assert.equal(on.playing, 1);
  assert.deepEqual(on.people.map((p) => p.name), ['Zed', 'Ace', 'Guesty']);
  assert.deepEqual(on.people[0].lobby, { id: 'main', name: 'Scrapyard' });
  t += 25000;   // gone quiet: off the list, unless flying
  assert.deepEqual(chat.online(where).people.map((p) => p.name), ['Zed']);
});

test('a post is handed to every listener (the arenas hear it)', () => {
  const chat = createChat(null, { now: () => 9000 });
  const heard = [];
  chat.onPost((m) => heard.push(m.text));
  chat.onPost(() => { throw new Error('a broken listener'); });
  chat.post(pilot, { text: 'hi all' });
  assert.deepEqual(heard, ['hi all']);
});

for (const [label, db] of [['memory', null], ['sqlite', openDb(':memory:')]]) {
  test(`an admin's clear leaves one 'clear' line, newer than everything before it (${label})`, () => {
    let t = 1000;
    const chat = createChat(db, { now: () => (t += 1000) });
    const heard = [];
    chat.onPost((m) => heard.push(m.role));
    chat.post(pilot, { text: 'one' });
    const last = chat.post(pilot, { text: 'two' });
    const m = chat.clear({ sid: 'u:9', name: 'Root', role: 'admin' });
    assert.equal(m.role, 'clear');
    assert.match(m.text, /cleared by Root/);
    assert.ok(m.id > last.id, 'a page polling after its last id still sees the clear');
    assert.deepEqual(chat.since(0).map((x) => x.role), ['clear']);
    assert.deepEqual(chat.since(last.id).map((x) => x.id), [m.id]);
    assert.deepEqual(heard, ['player', 'player', 'clear']);
    chat.post(pilot, { text: 'after' });
    assert.deepEqual(chat.since(0).map((x) => x.text), [m.text, 'after']);
  });
}

test('POST /api/chat/clear is for admins only', async () => {
  const express = (await import('express')).default;
  const { chatRouter } = await import('../src/chat.js');
  const chat = createChat(null, { now: () => 50000 });
  let who = pilot;
  const accounts = { sessionFromRequest: () => who };
  const app = express().use('/api/chat', chatRouter(accounts, chat));
  const server = app.listen(0);
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/chat/clear`;
    chat.post(pilot, { text: 'keep me' });
    const no = await fetch(url, { method: 'POST' });
    assert.equal(no.status, 403);
    assert.equal(chat.since(0).length, 1);
    who = { sid: 'u:9', name: 'Root', role: 'admin', guest: false };
    const yes = await fetch(url, { method: 'POST' });
    assert.equal(yes.status, 200);
    assert.equal((await yes.json()).message.role, 'clear');
    assert.deepEqual(chat.since(0).map((x) => x.role), ['clear']);
  } finally { server.close(); }
});
