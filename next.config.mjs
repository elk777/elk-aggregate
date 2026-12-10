import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Docker 独立部署：.next/standalone 自带最小 Node 服务，
  // 一个容器跑页面 + /actions 接口 + 定时任务（见 Dockerfile）。
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // 原生/Node 专用依赖不打包，运行时从 node_modules 加载。
  serverExternalPackages: ["better-sqlite3", "web-push"],
  // 迁移 SQL 是运行时按目录读取的，显式带进 standalone 产物。
  outputFileTracingIncludes: {
    "/actions": ["./drizzle/**/*"],
    "/healthz": ["./drizzle/**/*"],
  },
  eslint: {
    // 仓库没有 ESLint 配置，构建不跑 lint（类型检查仍跑）。
    ignoreDuringBuilds: true,
  },
  webpack(config) {
    // 同一份 client/ + server/ 源码在 Muse 预览壳与 Next.js 里
    // 原样运行：SDK 导入重定向到 lib/shims/ 垫片，业务代码零改动。
    config.resolve.alias = {
      ...config.resolve.alias,
      "@hatch/space-sdk$": join(ROOT, "lib/shims/space-sdk.ts"),
      "@hatch/space-sdk/client$": join(ROOT, "lib/shims/client.tsx"),
      "@hatch/space-sdk/fields$": join(ROOT, "lib/shims/fields.ts"),
      "@space/privileged$": join(ROOT, "server/src/privileged.ts"),
    };
    return config;
  },
};

export default nextConfig;
