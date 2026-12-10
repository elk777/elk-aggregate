// PM2 配置：宝塔手动部署（不用 Docker）时用这个文件启动知热。
//
// 为什么必须用这个文件：
// - 项目是 Next.js output: "standalone"，只能跑
//   .next/standalone/server.js，不能用 next start。
// - .env 里的 PORT 不会被 standalone 的 server.js 读取，端口
//   必须由启动环境变量传入；不传就默认监听 3000，容易和服务器
//   上已占 3000 的其他服务撞端口（EADDRINUSE 死循环重启）。
// - 宝塔 PM2 管理器界面里配不了端口，所以要在项目根目录用
//   `pm2 start ecosystem.config.js` 启动（或在终端带环境变量
//   HOSTNAME=0.0.0.0 PORT=8787 直接启动 server.js）。
//
// 注意模块格式：package.json 是 "type": "module"，.js 文件按
// ESM 加载，所以这里用 import/export 并自己拼 __dirname，
// 不能写 require/module.exports（会报 require is not defined）。
// 老版本 PM2 / Node 22.12 以下加载不了 ESM 配置时，改用同目录
// 的 ecosystem.config.cjs（内容相同，CommonJS 版）：
// `pm2 start ecosystem.config.cjs`。改配置时两个文件一起改。
//
// 注意用户隔离：宝塔 PM2 管理器是 www 用户，和终端 root 用户的
// PM2 互相看不到。用哪个用户启动，就要在同一个用户下查看、
// 重启和看日志（pm2 list / pm2 restart zhire / pm2 logs zhire），
// 在另一个用户下看不到这个进程是正常的。
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const apps = [
  {
    name: "zhire",
    script: path.join(__dirname, ".next/standalone/server.js"),
    cwd: __dirname,
    env: {
      HOSTNAME: "0.0.0.0",
      PORT: 8787,
    },
  },
];

export default { apps };
