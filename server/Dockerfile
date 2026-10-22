# butler-pro server 生产镜像（构建上下文 = 仓库根目录）
# docker compose build 时由 docker-compose.yml 指定本文件

ARG NODE_IMAGE=node:24-alpine
ARG PNPM_REGISTRY=https://registry.npmmirror.com

FROM ${NODE_IMAGE} AS base
RUN npm config set registry ${PNPM_REGISTRY} && npm i -g pnpm@11.24.0
WORKDIR /app

# ---- 依赖安装（利用层缓存：先只拷贝清单）----
# 2026-10-22：必须带 tsconfig.base.json——各包 tsconfig 都 extends 它，
# 漏拷会让 tsup 的 dts 构建报 TS5083 直接失败（实测）。
FROM base AS deps
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/api-contracts/package.json packages/api-contracts/
COPY packages/money-core/package.json packages/money-core/
COPY server/package.json server/
RUN pnpm install --frozen-lockfile

# ---- 构建：契约包/金额内核 dist + server dist ----
FROM deps AS build
COPY packages/api-contracts packages/api-contracts/
COPY packages/money-core packages/money-core/
COPY server server/
# 2026-10-22 审计（P0）：**必须先 prisma generate**。`server/src/generated/prisma-client`
# 是生成物、不入库，而 server 的源码 import 它（过滤器/守卫/服务全线引用）。原 Dockerfile
# 漏了这一步，`nest build` 直接报 TS2307「Cannot find module '../../generated/...'」
# ——即**生产镜像从来没构建成功过**（本地能过是因为开发机上早就有生成物）。
#
# 生成本身不连库（prisma-client generator 只读 schema），但 prisma.config.ts 里的
# `env('DATABASE_URL')` 会在加载配置时就求值，缺变量直接抛 PrismaConfigEnvError。
# 故给一个**仅构建期使用的占位 URL**——它不会被写进产物，运行时由容器环境变量覆盖。
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build?schema=public" \
      pnpm --filter @butler/server exec prisma generate \
  && pnpm --filter @butler/money-core build \
  && pnpm --filter @butler/api-contracts build \
  && pnpm --filter @butler/server build

# ---- 运行时：完整依赖（保留 prisma CLI / tsx 以便 migrate deploy 与 seed）----
FROM base AS runtime
ENV NODE_ENV=production
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/api-contracts/package.json packages/api-contracts/
COPY packages/money-core/package.json packages/money-core/
COPY server/package.json server/
RUN pnpm install --frozen-lockfile
COPY --from=build /app/packages/money-core/dist packages/money-core/dist
COPY --from=build /app/packages/api-contracts/dist packages/api-contracts/dist
COPY --from=build /app/server/dist server/dist
# 2026-10-22 审计（P0）：seed.ts 通过相对路径 import `../src/generated/prisma-client`，
# 而运行时镜像原来只有 dist/（编译产物），导致 DEPLOY.md 第 5 步 `tsx prisma/seed.ts`
# 报 MODULE_NOT_FOUND，系统初始化无法完成（=没有管理员账号，整个系统不可登录）。
# 把构建阶段的生成物同时放到 src/ 下，满足 seed 的相对引用；
# dist/ 里那份是编译后 server 自己用的。两处同源（同一次 prisma generate）。
COPY --from=build /app/server/src/generated server/src/generated
COPY server/prisma server/prisma
# 2026-10-22 审计（P0）：`prisma.config.ts` 必须进运行时镜像。
# Prisma 7 不再自动读 .env / 也不会猜 schema 位置，schema 目录就声明在这份配置里
# （`schema: 'prisma/schema'`）。原镜像只拷了 server/prisma，容器启动时
# `prisma migrate deploy` 报「Could not find Prisma Schema」→ 容器 unhealthy。
# 注意：此处 WORKDIR 仍是 /app（WORKDIR /app/server 在下方），所以目标必须显式写
# `server/`——写成 `./` 会落到 /app/prisma.config.ts，Prisma 在 /app/server 下工作就找不到。
COPY server/prisma.config.ts server/
WORKDIR /app/server
EXPOSE 3000
# 安全硬化（2026-10-22）：以非 root 运行。node:24-alpine 自带 uid 1000 的 `node` 用户，
# 但 /app 由 root 创建——把运行时需要的目录交给 node 用户（迁移只读 prisma 目录，
# 不需要写权限；日志走 stdout）。这样容器内没有 root 进程，
# 逃逸/误操作的影响面从"容器内 root"降到"普通用户"。
RUN chown -R node:node /app
USER node
# 启动前先执行数据库迁移（9.7 部署约定：prisma migrate deploy 后启动）。
#
# 2026-10-22 审计（P0，鸡生蛋）：**首次部署必须用超级用户跑迁移**。
# 迁移 20261021080000_append_only_grants 里才 `CREATE ROLE butler_migrate / butler_app`，
# 而迁移本身要靠 butler_migrate 连库——全新库上该角色还不存在，`migrate deploy` 必
# 报 P1000 认证失败，容器永远起不来（实测）。原 CMD 正是这个死锁。
#
# 现在分两步：
#   1) 先用 POSTGRES_PASSWORD 对应的超级用户（butler）跑 migrate deploy —— 幂等，
#      建表并创建两个业务角色；
#   2) 再用 butler_migrate 重跑一次（已无待应用迁移，纯校验）：若部署侧已按
#      DEPLOY.md 设好口令则通过；若口令未设，此处失败即明确提示"请执行第 3 步"，
#      而不是让应用带着错误凭据跑起来。
# 迁移完成后 node 进程用 DATABASE_URL（butler_app，只增表无 UPDATE/DELETE）。
CMD ["sh", "-c", "\
  echo '[migrate] 用超级用户应用迁移（首次部署会创建 butler_app / butler_migrate 角色）'; \
  DATABASE_URL=\"postgresql://butler:${POSTGRES_PASSWORD}@postgres:5432/butler?schema=public\" \
    pnpm exec prisma migrate deploy || exit 1; \
  echo '[migrate] 校验 butler_migrate 连接（需已在 DEPLOY.md 第 3 步设置口令）'; \
  DATABASE_URL=\"$MIGRATE_DATABASE_URL\" pnpm exec prisma migrate deploy || { \
    echo '[FATAL] butler_migrate 无法连接。请在宿主机执行 DEPLOY.md 第 3 步：'; \
    echo '  docker compose exec postgres psql -U butler -d butler -c \"ALTER ROLE butler_migrate PASSWORD '\\''<BUTLER_MIGRATE_PASSWORD>'\\''\" -c \"ALTER ROLE butler_app PASSWORD '\\''<BUTLER_APP_PASSWORD>'\\''\"'; \
    exit 1; }; \
  exec node dist/main.js"]
