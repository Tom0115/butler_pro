import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 单位域护栏（2026-11-05）：Unit.vue 独立页与品牌域同构（2026-11-26 拆出），
// 但单位没有 ensure / 备注 / 拼音检索，且删除必须带行上的 version。这里锁
// 「页面 + 单位端点」链上最容易回归的语义：空保存不发请求、行内启停只翻状态不发全量、
// 版本冲突给两条真会换状态的路、批量启停按 skipped 原因如实提示、停用引用拒与
// 编辑沿用放行、删除 IN_USE 拦截、导入路径单位解析行级拒。
// 与 brand-rules 同前置：复用真实 dev 环境（3300/5700），不自起 webServer；锚点自建自清。
const STATE_PATH = join(__dirname, 'unit-rules-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-unit-rules',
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
      name: 'unit-rules',
      testMatch: /unit-rules\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
