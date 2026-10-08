import { test, expect, type Page } from '@playwright/test';

// 销售列表全文检索语义锁定（2026-10-08 定稿契约）：主搜索框空格分词多词 AND，
// 每词命中 = 单头（单号/客户/发票号，大小写不敏感）或任意明细行（行级/档案
// search_text 含拼音），同单全词满足。本 spec 锁五条端到端不变量：
// 商品维度唯一词 / 单号小写（insensitive 回归位）/ 跨维交叉 AND / 零命中 /
// 隐藏作废联动。锚点单自建自清（自定义行不动物库存），token 每轮唯一防残留串数。

const runId = String(Date.now() % 100000);
const tokenA = `e2esrch${runId}a`; // 有效锚点单的自定义行名内嵌唯一词
const tokenB = `e2esrch${runId}b`; // 作废锚点单

// 页内带登录态调 API（token 在 localStorage，storageState 已恢复）
async function api(page: Page, path: string, body: unknown): Promise<{ code: string; data: any }> {
  return page.evaluate(
    async ({ p, b }) => {
      const auth = JSON.parse(localStorage.getItem('butler-auth') || '{}');
      const res = await fetch(`/api${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify(b),
      });
      return res.json();
    },
    { p: path, b: body },
  );
}

async function createAnchor(page: Page, token: string): Promise<{ id: number; orderNo: string }> {
  const today = new Date().toISOString().slice(0, 10);
  const r = await api(page, '/sale/create', {
    customerId: null,
    saleDate: today,
    remark: 'e2e 检索语义锚点单（自动清理）',
    discountAmount: '0',
    items: [
      { productId: null, name: `${token}锚点`, qty: '1', unitPrice: '1', unit: '个', spec: null, discountRate: 100, taxRate: 0, remark: null },
    ],
  });
  expect(r.code).toBe('OK');
  return { id: r.data.id, orderNo: r.data.orderNo };
}

async function searchMainBox(page: Page, text: string): Promise<void> {
  // 主搜索框定位用 /商品/ 子串——placeholder 文案会随手改（如"单号/客户/商品/编码/发票号"），
  // 锚定语义词比锚定全文稳
  const input = page.getByPlaceholder(/商品/);
  await input.fill(text);
  await input.press('Enter');
}

function rows(page: Page) {
  return page.getByRole('table', { name: '销售单列表' }).locator('tbody tr');
}

test.describe.serial('销售列表全文检索语义', () => {
  let anchorA: { id: number; orderNo: string };

  // 锚点自建（Playwright 的 page 是 per-test fixture，进不了 beforeAll——建单/清场
  // 各占一个用例位，serial 保序）
  test('锚点准备：建两张单（B 即作废作对照）', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    anchorA = await createAnchor(page, tokenA);
    const b = await createAnchor(page, tokenB);
    const r = await api(page, '/sale/cancel', { id: b.id, cancelReason: 'e2e 检索锚点 B（作废对照）' });
    expect(r.code).toBe('OK');
  });

  test('商品维度：明细行唯一词命中（行级 searchText）', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    await searchMainBox(page, tokenA);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(anchorA.orderNo);
  });

  test('单号小写命中（大小写不敏感回归位：XS… 大写存/小写查）', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    await searchMainBox(page, anchorA.orderNo.toLowerCase());
    await expect(rows(page).filter({ hasText: anchorA.orderNo })).toHaveCount(1);
  });

  test('跨维交叉：单号词 × 商品词 同单 AND', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    await searchMainBox(page, `${anchorA.orderNo.toLowerCase()} ${tokenA}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(anchorA.orderNo);
  });

  test('零命中：不存在的词返回空', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    await searchMainBox(page, 'zzz不存在的词q9');
    await expect(rows(page)).toHaveCount(0);
  });

  test('隐藏作废联动：作废锚点默认不可见，反选即现', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    await searchMainBox(page, tokenB);
    // 默认勾选"隐藏作废"：B 已作废 → 零行（这正是检索 × 视图态的组合语义）
    await expect(rows(page)).toHaveCount(0);
    await page.getByText('隐藏作废单据').click();
    await expect(rows(page)).toHaveCount(1);
  });

  test('锚点清理：A 作废收尾', async ({ page }) => {
    // 先导航到应用域（about:blank 下 localStorage 拒绝访问）
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    const r = await api(page, '/sale/cancel', { id: anchorA.id, cancelReason: 'e2e 检索锚点 A 清理' });
    expect(r.code).toBe('OK');
  });
});
