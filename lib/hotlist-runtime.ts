// Next.js 全栈版服务端运行时（Node runtime）：App Router 的
// app/actions/route.ts 与 instrumentation.ts 共用这一层，原样运行
// server/src/actions.ts 的全部榜单动作。前端页面、/actions 接口、
// 定时任务、SQLite 数据库都在同一个 Next.js 工程里一起部署，
// 域名由环境变量 PUBLIC_API_BASE_URL 决定（见 README）。
//
// 与 Muse 运行时的对应关系：
// - ctx.db              -> better-sqlite3 + drizzle，数据库文件 DATABASE_PATH
// - ctx.viewer.isOwner  -> 请求头 x-owner-token 与环境变量 OWNER_TOKEN
//                          一致即站主；没配 OWNER_TOKEN 时所有人都是站主
//                          （只适合本机/内网，公网部署务必配置）
// - ctx.executePrivileged -> 直接调用 server/src/privileged.ts 的处理器
//                          （AI 中转站、36氪/快手/魔搭 curl 直连）
// - ctx.tool.web_search -> SEARCH_PROVIDER 配置的搜索（默认 DuckDuckGo
//                          免费通道，也可配 brave/tavily 的 key）
// - 定时任务            -> instrumentation.ts 启动的进程内定时器
//                          （分级刷新/预热/AI 大事/源巡检）
// - ctx.invalidateQueries -> Next 版无跨端推送，前端靠轮询刷新，空操作
import Database from "better-sqlite3";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { Actions } from "../server/src/actions";
import { aiHandlers } from "../server/src/privileged";
import * as schema from "../server/src/schema";
import { publicApiBaseUrl } from "./env";

const ROOT = process.env.APP_ROOT ?? process.cwd();

function databasePath(): string {
  const configured = (process.env.DATABASE_PATH ?? "").trim();
  if (configured) return configured;
  // 本地已有 Muse 的 app.db 就直接复用（概述缓存/历史快照都在里面），
  // 全新克隆没有现成数据库时落到 data/app.db。
  const existing = join(ROOT, "app.db");
  return existsSync(existing) ? existing : join(ROOT, "data", "app.db");
}

function ownerToken(): string {
  return (process.env.OWNER_TOKEN ?? "").trim();
}

// Next dev 热更新与 instrumentation/路由分开打包时模块可能被加载多次，
// 数据库连接、限流桶、定时任务都挂 globalThis，保证进程内只有一份。
interface RuntimeState {
  db?: BetterSQLite3Database<typeof schema>;
  schedulerStarted?: boolean;
  rateBuckets: Map<string, { count: number; resetAt: number }>;
}
const globalState = globalThis as typeof globalThis & {
  __hotlistRuntime?: RuntimeState;
};
const state: RuntimeState = (globalState.__hotlistRuntime ??= {
  rateBuckets: new Map(),
});

// ---------- 数据库与迁移 ----------
function getDb(): BetterSQLite3Database<typeof schema> {
  if (state.db) return state.db;
  const path = databasePath();
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  runMigrations(sqlite);
  state.db = drizzle(sqlite, { schema });
  console.log(`[next] 数据库已打开：${path}`);
  return state.db;
}

function runMigrations(sqlite: Database.Database): void {
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS _standalone_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const applied = new Set(
    (
      sqlite
        .prepare("SELECT name FROM _standalone_migrations")
        .all() as { name: string }[]
    ).map((row) => row.name),
  );
  const files = readdirSync(join(ROOT, "drizzle"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  // 从 Muse 拷过来的现成 app.db：表都在但没有迁移记录，全部标记已应用。
  const hasBoards = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='boards'",
    )
    .get();
  if (hasBoards && applied.size === 0) {
    const mark = sqlite.prepare(
      "INSERT OR IGNORE INTO _standalone_migrations (name, applied_at) VALUES (?, ?)",
    );
    for (const file of files) mark.run(file, Date.now());
    console.log(`[db] 检测到已有数据库，${files.length} 个迁移标记为已应用`);
    return;
  }
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(ROOT, "drizzle", file), "utf8");
    const statements = sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    const apply = sqlite.transaction(() => {
      for (const statement of statements) sqlite.exec(statement);
      sqlite
        .prepare(
          "INSERT INTO _standalone_migrations (name, applied_at) VALUES (?, ?)",
        )
        .run(file, Date.now());
    });
    apply();
    console.log(`[db] 迁移已应用：${file}`);
  }
}

