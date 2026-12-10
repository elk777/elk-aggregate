// Typed RPC client. Types come straight from `server/src/actions.ts` — no
// codegen. `createActionClient` returns a proxy that POSTs `{action, args}`
// to the actions endpoint and returns the typed response.
//
// 后端地址（域名）走环境变量，不写死在代码里，两种运行形态：
// 1. Muse 内：什么都不配，默认同源 `./actions`（原有行为不变）。
// 2. Next.js 全栈版（自有服务器 Web+H5）：服务端按环境变量
//    PUBLIC_API_BASE_URL 在页面里注入 window.__HOTLIST_API_BASE__
//    （app/layout.tsx），改域名只改 .env 重启，不用重新构建。
//    不填则前端走同源 ./actions，页面与接口同域名时推荐不填。
//
// `import type { Actions }` is type-only by design: the client bundle never
// pulls in any server runtime (bun:sqlite, file APIs, etc.). With
// `verbatimModuleSyntax: true`, dropping `type` is a compile error.

import type { Actions } from "../../server/src/actions";
import { createActionClient } from "@hatch/space-sdk/client";

interface RuntimeConfig {
  __HOTLIST_API_BASE__?: string;
  __HOTLIST_STANDALONE__?: boolean;
}

const runtime = globalThis as RuntimeConfig;
const runtimeBase = (runtime.__HOTLIST_API_BASE__ ?? "").trim();
const buildBase =
  typeof __API_BASE_URL__ !== "undefined" ? __API_BASE_URL__.trim() : "";

/** 后端域名（不带末尾斜杠）；空字符串表示同源 `./actions`。 */
export const API_BASE_URL = (runtimeBase || buildBase).replace(/\/+$/, "");

/** 是否 Next.js 独立部署形态（Muse 内为 false，界面不显示服务器设置）。 */
export const IS_STANDALONE =
  runtime.__HOTLIST_STANDALONE__ === true ||
  typeof __API_BASE_URL__ !== "undefined";

const OWNER_TOKEN_KEY = "hotlist-owner-token";

/** 独立部署的站主令牌：存在本机浏览器里，请求时带 x-owner-token 头。 */
export function getOwnerToken(): string {
  try {
    return globalThis.localStorage?.getItem(OWNER_TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setOwnerToken(token: string): void {
  try {
    if (token.trim()) {
      globalThis.localStorage?.setItem(OWNER_TOKEN_KEY, token.trim());
    } else {
      globalThis.localStorage?.removeItem(OWNER_TOKEN_KEY);
    }
  } catch {
    // 本机存储不可用时静默：请求会以访客身份发出，站主操作会被后端拒绝。
  }
}

const fetchWithOwnerToken = ((
  input: RequestInfo | URL,
  init?: RequestInit,
) => {
  const token = getOwnerToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set("x-owner-token", token);
  return fetch(input, { ...init, headers });
}) as typeof fetch;

export const api = createActionClient<typeof Actions>({
  ...(API_BASE_URL ? { endpoint: `${API_BASE_URL}/actions` } : {}),
  fetch: fetchWithOwnerToken,
});

// Re-exported for convenience so client code can do
//
//     import { api, type ApiResponse } from "./api";
//     type Article = ApiResponse<typeof api, "listArticles">["articles"][number];
//
// They are also available directly from "@hatch/space-sdk/client".
export type { ApiRequest, ApiResponse } from "@hatch/space-sdk/client";
