// Account cosmetics (shared/cosmetics.js): the catalogue holds together, XP from runs, claiming and equipping
// (src/accounts.js), the run report carrying the XP, the equipped look reaching the arena, and every account colour
// keeping the site's accent contrast (as test/theme.test.js does for the default).
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createAccounts } from '../src/accounts.js';
import { Game } from '../src/game/game.js';
import {
  ITEMS, TRACK, MILESTONES, REWARDS, PACKS, SLOTS, SLOT_IDS, SIGILS, EMOTES, ownedItems, packLeft, itemSource, wearOf, parseWear, lightsColor, emotesOf, xpForRun, trackState, claimable, accentTokens, DEFAULT_ACCENT, paintFinish, careFinish, lookOf,
} from '../shared/cosmetics.js';

const proof = 'ab'.repeat(32);
async function account(name = 'Ann') {
  const accounts = createAccounts(openDb(':memory:'));
  const { user } = await accounts.register(name, proof);
  return { accounts, user };
}
const fakeWs = () => ({ readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } });

test('the catalogue: every reward names real items, every item is earned somewhere, the track climbs', () => {
  const earned = new Set();
  for (const r of [...TRACK, ...MILESTONES]) {
    assert.ok(r.name && r.desc, `${r.id} has a name and a line`);
    for (const id of r.items) { assert.ok(ITEMS[id], `${r.id}: ${id} exists`); earned.add(id); }
  }
  // A pack's pool: real items, in no named reward and no other pool, with a pack tier for each of them.
  for (const [pid, pack] of Object.entries(PACKS)) {
    for (const id of pack.pool) { assert.ok(ITEMS[id], `${pid}: ${id} exists`); assert.ok(!earned.has(id), `${id} is earned in one place`); earned.add(id); }
    assert.equal(TRACK.filter((r) => r.pack === pid).length, pack.pool.length, `${pid} has a tier for each item`);
  }
  for (const r of TRACK) assert.ok(r.pack ? Object.hasOwn(PACKS, r.pack) && !r.items.length : r.items.length, `${r.id} gives something`);
  assert.ok(TRACK.findIndex((r) => r.pack) > TRACK.findLastIndex((r) => !r.pack), 'packs come after the named tiers');
  for (const id of Object.keys(ITEMS)) assert.ok(earned.has(id), `${id} is earned somewhere`);
  for (const item of Object.values(ITEMS)) {
    if (item.sigil) assert.ok(SIGILS[item.sigil], `${item.id} has its sigil`);
    if (item.slot === 'emote') assert.ok(EMOTES[item.id], `${item.id} says something`);
  }
  for (const item of Object.values(ITEMS)) assert.ok(Object.hasOwn(SLOTS, item.slot));
  for (let i = 1; i < TRACK.length; i++) assert.ok(TRACK[i].xp > TRACK[i - 1].xp, 'tiers climb');
  // The first tier is the account colour, and one finished run reaches it.
  assert.ok(TRACK[0].items.every((id) => ITEMS[id].slot === 'color'));
  assert.ok(xpForRun({ kills: 0, score: 0, finished: true }).total >= TRACK[0].xp);
  assert.equal(Object.keys(REWARDS).length, TRACK.length + MILESTONES.length, 'reward ids are unique');
});

test('xp for a run: a bonus for finishing, kills and score, capped', () => {
  assert.equal(xpForRun({ kills: 4, score: 3, finished: true }).total, 100 + 60 + 75);
  assert.equal(xpForRun({ kills: 4, score: 3, finished: false }).total, 60 + 75);
  assert.equal(xpForRun({ kills: 1e6, score: 1e6 }).total, 2000);
  assert.equal(xpForRun({ kills: -3, score: NaN, finished: false }).total, 0);
  const s = trackState(TRACK[0].xp + 1);
  assert.equal(s.tier, 1);
  assert.equal(s.next, TRACK[1]);
  assert.ok(s.frac > 0 && s.frac < 0.01);
  assert.equal(trackState(1e9).next, null);
});

