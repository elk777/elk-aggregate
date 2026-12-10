// Next.js Route Handler：前端全部数据接口，POST {action, args}。
// 动作实现在 server/src/actions.ts（榜单刷新/AI 概述/事件/订阅等），
// 这里只做限流、站主校验与分发，和页面同属一个 Next.js 工程部署。
import {
  callAction,
  hasAction,
  isOwnerRequest,
  rateLimited,
} from "../../lib/hotlist-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 全量刷新/AI 概述可能跑几十秒，自托管 Node 服务不受此值限制，
// 写明上限避免平台默认超时截断。
export const maxDuration = 300;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request): Promise<Response> {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  if (rateLimited(ip)) {
    return json({ error: "请求太频繁，请稍后再试" }, 429);
  }
  let payload: { action?: unknown; args?: unknown };
  try {
    const text = await req.text();
    if (text.length > 1_000_000) {
      return json({ error: "请求体过大" }, 413);
    }
    payload = JSON.parse(text) as typeof payload;
  } catch {
    return json({ error: "请求不是合法 JSON" }, 400);
  }
  if (typeof payload.action !== "string" || !hasAction(payload.action)) {
    return json({ error: "未知接口" }, 404);
  }
  try {
    const data = await callAction(
      payload.action,
      payload.args ?? {},
      isOwnerRequest(req),
    );
    return json({ data });
  } catch (e) {
    const message = e instanceof Error ? e.message : "服务器内部错误";
    const isValidation = /invalid|expected|required/i.test(message);
    return json(
      { error: isValidation ? `参数不正确：${message.slice(0, 300)}` : message },
      isValidation ? 400 : 500,
    );
  }
}
