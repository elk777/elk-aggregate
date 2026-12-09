import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One row per vvhan board: the server-side cache. Items are replaced
// wholesale on each successful fetch, so they live as JSON on the row.
export const boards = sqliteTable("boards", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  subtitle: text("subtitle").notNull().default(""),
  // Upstream update_time, naive "YYYY-MM-DD HH:mm:ss" (Asia/Shanghai).
  updateTime: text("update_time").notNull().default(""),
  fetchedAt: integer("fetched_at").notNull(),
  status: text("status", { enum: ["ok", "error"] }).notNull().default("ok"),
  lastError: text("last_error"),
  itemsJson: text("items_json").notNull().default("[]"),
  pinned: integer("pinned").notNull().default(0),
  sort: integer("sort").notNull().default(100),
  // Where the cached items came from: vvhan while it still updates the
  // board, otherwise our own direct fetch of the platform (DailyHotApi-style).
  source: text("source", { enum: ["vvhan", "self", "dailyhot", "official", "newsnow", "trends24"] })
    .notNull()
    .default("vvhan"),
});

// AI 概述缓存：点榜单条目进详情页时生成，同一条 24 小时内直接读缓存，
// 不重复调用模型。cache_key = board_key + title + url。
export const summaries = sqliteTable("summaries", {
  cacheKey: text("cache_key").primaryKey(),
  boardKey: text("board_key").notNull(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  overview: text("overview").notNull().default(""),
  happened: text("happened").notNull().default(""),
  whyHot: text("why_hot").notNull().default(""),
  views: text("views").notNull().default(""),
  pointsJson: text("points_json").notNull().default("[]"),
  sourcesJson: text("sources_json").notNull().default("[]"),
  model: text("model").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

// Pushes from scheduled tasks (AI daily/weekly digest, source health checks)
// delivered through the receiveDigest action.
export const digests = sqliteTable("digests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["daily", "weekly", "health", "custom"] })
    .notNull()
    .default("custom"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at").notNull(),
});
