import { defineConfig } from '@playwright/test';

// 视觉回归护栏（2026-10-07 样式架构重构 P1/P2 验收）：关键路由像素级截图比对。
// 与 pro-table 护栏分工：那边自包含 mock 数据测行为，这边测真实页面的视觉形态。
// 前置：真实 dev 环境（client:5700 + server:3300 + PostgreSQL）已在跑——本 config
// 不自起 webServer，直接复用开发中的服务（跑前 docker ps 确认库在线）。
// 基线更新：pnpm e2e:visual --update-snapshots——仅在有意变更时，等价重构的
// 验收标准 = 不更新基线全绿（diff 零）。
export default defineConfig({
  testDir: '.',
  outputDir: '../out-visual',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  // 真实 dev 环境偶发请求抖动（登录/API 瞬时挂起）重试一次；像素 diff 属确定性失败，
  // 重试不会掩盖真差异
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5700',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
});
