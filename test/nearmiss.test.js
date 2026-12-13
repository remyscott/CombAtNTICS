// Near misses (public/js/nearmiss.js): which enemy rounds passing your mech whizz, and when.
import test from 'node:test';
import assert from 'node:assert/strict';
import { closestToOrigin, createNearMiss, NEAR_MISS } from '../public/js/nearmiss.js';

const DT = 1 / 60;
const ME = 1, FOE = 2;
const round = (x, y, vx, vy, owner = FOE, name = 'bullet') => ({ kind: { cat: 'proj', name }, owner, ready: true, x, y, vx, vy });
const core = (x = 0, y = 0, scale = 1, vx = 0, vy = 0) => ({ kind: { cat: 'part' }, ready: true, x, y, scale, vx, vy });

// Runs `frames` frames: everything moves by its velocity, then the tracker looks. Returns the whizzes, with times.
function run(views, me = ME, frames = 90, { nm, start = 0, each = null } = {}) {
  const out = [];
  nm ??= createNearMiss({ onWhizz: (w) => out.push({ ...w, t: now }) });
  let now = start;
  const c = views.find((v) => v.kind.cat !== 'proj');
  for (let f = 0; f < frames; f++) {
    for (const v of views) { v.x += (v.vx || 0) * DT; v.y += (v.vy || 0) * DT; }
    each?.(f, now, nm);
    nm.update(views, me, c, now, DT);
    now += DT * 1000;
  }
  return { out, nm };
}

test('closestToOrigin: the nearest point of a segment to the origin', () => {
  const o = {};
  closestToOrigin(-3, 1, 3, 1, o);
  assert.ok(Math.abs(o.t - 0.5) < 1e-9 && Math.abs(o.d2 - 1) < 1e-9 && Math.abs(o.x) < 1e-9);
  closestToOrigin(2, 2, 5, 2, o);   // all of it to one side: the near end
  assert.ok(o.t === 0 && Math.abs(o.d2 - 8) < 1e-9);
  closestToOrigin(1, 1, 1, 1, o);   // no length
  assert.ok(o.t === 0 && Math.abs(o.d2 - 2) < 1e-9);
});

test('an enemy round passing 1.5 m over you whizzes once, after the hold, panned the way it went', () => {
  const { out } = run([core(), round(-12, -1.5, 60, 0)]);
  assert.equal(out.length, 1);
  const w = out[0];
  assert.equal(w.by, FOE);
  assert.equal(w.fast, false);
  assert.ok(Math.abs(w.k - (1 - 1.5 / NEAR_MISS.RADIUS)) < 0.05, `k ${w.k}`);
  assert.ok(w.p1 > w.p0, 'left to right');
  // It went by at about 200 ms (12 m at 60 m/s); the whizz waits HOLD_MS for a hit.
  assert.ok(w.t >= 200 && w.t <= 200 + NEAR_MISS.HOLD_MS + 40, `at ${w.t.toFixed(0)} ms`);
});

test('passing wide, your own rounds, grapple hooks and slow things: no whizz', () => {
  assert.equal(run([core(), round(-12, -4, 60, 0)]).out.length, 0, 'wide');
  assert.equal(run([core(), round(-12, -1, 60, 0, ME)]).out.length, 0, 'mine');
  assert.equal(run([core(), round(-12, -1, 60, 0, FOE, 'grappleHook')]).out.length, 0, 'a hook');
  assert.equal(run([core(), round(-3, -1, 10, 0)]).out.length, 0, 'too slow');
});

test('a round fired from beside you, going away, never whizzes', () => {
  assert.equal(run([core(), round(0.5, -0.5, 60, 0)]).out.length, 0);
});

test('a round never heading near you does not whizz, even fast and close at its start', () => {
  assert.equal(run([core(), round(1, 3, 0, 80)]).out.length, 0);
});

