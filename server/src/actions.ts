// 可刷新热榜 — 多路数据源 + 服务端缓存 + 定时任务接收接口。
//
// 覆盖目标：v3 方案圈定的 59 个榜单入口（PLAN_CATALOG）。路由规则（用户定）：
// vvhan 还在更新的源用 vvhan，停更或没提供的换自建；AI/科技优先官方免费源。
// - vvhan: https://hot-api.vhan.eu.org/v2?type=all / ?type=<key>
// - 自建直连：按 DailyHotApi 的方式在服务端直接抓各平台公开接口/页面
// - 官方源：GitHub/Hugging Face/arXiv/HN/官方 RSS 等免费官方通道
// - 中转：个别源直连被拦时走 DailyHotApi / NewsNow 公共实例（卡片标注）
// - 无可靠免费路由的入口（小红书/微信/淘宝/京东/Reddit/YouTube 6 个）只做外链占位并写明原因。
// 判断 vvhan 是否停更：update_time 距今超过 24 小时即视为停更，
// 自动切自建；vvhan 恢复更新后会自动切回。只存标题、排名、热度、链接。

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, isNull, like, lt, or } from "drizzle-orm";
import { aiContracts } from "@space/privileged";
import * as schema from "./schema";

const VVHAN_BASE = "https://hot-api.vhan.eu.org/v2";
const CACHE_TTL_MS = 5 * 60 * 1000;
const AUTO_REFRESH_MS = 15 * 60 * 1000;
const ANTI_SPAM_MS = 30 * 1000;
const VVHAN_FRESH_MS = 24 * 60 * 60 * 1000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// 原定 9 源：抖音/IT之家 vvhan 在更；微博/百度/知乎/36氪 vvhan 已停更、
// B站/虎扑/豆瓣 vvhan 没提供，这 7 个走自建直连（vvhan 恢复则自动切回）。
const PINNED_ORDER = [
  "wbHot",
  "douyinHot",
  "baiduRD",
  "zhihuHot",
  "bili",
  "hupu",
  "douban",
  "36Ke",
  "itNews",
];

// v3 方案圈定的 59 个榜单入口。externalUrl+reason 表示无可靠免费路由、
// 只做外链占位；其余入口都有取数通道（vvhan/自建/官方/中转）。
// GitHub 天榜在 AI 与科技两类共用同一采集器，占两个入口、一个榜。
interface PlanEntry {
  key: string;
  name: string;
  subtitle: string;
  category: string;
  externalUrl?: string;
  reason?: string;
}

const PLAN_CATALOG: PlanEntry[] = [
  // 综合社交（全部，10）
  { key: "wbHot", name: "微博", subtitle: "热搜榜", category: "综合社交" },
  { key: "baiduRD", name: "百度", subtitle: "热点", category: "综合社交" },
  { key: "douyinHot", name: "抖音", subtitle: "热点榜", category: "综合社交" },
  { key: "toutiao", name: "今日头条", subtitle: "热榜", category: "综合社交" },
  { key: "zhihuHot", name: "知乎", subtitle: "热榜", category: "综合社交" },
  { key: "kuaishou", name: "快手", subtitle: "热榜", category: "综合社交" },
  {
    key: "xiaohongshu", name: "小红书", subtitle: "热点", category: "综合社交",
    externalUrl: "https://www.xiaohongshu.com/explore",
    reason: "无公开热点接口，发现页需登录态，60s 中转已报错（500），网上只有付费接口，按免费要求先外链。",
  },
  {
    key: "weixin", name: "微信搜一搜", subtitle: "热词", category: "综合社交",
    externalUrl: "https://weixin.sogou.com/",
    reason: "微信 API 只管自有公众号/小程序；今日热榜的微信24h热文榜已停更（2026-09-22），其余只有付费接口，先外链。",
  },
  { key: "doubanGroup", name: "豆瓣", subtitle: "讨论精选", category: "综合社交" },
  { key: "tieba", name: "贴吧", subtitle: "热议榜", category: "综合社交" },
  // 视频娱乐（P0+P1，4）
  { key: "bili", name: "B站", subtitle: "热门视频", category: "视频娱乐" },
  { key: "wbEnt", name: "微博", subtitle: "文娱榜（热搜文娱类）", category: "视频娱乐" },
  { key: "maoyan", name: "猫眼", subtitle: "实时票房", category: "视频娱乐" },
  { key: "douban", name: "豆瓣", subtitle: "热门电影", category: "视频娱乐" },
  // AI 领域（全部，14）
  { key: "ghDaily", name: "GitHub", subtitle: "Trending 天榜", category: "AI" },
  { key: "ghWeekly", name: "GitHub", subtitle: "Trending 周榜", category: "AI" },
  { key: "ghAi", name: "GitHub", subtitle: "AI 主题榜", category: "AI" },
  { key: "hfModels", name: "Hugging Face", subtitle: "模型趋势", category: "AI" },
  { key: "hfPapers", name: "Hugging Face", subtitle: "每日论文", category: "AI" },
  { key: "arxiv", name: "arXiv", subtitle: "cs.AI 最新", category: "AI" },
  // 原站 paperswithcode.com 已下线；这里接复活版 paperswithcode.co 的公开 API。
  { key: "pwc", name: "Papers With Code", subtitle: "热门论文 · 复活版", category: "AI" },
  { key: "phAi", name: "Product Hunt", subtitle: "AI 类产品", category: "AI" },
  { key: "jiqizhixin", name: "机器之心", subtitle: "最新资讯", category: "AI" },
  { key: "qbitai", name: "量子位", subtitle: "最新资讯", category: "AI" },
  { key: "aibase", name: "AIbase", subtitle: "AI 资讯", category: "AI" },
  { key: "modelscope", name: "魔搭 ModelScope", subtitle: "热门模型", category: "AI" },
  { key: "labs", name: "头部实验室博客", subtitle: "OpenAI/DeepMind/Google AI", category: "AI" },
  { key: "hnAi", name: "Hacker News", subtitle: "AI 筛选", category: "AI" },
  // 科技领域（全部，10）
  { key: "36Ke", name: "36氪", subtitle: "24小时热榜", category: "科技" },
  { key: "huxiu", name: "虎嗅", subtitle: "最新资讯", category: "科技" },
  { key: "itNews", name: "IT之家", subtitle: "最新资讯", category: "科技" },
  { key: "juejin", name: "掘金", subtitle: "文章热榜", category: "科技" },
  { key: "csdn", name: "CSDN", subtitle: "热榜", category: "科技" },
  { key: "oschina", name: "开源中国", subtitle: "最新资讯", category: "科技" },
  { key: "v2ex", name: "V2EX", subtitle: "热门主题", category: "科技" },
  { key: "ghDaily", name: "GitHub", subtitle: "Trending 全语言", category: "科技" },
  { key: "hn", name: "Hacker News", subtitle: "热门", category: "科技" },
  { key: "ph", name: "Product Hunt", subtitle: "今日产品", category: "科技" },
  // 财经商业（P0+P1，7）
  { key: "cls", name: "财联社", subtitle: "电报快讯", category: "财经" },
  { key: "jin10", name: "金十数据", subtitle: "快讯", category: "财经" },
  { key: "xueqiu", name: "雪球", subtitle: "热门股票", category: "财经" },
  { key: "eastmoney", name: "东方财富", subtitle: "快讯", category: "财经" },
  { key: "ths", name: "同花顺", subtitle: "快讯", category: "财经" },
  { key: "wallstreetcn", name: "华尔街见闻", subtitle: "快讯", category: "财经" },
  { key: "yicai", name: "第一财经", subtitle: "最新资讯", category: "财经" },
  // 体育游戏（P0+P1，5）
  { key: "hupu", name: "虎扑", subtitle: "步行街热帖", category: "体育游戏" },
  { key: "dongqiudi", name: "懂球帝", subtitle: "最新资讯", category: "体育游戏" },
  { key: "zhibo8", name: "直播吧", subtitle: "最新资讯", category: "体育游戏" },
  { key: "taptap", name: "TapTap", subtitle: "安卓热门榜", category: "体育游戏" },
  { key: "steam", name: "Steam", subtitle: "热销榜", category: "体育游戏" },
  // 生活消费（仅 P1，5）
  { key: "smzdm", name: "什么值得买", subtitle: "最新推荐", category: "生活消费" },
  {
    key: "taobao", name: "淘宝", subtitle: "热搜", category: "生活消费",
    externalUrl: "https://www.taobao.com/",
    reason: "开放平台不给全网热搜榜；网上只有今日热榜/今日热卖的热销榜中转（带货链接、非热搜），未采用，先外链。",
  },
  {
    key: "jd", name: "京东", subtitle: "热搜", category: "生活消费",
    externalUrl: "https://www.jd.com/",
    reason: "开放平台不给全网热搜榜；网上只有今日热榜的实时热销榜中转（带货链接、非热搜），未采用，先外链。",
  },
  { key: "autohome", name: "汽车之家", subtitle: "最新资讯", category: "生活消费" },
  { key: "dongchedi", name: "懂车帝", subtitle: "热门内容", category: "生活消费" },
  // 国际（P0+P1，4）
  { key: "gtrends", name: "Google Trends", subtitle: "台湾每日热搜", category: "国际" },
  { key: "xTrends", name: "X", subtitle: "全球趋势", category: "国际" },
  {
    key: "reddit", name: "Reddit", subtitle: "热门", category: "国际",
    externalUrl: "https://www.reddit.com/r/popular/",
    reason: "Reddit 已于 2026-11 下线 RSS，公开 JSON 被拦截（403），新 API 已停止接受申请，先外链。",
  },
  {
    key: "youtube", name: "YouTube", subtitle: "Trending", category: "国际",
    externalUrl: "https://www.youtube.com/feed/trending",
    reason: "Trending 页未登录不返回榜单，Data API 需 key 并守配额，免费中转（Invidious 等）实测均不可用，先外链。",
  },
];

const itemSchema = z.object({
  rank: z.number(),
  title: z.string(),
  hot: z.string(),
  url: z.string(),
  // 入库时算好的旧名次（与上一轮榜单对比），取数通道不用填。
  prevRank: z.number().nullable().optional(),
});

// 榜单卡片条目多带 prevRank：与上一次快照（约 15 分钟前）对比的旧名次，
// null = 上次不在前 20（新上榜或趋势记录刚开始积累）。
const boardItemSchema = itemSchema.extend({
  prevRank: z.number().nullable(),
});

const boardSchema = z.object({
  key: z.string(),
  name: z.string(),
  subtitle: z.string(),
  updateTime: z.string(),
  fetchedAt: z.number(),
  status: z.enum(["ok", "error"]),
  lastError: z.string().nullable(),
  pinned: z.boolean(),
  source: z.enum(["vvhan", "self", "dailyhot", "official", "newsnow", "trends24"]),
  // 按源标注：更新节奏、右侧数字口径、多久没更新算停更（低频源不误报）。
  cadence: z.string(),
  hotLabel: z.string(),
  staleAfterMs: z.number(),
  totalItems: z.number(),
  items: z.array(boardItemSchema),
});

type BoardOut = z.infer<typeof boardSchema>;
type Item = z.infer<typeof itemSchema>;
type BoardSource = "vvhan" | "self" | "dailyhot" | "official" | "newsnow" | "trends24";

// 每张卡的更新节奏 / 热度口径 / 停更阈值。低频源（Product Hunt 日更、
// GitHub 周榜、arXiv 工作日、实验室博客不定期）阈值放宽，不再被统一
// 24 小时误标「上游已停更」；hotLabel 说明右侧数字是什么。
interface BoardMeta { cadence: string; hotLabel: string; staleHours: number }
const BOARD_META: Record<string, BoardMeta> = {
  wbHot: { cadence: "实时榜", hotLabel: "热度值", staleHours: 24 },
  douyinHot: { cadence: "实时榜", hotLabel: "热度值", staleHours: 24 },
  baiduRD: { cadence: "实时榜", hotLabel: "", staleHours: 24 },
  zhihuHot: { cadence: "实时榜", hotLabel: "热度", staleHours: 24 },
  bili: { cadence: "实时榜", hotLabel: "播放量", staleHours: 24 },
  hupu: { cadence: "实时榜", hotLabel: "回复数", staleHours: 24 },
  douban: { cadence: "慢变榜", hotLabel: "评分", staleHours: 72 },
  "36Ke": { cadence: "24小时热榜", hotLabel: "阅读量", staleHours: 24 },
  itNews: { cadence: "资讯流", hotLabel: "", staleHours: 24 },
  toutiao: { cadence: "实时榜", hotLabel: "热度值", staleHours: 24 },
  kuaishou: { cadence: "实时榜", hotLabel: "热度值", staleHours: 24 },
  wbEnt: { cadence: "实时榜", hotLabel: "热度值", staleHours: 24 },
  maoyan: { cadence: "实时票房", hotLabel: "今日票房", staleHours: 24 },
  ghDaily: { cadence: "每日更新", hotLabel: "星标增量", staleHours: 48 },
  ghWeekly: { cadence: "每周更新", hotLabel: "星标增量", staleHours: 192 },
  ghAi: { cadence: "近30天新仓", hotLabel: "总星标", staleHours: 72 },
  hfModels: { cadence: "趋势榜", hotLabel: "下载量", staleHours: 48 },
  hfPapers: { cadence: "每日论文", hotLabel: "点赞数", staleHours: 72 },
  arxiv: { cadence: "工作日更新", hotLabel: "", staleHours: 120 },
  pwc: { cadence: "每小时重算", hotLabel: "24h星标增量", staleHours: 48 },
  ph: { cadence: "每日更新", hotLabel: "", staleHours: 72 },
  phAi: { cadence: "每日更新", hotLabel: "", staleHours: 72 },
  modelscope: { cadence: "趋势榜", hotLabel: "下载量", staleHours: 72 },
  labs: { cadence: "不定期更新", hotLabel: "来源", staleHours: 240 },
  hn: { cadence: "实时榜", hotLabel: "分数", staleHours: 24 },
  hnAi: { cadence: "实时榜", hotLabel: "分数", staleHours: 24 },
  juejin: { cadence: "热榜", hotLabel: "阅读量", staleHours: 24 },
  csdn: { cadence: "热榜", hotLabel: "热度分", staleHours: 24 },
  v2ex: { cadence: "实时榜", hotLabel: "回复数", staleHours: 24 },
  cls: { cadence: "快讯流", hotLabel: "", staleHours: 72 },
  jin10: { cadence: "快讯流", hotLabel: "", staleHours: 72 },
  xueqiu: { cadence: "热门股票", hotLabel: "涨跌幅", staleHours: 72 },
  eastmoney: { cadence: "快讯流", hotLabel: "", staleHours: 72 },
  ths: { cadence: "快讯流", hotLabel: "", staleHours: 72 },
  wallstreetcn: { cadence: "快讯流", hotLabel: "", staleHours: 72 },
  yicai: { cadence: "资讯流", hotLabel: "", staleHours: 72 },
  taptap: { cadence: "慢变榜", hotLabel: "", staleHours: 72 },
  steam: { cadence: "热销榜", hotLabel: "价格", staleHours: 72 },
  gtrends: { cadence: "每日热搜", hotLabel: "搜索量级", staleHours: 72 },
  xTrends: { cadence: "每小时更新", hotLabel: "推文量", staleHours: 48 },
};
function boardMeta(key: string): BoardMeta {
  return BOARD_META[key] ?? { cadence: "资讯流", hotLabel: "", staleHours: 24 };
}

