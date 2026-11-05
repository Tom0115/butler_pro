import { defineConfig } from '@playwright/test';

// e2e 用例（运行：pnpm e2e [文件名关键字]）：
// - pro-table.spec.ts：经演示页 /dev/pro-table 自包含（mock 数据免后端、占位 auth 免登录），webServer
//   自动起独立 vite 实例（5720 + strictPort，与 dev:5700 相邻以避开 Windows 动态保留段，坑 ⑥），
//   可随时独立跑（58 用例 = entry 29 + display 29）。
// - visual / sale-search / return-flow / pos-tax / brand-rules / write-paths / category-rules / unit-rules 八族是真实业务护栏
//   （登录 → 建数 → 核对 / 视觉回归），各有独立 config 与 script（pnpm e2e:*），需真实 dev 环境
//   （server:3300 + client:5700 + PostgreSQL）；本 config 用 testIgnore 排除它们，
//   `pnpm e2e` 只跑 pro-table（不带关键字也不会误跑那八族）。
export default defineConfig({
  testDir: '.',
  // 七族各有独立 config（真实 dev 环境），不归本 config 管；新增一族必须同步登记这里（坑 103）
  testIgnore: /visual|sale-search|return-flow|pos-tax|brand-rules|write-paths|category-rules|unit-rules/,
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
    url: 'http://localhost:5720/dev/pro-table',
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
