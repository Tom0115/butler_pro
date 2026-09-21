import { defineConfig } from '@playwright/test';

// e2e 用例分两类（运行：pnpm e2e [文件名关键字]）：
// - entry-table.spec.ts：经演示页 /dev/entry-table 自包含（mock 数据免后端免登录），
//   webServer 自动起独立 vite 实例（5180 + strictPort，不与开发中的 dev server 冲突），可随时独立跑
// - full-flow.spec.ts：真实业务闭环（登录→建商品→…→核对报表），需手动前置起 server:3000 +
//   PostgreSQL + client dev server（该 spec 为 React 时代遗留待重写，当前不可运行）
export default defineConfig({
  testDir: '.',
  outputDir: 'out',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5180',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'pnpm --filter @butler/client exec vite --port 5180 --strictPort',
    url: 'http://localhost:5180/dev/entry-table',
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
