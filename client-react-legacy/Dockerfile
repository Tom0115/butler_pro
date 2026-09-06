# butler-pro client 生产镜像（构建上下文 = 仓库根目录）

ARG NODE_IMAGE=node:24-alpine
ARG NGINX_IMAGE=nginx:1.27-alpine
ARG PNPM_REGISTRY=https://registry.npmmirror.com

FROM ${NODE_IMAGE} AS build
RUN npm config set registry ${PNPM_REGISTRY} && npm i -g pnpm@11.24.0
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/api-contracts/package.json packages/api-contracts/
COPY client/package.json client/
RUN pnpm install --frozen-lockfile
COPY packages/api-contracts packages/api-contracts/
COPY client client/
# client build = tsc --noEmit && vite build（类型检查随构建执行）
RUN pnpm --filter @butler/api-contracts build && pnpm --filter @butler/client build

FROM ${NGINX_IMAGE}
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 80
