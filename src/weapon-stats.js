// Per-weapon telemetry: damage dealt, kills, deaths and seconds alive, by weapon id, level band and bots-or-people.
// Each Game keeps a WeaponTally in memory (src/game/game.js) and flushes it here every minute and when it shuts, as
// an UPSERT onto running totals (migrations/014-weapon-stats.sql). Nothing about who: no names, accounts or addresses.
//
// Attribution: the sim's events do not say which part dealt a hit, so every number is "with this weapon fitted": a
// hit or kill counts in full for each distinct weapon the attacker carries (a pair of the same weapon counts once),
// a death and alive time for each the victim / living mech carries. Rows of one build overlap; dpm and kd read
// alike for all of them.

// The level bands rows are kept in (shared/upgrades.js: levels 2 to 15). Levels past the ends join the end bands.
export const BANDS = [[2, 4], [5, 8], [9, 12], [13, 15]].map(([lo, hi]) => ({ lo, hi, id: `${lo}-${hi}` }));
export function levelBand(level) {
  for (const b of BANDS) if (level <= b.hi) return b.id;
  return BANDS[BANDS.length - 1].id;
}

const weaponsOf = (loadout) => [...new Set((loadout?.weapons ?? []).filter((id) => typeof id === 'string' && id !== 'none'))];

// One arena's numbers since its last flush, keyed weapon|band|bot.
export class WeaponTally {
  constructor() { this.rows = new Map(); }
  _row(weapon, level, bot) {
    const band = levelBand(level), key = `${weapon}|${band}|${bot ? 1 : 0}`;
    let r = this.rows.get(key);
    if (!r) this.rows.set(key, (r = { weapon, band, bot: !!bot, damage: 0, kills: 0, deaths: 0, aliveSecs: 0 }));
    return r;
  }
  _each(loadout, level, bot, fn) { for (const w of weaponsOf(loadout)) fn(this._row(w, level, bot)); }
  hit(loadout, level, bot, d) { this._each(loadout, level, bot, (r) => { r.damage += d; }); }
  kill(loadout, level, bot) { this._each(loadout, level, bot, (r) => { r.kills++; }); }
  death(loadout, level, bot) { this._each(loadout, level, bot, (r) => { r.deaths++; }); }
  alive(loadout, level, bot, secs) { this._each(loadout, level, bot, (r) => { r.aliveSecs += secs; }); }
  // The rows so far, emptied.
  take() { const rows = [...this.rows.values()]; this.rows.clear(); return rows; }
}

// The stored totals: add(rows) onto them, read() them back with dpm (damage a minute alive) and kd.
export function createWeaponStats(db) {
  const upsert = db.prepare(`INSERT INTO weapon_stats (weapon, band, bot, damage, kills, deaths, alive_secs) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (weapon, band, bot) DO UPDATE SET damage = damage + excluded.damage, kills = kills + excluded.kills,
    deaths = deaths + excluded.deaths, alive_secs = alive_secs + excluded.alive_secs`);
  const all = db.prepare('SELECT weapon, band, bot, damage, kills, deaths, alive_secs FROM weapon_stats ORDER BY weapon, band, bot');
  const addAll = db.transaction((rows) => {
    for (const r of rows) {
      if (!r.damage && !r.kills && !r.deaths && !r.aliveSecs) continue;
      upsert.run(String(r.weapon), String(r.band), r.bot ? 1 : 0, Math.round(r.damage * 10) / 10, r.kills | 0, r.deaths | 0, Math.round(r.aliveSecs));
    }
  });
  return {
    addWeaponStats(rows) { if (rows?.length) addAll(rows); },
    weaponStats() {
      return all.all().map((r) => ({
        weapon: r.weapon, band: r.band, bot: !!r.bot, damage: Math.round(r.damage), kills: r.kills, deaths: r.deaths, aliveSecs: r.alive_secs,
        dpm: r.alive_secs ? Math.round(r.damage / (r.alive_secs / 60) * 10) / 10 : null,
        kd: r.deaths ? Math.round(r.kills / r.deaths * 100) / 100 : null,
      }));
    },
  };
}
