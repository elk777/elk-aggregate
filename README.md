# 知热 ZhiRe

知热（ZhiRe）聚合各平台热榜（标题、排名、热度），点条目先进自有详情页看 AI 概述
（概述 / 发生了什么 / 为什么火 / 各方说法 / 要点），再决定是否跳原站。
Web + H5 同一页面，桌面与手机自适应，不打包原生 App。

## 技术架构（Next.js + React 全栈）

一个 Next.js 工程同时跑前端页面与后端接口，部署到自有云服务器：

```
浏览器 / 手机 H5 / PWA
        │  HTTPS
        ▼
Caddy 或 Nginx（反代 + HTTPS 证书）
        ▼
Next.js 15（Node 22，单进程，端口 8787）
  ├─ app/            App Router 页面（SSR 外壳 + 骨架屏）
  ├─ app/actions/    Route Handler：POST {action, args} 数据接口
  ├─ instrumentation.ts  进程内定时任务（分级刷新/预热/AI 大事）
  ├─ lib/            服务端运行时（SQLite/迁移/站主校验/限流）与垫片
  ├─ client/src/     React 界面（榜单/AI 大事/事件/我的，桌面+H5）
  ├─ server/src/     榜单动作逻辑（59 入口采集、AI 概述、事件聚合…）
  └─ SQLite app.db   Drizzle ORM，榜单缓存/概述/快照/订阅都在一个文件
```

- 前端 React 19 + TanStack Query + Tailwind CSS v4 + Recharts；
  后端 Next.js Route Handlers + Drizzle + better-sqlite3。
- 域名是环境变量：`.env` 的 `PUBLIC_API_BASE_URL` 运行时注入页面，
  改域名重启即可，不用重新构建；页面与接口同域名时可不填（同源）。
- Muse 里的预览版与 Next.js 版共用同一份 `client/` + `server/`
  源码（SDK 导入经 `lib/shims/` 垫片重定向），业务逻辑只有一份。
  `@hatch/space-sdk` 在 `package.json` 里是可选依赖，服务器/本地
  安装时不存在会自动跳过，出现相关警告是正常的。

## 本地运行

需要 Node 22 以上（服务器上还要有 `curl` 命令，36氪/快手/魔搭
直连要用；Docker 镜像已内置）。

```bash
git clone https://github.com/elk777/elk-aggregate.git
cd elk-aggregate
cp .env.example .env   # 填 OWNER_TOKEN、AI_API_KEY，域名按需填
npm install            # 或 bun install
npm run dev            # 开发模式，http://localhost:8787
# 生产模式（独立版，见下方说明）：
npm run build
HOSTNAME=0.0.0.0 PORT=8787 npm start
# 等价于：HOSTNAME=0.0.0.0 PORT=8787 node .next/standalone/server.js
# 也可以用 PM2：pm2 start ecosystem.config.cjs
```

生产模式不要用 `next start`：`next.config.mjs` 是
`output: "standalone"`，`next start` 与独立版冲突会直接报错，
只能跑构建产物 `.next/standalone/server.js`（`npm start` 已
指向它）。端口由启动环境变量 `PORT` 决定，`.env` 里的 `PORT`
不会被 standalone 的 `server.js` 读取（详见下方宝塔部署一节）。
`npm run build` 后 `postbuild` 会自动把 `.next/static` 和
`public` 拷进 `.next/standalone/`，不用手动 cp。

首次打开榜单为空时，点右上角刷新图标拉一次数据（约 1 分钟），
之后定时任务每 5 分钟只刷到期的榜。本地已有 `app.db` 会直接
复用（概述缓存、历史快照都在里面），没有则新建 `data/app.db`。

## 部署到云服务器（Docker，推荐）

前提：云服务器装好 Docker（含 compose 插件），域名已备案并解析
到服务器公网 IP，安全组/防火墙放行 80、443。

```bash
git clone https://github.com/elk777/elk-aggregate.git
cd elk-aggregate
cp .env.example .env   # 改域名、站主令牌、AI key
docker compose up -d --build
curl http://127.0.0.1:8787/healthz
# 返回 {"ok":true,"framework":"Next.js",...} 即正常
```

`.env` 里必填两项（模板 `.env.example` 有逐项说明）：

- `OWNER_TOKEN=<自己设的长随机串>`；
- `AI_API_KEY=<中转站 key>`（Next 版没有 Muse 连接器，必须填
  自己的；`AI_BASE_URL`/`AI_MODEL` 已有默认值，可换站换模型）。