test('claiming: only what is reached, once; equipping: only what is owned, in its own slot', async () => {
  const { accounts, user } = await account();
  assert.throws(() => accounts.claimReward(user.id, 't1'), /not reached/);
  const got = accounts.awardRun(user.id, { kills: 2, score: 1, finished: true });
  assert.deepEqual([got.before, got.after, got.runs], [0, 155, 1]);
  assert.deepEqual(claimable(accounts.cosmeticsOf(user.id), []).map((r) => r.id), ['t1']);
  const res = accounts.claimReward(user.id, 't1');
  assert.deepEqual(res.items, TRACK[0].items);
  assert.deepEqual(res.state.owned.sort(), [...TRACK[0].items].sort());
  assert.throws(() => accounts.claimReward(user.id, 't1'), /already/);
  assert.throws(() => accounts.claimReward(user.id, 'nope'), /No such reward/);
  assert.throws(() => accounts.claimReward(user.id, '__proto__'), /No such reward/);
  assert.throws(() => accounts.equip(user.id, 'color', 'color-ice'), /do not own/);
  assert.throws(() => accounts.equip(user.id, 'paint', 'color-green'), /does not go there/);
  assert.throws(() => accounts.equip(user.id, 'hat', 'color-green'), /slot/);
  assert.deepEqual(accounts.equip(user.id, 'color', 'color-green').equipped, { color: 'color-green' });
  // The session carries what is worn, for the arena.
  assert.deepEqual(accounts.sessionFromToken((await accounts.login('Ann', proof)).token).equipped, { color: 'color-green' });
  assert.deepEqual(accounts.equip(user.id, 'color', null).equipped, {});
  // Milestones go by service: kills count from the account's lifetime stats.
  accounts.recordStats(user.id, { kills: 500 });
  assert.ok(claimable(accounts.cosmeticsOf(user.id), ['t1']).some((r) => r.id === 'm-kills500'));
});

test('packs: a claim draws one item of the pool that is not owned, keeps it, and the pool runs dry exactly at its last tier', async () => {
  const db = openDb(':memory:'), accounts = createAccounts(db);
  const { user } = await accounts.register('Pax', proof);
  const tiers = TRACK.filter((r) => r.pack === 'effects'), pool = PACKS.effects.pool;
  assert.throws(() => accounts.claimReward(user.id, tiers[0].id), /not reached/);
  db.prepare('UPDATE users SET xp = ? WHERE id = ?').run(TRACK[TRACK.length - 1].xp, user.id);
  const got = [];
  for (const t of tiers) {
    const res = accounts.claimReward(user.id, t.id);
    assert.equal(res.items.length, 1);
    assert.ok(pool.includes(res.items[0]) && !got.includes(res.items[0]), 'one of the pool, not had before');
    assert.equal(res.state.drawn[t.id], res.items[0]);
    assert.ok(res.state.owned.includes(res.items[0]));
    got.push(res.items[0]);
  }
  assert.deepEqual([...got].sort(), [...pool].sort());
  assert.throws(() => accounts.claimReward(user.id, tiers[0].id), /already/);
  // What was drawn can be worn, and is still there on the next read.
  const trail = got.find((id) => ITEMS[id].slot === 'trail');
  assert.equal(accounts.equip(user.id, 'trail', trail).equipped.trail, trail);
  assert.deepEqual(packLeft('effects', accounts.cosmeticsOf(user.id).owned), []);
  // A draw only counts for the pool of the tier that made it.
  assert.deepEqual([...ownedItems([tiers[0].id], { [tiers[0].id]: 'paint-gold' })], []);
  assert.deepEqual([...ownedItems([tiers[0].id], { [tiers[0].id]: pool[2] })], [pool[2]]);
  assert.deepEqual(packLeft('nope', []), []);
});

test('a finished run reports its XP and keeps it on the account; a guest is told it was not kept', async () => {
  const { accounts, user } = await account();
  const game = new Game({ accounts, bots: 0 });
  try {
    const ws = fakeWs();
    const p = game.addClient(ws, user);
    p.kills = 3; p.score = 2;
    game._endRun(p);
    const over = ws.sent.find((m) => m.t === 'over');
    assert.equal(over.xp.gained, 100 + 45 + 50);
    assert.equal(over.xp.kept, true);
    assert.equal(accounts.cosmeticsOf(user.id).xp, 195);
    // Leaving part way through a run still banks its kills (no finishing bonus).
    p.inRun = true; p.kills = 2; p.score = 0;
    game.removePlayer(p);
    assert.equal(accounts.cosmeticsOf(user.id).xp, 195 + 30);
    assert.equal(accounts.cosmeticsOf(user.id).runs, 1);

    const gws = fakeWs();
    const g = game.addClient(gws, { sid: 'g:x', id: null, name: 'Guest-1', guest: true, role: 'guest', loadout: null, chatBanned: false });
    game._endRun(g);
    const gover = gws.sent.find((m) => m.t === 'over');
    assert.equal(gover.xp.kept, false);
    assert.equal(gover.xp.gained, 100);
  } finally { game.stop?.(); }
});