// ---------- 特权通道（AI 调用 / curl 直连） ----------
type PrivilegedEntry = {
  contract: {
    name: string;
    request: { parse: (v: unknown) => unknown };
    response: { parse: (v: unknown) => unknown };
  };
  handler: (args: never) => Promise<unknown>;
};
const privilegedByName = new Map<string, PrivilegedEntry>(
  (aiHandlers.entries as unknown as PrivilegedEntry[]).map((entry) => [
    entry.contract.name,
    entry,
  ]),
);

async function executePrivileged(
  contract: PrivilegedEntry["contract"],
  args: unknown,
): Promise<unknown> {
  const entry = privilegedByName.get(contract.name);
  if (!entry) throw new Error(`未知特权通道：${contract.name}`);
  const parsedArgs = entry.contract.request.parse(args);
  const result = await entry.handler(parsedArgs as never);
  return entry.contract.response.parse(result);
}

// ---------- 参考材料搜索（AI 概述打底） ----------
interface SearchResult {
  title: string;
  snippet: string;
  url: string;
  published_at?: string;
}

async function webSearch(
  query: string,
): Promise<{ content: { results: SearchResult[] } }> {
  const provider = (process.env.SEARCH_PROVIDER ?? "duckduckgo")
    .trim()
    .toLowerCase();
  const apiKey = (process.env.SEARCH_API_KEY ?? "").trim();
  const empty = { content: { results: [] as SearchResult[] } };
  try {
    if (provider === "brave" && apiKey) {
      const res = await fetch(
        `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8&search_lang=zh-hans`,
        {
          headers: { "x-subscription-token": apiKey, accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!res.ok) return empty;
      const payload = (await res.json()) as {
        web?: {
          results?: {
            title?: string;
            description?: string;
            url?: string;
            page_age?: string;
          }[];
        };
      };
      return {
        content: {
          results: (payload.web?.results ?? []).map((r) => ({
            title: r.title ?? "",
            snippet: r.description ?? "",
            url: r.url ?? "",
            published_at: r.page_age ?? "",
          })),
        },
      };
    }
    if (provider === "tavily" && apiKey) {
      const res = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          api_key: apiKey,
          query,
          max_results: 8,
          search_depth: "basic",
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return empty;
      const payload = (await res.json()) as {
        results?: { title?: string; content?: string; url?: string }[];
      };
      return {
        content: {
          results: (payload.results ?? []).map((r) => ({
            title: r.title ?? "",
            snippet: r.content ?? "",
            url: r.url ?? "",
          })),
        },
      };
    }
    // 默认免费通道：DuckDuckGo HTML 结果页。搜不到就返回空，概述只凭
    // 标题生成并明说材料不足（提示词已约束），不编造。
    const res = await fetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=cn-zh`,
      {
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) return empty;
    const html = await res.text();
    const results: SearchResult[] = [];
    const strip = (s: string) =>
      s
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    const linkRe =
      /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    for (const match of html.matchAll(linkRe)) {
      let url = match[1] ?? "";
      const uddg = /[?&]uddg=([^&]+)/.exec(url);
      if (uddg?.[1]) url = decodeURIComponent(uddg[1]);
      if (!url.startsWith("http")) continue;
      results.push({
        title: strip(match[2] ?? ""),
        snippet: strip(match[3] ?? ""),
        url,
      });
      if (results.length >= 8) break;
    }
    return { content: { results } };
  } catch {
    return empty;
  }
}

// ---------- 动作调用上下文 ----------
export function isOwnerRequest(req: Request): boolean {
  const token = ownerToken();
  if (!token) return true;
  const given = req.headers.get("x-owner-token") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function makeCtx(isOwner: boolean) {
  const db = getDb();
  return {
    slug: "ke-shua-xin-re-bang-nextjs",
    invocationId: crypto.randomUUID(),
    spaceDir: ROOT,
    db: () => db,
    viewer: {
      source: "local" as const,
      authenticated: true as const,
      spaceSlug: "ke-shua-xin-re-bang-nextjs",
      userId: isOwner ? "owner" : "guest",
      ownerUserId: "owner",
      isOwner,
    },
    blobs: {
      put: async () => {
        throw new Error("Next.js 版未启用 blobs");
      },
      getUrl: async () => {
        throw new Error("Next.js 版未启用 blobs");
      },
      head: async () => null,
    },
    executePrivileged,
    tool: { web_search: (query: string) => webSearch(query) },
    agent: {
      spawnTask: async () => ({
        ok: false as const,
        error: "Next.js 版无 agent 通道",
      }),
      send: async () => ({
        ok: false as const,
        error: "Next.js 版无 agent 通道",
      }),
      status: async () => ({ taskId: "", status: "not_found" as const }),
    },
    inference: {
      complete: async () => {
        throw new Error("Next.js 版走 AI_BASE_URL 中转站，不用内置推理");
      },
    },
    emit: () => undefined,
    invalidateQueries: () => undefined,
  };
}

type ActionDef = {
  request: { parse: (v: unknown) => unknown };
  response: { parse: (v: unknown) => unknown };
  handler: (ctx: never, args: never) => Promise<unknown>;
};
const actionMap = Actions as unknown as Record<string, ActionDef>;

export function hasAction(name: string): boolean {
  return name in actionMap;
}

export async function callAction(
  name: string,
  args: unknown,
  isOwner: boolean,
): Promise<unknown> {
  const def = actionMap[name];
  if (!def) throw new Error(`未知接口：${name}`);
  const parsedArgs = def.request.parse(args ?? {});
  const result = await def.handler(
    makeCtx(isOwner) as never,
    parsedArgs as never,
  );
  return def.response.parse(result);
}

// 简单限流：每 IP 每分钟 240 次接口调用，挡住脚本刷接口。
export function rateLimited(ip: string): boolean {
  const now = Date.now();
  const bucket = state.rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    state.rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > 240;
}

export function healthInfo() {
  return {
    ok: true,
    name: "知热",
    englishName: "ZhiRe",
    framework: "Next.js",
    time: new Date().toISOString(),
    apiBaseUrl: publicApiBaseUrl() || "(同源)",
    ownerTokenConfigured: Boolean(ownerToken()),
  };
}

// ---------- 定时任务（替代 Muse 的 managedCronJobs） ----------
function shanghaiParts(now = new Date()): {
  weekday: string;
  hour: number;
  minute: number;
  dateKey: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return {
    weekday: get("weekday"),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

export function startScheduler(): void {
  if (state.schedulerStarted) return;
  if (process.env.ENABLE_SCHEDULER === "false") {
    console.log("[cron] ENABLE_SCHEDULER=false，定时任务已关闭");
    return;
  }
  state.schedulerStarted = true;
  const run = (label: string, name: string, args: unknown) => {
    callAction(name, args, true)
      .then((r) =>
        console.log(`[cron] ${label} 完成`, JSON.stringify(r).slice(0, 200)),
      )
      .catch((e) =>
        console.error(
          `[cron] ${label} 失败：${e instanceof Error ? e.message : String(e)}`,
        ),
      );
  };
  // 分级到期刷新：每 5 分钟只刷到期的榜（与 Muse 定时任务一致）。
  setTimeout(
    () => run("到期刷新", "refreshBoards", { force: true, mode: "due" }),
    15_000,
  ).unref();
  setInterval(
    () => run("到期刷新", "refreshBoards", { force: true, mode: "due" }),
    5 * 60 * 1000,
  ).unref();
  // AI 概述预热：每 15 分钟一轮。启动后 60 秒先跑一轮（等 15 秒那次到期刷新先把榜单拉回来），
  // 否则重建后缓存是空的，访客在第一轮预热前点开详情页都看不到概述。
  setTimeout(
    () => run("概述预热", "prewarmSummaries", { maxItems: 12 }),
    60_000,
  ).unref();
  setInterval(
    () => run("概述预热", "prewarmSummaries", { maxItems: 12 }),
    15 * 60 * 1000,
  ).unref();
  // AI 大事：每日 08:00、每周一 08:30、源巡检每周一 09:00（上海时间）。
  const fired = new Set<string>();
  setInterval(() => {
    const { weekday, hour, minute, dateKey } = shanghaiParts();
    const jobs: [string, string, boolean][] = [
      ["daily", "AI 每日大事", hour === 8 && minute === 0],
      ["weekly", "AI 每周大事", weekday === "Mon" && hour === 8 && minute === 30],
      ["health", "源巡检", weekday === "Mon" && hour === 9 && minute === 0],
    ];
    for (const [kind, label, due] of jobs) {
      const key = `${dateKey}:${kind}`;
      if (due && !fired.has(key)) {
        fired.add(key);
        run(label, "generateDigest", { kind, force: false });
      }
    }
    if (fired.size > 64) fired.clear();
  }, 30_000).unref();
  console.log(
    "[cron] 定时任务已启动：5 分钟到期刷新 / 15 分钟预热 / 每日·每周大事",
  );
  if (!ownerToken()) {
    console.warn(
      "[next] 警告：未配置 OWNER_TOKEN，所有访客都拥有站主权限（可改订阅、生成 AI 大事）。公网部署请在 .env 里设置 OWNER_TOKEN。",
    );
  }
}
