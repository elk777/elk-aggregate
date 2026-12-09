CREATE TABLE snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_key TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]'
);
--> statement-breakpoint
CREATE INDEX snapshots_board_time_idx ON snapshots (board_key, captured_at);
--> statement-breakpoint
CREATE TABLE subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword TEXT NOT NULL,
  board_key TEXT NOT NULL DEFAULT '',
  max_rank INTEGER NOT NULL DEFAULT 10,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  board_key TEXT NOT NULL,
  board_name TEXT NOT NULL,
  title TEXT NOT NULL,
  rank INTEGER NOT NULL,
  url TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
--> statement-breakpoint
CREATE TABLE user_prefs (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL DEFAULT '{}'
);
