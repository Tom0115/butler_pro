import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 销售列表检索语义护栏（2026-10-08）：锁定全文检索的端到端契约——多词 AND、
// 大小写不敏感（splitKeywords 归一 vs 单头原大小写，曾静默漏配）、跨维交叉
//（单号词×商品词）、零命中、隐藏作废联动。与视觉护栏同前置：复用真实 dev
// 环境（client:5700 + server:3300 + PG），不自起 webServer。
// 数据自建自清：beforeAll 建两张锚点单（一张后即作废），token 每轮唯一（防上轮
// 残留串数），afterAll 作废收尾。登录态走 setup 项目一次建立（同 visual 模式）。
const STATE_PATH = join(__dirname, 'sale-search-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-sale-search',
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
      name: 'sale-search',
      testMatch: /sale-search\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
