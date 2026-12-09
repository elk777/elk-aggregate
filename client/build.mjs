// Client bundle for the space.
//
// Bundling is owned by the SDK so every space produces an identical
// production-mode React bundle. See @hatch/space-sdk/build for the
// canonical Bun.build() configuration (entrypoint, outdir, NODE_ENV
// define, asset naming, tailwind plugin).

import { cp } from "node:fs/promises";
import { buildClient } from "@hatch/space-sdk/build";

await buildClient();

// PWA 的 manifest 与图标放 dist 根目录：独立部署时与 index.html
// 同目录，start_url 才正确。sw.js 不能进 dist（托管构建只允许
// 一个 JS bundle），独立部署时把 client/sw.js 手动放到同目录。
for (const file of ["manifest.webmanifest", "icon-192.png", "icon-256.png"]) {
  await cp(`./client/${file}`, `./client/dist/${file}`);
}
