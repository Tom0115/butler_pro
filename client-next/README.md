# @butler/client-next

新前端空壳。当前只验证工具链与启动/构建链路，不含 UI 组件库、设计系统、API 封装与任何业务页面。

## 范围

- Vue 3 + TypeScript + Vite + Vue Router + Pinia + Tailwind CSS v4
- 只有一个占位路由 `/`
- 不依赖 `naive-ui`、`antdv-next`、`reka-ui`、`@butler/api-contracts`

## 命令

```bash
pnpm --filter @butler/client-next dev
pnpm --filter @butler/client-next build
pnpm --filter @butler/client-next typecheck
pnpm --filter @butler/client-next lint
```

## 开发约定

- 端口 5701（旧前端占 5700），`strictPort: true`
- `/api` 代理到 `http://localhost:3300`，可用 `VITE_API_TARGET` 覆盖
- 根 `pnpm dev` 会同时启动旧前端与新空壳；只起新壳用上面的 filter 命令

## 后续

设计系统（tokens + 生成管线 + Tailwind 语义桥）与组件库选型在下一阶段接入；切换为正式前端时再原子替换 `client/`。
