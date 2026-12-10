ALTER TABLE boards ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE boards ADD COLUMN failure_count INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE boards ADD COLUMN last_success_at INTEGER;
--> statement-breakpoint
ALTER TABLE boards ADD COLUMN last_attempt_at INTEGER;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN entity_type TEXT NOT NULL DEFAULT 'keyword';
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'rank';
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN jump_threshold INTEGER NOT NULL DEFAULT 10;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN resonance_boards INTEGER NOT NULL DEFAULT 3;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN quiet_enabled INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN quiet_start INTEGER NOT NULL DEFAULT 23;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN quiet_end INTEGER NOT NULL DEFAULT 7;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN push_enabled INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE alerts ADD COLUMN trigger TEXT NOT NULL DEFAULT 'rank';
--> statement-breakpoint
ALTER TABLE alerts ADD COLUMN detail TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE alerts ADD COLUMN push_status TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE item_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_key TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  best_rank INTEGER NOT NULL,
  appearances INTEGER NOT NULL DEFAULT 1,
  UNIQUE(board_key, title)
);
--> statement-breakpoint
CREATE INDEX item_history_title_idx ON item_history(title);
--> statement-breakpoint
CREATE TABLE summary_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_key TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(board_key, title, url)
);
--> statement-breakpoint
CREATE TABLE event_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  event_title TEXT NOT NULL DEFAULT '',
  board_key TEXT NOT NULL DEFAULT '',
  item_title TEXT NOT NULL DEFAULT '',
  new_title TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(kind, event_title, board_key, item_title)
);
--> statement-breakpoint
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL DEFAULT '',
  auth TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
