-- The global chat (src/chat.js): every message, newest kept. refs: JSON, the builds a message carries by line
-- ({ "<line>": { name, plan } }), from "// build <name>" lines.
CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  sid TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  refs TEXT
);
