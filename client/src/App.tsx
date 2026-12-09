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

function BoardCard({
  board,
  now,
  onRefresh,
  refreshing,
  onSelect,
}: {
  board: Board;
  now: number;
  onRefresh: (key: string) => void;
  refreshing: boolean;
  onSelect: (board: Board, item: BoardItem) => void;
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
                            stubBoard(hit.boardKey, hit.boardName, hit.subtitle, hit.source, hit.updateTime, hit.item),
                            hit.item,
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
                    const item = { rank: 0, title: hit.title, hot: "", url: hit.url };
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
        : view === "missing" || view === "ai-digest"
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
          setSelected({ board: r.board, item: r.item });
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

  const data = boardsQuery.data;
  const now = data?.serverNow ?? Date.now();
  const plan = data?.plan ?? [];
  const coverage = data?.coverage;

  const { visible, planCards } = useMemo(() => {
    const all = data?.boards ?? [];
    if (view === "ai-digest") return { visible: [] as Board[], planCards: [] as PlanEntry[] };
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
    { id: "ai-digest", label: "AI 大事" },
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
          概述详情（发生了什么、为什么火、各方说法），精选榜前 10 名的概述会提前预热，再决定是否跳回原站阅读。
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
