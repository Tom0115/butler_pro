# @butler/client

新前端空壳。旧前端已冻结到 `legacy-client/`，仅作只读参考。

## 当前范围

- Vue 3 + TypeScript + Vite + Vue Router + Pinia
- 仅 `/` 占位页
- 不含设计系统、组件库、API 封装与业务页面

## 命令

```bash
pnpm --filter @butler/client dev
pnpm --filter @butler/client build
pnpm --filter @butler/client typecheck
pnpm --filter @butler/client lint
pnpm --filter @butler/client test
```

## 开发约定

- 端口 5700，`strictPort: true`
- `/api` 代理到 `http://localhost:3300`，可用 `VITE_API_TARGET` 覆盖

## 说明

设计系统与 antdv-next 主题适配已清空；历史实现见 `legacy-client/` 与 git 历史。
