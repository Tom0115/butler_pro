import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// 视觉回归护栏（2026-10-07 样式架构重立 P1/P2/P3 验收）：关键路由像素级截图比对。
// 与 pro-table 护栏分工：那边自包含 mock 数据测行为，这边测真实页面的视觉形态。
// 前置：真实 dev 环境（client:5700 + server:3300 + PostgreSQL）已在跑——本 config
// 不自起 webServer，直接复用开发中的服务（跑前 docker ps 确认库在线）。
// 数据来源（2026-10-19）：固件项目幂等建好数据集（visual-fixtures.ts，固定标识 + 固定业务日期），
// spec 侧把浏览器时钟钉死在 2026-01-15——初始时把视觉族从「依赖库里恰好有数据」改造成自给自足。
// 登录：setup 项目一次性建立 storageState（visual-auth.json，含凭据已 gitignore），
// 后续项目复用——整轮仅 1 次登录（收敛 API 偶发抖动下的挂起面）。
// 基线更新：pnpm e2e:visual --update-snapshots——仅在有意变更或开发库被重置时，等价重构的
// 验收标准 = 不更新基线全绿（diff 零）。
// __dirname 而非 import.meta：playwright 按包类型把 config 转译为 CJS，import.meta 不可用
const STATE_PATH = join(__dirname, 'visual-auth.json');

export default defineConfig({
  testDir: '.',
  outputDir: '../out-visual',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  // 真实 dev 环境偶发请求抖动重试一次；像素 diff 属确定性失败，重试不会掩盖真差异
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5700',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
    // 渲染确定化（2026-10-10）：禁 LCD 子像素抗锯齿 + 固定色彩配置 + 禁 GPU——Windows 下
    // GPU/进程差异会让同字体同布局的文本 AA 逐像素漂移（肉眼不可见、0.01 比例随机翻面，
    // 曾致 sale-list 7829px 级 flake）。灰度 AA 后同帧恒等；基线须在此参数下重采
    launchOptions: {
      args: [
        '--disable-lcd-text',
        '--force-color-profile=srgb',
        '--disable-gpu',
        // 禁局部光栅（2026-10-17 补）：数据到手时机不同 → 重绘区域不同 → 跨该区域的弧边
        // 覆盖率取整差 1/255（实测 sale-items-pane 圆角 44px、product-import-modal 37px、
        // sale-pos 线交 37px 级同码跨跑漂移；其余页恒等）。禁局部光栅后弧边覆盖逐跑一致。
        '--disable-partial-raster',
      ],
    },
  },
  // 基线路径模板：去掉默认的 {projectName} 段——引入 setup/visual 双项目后默认名会
  // 变成 login-visual-win32.png，与既有基线（login-win32.png）脱节
  snapshotPathTemplate: '{testDir}/visual.spec.ts-snapshots/{arg}-{platform}{ext}',
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    // 固件项目：在基线之前确保数据集存在（幂等）。与基线分项目而非并入 setup 的原因——
    // 登录失败与造数据失败是两类问题，分开报错定位更快
    {
      name: 'fixtures',
      testMatch: /fixtures\.setup\.ts/,
      dependencies: ['setup'],
      use: { storageState: STATE_PATH },
    },
    {
      name: 'visual',
      testMatch: /visual\.spec\.ts/,
      dependencies: ['fixtures'],
      use: { storageState: STATE_PATH },
    },
  ],
});
