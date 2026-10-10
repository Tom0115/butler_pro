import { test, expect } from '@playwright/test';

// 关键路由视觉基线。数据取自开发库（今日/本月视图），同一自然日内基线稳定；
// 跨天日期位漂移属预期，届时更新基线。登录态由 auth.setup.ts 建立（见其注释），
// 本文件不登录——token 经 storageState 注入，admin 密码只在 setup 中只读使用。

// 通用收尾等待：网络静默 + 字体确定态（fontsource 可变字重加载影响字形抗锯齿）+ 少量渲染缓冲
async function settle(page: import('@playwright/test').Page, ms = 400) {
  await page.waitForLoadState('networkidle');
  // webfont 竞态兜底（2026-10-10，sale-list 7829px 翻面 flake 根因）：fonts.ready 只等
  // "采样时刻已挂起"的加载——Inter Variable（拉数字体，数字宽度与回退栈差 ~7%）首帧后才
  // 发起请求时 ready 已空跑解析，截图落在回退字体帧（销售日期截断位漂移一个字符）。显式
  // load() 全部声明面再等 ready，把字体从竞态变成确定态
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((f) => f.load().catch(() => undefined)));
    await document.fonts.ready;
  });
  await page.waitForTimeout(ms);
}

test.beforeEach(async ({ page }) => {
  // 冻结动画与光标：过渡/闪烁（骨架 shimmer、naive 过渡、输入光标）都是像素级
  // 非确定性来源，冻结在终态后同一页面两次截图恒等
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent =
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
    document.documentElement.append(style);
  });
});

test('登录页', async ({ page }) => {
  await page.goto('/login');
  await settle(page);
  await expect(page).toHaveScreenshot('login.png');
});

test('首页 Dashboard（echarts）', async ({ page }) => {
  await page.goto('/');
  await page.waitForSelector('canvas');
  // echarts 动画是 JS 驱动的 canvas 绘制，CSS 冻结管不到；等足动画时长（默认 ~1s
  // 缓动）再截，否则截图落在动画尾段、线条/文字抗锯齿逐帧漂移（差异 ~0.2% 且逐次不同）
  await page.waitForTimeout(2200);
  await expect(page).toHaveScreenshot('dashboard.png');
});

test('销售开单 POS', async ({ page }) => {
  await page.goto('/sale/pos');
  await settle(page, 600);
  await expect(page).toHaveScreenshot('sale-pos.png');
});

test('销售单列表', async ({ page }) => {
  await page.goto('/sale/list');
  await settle(page);
  await expect(page).toHaveScreenshot('sale-list.png');
});

test('销售单详情（经列表单号链接进入）', async ({ page }) => {
  await page.goto('/sale/list');
  await settle(page);
  await page.getByText(/^XS\d{8}-\d+$/).first().click();
  await page.waitForURL(/\/sale\/detail\/\d+/);
  await settle(page);
  await expect(page).toHaveScreenshot('sale-detail.png');
});

test('销售商品明细底窗（行点击主从联动）', async ({ page }) => {
  await page.goto('/sale/list');
  await settle(page);
  // 点状态格（非链接非操作列）触发行点击——单号链接会进整页详情
  await page.getByText('已出库', { exact: true }).first().click();
  await page.waitForSelector('.sale-items-pane');
  await settle(page, 600);
  await expect(page).toHaveScreenshot('sale-items-pane.png');
});

test('商品列表（分类面板 + 表格）', async ({ page }) => {
  await page.goto('/product/list');
  await settle(page);
  await expect(page).toHaveScreenshot('product-list.png');
});

test('商品导入弹层', async ({ page }) => {
  await page.goto('/product/list');
  await settle(page);
  await page.getByRole('button', { name: '导入' }).first().click();
  await settle(page, 300);
  await expect(page).toHaveScreenshot('product-import-modal.png');
});

test('实时库存', async ({ page }) => {
  await page.goto('/inventory/stock');
  await settle(page);
  await expect(page).toHaveScreenshot('inventory-stock.png');
});

test('销售报表', async ({ page }) => {
  await page.goto('/report/sales');
  await settle(page);
  await expect(page).toHaveScreenshot('report-sales.png');
});

test('统一表格演示页（token 密度最高）', async ({ page }) => {
  await page.goto('/dev/pro-table');
  await settle(page, 600);
  await expect(page).toHaveScreenshot('dev-pro-table.png');
});
