// The bots: one fixed set of bot accounts (rosterName 0..size-1, each with its own name and rating) that exist apart
// from any lobby and queue for them (src/game/lobbies.js), so a bot is only ever in one arena at a time.
// A bot out of every arena waits on the bench, out longest first. Each bot queues for the highest lobby it can: the
// one with the highest rank floor (Game.minRating) that it is rated for and that wants a bot right now. A game with
// no pool keeps its own bench, as a lone arena always has (game.js).
//
//   pool.add(game) / pool.remove(game)   the arenas drawing on it
//   pool.nameFor(game, used)             the benched bot that should go into `game` next, or null
//   pool.take(game, used)                that bot off the bench, or null: the set of bots is fixed, never grown
//   pool.release(name, memory)           a bot back to the end of the bench, with what it keeps
//   pool.betterHome(game, rating)        a lobby higher than `game` that wants a bot of this rating
//   pool.memory                          name -> { archPick, buildSeed, rating, rankRuns }
//   pool.size / pool.resize(n)           how many bots there are (slots 0..size-1); the admin changes it live
//   pool.has(name)                       whether a bot is one of them (after a shrink, the ones past it are not)
import { rosterName, rosterSlot } from './bots.js';

export class BotPool {
  constructor({ size = 24, accounts = null } = {}) {
    this.accounts = accounts;
    this.size = size;
    this.bench = Array.from({ length: size }, (_, i) => rosterName(i));
    this.memory = new Map();
    this.games = new Set();
  }

  add(game) { this.games.add(game); game.pool = this; }
  remove(game) { this.games.delete(game); }

  // A bot's rating while benched: what it carried out of its last arena, else what the database kept.
  rating(name) {
    const m = this.memory.get(name);
    if (m?.rating != null) return m.rating;
    return this.accounts?.rankOf?.({ name, bot: true })?.rating ?? null;
  }

  static fits(game, rating) { return !game.minRating || (rating != null && rating >= game.minRating); }

  // Games above `game` (a higher rank floor) that are running and short of bots, which a bot of `rating` may join.
  betterHome(game, rating) {
    for (const g of this.games) if (g !== game && (g.minRating || 0) > (game.minRating || 0) && g.wantsBot() && BotPool.fits(g, rating)) return g;
    return null;
  }

  nameFor(game, used) {
    for (const n of this.bench) {
      if (used.has(n.toLowerCase())) continue;
      const r = this.rating(n);
      if (BotPool.fits(game, r) && !this.betterHome(game, r)) return n;
    }
    return null;
  }

  take(game, used) {
    const n = this.nameFor(game, used);
    if (!n) return null;
    this.bench.splice(this.bench.indexOf(n), 1);
    return n;
  }

  release(name, memory) {
    if (memory) this.memory.set(name, memory);
    if (this.has(name) && !this.bench.includes(name)) this.bench.push(name);
  }

  has(name) { const i = rosterSlot(name); return i >= 0 && i < this.size; }

  // More bots: the new slots go to the back of the bench. Fewer: the ones past the new size leave the bench now,
  // and those in an arena finish their run first (game.js _mustMove), then are gone.
  resize(n) {
    const inArena = new Set();
    for (const g of this.games) for (const p of g.players.values()) if (p.bot && p.rostered) inArena.add(p.name);
    for (let i = this.size; i < n; i++) {
      const name = rosterName(i);
      if (!this.bench.includes(name) && !inArena.has(name)) this.bench.push(name);
    }
    this.size = n;
    this.bench = this.bench.filter((name) => this.has(name));
  }
}