interface UpstreamItem {
  type?: unknown;
  title?: unknown;
  hot?: unknown;
  url?: unknown;
  mobil_url?: unknown;
  index?: unknown;
}
interface UpstreamBoard {
  name?: unknown;
  subtitle?: unknown;
  update_time?: unknown;
  data?: unknown;
  success?: unknown;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function asNumber(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parseUpdateTime(s: string): number {
  if (!s) return 0;
  const t = Date.parse(`${s.replace(" ", "T")}+08:00`);
  return Number.isFinite(t) ? t : 0;
}

function shanghaiNowText(ts: number): string {
  return new Date(ts + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ");
}

function formatHot(n: number): string {
  if (!n) return "";
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1).replace(/\.0$/, "")}万`;
  return String(Math.round(n));
}

async function fetchText(
  url: string,
  opts: {
    referer?: string;
    origin?: string;
    method?: string;
    body?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    // 只读前 N 字节就停：虎嗅 RSS 全量 2.5MB、TapTap 页面 530KB，
    // 需要的条目都在前面，读全量只会拖慢刷新甚至超时。
    maxBytes?: number;
  } = {},
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      method: opts.method ?? "GET",
      body: opts.body,
      headers: {
        "user-agent": UA,
        ...(opts.referer ? { referer: opts.referer } : {}),
        ...(opts.origin ? { origin: opts.origin } : {}),
        ...(opts.body ? { "content-type": "application/json" } : {}),
        ...(opts.headers ?? {}),
      },
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`上游接口 HTTP ${res.status}`);
    }
    if (opts.maxBytes && res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
        if (total >= opts.maxBytes) {
          await reader.cancel().catch(() => undefined);
          break;
        }
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return new TextDecoder().decode(merged);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(
  url: string,
  opts: {
    referer?: string;
    origin?: string;
    method?: string;
    body?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {},
): Promise<unknown> {
  const text = await fetchText(url, opts);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("上游接口返回了非 JSON 内容");
  }
}

// ---------- vvhan 路 ----------

function cleanHot(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/undefined|NaN/g, "").trim();
  return /^\d/.test(cleaned) || /[^\d.万亿评论喜欢]/.test(cleaned) ? cleaned : "";
}

function parseVvhanItems(data: unknown): Item[] {
  if (!Array.isArray(data)) return [];
  const items: Item[] = [];
  for (const raw of data as UpstreamItem[]) {
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const url =
      typeof raw.url === "string" && raw.url
        ? raw.url
        : typeof raw.mobil_url === "string"
          ? raw.mobil_url
          : "";
    if (!title || !url) continue;
    const rankNum = Number(raw.index);
    items.push({
      rank: Number.isFinite(rankNum) && rankNum > 0 ? rankNum : items.length + 1,
      title,
      hot: cleanHot(raw.hot),
      url,
    });
  }
  return items.sort((a, b) => a.rank - b.rank);
}

function vvhanBoardKey(board: UpstreamBoard): string | null {
  if (Array.isArray(board.data)) {
    const first = board.data[0] as UpstreamItem | undefined;
    if (first && typeof first.type === "string" && first.type) return first.type;
  }
  return null;
}

function vvhanBoardFresh(board: UpstreamBoard): boolean {
  const updatedAt = parseUpdateTime(asString(board.update_time));
  return updatedAt > 0 && Date.now() - updatedAt <= VVHAN_FRESH_MS;
}

// ---------- 自建直连路（DailyHotApi 方式，直接抓各平台接口） ----------

interface SelfFetchResult {
  items: Item[];
  // 榜单自身的更新时间（上海时间文本）；缺省用抓取时间。
  updateTime?: string;
  // 实际取数通道；缺省 self，36氪走 DailyHotApi 公共实例时为 dailyhot。
  source?: BoardSource;
  // 刷新结果提示里用的名字；缺省用 name。
  noteName?: string;
}

interface SelfSource {
  name: string;
  subtitle: string;
  fetchItems: (ctx: Ctx) => Promise<SelfFetchResult>;
}

// 抖音改走官方接口直连优先（用户拿官方榜核对过，vvhan 只是转述官方榜且有延迟）；
// 直连失败时才回退 vvhan。其余源仍是 vvhan 在更优先、停更切自建。
const PREFER_SELF = new Set(["douyinHot"]);

const SELF_SOURCES: Record<string, SelfSource> = {
  wbHot: {
    name: "微博",
    subtitle: "热搜榜",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://weibo.com/ajax/side/hotSearch", {
          referer: "https://weibo.com/",
        }),
      );
      const realtime = asArray(asRecord(payload.data).realtime);
      const items: Item[] = [];
      for (const raw of realtime) {
        const r = asRecord(raw);
        const word = asString(r.word).trim();
        if (!word) continue;
        items.push({
          rank: items.length + 1,
          title: word,
          hot: formatHot(asNumber(r.num)),
          url: `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${word}#`)}`,
        });
        if (items.length >= 50) break;
      }
      return { items };
    },
  },
  zhihuHot: {
    name: "知乎",
    subtitle: "热榜",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://api.zhihu.com/topstory/hot-lists/total?limit=50", {
          referer: "https://www.zhihu.com/",
        }),
      );
      const items: Item[] = [];
      for (const raw of asArray(payload.data)) {
        const r = asRecord(raw);
        const target = asRecord(r.target);
        const title = asString(target.title).trim();
        // target.id 超出 JS 安全整数会被截断，改从 card_id / target.url 取字符串 ID。
        const cardId = asString(r.card_id).replace(/^[A-Z]_/, "");
        const urlId = asString(target.url).match(/\/(\d+)\/?$/)?.[1] ?? "";
        const id = /^\d+$/.test(cardId) ? cardId : urlId;
        if (!title || !id) continue;
        const url =
          target.type === "article"
            ? `https://zhuanlan.zhihu.com/p/${id}`
            : `https://www.zhihu.com/question/${id}`;
        items.push({
          rank: items.length + 1,
          title,
          hot: asString(r.detail_text).replace(/\s+/g, ""),
          url,
        });
        if (items.length >= 50) break;
      }
      return { items };
    },
  },
  baiduRD: {
    name: "百度",
    subtitle: "热点",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://top.baidu.com/api/board?platform=wise&tab=realtime", {
          referer: "https://top.baidu.com/",
        }),
      );
      const cards = asArray(asRecord(payload.data).cards);
      const groups = asArray(asRecord(cards[0]).content);
      const list = asArray(asRecord(groups[0]).content);
      const items: Item[] = [];
      for (const raw of list) {
        const r = asRecord(raw);
        if (r.isTop === true) continue;
        const word = asString(r.word).trim();
        const url = asString(r.url);
        if (!word || !url) continue;
        const index = asNumber(r.index);
        items.push({
          rank: index > 0 ? index : items.length + 1,
          title: word,
          hot: "",
          url,
        });
        if (items.length >= 50) break;
      }
      return { items: items.sort((a, b) => a.rank - b.rank) };
    },
  },
  "36Ke": {
    name: "36氪",
    subtitle: "24小时热榜",
    async fetchItems(ctx) {
      // 36氪官方 gateway 的 WAF 会重置服务端 fetch 连接（TLS 指纹，
      // curl 能通、fetch 不通），中转源又有几十分钟滞后。所以先走
      // 特权通道用 curl 直连官方接口，失败再回退 DailyHotApi 中转。
      try {
        const res = await ctx.executePrivileged(aiContracts.fetch36kr, {});
        if (!res.ok) throw new Error(res.error || "curl 直连失败");
        const payload = asRecord(JSON.parse(res.body) as unknown);
        const list = asArray(asRecord(payload.data).hotRankList);
        const items: Item[] = [];
        for (const raw of list) {
          const r = asRecord(raw);
          const material = asRecord(r.templateMaterial);
          const title = asString(material.widgetTitle).trim();
          const itemId = r.itemId ?? material.itemId;
          if (!title || (typeof itemId !== "number" && typeof itemId !== "string")) continue;
          items.push({
            rank: items.length + 1,
            title,
            hot: formatHot(asNumber(material.statRead)),
            url: `https://36kr.com/p/${itemId}`,
          });
          if (items.length >= 50) break;
        }
        if (items.length === 0) throw new Error("36氪直连未返回数据");
        return { items, noteName: "36氪（官方直连）" };
      } catch (directError) {
        const directMsg =
          directError instanceof Error ? directError.message : "未知错误";
        const payload = asRecord(await fetchJson("https://dailyhotapi.3yu3.top/36kr"));
        const updatedAt = Date.parse(asString(payload.updateTime));
        if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > VVHAN_FRESH_MS) {
          throw new Error("36氪中转源数据已停更");
        }
        const items: Item[] = [];
        for (const raw of asArray(payload.data)) {
          const r = asRecord(raw);
          const title = asString(r.title).trim();
          const url = asString(r.url);
          if (!title || !url) continue;
          // 中转源的 hot 是小整数、口径不明，不展示，避免误导。
          items.push({ rank: items.length + 1, title, hot: "", url });
          if (items.length >= 50) break;
        }
        if (items.length === 0) throw new Error("36氪中转源未返回数据");
        return {
          items,
          updateTime: shanghaiNowText(updatedAt),
          source: "dailyhot" as const,
          noteName: `36氪（DailyHotApi中转，直连失败：${directMsg.slice(0, 80)}）`,
        };
      }
    },
  },
  bili: {
    name: "B站",
    subtitle: "热门视频",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://api.bilibili.com/x/web-interface/popular?ps=50&pn=1", {
          referer: "https://www.bilibili.com/",
        }),
      );
      const list = asArray(asRecord(payload.data).list);
      const items: Item[] = [];
      for (const raw of list) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const bvid = asString(r.bvid);
        if (!title || !bvid) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: formatHot(asNumber(asRecord(r.stat).view)),
          url: `https://www.bilibili.com/video/${bvid}`,
        });
        if (items.length >= 50) break;
      }
      return { items };
    },
  },
  hupu: {
    name: "虎扑",
    subtitle: "步行街热帖",
    async fetchItems() {
      const html = await fetchText("https://bbs.hupu.com/all-gambia", {
        referer: "https://bbs.hupu.com/",
      });
      const pattern =
        /<a href="\/(\d+)\.html"[^>]*>\s*<span class="t-title">([^<]+)<\/span><\/a>\s*<span class="t-lights">[^<]*<\/span>\s*<span class="t-replies">([^<]*)<\/span>/g;
      const items: Item[] = [];
      const seen = new Set<string>();
      for (const match of html.matchAll(pattern)) {
        const id = match[1] ?? "";
        const title = (match[2] ?? "")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .trim();
        if (!id || !title || seen.has(id)) continue;
        seen.add(id);
        items.push({
          rank: items.length + 1,
          title,
          hot: (match[3] ?? "").trim(),
          url: `https://bbs.hupu.com/${id}.html`,
        });
        if (items.length >= 50) break;
      }
      return { items };
    },
  },
  douban: {
    name: "豆瓣",
    subtitle: "热门电影",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson(
          "https://m.douban.com/rexxar/api/v2/subject_collection/movie_hot/items?os=ios&for_mobile=1&start=0&count=50",
          { referer: "https://m.douban.com/" },
        ),
      );
      const list = asArray(payload.subject_collection_items);
      const items: Item[] = [];
      for (const raw of list) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const url = asString(r.url);
        if (!title || !url) continue;
        const rating = asNumber(asRecord(r.rating).value);
        items.push({
          rank: items.length + 1,
          title,
          hot: rating > 0 ? `评分 ${rating.toFixed(1)}` : "",
          url,
        });
        if (items.length >= 50) break;
      }
      return { items };
    },
  },
  douyinHot: {
    name: "抖音",
    subtitle: "热点榜",
    async fetchItems() {
      // 抖音官方热点榜接口（iesdouyin billboard），与抖音 App/网页版热点榜同源。
      // 2026-12-08 实测：word_list 50 条，active_time 为榜单更新时间；
      // vvhan 的抖音榜与此榜逐条一致、只是转述且慢一拍，故改直连官方。
      const payload = asRecord(
        await fetchJson("https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/", {
          referer: "https://www.douyin.com/",
        }),
      );
      const items: Item[] = [];
      for (const raw of asArray(payload.word_list)) {
        const r = asRecord(raw);
        const word = asString(r.word).trim();
        if (!word) continue;
        items.push({
          rank: items.length + 1,
          title: word,
          hot: formatHot(asNumber(r.hot_value)),
          url: `https://www.douyin.com/search/${encodeURIComponent(word)}`,
        });
        if (items.length >= 50) break;
      }
      const activeTime = asString(payload.active_time);
      return { items, updateTime: activeTime || undefined };
    },
  },
};

// ---------- 补齐 59 入口：综合/AI/科技（2026-12-08 逐源实测） ----------

const AI_KEYWORD =
  /\bAI\b|LLM|GPT|Claude|OpenAI|Anthropic|Gemini|ChatGPT|DeepSeek|Qwen|Llama|Mistral|agent|machine learning|neural|transformer|diffusion|Hugging Face|人工智能|大模型/i;

// HN 与 Product Hunt 各被两个入口共用，5 分钟内共享一次抓取。
let hnCache: { at: number; rows: { title: string; url: string; score: number }[] } | null = null;
async function fetchHnRows() {
  if (hnCache && Date.now() - hnCache.at < CACHE_TTL_MS) return hnCache.rows;
  const ids = asArray(
    await fetchJson("https://hacker-news.firebaseio.com/v0/topstories.json"),
  ).slice(0, 50);
  const settled = await mapPool(ids, 10, (id) =>
    fetchJson(`https://hacker-news.firebaseio.com/v0/item/${asNumber(id)}.json`),
  );
  const rows: { title: string; url: string; score: number }[] = [];
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    const r = asRecord(s.value);
    const title = asString(r.title).trim();
    if (!title) continue;
    rows.push({
      title,
      url: asString(r.url) || `https://news.ycombinator.com/item?id=${asNumber(r.id)}`,
      score: asNumber(r.score),
    });
  }
  hnCache = { at: Date.now(), rows };
  return rows;
}

let phCache: { at: number; entries: FeedEntry[] } | null = null;
async function fetchPhEntries() {
  if (phCache && Date.now() - phCache.at < CACHE_TTL_MS) return phCache.entries;
  const entries = parseFeed(await fetchText("https://www.producthunt.com/feed"));
  phCache = { at: Date.now(), entries };
  return entries;
}

async function githubTrending(since: "daily" | "weekly"): Promise<SelfFetchResult> {
  const html = await fetchText(`https://github.com/trending?since=${since}`);
  const items: Item[] = [];
  for (const chunk of html.split("Box-row").slice(1)) {
    const href = chunk.match(/<h2[^>]*>\s*<a[^>]+href="\/([^"]+)"/)?.[1] ?? "";
    if (!href || !href.includes("/")) continue;
    const stars = chunk.match(/([\d,]+) stars (today|this week)/);
    items.push({
      rank: items.length + 1,
      title: href,
      hot: stars ? `+${stars[1]} 星/${since === "daily" ? "日" : "周"}` : "",
      url: `https://github.com/${href}`,
    });
    if (items.length >= 50) break;
  }
  return { items, source: "self" };
}

