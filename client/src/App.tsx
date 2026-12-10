import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
// 不带 macro 属性：Muse 构建会把普通 import 也替换成构建期算好的
// 字段属性（SDK build 插件处理），Next.js 构建则走 lib/shims/fields.ts。
import { actionFields } from "@hatch/space-sdk/fields";
import type { Actions } from "../../server/src/actions";
import zhiReLogo from "./assets/zhire-logo.webp";
import zhiReSerif from "./assets/zhire-serif.webp";

// Muse 构建导入图片得到路径字符串，Next.js 得到 { src } 对象，统一取 src。
const ZHI_RE_LOGO_SRC =
  typeof zhiReLogo === "string" ? zhiReLogo : zhiReLogo.src;
const ZHI_RE_SERIF_SRC =
  typeof zhiReSerif === "string" ? zhiReSerif : zhiReSerif.src;
import {
  api,
  API_BASE_URL,
  getOwnerToken,
  IS_STANDALONE,
  setOwnerToken,
  type ApiResponse,
} from "./api";

const FIELDS = actionFields<typeof Actions>();

type Board = ApiResponse<typeof api, "getBoards">["boards"][number];
type BoardItem = Board["items"][number];
type PlanEntry = ApiResponse<typeof api, "getBoards">["plan"][number];
type Digest = ApiResponse<typeof api, "listDigests">["digests"][number];
type EventCard = ApiResponse<typeof api, "getEvents">["events"][number];
type MineData = ApiResponse<typeof api, "getMine">;

const CATEGORIES = ["综合社交", "AI", "科技", "财经", "视频娱乐", "体育游戏", "生活消费", "国际"];

const SOURCE_BADGE: Record<Board["source"], { label: string; className: string }> = {
  self: {
    label: "自建直连",
    className: "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]",
  },
  official: {
    label: "官方源",
    className: "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]",
  },
  dailyhot: {
    label: "DailyHotApi",
    className: "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]",
  },
  newsnow: {
    label: "NewsNow",
    className: "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]",
  },
  vvhan: {
    label: "vvhan",
    className: "bg-black/[0.05] text-[var(--dim)] dark:bg-white/10",
  },
  trends24: {
    label: "trends24 中转",
    className: "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]",
  },
};

const PREVIEW_COUNT = 10;

function parseUpdateTime(s: string): number {
  if (!s) return 0;
  const t = Date.parse(`${s.replace(" ", "T")}+08:00`);
  return Number.isFinite(t) ? t : 0;
}

function ageText(ts: number, now: number): string {
  if (!ts) return "未知";
  const diff = Math.max(0, now - ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} 天前`;
  const month = Math.floor(day / 30);
  if (month < 12) return `${month} 个月前`;
  return `${Math.floor(month / 12)} 年前`;
}

function clockText(ts: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={spinning ? "spinning" : undefined}
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function rankClass(rank: number): string {
  return rank === 1 ? "text-[var(--accent)]" : "text-[#a7adb6] dark:text-[#6b7280]";
}

// 与上一轮对比的排名变化：↑ 上升（红色）、↓ 下降（灰色），不变或无记录不显示。
function RankDelta({ item }: { item: BoardItem }) {
  if (item.prevRank === null || item.prevRank === item.rank) return null;
  const up = item.prevRank > item.rank;
  const diff = Math.abs(item.prevRank - item.rank);
  return (
    <span
      className={`shrink-0 text-[11px] font-medium tabular-nums ${up ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}
      title={`上一轮第 ${item.prevRank} 名`}
    >
      {up ? "↑" : "↓"}
      {diff}
    </span>
  );
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2.5l2.95 5.98 6.6.96-4.78 4.66 1.13 6.57L12 17.57l-5.9 3.1 1.13-6.57L2.45 9.44l6.6-.96L12 2.5z" />
    </svg>
  );
}

// 骨架屏：列表加载中先按最终版式占位（排名+标题行/卡片），
// 数据回来直接替换，不再只显示一行「正在加载」文字。
const SKELETON_WIDTHS = ["w-[72%]", "w-[88%]", "w-[58%]", "w-[80%]", "w-[66%]", "w-[92%]", "w-[54%]", "w-[76%]"];

function SkeletonBar({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`skeleton block rounded-md ${className}`} />;
}

// 与榜单条目同高的骨架行：排名位 + 标题条 + 热度位。
function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex min-h-12 items-center gap-3 border-b border-black/[0.04] px-0.5 py-2.5 last:border-b-0 dark:border-white/[0.06]"
        >
          <SkeletonBar className="h-4 w-5 shrink-0" />
          <SkeletonBar className={`h-4 ${SKELETON_WIDTHS[i % SKELETON_WIDTHS.length]}`} />
          <span className="flex-1" />
          <SkeletonBar className="h-3 w-10 shrink-0" />
        </div>
      ))}
    </div>
  );
}

// 纯文本段落骨架（AI 大事正文/概述/搜索结果等）。
function SkeletonText({ lines = 3 }: { lines?: number }) {
  return (
    <span aria-hidden="true" className="flex flex-col gap-2.5">
      {Array.from({ length: lines }, (_, i) => (
        <SkeletonBar
          key={i}
          className={`h-4 ${i === lines - 1 ? "w-[46%]" : SKELETON_WIDTHS[(i + 2) % SKELETON_WIDTHS.length]}`}
        />
      ))}
    </span>
  );
}

function BoardCardSkeleton({ rows = 10 }: { rows?: number }) {
  return (
    <section
      aria-hidden="true"
      className="flex flex-col rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]"
    >
      <div className="mb-1 flex items-center gap-2 py-1">
        <SkeletonBar className="h-5 w-24" />
        <SkeletonBar className="h-4 w-14" />
      </div>
      <SkeletonRows rows={rows} />
      <div className="mt-2 border-t border-[var(--border)] pt-3">
        <SkeletonBar className="h-3 w-40" />
      </div>
    </section>
  );
}

function BoardGridSkeleton({ cards = 6 }: { cards?: number }) {
  return (
    <div
      className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      role="status"
      aria-label="正在加载榜单"
      aria-busy="true"
    >
      {Array.from({ length: cards }, (_, i) => (
        <BoardCardSkeleton key={i} />
      ))}
    </div>
  );
}

// 首页精选榜单卡骨架：标题 + 横滑页签位 + 前 5 条。
function FeaturedBoardsSkeleton() {
  return (
    <section
      className="min-w-0 rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)] sm:p-6"
      role="status"
      aria-label="正在加载精选榜单"
      aria-busy="true"
    >
      <SkeletonBar className="h-5 w-24" />
      <div aria-hidden="true" className="mt-3 flex gap-5">
        {["w-14", "w-14", "w-14", "w-14"].map((w, i) => (
          <SkeletonBar key={i} className={`h-4 ${w}`} />
        ))}
      </div>
      <div className="mt-2">
        <SkeletonRows rows={5} />
      </div>
    </section>
  );
}

// AI 大事卡骨架：标签 + 标题 + 正文段落。
function DigestCardSkeleton() {
  return (
    <article
      aria-hidden="true"
      className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]"
    >
      <div className="flex items-center gap-2">
        <SkeletonBar className="h-5 w-24" />
        <SkeletonBar className="h-5 w-40" />
      </div>
      <div className="mt-4">
        <SkeletonText lines={5} />
      </div>
      <div className="mt-4 border-t border-[var(--border)] pt-3">
        <SkeletonRows rows={3} />
      </div>
    </article>
  );
}

// 分享卡片：把事件/大事全部条目渲染成 1080 宽 PNG 长图下载保存（高度随
// 内容自适应，不截断），用户再自行发到微信/朋友圈等（不生成站外链接）。
function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function ShareCardButton({
  label,
  title,
  sections,
  fileName,
}: {
  label: string;
  title: string;
  // 全部内容分段传入（大事正文 + 提到的榜单条目等），逐条完整绘制。
  sections: { heading?: string; lines: string[] }[];
  fileName: string;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const generate = () => {
    setBusy(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 100;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setBusy(false);
        return;
      }
      const FONT = "'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif";
      const X = 96;
      const TEXT_W = 888;
      // 先按最终字号量出全部折行，算出长图高度，保证每条都画得下、不截断。
      ctx.font = `700 56px ${FONT}`;
      const titleLines = wrapCanvasText(ctx, title, TEXT_W);
      ctx.font = `400 37px ${FONT}`;
      const wrapped = sections
        .map((section) => ({
          heading: section.heading,
          paras: section.lines
            .map((raw) => raw.trim())
            .filter(Boolean)
            .map((raw) => wrapCanvasText(ctx, raw, TEXT_W)),
        }))
        .filter((section) => section.paras.length > 0);
      const TITLE_LH = 76;
      const BODY_LH = 55;
      const PARA_GAP = 20;
      const HEADING_H = 78;
      let contentH = 104 + 60 + 44 + titleLines.length * TITLE_LH + 30 + 1 + 44;
      for (const section of wrapped) {
        if (section.heading) contentH += HEADING_H;
        for (const para of section.paras) {
          contentH += para.length * BODY_LH + PARA_GAP;
        }
        contentH += 16;
      }
      // 页脚日期 + 内边距；短内容至少 1350 高，保持原卡片比例。
      const height = Math.max(1350, contentH + 176);
      canvas.height = height;

      ctx.fillStyle = "#f7f7f7";
      ctx.fillRect(0, 0, 1080, height);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(48, 48, 984, height - 96, 36);
      ctx.fill();
      // 标签
      ctx.font = `600 34px ${FONT}`;
      const labelWidth = ctx.measureText(label).width + 44;
      ctx.fillStyle = "#d93a2b";
      ctx.beginPath();
      ctx.roundRect(X, 104, labelWidth, 60, 14);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, X + 22, 146);
      // 标题（完整折行，不截断）
      ctx.fillStyle = "#141518";
      ctx.font = `700 56px ${FONT}`;
      let y = 104 + 60 + 44;
      for (const line of titleLines) {
        y += TITLE_LH;
        ctx.fillText(line, X, y - 18);
      }
      y += 30;
      ctx.strokeStyle = "rgba(0,0,0,0.08)";
      ctx.beginPath();
      ctx.moveTo(X, y);
      ctx.lineTo(X + TEXT_W, y);
      ctx.stroke();
      y += 44;
      for (const section of wrapped) {
        if (section.heading) {
          y += HEADING_H;
          ctx.fillStyle = "#141518";
          ctx.font = `700 38px ${FONT}`;
          ctx.fillText(section.heading, X, y - 24);
        }
        ctx.font = `400 37px ${FONT}`;
        ctx.fillStyle = "#3c4046";
        for (const para of section.paras) {
          for (const line of para) {
            y += BODY_LH;
            ctx.fillText(line, X, y - 14);
          }
          y += PARA_GAP;
        }
        y += 16;
      }
      ctx.fillStyle = "#8a8f98";
      ctx.font = `400 32px ${FONT}`;
      const dateText = new Date().toLocaleDateString("zh-CN", {
        year: "numeric", month: "long", day: "numeric",
      });
      ctx.fillText(`知热 ZhiRe · ${dateText}`, X, height - 104);
      canvas.toBlob((blob) => {
        setBusy(false);
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        setDone(true);
        setTimeout(() => setDone(false), 2500);
      }, "image/png");
    } catch {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      aria-label={`生成分享卡片：${title}`}
      disabled={busy}
      onClick={generate}
      className="min-h-9 shrink-0 rounded-full bg-black/[0.04] px-3 py-1.5 text-sm font-medium text-[var(--text)] active:opacity-75 disabled:opacity-60 dark:bg-white/[0.08]"
    >
      {busy ? "生成中…" : done ? "已保存图片" : "分享卡片"}
    </button>
  );
}

