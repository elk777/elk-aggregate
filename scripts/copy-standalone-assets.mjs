// postbuild：把静态文件拷进 Next.js standalone 产物。
//
// next.config.mjs 是 output: "standalone"，`next build` 生成的
// .next/standalone/server.js 只带服务端代码，不带 .next/static
// （CSS/JS/Logo 等）和 public（manifest、图标、sw.js）。手动部署
// 时漏拷这两份，页面能打开但样式全丢、静态文件全 404。Docker
// 镜像在 Dockerfile 里单独 COPY，手动部署靠这个脚本在每次
// `npm run build` 后自动补齐，不再需要手动 cp。
//
// 幂等：重复运行只是覆盖拷贝同一批文件。目标目录不存在时自动
// 创建；源目录缺失时跳过并提示，不报错中断构建。
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const copies = [
  {
    from: join(root, ".next", "static"),
    to: join(root, ".next", "standalone", ".next", "static"),
    label: ".next/static -> .next/standalone/.next/static",
  },
  {
    from: join(root, "public"),
    to: join(root, ".next", "standalone", "public"),
    label: "public -> .next/standalone/public",
  },
];

for (const { from, to, label } of copies) {
  if (!existsSync(from)) {
    console.log(`[postbuild] 跳过 ${label}：源目录不存在`);
    continue;
  }
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true, force: true });
  console.log(`[postbuild] 已拷贝 ${label}`);
}
