// PM2 配置（CommonJS 版）：与 ecosystem.config.js 内容相同。
//
// package.json 是 "type": "module"，老版本 PM2 / Node 22.12
// 以下加载不了 ESM 的 ecosystem.config.js 时，用这个文件：
// `pm2 start ecosystem.config.cjs`。改配置时两个文件一起改。
//
// 为什么必须用配置文件启动：项目是 Next.js output:
// "standalone"，只能跑 .next/standalone/server.js，不能用
// next start；.env 里的 PORT 不会被 standalone 的 server.js
// 读取，端口必须由启动环境变量传入，不传默认监听 3000，容易
// 撞端口报 EADDRINUSE 死循环重启；宝塔 PM2 管理器界面里配
// 不了端口。宝塔 PM2 管理器是 www 用户、和终端 root 用户的
// PM2 互相看不到，用哪个用户启动就在同一个用户下查看和重启。
const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "zhire",
      script: path.join(__dirname, ".next/standalone/server.js"),
      cwd: __dirname,
      env: {
        HOSTNAME: "0.0.0.0",
        PORT: 8787,
      },
    },
  ],
};
