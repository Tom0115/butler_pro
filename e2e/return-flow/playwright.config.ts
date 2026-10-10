import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 退货流程业务契约护栏（2026-10-10）：锁定灵活退货模型的端到端不变量——
// 无关联退货回增 / 超退两段式（拒 + confirmOverReturn 放行）/ 编辑冲正重出（库存逐步
// 断言 + 乐观锁 + printed 复位）/ 自定义行只退钱不动库存 / 退货全文检索 / 作废冲正
// 完备收口。与 sale-search 同前置：复用真实 dev 环境（client:5700 + server:3300 + PG），
// 不自起 webServer。锚点商品/单据自建自清（收尾作废全部单据、库存复原断言），token
// 每轮唯一防残留串数。登录态走 setup 项目一次建立（同 visual/sale-search 模式）。
const STATE_PATH = join(__dirname, 'return-flow-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-return-flow',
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
      name: 'return-flow',
      testMatch: /return-flow\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
