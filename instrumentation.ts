// Next.js 服务启动时拉起进程内定时任务：5 分钟分级到期刷新、
// 15 分钟 AI 概述预热、每日/每周 AI 大事与源巡检（上海时间）。
// ENABLE_SCHEDULER=false 可关闭（例如只跑页面调试时）。
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startScheduler } = await import("./lib/hotlist-runtime");
  startScheduler();
}
