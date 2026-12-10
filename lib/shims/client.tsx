// Next.js 全栈版替代 @hatch/space-sdk/client 的前端垫片。
// client/src 只用了 createActionClient / spaceQueryClient /
// SafeAreaTopScrim 三个运行时导出。协议与 Muse 内一致：
// POST {action, args} 到同源 /actions 路由（app/actions/route.ts），
// 响应 {data} 或 {error}。
import { QueryClient } from "@tanstack/react-query";
import type { z } from "zod";

export const spaceQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Muse 内这是顶部安全区遮罩；Next.js Web/H5 版状态栏由系统/PWA 处理，
// 页面本身已有 safe-area 内边距，这里不渲染任何东西。
export function SafeAreaTopScrim(_props: { backgroundColor?: string }) {
  return null;
}

interface ActionDefLike {
  request: z.ZodType;
  response: z.ZodType;
}

export type ActionClient<T> = {
  [K in keyof T]: T[K] extends ActionDefLike
    ? (args: z.input<T[K]["request"]>) => Promise<z.output<T[K]["response"]>>
    : never;
};

export type ApiResponse<T, K extends keyof T> =
  T[K] extends (...args: never[]) => Promise<infer R> ? R : never;

export type ApiRequest<T, K extends keyof T> =
  T[K] extends (args: infer A) => Promise<unknown> ? A : never;

interface ClientOptions {
  endpoint?: string;
  fetch?: typeof globalThis.fetch;
}

export function createActionClient<T>(options: ClientOptions = {}): ActionClient<T> {
  const endpoint = options.endpoint ?? "./actions";
  const fetchImpl = options.fetch ?? globalThis.fetch;
  return new Proxy(
    {},
    {
      get(_target, name) {
        if (typeof name !== "string") return undefined;
        if (name === "then" || name === "catch" || name === "finally") {
          return undefined;
        }
        return async (args: unknown) => {
          const response = await fetchImpl(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: name, args: args ?? {} }),
          });
          const body = (await response.json().catch(() => null)) as {
            data?: unknown;
            error?: unknown;
          } | null;
          if (!response.ok || (body && body.error)) {
            const message =
              body && typeof body.error === "string"
                ? body.error
                : `请求失败（HTTP ${response.status}），请稍后重试`;
            throw new Error(message);
          }
          return body?.data;
        };
      },
    },
  ) as ActionClient<T>;
}
