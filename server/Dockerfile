# butler-pro server 生产镜像（构建上下文 = 仓库根目录）
# docker compose build 时由 docker-compose.yml 指定本文件

ARG NODE_IMAGE=node:24-alpine
ARG PNPM_REGISTRY=https://registry.npmmirror.com

FROM ${NODE_IMAGE} AS base
RUN npm config set registry ${PNPM_REGISTRY} && npm i -g pnpm@11.24.0
WORKDIR /app

# ---- 依赖安装（利用层缓存：先只拷贝清单）----
FROM base AS deps
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/api-contracts/package.json packages/api-contracts/
COPY server/package.json server/
RUN pnpm install --frozen-lockfile

# ---- 构建：契约包 dist + server dist ----
FROM deps AS build
COPY packages/api-contracts packages/api-contracts/
COPY server server/
RUN pnpm --filter @butler/api-contracts build \
  && pnpm --filter @butler/server build

# ---- 运行时：完整依赖（保留 prisma CLI / tsx 以便 migrate deploy 与 seed）----
FROM base AS runtime
ENV NODE_ENV=production
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/api-contracts/package.json packages/api-contracts/
COPY server/package.json server/
RUN pnpm install --frozen-lockfile
COPY --from=build /app/packages/api-contracts/dist packages/api-contracts/dist
COPY --from=build /app/server/dist server/dist
COPY server/prisma server/prisma
WORKDIR /app/server
EXPOSE 3000
# 启动前先执行数据库迁移（9.7 部署约定：prisma migrate deploy 后启动）。
# 迁移必须用 MIGRATE_DATABASE_URL（butler_migrate：两张只增表的属主，有 DDL 权限）；
# 应用本身用 DATABASE_URL（butler_app：只增表无 UPDATE/DELETE，数据库层保证不可篡改）。
# 迁移结束后 node 进程继承 DATABASE_URL —— 两者必须同时存在，缺一即启动失败。
CMD ["sh", "-c", "DATABASE_URL=\"$MIGRATE_DATABASE_URL\" pnpm exec prisma migrate deploy && node dist/main.js"]
