import { defineConfig } from '@playwright/test';

// e2e 用例（运行：pnpm e2e [文件名关键字]）：
// - pro-table.spec.ts：经演示页 /dev/pro-table 自包含（mock 数据免后端、占位 auth 免登录），webServer
//   自动起独立 vite 实例（5720 + strictPort，与 dev:5700 相邻以避开 Windows 动态保留段，坑 ⑥），
//   可随时独立跑（58 用例 = entry 29 + display 29）。
// - sale-search / return-flow / pos-tax 三族是真实业务护栏（登录 → 建数 → 核对），各自有独立 config 与
//   script（pnpm e2e:*），需真实 dev 环境（server:3300 + client:5700 + PostgreSQL）；不加关键字时本
//   config 会把它们的 spec 一并收进来，而本 config 的 baseURL 指向自包含实例——那三族一律用各自 script 跑。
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
    url: 'http://localhost:5720/dev/pro-table',
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