Object.assign(SELF_SOURCES, {
  // vvhan 在更时用 vvhan，这两个是 vvhan 停更时的直连兜底。
  toutiao: {
    name: "今日头条",
    subtitle: "热榜",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc", {
          referer: "https://www.toutiao.com/",
        }),
      );
      const items: Item[] = [];
      for (const raw of asArray(payload.data)) {
        const r = asRecord(raw);
        const title = asString(r.Title).trim();
        const url = asString(r.Url);
        if (!title || !url) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: formatHot(asNumber(r.HotValue)),
          url,
        });
        if (items.length >= 50) break;
      }
      return { items };
    },
  },
  itNews: {
    name: "IT之家",
    subtitle: "最新资讯",
    async fetchItems() {
      return fetchFeed("https://www.ithome.com/rss/");
    },
  },
  tieba: {
    name: "贴吧",
    subtitle: "热议榜",
    async fetchItems() {
      return dailyhotRelay("tieba");
    },
  },
  doubanGroup: {
    name: "豆瓣",
    subtitle: "讨论精选",
    async fetchItems() {
      // 豆瓣小组页有登录墙；中转源口径是「讨论精选」，卡片如实标注，不冒充热议。
      return dailyhotRelay("douban-group");
    },
  },
  ghDaily: {
    name: "GitHub",
    subtitle: "Trending 天榜",
    async fetchItems() {
      return githubTrending("daily");
    },
  },
  ghWeekly: {
    name: "GitHub",
    subtitle: "Trending 周榜",
    async fetchItems() {
      return githubTrending("weekly");
    },
  },
  ghAi: {
    name: "GitHub",
    subtitle: "AI 主题榜",
    async fetchItems() {
      const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const q = encodeURIComponent(`topic:artificial-intelligence created:>${since}`);
      const payload = asRecord(
        await fetchJson(
          `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=50`,
          { headers: { accept: "application/vnd.github+json" } },
        ),
      );
      const items: Item[] = [];
      for (const raw of asArray(payload.items)) {
        const r = asRecord(raw);
        const title = asString(r.full_name).trim();
        const url = asString(r.html_url);
        if (!title || !url) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: `★${formatHot(asNumber(r.stargazers_count))}`,
          url,
        });
      }
      return { items, source: "official" as const };
    },
  },
  hfModels: {
    name: "Hugging Face",
    subtitle: "模型趋势",
    async fetchItems() {
      const list = asArray(
        await fetchJson(
          "https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=50",
        ),
      );
      const items: Item[] = [];
      for (const raw of list) {
        const r = asRecord(raw);
        const id = asString(r.id).trim();
        if (!id) continue;
        const downloads = asNumber(r.downloads);
        items.push({
          rank: items.length + 1,
          title: id,
          hot: downloads > 0 ? `下载 ${formatHot(downloads)}` : "",
          url: `https://huggingface.co/${id}`,
        });
      }
      return { items, source: "official" as const };
    },
  },
  hfPapers: {
    name: "Hugging Face",
    subtitle: "每日论文",
    async fetchItems() {
      const list = asArray(await fetchJson("https://huggingface.co/api/daily_papers?limit=50"));
      const items: Item[] = [];
      for (const raw of list) {
        const paper = asRecord(asRecord(raw).paper);
        const title = asString(paper.title).trim();
        const id = asString(paper.id).trim();
        if (!title || !id) continue;
        const upvotes = asNumber(paper.upvotes);
        items.push({
          rank: items.length + 1,
          title,
          hot: upvotes > 0 ? `▲${upvotes}` : "",
          url: `https://huggingface.co/papers/${id}`,
        });
      }
      return { items, source: "official" as const };
    },
  },
  pwc: {
    name: "Papers With Code",
    subtitle: "热门论文 · 复活版",
    async fetchItems() {
      // 复活版 paperswithcode.co 的匿名只读公开 API（原站 .com 已下线）；
      // trending 按官方仓库 GitHub 星标增速（EMA 平滑）排名，服务端每小时重算。
      const list = asArray(
        await fetchJson("https://paperswithcode.co/api/v1/papers/trending?limit=50", {
          referer: "https://paperswithcode.co/",
          headers: { accept: "application/json" },
        }),
      );
      const items: Item[] = [];
      for (const raw of list) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const id = asString(r.arxiv_id).trim() || asString(r.paper_id).trim();
        if (!title || !id) continue;
        const stars24h = asNumber(asRecord(r.trending).stars_gained_24h);
        items.push({
          rank: items.length + 1,
          title,
          hot: stars24h > 0 ? `24h ★+${formatHot(stars24h)}` : "",
          url: `https://paperswithcode.co/paper/${id}`,
        });
      }
      return { items, source: "official" as const };
    },
  },
  arxiv: {
    name: "arXiv",
    subtitle: "cs.AI 最新",
    async fetchItems() {
      const xml = await fetchText(
        "https://export.arxiv.org/api/query?search_query=cat%3Acs.AI+OR+cat%3Acs.CL&start=0&max_results=50&sortBy=submittedDate&sortOrder=descending",
      );
      const entries = parseFeed(xml).map((e) => ({
        ...e,
        title: e.title.replace(/\s+/g, " "),
      }));
      return feedResult(entries, "official");
    },
  },
  ph: {
    name: "Product Hunt",
    subtitle: "今日产品",
    async fetchItems() {
      return feedResult(await fetchPhEntries(), "official");
    },
  },
  phAi: {
    name: "Product Hunt",
    subtitle: "AI 类产品",
    async fetchItems() {
      const entries = (await fetchPhEntries()).filter((e) =>
        AI_KEYWORD.test(`${e.title} ${e.text}`),
      );
      return feedResult(entries, "official");
    },
  },
  qbitai: {
    name: "量子位",
    subtitle: "最新资讯",
    async fetchItems() {
      return fetchFeed("https://www.qbitai.com/feed");
    },
  },
  modelscope: {
    name: "魔搭 ModelScope",
    subtitle: "热门模型",
    async fetchItems(ctx: Ctx) {
      // 服务端 fetch 实测常 12 秒以上不回响应头，curl 约 4 秒；
      // 先走特权 curl 通道，失败再直连兜底。
      let payload: Record<string, unknown>;
      try {
        const res = await ctx.executePrivileged(aiContracts.fetchSlow, {
          key: "modelscope",
        });
        if (!res.ok) throw new Error(res.error || "curl 直连失败");
        payload = asRecord(JSON.parse(res.body) as unknown);
      } catch (curlError) {
        // curl 都超时说明上游正慢，直连只会再等一轮，直接报错保留缓存。
        const message = curlError instanceof Error ? curlError.message : "";
        if (/timed out|timeout|\(28\)/i.test(message)) throw curlError;
        payload = asRecord(
          await fetchJson("https://modelscope.cn/api/v1/models", {
            method: "PUT",
            referer: "https://modelscope.cn/models",
            timeoutMs: 8000,
            body: JSON.stringify({ PageSize: 50, PageNumber: 1, SortBy: "Default" }),
          }),
        );
      }
      const items: Item[] = [];
      for (const raw of asArray(asRecord(payload.Data).Models)) {
        const r = asRecord(raw);
        const path = asString(r.Path).trim();
        const name = asString(r.Name).trim();
        if (!path || !name) continue;
        const downloads = asNumber(r.Downloads);
        items.push({
          rank: items.length + 1,
          title: `${path}/${name}`,
          hot: downloads > 0 ? `下载 ${formatHot(downloads)}` : "",
          url: `https://modelscope.cn/models/${path}/${name}`,
        });
      }
      return { items };
    },
  },
  labs: {
    name: "头部实验室博客",
    subtitle: "OpenAI/DeepMind/Google AI",
    async fetchItems() {
      const feeds: [string, string][] = [
        ["OpenAI", "https://openai.com/news/rss.xml"],
        ["DeepMind", "https://deepmind.google/blog/rss.xml"],
        ["Google AI", "https://blog.google/technology/ai/rss/"],
      ];
      const settled = await Promise.allSettled(
        feeds.map(async ([label, url]) =>
          parseFeed(await fetchText(url))
            .slice(0, 20)
            .map((e) => ({ ...e, hot: label })),
        ),
      );
      const merged: FeedEntry[] = [];
      for (const s of settled) if (s.status === "fulfilled") merged.push(...s.value);
      merged.sort((a, b) => b.ts - a.ts);
      return feedResult(merged, "official");
    },
  },
  hn: {
    name: "Hacker News",
    subtitle: "热门",
    async fetchItems() {
      const rows = await fetchHnRows();
      return {
        items: rows.slice(0, 50).map((r, i) => ({
          rank: i + 1,
          title: r.title,
          hot: r.score > 0 ? `▲${r.score}` : "",
          url: r.url,
        })),
        source: "official" as const,
      };
    },
  },
  hnAi: {
    name: "Hacker News",
    subtitle: "AI 筛选",
    async fetchItems() {
      const rows = (await fetchHnRows()).filter((r) => AI_KEYWORD.test(r.title));
      return {
        items: rows.slice(0, 50).map((r, i) => ({
          rank: i + 1,
          title: r.title,
          hot: r.score > 0 ? `▲${r.score}` : "",
          url: r.url,
        })),
        source: "official" as const,
      };
    },
  },
  huxiu: {
    name: "虎嗅",
    subtitle: "最新资讯",
    async fetchItems() {
      // 虎嗅首页正文滴流极慢（实测 25 秒读不满 200KB），改走官方
      // RSS 并只读前 512KB（约 29 篇），3-4 秒可回。
      const xml = await fetchText("https://rss.huxiu.com/", {
        referer: "https://www.huxiu.com/",
        maxBytes: 512_000,
      });
      return feedResult(parseFeed(xml), "official");
    },
  },
  juejin: {
    name: "掘金",
    subtitle: "文章热榜",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson(
          "https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot&count=50&from=0",
          { referer: "https://juejin.cn/" },
        ),
      );
      const items: Item[] = [];
      for (const raw of asArray(payload.data)) {
        const r = asRecord(raw);
        const content = asRecord(r.content);
        const title = asString(content.title).trim();
        const id = asString(content.content_id).trim();
        if (!title || !id) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: formatHot(asNumber(asRecord(r.content_counter).view)),
          url: `https://juejin.cn/post/${id}`,
        });
      }
      return { items };
    },
  },
  csdn: {
    name: "CSDN",
    subtitle: "热榜",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://blog.csdn.net/phoenix/web/blog/hot-rank?page=0&pageSize=50", {
          referer: "https://blog.csdn.net/",
        }),
      );
      const items: Item[] = [];
      for (const raw of asArray(payload.data)) {
        const r = asRecord(raw);
        const title = asString(r.articleTitle).trim();
        const url = asString(r.articleDetailUrl);
        if (!title || !url) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: asString(r.pcHotRankScore) || formatHot(asNumber(r.hotRankScore)),
          url,
        });
      }
      return { items };
    },
  },
  oschina: {
    name: "开源中国",
    subtitle: "最新资讯",
    async fetchItems() {
      return fetchFeed("https://www.oschina.net/news/rss");
    },
  },
  v2ex: {
    name: "V2EX",
    subtitle: "热门主题",
    async fetchItems() {
      const list = asArray(await fetchJson("https://www.v2ex.com/api/topics/hot.json"));
      const items: Item[] = [];
      for (const raw of list) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const url = asString(r.url);
        if (!title || !url) continue;
        const replies = asNumber(r.replies);
        items.push({
          rank: items.length + 1,
          title,
          hot: replies > 0 ? `${replies} 回复` : "",
          url,
        });
        if (items.length >= 50) break;
      }
      return { items, source: "official" as const };
    },
  },
});

// ---------- 补齐 59 入口：财经/体育游戏/生活/国际 ----------