`PUBLIC_API_BASE_URL=https://你的域名` 按需填，换域名改这一行
重启容器即可。

### 配 HTTPS 反代（二选一）

容器只监听本机 8787，由反代对域名提供 HTTPS：

Caddy（自动签证书，省事）——`/etc/caddy/Caddyfile`：

```
hot.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Nginx——站点配置里加（再用 `certbot --nginx -d 你的域名` 签证书）：

```nginx
server {
    listen 80;
    server_name hot.example.com;
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # 全量刷新/AI 概述可能跑几十秒，放宽超时
        proxy_read_timeout 300s;
    }
}
```

然后浏览器打开 `https://你的域名` 就能用；手机浏览器可
「添加到主屏幕」装成 PWA（`public/manifest.webmanifest` +
`public/sw.js`，离线可打开外壳，数据接口不缓存）。

### 站主令牌

访客只能看榜单和已生成的 AI 概述；改订阅、关注频道、生成
AI 大事、下线源等站主操作需要令牌。打开网页「我的 → 服务器
设置」，填 `.env` 里的 `OWNER_TOKEN` 保存即可，令牌只存在
这台设备上。不配 `OWNER_TOKEN` 时所有访客都是站主——只适合
本机/内网，公网别这么干。

### 日常运维

```bash
docker compose logs -f                       # 看日志
git pull && docker compose up -d --build     # 更新到最新代码
# 备份数据库（榜单缓存、概述、订阅全在这一个文件）
docker run --rm -v elk-aggregate_hotlist-data:/data -v "$PWD":/backup \
  alpine cp /data/app.db /backup/app.db.bak
```

想把 Muse 里现有的数据搬过来：把现有的 `app.db` 拷进数据卷
覆盖即可，服务启动时会自动识别已有数据库、不重复跑迁移。

## 宝塔手动部署（不用 Docker）

前提：服务器装好 Node 22 以上和 PM2，域名已备案并解析到服务器
公网 IP（下例用 `zhire.lucky-elk.xyz`，换成自己的域名），
安全组/防火墙放行 80、443。服务只监听本机 8787，由宝塔站点
反代到域名并配 SSL。

```bash
git clone https://github.com/elk777/elk-aggregate.git
cd elk-aggregate
cp .env.example .env   # 填 OWNER_TOKEN、AI_API_KEY，
                       # PUBLIC_API_BASE_URL=https://zhire.lucky-elk.xyz
# 用官方 npm 源：淘宝镜像曾对 @tailwindcss/postcss 4.1.13 和
# sharp 报 404，装不上。
npm config set registry https://registry.npmjs.org
# 不要加 --omit=optional：sharp 的预编译二进制走
# optionalDependencies，跳过它 sharp 就装不上。
npm install
npm run build   # postbuild 会自动把 .next/static 和 public
                # 拷进 .next/standalone/，不用手动 cp
pm2 start ecosystem.config.cjs
pm2 save
curl http://127.0.0.1:8787/healthz
# 返回 {"ok":true,...} 即正常
```

启动也可以不用 PM2 配置文件，在终端带环境变量直接起：

```bash
HOSTNAME=0.0.0.0 PORT=8787 node .next/standalone/server.js
```

注意端口的坑：`.env` 里的 `PORT` 不会被 standalone 的
`server.js` 读取，端口必须走启动环境变量（上面的
`ecosystem.config.cjs` 已写好 `HOSTNAME=0.0.0.0`、`PORT=8787`；
仓库里还有内容相同的 ESM 版 `ecosystem.config.js`，但
`package.json` 是 `"type": "module"`，老版本 PM2 加载 ESM
配置会报 `require is not defined`，所以启动命令用 `.cjs` 版）。
不传就默认监听 3000，会与服务器上已占 3000 的其他服务撞端口，
报 `EADDRINUSE` 死循环重启。宝塔 PM2 管理器界面里配不了端口，
所以要用 `ecosystem.config.cjs` 或终端带环境变量启动；另外
宝塔 PM2 管理器是 www 用户、和终端 root 用户的 PM2 互相
看不到，用哪个用户启动就在同一个用户下查看和重启。

