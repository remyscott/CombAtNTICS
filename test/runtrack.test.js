// What players are told about where they stand in a run (public/js/ui/runtrack.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAt, runWords, deathWords } from '../public/js/ui/runtrack.js';

const RANGE = { start: 2, max: 15 };

test('a life is counted from the lobby\'s first level, and the last one is final', () => {
  assert.deepEqual(runAt(RANGE, 2), { lives: 14, life: 1, final: false });
  assert.deepEqual(runAt(RANGE, 14), { lives: 14, life: 13, final: false });
  assert.deepEqual(runAt(RANGE, 15), { lives: 14, life: 14, final: true });
  assert.deepEqual(runAt({ start: 8, max: 15 }, 8), { lives: 8, life: 1, final: false });
  assert.equal(runAt(RANGE, 40).life, 14, 'an admin-given level stays inside the run');
});

test('only a death at the last level says the run is over; it never promises another point', () => {
  for (let n = 2; n < 15; n++) {
    const w = deathWords(RANGE, n);
    assert.equal(w.over, false);
    assert.match(w.text, new RegExp(`with ${n + 1} points`));
  }
  const last = deathWords(RANGE, 15);
  assert.equal(last.over, true);
  assert.match(last.text, /next run starts at 2 points/);
});

test('every state of the hangar strip names the points a new run starts with', () => {
  for (const [level, opts] of [[2, {}], [9, {}], [15, {}], [2, { fresh: true }]]) assert.match(runWords(RANGE, level, opts).text, /\b2 points/);
  assert.match(runWords(RANGE, 15).title, /^Final life/);
  assert.match(runWords(RANGE, 2, { fresh: true }).title, /^New run/);
  assert.match(runWords({ start: 1, max: 5 }, 3).text, /1 point\./);
});