test('what an account wears reaches the arena: its colour is the reactor light, the rest ride on the player list', async () => {
  const game = new Game({ bots: 0 });
  try {
    const p = game.addClient(fakeWs(), { sid: 'u:9', id: 9, name: 'Bea', guest: false, role: 'player', loadout: null, chatBanned: false,
      equipped: { color: 'color-violet', paint: 'paint-hazard', tag: 'tag-glow', badge: 'badge-neon' } });
    assert.equal(p.color, ITEMS['color-violet'].value);
    const rec = game._playerList().find((r) => r.pid === p.pid);
    assert.deepEqual([rec.paint, rec.tag, rec.badge], ['paint-hazard', 'tag-glow', 'badge-neon']);
    // Nothing worn: the arena's own colour, the default look.
    const q = game.addClient(fakeWs(), { sid: 'u:10', id: 10, name: 'Cy', guest: false, role: 'player', loadout: null, chatBanned: false, equipped: { color: 'paint-gold' } });
    assert.notEqual(q.color, undefined);
    assert.deepEqual(lookOf({ color: 'paint-gold' }), { color: null, paint: null, care: null, tag: null, badge: null, wear: null });
  } finally { game.stop?.(); }
});

test('paints: a finish over the weapon, the signal coat follows the account colour', () => {
  assert.deepEqual(paintFinish('paint-hazard', 0), { metal: 'hazard', rust: 0.05 });
  // Every paint is a finish of its own, not bare steel, and leaves no rust to speak of.
  for (const item of Object.values(ITEMS).filter((i) => i.slot === 'paint')) {
    const f = paintFinish(item.id, 0x123456);
    assert.ok(f.metal && f.metal !== 'steel', `${item.id} changes the metal`);
    assert.ok(f.rust <= 0.05, `${item.id} is clean`);
  }
  assert.equal(typeof paintFinish('paint-signal', 0xff0000).tint, 'number');
  assert.notEqual(paintFinish('paint-signal', 0xff0000).tint, paintFinish('paint-signal', 0x00ff00).tint);
  assert.equal(paintFinish('color-green', 0), null);
});

