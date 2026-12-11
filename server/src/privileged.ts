// AI 概述的模型调用（特权通道：需要读本地环境变量/.env，必要时走已连接的
// Codegoai 连接器）。配置全部来自环境变量，不写死 key：
//   AI_BASE_URL  OpenAI 兼容中转站地址，默认 https://codegoai.com/v1
//   AI_API_KEY   中转站 key（在项目根目录 .env 里填，见 .env.example）
//   AI_MODEL     模型名，多个用英文逗号分隔、并行调用竞速（最多前 3 个），
//                默认 deepseek-v4.1-flash-1017,deepseek-v4.1-flash,
//                glm-5.3-flash（谁先成功返回用谁，其余立即取消）
//   AI_TIMEOUT_MS 单个模型超时，默认 120000
// 在 Muse 里 AI_API_KEY 可以不填：base 是 codegoai.com 时改走已通过
// 安全卡片连接的 Codegoai 连接器，key 不经过本项目代码。导出到实际项目
// 时把 .env 填好即可直连。只取 choices[0].message.content，思考过程不返回。

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  definePrivilegedContracts,
  definePrivilegedHandlers,
  z,
} from "@hatch/space-sdk";

export const aiContracts = definePrivilegedContracts({
  generateSummary: {
    request: z.object({
      prompt: z.string().min(1).max(24000),
      spaceDir: z.string().min(1).max(1000),
      // 预热等批量场景只用一个最快的模型，省中转站额度；详情页点击仍竞速。
      singleModel: z.boolean().default(false),
    }),
    response: z.object({
      ok: z.boolean(),
      model: z.string(),
      content: z.string(),
      error: z.string(),
    }),
    timeoutMs: 280000,
  },
  // 36氪官方 gateway 的 WAF 按 TLS 指纹重置服务端 fetch 连接，curl 能通。
  // 只打这一个固定接口，不接受外部传入的 URL/参数。
  fetch36kr: {
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      body: z.string(),
      error: z.string(),
    }),
    timeoutMs: 20000,
  },
  // 快手/魔搭：服务端 fetch 实测经常 12 秒以上不回响应头（快手甚至
  // 25 秒无响应），同一接口 curl 约 4 秒返回。同样只打固定接口，
  // key 是白名单枚举，不接受外部 URL。
  fetchSlow: {
    request: z.object({ key: z.enum(["kuaishou", "modelscope"]) }),
    response: z.object({
      ok: z.boolean(),
      body: z.string(),
      error: z.string(),
    }),
    timeoutMs: 20000,
  },
});

interface AiConfig {
  baseUrl: string;
  apiKey: string;
  models: string[];
  timeoutMs: number;
}

function readDotEnv(spaceDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of [join(spaceDir, ".env"), join(spaceDir, "server", ".env")]) {
    try {
      if (!existsSync(file)) continue;
      for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim().replace(/^export\s+/, "");
        let value = trimmed.slice(eq + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (key && !(key in out)) out[key] = value;
      }
    } catch {
      // .env 读不了就当没配置，后面会给出明确的未配置提示。
    }
  }
  return out;
}

function loadConfig(spaceDir: string): AiConfig {
  const dotEnv = readDotEnv(spaceDir);
  const pick = (name: string): string =>
    (process.env[name] ?? dotEnv[name] ?? "").trim();
  const modelsRaw =
    pick("AI_MODEL") || pick("AI_MODELS") ||
      "deepseek-v4.1-flash-1017,deepseek-v4.1-flash,glm-5.3-flash";
  const timeoutRaw = Number(pick("AI_TIMEOUT_MS"));
  return {
    baseUrl: pick("AI_BASE_URL") || "https://codegoai.com/v1",
    apiKey: pick("AI_API_KEY"),
    models: modelsRaw
      .split(/[,，\s]+/)
      .map((m) => m.trim())
      .filter(Boolean),
    timeoutMs:
      Number.isFinite(timeoutRaw) && timeoutRaw > 0
        ? Math.min(180000, Math.max(10000, timeoutRaw))
        : 120000,
  };
}

function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return base.endsWith("/v1") ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
}

function contentFromPayload(payload: unknown): string {
  if (payload === null || typeof payload !== "object") return "";
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) return "";
  const first = choices[0] as { message?: { content?: unknown } } | undefined;
  const content = first?.message?.content;
  return typeof content === "string" ? content.trim() : "";
}

