import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 写路径业务契约护栏（2026-10-24）：补齐主数据与单据写路径的端到端覆盖——
// 客户/商品/单位/品牌的 create+update 主干、重复拒（唯一性 + 大小写变体预检）、
// 进货单 create 入库 → cancel 冲正、收款单 create 记账 → cancel 复原、
// 收款组合校验（负款带优惠拒 / 双零拒）、编辑契约已 omit initialQty（库存不动）。
// 断言以 API + 库存/余额数字为准（业务契约层），与 return-flow 同前置：复用真实
// dev 环境（client:5700 + server:3300 + PG），不自起 webServer。
// 锚点固定身份复用（商品 WP-E2E / 客户/单位/品牌固定名），防视觉基线行漂移；
// 单据锚点真实日期落在视觉冻结窗（2026-01-15）之外，不进单据类基线。
const STATE_PATH = join(__dirname, 'write-paths-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-write-paths',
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
      name: 'write-paths',
      // 允许 write-paths-<主题>.spec.ts 追加同族护栏（前端校验通路等），
      // 但它们与主 spec 共用同一份登录态与串行语义，仍是同一个 project——
      // 新开 project/config 就要同步维护主 config 的 testIgnore 手工清单（坑 103）。
      // 注：域名可含连字符，字符类必须带 `-`，只写 \w+ 会漏掉 write-paths-a-b.spec.ts
      testMatch: /write-paths[\w-]*\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