// ---- contrast, as test/theme.test.js measures it ----
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const x = lum(rgb(a)), y = lum(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const PANELS = ['#040506', '#121519', '#1a1e24', '#22272f'];   // --bg, --s1, --s2, --s3 (public/css/base.css)
const TEXT = { '#eef2f5': 11, '#b6c0c9': 6.5, '#939ea9': 4.5 }; // --tx, --tx2, --tx3 and what they need on a surface

test('every account colour themes the site with the default accent\'s contrast', () => {
  const colors = [DEFAULT_ACCENT, ...Object.values(ITEMS).filter((i) => i.slot === 'color').map((i) => i.value)];
  for (const c of colors) {
    const t = accentTokens(c), name = t['--cold'];
    for (const s of PANELS) assert.ok(ratio(t['--cold'], s) >= 4.5, `${name} on ${s}: ${ratio(t['--cold'], s).toFixed(2)}`);
    assert.ok(ratio(t['--cold-ink'], t['--cold']) >= 7, `ink on ${name}: ${ratio(t['--cold-ink'], t['--cold']).toFixed(2)}`);
    assert.ok(ratio(t['--sel-ink'], t['--sel-face']) >= 7, `selected ink on ${name}'s face: ${ratio(t['--sel-ink'], t['--sel-face']).toFixed(2)}`);
    for (const [tx, need] of Object.entries(TEXT)) assert.ok(ratio(tx, t['--sel-face']) >= need, `${tx} on ${name}'s selected face`);
    assert.ok(ratio(t['--cold-lo'], '#121519') >= 1.6, `${name}'s outline shows on a panel`);
  }
});

test('hull finishes: rust and polish over the whole mech, and the first one is near the start of the track', () => {
  assert.deepEqual(careFinish('care-fresh'), { rust: 0 });
  assert.deepEqual(careFinish('care-polish'), { rust: 0, polish: 1 });
  assert.ok(careFinish('care-worn').rust > 0.5);
  assert.equal(careFinish('paint-gold'), null);
  assert.ok(TRACK.slice(0, 3).some((r) => r.items.includes('care-fresh')));
  assert.deepEqual(lookOf({ care: 'care-worn' }).care, 'care-worn');
});

test('the rest of what is worn rides in one wear string; light colours follow the reactor or their own', () => {
  const eq = { color: 'color-cycle', feed: 'feed-bolt', trail: 'trail-ion', decal: 'decal-skull', pattern: 'pattern-hex', lights: 'lights-reactor', mark: 'mark-ring', wreck: 'wreck-breach' };
  const wear = wearOf(eq);
  assert.equal(typeof wear, 'string');
  assert.deepEqual(parseWear(wear), { feed: 'feed-bolt', lights: 'lights-reactor', trail: 'trail-ion', wreck: 'wreck-breach', mark: 'mark-ring', decal: 'decal-skull', pattern: 'pattern-hex', cycle: true });
  assert.equal(wearOf({ color: 'color-red' }), null);
  assert.deepEqual(parseWear('nonsense,feed-crown,paint-gold'), { feed: 'feed-crown' });
  assert.equal(lightsColor('lights-reactor', 0x123456), 0x123456);
  assert.equal(lightsColor('lights-red', 0x123456), ITEMS['lights-red'].value);
  assert.equal(lightsColor('feed-bolt', 0x123456), null);
  // Emotes are owned, never worn.
  assert.ok(!SLOT_IDS.includes('emote'));
  assert.deepEqual(emotesOf(new Set(['emote-gg', 'paint-gold', 'emote-rank'])), ['emote-gg', 'emote-rank']);
});

test('emotes: only owned ones, only with a mech, at most one a moment; the board shows a pilot’s name style', async () => {
  const game = new Game({ bots: 0 });
  try {
    const sent = [];
    const p = game.addClient(fakeWs(), { sid: 'u:11', id: 11, name: 'Dee', guest: false, role: 'player', loadout: null, chatBanned: false, equipped: { tag: 'tag-prism' } });
    game.broadcast = (msg) => sent.push(msg);
    p.emotes = ['emote-gg'];
    game._onMessage(p, { t: 'emote', id: 'emote-gg' });
    assert.equal(sent.length, 0, 'no mech, no emote');
    p.mech = {};
    game._onMessage(p, { t: 'emote', id: 'emote-ha' });
    game._onMessage(p, { t: 'emote', id: 'emote-gg' });
    game._onMessage(p, { t: 'emote', id: 'emote-gg' });
    assert.deepEqual(sent, [{ t: 'emote', pid: p.pid, id: 'emote-gg' }]);
    p.mech = null;
  } finally { game.stop?.(); }
  // The leaderboard draws an account's name in its colour and name style; a plain one, and a bot, send no look.
  const db = openDb(':memory:'), accounts = createAccounts(db);
  const { user } = await accounts.register('Eve', proof);
  await accounts.register('Fay', proof);
  db.prepare('UPDATE users SET equipped = ? WHERE id = ?').run(JSON.stringify({ tag: 'tag-glitch', color: 'color-red' }), user.id);
  accounts.recordRanked({ userId: user.id, name: 'Eve', score: 2, after: 1500 });
  accounts.recordRanked({ userId: user.id + 1, name: 'Fay', score: 1, after: 1400 });
  accounts.recordRanked({ name: 'Rivet', bot: true, score: 1, after: 1300 });
  const board = accounts.rankBoard(10);
  assert.deepEqual(board.map((r) => r.look ?? null), [{ color: ITEMS['color-red'].value, tag: 'tag-glitch' }, null, null]);
});

test('where an item comes from: a track tier, a milestone, or a pack pool; nothing for an unknown id', () => {
  assert.deepEqual(itemSource('color-red'), { kind: 'track', tier: 1, xp: TRACK[0].xp, name: 'Reactor Tuning' });
  assert.deepEqual(itemSource('paint-signal'), { kind: 'record', stat: 'runs', need: 10, name: 'Ten Runs' });
  const first = TRACK.findIndex((r) => r.pack === 'paints');
  assert.deepEqual(itemSource('paint-brass'), { kind: 'pack', pack: 'paints', name: PACKS.paints.name, tier: first + 1, xp: TRACK[first].xp });
  assert.equal(itemSource('nope'), null);
  assert.equal(itemSource('__proto__'), null);
  assert.equal(itemSource(undefined), null);
  // A returned source is a copy: changing it does not change the next answer.
  itemSource('color-red').name = 'changed';
  assert.equal(itemSource('color-red').name, 'Reactor Tuning');
});

test('every item has a source, or is on the list of items nothing gives (none, today)', () => {
  const NO_SOURCE = [];
  for (const id of Object.keys(ITEMS)) {
    const s = itemSource(id);
    if (NO_SOURCE.includes(id)) { assert.equal(s, null, `${id} gives nothing`); continue; }
    assert.ok(s, `${id} has a source`);
    if (s.kind === 'track') assert.ok(TRACK[s.tier - 1].items.includes(id), `${id} is in its tier ${s.tier}`);
    else if (s.kind === 'record') assert.ok(MILESTONES.some((r) => r.id && r.items.includes(id) && r.stat === s.stat && r.need === s.need), `${id} is a milestone`);
    else assert.ok(PACKS[s.pack].pool.includes(id), `${id} is in the ${s.pack} pool`);
  }
});
