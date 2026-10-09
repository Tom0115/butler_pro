import { expect, test, type Page } from '@playwright/test';

// POS 开票列开关 × 配置展示列的通道冲突回归（2026-10-09 用户复现定稿）：
// 税率/税额列显隐归开票模式独占（Pos.vue 的 columns 增删通道），面板偏好通道对两列
// 禁勾（hideable:false，引擎 toggleColumn 双防线）；受害存量 localStorage
//（hidden 落盘含税列——bug 时期的持久化）由 table-persistence loadCols 的
// hideable 过滤自动愈合，无需数据迁移。空表操作，零数据、零清理。

const COLS_KEY = 'butler-entry-table-cols:sale-pos';

async function headers(page: Page): Promise<string[]> {
  return (await page.getByRole('table', { name: '销售明细' }).locator('thead th').allInnerTexts()).map(
    (t) => t.trim(),
  );
}

async function hasTaxCols(page: Page): Promise<boolean> {
  const hs = await headers(page);
  return hs.includes('税率') && hs.includes('税额');
}

test('开票点亮税列：面板中两列禁勾（显隐归开票模式独占）、强制点击不落盘', async ({ page }) => {
  // 净态起步（清可能的残留定制）
  await page.addInitScript((k) => localStorage.removeItem(k), COLS_KEY);
  await page.goto('/sale/pos');
  await expect.poll(() => hasTaxCols(page)).toBe(false); // 默认收起

  // 点开票 → 税率/税额列进表（columns 通道）
  await page.getByRole('button', { name: '开票' }).click();
  await expect.poll(() => hasTaxCols(page)).toBe(true);

  // 面板：两列 checkbox 禁用（hideable:false）；强制点击无效、不落盘（引擎侧防线）
  await page.locator('button[aria-label="配置展示列"]').click();
  await expect(page.locator('.col-settings-panel')).toBeVisible();
  const taxRateBox = page.locator('.col-settings-row[data-key="taxRate"] .n-checkbox');
  await expect(taxRateBox).toHaveClass(/n-checkbox--disabled/);
  await expect(page.locator('.col-settings-row[data-key="taxAmount"] .n-checkbox')).toHaveClass(
    /n-checkbox--disabled/,
  );
  await taxRateBox.click({ force: true });
  await page.waitForTimeout(300);
  const stored = await page.evaluate((k) => localStorage.getItem(k), COLS_KEY);
  const hidden: string[] = stored ? (JSON.parse(stored).hidden ?? []) : [];
  expect(hidden).not.toContain('taxRate');
  expect(hidden).not.toContain('taxAmount');
});

test('存量坏状态自动愈合：hidden 落盘含税列时开票点亮仍生效（loadCols 读取过滤）', async ({ page }) => {
  // 模拟受害存量：bug 时期面板藏税列的落盘（hidden 含税列压住每次模式点亮）
  await page.addInitScript(
    (k) =>
      localStorage.setItem(k, JSON.stringify({ order: [], hidden: ['code', 'brand', 'taxRate', 'taxAmount'] })),
    COLS_KEY,
  );
  await page.goto('/sale/pos');
  await expect.poll(() => hasTaxCols(page)).toBe(false); // 默认收起（模式关，列不在 columns）

  // 点开票 → 税列出现（修复位：坏 hidden 被 hideable 过滤，不再压住模式点亮）
  await page.getByRole('button', { name: '开票' }).click();
  await expect.poll(() => hasTaxCols(page)).toBe(true);

  // 再点（模式关，空表无非零税行直收）→ 列收起，columns 通道进退正常
  await page.getByRole('button', { name: '开票' }).click();
  await expect.poll(() => hasTaxCols(page)).toBe(false);
});
