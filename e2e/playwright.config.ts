import { defineConfig } from '@playwright/test';

/**
 * 全流程 GUI 自动化（9.6 / M7）：真实业务闭环
 * 登录 → 建商品 → 采购入库 → 销售出库 → 退换货 → 盘点 → 收付款 → 核对报表数字。
 * 前置：dev 环境已起（client 5600 / server 3000，PostgreSQL 可用，admin 密码正确）。
 * 运行：pnpm e2e
 */
export default defineConfig({
  testDir: '.',
  outputDir: 'out',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5600',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
});