async function callDirect(
  config: AiConfig,
  model: string,
  prompt: string,
  timeoutMs: number,
  cancelSignal: AbortSignal,
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onCancel = () => ctrl.abort();
  if (cancelSignal.aborted) ctrl.abort();
  else cancelSignal.addEventListener("abort", onCancel, { once: true });
  try {
    const res = await fetch(chatEndpoint(config.baseUrl), {
      method: "POST",
      signal: ctrl.signal,
      // 带 key 的请求不跟随重定向，避免 key 被带到别的域名。
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
        // codegoai.com 会把无浏览器 UA 的请求当机器人拦下（403/1010）。
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        // 中转站现在强制推理，推理 token 也占 max_tokens：2000 会被推理占光、正文为空（finish_reason: length），实测 1017 版推理占 3237 token，所以提到 8000。
        max_tokens: 8000,
        temperature: 0.2,
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}：${text.slice(0, 200)}`);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      throw new Error("中转站返回了非 JSON 内容");
    }
    const content = contentFromPayload(payload);
    if (!content) throw new Error("模型返回了空内容");
    return content;
  } catch (e) {
    if (cancelSignal.aborted) throw new Error("已取消（其它模型先返回）");
    if (ctrl.signal.aborted) {
      throw new Error(`调用超时（${Math.round(timeoutMs / 1000)} 秒）`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
    cancelSignal.removeEventListener("abort", onCancel);
  }
}

// Muse 内未填 AI_API_KEY 时的路：走已连接的 Codegoai 连接器助手，
// key 由安全连接保管，本项目代码接触不到原文。
function callViaConnector(
  config: AiConfig,
  model: string,
  prompt: string,
  timeoutMs: number,
  cancelSignal: AbortSignal,
): Promise<string> {
  const helper = join(
    homedir(),
    "workspace/custom-connectors/custom.codegoai/bin/chat.py",
  );
  if (!existsSync(helper)) {
    return Promise.reject(
      new Error("AI_API_KEY 未配置，且未找到 Codegoai 连接器"),
    );
  }
  // Codegoai 连接器助手的 --base-url 要带 /v1（它直接拼 /chat/completions）。
  const base = config.baseUrl.replace(/\/+$/, "");
  const connectorBase = base.endsWith("/v1") ? base : `${base}/v1`;
  return new Promise((resolve, reject) => {
    const child = spawn(
      "python3",
      [helper, "--model", model, "--prompt", prompt, "--base-url", connectorBase],
      { env: process.env },
    );
    const stdoutChunks: Buffer[] = [];
    let stdoutLength = 0;
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      if (!settled) {
        settled = true;
        reject(new Error(`调用超时（${Math.round(timeoutMs / 1000)} 秒）`));
      }
    }, timeoutMs);
    const onCancel = () => {
      child.kill("SIGKILL");
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("已取消（其它模型先返回）"));
      }
    };
    if (cancelSignal.aborted) onCancel();
    else cancelSignal.addEventListener("abort", onCancel, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
      stdoutLength += chunk.length;
      if (stdoutLength > 2_000_000) child.kill("SIGKILL");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      cancelSignal.removeEventListener("abort", onCancel);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      cancelSignal.removeEventListener("abort", onCancel);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        reject(new Error(stderr.trim().slice(0, 300) || `连接器退出码 ${code}`));
        return;
      }
      try {
        const content = contentFromPayload(
          JSON.parse(Buffer.concat(stdoutChunks).toString("utf8")) as unknown,
        );
        if (!content) {
          reject(new Error("模型返回了空内容"));
          return;
        }
        resolve(content);
      } catch {
        reject(new Error("连接器返回了无法解析的内容"));
      }
    });
  });
}

const CURL_UA =
  "user-agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// curl 直连固定接口（36氪/快手/魔搭的服务端 fetch 被上游按 TLS 指纹
// 拖住或重置，curl 能通）。有正文就返回，由调用方校验完整性——
// 36氪 gateway 发完正文直接断连接，curl 报 18 但正文是完整 JSON。
function curlFetch(
  args: string[],
  opts: { stopAfterBytes?: number } = {},
): Promise<{ ok: boolean; body: string; error: string }> {
  return new Promise((resolve) => {
    // --compressed 实测明显提速：快手 14.6s→3.1s、魔搭 12.8s→6.3s
    // （上游对不带压缩的请求传全量明文且更慢）。
    const child = spawn("curl", ["--compressed", ...args]);
    let settled = false;
    const finish = (result: { ok: boolean; body: string; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const stdoutChunks: Buffer[] = [];
    let stdoutLength = 0;
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
      stdoutLength += chunk.length;
      if (stdoutLength > 2_000_000) child.kill("SIGKILL");
      // 快手热榜段在页面前段，读够就停，不等整页传完。
      if (opts.stopAfterBytes && stdoutLength >= opts.stopAfterBytes) {
        child.kill("SIGKILL");
        finish({
          ok: true,
          body: Buffer.concat(stdoutChunks).toString("utf8"),
          error: "",
        });
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) =>
      finish({ ok: false, body: "", error: `curl 不可用：${err.message}` }),
    );
    child.on("close", (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      if (!stdout.trim()) {
        finish({
          ok: false,
          body: "",
          error: stderr.trim().slice(0, 200) || `curl 退出码 ${code}`,
        });
        return;
      }
      finish({ ok: true, body: stdout, error: "" });
    });
  });
}

export const aiHandlers = definePrivilegedHandlers(aiContracts, {
  async fetch36kr() {
    const attempt = () =>
      curlFetch([
        "-sS",
        "-m",
        "12",
        "-X",
        "POST",
        "https://gateway.36kr.com/api/mis/nav/home/nav/rank/hot",
        "-H",
        "content-type: application/json",
        "-H",
        "referer: https://36kr.com/",
        "-H",
        "origin: https://36kr.com",
        "-H",
        CURL_UA,
        "-d",
        JSON.stringify({
          partner_id: "web",
          timestamp: Date.now(),
          param: { siteId: 1, platformId: 2 },
        }),
      ]);
    const first = await attempt();
    // 直连偶发空响应时重试一次，避免动不动就降级到滞后的中转源。
    return first.ok ? first : attempt();
  },

  async fetchSlow(args) {
    if (args.key === "kuaishou") {
      return curlFetch(
        [
          "-sS",
          "-m",
          "20",
          "https://www.kuaishou.com/?isHome=1",
          "-H",
          "referer: https://www.kuaishou.com/",
          "-H",
          CURL_UA,
        ],
        { stopAfterBytes: 140_000 },
      );
    }
    return curlFetch([
      "-sS",
      "-m",
      "20",
      "-X",
      "PUT",
      "https://modelscope.cn/api/v1/models",
      "-H",
      "content-type: application/json",
      "-H",
      "referer: https://modelscope.cn/models",
      "-H",
      CURL_UA,
      "-d",
      JSON.stringify({ PageSize: 50, PageNumber: 1, SortBy: "Default" }),
    ]);
  },

  async generateSummary(args) {
    const config = loadConfig(args.spaceDir);
    let host = "";
    try {
      const url = new URL(config.baseUrl);
      if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("bad protocol");
      }
      host = url.hostname;
    } catch {
      return {
        ok: false,
        model: "",
        content: "",
        error: `AI_BASE_URL 配置不正确：${config.baseUrl}`,
      };
    }
    if (config.models.length === 0) {
      return { ok: false, model: "", content: "", error: "AI_MODEL 未配置" };
    }
    const useConnector = !config.apiKey && host === "codegoai.com";
    if (!config.apiKey && !useConnector) {
      return {
        ok: false,
        model: "",
        content: "",
        error:
          "AI_API_KEY 未配置：在项目根目录 .env 里填 AI_API_KEY（见 .env.example）后重试",
      };
    }

    // 生成请求整体有 30 秒上限（前面搜参考材料最多占 3 秒），模型
    // 调用预算 25 秒。2026-12-09 实测真实概述提示词（不是简单问答）：
    // glm-5.3-flash 约 7 秒、deepseek-v4.1-flash 约 10 秒、
    // deepseek-v4.1-flash-1017 约 18 秒——顺序调用把预算切成
    // 10/7/7 秒后每个模型都不够，必然全部超时。所以改为并行竞速：
    // 最多前 3 个模型同时调用、每个都拿到完整 25 秒预算，谁先成功
    // 返回用谁，其余立即取消。代价是每次未缓存生成会发出至多 3 次
    // 调用（公益站免费额度，概述缓存 24 小时）。AI_TIMEOUT_MS 设得
    // 更小时以它为准。
    const models = args.singleModel
      ? [config.models.find((m) => m.includes("glm")) ?? config.models[0] ?? ""].filter(Boolean)
      : config.models.slice(0, 3);
    const attemptTimeout = Math.min(config.timeoutMs, 25000);
    const controllers = models.map(() => new AbortController());
    const errors: string[] = models.map(() => "");
    const attempts = models.map(async (model, i) => {
      try {
        const signal = controllers[i]?.signal ?? new AbortController().signal;
        const content = useConnector
          ? await callViaConnector(config, model, args.prompt, attemptTimeout, signal)
          : await callDirect(config, model, args.prompt, attemptTimeout, signal);
        return { model, content };
      } catch (e) {
        let message = e instanceof Error ? e.message : "未知错误";
        if (config.apiKey) message = message.split(config.apiKey).join("***");
        errors[i] = `${model}：${message.slice(0, 300)}`;
        throw e;
      }
    });
    try {
      const winner = await Promise.any(attempts);
      for (const controller of controllers) controller.abort();
      return { ok: true, model: winner.model, content: winner.content, error: "" };
    } catch {
      return {
        ok: false,
        model: "",
        content: "",
        error: `模型都调用失败（${errors.filter(Boolean).join("；")}）`,
      };
    }
  },
});
