// Where the admin's lobby changes are kept (migrations/007-lobbies.sql), so they outlive a restart.
//   createLobbyStore(db) -> { all(): [entry], save(entry), remove(id), setting(key), saveSetting(key, value) }
// Settings (migrations/008-settings.sql) are server-wide values by key, such as botRoster; setting() is null when unset.
// An entry with removed: true takes away a lobby the config declares.
export function createLobbyStore(db) {
  const q = {
    all: db.prepare('SELECT entry FROM lobby_config ORDER BY updated_at, id').pluck(),
    save: db.prepare(`INSERT INTO lobby_config (id, entry, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET entry = excluded.entry, updated_at = excluded.updated_at`),
    remove: db.prepare('DELETE FROM lobby_config WHERE id = ?'),
    setting: db.prepare('SELECT value FROM settings WHERE key = ?').pluck(),
    saveSetting: db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`),
  };
  return {
    all() {
      const out = [];
      for (const json of q.all.all()) { try { out.push(JSON.parse(json)); } catch {} }
      return out;
    },
    save(entry) { q.save.run(entry.id, JSON.stringify(entry), Date.now()); },
    remove(id) { q.remove.run(id); },
    setting(key) {
      const json = q.setting.get(key);
      if (json == null) return null;
      try { return JSON.parse(json); } catch { return null; }
    },
    saveSetting(key, value) { q.saveSetting.run(key, JSON.stringify(value), Date.now()); },
  };
}
