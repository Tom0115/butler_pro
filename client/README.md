# @butler/client

新前端。旧前端已冻结到 `legacy-client/`，仅作只读参考，不再参与 workspace、安装、lint、typecheck、build 与部署。

## 已接入

- Vue 3 + TypeScript + Vite + Vue Router + Pinia + Tailwind CSS v4
- 设计系统：`src/styles/tokens/` + 生成管线（`pnpm tokens:build`）
- 组件库：`antdv-next`，主题适配层在 `src/styles/antdv/`
- 按需加载：`unplugin-vue-components` + `@antdv-next/auto-import-resolver`
- 路由：`/` 占位页、`/dev/theme` 主题矩阵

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
- 设计 token 改动后跑 `pnpm tokens:build`，守卫会检查生成物新鲜度
- 弱填充用 `surfaceMuted` / `colorFillTertiary`；交互 hover 用 `controlHoverBg` / `controlItemBgHover`，禁止把弱填充当 hover
- 业务状态标签统一走 `src/components/status/StatusTag.vue`，不要使用 AntD 预设状态色名

## 后续

API 封装、登录/守卫、布局与 ProTable 在下一阶段接入；`antdv-next` 的 Table 不接入，ProTable 仍是唯一表格。
