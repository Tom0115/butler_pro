import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// POS 开票列开关回归护栏（2026-10-09）：开票按钮（columns 增删通道）×配置展示列
//（columnVisibility 持久化通道）的通道冲突——税率/税额列显隐归开票模式独占
//（hideable:false 关偏好通道）、存量受害 localStorage 由 loadCols 读取过滤自动愈合。
// 与 sale-search 同前置：复用真实 dev 环境（client:5700 + server:3300 + PG），
// 不自起 webServer；空表操作，零数据、零清理。登录态走 setup 项目一次建立。
const STATE_PATH = join(__dirname, 'pos-tax-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-pos-tax',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5700',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'pos-tax',
      testMatch: /pos-tax\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
