CREATE TABLE summaries (
  cache_key TEXT PRIMARY KEY,
  board_key TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  overview TEXT NOT NULL DEFAULT '',
  happened TEXT NOT NULL DEFAULT '',
  why_hot TEXT NOT NULL DEFAULT '',
  views TEXT NOT NULL DEFAULT '',
  points_json TEXT NOT NULL DEFAULT '[]',
  sources_json TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