Object.assign(SELF_SOURCES, {
  cls: {
    name: "财联社",
    subtitle: "电报快讯",
    async fetchItems() {
      // 财联社电报接口需签名，走 NewsNow 公共实例中转（方案原定 NewsNow 补财经）。
      return newsnowRelay("cls");
    },
  },
  jin10: {
    name: "金十数据",
    subtitle: "快讯",
    async fetchItems() {
      const text = await fetchText("https://www.jin10.com/flash_newest.js", {
        referer: "https://www.jin10.com/",
      });
      const jsonText = text.replace(/^var newest\s*=\s*/, "").replace(/;\s*$/, "");
      const list = asArray(JSON.parse(jsonText) as unknown);
      const items: Item[] = [];
      let updateTime: string | undefined;
      for (const raw of list) {
        const r = asRecord(raw);
        const id = asString(r.id).trim();
        const content = stripTags(asString(asRecord(r.data).content));
        if (!id || !content) continue;
        const headline = content.match(/^【([^】]{4,80})】/)?.[1];
        items.push({
          rank: items.length + 1,
          title: headline ?? (content.length > 72 ? `${content.slice(0, 72)}…` : content),
          hot: "",
          url: `https://flash.jin10.com/detail/${id}`,
        });
        if (!updateTime && asString(r.time)) updateTime = asString(r.time);
        if (items.length >= 50) break;
      }
      return { items, updateTime };
    },
  },
  xueqiu: {
    name: "雪球",
    subtitle: "热门股票",
    async fetchItems() {
      // 雪球热帖接口被 WAF 拦截；中转源口径是热门股票（含涨跌），卡片如实标注。
      return newsnowRelay("xueqiu", true);
    },
  },
  eastmoney: {
    name: "东方财富",
    subtitle: "快讯",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson(
          "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=50&req_trace=1",
          { referer: "https://www.eastmoney.com/" },
        ),
      );
      const items: Item[] = [];
      let updateTime: string | undefined;
      for (const raw of asArray(asRecord(payload.data).fastNewsList)) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const code = asString(r.code).trim();
        if (!title || !code) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: "",
          url: `https://finance.eastmoney.com/a/${code}.html`,
        });
        if (!updateTime && asString(r.showTime)) updateTime = asString(r.showTime);
      }
      return { items, updateTime };
    },
  },
  ths: {
    name: "同花顺",
    subtitle: "快讯",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson(
          "https://news.10jqka.com.cn/tapp/news/push/stock/?page=1&tag=&track=website&pagesize=50",
          { referer: "https://news.10jqka.com.cn/" },
        ),
      );
      const items: Item[] = [];
      for (const raw of asArray(asRecord(payload.data).list)) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const url = asString(r.url);
        if (!title || !url) continue;
        items.push({ rank: items.length + 1, title, hot: "", url });
      }
      return { items };
    },
  },
  wallstreetcn: {
    name: "华尔街见闻",
    subtitle: "快讯",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson(
          "https://api-one-wscn.awtmt.com/apiv1/content/lives?channel=global-channel&limit=50",
          { referer: "https://wallstreetcn.com/" },
        ),
      );
      const items: Item[] = [];
      let updateTime: string | undefined;
      for (const raw of asArray(asRecord(payload.data).items)) {
        const r = asRecord(raw);
        const content = stripTags(asString(r.content_text) || asString(r.content));
        const title =
          asString(r.title).trim() ||
          content.match(/^【([^】]{4,80})】/)?.[1] ||
          (content.length > 72 ? `${content.slice(0, 72)}…` : content);
        if (!title) continue;
        const uri = asString(r.uri);
        items.push({
          rank: items.length + 1,
          title,
          hot: "",
          url: uri.startsWith("http") ? uri : "https://wallstreetcn.com/live/global",
        });
        const displayTime = asNumber(r.display_time);
        if (!updateTime && displayTime > 0) updateTime = shanghaiNowText(displayTime * 1000);
      }
      return { items, updateTime };
    },
  },
  yicai: {
    name: "第一财经",
    subtitle: "最新资讯",
    async fetchItems() {
      const list = asArray(
        await fetchJson("https://www.yicai.com/api/ajax/getlatest?page=1&pagesize=50", {
          referer: "https://www.yicai.com/",
        }),
      );
      const items: Item[] = [];
      let updateTime: string | undefined;
      for (const raw of list) {
        const r = asRecord(raw);
        const title = asString(r.NewsTitle).trim();
        const id = asNumber(r.NewsID);
        if (!title || !id) continue;
        items.push({
          rank: items.length + 1,
          title,
          hot: "",
          url: `https://www.yicai.com/news/${id}.html`,
        });
        if (!updateTime && asString(r.CreateDate)) {
          updateTime = asString(r.CreateDate).replace("T", " ");
        }
      }
      return { items, updateTime };
    },
  },
  dongqiudi: {
    name: "懂球帝",
    subtitle: "最新资讯",
    async fetchItems() {
      // 懂球帝直连 403，走 NewsNow 公共实例中转。
      return newsnowRelay("dongqiudi");
    },
  },
  zhibo8: {
    name: "直播吧",
    subtitle: "最新资讯",
    async fetchItems() {
      const html = await fetchText("https://www.zhibo8.cc/", {
        referer: "https://www.zhibo8.cc/",
      });
      const items = htmlLinkItems(
        html,
        /href="(https:\/\/news\.zhibo8\.com\/[^"]+)"[^>]*>([^<]{8,90})</g,
        (url) => url,
      );
      return { items };
    },
  },
  steam: {
    name: "Steam",
    subtitle: "热销榜",
    async fetchItems() {
      const payload = asRecord(
        await fetchJson("https://store.steampowered.com/api/featuredcategories/?cc=CN&l=schinese"),
      );
      const items: Item[] = [];
      for (const raw of Object.values(payload)) {
        const cat = asRecord(raw);
        if (cat.id !== "cat_topsellers") continue;
        for (const entry of asArray(cat.items)) {
          const r = asRecord(entry);
          const title = asString(r.name).trim();
          const id = asNumber(r.id);
          if (!title || !id) continue;
          const price = asNumber(r.final_price);
          items.push({
            rank: items.length + 1,
            title,
            hot: price > 0 ? `¥${(price / 100).toFixed(price % 100 === 0 ? 0 : 2)}` : "免费",
            url: `https://store.steampowered.com/app/${id}/`,
          });
        }
      }
      return { items, source: "official" as const };
    },
  },
  smzdm: {
    name: "什么值得买",
    subtitle: "最新推荐",
    async fetchItems() {
      return fetchFeed("https://post.smzdm.com/feed");
    },
  },
  autohome: {
    name: "汽车之家",
    subtitle: "最新资讯",
    async fetchItems() {
      const html = await fetchText("https://www.autohome.com.cn/", {
        referer: "https://www.autohome.com.cn/",
      });
      const items = mergeHtmlItems(
        html,
        [
          /href="(https?:\/\/www\.autohome\.com\.cn\/news\/\d+\/\d+\.html)[^"]*"[^>]*>\s*<img title="([^"]{6,90})"/g,
          /href="(https?:\/\/www\.autohome\.com\.cn\/news\/\d+\/\d+\.html)[^"]*"[^>]*>([^<]{6,90})</g,
        ],
        (url) => url.replace("http://", "https://"),
      );
      return { items };
    },
  },
  dongchedi: {
    name: "懂车帝",
    subtitle: "热门内容",
    async fetchItems() {
      const html = await fetchText("https://www.dongchedi.com/", {
        referer: "https://www.dongchedi.com/",
      });
      const items = htmlLinkItems(
        html,
        /href="(\/(?:article|video)\/\d+)"[^>]*>([^<]{8,90})</g,
        (path) => `https://www.dongchedi.com${path}`,
      );
      return { items };
    },
  },
  gtrends: {
    name: "Google Trends",
    subtitle: "台湾每日热搜",
    async fetchItems() {
      // 官方每日热搜 RSS 无大陆地区（geo=CN 返回 400），用台湾地区并如实标注。
      const entries = parseFeed(
        await fetchText("https://trends.google.com/trending/rss?geo=TW"),
      ).map((e) => ({
        ...e,
        url: `https://trends.google.com/trends/explore?geo=TW&q=${encodeURIComponent(e.title)}`,
      }));
      return feedResult(entries, "official");
    },
  },
  // 2026-12-09 补接的 7 个源：都实测过免费通道（见 DATA-PLAN）。
  kuaishou: {
    name: "快手",
    subtitle: "热榜",
    async fetchItems(ctx: Ctx) {
      // 首页 SSR 自带「快手热榜」前 10（含 1 条置顶，置顶无热度值）。
      // 服务端 fetch 实测经常 25 秒无响应，curl 约 4 秒，先走 curl。
      let html: string;
      try {
        const res = await ctx.executePrivileged(aiContracts.fetchSlow, {
          key: "kuaishou",
        });
        if (!res.ok) throw new Error(res.error || "curl 直连失败");
        html = res.body;
      } catch (curlError) {
        const message = curlError instanceof Error ? curlError.message : "";
        if (/timed out|timeout|\(28\)/i.test(message)) throw curlError;
        html = await fetchText("https://www.kuaishou.com/?isHome=1", {
          referer: "https://www.kuaishou.com/",
          timeoutMs: 8000,
        });
      }
      const items: Item[] = [];
      for (const chunk of html.split('class="rank-item"').slice(1)) {
        const m = chunk.match(
          /<a href="(https:\/\/www\.kuaishou\.com\/search\/[^"]+)" class="rank-name"[^>]*>\s*([^<]+?)\s*<\/a>/,
        );
        if (!m) continue;
        const hot = chunk.match(/hot-value"[^>]*>([^<]+)<\/span>/)?.[1] ?? "";
        items.push({
          rank: items.length + 1,
          title: decodeHtml(m[2] ?? ""),
          hot: hot.replace(/热度$/, ""),
          url: m[1] ?? "",
        });
        if (items.length >= 10) break;
      }
      return { items };
    },
  },
  wbEnt: {
    name: "微博",
    subtitle: "文娱榜（热搜文娱类）",
    async fetchItems() {
      // 文娱榜页面被访客系统拦截；官方 hot_band 接口带 channel_type，
      // 筛 Entertainment 即热搜榜中的文娱类条目（口径已标注）。
      const payload = asRecord(
        await fetchJson("https://weibo.com/ajax/statuses/hot_band", {
          referer: "https://weibo.com/",
        }),
      );
      const items: Item[] = [];
      for (const raw of asArray(asRecord(payload.data).band_list)) {
        const r = asRecord(raw);
        if (asString(r.channel_type) !== "Entertainment" || r.is_ad) continue;
        const word = asString(r.word).trim();
        if (!word) continue;
        const scheme = asString(r.word_scheme) || word;
        items.push({
          rank: items.length + 1,
          title: word,
          hot: formatHot(asNumber(r.num)),
          url: `https://s.weibo.com/weibo?q=${encodeURIComponent(scheme)}`,
        });
      }
      return { items };
    },
  },
  maoyan: {
    name: "猫眼",
    subtitle: "实时票房",
    async fetchItems() {
      // 猫眼专业版实时票房接口（dashboard 页面自用），今日票房降序。
      const url =
        "https://piaofang.maoyan.com/dashboard-ajax/movie?orderType=0" +
        `&uuid=1234567890abcdef1234567890abcdef&timeStamp=${Date.now()}` +
        `&User-Agent=${encodeURIComponent(UA)}&index=1&channelId=40009&sVersion=2&signKey=abc`;
      const payload = asRecord(
        await fetchJson(url, { referer: "https://piaofang.maoyan.com/dashboard" }),
      );
      const movieList = asRecord(payload.movieList);
      const items: Item[] = [];
      for (const raw of asArray(movieList.list)) {
        const r = asRecord(raw);
        const info = asRecord(r.movieInfo);
        const title = asString(info.movieName).trim();
        const id = asNumber(info.movieId);
        if (!title || !id) continue;
        const box = asRecord(r.boxSplitUnit);
        items.push({
          rank: items.length + 1,
          title,
          hot: asString(box.num) ? `${asString(box.num)}${asString(box.unit)}` : "",
          url: `https://m.maoyan.com/movie/${id}`,
        });
        if (items.length >= 50) break;
      }
      const updatedAt = asNumber(asRecord(movieList.updateInfo).updateTimestamp);
      return {
        items,
        updateTime: updatedAt > 0 ? shanghaiNowText(updatedAt) : undefined,
      };
    },
  },
  jiqizhixin: {
    name: "机器之心",
    subtitle: "最新资讯",
    async fetchItems() {
      // 官方 RSS 已下线；文章库页面自用接口返回最新 20 篇。
      const payload = asRecord(
        await fetchJson(
          "https://www.jiqizhixin.com/api/article_library/articles.json?sort=time&page=1&per=12",
          { referer: "https://www.jiqizhixin.com/articles" },
        ),
      );
      const items: Item[] = [];
      let latest = "";
      for (const raw of asArray(payload.articles)) {
        const r = asRecord(raw);
        const title = asString(r.title).trim();
        const slug = asString(r.slug);
        if (!title || !slug) continue;
        if (!latest) latest = asString(r.publishedAt);
        items.push({
          rank: items.length + 1,
          title,
          hot: "",
          url: `https://www.jiqizhixin.com/articles/${slug}`,
        });
      }
      return {
        items,
        updateTime: latest ? `${latest.replace(/\//g, "-")}:00` : undefined,
      };
    },
  },
  aibase: {
    name: "AIbase",
    subtitle: "AI 资讯",
    async fetchItems() {
      // 中文资讯页 SSR 列表，标题在 aria-label 里。
      const html = await fetchText("https://www.aibase.com/zh/news", {
        referer: "https://www.aibase.com/",
      });
      const items: Item[] = [];
      const seen = new Set<string>();
      for (const m of html.matchAll(
        /aria-label="阅读文章: ([^"]+)" href="\/news\/(\d+)"/g,
      )) {
        const id = m[2] ?? "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        items.push({
          rank: items.length + 1,
          title: decodeHtml(m[1] ?? "").replace(/[\u200b\ufeff]/g, ""),
          hot: "",
          url: `https://www.aibase.com/zh/news/${id}`,
        });
        if (items.length >= 30) break;
      }
      return { items };
    },
  },
  taptap: {
    name: "TapTap",
    subtitle: "安卓热门榜",
    async fetchItems() {
      // 排行榜页 JSON-LD ItemList 即安卓热门榜前 10（在页面前段，
      // 全页 530KB 只读前 320KB 就够）。
      const html = await fetchText("https://www.taptap.cn/top", {
        referer: "https://www.taptap.cn/",
        maxBytes: 320_000,
      });
      const items: Item[] = [];
      for (const m of html.matchAll(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
      )) {
        try {
          const data = asRecord(JSON.parse(m[1] ?? ""));
          if (asString(data["@type"]) !== "ItemList") continue;
          for (const raw of asArray(data.itemListElement)) {
            const r = asRecord(raw);
            const title = asString(r.name).trim();
            const url = asString(r.url);
            if (!title || !url) continue;
            items.push({ rank: items.length + 1, title, hot: "", url });
          }
        } catch {
          // 非 JSON 的 ld 块跳过
        }
        if (items.length > 0) break;
      }
      return { items: items.slice(0, 30) };
    },
  },
  xTrends: {
    name: "X",
    subtitle: "全球趋势",
    async fetchItems() {
      // X 官方接口付费；走免费的 trends24 全球趋势中转（卡片标注），
      // 每小时一张卡，取最新一张的前 25 条。
      const html = await fetchText("https://trends24.in/");
      const start = html.indexOf("<div class=list-container>");
      const card = start >= 0 ? html.slice(start, start + 20000) : "";
      const stamp = Number(card.match(/data-timestamp=([\d.]+)/)?.[1] ?? 0);
      const items: Item[] = [];
      for (const m of card.matchAll(
        /<a href="(https:\/\/twitter\.com\/search\?q=[^"]+)" class=trend-link>([^<]+)<\/a>\s*<span class=tweet-count data-count="?(\d*)"?>/g,
      )) {
        const count = Number(m[3] ?? 0);
        items.push({
          rank: items.length + 1,
          title: decodeHtml(m[2] ?? ""),
          hot: count >= 1000 ? `${Math.round(count / 1000)}K` : count > 0 ? String(count) : "",
          url: (m[1] ?? "").replace("https://twitter.com/", "https://x.com/"),
        });
        if (items.length >= 25) break;
      }
      return {
        items,
        source: "trends24" as const,
        updateTime: stamp > 0 ? shanghaiNowText(stamp * 1000) : undefined,
      };
    },
  },
});

// ---------- 通用解析助手（RSS/Atom、中转、HTML 链接） ----------

function decodeHtml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();
}

function stripTags(s: string): string {
  return decodeHtml(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

interface FeedEntry {
  title: string;
  url: string;
  ts: number;
  hot: string;
  text: string;
}

// RSS <item> 与 Atom <entry> 通吃；只取标题/链接/时间，不存正文。
function parseFeed(xml: string): FeedEntry[] {
  const entries: FeedEntry[] = [];
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) ?? [];
  for (const block of blocks) {
    const title = decodeHtml(block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const linkText = decodeHtml(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "");
    const linkHref =
      block.match(/<link[^>]+rel="alternate"[^>]+href="([^"]+)"/)?.[1] ??
      block.match(/<link[^>]+href="([^"]+)"/)?.[1] ??
      "";
    const url = decodeHtml(linkText || linkHref);
    if (!title || !url) continue;
    const dateText =
      block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ??
      block.match(/<published>([\s\S]*?)<\/published>/)?.[1] ??
      block.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] ??
      "";
    const ts = Date.parse(decodeHtml(dateText));
    const traffic = decodeHtml(
      block.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/)?.[1] ?? "",
    );
    const content = stripTags(
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1] ??
        block.match(/<description>([\s\S]*?)<\/description>/)?.[1] ??
        "",
    );
    entries.push({
      title: stripTags(title),
      url,
      ts: Number.isFinite(ts) ? ts : 0,
      hot: traffic,
      text: content,
    });
    if (entries.length >= 60) break;
  }
  return entries;
}

function feedResult(entries: FeedEntry[], source: BoardSource = "official"): SelfFetchResult {
  const items = entries.slice(0, 50).map((e, i) => ({
    rank: i + 1,
    title: e.title,
    hot: e.hot,
    url: e.url,
  }));
  const latest = entries.reduce((max, e) => Math.max(max, e.ts), 0);
  return {
    items,
    source,
    updateTime: latest > 0 ? shanghaiNowText(latest) : undefined,
  };
}

async function fetchFeed(url: string, source: BoardSource = "official"): Promise<SelfFetchResult> {
  return feedResult(parseFeed(await fetchText(url)), source);
}

// DailyHotApi 公共实例中转（直连被拦的源用，卡片标 DailyHotApi）。
async function dailyhotRelay(route: string): Promise<SelfFetchResult> {
  const payload = asRecord(await fetchJson(`https://dailyhotapi.3yu3.top/${route}`));
  const updatedAt = Date.parse(asString(payload.updateTime));
  if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > VVHAN_FRESH_MS) {
    throw new Error("DailyHotApi 中转源数据已停更");
  }
  const items: Item[] = [];
  for (const raw of asArray(payload.data)) {
    const r = asRecord(raw);
    const title = asString(r.title).trim();
    const url = asString(r.url);
    if (!title || !url) continue;
    items.push({ rank: items.length + 1, title, hot: "", url });
    if (items.length >= 50) break;
  }
  return { items, source: "dailyhot", updateTime: shanghaiNowText(updatedAt) };
}

// NewsNow 公共实例中转（财经/懂球帝等直连被风控的源用，卡片标 NewsNow）。
async function newsnowRelay(id: string, useInfoAsHot = false): Promise<SelfFetchResult> {
  const payload = asRecord(
    await fetchJson(`https://newsnow.busiyi.world/api/s?id=${encodeURIComponent(id)}`),
  );
  const updatedAt = asNumber(payload.updatedTime);
  if (updatedAt > 0 && Date.now() - updatedAt > VVHAN_FRESH_MS) {
    throw new Error("NewsNow 中转源数据已停更");
  }
  const items: Item[] = [];
  for (const raw of asArray(payload.items)) {
    const r = asRecord(raw);
    const title = asString(r.title).trim();
    const url = asString(r.url);
    if (!title || !url) continue;
    const info = asString(asRecord(r.extra).info).trim();
    items.push({
      rank: items.length + 1,
      title,
      hot: useInfoAsHot ? info : "",
      url,
    });
    if (items.length >= 50) break;
  }
  return {
    items,
    source: "newsnow",
    updateTime: updatedAt > 0 ? shanghaiNowText(updatedAt) : undefined,
  };
}

// HTML 页面里按正则抽标题链接（虎嗅/直播吧/汽车之家/懂车帝等无接口的源）。
function htmlLinkItems(
  html: string,
  pattern: RegExp,
  toUrl: (id: string) => string,
): Item[] {
  const items: Item[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(pattern)) {
    const id = match[1] ?? "";
    const title = stripTags(match[2] ?? "");
    if (!id || title.length < 6 || seen.has(id)) continue;
    seen.add(id);
    items.push({ rank: items.length + 1, title, hot: "", url: toUrl(id) });
    if (items.length >= 50) break;
  }
  return items;
}

function mergeHtmlItems(
  html: string,
  patterns: RegExp[],
  toUrl: (id: string) => string,
): Item[] {
  const byUrl = new Map<string, Item>();
  for (const pattern of patterns) {
    for (const item of htmlLinkItems(html, pattern, toUrl)) {
      if (!byUrl.has(item.url)) byUrl.set(item.url, item);
    }
  }
  return [...byUrl.values()].slice(0, 50).map((item, i) => ({ ...item, rank: i + 1 }));
}

// 有界并发池：全量刷新几十路源、HN 几十条详情都走这里，避免一拥而上
// 把上游挤到超时（单刷能通、全量刷失败的老问题）。
async function mapPool<T, R>(
  list: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      const item = list[i] as T;
      try {
        out[i] = { status: "fulfilled", value: await fn(item) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, list.length) }, () => worker()),
  );
  return out;
}

// ---------- 缓存读写 ----------

interface BoardWrite {
  key: string;
  name: string;
  subtitle: string;
  updateTime: string;
  source: BoardSource;
  items: Item[];
}

async function upsertBoard(
  ctx: Ctx,
  board: BoardWrite,
  fetchedAt: number,
  fallbackSort: number,
) {
  const db = ctx.db<typeof schema>();
  const pinnedIdx = PINNED_ORDER.indexOf(board.key);
  const planIdx = PLAN_CATALOG.findIndex((p) => p.key === board.key);
  // 排名升降：与上一轮这张榜的同名条目对比，旧名次随条目一起入库。
  const existing = await db
    .select({ itemsJson: schema.boards.itemsJson })
    .from(schema.boards)
    .where(eq(schema.boards.key, board.key));
  const prevRankByTitle = new Map<string, number>();
  try {
    const prevItems = itemSchema.array().parse(
      JSON.parse(existing[0]?.itemsJson ?? "[]"),
    );
    for (const item of prevItems) {
      if (!prevRankByTitle.has(item.title)) {
        prevRankByTitle.set(item.title, item.rank);
      }
    }
  } catch {
    // 旧缓存解析不了就当没有上一轮。
  }
  const itemsWithPrev = board.items.map((item) => ({
    ...item,
    prevRank: prevRankByTitle.get(item.title) ?? null,
  }));
  const values = {
    key: board.key,
    name: board.name,
    subtitle: board.subtitle,
    updateTime: board.updateTime,
    fetchedAt,
    status: "ok" as const,
    lastError: null,
    itemsJson: JSON.stringify(itemsWithPrev),
    pinned: pinnedIdx >= 0 ? 1 : 0,
    // 精选 9 源在前，其余按方案目录顺序，方案外的 vvhan 榜排最后。
    sort: pinnedIdx >= 0 ? pinnedIdx : planIdx >= 0 ? 100 + planIdx : 300 + fallbackSort,
    source: board.source,
  };
  await db
    .insert(schema.boards)
    .values(values)
    .onConflictDoUpdate({ target: schema.boards.key, set: values });
  await recordSnapshot(ctx, board.key, board.items, fetchedAt);
}

