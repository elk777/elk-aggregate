// Next.js 全栈版替代 @hatch/space-sdk 的服务端垫片。
//
// server/src/actions.ts 与 privileged.ts 用了 SDK 的 defineAction /
// definePrivilegedContracts / definePrivilegedHandlers / z 与 Ctx、
// ActionsModule 类型。这里按同样的形状实现（类型只覆盖本项目实际
// 用到的 ctx 表面），next.config.mjs 构建时把 "@hatch/space-sdk"
// 重定向到本文件，于是同一份动作代码在 Muse 预览壳和 Next.js
// 独立部署里原样运行，不用维护两份后端。
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { z } from "zod";

export { z };

export const ACTION_BRAND = "@hatch/space-sdk/action/v1" as const;
export const PRIVILEGED_CONTRACT_BRAND =
  "@hatch/space-sdk/privileged-contract/v1" as const;
export const PRIVILEGED_HANDLERS_FORMAT =
  "hatch-space-privileged-handlers-v1" as const;

// ---------- 特权契约 ----------
export interface PrivilegedContract<
  Name extends string = string,
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> {
  readonly __brand: typeof PRIVILEGED_CONTRACT_BRAND;
  readonly name: Name;
  readonly request: Req;
  readonly response: Res;
  readonly capabilities?: readonly string[];
  readonly timeoutMs?: number;
}

export type PrivilegedContractSpec<
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> = {
  readonly request: Req;
  readonly response: Res;
  readonly capabilities?: readonly string[];
  readonly timeoutMs?: number;
};

export type PrivilegedContractsFor<
  Specs extends Record<string, PrivilegedContractSpec>,
> = {
  readonly [Name in keyof Specs & string]: PrivilegedContract<
    Name,
    Specs[Name]["request"],
    Specs[Name]["response"]
  >;
};

export function definePrivilegedContracts<
  const Specs extends Record<string, PrivilegedContractSpec>,
>(specs: Specs): PrivilegedContractsFor<Specs> {
  const contracts: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(specs)) {
    contracts[name] = {
      __brand: PRIVILEGED_CONTRACT_BRAND,
      name,
      request: spec.request,
      response: spec.response,
      ...(spec.capabilities !== undefined
        ? { capabilities: spec.capabilities }
        : {}),
      ...(spec.timeoutMs !== undefined ? { timeoutMs: spec.timeoutMs } : {}),
    };
  }
  return contracts as PrivilegedContractsFor<Specs>;
}

export type PrivilegedHandler<C extends PrivilegedContract> = (
  args: z.infer<C["request"]>,
) => Promise<z.infer<C["response"]>> | z.infer<C["response"]>;

export interface PrivilegedHandlers {
  readonly format: typeof PRIVILEGED_HANDLERS_FORMAT;
  readonly entries: readonly {
    readonly contract: PrivilegedContract;
    readonly handler: PrivilegedHandler<PrivilegedContract>;
  }[];
}

export function definePrivilegedHandlers<
  const Contracts extends Record<string, PrivilegedContract>,
>(
  contracts: Contracts,
  handlers: {
    readonly [Name in keyof Contracts]?: PrivilegedHandler<Contracts[Name]>;
  },
): PrivilegedHandlers {
  const entries: PrivilegedHandlers["entries"][number][] = [];
  for (const [key, handler] of Object.entries(handlers)) {
    if (handler === undefined) continue;
    const contract = contracts[key];
    if (!contract) {
      throw new Error(`privileged handler '${key}' does not have a contract`);
    }
    entries.push({
      contract,
      handler: handler as PrivilegedHandler<PrivilegedContract>,
    });
  }
  return { format: PRIVILEGED_HANDLERS_FORMAT, entries };
}

// ---------- 动作上下文（本项目实际用到的表面） ----------
export type SpaceDb<TSchema extends Record<string, unknown>> = Pick<
  BetterSQLite3Database<TSchema>,
  "select" | "insert" | "update" | "delete"
>;

export interface Viewer {
  readonly source: "local";
  readonly authenticated: true;
  readonly spaceSlug: string;
  readonly userId: string;
  readonly ownerUserId: string;
  readonly isOwner: boolean;
}

export interface WebSearchResult {
  title?: string;
  snippet?: string;
  url?: string;
  published_at?: string;
}

export interface Ctx {
  readonly slug: string;
  readonly invocationId: string;
  readonly spaceDir: string;
  readonly db: <TSchema extends Record<string, unknown>>() => SpaceDb<TSchema>;
  readonly viewer?: Viewer;
  readonly blobs: {
    put: (key: string, data: unknown, options?: unknown) => Promise<void>;
    getUrl: (key: string, options?: unknown) => Promise<string>;
    head: (key: string) => Promise<unknown>;
  };
  executePrivileged<C extends PrivilegedContract>(
    contract: C,
    args: z.infer<C["request"]>,
  ): Promise<z.infer<C["response"]>>;
  readonly tool: {
    web_search: (
      query: string,
      options?: { language_code?: string; timeout_secs?: number },
    ) => Promise<{ content: { results: WebSearchResult[] } }>;
  };
  readonly agent: {
    spawnTask: (task: unknown) => Promise<{ ok: false; error: string }>;
    send: (task: unknown) => Promise<{ ok: false; error: string }>;
    status: (taskId: string) => Promise<{ taskId: string; status: "not_found" }>;
  };
  readonly inference: {
    complete: (prompt: string, options?: unknown) => Promise<never>;
  };
  emit(data: unknown): void;
  invalidateQueries(invalidation?: unknown): void;
}

// ---------- 动作定义 ----------
export interface ActionDefinition<
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> {
  readonly __brand: typeof ACTION_BRAND;
  readonly request: Req;
  readonly response: Res;
  readonly description?: string;
  readonly privileged?: readonly PrivilegedContract[];
  readonly handler: (ctx: Ctx, args: z.infer<Req>) => Promise<z.infer<Res>>;
}

export type ActionsModule = Record<
  string,
  Omit<ActionDefinition, "handler"> & {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler: (ctx: Ctx, args: any) => Promise<any>;
  }
>;

export function defineAction<Req extends z.ZodType, Res extends z.ZodType>(spec: {
  request: Req;
  response: Res;
  description?: string;
  privileged?: readonly PrivilegedContract[];
  handler: (ctx: Ctx, args: z.infer<Req>) => Promise<z.infer<Res>>;
}): ActionDefinition<Req, Res> {
  return {
    __brand: ACTION_BRAND,
    request: spec.request,
    response: spec.response,
    ...(spec.description !== undefined
      ? { description: spec.description }
      : {}),
    ...(spec.privileged !== undefined ? { privileged: spec.privileged } : {}),
    handler: spec.handler,
  };
}
