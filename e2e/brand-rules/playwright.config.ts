import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 品牌域业务契约护栏（2026-10-24）：锁品牌管理的六条不变式——改名与引用商品
// searchText 同事务重算（档案检索新旧名切换）、行级快照冻结（历史单据品牌名与行级
// 检索不随改名回填）、停用引用语义（新引用拒 BRAND_DISABLED / 编辑沿用放行）、
// 删除双防线（引用计数预检 IN_USE 可读文案 + 无引用可删）、
// 锚点幂等（找到即复用不重复建）。
// 另锁商品编辑差量契约（2026-10-24 收敛）：不传=不改（品牌/别名/规格/下限不被静默
// 清空）+ 显式 null=清空。
// 这些是品牌域文件（dictionaries/brand.service / row-delete / batch-delete / batch-status / product-reference 等）的前置裁判：改动前先让全部不变式有自动化看守。
// 与 write-paths 同前置：复用真实 dev 环境，不自起 webServer；锚点自建自清。
const STATE_PATH = join(__dirname, 'brand-rules-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-brand-rules',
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
      name: 'brand-rules',
      testMatch: /brand-rules\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