test('a supersonic round cracks', () => {
  const { out } = run([core(), round(-20, 1, 120, 0)]);
  assert.equal(out.length, 1);
  assert.equal(out[0].fast, true);
  assert.ok(out[0].speed > 110 && out[0].speed < 130);
  assert.ok(out[0].p1 < 0.9 && out[0].p0 < out[0].p1);
});

test('a hit on you from that shooter wins: in the hold it cancels the whizz; just before, it keeps it quiet', () => {
  const after = run([core(), round(-12, -1, 60, 0)], ME, 90, { each: (f, now, nm) => { if (f === 13) nm.noteHit(FOE, now); } });
  assert.equal(after.out.length, 0, 'cancelled in the hold');
  const before = run([core(), round(-12, -1, 60, 0)], ME, 90, { each: (f, now, nm) => { if (f === 9) nm.noteHit(FOE, now); } });
  assert.equal(before.out.length, 0, 'inside the grace after a hit');
  const other = run([core(), round(-12, -1, 60, 0)], ME, 90, { each: (f, now, nm) => { if (f === 13) nm.noteHit(3, now); } });
  assert.equal(other.out.length, 1, 'someone else\'s hit changes nothing');
});

test('a bigger frame hears them a little wider', () => {
  assert.equal(run([core(0, 0, 1), round(-12, -3.2, 60, 0)]).out.length, 0);
  assert.equal(run([core(0, 0, 2), round(-12, -3.2, 60, 0)]).out.length, 1);
});

test('your own motion counts: a round flying alongside you is not a near miss; you running past one is', () => {
  assert.equal(run([core(0, 0, 1, 40, 0), round(-1, -1, 40, 0)]).out.length, 0, 'alongside');
  // The round hangs nearly still in the air (slowly), you run under it: relative to you it passes, but it is slow.
  assert.equal(run([core(-6, 0, 1, 30, 0), round(0, -1, 5, 0)]).out.length, 0, 'a slow round never whizzes');
});

test('a hose of rounds reads as a stream: spaced, capped per window and never more than a few at once', () => {
  const views = [core()];
  const { out } = run(views, ME, 240, { each: (f) => { views.push(round(-12, -1 - (f % 3) * 0.3, 60, 0)); } });
  assert.ok(out.length >= 6, `a stream: ${out.length}`);
  for (let i = 1; i < out.length; i++) assert.ok(out[i].t - out[i - 1].t >= NEAR_MISS.SHOOTER_GAP_MS - 1, `spaced ${(out[i].t - out[i - 1].t).toFixed(0)} ms`);
  for (const w of out) assert.ok(out.filter((u) => u.t <= w.t && w.t - u.t < NEAR_MISS.WINDOW_MS).length <= NEAR_MISS.WINDOW_MAX);
  assert.ok(out.some((w) => w.dense > 0), 'the dense ones say so (and are played softer)');
});

test('dead (no core) or a long frame: nothing, and no stale segment after', () => {
  const r = round(-12, -1, 60, 0);
  const nm = createNearMiss({ onWhizz: () => assert.fail('no whizz') });
  let now = 0;
  for (let f = 0; f < 60; f++) { r.x += 60 * DT; nm.update([r], ME, null, now, DT); now += 16.7; }
  // Back in, far from where the round went: its next segment starts afresh, it does not jump across you.
  const c = core(0, 0);
  r.x = -30; nm.update([c, r], ME, c, now, DT); now += 16.7;
  r.x = 30; nm.update([c, r], ME, c, now, 0.5);   // a half-second hitch: ignored
  for (let f = 0; f < 10; f++) { now += 16.7; nm.update([c, r], ME, c, now, DT); }
});

test('far rounds cost only the box test: their watch state never changes', () => {
  const far = round(-40, 30, 60, 0);
  run([core(), far], ME, 30);
  assert.equal(far._nmA, 0);
  assert.equal(far._nmD, Infinity);
  assert.equal(far._nmS, 0);
});
