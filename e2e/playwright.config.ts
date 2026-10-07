import { defineConfig } from '@playwright/test';

// e2e 用例（运行：pnpm e2e [文件名关键字]）：
// - entry-table.spec.ts：经演示页 /dev/entry-table 自包含（mock 数据免后端免登录），
//   webServer 自动起独立 vite 实例（5720 + strictPort，不与开发中的 dev server 冲突），可随时独立跑。
//   端口原 5180，2026-09-24 撞 Windows 动态保留段（EACCES，坑 ⑥——排除区间随重启漂移，
//   当时 5141-5240 含 5180；2026-09-26 又撞 5533-5632 含 5620）；2026-09-26 起与 dev:5700 相邻用 5720
// - 真实业务闭环用例（登录→建商品→…→核对报表）待 M7 编写：届时需手动前置起 server:3000 +
//   PostgreSQL + client dev server，webServer 配置按需调整（2026-09-22 删除旧框架遗留的 full-flow.spec.ts）
export default defineConfig({
  testDir: '.',
  // visual/ 是独立 config 的另一套护栏（真实 dev 环境视觉回归），不归本 config 管
  testIgnore: /visual/,
  outputDir: 'out',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5720',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'pnpm --filter @butler/client exec vite --port 5720 --strictPort',
    url: 'http://localhost:5720/dev/entry-table',
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
