import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freezeClock, type VisualFixtureIds } from './visual-fixtures';

// 关键路由视觉基线（全覆盖：主干列表 + 单据详情 + 表单）。
// 数据来源（2026-10-19 B1-pre 起）：不再依赖「开发库里恰好有数据」——fixtures 项目按固定标识
// 幂等建好固件数据集（e2e/visual/visual-fixtures.ts），并由 page.clock 把浏览器「今天」钉死在
// 2026-01-15：日期窗/快捷项默认值不再随真实日期漂移，跨天不再需要重采基线。
// 登录态由 auth.setup.ts 建立（见其注释），本文件不登录——token 经 storageState 注入。
// 基线更新：pnpm e2e:visual --update-snapshots。触发条件只有两类：①有意变更样式/结构；
// ②开发库被重置（固件重建必然改单号与服务端时间戳，属固有，重跑固件后重采一次即可）。

const IDS: VisualFixtureIds = JSON.parse(
  readFileSync(join(__dirname, 'visual-fixtures.json'), 'utf8'),
);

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
  // 冻结时钟：页面里的「今天」恒为 FIXED_NOW，日期窗默认值/快捷项选中态逐轮恒等
  await freezeClock(page);
  // 冻结动画与光标：过渡/闪烁（骨架 shimmer、naive 过渡、输入光标）都是像素级
  // 非确定性来源，冻结在终态后同一页面两次截图恒等
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent =
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
    document.documentElement.append(style);
  });
});

// ---------------- 无数据依赖 ----------------

test('登录页', async ({ page }) => {
  await page.goto('/login');
  await settle(page);
  await expect(page).toHaveScreenshot('login.png');
});

test('统一表格演示页（token 密度最高）', async ({ page }) => {
  await page.goto('/dev/pro-table');
  await settle(page, 600);
  await expect(page).toHaveScreenshot('dev-pro-table.png');
});

// ---------------- 销售域 ----------------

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
  // 点序号格（非链接、非操作列、非状态格）触发行点击——单号链接会进整页详情；操作列自带
  // .stop；状态格是 n-tag，实测其内层 span 吞掉点击、不冒泡到行（真实点击亦如此），
  // 故取序号格这个「空白命中区」最稳
  await page.locator('tbody tr').first().locator('td.pt-idx').click();
  await page.waitForSelector('.sale-items-pane');
  await settle(page, 600);
  await expect(page).toHaveScreenshot('sale-items-pane.png');
});

test('退货单列表', async ({ page }) => {
  await page.goto('/sale/return-list');
  await settle(page);
  await expect(page).toHaveScreenshot('return-list.png');
});

test('退货单详情（经列表单号链接进入）', async ({ page }) => {
  await page.goto('/sale/return-list');
  await settle(page);
  await page.getByText(/^TH\d{8}-\d+$/).first().click();
  await page.waitForURL(/\/sale\/return-detail\/\d+/);
  await settle(page);
  await expect(page).toHaveScreenshot('return-detail.png');
});

// ---------------- 商品 / 库存域 ----------------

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

test('出入库流水', async ({ page }) => {
  // 该页无日期窗、默认列全量行 → 开发库任何新增流水都会顶翻基线（refactor-backlog §4
  // 残余暴露）。按固件商品名前缀收窄后再截图：只列视觉固件自己的流水，对"库里多出来
  // 的东西"免疫；断言面仍是完整的列结构/合计/交互外观。
  // 用 URL 深链直达筛选态（Records.vue 读 route.query.keyword 初始化）而非 fill：
  // 首启列宽量宽吃的是首屏数据，fill 时量宽已按全量首页量过（坑 70 同族——库里新增
  // 更宽的备注/商品名流水会把列撑宽 1px，筛选后的行也整体位移）
  await page.goto('/inventory/records?keyword=' + encodeURIComponent('视觉基线'));
  await settle(page);
  await expect(page).toHaveScreenshot('inventory-records.png');
});

test('盘点单列表', async ({ page }) => {
  await page.goto('/inventory/stocktake');
  await settle(page);
  await expect(page).toHaveScreenshot('stocktake-list.png');
});

test('盘点单详情', async ({ page }) => {
  await page.goto(`/inventory/stocktake/${IDS.stocktake}`);
  await settle(page);
  await expect(page).toHaveScreenshot('stocktake-detail.png');
});

// ---------------- 进货 / 资金域 ----------------

test('进货单列表', async ({ page }) => {
  await page.goto('/purchase/list');
  await settle(page);
  await expect(page).toHaveScreenshot('purchase-list.png');
});

test('收款单列表', async ({ page }) => {
  await page.goto('/fund/payment/list');
  await settle(page);
  await expect(page).toHaveScreenshot('payment-list.png');
});

test('客户列表', async ({ page }) => {
  await page.goto('/customer');
  await settle(page);
  await expect(page).toHaveScreenshot('customer-list.png');
});

test('客户对账单（带 customerId 进入）', async ({ page }) => {
  await page.goto(`/customer/statement?customerId=${IDS.customerA}`);
  await settle(page);
  await expect(page).toHaveScreenshot('customer-statement.png');
});

// ---------------- 报表 / 系统 ----------------

// /system/user（用户管理）暂不立基线 —— 2026-10-19 实测排除，理由可复现：
// 该页「最近登录」列的内容 = admin 本轮登录时间戳，逐轮必变；而 ProTable 首启列宽基线按
// **内容量宽**（ProTable.vue 的 autoBaseline → setBaselineWidths），时间戳数字字形宽度逐轮
// 差几像素 → 该列实宽逐轮差 → 其后唯一的弹性列（备注，minWidth 120）整体水平位移 3px
// （实测两轮：备注表头 722..739 vs 725..742，其余各列逐像素恒等）→ 基线必翻面。
// 已试两条路都不通：①遮罩时间格——遮罩框按元素盒量，其宽度本身逐轮变（639px 漂移）；
// ②筛到固件用户——首屏仍先拉全量列表，量宽取到的还是 admin 行。
// 要立基线须先改 ProTable 量宽口径（固定宽为准）或让视觉族复用未过期登录态（消除时间戳
// 漂移），两者都属后续块，已记入 docs/refactor-backlog.md。

test('销售报表', async ({ page }) => {
  await page.goto('/report/sales');
  await settle(page);
  await expect(page).toHaveScreenshot('report-sales.png');
});

test('库存变动汇总', async ({ page }) => {
  // 注意：本页口径按 inventory_records.created_at（服务端实时时间戳）过滤，而冻结时钟只钉前端。
  // 冻结月（2026-01）内没有服务端戳的流水 → 各变动列恒为 0；本基线只锁列结构/对齐/加粗末列，
  // 不锁数值。要锁数值需服务端可注入时间，暂不做（见 docs/refactor-backlog.md B1 备注）
  await page.goto('/report/inventory-summary');
  await settle(page);
  await expect(page).toHaveScreenshot('report-inventory-summary.png');
});
