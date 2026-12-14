// Rank badges (shared/rankart.js): every step of the ladder has art, and each rank its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANKS, STEPS } from '../shared/rank.js';
import { rankBadgeSVG, RANK_COLORS } from '../shared/rankart.js';

test('every rank has its own badge, and every division its own pips', () => {
  const seen = new Set();
  for (const s of STEPS) {
    const svg = rankBadgeSVG(s.tier, s.division);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="32" height="36" viewBox="[-\d. ]+">.*<\/svg>$/s, s.name);
    assert.ok(!/NaN|undefined/.test(svg), s.name);
    assert.ok(!seen.has(svg), `${s.name} draws like another step`);
    seen.add(svg);
  }
  for (const r of RANKS) assert.ok(RANK_COLORS[r.tier], `${r.name} has colours`);
  assert.equal(new Set(RANKS.map((r) => RANK_COLORS[r.tier][2])).size, RANKS.length, 'one accent colour per rank');
  // Unranked, and anything unknown, draws the empty badge.
  assert.equal(rankBadgeSVG('plutonium', 2), rankBadgeSVG('unranked'));
});