// 热度字符串转数值（趋势曲线用）：1213万 / 3.9万 / ▲123 / 评分 8.6 /
// 下载 1.2万 / ¥68 / 24h ★+2071 / 123K 等，解析不了给 0。
function hotValue(hot: string): number {
  const m = hot.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(亿|万|K|M)?/i);
  if (!m) return 0;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return 0;
  const unit = (m[2] ?? "").toUpperCase();
  if (unit === "亿") return base * 100_000_000;
  if (unit === "万") return base * 10_000;
  if (unit === "K") return base * 1_000;
  if (unit === "M") return base * 1_000_000;
  return base;
}

const SNAPSHOT_MIN_GAP_MS = 12 * 60 * 1000;
const SNAPSHOT_KEEP_MS = 8 * 24 * 60 * 60 * 1000;

// 趋势快照：每张榜至少间隔约 12 分钟存一份前 20 名，保留近 8 天。
async function recordSnapshot(
  ctx: Ctx,
  boardKey: string,
  items: Item[],
  capturedAt: number,
  force = false,
) {
  if (items.length === 0) return;
  const db = ctx.db<typeof schema>();
  if (!force) {
    const latest = await db
      .select({ capturedAt: schema.snapshots.capturedAt })
      .from(schema.snapshots)
      .where(eq(schema.snapshots.boardKey, boardKey))
      .orderBy(desc(schema.snapshots.capturedAt))
      .limit(1);
    if (latest[0] && capturedAt - latest[0].capturedAt < SNAPSHOT_MIN_GAP_MS) {
      return;
    }
  }
  await db.insert(schema.snapshots).values({
    boardKey,
    capturedAt,
    itemsJson: JSON.stringify(
      items.slice(0, 20).map((item) => ({
        rank: item.rank,
        title: item.title,
        hot: item.hot,
        hotValue: hotValue(item.hot),
        url: item.url,
      })),
    ),
  });
  await db
    .delete(schema.snapshots)
    .where(
      and(
        eq(schema.snapshots.boardKey, boardKey),
        lt(schema.snapshots.capturedAt, capturedAt - SNAPSHOT_KEEP_MS),
      ),
    );
}

async function upsertVvhanBoard(
  ctx: Ctx,
  key: string,
  board: UpstreamBoard,
  items: Item[],
  fetchedAt: number,
  fallbackSort: number,
) {
  await upsertBoard(
    ctx,
    {
      key,
      name: asString(board.name) || key,
      subtitle: asString(board.subtitle),
      updateTime: asString(board.update_time),
      source: "vvhan",
      items,
    },
    fetchedAt,
    fallbackSort,
  );
}

async function upsertSelfBoard(ctx: Ctx, key: string, fetchedAt: number): Promise<string> {
  const source = SELF_SOURCES[key];
  if (!source) throw new Error(`没有自建源：${key}`);
  const result = await source.fetchItems(ctx);
  if (result.items.length === 0) throw new Error(`${source.name}直连未返回数据`);
  await upsertBoard(
    ctx,
    {
      key,
      name: source.name,
      subtitle: source.subtitle,
      updateTime: result.updateTime ?? shanghaiNowText(fetchedAt),
      source: result.source ?? "self",
      items: result.items,
    },
    fetchedAt,
    0,
  );
  return result.noteName ?? source.name;
}

interface RefreshResult {
  count: number;
  vvhanCount: number;
  selfNames: string[];
  failedNames: string[];
  alertCount: number;
}

// 全量刷新锁：手动刷新、打开页面自动刷新、定时任务撞在一起时只跑一轮，
// 其余等同一轮结果，不重复打上游。
let refreshInFlight: Promise<RefreshResult> | null = null;
function refreshAll(ctx: Ctx): Promise<RefreshResult> {
  if (!refreshInFlight) {
    refreshInFlight = refreshAllInner(ctx).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function refreshAllInner(ctx: Ctx): Promise<RefreshResult> {
  const db = ctx.db<typeof schema>();
  const startedAt = Date.now();
  const fetchedAt = startedAt;
  const freshVvhanKeys = new Set<string>();
  const staleVvhanKeys: string[] = [];
  // 抖音等直连优先的源：vvhan 新鲜数据先扣住，直连成功就不用、失败才回退。
  const heldVvhan = new Map<string, { board: UpstreamBoard; items: Item[]; index: number }>();
  let vvhanCount = 0;
  let vvhanFailed = false;

  try {
    // vvhan 全量接口给 7 秒上限：它慢的时候不能吃掉自建源的时间预算。
    const payload = (await fetchJson(`${VVHAN_BASE}?type=all`, {
      timeoutMs: 7000,
    })) as { data?: unknown };
    if (!payload || !Array.isArray(payload.data)) {
      throw new Error("vvhan 接口返回格式异常");
    }
    const boards = payload.data as UpstreamBoard[];
    for (let i = 0; i < boards.length; i++) {
      const board = boards[i];
      if (!board) continue;
      const key = vvhanBoardKey(board);
      if (!key) continue;
      const items = parseVvhanItems(board.data);
      if (items.length === 0) continue;
      if (vvhanBoardFresh(board)) {
        freshVvhanKeys.add(key);
        if (PREFER_SELF.has(key) && SELF_SOURCES[key]) {
          heldVvhan.set(key, { board, items, index: i });
        } else {
          await upsertVvhanBoard(ctx, key, board, items, fetchedAt, i);
          vvhanCount++;
        }
      } else {
        staleVvhanKeys.push(key);
      }
    }
  } catch {
    // vvhan 整体不可用时仍走自建路，精选源照常更新，其余保留缓存。
    vvhanFailed = true;
  }

  // 慢源和精选源先跑：它们耗时最长，排在队尾只会把整轮拖到超时。
  const SLOW_FIRST = ["kuaishou", "modelscope", "36Ke", "huxiu", "taptap", "steam", "qbitai"];
  const priority = (key: string) => {
    const slow = SLOW_FIRST.indexOf(key);
    if (slow >= 0) return slow;
    const pinned = PINNED_ORDER.indexOf(key);
    return pinned >= 0 ? 10 + pinned : 100;
  };
  const selfTargets = Object.keys(SELF_SOURCES)
    .filter((key) => !freshVvhanKeys.has(key) || PREFER_SELF.has(key))
    .sort((a, b) => priority(a) - priority(b));
  // 各源是不同主机、延迟为主：14 路并发比 10 路更快收尾；单请求
  // 默认 10 秒超时，失败的在时间预算内自动重试一轮（瞬时超时
  // 单刷通常能通，2026-12-09 实测 10 张超时榜单刷 8 张正常）。
  const settled = await mapPool(selfTargets, 14, (key) =>
    upsertSelfBoard(ctx, key, fetchedAt),
  );
  const selfNames: string[] = [];
  const failedNames: string[] = [];
  const selfDoneKeys = new Set<string>();
  const failures: { key: string; reason: unknown }[] = [];
  for (let i = 0; i < settled.length; i++) {
    const result = settled[i];
    const key = selfTargets[i] ?? "";
    if (!result) continue;
    if (result.status === "fulfilled") {
      selfNames.push(result.value);
      selfDoneKeys.add(key);
    } else {
      failures.push({ key, reason: result.reason });
    }
  }

  // 失败重试一轮：只在整轮还剩时间预算时跑（动作约 30 秒上限），
  // 最多重试 10 张、7 路并发；重试仍失败才写回错误状态。
  let pendingFailures = failures;
  if (failures.length > 0 && Date.now() - startedAt < 14000) {
    const retryTargets = failures.slice(0, 10);
    const retrySettled = await mapPool(retryTargets, 7, ({ key }) =>
      upsertSelfBoard(ctx, key, Date.now()),
    );
    pendingFailures = failures.slice(10);
    for (let i = 0; i < retrySettled.length; i++) {
      const result = retrySettled[i];
      const target = retryTargets[i];
      if (!result || !target) continue;
      if (result.status === "fulfilled") {
        selfNames.push(result.value);
        selfDoneKeys.add(target.key);
      } else {
        pendingFailures.push({ key: target.key, reason: result.reason });
      }
    }
  }

  for (const { key, reason } of pendingFailures) {
    const held = heldVvhan.get(key);
    if (held) {
      // 直连优先源失败：回退到刚扣住的 vvhan 新鲜数据。
      await upsertVvhanBoard(ctx, key, held.board, held.items, fetchedAt, held.index);
      vvhanCount++;
    } else {
      failedNames.push(SELF_SOURCES[key]?.name ?? key);
      // 失败写回数据库：卡片页脚能看到哪张刷失败了、为什么，
      // 不再只靠一次性提示（提示消失就无从查起）。旧条目保留。
      const message = friendlyError(
        reason instanceof Error ? reason.message : "未知错误",
      );
      await db
        .update(schema.boards)
        .set({ status: "error", lastError: message.slice(0, 300) })
        .where(eq(schema.boards.key, key));
    }
  }

  for (const key of staleVvhanKeys) {
    // 精选源直连失败时保留旧缓存并标停更，不让卡片消失。
    if (selfDoneKeys.has(key) || freshVvhanKeys.has(key)) continue;
    if (PINNED_ORDER.includes(key)) continue;
    const rows = await db
      .select({ source: schema.boards.source })
      .from(schema.boards)
      .where(eq(schema.boards.key, key));
    if (rows[0]?.source === "vvhan") {
      await db.delete(schema.boards).where(eq(schema.boards.key, key));
    }
  }

  if (vvhanFailed) failedNames.push("vvhan通道");
  const count = vvhanCount + selfNames.length;
  if (count === 0) throw new Error("vvhan 与自建直连都没有返回数据");
  // 订阅预警：刷新后扫描新榜单，命中关键词生成站内预警。
  const alertCount = await evaluateSubscriptions(ctx).catch(() => 0);
  ctx.invalidateQueries();
  return { count, vvhanCount, selfNames, failedNames, alertCount };
}

// ---------- 个人频道与订阅预警 ----------

async function getFavoriteKeys(ctx: Ctx): Promise<string[]> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.userPrefs)
    .where(eq(schema.userPrefs.key, "favoriteBoards"));
  try {
    const parsed = JSON.parse(rows[0]?.valueJson ?? "[]") as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

async function setFavoriteKeys(ctx: Ctx, keys: string[]) {
  const db = ctx.db<typeof schema>();
  const values = { key: "favoriteBoards", valueJson: JSON.stringify(keys) };
  await db
    .insert(schema.userPrefs)
    .values(values)
    .onConflictDoUpdate({ target: schema.userPrefs.key, set: values });
}

function shanghaiDayKey(ts: number): string {
  return new Date(ts + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// 刷新后扫描订阅：关键词命中标题且名次在上限内就生成预警，
// 同一订阅+榜单+标题每天只报一次。返回本轮新预警数。
async function evaluateSubscriptions(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const subs = await db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.enabled, 1));
  if (subs.length === 0) return 0;
  const boards = await loadBoards(ctx);
  const now = Date.now();
  const day = shanghaiDayKey(now);
  let created = 0;
  for (const sub of subs) {
    const keyword = sub.keyword.toLowerCase();
    for (const board of boards) {
      if (sub.boardKey && board.key !== sub.boardKey) continue;
      for (const item of board.items) {
        if (item.rank > sub.maxRank) continue;
        if (!item.title.toLowerCase().includes(keyword)) continue;
        const inserted = await db
          .insert(schema.alerts)
          .values({
            subscriptionId: sub.id,
            keyword: sub.keyword,
            boardKey: board.key,
            boardName: `${board.name}${board.subtitle ? ` · ${board.subtitle}` : ""}`,
            title: item.title,
            rank: item.rank,
            url: item.url,
            dedupeKey: `${sub.id}:${board.key}:${item.title}:${day}`,
            createdAt: now,
          })
          .onConflictDoNothing({ target: schema.alerts.dedupeKey })
          .returning({ id: schema.alerts.id });
        if (inserted[0]) created++;
      }
    }
  }
  await db
    .delete(schema.alerts)
    .where(lt(schema.alerts.createdAt, now - 30 * 24 * 60 * 60 * 1000));
  return created;
}

async function loadBoards(ctx: Ctx, itemLimit = 0): Promise<BoardOut[]> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.boards)
    .orderBy(asc(schema.boards.sort), asc(schema.boards.name));
  return rows.map((row) => {
    let items: Item[] = [];
    try {
      items = itemSchema.array().parse(JSON.parse(row.itemsJson));
    } catch {
      items = [];
    }
    const meta = boardMeta(row.key);
    return {
      key: row.key,
      name: row.name,
      subtitle: row.subtitle,
      updateTime: row.updateTime,
      fetchedAt: row.fetchedAt,
      status: row.status,
      lastError: row.lastError,
      pinned: row.pinned === 1,
      source: row.source,
      cadence: meta.cadence,
      hotLabel: meta.hotLabel,
      staleAfterMs: meta.staleHours * 60 * 60 * 1000,
      totalItems: items.length,
      items: (itemLimit > 0 ? items.slice(0, itemLimit) : items).map((item) => ({
        ...item,
        prevRank: item.prevRank ?? null,
      })),
    };
  });
}

function lastFetchedAt(boards: BoardOut[]): number {
  return boards.reduce((max, b) => Math.max(max, b.fetchedAt), 0);
}

const planEntrySchema = z.object({
  key: z.string(),
  name: z.string(),
  subtitle: z.string(),
  category: z.string(),
  externalUrl: z.string().nullable(),
  reason: z.string().nullable(),
  // live=已有数据，pending=有通道但暂无数据，external=无可靠路由只做外链
  status: z.enum(["live", "pending", "external"]),
});

const boardsResponse = z.object({
  boards: z.array(boardSchema),
  plan: z.array(planEntrySchema),
  coverage: z.object({
    total: z.number(),
    live: z.number(),
    pending: z.number(),
    external: z.number(),
  }),
  fetchedAt: z.number(),
  serverNow: z.number(),
  cacheTtlMs: z.number(),
  // 个人频道关注的榜单与未读预警数（页签角标用）。
  favoriteKeys: z.array(z.string()),
  unreadAlerts: z.number(),
});

function planWithStatus(boards: BoardOut[]) {
  const liveKeys = new Set(boards.filter((b) => b.items.length > 0).map((b) => b.key));
  const plan = PLAN_CATALOG.map((p) => ({
    key: p.key,
    name: p.name,
    subtitle: p.subtitle,
    category: p.category,
    externalUrl: p.externalUrl ?? null,
    reason: p.reason ?? null,
    status: (p.externalUrl
      ? "external"
      : liveKeys.has(p.key)
        ? "live"
        : "pending") as "live" | "pending" | "external",
  }));
  return {
    plan,
    coverage: {
      total: plan.length,
      live: plan.filter((p) => p.status === "live").length,
      pending: plan.filter((p) => p.status === "pending").length,
      external: plan.filter((p) => p.status === "external").length,
    },
  };
}

// ---------- AI 概述（详情页） ----------
// 点条目先进自有详情页：标题/排名/热度/更新时间 + AI 整理的概述 + 原站外链。
// 概述走用户自己的 OpenAI 兼容中转站，配置在环境变量里（AI_BASE_URL /
// AI_API_KEY / AI_MODEL，见 .env.example），模型并行竞速调用
// deepseek-v4.1-flash-1017 / deepseek-v4.1-flash / glm-5.3-flash 并行竞速。
// 生成前先搜参考材料打底，提示词要求
// 只依据标题和材料写、材料不足就明说，不编造；结果缓存 24 小时。

const SUMMARY_CACHE_MS = 24 * 60 * 60 * 1000;

const summarySchema = z.object({
  overview: z.string(),
  happened: z.string(),
  whyHot: z.string(),
  views: z.string(),
  points: z.array(z.string()),
  sources: z.array(z.object({ title: z.string(), url: z.string() })),
  model: z.string(),
  generatedAt: z.number(),
});

const summaryResponse = z.object({
  ok: z.boolean(),
  status: z.enum(["cached", "generated", "error", "unavailable"]),
  note: z.string(),
  summary: summarySchema.nullable(),
});

type SummaryOut = z.infer<typeof summarySchema>;
type SummaryResponse = z.infer<typeof summaryResponse>;

function summaryCacheKey(boardKey: string, title: string, url: string): string {
  // zh2：概述强制简体中文解释后换缓存键，旧缓存（国外条目可能是英文）
  // 不再展示，重新整理生成中文版。
  return `zh2:${JSON.stringify([boardKey, title, url])}`;
}

