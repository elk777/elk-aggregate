import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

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
    className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  },
  official: {
    label: "官方源",
    className: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  },
  dailyhot: {
    label: "DailyHotApi",
    className: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  },
  newsnow: {
    label: "NewsNow",
    className: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300",
  },
  vvhan: {
    label: "vvhan",
    className: "bg-black/[0.05] text-[var(--dim)] dark:bg-white/10",
  },
  trends24: {
    label: "trends24 中转",
    className: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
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
  if (rank === 1) return "bg-[#e63b2e] text-white";
  if (rank === 2) return "bg-[#f2762e] text-white";
  if (rank === 3) return "bg-[#e8a13a] text-white";
  return "bg-[#e8eaef] text-[#5b6270] dark:bg-[#2a2c33] dark:text-[#9aa1af]";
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
    <section className="flex flex-col rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4">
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
              className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-0.5 py-2 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold tabular-nums ${rankClass(item.rank)}`}
              >
                {item.rank}
              </span>
              <span className="min-w-0 flex-1 text-[15px] leading-snug text-[var(--text)]">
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

      {board.totalItems > PREVIEW_COUNT && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 min-h-10 w-full rounded-lg bg-black/[0.03] py-2 text-sm font-medium text-[var(--accent)] active:bg-black/[0.06] dark:bg-white/[0.06] dark:active:bg-white/10"
        >
          {expanded
            ? "收起"
            : fullQuery.isFetching
              ? "加载中…"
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
    <section className="flex flex-col rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4">
      <header className="mb-2 flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2 className="text-[17px] font-bold leading-snug text-[var(--text)] sm:text-lg">
            {entry.name}
          </h2>
          <span className="text-[13px] text-[var(--dim)]">{entry.subtitle}</span>
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            {external ? "外链占位" : "暂无数据"}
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

// 近 7 天趋势：排名曲线（1 名在顶部）与热度曲线，数据来自每次刷新
// 存的前 20 名快照；记录不足时如实显示积累状态。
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
    <section className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-5">
      <header className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-lg font-bold text-[var(--text)]">近 7 天趋势</h2>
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
        <p className="mt-3 text-sm text-[var(--dim)]" role="status">
          正在读取趋势记录…
        </p>
      ) : points.length < 2 ? (
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
          趋势记录积累中：每次刷新会存一份前 20 名快照，这条目前记录了{" "}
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
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm font-bold tabular-nums ${rankClass(item.rank)}`}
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

        <section className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-5">
          <header className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-lg font-bold text-[var(--text)]">AI 概述</h2>
            {summary && (
              <span className="text-xs text-[var(--dim)]">
                {clockText(summary.generatedAt)} 整理
              </span>
            )}
          </header>

          {busy && !summary ? (
            <p className="mt-4 flex items-center gap-2 text-[15px] leading-relaxed text-[var(--dim)]" role="status">
              <RefreshIcon spinning />
              正在整理描述…
            </p>
          ) : summary ? (
            <div className="mt-3">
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
              <h3 className="text-sm font-bold text-[var(--dim)]">生成时参考的搜索结果</h3>
              <ul className="mt-1.5 space-y-1">
                {summary.sources.map((source) => (
                  <li key={source.url}>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm leading-relaxed text-[var(--accent)] underline-offset-2 hover:underline"
                    >
                      {source.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <TrendSection boardKey={board.key} title={item.title} />

        {regenError && (
          <p className="mt-3 text-sm text-amber-700 dark:text-amber-400" role="status">
            {regenError}
          </p>
        )}
        <p className="mt-4 text-xs leading-relaxed text-[var(--dim)]">
          概述根据标题和公开搜索摘要整理，可能有误或滞后，重要信息以原站原文为准。同一条概述缓存
          24 小时，点「重新生成」才会重新整理。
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

function DigestSection() {
  const queryClient = useQueryClient();
  const [genNote, setGenNote] = useState("");
  const digests = useQuery({
    queryKey: ["digests"],
    queryFn: () => api.listDigests({ limit: 20 }),
  });
  const generate = useMutation({
    mutationFn: (kind: "daily" | "weekly" | "health") => api.generateDigest({ kind }),
    onSuccess: (r) => {
      setGenNote(r.note);
      queryClient.invalidateQueries({ queryKey: ["digests"] });
    },
    onError: (e) =>
      setGenNote(`生成失败：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteDigest({ id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["digests"] }),
  });
  const list = digests.data?.digests ?? [];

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
          生成今日 AI 大事
        </button>
        <button
          type="button"
          disabled={generate.isPending}
          onClick={() => generate.mutate("weekly")}
          className="min-h-10 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] active:bg-black/[0.06] disabled:opacity-60 dark:active:bg-white/10"
        >
          生成本周 AI 大事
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
      {list.length === 0 ? (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          还没有 AI 大事。点上面的「生成今日 AI 大事」可立即生成一条，之后每天早上自动更新。
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {list.map((d) => (
            <article
              key={d.id}
              className="rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4"
            >
              <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="rounded bg-[var(--accent)]/10 px-1.5 py-0.5 text-xs font-medium text-[var(--accent)]">
                  {KIND_LABEL[d.kind]}
                </span>
                <h3 className="min-w-0 flex-1 font-bold text-[var(--text)]">{d.title}</h3>
                <span className="shrink-0 text-xs text-[var(--dim)]">
                  {clockText(d.createdAt)}
                </span>
                <button
                  type="button"
                  aria-label={`删除这条：${d.title}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(d.id)}
                  className="-my-1 shrink-0 px-2 py-1 text-sm text-[var(--dim)] hover:text-[var(--accent)] disabled:opacity-50"
                >
                  删除
                </button>
              </header>
              <div className="mt-2 flex flex-col gap-2 text-[15px] leading-7 text-[var(--text)]">
                {d.body.split(/\n+/).map((para, i) => (
                  <p key={i}>{para}</p>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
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
    cadence: "", hotLabel: "", staleAfterMs: 0, totalItems: 1, items: [item],
  };
}

// 跨平台事件聚合：同一件事在多个榜单上的条目合成一张卡。
function EventSection({
  onSelect,
}: {
  onSelect: (board: Board, item: BoardItem) => void;
}) {
  const events = useQuery({
    queryKey: ["events"],
    queryFn: () => api.getEvents({}),
    staleTime: 5 * 60 * 1000,
  });
  const list = events.data?.events ?? [];
  return (
    <section className="mt-4">
      <h2 className="text-xl font-bold text-[var(--text)]">全网事件</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        同一件事在多个榜单同时上榜时合成一张卡，按覆盖榜单数和名次排序；点任意一条看概述。
      </p>
      {events.isPending ? (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]" role="status">
          正在聚合各榜单事件…
        </p>
      ) : list.length === 0 ? (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]">
          当前各榜单之间没有明显重合的事件，刷新榜单后再看。
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2">
          {list.map((event: EventCard) => (
            <article
              key={`${event.title}-${event.items[0]?.boardKey}`}
              className="rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4"
            >
              <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <h3 className="min-w-0 flex-1 text-[16px] font-bold leading-snug text-[var(--text)]">
                  {event.title}
                </h3>
                <span className="shrink-0 rounded bg-[var(--accent)]/10 px-1.5 py-0.5 text-xs font-medium text-[var(--accent)]">
                  {event.boardCount} 个榜单在榜
                </span>
                <span className="shrink-0 text-xs text-[var(--dim)]">
                  最高第 {event.bestRank} 名
                </span>
              </header>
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
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-0.5 py-2 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                    >
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold tabular-nums ${rankClass(item.rank)}`}>
                        {item.rank}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] leading-snug text-[var(--text)]">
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

// 「我的」：个人频道管理、关键词订阅预警与预警列表。
function MineSection({
  onSelect,
}: {
  onSelect: (board: Board, item: BoardItem) => void;
}) {
  const queryClient = useQueryClient();
  const [keyword, setKeyword] = useState("");
  const [keywordError, setKeywordError] = useState("");
  const [boardKey, setBoardKey] = useState("");
  const [maxRank, setMaxRank] = useState(10);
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
      api.createSubscription({ keyword: keyword.trim(), boardKey, maxRank }),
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
          <p className="mt-3 text-sm text-[var(--dim)]" role="status">正在读取…</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1">
            {[...optionsByCategory.entries()].map(([category, options]) => (
              <details key={category} className="rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-1 shadow-[0_1px_2px_rgba(16,18,29,0.06)]">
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

      <div className="rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4">
        <h2 className="text-lg font-bold text-[var(--text)]">订阅预警</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          关键词出现在榜单标题里且名次够靠前时，刷新后在这里生成预警；同一条每天只报一次。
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
        {(data?.subscriptions.length ?? 0) > 0 && (
          <ul className="mt-3 flex flex-col">
            {data?.subscriptions.map((sub) => (
              <li
                key={sub.id}
                className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b border-black/[0.04] py-2 last:border-b-0 dark:border-white/[0.06]"
              >
                <span className="font-bold text-[var(--text)]">{sub.keyword}</span>
                <span className="text-sm text-[var(--dim)]">
                  {sub.boardName} · 前 {sub.maxRank} 名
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

      <div className="rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4">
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
        {(data?.alerts.length ?? 0) === 0 ? (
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
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-0.5 py-2 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                >
                  {!alert.read && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" aria-label="未读" />
                  )}
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold tabular-nums ${rankClass(alert.rank)}`}>
                    {alert.rank}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-snug text-[var(--text)]">
                      {alert.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-[var(--dim)]">
                      「{alert.keyword}」· {alert.boardName} · {clockText(alert.createdAt)}
                    </span>
                  </span>
                  <span aria-hidden="true" className="hidden shrink-0 text-[var(--dim)] sm:inline">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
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
      <p className="mt-6 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]" role="status">
        正在搜全部榜单、AI 概述和 AI 大事…
      </p>
    );
  }
  const items = data?.items ?? [];
  const summaries = data?.summaries ?? [];
  const digests = data?.digests ?? [];
  if (items.length === 0 && summaries.length === 0 && digests.length === 0) {
    return (
      <p className="mt-6 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]">
        没有找到包含“{keyword}”的榜单条目、AI 概述或 AI 大事。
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
                className="rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-[0_1px_2px_rgba(16,18,29,0.06)] sm:p-4"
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
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-0.5 py-2 text-left active:bg-black/[0.05] dark:active:bg-white/[0.08] sm:hover:bg-black/[0.04] sm:dark:hover:bg-white/[0.06]"
                      >
                        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold tabular-nums ${rankClass(hit.item.rank)}`}>
                          {hit.item.rank}
                        </span>
                        <span className="min-w-0 flex-1 text-[15px] leading-snug text-[var(--text)]">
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
        <section className="rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-[0_1px_2px_rgba(16,18,29,0.06)]">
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
      {digests.length > 0 && (
        <section className="rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-[0_1px_2px_rgba(16,18,29,0.06)]">
          <h2 className="text-lg font-bold text-[var(--text)]">AI 大事里提到</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {digests.map((hit) => (
              <li key={hit.id}>
                <span className="rounded bg-[var(--accent)]/10 px-1.5 py-0.5 text-xs font-medium text-[var(--accent)]">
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
      (searchQuery.data?.digests.length ?? 0)
    : 0;

  const tabs: { id: string; label: string }[] = [
    { id: "pinned", label: "精选 9 源" },
    { id: "events", label: "全网事件" },
    { id: "ai-digest", label: "AI 大事" },
    {
      id: "mine",
      label:
        data && data.unreadAlerts > 0 ? `我的 · ${data.unreadAlerts} 预警` : "我的",
    },
    { id: "all", label: "全部榜单" },
    ...CATEGORIES.map((c) => ({ id: c, label: c })),
    {
      id: "missing",
      label: coverage ? `未接通 ${coverage.external + coverage.pending}` : "未接通",
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-6xl px-3 pb-14 sm:px-4">
        {/* 吸顶操作区：搜索、全部刷新、分类在手机上滑动列表时始终够得着；
            分类单行横向滑动，不再折成三行把榜单推到首屏外。 */}
        <div className="sticky top-0 z-40 -mx-3 border-b border-black/[0.04] bg-[var(--bg)]/95 px-3 pb-2 pt-3 backdrop-blur dark:border-white/[0.06] sm:-mx-4 sm:px-4">
          <div className="flex items-center gap-2">
            <input
              {...FIELDS.searchAll.keyword}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              aria-label="搜索热榜标题、AI 概述和 AI 大事"
              placeholder="搜榜单、概述、AI 大事"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value.trim())}
              className="min-h-11 min-w-0 flex-1 rounded-full bg-[var(--surface)] px-4 py-2.5 text-base text-[var(--text)] outline-none placeholder:text-[var(--dim)] sm:max-w-72"
            />
            <button
              type="button"
              aria-label="全部刷新"
              onClick={() => refreshAll.mutate()}
              disabled={refreshAll.isPending}
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)] active:opacity-85 disabled:opacity-60 sm:px-5"
            >
              <RefreshIcon spinning={refreshAll.isPending} />
              {refreshAll.isPending ? (
                "刷新中…"
              ) : (
                <>
                  <span className="hidden min-[420px]:inline">全部</span>刷新
                </>
              )}
            </button>
            {installPrompt && (
              <button
                type="button"
                aria-label="安装到主屏幕"
                onClick={() => {
                  void installPrompt.prompt();
                  setInstallPrompt(null);
                }}
                className="min-h-11 shrink-0 rounded-full bg-[var(--surface)] px-4 py-2.5 font-medium text-[var(--text)] active:opacity-80"
              >
                安装
              </button>
            )}
          </div>

          <div
            className="no-scrollbar -mx-3 mt-2 flex gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
            role="group"
            aria-label="榜单分类"
          >
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={view === tab.id && !keyword}
                onClick={() => {
                  setView(tab.id);
                  setKeyword("");
                  window.scrollTo({ top: 0 });
                }}
                className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium active:opacity-75 ${
                  view === tab.id && !keyword
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "bg-[var(--surface)] text-[var(--dim)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--dim)]" role="status">
          {coverage &&
            `已接通 ${coverage.live}/${coverage.total}` +
              (coverage.pending > 0 ? ` · 待数据 ${coverage.pending}` : "") +
              ` · 外链占位 ${coverage.external}。`}
          {boardsQuery.isPending
            ? "正在拉取热榜…"
            : data && data.fetchedAt
              ? `缓存 ${clockText(data.fetchedAt)} 更新（${ageText(data.fetchedAt, now)}）`
              : "暂无缓存，点全部刷新拉取"}
          <span className="hidden sm:inline"> · 每 15 分钟定时刷新</span>
          {keyword && !searchQuery.isPending && ` · “${keyword}”命中 ${matchCount} 条（榜单/概述/AI 大事）`}
          {note && <span className="block text-[var(--text)] sm:inline"> {note}</span>}
        </p>

        {keyword ? (
          <SearchResults
            keyword={keyword}
            data={searchQuery.data}
            pending={searchQuery.isPending}
            onSelect={selectItem}
          />
        ) : view === "ai-digest" ? (
          <DigestSection />
        ) : view === "events" ? (
          <EventSection onSelect={selectItem} />
        ) : view === "mine" ? (
          <>
            <MineSection onSelect={selectItem} />
            {visible.length === 0 ? (
              <p className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]">
                还没有关注的榜单。在上方按分类点选，或在任意榜单卡片上点星标，关注后会显示在这里。
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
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
        ) : boardsQuery.isError ? (
          <p className="mt-6 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]">
            读取热榜失败，点上面的「全部刷新」重试。
          </p>
        ) : visible.length === 0 && planCards.length === 0 && !boardsQuery.isPending ? (
          <p className="mt-6 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-[15px] text-[var(--text)]">
            还没有榜单数据，点「全部刷新」拉取。
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:mt-4 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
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

        <details className="mt-8">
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
          是与上一轮刷新对比的排名变化，详情页有近 7 天排名与热度曲线（每次刷新存前 20
          名快照，历史从功能上线后积累）。「我的」可关注榜单组个人频道、按关键词订阅预警，命中后在站内生成预警。
          </p>
        </details>
      </main>
      {showTop && !selected && (
        <button
          type="button"
          aria-label="回到顶部"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="fixed right-4 bottom-safe-offset-4 z-40 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg)] shadow-lg active:opacity-80"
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
