// Where the admin's lobby changes are kept (migrations/007-lobbies.sql), so they outlive a restart.
//   createLobbyStore(db) -> { all(): [entry], save(entry), remove(id) }
// An entry with removed: true takes away a lobby the config declares.
export function createLobbyStore(db) {
  const q = {
    all: db.prepare('SELECT entry FROM lobby_config ORDER BY updated_at, id').pluck(),
    save: db.prepare(`INSERT INTO lobby_config (id, entry, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET entry = excluded.entry, updated_at = excluded.updated_at`),
    remove: db.prepare('DELETE FROM lobby_config WHERE id = ?'),
  };
  return {
    all() {
      const out = [];
      for (const json of q.all.all()) { try { out.push(JSON.parse(json)); } catch {} }
      return out;
    },
    save(entry) { q.save.run(entry.id, JSON.stringify(entry), Date.now()); },
    remove(id) { q.remove.run(id); },
  };
}
