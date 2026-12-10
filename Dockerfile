# 知热 ZhiRe Next.js 全栈镜像：一个 Node 进程同时提供页面（Web+H5）、
# /actions 接口与进程内定时任务，SQLite 数据落在 /app/data 卷里。
# 构建上下文是仓库根目录（见 docker-compose.yml）。
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# 只拷依赖清单先装依赖，源码改动时复用这一层缓存。
# @hatch/space-sdk 是 Muse 预览壳的可选依赖，服务器上不存在会
# 自动跳过（Next 版走 lib/shims 垫片），安装出现相关警告是正常的。
COPY package.json ./
# --ignore-scripts 不影响 sharp：sharp 0.35 的预编译二进制走
# optionalDependencies（@img/sharp-linux-x64、
# @img/sharp-libvips-linux-x64）安装，不是靠 install 脚本下载。
# 真正不能加的是 --omit=optional，那会跳过这些可选依赖，
# sharp 就装不上、构建报 Module 'sharp' not found。
RUN npm install --ignore-scripts --no-audit --no-fund
# sharp 加载自检：装不上就在构建阶段报错，不要等运行时才发现。
RUN node -e "require('sharp')"

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
# curl 是硬依赖：36氪/快手/魔搭的服务端 fetch 被上游按 TLS 指纹拖住，
# 后端走 curl 直连（server/src/privileged.ts）；健康检查也用它。
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8787 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/app/data/app.db
# Next standalone 产物 + 静态资源 + PWA 文件 + 数据库迁移 SQL。
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/drizzle ./drizzle
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD curl -fsS http://127.0.0.1:8787/healthz || exit 1

CMD ["node", "server.js"]
