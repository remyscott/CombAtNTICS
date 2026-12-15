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
