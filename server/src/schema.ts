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

// 趋势历史：每次刷新（间隔至少约 12 分钟）给每张榜存一份前 20 名快照
// （标题/排名/热度/热度数值），保留近 8 天。排名升降与详情页近 7 天
// 曲线都从这里算；历史从上线后开始积累，不回填不存在的数据。
export const snapshots = sqliteTable("snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  boardKey: text("board_key").notNull(),
  capturedAt: integer("captured_at").notNull(),
  itemsJson: text("items_json").notNull().default("[]"),
});

// 订阅预警：站主按关键词订阅（可限定榜单与名次上限），每次刷新后
// 扫描榜单，命中生成站内预警（同一订阅+榜单+标题每天只报一次）。
export const subscriptions = sqliteTable("subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  keyword: text("keyword").notNull(),
  // 空字符串 = 全部榜单。
  boardKey: text("board_key").notNull().default(""),
  maxRank: integer("max_rank").notNull().default(10),
  enabled: integer("enabled").notNull().default(1),
  createdAt: integer("created_at").notNull(),
});

export const alerts = sqliteTable("alerts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subscriptionId: integer("subscription_id").notNull(),
  keyword: text("keyword").notNull(),
  boardKey: text("board_key").notNull(),
  boardName: text("board_name").notNull(),
  title: text("title").notNull(),
  rank: integer("rank").notNull(),
  url: text("url").notNull(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  createdAt: integer("created_at").notNull(),
  readAt: integer("read_at"),
});

// 个人频道等站主偏好：单行 JSON（关注的榜单 key 列表等）。
export const userPrefs = sqliteTable("user_prefs", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull().default("{}"),
});