然后在宝塔里建站点 `zhire.lucky-elk.xyz`，反向代理目标填
`http://127.0.0.1:8787`，并给站点配 SSL 证书。浏览器打开
`https://zhire.lucky-elk.xyz`，首次打开榜单为空时点右上角
刷新图标拉一次数据（约 1 分钟），之后定时任务每 5 分钟只刷
到期的榜。最后打开网页「我的 → 服务器设置」，填 `.env` 里的
`OWNER_TOKEN` 保存，就能用站主功能。

更新代码时：`git pull && npm install && npm run build`，
再 `pm2 restart zhire`（在启动它的那个用户下执行）。

## 源码同步

源码仓库：https://github.com/elk777/elk-aggregate.git

- 仓库里是完整源码：Next.js 全栈工程（`app/`、`lib/`、
  `client/`、`server/`、`drizzle/` 迁移、Docker 文件与本说明）。
  后续改动基于这份源码修改，改完同步回仓库，本地 `git pull`
  即为最新。
- 不进仓库的：`.env`（含中转站 key）、`app.db`（榜单与概述
  缓存）、`node_modules/`、`.next/` 构建产物，见 `.gitignore`。

## AI 概述配置（环境变量）

概述走 OpenAI 兼容中转站，配置全部在 `.env` 里，不写死在代码中
（见 `.env.example`）：`AI_BASE_URL`（默认
`https://codegoai.com/v1`）、`AI_API_KEY`、`AI_MODEL`（多个模型
逗号分隔、并行竞速最多前 3 个，谁先成功返回用谁）、可选
`AI_TIMEOUT_MS`。在 Muse 预览版里可以不填 `AI_API_KEY`，
后端走已通过安全卡片连接的 Codegoai 连接器，key 不进入项目代码；
Next.js 独立部署必须填自己的 key。

- 概述缓存按榜单节奏分级（实时榜 6 小时、日更 24 小时、慢变
  72 小时），同事件跨榜复用；详情页点「重新生成概述」才重整理。
  整理中页面只显示「正在整理描述…」，不展示模型信息。
- 生成前先搜参考材料打底（`SEARCH_PROVIDER` 默认 DuckDuckGo
  免费通道，可换 brave/tavily），材料不足明说不编造，全部用
  简体中文解释（国外信息也翻译成中文说明）；整理失败只提示
  可重试并保留原站链接。

## 定时任务与概述预热

进程内定时任务（`instrumentation.ts`，`ENABLE_SCHEDULER=false`
可关闭）：每 5 分钟分级到期刷新、每 15 分钟概述预热、AI 每日
大事每天 08:00、每周大事每周一 08:30、源巡检每周一 09:00
（上海时间）。

- AI 大事是顶部页签里的独立板块，首页卡与板块内都同时展示
  最新每日大事与最新每周大事；板块内也可手动重新生成。
  大事只依据当前 AI 相关榜单标题整理，不编造标题外细节，
  提到的榜单条目可点开跳详情页。
- 精选源与各榜前排条目的 AI 概述会提前预热，点开详情直接
  有得看；没预热到的条目点开时现生成（三模型并行竞速）。

## 全网事件、趋势、个人频道与订阅预警

- 「全网事件」把同一件事在多个榜单上的条目按 TF-IDF 向量
  相似度聚合成事件卡（覆盖榜单数、最高名次、归一化综合
  热度），聚错可人工修正；事件卡与 AI 大事卡可生成分享
  长图 PNG 下载（全部条目上卡，不截断）。各列表加载中
  显示骨架屏。
- 条目旁 ↑↓ 是与上一轮刷新对比的排名变化；详情页有近
  30 天排名与热度曲线。快照保留 30 天，历史索引长期保留：
  搜索可查关键词首次上榜、出现次数与最佳名次。
- 「我的」：关注榜单组个人频道；按关键词/行业/公司/人物
  订阅预警，可按名次、排名跃升、多平台共振触发，带夜间
  静默与站外推送（webhook：Bark/Server酱/通用 JSON；PWA
  Web Push 设备订阅）；源健康面板看每个源状态、失败次数
  与下次到期，可单源下线/恢复。AI 概述详情可点「有用/没用」
  反馈，汇总在源健康面板。
- 分级刷新：综合社交 10 分钟、科技/财经 30 分钟、AI 资讯
  60 分钟、天榜/周榜按日/周；刷新进进程内队列串行执行，
  失败保留旧缓存并在卡片页脚标注原因。
- 覆盖 53/59 个榜单入口；小红书、微信搜一搜、淘宝、京东、
  Reddit、YouTube 6 个无可靠免费源，继续外链占位并在
  「未接通」页逐个写明原因。
