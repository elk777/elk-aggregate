DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE boards (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  update_time TEXT NOT NULL DEFAULT '',
  fetched_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  last_error TEXT,
  items_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 100
);
--> statement-breakpoint
CREATE TABLE digests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'custom',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
