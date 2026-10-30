import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 商品分类域 GUI 合同护栏（2026-10-30）：锁分类面板的用户可见行为——
// 面板骨架（收起/展开/拖宽/搜索过滤/查看-编辑态/虚拟节点）、新建（层级封顶/同级重名/
// 末位序号/审计）、编辑（改名/换父/防环/深度/版本冲突/no-op 不落库）、删除（子级/
// 引用/版本/选中回落）、排序（同级拖拽/version 自增/跨父忽略/结构变化）、列表联动
// （子树筛选/未分类哨兵/写操作后筛选不被重置）、商品侧联动（表单级联/导入路径/未分类计数）、
// 权限与异常文案。
//
// 与 write-paths / brand-rules 同前置：复用真实 dev 环境（client:5700 + server:3300 +
// PostgreSQL），不自起 webServer；锚点自建自清（`e2e-cat-<ts>-` 前缀），破坏性操作
// 只碰本次自建的临时数据（AGENTS「GUI 自检」用户约束）。
const STATE_PATH = join(__dirname, 'category-rules-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-category-rules',
  timeout: 90_000,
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
      name: 'category-rules',
      testMatch: /(category-rules|category-linkage)\.spec\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
  ],
});
