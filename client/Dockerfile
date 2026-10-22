# butler-pro client 生产镜像（构建上下文 = 仓库根目录）
# docker compose 由 docker-compose.yml 的 nginx 服务引用本文件。
#
# 2026-10-22 审计：本文件曾在「前端全量迁移 React → Vue 3」提交（e64ed44）里被误删，
# 而 docker-compose.yml 的 nginx 服务一直在 `dockerfile: client/Dockerfile` 引用它
# ——生产 `docker compose build` 会直接失败（failed to read dockerfile）。
# 已按 Vue 工程结构重建（Vite 产物在 client/dist）。
#
# 安全硬化（2026-10-22）：
# - 构建阶段用 `--frozen-lockfile`：锁文件与 package.json 不一致时构建失败，而不是
#   在生产镜像里悄悄装出另一套依赖版本。
# - 运行阶段 nginx 以非 root 运行（nginx-unprivileged 的 uid 101），监听 8080，
#   由 compose 做 80→8080 映射；容器内不再有 root 进程（原来 nginx master 是 root）。
# - 不带任何 node_modules / 源码进最终镜像（多阶段构建），镜像面最小。

ARG NODE_IMAGE=node:24-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.27-alpine
ARG PNPM_REGISTRY=https://registry.npmmirror.com

# ---- 构建阶段：契约包 dist + client 静态产物 ----
FROM ${NODE_IMAGE} AS build
RUN npm config set registry ${PNPM_REGISTRY} && npm i -g pnpm@11.24.0
WORKDIR /app

# 依赖层缓存：先只拷清单
# 2026-10-22：必须带 tsconfig.base.json——各包 tsconfig 都 extends 它，
# 漏拷会让 tsup 的 dts 构建报 TS5083 直接失败（实测）。
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/api-contracts/package.json packages/api-contracts/
COPY packages/money-core/package.json packages/money-core/
COPY client/package.json client/
RUN pnpm install --frozen-lockfile

# 源码与构建（client build = vue-tsc --noEmit && vite build，类型检查随构建执行）
COPY packages/api-contracts packages/api-contracts/
COPY packages/money-core packages/money-core/
COPY client client/
RUN pnpm --filter @butler/money-core build \
  && pnpm --filter @butler/api-contracts build \
  && pnpm --filter @butler/client build

# ---- 运行阶段：nginx-unprivileged（非 root，监听 8080）----
FROM ${NGINX_IMAGE}
# 安全头与反代规则（含 /api → server:3000）
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 8080
# nginx-unprivileged 镜像默认 USER 101（nginx），这里显式声明避免被基础镜像变更影响
USER 101
