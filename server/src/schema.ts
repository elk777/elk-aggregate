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
  // 单源下线开关与健康统计（源健康面板用）。
  disabled: integer("disabled").notNull().default(0),
  failureCount: integer("failure_count").notNull().default(0),
  lastSuccessAt: integer("last_success_at"),
  lastAttemptAt: integer("last_attempt_at"),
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
  // 大事里提到的榜单条目（JSON）：点开可跳对应榜单条目详情页。
  itemsJson: text("items_json").notNull().default("[]"),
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
  // 结构化订阅类型：普通关键词 / 行业 / 公司 / 人物（匹配口径见 actions）。
  entityType: text("entity_type", { enum: ["keyword", "industry", "company", "person"] })
    .notNull()
    .default("keyword"),
  // 触发方式：名次内 / 排名跃升 / 多平台共振 / 任一。
  triggerType: text("trigger_type", { enum: ["rank", "jump", "resonance", "any"] })
    .notNull()
    .default("rank"),
  jumpThreshold: integer("jump_threshold").notNull().default(10),
  resonanceBoards: integer("resonance_boards").notNull().default(3),
  // 夜间静默（上海时间小时，跨夜如 23→7）：静默期只记站内预警、不站外推送。
  quietEnabled: integer("quiet_enabled").notNull().default(0),
  quietStart: integer("quiet_start").notNull().default(23),
  quietEnd: integer("quiet_end").notNull().default(7),
  pushEnabled: integer("push_enabled").notNull().default(1),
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
  trigger: text("trigger").notNull().default("rank"),
  detail: text("detail").notNull().default(""),
  pushStatus: text("push_status").notNull().default(""),
});

// 个人频道等站主偏好：单行 JSON（关注的榜单 key 列表等）。
export const userPrefs = sqliteTable("user_prefs", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull().default("{}"),
});

// 历史索引：每个榜单条目首次/最近上榜、最佳名次、被快照记录次数。
// 快照只保留近 30 天（7 天内细粒度、更早每天一份），历史索引长期保留，
// 支撑「关键词历史上出现几次、第一次什么时候上榜」的搜索。
export const itemHistory = sqliteTable("item_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  boardKey: text("board_key").notNull(),
  title: text("title").notNull(),
  url: text("url").notNull().default(""),
  firstSeenAt: integer("first_seen_at").notNull(),
  lastSeenAt: integer("last_seen_at").notNull(),
  bestRank: integer("best_rank").notNull(),
  appearances: integer("appearances").notNull().default(1),
});

// AI 概述反馈：详情页「有用 / 没用」，同一条只留最新一次评价。
export const summaryFeedback = sqliteTable("summary_feedback", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  boardKey: text("board_key").notNull(),
  title: text("title").notNull(),
  url: text("url").notNull().default(""),
  rating: integer("rating").notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

// 事件人工修正：把误聚的条目移出事件（exclude_item）或改事件标题（rename）。
export const eventCorrections = sqliteTable("event_corrections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["exclude_item", "rename"] }).notNull(),
  eventTitle: text("event_title").notNull().default(""),
  boardKey: text("board_key").notNull().default(""),
  itemTitle: text("item_title").notNull().default(""),
  newTitle: text("new_title").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

// PWA Web Push 订阅（独立部署时浏览器注册；站外推送另支持 webhook）。
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull().default(""),
  auth: text("auth").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});