function chineseCharCount(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
}

// 旧推送正文末尾带模型署名，展示时去掉（用户不看模型信息）。
function stripModelMention(body: string): string {
  return body.replace(/由\s*[A-Za-z0-9][A-Za-z0-9._-]*\s*整理/g, "整理");
}

async function loadCachedSummary(
  ctx: Ctx,
  cacheKey: string,
): Promise<SummaryOut | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.summaries)
    .where(eq(schema.summaries.cacheKey, cacheKey));
  const row = rows[0];
  if (!row) return null;
  let points: string[] = [];
  let sources: { title: string; url: string }[] = [];
  try {
    points = z.array(z.string()).parse(JSON.parse(row.pointsJson));
  } catch {
    points = [];
  }
  try {
    sources = z
      .array(z.object({ title: z.string(), url: z.string() }))
      .parse(JSON.parse(row.sourcesJson));
  } catch {
    sources = [];
  }
  return {
    overview: row.overview,
    happened: row.happened,
    whyHot: row.whyHot,
    views: row.views,
    points,
    sources,
    model: row.model,
    generatedAt: row.createdAt,
  };
}

interface SearchContext {
  material: string;
  sources: { title: string; url: string }[];
}

async function searchContext(ctx: Ctx, title: string): Promise<SearchContext> {
  try {
    // 整个生成请求有 30 秒上限，搜索最多等 3.5 秒，超时就只凭标题生成，
    // 给后面的模型调用留足时间。
    const res = await Promise.race([
      ctx.tool.web_search(title, { language_code: "zh", timeout_secs: 8 }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
    ]);
    if (!res) return { material: "", sources: [] };
    // 相关性过滤：搜索结果里常混入无关页面。分词按语言分开：英文/数字
    // 按单词（>=3 字母），中文按二字词组——旧版把英文标题也切二字组，
    // 短标题和英文标题很容易被误筛。阈值随词数放宽。
    const tokens = new Set<string>();
    for (const w of title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) tokens.add(w);
    for (const run of title.match(/[\u4e00-\u9fff]+/g) ?? []) {
      if (run.length === 1) tokens.add(run);
      for (let i = 0; i + 2 <= run.length; i++) tokens.add(run.slice(i, i + 2));
    }
    const minScore = tokens.size <= 2 ? 1 : tokens.size <= 6 ? 2 : 3;
    const compactTitle = title.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
    const scoreOf = (text: string) => {
      const hay = text.toLowerCase();
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score++;
      return score;
    };
    const results = (res.content.results ?? [])
      .filter((r) => {
        const haystack = `${r.title ?? ""} ${r.snippet ?? ""}`;
        if (compactTitle.length >= 4 &&
            haystack.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase().includes(compactTitle)) {
          return true;
        }
        return scoreOf(haystack) >= minScore;
      })
      .slice(0, 4);
    const lines: string[] = [];
    const sources: { title: string; url: string }[] = [];
    const seenUrls = new Set<string>();
    for (const r of results) {
      const snippet = (r.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (!r.title && !snippet) continue;
      const meta = [r.source, r.published_at].filter(Boolean).join("，");
      lines.push(
        `[${lines.length + 1}] ${r.title}${meta ? `（${meta}）` : ""}\n${snippet}`,
      );
      // 展示的参考来源要求标题本身相关，避免列出自动生成的无关标题。
      if (r.url && scoreOf(r.title ?? "") >= 1 && !seenUrls.has(r.url) && sources.length < 5) {
        seenUrls.add(r.url);
        sources.push({ title: r.title || r.url, url: r.url });
      }
    }
    return { material: lines.join("\n\n"), sources };
  } catch {
    // 搜不到参考材料时只凭标题生成，提示词会要求明说信息不足。
    return { material: "", sources: [] };
  }
}

function buildSummaryPrompt(
  board: BoardOut,
  item: Item,
  material: string,
): string {
  // 提示词刻意写短：两个模型都会先花大量 token 思考，字段字数限制和
  // JSON 格式会让思考膨胀到正文为空（2026-12-08 实测），分行标签最稳。
  return [
    "你是热榜编辑。只根据标题和参考材料写概述，让读者不点原站也大概知道讲什么；不编造材料里没有的人名、数字、时间、引语、原因，材料不足就明说仅凭标题能确认什么、细节需点原站。参考材料可能无关或过时，只用与标题直接相关的内容。",
    "全部用简体中文解释：标题或参考材料是英文等外文时，先理解并翻译成中文再说明，不要照抄外文句子、不要输出整句英文；公司、产品、项目等专有名词可保留原文，但要用中文说明它是什么、发生了什么。",
    "",
    `榜单：${board.name}${board.subtitle ? ` ${board.subtitle}` : ""}第 ${item.rank} 名${item.hot ? `，热度 ${item.hot}` : ""}，更新于 ${board.updateTime || "未知"}`,
    `标题：${item.title}`,
    material ? `参考材料：\n${material}` : "参考材料：无。",
    "",
    "按下面格式输出，每项 1-2 句、简洁，不要其它文字：",
    "概述：这条大概讲什么",
    "发生了什么：",
    "为什么火：",
    "各方说法：",
    "要点：用分号分隔 3 条",
  ].join("\n");
}

function parseSummaryContent(content: string): Omit<SummaryOut, "sources" | "model" | "generatedAt"> | null {
  // 首选分行标签格式，兼容模型偶尔输出的 JSON。
  const labeled: Record<string, string> = {};
  let current = "";
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(概述|发生了什么|为什么火|各方说法|要点)\s*[:：]\s*(.*)$/);
    if (match) {
      current = match[1] ?? "";
      labeled[current] = (match[2] ?? "").trim();
    } else if (current && line.trim()) {
      labeled[current] = `${labeled[current] ?? ""}${line.trim()}`;
    }
  }
  if (labeled["概述"] || labeled["发生了什么"]) {
    return {
      overview: labeled["概述"] ?? "",
      happened: labeled["发生了什么"] ?? "",
      whyHot: labeled["为什么火"] ?? "",
      views: labeled["各方说法"] ?? "",
      points: (labeled["要点"] ?? "")
        .split(/[；;]/)
        .map((point) => point.trim())
        .filter(Boolean)
        .slice(0, 5),
    };
  }
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const raw = asRecord(JSON.parse(content.slice(start, end + 1)) as unknown);
      const parsed = {
        overview: asString(raw.overview).trim(),
        happened: asString(raw.happened).trim(),
        whyHot: asString(raw.whyHot).trim(),
        views: asString(raw.views).trim(),
        points: asArray(raw.points)
          .map((point) => asString(point).trim())
          .filter(Boolean)
          .slice(0, 5),
      };
      if (parsed.overview || parsed.happened) return parsed;
    } catch {
      // 落到下面的纯文本兜底。
    }
  }
  const text = content.replace(/\s+/g, " ").trim();
  if (text.length < 20) return null;
  return { overview: text.slice(0, 600), happened: "", whyHot: "", views: "", points: [] };
}

// 同一条并发点击只生成一次，其余等同一个结果。
const summaryInFlight = new Map<string, Promise<SummaryResponse>>();

// 生成并缓存一条概述（详情页点击和精选预热共用）。
function generateSummary(
  ctx: Ctx,
  board: BoardOut,
  item: Item,
  cached: SummaryOut | null,
  singleModel = false,
): Promise<SummaryResponse> {
  const cacheKey = summaryCacheKey(board.key, item.title, item.url);
  const existing = summaryInFlight.get(cacheKey);
  if (existing) return existing;
  const task = (async (): Promise<SummaryResponse> => {
    const { material, sources } = await searchContext(ctx, item.title);
    const prompt = buildSummaryPrompt(board, item, material);
    let result: { ok: boolean; model: string; content: string; error: string };
    try {
      result = await ctx.executePrivileged(aiContracts.generateSummary, {
        prompt,
        spaceDir: ctx.spaceDir,
        singleModel,
      });
    } catch {
      // 失败原因不展示给用户（不露模型/调用细节），只给可重试的提示。
      return {
        ok: false,
        status: "error",
        note: "概述整理失败，可重试或点原站看原文。",
        summary: cached,
      };
    }
    if (!result.ok) {
      return {
        ok: false,
        status: "error",
        note: "概述整理失败，可重试或点原站看原文。",
        summary: cached,
      };
    }
    const parsed = parseSummaryContent(result.content);
    if (!parsed) {
      return {
        ok: false,
        status: "error",
        note: "概述整理失败，可重试或点原站看原文。",
        summary: cached,
      };
    }
    // 展示内容必须是中文解释：整理结果几乎没有中文就不缓存、不展示。
    if (
      chineseCharCount(
        `${parsed.overview}${parsed.happened}${parsed.whyHot}${parsed.views}${parsed.points.join("")}`,
      ) < 8
    ) {
      return {
        ok: false,
        status: "error",
        note: "概述整理失败，可重试或点原站看原文。",
        summary: cached,
      };
    }
    const summary: SummaryOut = {
      ...parsed,
      sources,
      model: result.model,
      generatedAt: Date.now(),
    };
    const db = ctx.db<typeof schema>();
    const values = {
      cacheKey,
      boardKey: board.key,
      title: item.title,
      url: item.url,
      overview: summary.overview,
      happened: summary.happened,
      whyHot: summary.whyHot,
      views: summary.views,
      pointsJson: JSON.stringify(summary.points),
      sourcesJson: JSON.stringify(summary.sources),
      model: summary.model,
      createdAt: summary.generatedAt,
    };
    await db
      .insert(schema.summaries)
      .values(values)
      .onConflictDoUpdate({ target: schema.summaries.cacheKey, set: values });
    ctx.invalidateQueries();
    return { ok: true, status: "generated", note: "刚刚生成的概述", summary };
  })();
  summaryInFlight.set(cacheKey, task);
  return task.finally(() => {
    if (summaryInFlight.get(cacheKey) === task) summaryInFlight.delete(cacheKey);
  });
}

function friendlyError(message: string): string {
  if (/ECONNRESET|socket connection was closed/i.test(message)) return "连接被上游重置";
  if (/aborted|timeout/i.test(message)) return "请求超时";
  if (/fetch failed/i.test(message)) return "网络请求失败";
  return message.slice(0, 120);
}

function assertOwner(ctx: Ctx, what: string) {
  if (ctx.viewer && !ctx.viewer.isOwner) {
    throw new Error(`只有站主可以${what}`);
  }
}

function shanghaiDateText(ts: number): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

// ---------- 跨平台事件聚合 ----------
// 把同一件事在多个榜单上的条目聚成一张事件卡：中文标题取 3/4 字组、
// 英文取词组与带数字的词，按稀有度打分贪心聚类（与簇内任一条强
// 相关才并入，避免链式漂移把同话题的不同事串成一团）。话题词
// （具身智能/大模型/回购公司股份等）不作聚合依据。

const EVENT_GENERIC = [
  "回应", "官方", "发布", "表示", "宣布", "最新", "今日", "今年", "如何",
  "为什么", "什么", "中国", "全球", "全国", "视频", "网友", "关注", "事件",
  "相关", "已经", "可以", "一个", "记者", "报道", "消息", "现场", "近日",
  "目前", "正在", "问题", "情况", "工作", "生活", "社会", "发展", "推进",
  "加强", "提高", "实现", "完成", "开展", "举行", "召开", "参加", "出席",
  "发表", "指出", "强调", "要求", "希望", "认为", "觉得", "知道", "看到",
  "想到", "得到", "来到", "回到", "说到", "提到", "谈到", "男子", "女子",
  "多个", "一名", "热议", "通过", "进行", "之后", "之前", "期间", "了解",
  "据悉", "日前", "对于", "因为", "所以", "但是", "如果", "虽然", "而且",
  "或者", "还是", "还有", "没有", "不是", "就是", "也是", "都是", "一次",
  "一种", "一样", "一起", "一直", "一下", "起来", "出来", "进去", "回来",
  "过来", "过去", "现在", "时候", "时间", "具身智能", "智能体", "大模型",
  "人工智能", "公司股份", "这家公司", "回购公司", "股份有限", "有限公司",
  "控股股东", "机器人", "新能源", "半导体", "芯片", "模型", "智能", "科技",
  "公司", "股份", "投资", "建设", "项目", "亿元", "万元", "增长", "下降",
  "市场", "行业", "企业", "产品", "服务", "用户", "平台", "系统", "功能",
  "升级", "更新", "正式", "全新", "首个", "首次", "首支", "片段", "电影",
  "一文看懂", "开庭审理", "公开开庭", "一文", "看懂", "开庭", "审理",
  "委员会", "董事会", "亿美元", "元素", "演变", "成员",
];

function eventGrams(title: string): Set<string> {
  const grams = new Set<string>();
  for (const run of title.match(/[\u4e00-\u9fff]+/g) ?? []) {
    for (const n of [3, 4]) {
      for (let i = 0; i + n <= run.length; i++) {
        const gram = run.slice(i, i + n);
        if (EVENT_GENERIC.some((g) => gram.includes(g))) continue;
        grams.add(gram);
      }
    }
  }
  const words = title.match(/[A-Za-z][A-Za-z0-9]*/g) ?? [];
  for (let i = 0; i + 1 < words.length; i++) {
    grams.add(`${words[i]} ${words[i + 1]}`.toLowerCase());
  }
  for (const word of words) {
    if (/\d/.test(word) && word.length >= 3) grams.add(word.toLowerCase());
  }
  for (const m of title.match(/\d+(?:\.\d+)?(?:亿|万)/g) ?? []) grams.add(m);
  return grams;
}

interface EventItem {
  boardKey: string;
  boardName: string;
  subtitle: string;
  source: BoardSource;
  updateTime: string;
  rank: number;
  title: string;
  hot: string;
  url: string;
  prevRank: number | null;
}