function BoardCard({
  board,
  now,
  onRefresh,
  refreshing,
  onSelect,
  favorite,
  onToggleFavorite,
}: {
  board: Board;
  now: number;
  onRefresh: (key: string) => void;
  refreshing: boolean;
  onSelect: (board: Board, item: BoardItem) => void;
  favorite: boolean;
  onToggleFavorite: (key: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const updatedAt = parseUpdateTime(board.updateTime);
  // 停更阈值按源节奏（日更/周更等低频源不误报），服务端 boardMeta 给。
  const stale = updatedAt > 0 && now - updatedAt > board.staleAfterMs;
  // 列表先回前 15 条，展开时按需拉这一榜的全部条目。
  const fullQuery = useQuery({
    queryKey: ["board", board.key],
    queryFn: () => api.getBoard({ key: board.key }),
    enabled: expanded && board.totalItems > board.items.length,
    staleTime: 5 * 60 * 1000,
  });
  const allItems = fullQuery.data?.board?.items ?? board.items;
  const shown = expanded ? allItems : board.items.slice(0, PREVIEW_COUNT);

  return (
    <section className="flex flex-col rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
      <header className="mb-1 flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2 className="text-[17px] font-bold leading-snug text-[var(--text)] sm:text-lg">
            {board.name}
          </h2>
          {board.subtitle && (
            <span className="text-[13px] text-[var(--dim)]">{board.subtitle}</span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ${SOURCE_BADGE[board.source].className}`}
          >
            {SOURCE_BADGE[board.source].label}
          </span>
          {stale && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              上游已停更
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={favorite ? `取消关注${board.name}` : `关注${board.name}到我的频道`}
          aria-pressed={favorite}
          title={favorite ? "已在我的频道，点按取消" : "关注到我的频道"}
          onClick={() => onToggleFavorite(board.key)}
          className={`-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors active:bg-black/10 dark:active:bg-white/15 ${
            favorite ? "text-amber-500" : "text-[var(--dim)] hover:text-amber-500"
          }`}
        >
          <StarIcon filled={favorite} />
        </button>
        <button
          type="button"
          aria-label={`刷新${board.name}`}
          title={`重新调用上游刷新${board.name}`}
          disabled={refreshing}
          onClick={() => onRefresh(board.key)}
          className="-mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-black/5 hover:text-[var(--accent)] active:bg-black/10 disabled:opacity-50 dark:hover:bg-white/10 dark:active:bg-white/15"
        >
          <RefreshIcon spinning={refreshing} />
        </button>
      </header>

      <ol className="flex-1">
        {shown.map((item) => (
          <li
            key={`${item.rank}-${item.title}`}
            className="border-b border-black/[0.04] last:border-b-0 dark:border-white/[0.06]"
          >
            <button
              type="button"
              onClick={() => onSelect(board, item)}
              aria-label={`查看概述：${item.title}`}
              className="flex min-h-12 w-full items-center gap-3 rounded-md px-0.5 py-2.5 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
            >
              <span
                className={`w-6 shrink-0 text-center text-[17px] font-semibold tabular-nums ${rankClass(item.rank)}`}
              >
                {item.rank}
              </span>
              <span className="min-w-0 flex-1 text-[15px] font-medium leading-snug text-[var(--text)]">
                {item.title}
              </span>
              <RankDelta item={item} />
              {item.hot && (
                <span className="max-w-24 shrink-0 truncate text-xs tabular-nums text-[var(--dim)]">
                  {item.hot}
                </span>
              )}
              <span aria-hidden="true" className="hidden shrink-0 text-[var(--dim)] sm:inline">
                ›
              </span>
            </button>
          </li>
        ))}
      </ol>

      {expanded && fullQuery.isFetching && (
        <div role="status" aria-label={`正在加载${board.name}全部条目`} aria-busy="true">
          <SkeletonRows rows={Math.min(5, Math.max(1, board.totalItems - shown.length))} />
        </div>
      )}

      {board.totalItems > PREVIEW_COUNT && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 min-h-10 w-full rounded-lg bg-black/[0.03] py-2 text-sm font-medium text-[var(--accent)] active:bg-black/[0.06] dark:bg-white/[0.06] dark:active:bg-white/10"
        >
          {expanded
            ? fullQuery.isFetching
              ? "加载中…"
              : "收起"
            : `展开全部 ${board.totalItems} 条`}
        </button>
      )}

      <footer
        className="mt-2 border-t border-[var(--border)] pt-2 text-xs leading-relaxed text-[var(--dim)]"
        title={board.updateTime ? `上游更新时间 ${board.updateTime}` : undefined}
      >
        {board.cadence}
        {board.hotLabel ? ` · 右侧为${board.hotLabel}` : ""} ·{" "}
        {updatedAt ? `${ageText(updatedAt, now)}更新` : "更新时间未知"}
        {board.status === "error" && (
          <span className="block text-amber-700 dark:text-amber-400">
            {`上次刷新失败，显示缓存${board.lastError ? `（${board.lastError}）` : ""}`}
          </span>
        )}
      </footer>
    </section>
  );
}

// 方案入口里还没数据的卡：pending 可点刷新重试，external 只做外链并写明原因。
function PlanCard({
  entry,
  onRefresh,
  refreshing,
}: {
  entry: PlanEntry;
  onRefresh: (key: string) => void;
  refreshing: boolean;
}) {
  const external = entry.status === "external";
  return (
    <section className="flex flex-col rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
      <header className="mb-2 flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2 className="text-[17px] font-bold leading-snug text-[var(--text)] sm:text-lg">
            {entry.name}
          </h2>
          <span className="text-[13px] text-[var(--dim)]">{entry.subtitle}</span>
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            {external ? "外链占位" : entry.disabled ? "已下线" : "暂无数据"}
          </span>
        </div>
        {!external && (
          <button
            type="button"
            aria-label={`刷新${entry.name}`}
            title={`重新调用上游刷新${entry.name}`}
            disabled={refreshing}
            onClick={() => onRefresh(entry.key)}
            className="-mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-black/5 hover:text-[var(--accent)] active:bg-black/10 disabled:opacity-50 dark:hover:bg-white/10 dark:active:bg-white/15"
          >
            <RefreshIcon spinning={refreshing} />
          </button>
        )}
      </header>
      <p className="flex-1 py-3 text-sm leading-relaxed text-[var(--dim)]">
        {external
          ? entry.reason
          : entry.disabled
            ? "这个源已被下线，不再展示和刷新。在「我的」源健康面板可恢复。"
            : "这个榜的取数通道已接通，但还没拉到数据。点右上角刷新可重试，拉到后会自动显示。"}
      </p>
      {external && entry.externalUrl && (
        <a
          href={entry.externalUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center self-start rounded-full bg-black/[0.05] px-4 py-2 text-sm font-medium text-[var(--text)] active:bg-black/10 dark:bg-white/10 dark:active:bg-white/15"
        >
          去{entry.name}看榜单 ↗
        </a>
      )}
    </section>
  );
}

// 近 30 天趋势：排名曲线（1 名在顶部）与热度曲线，数据来自每次刷新
// 存的前 50 名快照；记录不足时如实显示积累状态。
function MiniChart({
  values,
  invert,
  label,
}: {
  values: number[];
  invert?: boolean;
  label: string;
}) {
  const width = 320;
  const height = 72;
  const pad = 6;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, i) => {
    const x = pad + (i / Math.max(1, values.length - 1)) * (width - pad * 2);
    const ratio = (value - min) / span;
    const y = invert
      ? pad + ratio * (height - pad * 2)
      : height - pad - ratio * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = points[points.length - 1]?.split(",") ?? ["0", "0"];
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-[72px] w-full"
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={last[0]} cy={last[1]} r="3" fill="var(--accent)" />
    </svg>
  );
}

function TrendSection({ boardKey, title }: { boardKey: string; title: string }) {
  const trend = useQuery({
    queryKey: ["trend", boardKey, title],
    queryFn: () => api.getItemTrend({ boardKey, title }),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const points = trend.data?.points ?? [];
  const hotValues = points.map((p) => p.hotValue).filter((v) => v > 0);
  return (
    <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)] sm:p-6">
      <header className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-bold text-[var(--text)]">近 30 天趋势</h2>
        {points.length > 0 && (
          <span className="text-xs text-[var(--dim)]">
            记录 {points.length} 次 · 最高第 {Math.min(...points.map((p) => p.rank))} 名
            {trend.data?.firstRecordedAt
              ? ` · 记录始于 ${clockText(trend.data.firstRecordedAt)}`
              : ""}
          </span>
        )}
      </header>
      {trend.isPending ? (
        <div className="mt-3" role="status" aria-label="正在读取趋势记录" aria-busy="true">
          <SkeletonBar className="h-[72px] w-full rounded-xl" />
          <div className="mt-2 flex justify-between">
            <SkeletonBar className="h-3 w-16" />
            <SkeletonBar className="h-3 w-24" />
          </div>
        </div>
      ) : points.length < 2 ? (
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
          趋势记录积累中：每次刷新会存一份前 50 名快照，这条目前记录了{" "}
          {points.length} 次，之后就能看到排名升降和热度曲线。
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--dim)]">
              排名走势（越靠上名次越高）
            </h3>
            <MiniChart
              values={points.map((p) => p.rank)}
              invert
              label={`排名走势：从第 ${points[0]?.rank} 名到第 ${points[points.length - 1]?.rank} 名`}
            />
            <p className="flex justify-between text-xs text-[var(--dim)]">
              <span>{clockText(points[0]?.t ?? 0)}</span>
              <span>
                现在第 {points[points.length - 1]?.rank} 名 ·{" "}
                {clockText(points[points.length - 1]?.t ?? 0)}
              </span>
            </p>
          </div>
          {hotValues.length >= 2 && (
            <div>
              <h3 className="text-sm font-bold text-[var(--dim)]">热度走势</h3>
              <MiniChart
                values={points.map((p) => p.hotValue)}
                label="热度走势"
              />
              <p className="flex justify-between text-xs text-[var(--dim)]">
                <span>{points[0]?.hot || "—"}</span>
                <span>{points[points.length - 1]?.hot || "—"}</span>
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// 条目详情：先看 AI 概述大概讲什么，再决定要不要跳原站。
function ItemDetail({
  board,
  item,
  onClose,
}: {
  board: Board;
  item: BoardItem;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [regenError, setRegenError] = useState("");
  const [copied, setCopied] = useState(false);
  const [waitSecs, setWaitSecs] = useState(0);
  const queryKey = ["summary", board.key, item.title, item.url];
  const summaryQuery = useQuery({
    queryKey,
    queryFn: () =>
      api.getItemSummary({
        boardKey: board.key,
        title: item.title,
        url: item.url,
        force: false,
      }),
    staleTime: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const regenerate = useMutation({
    mutationFn: () =>
      api.getItemSummary({
        boardKey: board.key,
        title: item.title,
        url: item.url,
        force: true,
      }),
    onSuccess: (data) => {
      setRegenError("");
      queryClient.setQueryData(queryKey, data);
    },
    onError: (e) =>
      setRegenError(`重新生成失败：${e instanceof Error ? e.message : "未知错误"}`),
  });

  const feedbackQuery = useQuery({
    queryKey: ["summary-feedback", board.key, item.title, item.url],
    queryFn: () =>
      api.getSummaryFeedback({ boardKey: board.key, title: item.title, url: item.url }),
    retry: false,
  });
  const feedback = useMutation({
    mutationFn: (rating: number) =>
      api.submitSummaryFeedback({
        boardKey: board.key, title: item.title, url: item.url, rating,
      }),
    onSuccess: (r) =>
      queryClient.setQueryData(
        ["summary-feedback", board.key, item.title, item.url],
        { rating: r.rating },
      ),
    onError: (e) =>
      setRegenError(`反馈失败：${e instanceof Error ? e.message : "未知错误"}`),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const data = summaryQuery.data;
  const summary = data?.summary ?? null;
  const busy = summaryQuery.isPending || regenerate.isPending;
  useEffect(() => {
    if (!busy) {
      setWaitSecs(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(
      () => setWaitSecs(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [busy]);
  const sections: { label: string; text: string }[] = summary
    ? [
        { label: "发生了什么", text: summary.happened },
        { label: "为什么火", text: summary.whyHot },
        { label: "各方说法 / 关注焦点", text: summary.views },
      ].filter((s) => s.text)
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`条目详情：${item.title}`}
      className="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]"
    >
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-3xl px-4 pb-6">
        <div className="sticky top-0 z-10 -mx-4 flex items-center gap-2 bg-[var(--bg)]/95 px-4 py-2.5 backdrop-blur">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 shrink-0 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] active:bg-black/[0.06] dark:active:bg-white/10"
          >
            ‹ 返回榜单
          </button>
          <span className="min-w-0 truncate text-sm text-[var(--dim)]">
            {board.name}
            {board.subtitle ? ` · ${board.subtitle}` : ""}
          </span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ${SOURCE_BADGE[board.source].className}`}
          >
            {SOURCE_BADGE[board.source].label}
          </span>
        </div>

        <div className="mt-3 flex items-start gap-3">
          <span
            className={`mt-0.5 w-7 shrink-0 text-center text-[22px] font-semibold tabular-nums ${rankClass(item.rank)}`}
          >
            {item.rank}
          </span>
          <h1 className="min-w-0 flex-1 text-[22px] font-bold leading-snug text-[var(--text)] sm:text-2xl">
            {item.title}
          </h1>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          {item.hot ? `热度 ${item.hot} · ` : ""}榜单更新于 {board.updateTime || "未知"}
        </p>

        <section className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)] sm:p-6">
          <header className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-lg font-bold text-[var(--text)]">AI 概述</h2>
            {summary && (
              <span className="text-xs text-[var(--dim)]">
                {clockText(summary.generatedAt)} 整理
              </span>
            )}
          </header>

          {busy && !summary ? (
            <div className="mt-4" role="status" aria-label="正在整理描述" aria-busy="true">
              <SkeletonText lines={4} />
              <div className="mt-5">
                <SkeletonBar className="h-4 w-24" />
                <div className="mt-2.5">
                  <SkeletonText lines={3} />
                </div>
              </div>
              <p className="mt-4 flex items-center gap-2 text-[15px] leading-relaxed text-[var(--dim)]">
                <RefreshIcon spinning />
                正在整理描述…
                {waitSecs >= 4 && (
                  <span className="text-sm">已等 {waitSecs} 秒，通常 20 秒内完成</span>
                )}
              </p>
            </div>
          ) : summary ? (
            <div className="mt-3">
              {summary.materialNote && (
                <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  {summary.materialNote}
                </p>
              )}
              {summary.overview && (
                <p className="text-base leading-7 text-[var(--text)]">
                  {summary.overview}
                </p>
              )}
              {sections.map((s) => (
                <div key={s.label} className="mt-4">
                  <h3 className="text-sm font-bold text-[var(--dim)]">{s.label}</h3>
                  <p className="mt-1 text-[15px] leading-7 text-[var(--text)]">
                    {s.text}
                  </p>
                </div>
              ))}
              {summary.points.length > 0 && (
                <div className="mt-4">
                  <h3 className="text-sm font-bold text-[var(--dim)]">要点</h3>
                  <ul className="mt-1 list-disc space-y-1.5 pl-5 text-[15px] leading-7 text-[var(--text)]">
                    {summary.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </div>
              )}
              {data && !data.ok && (
                <p className="mt-4 text-sm text-amber-700 dark:text-amber-400">
                  {data.note}上面显示的是上次缓存的概述。
                </p>
              )}
            </div>
          ) : (
            <p className="mt-3 text-[15px] leading-relaxed text-[var(--text)]" role="status">
              {summaryQuery.isError
                ? `读取概述失败：${summaryQuery.error instanceof Error ? summaryQuery.error.message : "未知错误"}`
                : (data?.note ?? "概述还没有生成。")}
            </p>
          )}

          {summary && summary.sources.length > 0 && (
            <div className="mt-5 border-t border-[var(--border)] pt-3">
              <h3 className="text-sm font-bold text-[var(--dim)]">参考来源</h3>
              <ul className="mt-1.5 space-y-1.5">
                {summary.sources.map((source, i) => (
                  <li key={source.url} className="text-sm leading-relaxed">
                    <span className="mr-1.5 tabular-nums text-[var(--dim)]">[{i + 1}]</span>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--accent)] underline-offset-2 hover:underline"
                    >
                      {source.title}
                    </a>
                    <span className="ml-2 text-xs text-[var(--dim)]">
                      {[source.domain, source.publishedAt, source.hasBody ? "正文" : "摘要"]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {summary && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-sm text-[var(--dim)]">这条概述有用吗？</span>
            <button
              type="button"
              aria-label="概述有用"
              aria-pressed={feedbackQuery.data?.rating === 1}
              disabled={feedback.isPending}
              onClick={() => feedback.mutate(1)}
              className={`min-h-9 rounded-full px-4 py-1.5 text-sm font-medium active:opacity-75 disabled:opacity-60 ${
                feedbackQuery.data?.rating === 1
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "bg-[var(--surface)] text-[var(--text)]"
              }`}
            >
              有用
            </button>
            <button
              type="button"
              aria-label="概述没用"
              aria-pressed={feedbackQuery.data?.rating === -1}
              disabled={feedback.isPending}
              onClick={() => feedback.mutate(-1)}
              className={`min-h-9 rounded-full px-4 py-1.5 text-sm font-medium active:opacity-75 disabled:opacity-60 ${
                feedbackQuery.data?.rating === -1
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface)] text-[var(--text)]"
              }`}
            >
              没用
            </button>
            {feedbackQuery.data?.rating !== 0 && feedbackQuery.data && (
              <span className="text-xs text-[var(--dim)]">已记录，汇总在「我的」源健康面板</span>
            )}
          </div>
        )}

        <TrendSection boardKey={board.key} title={item.title} />

        {regenError && (
          <p className="mt-3 text-sm text-amber-700 dark:text-amber-400" role="status">
            {regenError}
          </p>
        )}
        <p className="mt-4 text-xs leading-relaxed text-[var(--dim)]">
          概述根据标题、参考来源正文和搜索摘要整理，可能有误或滞后，重要信息以原站原文为准。缓存按榜单节奏分级（实时榜
          6 小时、日更 24 小时、慢变 72 小时），点「重新生成」可立即重新整理。
        </p>

        {/* 底部操作栏吸底：手机上拇指不用够到页面中间，读完概述直接跳原站。 */}
        <div className="sticky bottom-0 -mx-4 mt-4 border-t border-[var(--border)] bg-[var(--bg)]/95 px-4 pt-3 pb-safe backdrop-blur">
          <div className="flex items-stretch gap-2 pb-3">
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-12 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-[var(--accent)] px-3 text-center font-bold text-[var(--on-accent)] active:opacity-85"
            >
              去原站看原文 ↗
            </a>
            <button
              type="button"
              aria-label="复制标题与原站链接"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(`${item.title}\n${item.url}`)
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false));
              }}
              className="min-h-12 shrink-0 whitespace-nowrap rounded-full bg-[var(--surface)] px-4 font-medium text-[var(--text)] active:bg-black/[0.06] dark:active:bg-white/10"
            >
              {copied ? "已复制" : "复制"}
            </button>
            <button
              type="button"
              aria-label={summary ? "重新生成概述" : "生成概述"}
              disabled={busy}
              onClick={() => regenerate.mutate()}
              className="flex min-h-12 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--surface)] px-4 font-medium text-[var(--text)] active:bg-black/[0.06] disabled:opacity-60 dark:active:bg-white/10"
            >
              <RefreshIcon spinning={regenerate.isPending} />
              {regenerate.isPending ? "生成中…" : summary ? "重新生成" : "生成概述"}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}

const KIND_LABEL: Record<Digest["kind"], string> = {
  daily: "AI 每日大事",
  weekly: "AI 每周大事",
  health: "源巡检",
  custom: "AI 大事",
};

function DigestCard({
  digest,
  onDelete,
  deleting,
  onSelect,
}: {
  digest: Digest;
  onDelete: (id: number) => void;
  deleting: boolean;
  onSelect: (board: Board, item: BoardItem) => void;
}) {
  return (
    <article className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-xs font-medium text-white">
          {KIND_LABEL[digest.kind]}
        </span>
        <h3 className="min-w-0 flex-1 font-bold text-[var(--text)]">{digest.title}</h3>
        <span className="shrink-0 text-xs text-[var(--dim)]">
          {clockText(digest.createdAt)}
        </span>
        <ShareCardButton
          label={KIND_LABEL[digest.kind]}
          title={digest.title}
          sections={[
            {
              lines: digest.body.split(/\n+/).map((t) => t.trim()).filter(Boolean),
            },
            ...(digest.items.length > 0
              ? [
                  {
                    heading: "提到的榜单条目",
                    lines: digest.items.map(
                      (i) => `${i.boardName}第 ${i.rank} 名：${i.title}`,
                    ),
                  },
                ]
              : []),
          ]}
          fileName={`${KIND_LABEL[digest.kind]}-${digest.title.slice(0, 20)}.png`}
        />
        <button
          type="button"
          aria-label={`删除这条：${digest.title}`}
          disabled={deleting}
          onClick={() => onDelete(digest.id)}
          className="-my-1 shrink-0 px-2 py-1 text-sm text-[var(--dim)] hover:text-[var(--accent)] disabled:opacity-50"
        >
          删除
        </button>
      </header>
      <div className="mt-2 flex flex-col gap-2 text-[15px] leading-7 text-[var(--text)]">
        {digest.body.split(/\n+/).map((para, i) => (
          <p key={i}>{para}</p>
        ))}
      </div>
      {digest.items.length > 0 && (
        <div className="mt-3 border-t border-[var(--border)] pt-2">
          <h4 className="text-sm font-bold text-[var(--dim)]">提到的榜单条目（点开看概述）</h4>
          <ul className="mt-1">
            {digest.items.map((item) => (
              <li
                key={`${item.boardKey}-${item.title}`}
                className="border-b border-black/[0.04] last:border-b-0 dark:border-white/[0.06]"
              >
                <button
                  type="button"
                  aria-label={`查看概述：${item.title}`}
                  onClick={() => {
                    const boardItem: BoardItem = {
                      rank: item.rank,
                      title: item.title,
                      hot: item.hot,
                      url: item.url,
                      prevRank: null,
                    };
                    onSelect(
                      stubBoard(
                        item.boardKey,
                        item.boardName,
                        item.subtitle,
                        item.source,
                        item.updateTime,
                        boardItem,
                      ),
                      boardItem,
                    );
                  }}
                  className="flex min-h-11 w-full items-center gap-3 rounded-md px-0.5 py-2 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                >
                  <span className={`w-6 shrink-0 text-center text-[15px] font-semibold tabular-nums ${rankClass(item.rank)}`}>
                    {item.rank}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium leading-snug text-[var(--text)]">
                      {item.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-[var(--dim)]">
                      {item.boardName}
                      {item.subtitle ? ` · ${item.subtitle}` : ""}
                    </span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 text-[var(--dim)]">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

function DigestSection({
  onSelect,
}: {
  onSelect: (board: Board, item: BoardItem) => void;
}) {
  const queryClient = useQueryClient();
  const [genNote, setGenNote] = useState("");
  const digests = useQuery({
    queryKey: ["digests"],
    queryFn: () => api.listDigests({ limit: 20 }),
  });
  const generate = useMutation({
    mutationFn: (kind: "daily" | "weekly" | "health") =>
      api.generateDigest({ kind, force: true }),
    onSuccess: (r) => {
      setGenNote(r.note);
      queryClient.invalidateQueries({ queryKey: ["digests"] });
      queryClient.invalidateQueries({ queryKey: ["digests-home"] });
    },
    onError: (e) =>
      setGenNote(`生成失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteDigest({ id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["digests"] });
      queryClient.invalidateQueries({ queryKey: ["digests-home"] });
    },
  });
  const list = digests.data?.digests ?? [];
  // 最新每日、最新每周固定排在最前一起展示，其余按时间倒序跟在后面。
  const latestDaily = list.find((d) => d.kind === "daily");
  const latestWeekly = list.find((d) => d.kind === "weekly");
  const pinnedIds = new Set(
    [latestDaily?.id, latestWeekly?.id].filter((id) => id !== undefined),
  );
  const rest = list.filter((d) => !pinnedIds.has(d.id));

  return (
    <section className="mt-4">
      <h2 className="text-xl font-bold text-[var(--text)]">AI 大事</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        每日大事每天早上更新，每周大事和源巡检每周一更新；国外信息也会整理成中文说明。也可以立即生成。
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={generate.isPending}
          onClick={() => generate.mutate("daily")}
          className="min-h-10 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] active:bg-black/[0.06] disabled:opacity-60 dark:active:bg-white/10"
        >
          重新生成今日 AI 大事
        </button>
        <button
          type="button"
          disabled={generate.isPending}
          onClick={() => generate.mutate("weekly")}
          className="min-h-10 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] active:bg-black/[0.06] disabled:opacity-60 dark:active:bg-white/10"
        >
          重新生成本周 AI 大事
        </button>
        <button
          type="button"
          disabled={generate.isPending}
          onClick={() => generate.mutate("health")}
          className="min-h-10 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] active:bg-black/[0.06] disabled:opacity-60 dark:active:bg-white/10"
        >
          立即源巡检
        </button>
        {generate.isPending && (
          <span className="text-sm text-[var(--dim)]" role="status">正在整理描述…</span>
        )}
        {genNote && !generate.isPending && (
          <span className="text-sm text-[var(--dim)]" role="status">{genNote}</span>
        )}
      </div>
      <div className="mt-3 flex flex-col gap-3">
        {digests.isPending ? (
          <div
            className="flex flex-col gap-3"
            role="status"
            aria-label="正在加载 AI 大事"
            aria-busy="true"
          >
            <DigestCardSkeleton />
            <DigestCardSkeleton />
          </div>
        ) : (
          <>
        {latestDaily ? (
          <DigestCard
            digest={latestDaily}
            onDelete={(id) => remove.mutate(id)}
            deleting={remove.isPending}
            onSelect={onSelect}
          />
        ) : (
          <p className="rounded-[20px] bg-[var(--surface)] p-5 text-sm text-[var(--dim)]">
            还没有 AI 每日大事。点上面的「重新生成今日 AI 大事」可立即生成一条，之后每天早上自动更新。
          </p>
        )}
        {latestWeekly ? (
          <DigestCard
            digest={latestWeekly}
            onDelete={(id) => remove.mutate(id)}
            deleting={remove.isPending}
            onSelect={onSelect}
          />
        ) : (
          <p className="rounded-[20px] bg-[var(--surface)] p-5 text-sm text-[var(--dim)]">
            还没有 AI 每周大事。点上面的「重新生成本周 AI 大事」可立即生成一条，之后每周一自动更新。
          </p>
        )}
        {rest.map((d) => (
          <DigestCard
            key={d.id}
            digest={d}
            onDelete={(id) => remove.mutate(id)}
            deleting={remove.isPending}
            onSelect={onSelect}
          />
        ))}
          </>
        )}
      </div>
    </section>
  );
}

type SearchData = ApiResponse<typeof api, "searchAll">;

function stubBoard(
  key: string,
  name: string,
  subtitle: string,
  source: Board["source"],
  updateTime: string,
  item: BoardItem,
): Board {
  return {
    key, name, subtitle, updateTime,
    fetchedAt: 0, status: "ok", lastError: null, pinned: false, source,
    cadence: "", hotLabel: "", staleAfterMs: 0, refreshMinutes: 0, disabled: false, totalItems: 1, items: [item],
  };
}

// 跨平台事件聚合：同一件事在多个榜单上的条目合成一张卡。
function EventSection({
  onSelect,
}: {
  onSelect: (board: Board, item: BoardItem) => void;
}) {
  const queryClient = useQueryClient();
  const [correcting, setCorrecting] = useState("");
  const [renameText, setRenameText] = useState("");
  const [correctNote, setCorrectNote] = useState("");
  const events = useQuery({
    queryKey: ["events"],
    queryFn: () => api.getEvents({}),
    staleTime: 5 * 60 * 1000,
  });
  const correct = useMutation({
    mutationFn: (args: {
      kind: "exclude_item" | "rename";
      eventTitle: string;
      boardKey?: string;
      itemTitle?: string;
      newTitle?: string;
    }) =>
      api.correctEvent({
        kind: args.kind,
        eventTitle: args.eventTitle,
        boardKey: args.boardKey ?? "",
        itemTitle: args.itemTitle ?? "",
        newTitle: args.newTitle ?? "",
      }),
    onSuccess: (r) => {
      setCorrectNote(r.note);
      queryClient.invalidateQueries({ queryKey: ["events"] });
    },
    onError: (e) =>
      setCorrectNote(`修正失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const list = events.data?.events ?? [];
  return (
    <section className="mt-4">
      <h2 className="text-xl font-bold text-[var(--text)]">全网事件</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        同一件事在多个榜单同时上榜时合成一张卡（向量相似度聚类），综合热度把各榜名次与热度归一化成 0-100 分；聚错了点「修正」可移出条目或改标题，点任意一条看概述。
      </p>
      {correctNote && (
        <p className="mt-1 text-sm text-[var(--dim)]" role="status">{correctNote}</p>
      )}
      {events.isPending ? (
        <div
          className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2"
          role="status"
          aria-label="正在聚合各榜单事件"
          aria-busy="true"
        >
          {[0, 1, 2, 3].map((i) => (
            <article
              key={i}
              aria-hidden="true"
              className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]"
            >
              <SkeletonBar className="h-5 w-[68%]" />
              <div className="mt-3 flex gap-2">
                <SkeletonBar className="h-5 w-24" />
                <SkeletonBar className="h-5 w-32" />
              </div>
              <div className="mt-2">
                <SkeletonRows rows={4} />
              </div>
            </article>
          ))}
        </div>
      ) : list.length === 0 ? (
        <p className="mt-3 rounded-[20px] bg-[var(--surface)] p-5 text-[15px] text-[var(--text)]">
          当前各榜单之间没有明显重合的事件，刷新榜单后再看。
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {list.map((event: EventCard) => (
            <article
              key={`${event.title}-${event.items[0]?.boardKey}`}
              className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]"
            >
              <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <h3 className="min-w-0 basis-full text-[16px] font-bold leading-snug text-[var(--text)]">
                  {event.title}
                </h3>
                <span className="shrink-0 rounded-md bg-[var(--accent)] px-2 py-0.5 text-xs font-medium text-white">
                  {event.boardCount} 个榜单在榜
                </span>
                <span className="shrink-0 text-xs text-[var(--dim)]">
                  最高第 {event.bestRank} 名 · 综合热度 {event.score}
                </span>
                <ShareCardButton
                  label="全网事件"
                  title={event.title}
                  sections={[
                    {
                      lines: [
                        `${event.boardCount} 个榜单在榜 · 最高第 ${event.bestRank} 名 · 综合热度 ${event.score}`,
                        ...event.items.map(
                          (i) => `${i.boardName}${i.subtitle ? ` · ${i.subtitle}` : ""} 第 ${i.rank} 名：${i.title}`,
                        ),
                      ],
                    },
                  ]}
                  fileName={`全网事件-${event.title.slice(0, 20)}.png`}
                />
                <button
                  type="button"
                  aria-label={`修正事件：${event.title}`}
                  aria-expanded={correcting === event.title}
                  onClick={() => {
                    setCorrecting(correcting === event.title ? "" : event.title);
                    setRenameText(event.title);
                  }}
                  className="min-h-9 shrink-0 rounded-full bg-black/[0.04] px-3 py-1.5 text-sm font-medium text-[var(--text)] active:opacity-75 dark:bg-white/[0.08]"
                >
                  修正
                </button>
              </header>
              {correcting === event.title && (
                <div className="mt-2 rounded-xl bg-black/[0.03] p-3 dark:bg-white/[0.05]">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      {...FIELDS.correctEvent.newTitle}
                      type="text"
                      aria-label="事件新标题"
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      className="min-h-10 min-w-0 flex-1 rounded-full bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] outline-none"
                    />
                    <button
                      type="button"
                      disabled={correct.isPending || !renameText.trim()}
                      onClick={() =>
                        correct.mutate({
                          kind: "rename",
                          eventTitle: event.title,
                          newTitle: renameText.trim(),
                        })
                      }
                      className="min-h-10 shrink-0 rounded-full bg-[var(--text)] px-4 py-2 text-sm font-medium text-[var(--bg)] active:opacity-80 disabled:opacity-60"
                    >
                      改标题
                    </button>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
                    下面每条右侧「移出」可把误聚的条目移出这个事件，之后不再参与聚合。
                  </p>
                </div>
              )}
              <ol className="mt-1">
                {event.items.map((item) => (
                  <li
                    key={`${item.boardKey}-${item.title}`}
                    className="border-b border-black/[0.04] last:border-b-0 dark:border-white/[0.06]"
                  >
                    <button
                      type="button"
                      aria-label={`查看概述：${item.title}`}
                      onClick={() => {
                        const boardItem: BoardItem = {
                          rank: item.rank,
                          title: item.title,
                          hot: item.hot,
                          url: item.url,
                          prevRank: item.prevRank,
                        };
                        onSelect(
                          stubBoard(
                            item.boardKey,
                            item.boardName,
                            item.subtitle,
                            item.source,
                            item.updateTime,
                            boardItem,
                          ),
                          boardItem,
                        );
                      }}
                      className="flex min-h-12 w-full items-center gap-3 rounded-md px-0.5 py-2.5 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                    >
                      <span className={`w-6 shrink-0 text-center text-[17px] font-semibold tabular-nums ${rankClass(item.rank)}`}>
                        {item.rank}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-medium leading-snug text-[var(--text)]">
                          {item.title}
                        </span>
                        <span className="mt-0.5 block text-xs text-[var(--dim)]">
                          {item.boardName}
                          {item.subtitle ? ` · ${item.subtitle}` : ""}
                        </span>
                      </span>
                      <RankDelta item={{ rank: item.rank, title: item.title, hot: item.hot, url: item.url, prevRank: item.prevRank }} />
                      {item.hot && (
                        <span className="max-w-24 shrink-0 truncate text-xs tabular-nums text-[var(--dim)]">
                          {item.hot}
                        </span>
                      )}
                    </button>
                    {correcting === event.title && (
                      <button
                        type="button"
                        aria-label={`把条目移出事件：${item.title}`}
                        disabled={correct.isPending}
                        onClick={() =>
                          correct.mutate({
                            kind: "exclude_item",
                            eventTitle: event.title,
                            boardKey: item.boardKey,
                            itemTitle: item.title,
                          })
                        }
                        className="mb-2 ml-9 min-h-8 rounded-full bg-black/[0.04] px-3 py-1 text-xs font-medium text-[var(--accent)] active:opacity-75 disabled:opacity-60 dark:bg-white/[0.08]"
                      >
                        移出这个事件
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

// 源健康面板：每个源状态/失败次数/分级刷新间隔/下次到期，可单源下线恢复；
// 附刷新队列状态与 AI 概述反馈汇总。
function SourceHealthSection({
  onRefreshBoard,
}: {
  onRefreshBoard: (key: string) => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const [showAll, setShowAll] = useState(false);
  const health = useQuery({
    queryKey: ["source-health"],
    queryFn: () => api.getSourceHealth({}),
    staleTime: 60 * 1000,
  });
  const setDisabled = useMutation({
    mutationFn: (args: { key: string; disabled: boolean }) =>
      api.setBoardDisabled(args),
    onSuccess: (r) => {
      setNote(r.note);
      queryClient.invalidateQueries({ queryKey: ["source-health"] });
      queryClient.invalidateQueries({ queryKey: ["boards"] });
    },
    onError: (e) => setNote(`操作失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const data = health.data;
  const sources = data?.sources ?? [];
  const problem = sources.filter(
    (src) => src.status === "error" || src.disabled || src.status === "pending",
  );
  const shown = showAll ? sources : problem;
  const statusText = (src: (typeof sources)[number]) =>
    src.disabled
      ? "已下线"
      : src.status === "external"
        ? "外链占位"
        : src.status === "pending"
          ? "待数据"
          : src.status === "error"
            ? "刷新失败"
            : "正常";
  return (
    <div className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
      <header className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-bold text-[var(--text)]">源健康</h2>
        <span className="text-sm text-[var(--dim)]">
          {sources.filter((src) => src.status === "ok" && !src.disabled).length} 个正常 ·{" "}
          {problem.length} 个需留意
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="min-h-9 rounded-full bg-black/[0.04] px-3 py-1.5 text-sm font-medium text-[var(--text)] active:opacity-75 dark:bg-white/[0.08]"
        >
          {showAll ? "只看需留意的" : "看全部源"}
        </button>
      </header>
      {data && (
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          刷新队列：{data.queue.depth > 0 ? `运行中（${data.queue.depth} 轮）` : "空闲"}
          {data.queue.lastRunAt
            ? ` · 上一轮 ${clockText(data.queue.lastRunAt)}（${data.queue.lastRunMode === "due" ? "到期刷新" : "全量刷新"}，更新 ${data.queue.lastRunCount} 个${data.queue.lastRunFailed.length > 0 ? `，失败：${data.queue.lastRunFailed.join("、")}` : ""}）`
            : ""}
          {" · "}AI 概述反馈：有用 {data.feedback.useful} · 没用 {data.feedback.notUseful}
        </p>
      )}
      {note && <p className="mt-1 text-sm text-[var(--dim)]" role="status">{note}</p>}
      {health.isPending ? (
        <div className="mt-2" role="status" aria-label="正在读取源状态" aria-busy="true">
          <SkeletonRows rows={5} />
        </div>
      ) : shown.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--dim)]">全部源都正常。</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {shown.map((src) => (
            <li
              key={src.key}
              className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b border-black/[0.04] py-2 last:border-b-0 dark:border-white/[0.06]"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-[var(--text)]">
                  {src.name}
                  {src.subtitle ? ` · ${src.subtitle}` : ""}
                  <span
                    className={`ml-2 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      src.status === "ok" && !src.disabled
                        ? "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                    }`}
                  >
                    {statusText(src)}
                  </span>
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">
                  {src.category} · 每 {src.refreshMinutes >= 1440
                    ? `${Math.round(src.refreshMinutes / 1440)} 天`
                    : `${src.refreshMinutes} 分钟`}刷新
                  {src.nextDueAt ? ` · 下次到期 ${clockText(src.nextDueAt)}` : ""}
                  {src.failureCount > 0 ? ` · 累计失败 ${src.failureCount} 次` : ""}
                  {src.lastSuccessAt ? ` · 最近成功 ${clockText(src.lastSuccessAt)}` : ""}
                  {src.lastError ? ` · ${src.lastError}` : ""}
                </span>
              </span>
              {src.status !== "external" && (
                <>
                  <button
                    type="button"
                    aria-label={`立即刷新${src.name}`}
                    onClick={() => onRefreshBoard(src.key)}
                    className="min-h-9 rounded-full bg-black/[0.04] px-3 py-1.5 text-sm font-medium text-[var(--text)] active:opacity-75 dark:bg-white/[0.08]"
                  >
                    刷新
                  </button>
                  <button
                    type="button"
                    aria-label={`${src.disabled ? "恢复" : "下线"}${src.name}这个源`}
                    disabled={setDisabled.isPending}
                    onClick={() =>
                      setDisabled.mutate({ key: src.key, disabled: !src.disabled })
                    }
                    className={`min-h-9 rounded-full px-3 py-1.5 text-sm font-medium active:opacity-75 disabled:opacity-60 ${
                      src.disabled
                        ? "bg-[var(--text)] text-[var(--bg)]"
                        : "bg-black/[0.04] text-[var(--accent)] dark:bg-white/[0.08]"
                    }`}
                  >
                    {src.disabled ? "恢复" : "下线"}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 「我的」：个人频道管理、关键词订阅预警与预警列表。
function MineSection({
  onSelect,
  onRefreshBoard,
}: {
  onSelect: (board: Board, item: BoardItem) => void;
  onRefreshBoard: (key: string) => void;
}) {
  const queryClient = useQueryClient();
  const [keyword, setKeyword] = useState("");
  const [keywordError, setKeywordError] = useState("");
  const [boardKey, setBoardKey] = useState("");
  const [maxRank, setMaxRank] = useState(10);
  const [entityType, setEntityType] = useState<"keyword" | "industry" | "company" | "person">("keyword");
  const [triggerType, setTriggerType] = useState<"rank" | "jump" | "resonance" | "any">("rank");
  const [jumpThreshold, setJumpThreshold] = useState(10);
  const [resonanceBoards, setResonanceBoards] = useState(3);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState(23);
  const [quietEnd, setQuietEnd] = useState(7);
  const [pushEnabled, setPushEnabled] = useState(true);
  const [webhook, setWebhook] = useState("");
  const [note, setNote] = useState("");
  const mine = useQuery({
    queryKey: ["mine"],
    queryFn: () => api.getMine({}),
  });
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["mine"] });
    queryClient.invalidateQueries({ queryKey: ["boards"] });
  };
  const toggleFavorite = useMutation({
    mutationFn: (key: string) => api.toggleFavorite({ key }),
    onSuccess: invalidate,
    onError: (e) => setNote(`操作失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const createSub = useMutation({
    mutationFn: () =>
      api.createSubscription({
        keyword: keyword.trim(), boardKey, maxRank, entityType, triggerType,
        jumpThreshold, resonanceBoards, quietEnabled, quietStart, quietEnd, pushEnabled,
      }),
    onSuccess: (r) => {
      setKeyword("");
      setKeywordError("");
      setNote(
        r.alertCount > 0
          ? `订阅已建，当前榜单已命中 ${r.alertCount} 条预警`
          : "订阅已建，之后每次刷新命中会生成预警",
      );
      invalidate();
    },
    onError: (e) => setNote(`建订阅失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const deleteSub = useMutation({
    mutationFn: (id: number) => api.deleteSubscription({ id }),
    onSuccess: invalidate,
    onError: (e) => setNote(`删除失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const toggleSub = useMutation({
    mutationFn: (args: { id: number; enabled: boolean }) =>
      api.toggleSubscription(args),
    onSuccess: invalidate,
    onError: (e) => setNote(`操作失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const markRead = useMutation({
    mutationFn: () => api.markAlertsRead({}),
    onSuccess: invalidate,
    onError: (e) => setNote(`操作失败：${e instanceof Error ? e.message : "未知错误"}`),
  });

  const saveWebhook = useMutation({
    mutationFn: () => api.updateAlertSettings({ webhookUrl: webhook.trim() }),
    onSuccess: (r) => {
      setNote(r.note);
      setWebhook("");
      invalidate();
    },
    onError: (e) => setNote(`保存失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const enablePush = useMutation({
    mutationFn: async () => {
      if (!("Notification" in window)) throw new Error("当前环境不支持通知");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("通知权限未开启");
      // Next.js 版且已注册 Service Worker 时，登记 Web Push 订阅，关掉页面也能收到。
      const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
      if (registration?.pushManager) {
        const { publicKey } = await api.getPushConfig({});
        const padding = "=".repeat((4 - (publicKey.length % 4)) % 4);
        const raw = atob((publicKey + padding).replace(/-/g, "+").replace(/_/g, "/"));
        const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
        const sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        const json = sub.toJSON();
        await api.registerPushSubscription({
          endpoint: json.endpoint ?? sub.endpoint,
          p256dh: json.keys?.p256dh ?? "",
          auth: json.keys?.auth ?? "",
        });
        return "PWA 推送已开启，预警会推送到这台设备";
      }
      return "通知已开启：页面打开时新预警会弹通知；安装为 PWA 后可关掉页面推送";
    },
    onSuccess: (msg) => {
      setNote(msg);
      invalidate();
    },
    onError: (e) => setNote(`开启失败：${e instanceof Error ? e.message : "未知错误"}`),
  });

  const data: MineData | undefined = mine.data;
  const favorites = new Set(data?.favoriteKeys ?? []);
  const optionsByCategory = new Map<string, MineData["boardOptions"]>();
  for (const option of data?.boardOptions ?? []) {
    const list = optionsByCategory.get(option.category) ?? [];
    list.push(option);
    optionsByCategory.set(option.category, list);
  }

  return (
    <section className="mt-4 flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-bold text-[var(--text)]">我的频道</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          关注的榜单会显示在本页下方（按关注顺序）；也可以在任意榜单卡片上点星标关注。
        </p>
        {mine.isPending ? (
          <div
            className="mt-2 flex flex-col gap-1"
            role="status"
            aria-label="正在读取我的频道"
            aria-busy="true"
          >
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                aria-hidden="true"
                className="flex min-h-[52px] items-center gap-3 rounded-[20px] bg-[var(--surface)] px-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]"
              >
                <SkeletonBar className="h-4 w-20" />
                <SkeletonBar className="h-3 w-14" />
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1">
            {[...optionsByCategory.entries()].map(([category, options]) => (
              <details key={category} className="rounded-[20px] bg-[var(--surface)] px-5 py-1 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
                <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-[var(--text)]">
                  {category}
                  <span className="ml-2 text-xs text-[var(--dim)]">
                    已关注 {options.filter((o) => favorites.has(o.key)).length}/{options.length}
                  </span>
                </summary>
                <div className="flex flex-wrap gap-1.5 pb-3">
                  {options.map((option) => {
                    const active = favorites.has(option.key);
                    return (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={active}
                        aria-label={`${active ? "取消关注" : "关注"}${option.name}${option.subtitle}`}
                        disabled={toggleFavorite.isPending}
                        onClick={() => toggleFavorite.mutate(option.key)}
                        className={`min-h-9 rounded-full px-3 py-1.5 text-sm font-medium active:opacity-75 disabled:opacity-60 ${
                          active
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "bg-black/[0.04] text-[var(--dim)] dark:bg-white/[0.08]"
                        }`}
                      >
                        {option.name} · {option.subtitle}
                      </button>
                    );
                  })}
                </div>
              </details>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
        <h2 className="text-lg font-bold text-[var(--text)]">订阅预警</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          按关键词/行业/公司/人物订阅（逗号分隔多别名，行业自动扩展同义词），可按名次、排名跃升或多平台共振触发；同一条每天只报一次，夜间静默期不站外推送。
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <input
            {...FIELDS.createSubscription.keyword}
            type="text"
            autoComplete="off"
            aria-label="订阅关键词"
            placeholder="关键词，如 流浪地球"
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setKeywordError("");
            }}
            className="min-h-11 min-w-0 flex-1 rounded-full bg-black/[0.04] px-4 py-2.5 text-base text-[var(--text)] outline-none placeholder:text-[var(--dim)] dark:bg-white/[0.08] sm:max-w-64"
          />
          <select
            aria-label="订阅范围"
            value={boardKey}
            onChange={(e) => setBoardKey(e.target.value)}
            className="min-h-11 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
          >
            <option value="">全部榜单</option>
            {(data?.boardOptions ?? []).map((option) => (
              <option key={option.key} value={option.key}>
                {option.name} · {option.subtitle}
              </option>
            ))}
          </select>
          <select
            aria-label="名次上限"
            value={maxRank}
            onChange={(e) => setMaxRank(Number(e.target.value))}
            className="min-h-11 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
          >
            <option value={5}>前 5 名内</option>
            <option value={10}>前 10 名内</option>
            <option value={20}>前 20 名内</option>
            <option value={50}>前 50 名内</option>
          </select>
          <select
            aria-label="订阅类型"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value as typeof entityType)}
            className="min-h-11 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
          >
            <option value="keyword">关键词</option>
            <option value="industry">行业</option>
            <option value="company">公司</option>
            <option value="person">人物</option>
          </select>
          <select
            aria-label="触发方式"
            value={triggerType}
            onChange={(e) => setTriggerType(e.target.value as typeof triggerType)}
            className="min-h-11 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
          >
            <option value="rank">名次内触发</option>
            <option value="jump">排名跃升触发</option>
            <option value="resonance">多平台共振触发</option>
            <option value="any">任一触发</option>
          </select>
          {(triggerType === "jump" || triggerType === "any") && (
            <label className="flex min-h-11 items-center gap-1.5 text-sm text-[var(--dim)]">
              跃升
              <input
                {...FIELDS.createSubscription.jumpThreshold}
                aria-label="跃升名次阈值"
                value={jumpThreshold}
                onChange={(e) => setJumpThreshold(Number(e.target.value) || 10)}
                className="min-h-11 w-16 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
              />
              名
            </label>
          )}
          {(triggerType === "resonance" || triggerType === "any") && (
            <label className="flex min-h-11 items-center gap-1.5 text-sm text-[var(--dim)]">
              共振
              <input
                {...FIELDS.createSubscription.resonanceBoards}
                aria-label="共振榜单数"
                value={resonanceBoards}
                onChange={(e) => setResonanceBoards(Number(e.target.value) || 3)}
                className="min-h-11 w-16 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
              />
              个榜
            </label>
          )}
          <label className="flex min-h-11 items-center gap-1.5 text-sm text-[var(--dim)]">
            <input
              type="checkbox"
              aria-label="夜间静默"
              checked={quietEnabled}
              onChange={(e) => setQuietEnabled(e.target.checked)}
              className="h-5 w-5"
            />
            夜间静默
          </label>
          {quietEnabled && (
            <>
              <select
                aria-label="静默开始小时"
                value={quietStart}
                onChange={(e) => setQuietStart(Number(e.target.value))}
                className="min-h-11 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{h} 点起</option>
                ))}
              </select>
              <select
                aria-label="静默结束小时"
                value={quietEnd}
                onChange={(e) => setQuietEnd(Number(e.target.value))}
                className="min-h-11 rounded-full bg-black/[0.04] px-3 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{h} 点止</option>
                ))}
              </select>
            </>
          )}
          <label className="flex min-h-11 items-center gap-1.5 text-sm text-[var(--dim)]">
            <input
              type="checkbox"
              aria-label="站外推送"
              checked={pushEnabled}
              onChange={(e) => setPushEnabled(e.target.checked)}
              className="h-5 w-5"
            />
            站外推送
          </label>
          <button
            type="button"
            disabled={createSub.isPending}
            onClick={() => {
              if (!keyword.trim()) {
                setKeywordError("先填一个关键词");
                return;
              }
              createSub.mutate();
            }}
            className="min-h-11 shrink-0 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)] active:opacity-85 disabled:opacity-60"
          >
            {createSub.isPending ? "创建中…" : "添加订阅"}
          </button>
        </div>
        {keywordError && (
          <p className="mt-2 text-sm text-[var(--accent)]" role="status">{keywordError}</p>
        )}
        {note && (
          <p className="mt-2 text-sm text-[var(--dim)]" role="status">{note}</p>
        )}
        {mine.isPending && (
          <div className="mt-3" role="status" aria-label="正在读取订阅" aria-busy="true">
            <SkeletonRows rows={3} />
          </div>
        )}
        {(data?.subscriptions.length ?? 0) > 0 && (
          <ul className="mt-3 flex flex-col">
            {data?.subscriptions.map((sub) => (
              <li
                key={sub.id}
                className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b border-black/[0.04] py-2 last:border-b-0 dark:border-white/[0.06]"
              >
                <span className="font-bold text-[var(--text)]">{sub.keyword}</span>
                <span className="text-sm text-[var(--dim)]">
                  {{ keyword: "关键词", industry: "行业", company: "公司", person: "人物" }[sub.entityType]}
                  {" · "}{sub.boardName} · 前 {sub.maxRank} 名
                  {" · "}{{ rank: "名次触发", jump: `跃升 ${sub.jumpThreshold} 名触发`, resonance: `${sub.resonanceBoards} 榜共振触发`, any: "任一触发" }[sub.triggerType]}
                  {sub.quietEnabled ? ` · 静默 ${sub.quietStart}-${sub.quietEnd} 点` : ""}
                  {sub.pushEnabled ? "" : " · 不站外推送"}
                </span>
                <span className="flex-1" />
                <button
                  type="button"
                  aria-label={`${sub.enabled ? "停用" : "启用"}订阅${sub.keyword}`}
                  disabled={toggleSub.isPending}
                  onClick={() => toggleSub.mutate({ id: sub.id, enabled: !sub.enabled })}
                  className="min-h-9 rounded-full bg-black/[0.04] px-3 py-1.5 text-sm font-medium text-[var(--text)] active:opacity-75 disabled:opacity-60 dark:bg-white/[0.08]"
                >
                  {sub.enabled ? "已启用" : "已停用"}
                </button>
                <button
                  type="button"
                  aria-label={`删除订阅${sub.keyword}`}
                  disabled={deleteSub.isPending}
                  onClick={() => deleteSub.mutate(sub.id)}
                  className="min-h-9 px-2 py-1.5 text-sm text-[var(--dim)] hover:text-[var(--accent)] disabled:opacity-60"
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
        <header className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-lg font-bold text-[var(--text)]">预警</h2>
          {(data?.unreadAlerts ?? 0) > 0 && (
            <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-xs font-medium text-[var(--on-accent)]">
              {data?.unreadAlerts} 条未读
            </span>
          )}
          <span className="flex-1" />
          {(data?.unreadAlerts ?? 0) > 0 && (
            <button
              type="button"
              disabled={markRead.isPending}
              onClick={() => markRead.mutate()}
              className="min-h-9 rounded-full bg-black/[0.04] px-3 py-1.5 text-sm font-medium text-[var(--text)] active:opacity-75 disabled:opacity-60 dark:bg-white/[0.08]"
            >
              全部标为已读
            </button>
          )}
        </header>
        {mine.isPending ? (
          <div className="mt-1" role="status" aria-label="正在读取预警" aria-busy="true">
            <SkeletonRows rows={3} />
          </div>
        ) : (data?.alerts.length ?? 0) === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            还没有预警。添加订阅后，关键词上榜时会出现在这里。
          </p>
        ) : (
          <ul className="mt-1 flex flex-col">
            {data?.alerts.map((alert) => (
              <li
                key={alert.id}
                className="border-b border-black/[0.04] last:border-b-0 dark:border-white/[0.06]"
              >
                <button
                  type="button"
                  aria-label={`查看预警条目：${alert.title}`}
                  onClick={() => {
                    const item: BoardItem = {
                      rank: alert.rank,
                      title: alert.title,
                      hot: "",
                      url: alert.url,
                      prevRank: null,
                    };
                    onSelect(
                      stubBoard(alert.boardKey, alert.boardName, "", "self", "", item),
                      item,
                    );
                  }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-0.5 py-2.5 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                >
                  {!alert.read && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" aria-label="未读" />
                  )}
                  <span className={`w-6 shrink-0 text-center text-[17px] font-semibold tabular-nums ${rankClass(alert.rank)}`}>
                    {alert.rank}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium leading-snug text-[var(--text)]">
                      {alert.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-[var(--dim)]">
                      「{alert.keyword}」· {alert.boardName} · {clockText(alert.createdAt)}
                      {alert.detail ? ` · ${alert.detail}` : ""}
                      {alert.pushStatus ? ` · ${alert.pushStatus}` : ""}
                    </span>
                  </span>
                  <span aria-hidden="true" className="hidden shrink-0 text-[var(--dim)] sm:inline">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
        <h2 className="text-lg font-bold text-[var(--text)]">站外推送</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          预警命中时可推送到站外：填 Bark / Server酱 / 通用 webhook 地址，或开启本机通知
          {data?.alertSettings.webhookConfigured
            ? `（webhook 已配置：${data.alertSettings.webhookHost}）`
            : "（webhook 未配置）"}
          {data && data.alertSettings.pushSubscriptionCount > 0
            ? ` · 已登记 ${data.alertSettings.pushSubscriptionCount} 台 PWA 推送设备`
            : ""}
          。
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <input
            {...FIELDS.updateAlertSettings.webhookUrl}
            type="url"
            autoComplete="off"
            aria-label="预警 webhook 地址"
            placeholder="webhook 地址，如 Bark / Server酱推送链接"
            value={webhook}
            onChange={(e) => setWebhook(e.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-full bg-black/[0.04] px-4 py-2.5 text-base text-[var(--text)] outline-none placeholder:text-[var(--dim)] dark:bg-white/[0.08]"
          />
          <button
            type="button"
            disabled={saveWebhook.isPending}
            onClick={() => saveWebhook.mutate()}
            className="min-h-11 shrink-0 rounded-full bg-[var(--text)] px-5 py-2.5 font-medium text-[var(--bg)] active:opacity-80 disabled:opacity-60"
          >
            {webhook.trim() ? "保存 webhook" : "清除 webhook"}
          </button>
          <button
            type="button"
            disabled={enablePush.isPending}
            onClick={() => enablePush.mutate()}
            className="min-h-11 shrink-0 rounded-full bg-black/[0.04] px-5 py-2.5 font-medium text-[var(--text)] active:opacity-75 disabled:opacity-60 dark:bg-white/[0.08]"
          >
            {enablePush.isPending ? "开启中…" : "开启本机通知 / PWA 推送"}
          </button>
        </div>
      </div>

      <SourceHealthSection onRefreshBoard={onRefreshBoard} />

      {IS_STANDALONE ? <ServerSettingsSection /> : null}
    </section>
  );
}

// Next.js 独立部署形态才显示：后端域名来自环境变量 PUBLIC_API_BASE_URL，
// 站主令牌填服务器 .env 里的 OWNER_TOKEN，
// 填了才能改订阅、生成 AI 大事等站主操作；不填是访客只读。令牌只存本机。
function ServerSettingsSection() {
  const queryClient = useQueryClient();
  const [token, setToken] = useState(() => getOwnerToken());
  const [note, setNote] = useState("");
  return (
    <div className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
      <h2 className="text-lg font-bold text-[var(--text)]">服务器设置</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        后端地址：{API_BASE_URL || "同源（当前域名）"}。站主令牌填服务器
        .env 里的 OWNER_TOKEN，只保存在这台设备上；不填只能看榜单和已生成的概述。
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="password"
          aria-label="站主令牌"
          placeholder="站主令牌（OWNER_TOKEN）"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className="min-h-11 flex-1 rounded-full bg-black/[0.04] px-4 py-2.5 text-sm text-[var(--text)] outline-none dark:bg-white/[0.08]"
        />
        <button
          type="button"
          onClick={() => {
            setOwnerToken(token);
            setNote(token.trim() ? "令牌已保存到本机" : "令牌已清除，现在是访客身份");
            void queryClient.invalidateQueries();
          }}
          className="min-h-11 shrink-0 rounded-full bg-[var(--text)] px-5 py-2.5 font-medium text-[var(--bg)] active:opacity-80"
        >
          保存令牌
        </button>
      </div>
      {note ? <p className="mt-2 text-sm text-[var(--dim)]">{note}</p> : null}
    </div>
  );
}

function SearchResults({
  keyword,
  data,
  pending,
  onSelect,
}: {
  keyword: string;
  data: SearchData | undefined;
  pending: boolean;
  onSelect: (board: Board, item: BoardItem) => void;
}) {
  if (pending) {
    return (
      <div
        className="mt-4 grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3"
        role="status"
        aria-label="正在搜全部榜单、AI 概述和 AI 大事"
        aria-busy="true"
      >
        {[0, 1, 2].map((i) => (
          <BoardCardSkeleton key={i} rows={4} />
        ))}
      </div>
    );
  }
  const items = data?.items ?? [];
  const summaries = data?.summaries ?? [];
  const digests = data?.digests ?? [];
  const history = data?.history ?? [];
  const historyStats = data?.historyStats;
  if (items.length === 0 && summaries.length === 0 && digests.length === 0 && history.length === 0) {
    return (
      <p className="mt-6 rounded-[20px] bg-[var(--surface)] p-5 text-[15px] text-[var(--text)]">
        没有找到包含“{keyword}”的榜单条目、AI 概述、AI 大事或历史上榜记录。
      </p>
    );
  }
  const groups = new Map<string, typeof items>();
  for (const hit of items) {
    const list = groups.get(hit.boardKey) ?? [];
    list.push(hit);
    groups.set(hit.boardKey, list);
  }
  return (
    <div className="mt-4 flex flex-col gap-4">
      {items.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[...groups.values()].map((hits) => {
            const first = hits[0];
            if (!first) return null;
            return (
              <section
                key={first.boardKey}
                className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]"
              >
                <header className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h2 className="text-[17px] font-bold leading-snug text-[var(--text)] sm:text-lg">
                    {first.boardName}
                  </h2>
                  <span className="text-[13px] text-[var(--dim)]">{first.subtitle}</span>
                </header>
                <ol>
                  {hits.map((hit) => (
                    <li
                      key={`${hit.item.rank}-${hit.item.title}`}
                      className="border-b border-black/[0.04] last:border-b-0 dark:border-white/[0.06]"
                    >
                      <button
                        type="button"
                        aria-label={`查看概述：${hit.item.title}`}
                        onClick={() =>
                          onSelect(
                            stubBoard(hit.boardKey, hit.boardName, hit.subtitle, hit.source, hit.updateTime, { ...hit.item, prevRank: hit.item.prevRank ?? null }),
                            { ...hit.item, prevRank: hit.item.prevRank ?? null },
                          )
                        }
                        className="flex min-h-12 w-full items-center gap-3 rounded-md px-0.5 py-2.5 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                      >
                        <span className={`w-6 shrink-0 text-center text-[17px] font-semibold tabular-nums ${rankClass(hit.item.rank)}`}>
                          {hit.item.rank}
                        </span>
                        <span className="min-w-0 flex-1 text-[15px] font-medium leading-snug text-[var(--text)]">
                          {hit.item.title}
                        </span>
                        {hit.item.hot && (
                          <span className="max-w-24 shrink-0 truncate text-xs tabular-nums text-[var(--dim)]">
                            {hit.item.hot}
                          </span>
                        )}
                        <span aria-hidden="true" className="hidden shrink-0 text-[var(--dim)] sm:inline">›</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      )}
      {summaries.length > 0 && (
        <section className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
          <h2 className="text-lg font-bold text-[var(--text)]">AI 概述里提到</h2>
          <ul className="mt-2 flex flex-col gap-1">
            {summaries.map((hit) => (
              <li key={`${hit.boardKey}-${hit.title}`}>
                <button
                  type="button"
                  aria-label={`查看概述：${hit.title}`}
                  onClick={() => {
                    const item: BoardItem = { rank: 0, title: hit.title, hot: "", url: hit.url, prevRank: null };
                    onSelect(stubBoard(hit.boardKey, hit.boardName, "", "self", "", item), item);
                  }}
                  className="min-h-11 w-full rounded-md px-1 py-2 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                >
                  <span className="text-[15px] font-medium text-[var(--text)]">
                    {hit.boardName} · {hit.title}
                  </span>
                  {hit.overview && (
                    <span className="mt-0.5 block text-sm leading-relaxed text-[var(--dim)]">
                      {hit.overview}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {history.length > 0 && (
        <section className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
          <h2 className="text-lg font-bold text-[var(--text)]">历史上榜记录</h2>
          {historyStats && (
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              共记录 {historyStats.totalAppearances} 次 · {historyStats.titleCount} 条标题 ·{" "}
              {historyStats.boardCount} 个榜单
              {historyStats.firstSeenAt
                ? ` · 首次上榜 ${clockText(historyStats.firstSeenAt)}`
                : ""}
              {historyStats.bestRank ? ` · 最高第 ${historyStats.bestRank} 名` : ""}
              （历史从趋势记录上线后积累）
            </p>
          )}
          <ul className="mt-2 flex flex-col">
            {history.slice(0, 30).map((hit) => (
              <li
                key={`${hit.boardKey}-${hit.title}`}
                className="border-b border-black/[0.04] py-2 last:border-b-0 dark:border-white/[0.06]"
              >
                <span className="text-[15px] font-medium leading-snug text-[var(--text)]">
                  {hit.title}
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">
                  {hit.boardName} · 最高第 {hit.bestRank} 名 · 记录 {hit.appearances} 次 ·
                  首次 {clockText(hit.firstSeenAt)} · 最近 {clockText(hit.lastSeenAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {digests.length > 0 && (
        <section className="rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)]">
          <h2 className="text-lg font-bold text-[var(--text)]">AI 大事里提到</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {digests.map((hit) => (
              <li key={hit.id}>
                <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-xs font-medium text-white">
                  {KIND_LABEL[hit.kind]}
                </span>
                <span className="ml-2 font-bold text-[var(--text)]">{hit.title}</span>
                <span className="ml-2 text-xs text-[var(--dim)]">{clockText(hit.createdAt)}</span>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{hit.excerpt}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}


// 首页 AI 大事卡：最新每日与最新每周一起展示，点开进 AI 大事板块看全文。
function digestPreview(digest: Digest | undefined) {
  const paras = digest
    ? digest.body.split(/\n+/).map((t) => t.trim()).filter(Boolean)
    : [];
  return {
    headline: paras[0] ?? "",
    summary: paras.slice(1).join(" ").replace(/^-\s*/gm, ""),
  };
}

function HomeDigestCard({ onOpen }: { onOpen: () => void }) {
  const digests = useQuery({
    queryKey: ["digests-home"],
    queryFn: () => api.listDigests({ limit: 5 }),
  });
  const list = digests.data?.digests ?? [];
  const daily = list.find((d) => d.kind === "daily");
  const weekly = list.find((d) => d.kind === "weekly");
  const dailyPreview = digestPreview(daily);
  const weeklyPreview = digestPreview(weekly);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="查看 AI 每日大事和每周大事"
      className="w-full min-w-0 rounded-[20px] bg-[var(--surface)] p-5 text-left shadow-[0_2px_20px_rgba(17,17,17,0.04)] active:opacity-90 sm:p-6"
    >
      {digests.isPending ? (
        <span className="block" role="status" aria-label="正在加载 AI 大事" aria-busy="true">
          <SkeletonBar className="h-5 w-24" />
          <span className="mt-4 block">
            <SkeletonBar className="h-6 w-[86%]" />
            <SkeletonBar className="mt-2.5 h-6 w-[64%]" />
          </span>
          <span className="mt-3 block">
            <SkeletonText lines={2} />
          </span>
          <span className="mt-5 block border-t border-black/[0.05] pt-4 dark:border-white/[0.06]">
            <SkeletonBar className="h-5 w-24" />
            <SkeletonBar className="mt-3 h-5 w-[72%]" />
            <SkeletonBar className="mt-2.5 h-4 w-[54%]" />
          </span>
        </span>
      ) : (
        <>
          <span className="flex items-center gap-2">
            <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-xs font-medium text-white">
              AI每日大事
            </span>
            {daily && (
              <span className="text-xs text-[var(--dim)]">{clockText(daily.createdAt)}</span>
            )}
          </span>
          {daily ? (
            <>
              <span className="mt-3 line-clamp-3 text-[21px] font-bold leading-snug text-[var(--text)] sm:text-2xl">
                {dailyPreview.headline}
              </span>
              {dailyPreview.summary && (
                <span className="mt-2 line-clamp-2 text-sm leading-relaxed text-[var(--dim)]">
                  {dailyPreview.summary}
                </span>
              )}
            </>
          ) : (
            <span className="mt-3 block text-sm leading-relaxed text-[var(--dim)]">
              还没有每日大事，点开可立即生成，之后每天早上自动更新。
            </span>
          )}
          <span className="mt-5 block border-t border-black/[0.05] pt-4 dark:border-white/[0.06]">
            <span className="flex items-center gap-2">
              <span className="rounded-md bg-black/[0.06] px-2 py-0.5 text-xs font-medium text-[var(--text)] dark:bg-white/10">
                AI每周大事
              </span>
              {weekly && (
                <span className="text-xs text-[var(--dim)]">{clockText(weekly.createdAt)}</span>
              )}
            </span>
            {weekly ? (
              <>
                <span className="mt-2.5 line-clamp-2 text-[17px] font-bold leading-snug text-[var(--text)]">
                  {weeklyPreview.headline}
                </span>
                {weeklyPreview.summary && (
                  <span className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-[var(--dim)]">
                    {weeklyPreview.summary}
                  </span>
                )}
              </>
            ) : (
              <span className="mt-2.5 block text-sm leading-relaxed text-[var(--dim)]">
                还没有每周大事，点开可立即生成，之后每周一自动更新。
              </span>
            )}
          </span>
          <span className="mt-3 block text-[13px] text-[var(--dim)]">查看全部 ›</span>
        </>
      )}
    </button>
  );
}

// 首页精选榜单卡：精选 9 源做横滑小页签，默认看前 5 条，可展开全部。
function FeaturedBoards({
  boards,
  now,
  onRefresh,
  refreshingKey,
  onSelect,
  favoriteKeys,
  onToggleFavorite,
}: {
  boards: Board[];
  now: number;
  onRefresh: (key: string) => void;
  refreshingKey: string | null;
  onSelect: (board: Board, item: BoardItem) => void;
  favoriteKeys: string[];
  onToggleFavorite: (key: string) => void;
}) {
  const [activeKey, setActiveKey] = useState("");
  const [expanded, setExpanded] = useState(false);
  const board = boards.find((b) => b.key === activeKey) ?? boards[0];
  const fullQuery = useQuery({
    queryKey: ["board", board?.key ?? ""],
    queryFn: () => api.getBoard({ key: board?.key ?? "" }),
    enabled: expanded && !!board && board.totalItems > board.items.length,
    staleTime: 5 * 60 * 1000,
  });
  if (!board) return null;
  const allItems = fullQuery.data?.board?.items ?? board.items;
  const shown = expanded ? allItems : board.items.slice(0, 5);
  const updatedAt = parseUpdateTime(board.updateTime);
  const stale = updatedAt > 0 && now - updatedAt > board.staleAfterMs;
  const favorite = favoriteKeys.includes(board.key);
  return (
    <section className="min-w-0 rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_2px_20px_rgba(17,17,17,0.04)] sm:p-6">
      <header className="flex items-center gap-1">
        <h2 className="flex-1 text-[17px] font-bold text-[var(--text)]">精选榜单</h2>
        <button
          type="button"
          aria-label={favorite ? `取消关注${board.name}` : `关注${board.name}到我的频道`}
          aria-pressed={favorite}
          onClick={() => onToggleFavorite(board.key)}
          className={`flex h-10 w-10 items-center justify-center rounded-full active:bg-black/10 dark:active:bg-white/15 ${
            favorite ? "text-amber-500" : "text-[var(--dim)]"
          }`}
        >
          <StarIcon filled={favorite} />
        </button>
        <button
          type="button"
          aria-label={`刷新${board.name}`}
          disabled={refreshingKey === board.key}
          onClick={() => onRefresh(board.key)}
          className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)] active:bg-black/10 disabled:opacity-50 dark:active:bg-white/15"
        >
          <RefreshIcon spinning={refreshingKey === board.key} />
        </button>
      </header>
      <div
        className="no-scrollbar -mx-5 flex gap-5 overflow-x-auto px-5 sm:mx-0 sm:px-0"
        role="group"
        aria-label="精选榜单切换"
      >
        {boards.map((b) => (
          <button
            key={b.key}
            type="button"
            aria-pressed={b.key === board.key}
            aria-label={`${b.name}${b.subtitle}`}
            onClick={() => {
              setActiveKey(b.key);
              setExpanded(false);
            }}
            className={`min-h-10 shrink-0 whitespace-nowrap border-b-2 py-2 text-[15px] active:opacity-70 ${
              b.key === board.key
                ? "border-[var(--accent)] font-bold text-[var(--text)]"
                : "border-transparent text-[var(--dim)]"
            }`}
          >
            {b.name}
          </button>
        ))}
      </div>
      <ol>
        {shown.map((item) => (
          <li
            key={`${item.rank}-${item.title}`}
            className="border-b border-black/[0.05] last:border-b-0 dark:border-white/[0.06]"
          >
            <button
              type="button"
              onClick={() => onSelect(board, item)}
              aria-label={`查看概述：${item.title}`}
              className="flex min-h-12 w-full items-center gap-3 rounded-md px-0.5 py-2.5 text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]"
            >
              <span className={`w-6 shrink-0 text-center text-[17px] font-semibold tabular-nums ${rankClass(item.rank)}`}>
                {item.rank}
              </span>
              <span className="min-w-0 flex-1 text-[15px] font-medium leading-snug text-[var(--text)]">
                {item.title}
              </span>
              <RankDelta item={item} />
              {item.hot && (
                <span className="max-w-28 shrink-0 truncate text-xs tabular-nums text-[var(--dim)]">
                  热度 {item.hot}
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>
      {expanded && fullQuery.isFetching && (
        <div role="status" aria-label={`正在加载${board.name}全部条目`} aria-busy="true">
          <SkeletonRows rows={Math.min(5, Math.max(1, board.totalItems - shown.length))} />
        </div>
      )}
      {board.totalItems > 5 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 min-h-10 w-full py-2 text-sm font-medium text-[var(--dim)] active:opacity-70"
        >
          {expanded
            ? fullQuery.isFetching
              ? "加载中…"
              : "收起"
            : `展开全部 ${board.totalItems} 条`}
        </button>
      )}
      <footer className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
        {board.name}
        {board.subtitle ? ` · ${board.subtitle}` : ""} · {SOURCE_BADGE[board.source].label}
        {stale ? " · 上游已停更" : ""} ·{" "}
        {updatedAt ? `${ageText(updatedAt, now)}更新` : "更新时间未知"}
        {board.status === "error" && (
          <span className="block text-amber-700 dark:text-amber-400">
            {`上次刷新失败，显示缓存${board.lastError ? `（${board.lastError}）` : ""}`}
          </span>
        )}
      </footer>
    </section>
  );
}

function NavIcon({ kind }: { kind: "home" | "boards" | "digest" | "events" | "mine" }) {
  const paths: Record<typeof kind, ReactNode> = {
    home: <path d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z" />,
    boards: (
      <>
        <path d="M8.5 6h12M8.5 12h12M8.5 18h12" />
        <path d="M4 6h.01M4 12h.01M4 18h.01" strokeWidth="3" />
      </>
    ),
    digest: (
      <>
        <path d="M12 3.5 13.8 9l5.7.4-4.4 3.7 1.4 5.6L12 15.4l-4.5 3.3 1.4-5.6L4.5 9.4 10.2 9z" />
      </>
    ),
    events: (
      <>
        <circle cx="12" cy="12" r="3.2" />
        <path d="M20.2 9.5A9 9 0 1 0 21 12" />
        <path d="M21 4.5v5h-5" />
      </>
    ),
    mine: (
      <>
        <circle cx="12" cy="8" r="3.6" />
        <path d="M5 20c1.2-3.2 3.8-4.8 7-4.8s5.8 1.6 7 4.8" />
      </>
    ),
  };
  return (
    <svg
      width="23"
      height="23"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<string>("pinned");
  const [keyword, setKeyword] = useState("");
  const [note, setNote] = useState("");
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ board: Board; item: BoardItem } | null>(
    null,
  );
  const [showTop, setShowTop] = useState(false);
  const prewarmStarted = useRef(false);

  // 长列表滑下去后给一个回到顶部的拇指按钮。
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 1200);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // 按当前频道按需拉取：精选只回 9 张卡、分类只回该类、未接通只回覆盖情况，
  // 每榜先回前 15 条；5 分钟轮询一次（缓存 TTL 也是 5 分钟）。
  const scope =
    view === "pinned"
      ? ("pinned" as const)
      : view === "all"
        ? ("all" as const)
        : view === "mine"
          ? ("mine" as const)
          : view === "missing" || view === "ai-digest" || view === "events"
            ? ("none" as const)
            : ("category" as const);
  const boardsQuery = useQuery({
    queryKey: ["boards", scope, scope === "category" ? view : ""],
    queryFn: () =>
      api.getBoards({ scope, category: scope === "category" ? view : "" }),
    refetchInterval: 300_000,
  });

  const searchQuery = useQuery({
    queryKey: ["search", keyword],
    queryFn: () => api.searchAll({ keyword }),
    enabled: keyword.length > 0,
    staleTime: 60_000,
  });

  const prewarm = () => {
    // 后台预热精选前 10 名的 AI 概述，失败不打扰用户，点开时仍可现生成。
    void api.prewarmSummaries({ maxItems: 8 }).catch(() => undefined);
  };

  useEffect(() => {
    if (boardsQuery.data && !prewarmStarted.current) {
      prewarmStarted.current = true;
      prewarm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardsQuery.data]);

  // 详情深链：#item=<boardKey>&title=<标题>，打开页面时恢复到详情。
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const boardKey = params.get("item");
    const title = params.get("title");
    if (!boardKey || !title) return;
    let cancelled = false;
    void api
      .getBoardItem({ boardKey, title })
      .then((r) => {
        if (!cancelled && r.board && r.item) {
          setSelected({
            board: r.board,
            item: { ...r.item, prevRank: r.item.prevRank ?? null },
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const selectItem = (board: Board, item: BoardItem) => {
    setSelected({ board, item });
    const params = new URLSearchParams({ item: board.key, title: item.title });
    window.history.replaceState(null, "", `#${params.toString()}`);
  };
  const closeDetail = () => {
    setSelected(null);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  };

  const refreshAll = useMutation({
    mutationFn: () => api.refreshBoards({ force: true }),
    onSuccess: (r) => {
      setNote(r.note);
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      prewarm();
    },
    onError: (e) => setNote(`刷新失败：${e instanceof Error ? e.message : "未知错误"}`),
  });

  const refreshOne = useMutation({
    mutationFn: (key: string) => api.refreshBoard({ key }),
    onMutate: (key) => setRefreshingKey(key),
    onSuccess: (r) => {
      setNote(r.note);
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      queryClient.invalidateQueries({ queryKey: ["board"] });
    },
    onError: (e) => setNote(`刷新失败：${e instanceof Error ? e.message : "未知错误"}`),
    onSettled: () => setRefreshingKey(null),
  });

  const toggleFavorite = useMutation({
    mutationFn: (key: string) => api.toggleFavorite({ key }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      queryClient.invalidateQueries({ queryKey: ["mine"] });
    },
    onError: (e) =>
      setNote(`操作失败：${e instanceof Error ? e.message : "未知错误"}`),
  });

  // PWA 安装提示：浏览器给出 beforeinstallprompt 时显示安装按钮。
  const [installPrompt, setInstallPrompt] = useState<{
    prompt: () => Promise<void>;
  } | null>(null);
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const data = boardsQuery.data;
  const prevUnread = useRef<number | null>(null);
  useEffect(() => {
    const unread = data?.unreadAlerts;
    if (unread === undefined) return;
    if (
      prevUnread.current !== null &&
      unread > prevUnread.current &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification("热榜订阅预警", {
          body: `有 ${unread - prevUnread.current} 条新预警，打开「我的」查看`,
        });
      } catch { /* 通知不可用时静默 */ }
    }
    prevUnread.current = unread;
  }, [data?.unreadAlerts]);
  const now = data?.serverNow ?? Date.now();
  const plan = data?.plan ?? [];
  const coverage = data?.coverage;

  const { visible, planCards } = useMemo(() => {
    const all = data?.boards ?? [];
    if (view === "ai-digest" || view === "events")
      return { visible: [] as Board[], planCards: [] as PlanEntry[] };
    if (view === "mine") return { visible: all, planCards: [] as PlanEntry[] };
    if (view === "all") return { visible: all, planCards: [] as PlanEntry[] };
    if (view === "pinned") {
      const pinnedKeys = new Set(all.filter((b) => b.pinned).map((b) => b.key));
      return {
        visible: all.filter((b) => b.pinned),
        planCards: plan.filter(
          (p) => p.status === "pending" && !pinnedKeys.has(p.key) &&
            ["wbHot", "douyinHot", "baiduRD", "zhihuHot", "bili", "hupu", "douban", "36Ke", "itNews"].includes(p.key),
        ),
      };
    }
    if (view === "missing") {
      return { visible: [] as Board[], planCards: plan.filter((p) => p.status !== "live") };
    }
    return {
      visible: all,
      planCards: plan.filter((p) => p.category === view && p.status !== "live"),
    };
  }, [data, plan, view]);

  const matchCount = keyword
    ? (searchQuery.data?.items.length ?? 0) +
      (searchQuery.data?.summaries.length ?? 0) +
      (searchQuery.data?.digests.length ?? 0) +
      (searchQuery.data?.history.length ?? 0)
    : 0;

  const tabs: { id: string; label: string }[] = [
    { id: "pinned", label: "首页" },
    { id: "ai-digest", label: "AI大事" },
    { id: "events", label: "全网事件" },
    ...CATEGORIES.map((c) => ({ id: c, label: c })),
    { id: "all", label: "全部榜单" },
    {
      id: "missing",
      label: coverage ? `未接通 ${coverage.external + coverage.pending}` : "未接通",
    },
  ];

  const bottomNav: {
    id: string;
    label: string;
    icon: "home" | "boards" | "digest" | "events" | "mine";
    active: boolean;
  }[] = [
    { id: "pinned", label: "首页", icon: "home", active: view === "pinned" },
    {
      id: "all",
      label: "榜单",
      icon: "boards",
      active: view === "all" || view === "missing" || CATEGORIES.includes(view),
    },
    { id: "ai-digest", label: "大事", icon: "digest", active: view === "ai-digest" },
    { id: "events", label: "事件", icon: "events", active: view === "events" },
    { id: "mine", label: "我的", icon: "mine", active: view === "mine" },
  ];
  const goView = (id: string) => {
    setView(id);
    setKeyword("");
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-6xl px-4 pb-32 sm:px-5">
        {/* 顶部：ZhiRe logo（橙红火焰 + 三根橙红柱子，透明无底版）在
            搜索框左侧、右边紧贴英文品牌名 ZhiRe（不要中文），Logo 加名字
            组成完整品牌，直接融进顶部底色。浅灰圆角搜索条 + 右侧刷新
            图标，下方单行横滑文字分类。 */}
        <div className="sticky top-0 z-40 -mx-4 bg-[var(--bg)]/95 px-4 pt-3 backdrop-blur sm:-mx-5 sm:px-5">
          <div className="flex items-center gap-2">
            <div className="flex shrink-0 items-center gap-1.5">
              <img
                src={ZHI_RE_LOGO_SRC}
                alt=""
                width={44}
                height={44}
                className="h-11 w-11 shrink-0 object-contain p-1"
              />
              {/* 斜体衬线写法（第 2 种）：轻体斜体衬线、字距宽，透明底
                  墨迹图紧贴 Logo 右边；字高约 Logo 的四成、不抢搜索框，
                  深色模式反白。 */}
              <img
                src={ZHI_RE_SERIF_SRC}
                alt="ZhiRe"
                width={880}
                height={256}
                className="h-[18px] w-auto shrink-0 object-contain dark:invert sm:h-5"
              />
            </div>
            <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-black/[0.045] px-3.5 dark:bg-white/[0.08] sm:max-w-md">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-[var(--dim)]" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.8-3.8" />
              </svg>
              <input
                {...FIELDS.searchAll.keyword}
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                aria-label="搜索热榜、事件、关键词"
                placeholder="搜索热榜、事件"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value.trim())}
                className="min-h-11 min-w-0 flex-1 bg-transparent py-2.5 text-base text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
              />
              {keyword && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setKeyword("")}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] active:bg-black/10 dark:active:bg-white/15"
                >
                  ✕
                </button>
              )}
            </label>
            <button
              type="button"
              aria-label="全部刷新"
              title="全部刷新"
              onClick={() => refreshAll.mutate()}
              disabled={refreshAll.isPending}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text)] active:bg-black/[0.06] disabled:opacity-50 dark:active:bg-white/10"
            >
              <RefreshIcon spinning={refreshAll.isPending} />
            </button>
            {installPrompt && (
              <button
                type="button"
                aria-label="安装到主屏幕"
                onClick={() => {
                  void installPrompt.prompt();
                  setInstallPrompt(null);
                }}
                className="min-h-11 shrink-0 rounded-full px-3 py-2.5 text-sm font-medium text-[var(--text)] active:opacity-70"
              >
                安装
              </button>
            )}
          </div>

          <div
            className="no-scrollbar -mx-4 mt-1 flex gap-6 overflow-x-auto border-b border-black/[0.05] px-4 dark:border-white/[0.07] sm:mx-0 sm:px-0"
            role="group"
            aria-label="榜单分类"
          >
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={view === tab.id && !keyword}
                onClick={() => goView(tab.id)}
                className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 py-2.5 text-[15px] active:opacity-70 ${
                  view === tab.id && !keyword
                    ? "border-[var(--accent)] font-bold text-[var(--text)]"
                    : "border-transparent text-[var(--dim)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {(note || (keyword && !searchQuery.isPending)) && (
          <p className="mt-3 text-[13px] leading-relaxed text-[var(--dim)]" role="status">
            {keyword && !searchQuery.isPending && `“${keyword}”命中 ${matchCount} 条（榜单/概述/AI 大事/历史记录）`}
            {note}
          </p>
        )}

        {keyword ? (
          <SearchResults
            keyword={keyword}
            data={searchQuery.data}
            pending={searchQuery.isPending}
            onSelect={selectItem}
          />
        ) : view === "ai-digest" ? (
          <DigestSection onSelect={selectItem} />
        ) : view === "events" ? (
          <EventSection onSelect={selectItem} />
        ) : view === "mine" ? (
          <>
            <MineSection
              onSelect={selectItem}
              onRefreshBoard={(key) => refreshOne.mutate(key)}
            />
            {boardsQuery.isPending ? (
              <BoardGridSkeleton cards={3} />
            ) : visible.length === 0 ? (
              <p className="mt-4 rounded-[20px] bg-[var(--surface)] p-5 text-[15px] text-[var(--text)]">
                还没有关注的榜单。在上方按分类点选，或在任意榜单卡片上点星标，关注后会显示在这里。
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {visible.map((board) => (
                  <BoardCard
                    key={board.key}
                    board={board}
                    now={now}
                    onRefresh={(key) => refreshOne.mutate(key)}
                    refreshing={refreshingKey === board.key}
                    onSelect={selectItem}
                    favorite={(data?.favoriteKeys ?? []).includes(board.key)}
                    onToggleFavorite={(key) => toggleFavorite.mutate(key)}
                  />
                ))}
              </div>
            )}
          </>
        ) : view === "pinned" && !boardsQuery.isError ? (
          <div className="mx-auto mt-4 flex w-full max-w-3xl flex-col gap-4">
            <HomeDigestCard onOpen={() => goView("ai-digest")} />
            {boardsQuery.isPending ? (
              <FeaturedBoardsSkeleton />
            ) : visible.length > 0 ? (
              <FeaturedBoards
                boards={visible}
                now={now}
                onRefresh={(key) => refreshOne.mutate(key)}
                refreshingKey={refreshingKey}
                onSelect={selectItem}
                favoriteKeys={data?.favoriteKeys ?? []}
                onToggleFavorite={(key) => toggleFavorite.mutate(key)}
              />
            ) : (
              <p className="rounded-[20px] bg-[var(--surface)] p-5 text-[15px] text-[var(--text)]">
                还没有榜单数据，点右上角刷新图标拉取。
              </p>
            )}
            {planCards.map((entry) => (
              <PlanCard
                key={`${entry.category}-${entry.key}`}
                entry={entry}
                onRefresh={(key) => refreshOne.mutate(key)}
                refreshing={refreshingKey === entry.key}
              />
            ))}
          </div>
        ) : boardsQuery.isError ? (
          <p className="mt-6 rounded-[20px] bg-[var(--surface)] p-5 text-[15px] text-[var(--text)]">
            读取热榜失败，点右上角刷新图标重试。
          </p>
        ) : boardsQuery.isPending ? (
          <BoardGridSkeleton />
        ) : visible.length === 0 && planCards.length === 0 ? (
          <p className="mt-6 rounded-[20px] bg-[var(--surface)] p-5 text-[15px] text-[var(--text)]">
            还没有榜单数据，点右上角刷新图标拉取。
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((board) => (
              <BoardCard
                key={board.key}
                board={board}
                now={now}
                onRefresh={(key) => refreshOne.mutate(key)}
                refreshing={refreshingKey === board.key}
                onSelect={selectItem}
                favorite={(data?.favoriteKeys ?? []).includes(board.key)}
                onToggleFavorite={(key) => toggleFavorite.mutate(key)}
              />
            ))}
            {planCards.map((entry) => (
              <PlanCard
                key={`${entry.category}-${entry.key}`}
                entry={entry}
                onRefresh={(key) => refreshOne.mutate(key)}
                refreshing={refreshingKey === entry.key}
              />
            ))}
          </div>
        )}

        <p className="mt-8 text-xs leading-relaxed text-[var(--dim)]">
          {coverage &&
            `已接通 ${coverage.live}/${coverage.total}` +
              (coverage.pending > 0 ? ` · 待数据 ${coverage.pending}` : "") +
              ` · 外链占位 ${coverage.external} · `}
          {data && data.fetchedAt
            ? `缓存 ${clockText(data.fetchedAt)} 更新（${ageText(data.fetchedAt, now)}）`
            : "暂无缓存，点右上角刷新图标拉取"}
          {" · 分级定时刷新（综合 10 分钟 / 科技财经 30 分钟 / AI 天榜周榜按日周）"}
        </p>
        <details className="mt-2">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-[var(--dim)]">
            取数通道与口径说明
          </summary>
          <p className="text-xs leading-relaxed text-[var(--dim)]">
          取数通道都标在卡片上：vvhan 还在更新的源用 vvhan，停更的自动切自建直连；AI/科技优先官方免费源（GitHub、Hugging
          Face、arXiv、Hacker News、官方 RSS）；财联社、雪球、懂球帝直连被风控，走 NewsNow
          公共实例中转；贴吧、豆瓣讨论精选走 DailyHotApi 公共实例中转，36氪走官方接口直连、中转只作兜底。每张卡页脚标了更新节奏和右侧数字口径，停更判定按各源节奏（日更/周更等低频源不会被误报）。口径说明：豆瓣是「讨论精选」不是小组热议，雪球是「热门股票」不是热帖，Google
          Trends 官方 RSS 无大陆地区、用的是台湾每日热搜，抖音走官方热点榜接口（搜索页视频卡的热度是另一套口径，数值对不上），Papers
          With Code 原站已下线、接的是复活版 paperswithcode.co 的公开 API，按论文官方仓库 24
          小时 GitHub 星标增量排名，微博文娱榜是热搜榜里筛出的文娱类条目，X 全球趋势走 trends24
          免费中转（官方接口付费）。小红书、微信搜一搜、淘宝、京东、Reddit、YouTube
          这 6 个入口没有可靠的免费路由（需登录、只有付费接口或已下线），在「未接通」里逐个写了原因并保留外链。点条目先看 AI
          概述详情（发生了什么、为什么火、各方说法），精选榜前 10 名的概述会提前预热，再决定是否跳回原站阅读。「全网事件」把同一件事在多个榜单上的条目按标题聚合；条目旁的 ↑↓
          是与上一轮刷新对比的排名变化，详情页有近 30 天排名与热度曲线（每次刷新存前 50
          名快照保留 30 天并建历史索引，搜索可查关键词首次上榜与出现次数）。「我的」可关注榜单组个人频道、按关键词/行业/公司/人物订阅预警（名次/跃升/多平台共振触发、夜间静默、webhook 与 PWA 站外推送），并有源健康面板可单源下线恢复。事件卡与 AI 大事可生成分享卡片图片。
          </p>
        </details>
      </main>
      {showTop && !selected && (
        <button
          type="button"
          aria-label="回到顶部"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="fixed right-4 bottom-safe-offset-24 z-40 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg)] shadow-lg active:opacity-80"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 19V5" />
            <path d="m5 12 7-7 7 7" />
          </svg>
        </button>
      )}
      {!selected && (
        <nav
          aria-label="底部导航"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-black/[0.05] bg-[var(--surface)]/95 backdrop-blur dark:border-white/[0.07]"
        >
          <div className="mx-auto flex max-w-xl items-stretch px-2 pb-safe">
            {bottomNav.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-current={item.active && !keyword ? "page" : undefined}
                onClick={() => goView(item.id)}
                className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] active:opacity-70 ${
                  item.active && !keyword
                    ? "font-bold text-[var(--text)]"
                    : "text-[#a7adb6] dark:text-[#6b7280]"
                }`}
              >
                <NavIcon kind={item.icon} />
                {item.label}
                {item.id === "mine" && data && data.unreadAlerts > 0 && (
                  <span className="absolute right-[calc(50%-20px)] top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-bold text-white">
                    {data.unreadAlerts}
                  </span>
                )}
              </button>
            ))}
          </div>
        </nav>
      )}
      {selected && (
        <ItemDetail
          board={selected.board}
          item={selected.item}
          onClose={closeDetail}
        />
      )}
    </div>
  );
}