function clusterEvents(boards: BoardOut[]): {
  title: string;
  boardCount: number;
  bestRank: number;
  score: number;
  items: EventItem[];
}[] {
  const pool: (EventItem & { grams: Set<string>; order: number })[] = [];
  boards.forEach((board, order) => {
    for (const item of board.items.slice(0, 20)) {
      pool.push({
        boardKey: board.key,
        boardName: board.name,
        subtitle: board.subtitle,
        source: board.source,
        updateTime: board.updateTime,
        rank: item.rank,
        title: item.title,
        hot: item.hot,
        url: item.url,
        prevRank: item.prevRank,
        grams: eventGrams(item.title),
        order,
      });
    }
  });
  const df = new Map<string, number>();
  for (const item of pool) {
    for (const gram of item.grams) df.set(gram, (df.get(gram) ?? 0) + 1);
  }
  const normalize = (t: string) => t.toLowerCase().replace(/[^\w\u4e00-\u9fff]/g, "");
  const matchScore = (
    a: (typeof pool)[number],
    b: (typeof pool)[number],
  ): number => {
    const na = normalize(a.title);
    if (na.length >= 4 && na === normalize(b.title)) return 10;
    const shared = [...a.grams].filter(
      (g) => b.grams.has(g) && (df.get(g) ?? 0) <= 10,
    );
    if (shared.length === 0) return 0;
    const cjk = shared.filter((g) => /[\u4e00-\u9fff]/.test(g) && !/^\d/.test(g));
    const other = shared.length - cjk.length;
    const score = shared.reduce((sum, g) => sum + 2 / (df.get(g) ?? 1), 0);
    if (cjk.length >= 2 && score >= 0.55) return score;
    if (cjk.length >= 1 && other >= 1 && score >= 0.8) return score;
    if (other >= 2 && score >= 0.8) return score;
    return 0;
  };

  const sorted = [...pool].sort((a, b) => a.rank - b.rank || a.order - b.order);
  const clusters: (typeof pool)[] = [];
  // gram -> 簇下标，只和共享 gram 的簇比，避免全量两两比较。
  const gramToClusters = new Map<string, Set<number>>();
  for (const item of sorted) {
    const candidateIdx = new Set<number>();
    for (const gram of item.grams) {
      for (const idx of gramToClusters.get(gram) ?? []) candidateIdx.add(idx);
    }
    let bestIdx = -1;
    let bestScore = 0;
    for (const idx of candidateIdx) {
      const cluster = clusters[idx];
      if (!cluster || cluster.some((x) => x.boardKey === item.boardKey)) continue;
      const score = Math.max(...cluster.map((x) => matchScore(item, x)));
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
    let targetIdx: number;
    if (bestIdx >= 0 && bestScore > 0) {
      clusters[bestIdx]?.push(item);
      targetIdx = bestIdx;
    } else {
      clusters.push([item]);
      targetIdx = clusters.length - 1;
    }
    for (const gram of item.grams) {
      const set = gramToClusters.get(gram) ?? new Set<number>();
      set.add(targetIdx);
      gramToClusters.set(gram, set);
    }
  }

  return clusters
    .filter((c) => new Set(c.map((x) => x.boardKey)).size >= 2)
    .map((cluster) => {
      const items = [...cluster]
        .sort((a, b) => a.rank - b.rank || a.order - b.order)
        .map(({ grams: _grams, order: _order, ...rest }) => rest);
      const boardCount = new Set(items.map((x) => x.boardKey)).size;
      const bestRank = Math.min(...items.map((x) => x.rank));
      // 代表标题：名次靠前里最短的一条，通常最干净。
      const head = items.filter((x) => x.rank <= 3);
      const title =
        head.length > 0
          ? ([...head].sort((a, b) => a.title.length - b.title.length)[0]
              ?.title ?? "")
          : (items[0]?.title ?? "");
      const score =
        boardCount * 100 +
        items.reduce((sum, x) => sum + Math.max(0, 21 - x.rank), 0);
      return { title, boardCount, bestRank, score, items };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 40);
}

export const Actions = {
  getBoards: defineAction({
    description:
      "按需读取缓存热榜和 59 入口覆盖情况：scope=pinned 只回精选 9 源、mine 只回个人频道关注的榜、category 只回该分类、all 回全部、none 只回覆盖情况；每榜先回前 15 条（展开时用 getBoard 拉全量），条目带与上一轮对比的旧名次。缓存为空或超过 15 分钟时自动刷新后再返回。",
    request: z.object({
      scope: z.enum(["pinned", "all", "category", "none", "mine"]).default("all"),
      category: z.string().max(20).default(""),
    }),
    response: boardsResponse,
    privileged: [aiContracts.fetch36kr, aiContracts.fetchSlow],
    async handler(ctx, args): Promise<z.infer<typeof boardsResponse>> {
      let boards = await loadBoards(ctx, 15);
      if (boards.length === 0 || Date.now() - lastFetchedAt(boards) > AUTO_REFRESH_MS) {
        try {
          await refreshAll(ctx);
          boards = await loadBoards(ctx, 15);
        } catch {
          // 上游失败时先给缓存（可能为空），页面上有刷新按钮可重试。
        }
      }
      // 趋势记录首次启用：还没有任何快照时，用当前榜单存第一份，
      // 之后的升降与曲线从这里开始积累。
      const db = ctx.db<typeof schema>();
      const anySnapshot = await db
        .select({ id: schema.snapshots.id })
        .from(schema.snapshots)
        .limit(1);
      if (!anySnapshot[0] && boards.length > 0) {
        const full = await loadBoards(ctx);
        for (const board of full) {
          await recordSnapshot(ctx, board.key, board.items, Date.now(), true);
        }
      }
      const favoriteKeys = await getFavoriteKeys(ctx);
      const unread = await db
        .select({ id: schema.alerts.id })
        .from(schema.alerts)
        .where(isNull(schema.alerts.readAt));
      const visible =
        args.scope === "none"
          ? []
          : args.scope === "pinned"
            ? boards.filter((b) => b.pinned)
            : args.scope === "mine"
              ? favoriteKeys
                  .map((key) => boards.find((b) => b.key === key))
                  .filter((b): b is BoardOut => Boolean(b))
              : args.scope === "category"
                ? boards.filter((b) =>
                    PLAN_CATALOG.some(
                      (entry) => entry.key === b.key && entry.category === args.category,
                    ),
                  )
                : boards;
      return {
        boards: visible,
        ...planWithStatus(boards),
        fetchedAt: lastFetchedAt(boards),
        serverNow: Date.now(),
        cacheTtlMs: CACHE_TTL_MS,
        favoriteKeys,
        unreadAlerts: unread.length,
      };
    },
  }),

  getBoard: defineAction({
    description: "读取单个榜单的全部条目（卡片展开时按需拉取）。",
    request: z.object({ key: z.string().min(1).max(40) }),
    response: z.object({ board: boardSchema.nullable() }),
    async handler(ctx, args) {
      const boards = await loadBoards(ctx);
      return { board: boards.find((b) => b.key === args.key) ?? null };
    },
  }),

  getBoardItem: defineAction({
    description: "按榜单 key 和标题定位一条条目（详情页深链恢复用）。",
    request: z.object({
      boardKey: z.string().min(1).max(40),
      title: z.string().trim().min(1).max(500),
    }),
    response: z.object({
      board: boardSchema.nullable(),
      item: itemSchema.nullable(),
    }),
    async handler(ctx, args) {
      const boards = await loadBoards(ctx);
      const board = boards.find((b) => b.key === args.boardKey) ?? null;
      const item = board?.items.find((i) => i.title === args.title) ?? null;
      return { board: item ? board : null, item };
    },
  }),

  searchAll: defineAction({
    description:
      "全站搜索：同时搜全部榜单条目标题、已生成的 AI 概述和定时任务推送，返回分组结果。",
    request: z.object({ keyword: z.string().trim().min(1).max(60) }),
    response: z.object({
      items: z.array(
        z.object({
          boardKey: z.string(),
          boardName: z.string(),
          subtitle: z.string(),
          source: boardSchema.shape.source,
          updateTime: z.string(),
          item: itemSchema,
        }),
      ),
      summaries: z.array(
        z.object({
          boardKey: z.string(),
          boardName: z.string(),
          title: z.string(),
          url: z.string(),
          overview: z.string(),
        }),
      ),
      digests: z.array(
        z.object({
          id: z.number(),
          kind: z.enum(["daily", "weekly", "health", "custom"]),
          title: z.string(),
          excerpt: z.string(),
          createdAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const kw = args.keyword.toLowerCase();
      const boards = await loadBoards(ctx);
      const items = [];
      for (const board of boards) {
        for (const item of board.items) {
          if (item.title.toLowerCase().includes(kw)) {
            items.push({
              boardKey: board.key,
              boardName: board.name,
              subtitle: board.subtitle,
              source: board.source,
              updateTime: board.updateTime,
              item,
            });
            if (items.length >= 120) break;
          }
        }
        if (items.length >= 120) break;
      }
      const db = ctx.db<typeof schema>();
      const likeKw = `%${args.keyword.replace(/[%_\\]/g, "")}%`;
      const summaryRows = await db
        .select()
        .from(schema.summaries)
        .where(
          or(
            like(schema.summaries.title, likeKw),
            like(schema.summaries.overview, likeKw),
            like(schema.summaries.happened, likeKw),
            like(schema.summaries.whyHot, likeKw),
            like(schema.summaries.views, likeKw),
          ),
        )
        .limit(60);
      const boardNameOf = (key: string) =>
        boards.find((b) => b.key === key)?.name ??
        PLAN_CATALOG.find((entry) => entry.key === key)?.name ??
        key;
      const digestRows = await db
        .select()
        .from(schema.digests)
        .where(or(like(schema.digests.title, likeKw), like(schema.digests.body, likeKw)))
        .orderBy(desc(schema.digests.id))
        .limit(20);
      return {
        items,
        // 只展示中文版概述缓存（zh2），旧缓存不再露出。
        summaries: summaryRows
          .filter((r) => r.cacheKey.startsWith("zh2:"))
          .slice(0, 30)
          .map((r) => ({
          boardKey: r.boardKey,
          boardName: boardNameOf(r.boardKey),
          title: r.title,
          url: r.url,
          overview: r.overview,
        })),
        digests: digestRows.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          excerpt: stripModelMention(r.body).replace(/\s+/g, " ").slice(0, 160),
          createdAt: r.createdAt,
        })),
      };
    },
  }),

  refreshBoards: defineAction({
    description:
      "刷新全部热榜并更新缓存：覆盖 v3 方案 59 入口中可接通的源，vvhan 还在更新的走 vvhan，停更或没提供的走自建直连，AI/科技走官方免费源（GitHub/HF/arXiv/HN/RSS），财联社/雪球/懂球帝走 NewsNow 中转，贴吧/豆瓣讨论走 DailyHotApi 中转，36氪官方接口直连（中转兜底）；force=false 时 5 分钟缓存未过期则直接返回缓存，定时任务和手动刷新用 force=true。",
    request: z.object({ force: z.boolean().default(false) }),
    response: z.object({
      ok: z.boolean(),
      boardCount: z.number(),
      fetchedAt: z.number(),
      note: z.string(),
    }),
    privileged: [aiContracts.fetch36kr, aiContracts.fetchSlow],
    async handler(ctx, args) {
      const boards = await loadBoards(ctx);
      const fetchedAt = lastFetchedAt(boards);
      const age = Date.now() - fetchedAt;
      if (boards.length > 0 && !args.force && age < CACHE_TTL_MS) {
        return {
          ok: true,
          boardCount: boards.length,
          fetchedAt,
          note: "缓存未过期（5 分钟内），未重新调用上游",
        };
      }
      if (boards.length > 0 && args.force && age < ANTI_SPAM_MS) {
        return {
          ok: true,
          boardCount: boards.length,
          fetchedAt,
          note: "刚刚刷新过，30 秒内不重复调用上游",
        };
      }
      try {
        const result = await refreshAll(ctx);
        const parts = [`vvhan ${result.vvhanCount} 个`];
        if (result.selfNames.length > 0) {
          parts.push(`自建/官方/中转 ${result.selfNames.length} 个`);
        }
        if (result.failedNames.length > 0) {
          parts.push(`${result.failedNames.join("、")}刷新失败，保留缓存`);
        }
        if (result.alertCount > 0) {
          parts.push(`订阅命中 ${result.alertCount} 条新预警`);
        }
        return {
          ok: true,
          boardCount: result.count,
          fetchedAt: Date.now(),
          note: `已更新 ${result.count} 个榜单（${parts.join("；")}）`,
        };
      } catch (e) {
        return {
          ok: false,
          boardCount: boards.length,
          fetchedAt,
          note: `刷新失败，继续显示缓存：${e instanceof Error ? e.message : "未知错误"}`,
        };
      }
    },
  }),

  refreshBoard: defineAction({
    description:
      "单独刷新某一个榜单（key 如 wbHot、douyinHot、ghDaily、cls）：抖音先走官方接口直连、失败回退 vvhan；vvhan 有的源先看是否还在更新，在更用 vvhan，停更或没提供则用自建/官方/中转通道；都失败时保留该榜缓存并记录错误。",
    request: z.object({ key: z.string().min(1).max(40) }),
    response: z.object({
      ok: z.boolean(),
      note: z.string(),
      board: boardSchema.nullable(),
    }),
    privileged: [aiContracts.fetch36kr, aiContracts.fetchSlow],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const fetchedAt = Date.now();
      try {
        if (PREFER_SELF.has(args.key) && SELF_SOURCES[args.key]) {
          try {
            const name = await upsertSelfBoard(ctx, args.key, fetchedAt);
            await evaluateSubscriptions(ctx).catch(() => 0);
            ctx.invalidateQueries();
            const boards = await loadBoards(ctx);
            return {
              ok: true,
              note: `已用官方接口直连刷新${name}`,
              board: boards.find((b) => b.key === args.key) ?? null,
            };
          } catch {
            // 直连失败则继续走下面的 vvhan 路。
          }
        }
        let vvhanNote = "";
        // vvhan 只提供少数源；其余源直接走自建/官方/中转，不白打一次 vvhan。
        // 微博/百度/知乎/36氪的 vvhan 单榜接口长期 500（实测每次白等
        // 1-5 秒），单刷直接走自建；全量刷新仍会看 vvhan 是否恢复更新。
        const vvhanCapable =
          !SELF_SOURCES[args.key] ||
          ["douyinHot", "itNews", "toutiao"].includes(args.key);
        try {
          if (!vvhanCapable) throw new Error("skip-vvhan");
          const payload = (await fetchJson(
            `${VVHAN_BASE}?type=${encodeURIComponent(args.key)}`,
            { timeoutMs: 7000 },
          )) as UpstreamBoard;
          const items = parseVvhanItems(payload?.data);
          if (payload && payload.success !== false && items.length > 0) {
            if (vvhanBoardFresh(payload)) {
              await upsertVvhanBoard(ctx, args.key, payload, items, fetchedAt, 0);
              await evaluateSubscriptions(ctx).catch(() => 0);
              ctx.invalidateQueries();
              const boards = await loadBoards(ctx);
              return {
                ok: true,
                note: "已用 vvhan 刷新",
                board: boards.find((b) => b.key === args.key) ?? null,
              };
            }
            vvhanNote = "vvhan 该源已停更";
          } else {
            vvhanNote = "vvhan 未提供该源";
          }
        } catch {
          vvhanNote = vvhanCapable ? "vvhan 该源调用失败" : "";
        }

        if (SELF_SOURCES[args.key]) {
          const name = await upsertSelfBoard(ctx, args.key, fetchedAt);
          await evaluateSubscriptions(ctx).catch(() => 0);
          ctx.invalidateQueries();
          const boards = await loadBoards(ctx);
          return {
            ok: true,
            note: vvhanNote ? `${vvhanNote}，已刷新${name}` : `已刷新${name}`,
            board: boards.find((b) => b.key === args.key) ?? null,
          };
        }
        throw new Error(vvhanNote || "上游未返回该榜单数据");
      } catch (e) {
        const message = friendlyError(
          e instanceof Error ? e.message : "未知错误",
        );
        await db
          .update(schema.boards)
          .set({ status: "error", lastError: message })
          .where(eq(schema.boards.key, args.key));
        ctx.invalidateQueries();
        const boards = await loadBoards(ctx);
        return {
          ok: false,
          note: `刷新失败，保留缓存：${message}`,
          board: boards.find((b) => b.key === args.key) ?? null,
        };
      }
    },
  }),

  getItemSummary: defineAction({
    description:
      "取某条热榜条目的 AI 概述（详情页用）：先读 24 小时缓存，没有或 force=true 时先搜参考材料再整理生成概述/发生了什么/为什么火/各方说法/要点并缓存，全部用简体中文解释（国外信息也翻译成中文说明）；条目必须在当前榜单缓存里，失败时返回 error 状态、不编造内容。",
    request: z.object({
      boardKey: z.string().min(1).max(40),
      title: z.string().trim().min(1).max(500),
      url: z.string().min(1).max(2000),
      force: z.boolean().default(false),
    }),
    response: summaryResponse,
    privileged: [aiContracts.generateSummary],
    async handler(ctx, args): Promise<SummaryResponse> {
      const boards = await loadBoards(ctx);
      const board = boards.find((b) => b.key === args.boardKey);
      const item =
        board?.items.find((i) => i.title === args.title && i.url === args.url) ??
        board?.items.find((i) => i.title === args.title);
      if (!board || !item) {
        // 条目已掉出榜单但概述还在缓存里（搜索/深链点进来）：照常给看。
        const cached = await loadCachedSummary(
          ctx,
          summaryCacheKey(args.boardKey, args.title, args.url),
        );
        if (cached) {
          return { ok: true, status: "cached", note: "已缓存的概述", summary: cached };
        }
        return {
          ok: false,
          status: "error",
          note: "这条已不在当前榜单里，刷新榜单后再点开看。",
          summary: null,
        };
      }

      const cacheKey = summaryCacheKey(board.key, item.title, item.url);
      const cached = await loadCachedSummary(ctx, cacheKey);
      if (cached && !args.force && Date.now() - cached.generatedAt < SUMMARY_CACHE_MS) {
        return { ok: true, status: "cached", note: "已缓存的概述", summary: cached };
      }
      // 生成要花站主中转站的额度：非站主只看已缓存的概述。
      if (ctx.viewer && !ctx.viewer.isOwner) {
        return cached
          ? { ok: true, status: "cached", note: "已缓存的概述", summary: cached }
          : {
              ok: false,
              status: "unavailable",
              note: "这条的 AI 概述还没有生成，可点原站链接看原文。",
              summary: null,
            };
      }
      return generateSummary(ctx, board, item, cached);
    },
  }),

  prewarmSummaries: defineAction({
    description:
      "预热 AI 概述：为精选 9 源前 10 名里还没有新鲜缓存的条目提前生成概述（每轮最多 maxItems 条、3 路并行），点开详情直接有得看。页面打开/刷新后和定时任务都会调用，已缓存的跳过。",
    request: z.object({
      maxItems: z.number().int().positive().max(12).default(6),
    }),
    response: z.object({
      attempted: z.number(),
      generated: z.number(),
      remaining: z.number(),
      note: z.string(),
    }),
    privileged: [aiContracts.generateSummary],
    async handler(ctx, args) {
      if (ctx.viewer && !ctx.viewer.isOwner) {
        return { attempted: 0, generated: 0, remaining: 0, note: "非站主不预热" };
      }
      const boards = await loadBoards(ctx);
      const db = ctx.db<typeof schema>();
      const cachedRows = await db
        .select({ cacheKey: schema.summaries.cacheKey, createdAt: schema.summaries.createdAt })
        .from(schema.summaries);
      const fresh = new Set(
        cachedRows
          .filter((r) => Date.now() - r.createdAt < SUMMARY_CACHE_MS)
          .map((r) => r.cacheKey),
      );
      const candidates: { board: BoardOut; item: Item }[] = [];
      for (const board of boards.filter((b) => b.pinned)) {
        for (const item of board.items.slice(0, 10)) {
          if (!fresh.has(summaryCacheKey(board.key, item.title, item.url))) {
            candidates.push({ board, item });
          }
        }
      }
      // 先补各榜榜首，再往下排。
      candidates.sort(
        (x, y) =>
          x.item.rank - y.item.rank ||
          PINNED_ORDER.indexOf(x.board.key) - PINNED_ORDER.indexOf(y.board.key),
      );
      const batch = candidates.slice(0, args.maxItems);
      const startedAt = Date.now();
      const settled = await mapPool(batch, 4, async ({ board, item }) => {
        if (Date.now() - startedAt > 22000) throw new Error("本轮预热时间到");
        const cached = await loadCachedSummary(
          ctx,
          summaryCacheKey(board.key, item.title, item.url),
        );
        return generateSummary(ctx, board, item, cached, true);
      });
      const generated = settled.filter(
        (r) => r.status === "fulfilled" && r.value.ok,
      ).length;
      return {
        attempted: batch.length,
        generated,
        remaining: candidates.length - generated,
        note:
          candidates.length === 0
            ? "精选前 10 名概述都已缓存"
            : `预热生成 ${generated}/${batch.length} 条，还剩 ${candidates.length - generated} 条待补`,
      };
    },
  }),

  generateDigest: defineAction({
    description:
      "生成一条 AI 大事并写入 AI 大事板块：daily=AI 每日大事、weekly=AI 每周大事（基于当前 AI 相关榜单标题整理，全部中文解释、不编造标题外细节）、health=源巡检（覆盖/失败/停更清单）。同日同类已生成则不重复。",
    request: z.object({ kind: z.enum(["daily", "weekly", "health"]) }),
    response: z.object({
      ok: z.boolean(),
      id: z.number().nullable(),
      title: z.string(),
      note: z.string(),
    }),
    privileged: [aiContracts.generateSummary],
    async handler(ctx, args) {
      assertOwner(ctx, "生成推送");
      const boards = await loadBoards(ctx);
      const dateText = shanghaiDateText(Date.now());
      const title =
        args.kind === "daily"
          ? `AI 每日大事 · ${dateText}`
          : args.kind === "weekly"
            ? `AI 每周大事 · ${dateText}`
            : `源巡检 · ${dateText}`;
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.digests.id })
        .from(schema.digests)
        .where(eq(schema.digests.title, title));
      if (existing[0]) {
        return { ok: true, id: existing[0].id, title, note: "今天这条已生成，不重复推送" };
      }

      let body = "";
      if (args.kind === "health") {
        const { coverage } = planWithStatus(boards);
        const failed = boards.filter((b) => b.status === "error");
        const stale = boards.filter((b) => {
          const t = parseUpdateTime(b.updateTime);
          return t > 0 && Date.now() - t > b.staleAfterMs;
        });
        const external = PLAN_CATALOG.filter((entry) => entry.externalUrl);
        body = [
          `覆盖 ${coverage.live}/${coverage.total} 个入口已接通，${coverage.external} 个外链占位（${external.map((e) => e.name).join("、")}）。`,
          failed.length > 0
            ? `上次刷新失败 ${failed.length} 个：${failed.map((b) => `${b.name}${b.subtitle}（${b.lastError ?? "未知错误"}）`).join("；")}。显示的是缓存，单卡刷新可重试。`
            : "上次刷新没有失败的榜单。",
          stale.length > 0
            ? `超过各自更新节奏未更新 ${stale.length} 个：${stale.map((b) => `${b.name}${b.subtitle}（${b.cadence}，更新于 ${b.updateTime}）`).join("；")}。`
            : "没有超过更新节奏未更新的榜单（低频源按日更/周更等节奏判定）。",
        ].join("\n\n");
      } else {
        const keys =
          args.kind === "daily"
            ? ["jiqizhixin", "qbitai", "aibase", "labs", "hfPapers", "pwc", "ghDaily", "hnAi", "phAi", "modelscope"]
            : ["ghWeekly", "hfModels", "arxiv", "jiqizhixin", "qbitai", "aibase", "labs", "hfPapers", "pwc", "hnAi"];
        const perBoard = args.kind === "daily" ? 6 : 8;
        const lines: string[] = [];
        for (const key of keys) {
          const board = boards.find((b) => b.key === key);
          if (!board || board.items.length === 0) continue;
          lines.push(
            `【${board.name} ${board.subtitle}】\n` +
              board.items.slice(0, perBoard).map((i) => `- ${i.title}`).join("\n"),
          );
        }
        if (lines.length === 0) {
          return { ok: false, id: null, title, note: "AI 相关榜单暂无数据，先刷新榜单再生成" };
        }
        const prompt = [
          `你是 AI 行业编辑。根据下面${args.kind === "daily" ? "今天" : "本周"}各 AI 榜单的标题，整理一份${args.kind === "daily" ? "每日" : "每周"}大事简报。`,
          "只依据标题写，不编造标题里没有的数字、人名、时间、结论；同一件事在多个榜出现就合并成一条并注明多榜在榜。纯文本输出，不要 markdown 符号：先用一句话总览，然后 5-8 条大事，每条一行「标题：一两句说明」，最后一段「趋势观察：」基于标题归纳并说明是归纳。",
          "全部用简体中文解释：国外榜单的英文等外文标题要翻译成中文再说明，不要照抄外文标题、不要输出整句英文；公司、产品、项目等专有名词可保留原文，但要用中文说明它是什么、发生了什么。",
          "",
          lines.join("\n\n"),
        ].join("\n");
        let result: { ok: boolean; model: string; content: string; error: string };
        try {
          result = await ctx.executePrivileged(aiContracts.generateSummary, {
            prompt,
            spaceDir: ctx.spaceDir,
            singleModel: false,
          });
        } catch {
          return { ok: false, id: null, title, note: "整理失败，请稍后重试" };
        }
        if (
          !result.ok ||
          !result.content.trim() ||
          chineseCharCount(result.content) < 20
        ) {
          return { ok: false, id: null, title, note: "整理失败，请稍后重试" };
        }
        body = `${result.content.trim()}\n\n（基于 ${dateText} 各 AI 榜单标题整理，细节以原站为准。）`;
      }

      const inserted = await db
        .insert(schema.digests)
        .values({ kind: args.kind, title, body, createdAt: Date.now() })
        .returning({ id: schema.digests.id });
      ctx.invalidateQueries();
      return { ok: true, id: inserted[0]?.id ?? null, title, note: "已生成并推送到展示区" };
    },
  }),

  receiveDigest: defineAction({
    description:
      "定时任务接收接口：把 AI 每日/每周大事解读、源健康巡检等推送写入热榜页展示，kind 取 daily/weekly/health/custom，body 为纯文本（换行分段）。",
    request: z.object({
      kind: z.enum(["daily", "weekly", "health", "custom"]).default("custom"),
      title: z.string().trim().min(1).max(200),
      body: z.string().trim().min(1).max(20000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      assertOwner(ctx, "写入推送");
      const db = ctx.db<typeof schema>();
      const result = await db
        .insert(schema.digests)
        .values({
          kind: args.kind,
          title: args.title,
          body: args.body,
          createdAt: Date.now(),
        })
        .returning({ id: schema.digests.id });
      const inserted = result[0];
      if (!inserted) throw new Error("receiveDigest: insert returned no rows");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  listDigests: defineAction({
    description: "列出定时任务推送到本页的最新内容（每日/每周解读、巡检报告等）。",
    request: z.object({ limit: z.number().int().positive().max(50).default(20) }),
    response: z.object({
      digests: z.array(
        z.object({
          id: z.number(),
          kind: z.enum(["daily", "weekly", "health", "custom"]),
          title: z.string(),
          body: z.string(),
          createdAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.digests)
        .orderBy(desc(schema.digests.id))
        .limit(args.limit);
      return {
        digests: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          body: stripModelMention(r.body),
          createdAt: r.createdAt,
        })),
      };
    },
  }),

  getEvents: defineAction({
    description:
      "跨平台事件聚合：把当前各榜单前 20 名里同一件事的条目聚成事件卡（按标题稀有字组匹配），返回事件标题、上榜榜单数、最佳名次和各榜条目，按覆盖榜单数与名次排序。",
    request: z.object({}),
    response: z.object({
      events: z.array(
        z.object({
          title: z.string(),
          boardCount: z.number(),
          bestRank: z.number(),
          items: z.array(
            z.object({
              boardKey: z.string(),
              boardName: z.string(),
              subtitle: z.string(),
              source: boardSchema.shape.source,
              updateTime: z.string(),
              rank: z.number(),
              title: z.string(),
              hot: z.string(),
              url: z.string(),
              prevRank: z.number().nullable(),
            }),
          ),
        }),
      ),
      generatedAt: z.number(),
    }),
    async handler(ctx) {
      const boards = await loadBoards(ctx);
      return {
        events: clusterEvents(boards).map(({ score: _score, ...event }) => event),
        generatedAt: Date.now(),
      };
    },
  }),

  getItemTrend: defineAction({
    description:
      "取某条榜单条目近 7 天的趋势记录（每次刷新存的前 20 名快照）：返回时间、名次、热度序列，详情页画排名/热度曲线用。历史从趋势功能上线后开始积累。",
    request: z.object({
      boardKey: z.string().min(1).max(40),
      title: z.string().trim().min(1).max(500),
    }),
    response: z.object({
      points: z.array(
        z.object({
          t: z.number(),
          rank: z.number(),
          hot: z.string(),
          hotValue: z.number(),
        }),
      ),
      firstRecordedAt: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const rows = await db
        .select()
        .from(schema.snapshots)
        .where(
          and(
            eq(schema.snapshots.boardKey, args.boardKey),
            gt(schema.snapshots.capturedAt, since),
          ),
        )
        .orderBy(asc(schema.snapshots.capturedAt));
      const points: { t: number; rank: number; hot: string; hotValue: number }[] = [];
      for (const row of rows) {
        try {
          const items = JSON.parse(row.itemsJson) as {
            rank: number;
            title: string;
            hot: string;
            hotValue: number;
          }[];
          const hit = items.find((item) => item.title === args.title);
          if (hit) {
            points.push({
              t: row.capturedAt,
              rank: hit.rank,
              hot: hit.hot,
              hotValue: hit.hotValue ?? 0,
            });
          }
        } catch {
          // 快照解析不了就跳过这一份。
        }
      }
      const first = await db
        .select({ capturedAt: schema.snapshots.capturedAt })
        .from(schema.snapshots)
        .orderBy(asc(schema.snapshots.capturedAt))
        .limit(1);
      return { points, firstRecordedAt: first[0]?.capturedAt ?? null };
    },
  }),

  getMine: defineAction({
    description:
      "个人频道与订阅预警数据：关注的榜单、全部可选榜单、关键词订阅列表和最近的站内预警（含未读数）。",
    request: z.object({}),
    response: z.object({
      favoriteKeys: z.array(z.string()),
      boardOptions: z.array(
        z.object({
          key: z.string(),
          name: z.string(),
          subtitle: z.string(),
          category: z.string(),
        }),
      ),
      subscriptions: z.array(
        z.object({
          id: z.number(),
          keyword: z.string(),
          boardKey: z.string(),
          boardName: z.string(),
          maxRank: z.number(),
          enabled: z.boolean(),
          createdAt: z.number(),
        }),
      ),
      alerts: z.array(
        z.object({
          id: z.number(),
          keyword: z.string(),
          boardKey: z.string(),
          boardName: z.string(),
          title: z.string(),
          rank: z.number(),
          url: z.string(),
          createdAt: z.number(),
          read: z.boolean(),
        }),
      ),
      unreadAlerts: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const favoriteKeys = await getFavoriteKeys(ctx);
      const seen = new Set<string>();
      const boardOptions = PLAN_CATALOG.filter((entry) => {
        if (entry.externalUrl || seen.has(entry.key)) return false;
        seen.add(entry.key);
        return true;
      }).map((entry) => ({
        key: entry.key,
        name: entry.name,
        subtitle: entry.subtitle,
        category: entry.category,
      }));
      const nameOf = (key: string) => {
        const entry = PLAN_CATALOG.find((e) => e.key === key);
        return entry ? `${entry.name} · ${entry.subtitle}` : key;
      };
      const subs = await db
        .select()
        .from(schema.subscriptions)
        .orderBy(desc(schema.subscriptions.id));
      const alertRows = await db
        .select()
        .from(schema.alerts)
        .orderBy(desc(schema.alerts.id))
        .limit(50);
      return {
        favoriteKeys,
        boardOptions,
        subscriptions: subs.map((sub) => ({
          id: sub.id,
          keyword: sub.keyword,
          boardKey: sub.boardKey,
          boardName: sub.boardKey ? nameOf(sub.boardKey) : "全部榜单",
          maxRank: sub.maxRank,
          enabled: sub.enabled === 1,
          createdAt: sub.createdAt,
        })),
        alerts: alertRows.map((alert) => ({
          id: alert.id,
          keyword: alert.keyword,
          boardKey: alert.boardKey,
          boardName: alert.boardName,
          title: alert.title,
          rank: alert.rank,
          url: alert.url,
          createdAt: alert.createdAt,
          read: alert.readAt !== null,
        })),
        unreadAlerts: alertRows.filter((a) => a.readAt === null).length,
      };
    },
  }),

  toggleFavorite: defineAction({
    description:
      "关注或取消关注一个榜单（个人频道）：关注后在「我的」页签按关注顺序展示。仅站主可改。",
    request: z.object({ key: z.string().min(1).max(40) }),
    response: z.object({ favoriteKeys: z.array(z.string()) }),
    async handler(ctx, args) {
      assertOwner(ctx, "修改个人频道");
      const current = await getFavoriteKeys(ctx);
      const next = current.includes(args.key)
        ? current.filter((key) => key !== args.key)
        : [...current, args.key];
      await setFavoriteKeys(ctx, next);
      ctx.invalidateQueries();
      return { favoriteKeys: next };
    },
  }),

  createSubscription: defineAction({
    description:
      "新建关键词订阅预警：每次刷新后扫描榜单，标题含关键词且名次在上限内就生成站内预警（同条每天只报一次）。boardKey 为空表示全部榜单。仅站主可建，建后立即按当前榜单扫一遍。",
    request: z.object({
      keyword: z.string().trim().min(1).max(60),
      boardKey: z.string().max(40).default(""),
      maxRank: z.number().int().min(1).max(50).default(10),
    }),
    response: z.object({ id: z.number(), alertCount: z.number() }),
    async handler(ctx, args) {
      assertOwner(ctx, "新建订阅");
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.subscriptions)
        .values({
          keyword: args.keyword,
          boardKey: args.boardKey,
          maxRank: args.maxRank,
          enabled: 1,
          createdAt: Date.now(),
        })
        .returning({ id: schema.subscriptions.id });
      const alertCount = await evaluateSubscriptions(ctx).catch(() => 0);
      ctx.invalidateQueries();
      return { id: inserted[0]?.id ?? 0, alertCount };
    },
  }),

  deleteSubscription: defineAction({
    description: "删除一条关键词订阅（已生成的预警保留）。仅站主可删。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      assertOwner(ctx, "删除订阅");
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.subscriptions)
        .where(eq(schema.subscriptions.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleSubscription: defineAction({
    description: "启用或停用一条关键词订阅。仅站主可改。",
    request: z.object({
      id: z.number().int().positive(),
      enabled: z.boolean(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      assertOwner(ctx, "修改订阅");
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.subscriptions)
        .set({ enabled: args.enabled ? 1 : 0 })
        .where(eq(schema.subscriptions.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markAlertsRead: defineAction({
    description: "把全部站内预警标为已读。仅站主可改。",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      assertOwner(ctx, "标记预警已读");
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.alerts)
        .set({ readAt: Date.now() })
        .where(isNull(schema.alerts.readAt));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDigest: defineAction({
    description: "删除一条定时任务推送。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      assertOwner(ctx, "删除推送");
      const db = ctx.db<typeof schema>();
      await db.delete(schema.digests).where(eq(schema.digests.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
