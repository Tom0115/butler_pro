import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PRODUCT_STATUS, categoryContracts, productContracts, type CategoryNode } from '@butler/api-contracts';
import { api } from '../helpers/api';
import {
  PREFIX,
  byName,
  createCategory,
  createProduct,
  deleteCategory,
  enterEdit,
  expectToast,
  hoverAction,
  importRows,
  modalOf,
  name,
  nodeByName,
  openList,
  productTotal,
  searchProducts,
  treeOf,
  unitIdOf,
} from './support';

// ---------------------------------------------------------------------------
// 分类 ↔ 商品列表联动（F）与商品侧（G）、错误文案（H）
// 2026-10-30：同一族的第二段（workers=1，顺序执行，见 playwright.config.ts）。
// ---------------------------------------------------------------------------

let ctx: BrowserContext;
let page: Page;
let unitId = 0;
const createdCats: number[] = [];
const createdProducts: number[] = [];

let R1: CategoryNode;
let C1: CategoryNode;
let C2: CategoryNode;
let P1: { id: number; name: string };
let P2: { id: number; name: string };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({
    storageState: 'e2e/category-rules/category-rules-auth.json',
    viewport: { width: 1440, height: 900 },
  });
  page = await ctx.newPage();
  await openList(page);
  unitId = await unitIdOf(page);

  R1 = await createCategory(page, name('FR1'));
  C1 = await createCategory(page, name('FC1'), R1.id);
  C2 = await createCategory(page, name('FC2'), R1.id);
  createdCats.push(R1.id, C1.id, C2.id);

  P1 = await createProduct(page, { name: name('FP1'), categoryId: C1.id, unitId });
  P2 = await createProduct(page, { name: name('FP2'), categoryId: C2.id, unitId });
  createdProducts.push(P1.id, P2.id);
});

test.afterAll(async () => {
  if (!page) return;
  if (createdProducts.length > 0) {
    await api(page, productContracts.productBatchDelete, { ids: createdProducts } as never);
  }
  const all = await treeOf(page);
  const mine = all.filter((n) => createdCats.includes(n.id));
  for (const node of mine.sort((a, b) => (b.parentId == null ? -1 : 1) - (a.parentId == null ? -1 : 1))) {
    await deleteCategory(page, node.id, node.version);
  }
});

/** 侧栏计数与接口一致 */
async function expectTotalMatchesApi(query: Record<string, unknown>): Promise<void> {
  const apiTotal = await productTotal(page, query);
  await expect.poll(async () => {
    const text = (await page.locator('.pt-pager-total').innerText()).replace(/\s+/g, '');
    return Number(text.match(/(\d+)/)?.[1] ?? -1);
  }, { timeout: 15_000 }).toBe(apiTotal);
}

test('A6 面板底部计数 = 接口分类数（不含全部/未分类两个虚拟哨兵）', async () => {
  await openList(page);
  const footer = await page.getByText(/个分类$/).first().innerText();
  const shown = Number(footer.match(/(\d+)/)?.[1]);
  // naive 树是虚拟滚动，DOM 里只有可视行，所以拿接口总数对账
  expect(shown).toBe((await treeOf(page)).length);
});

// =========================== F 列表联动 ===========================

test('F1 选一级分类按子树筛选：total 与接口一致', async () => {
  await openList(page);
  await nodeByName(page, R1.name).click();
  await expect(nodeByName(page, R1.name)).toHaveClass(/selected/);
  await expectTotalMatchesApi({ categoryId: R1.id });
  // 子级两个商品都算进来
  expect(await productTotal(page, { categoryId: R1.id })).toBe(2);
});

test('F2 未分类哨兵 -1 生效：total 与 unreategorized 口径一致', async () => {
  await openList(page);
  await nodeByName(page, '未分类').click();
  await expect(nodeByName(page, '未分类')).toHaveClass(/selected/);
  await expectTotalMatchesApi({ uncategorized: true });
});

test('F3 筛未分类时新建分类不把选择打回「全部」（坑 137）', async () => {
  await openList(page);
  await nodeByName(page, '未分类').click();
  await expect(nodeByName(page, '未分类')).toHaveClass(/selected/);

  await enterEdit(page);
  const n = name('F3');
  await hoverAction(page, R1.name, '加子分类');
  const modal = modalOf(page, '分类名称');
  await modal.locator('input').first().fill(n);
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');
  const saved = await byName(page, n);
  if (saved) createdCats.push(saved.id);

  await expect(nodeByName(page, '未分类')).toHaveClass(/selected/);
  await expect(nodeByName(page, '全部')).not.toHaveClass(/selected/);
});

test('F4 分类筛选 × 关键字组合：先交集再分页', async () => {
  await openList(page);
  await nodeByName(page, R1.name).click();
  await searchProducts(page, P1.name);
  await expect.poll(async () => Number((await page.locator('.pt-pager-total').innerText()).match(/(\d+)/)?.[1] ?? -1), {
    timeout: 15_000,
  }).toBe(1);
  await expect(page.locator('table.pt-table tbody tr', { hasText: P1.name })).toBeVisible();
});

test('F5 点「全部」清空分类筛选', async () => {
  await openList(page);
  await nodeByName(page, R1.name).click();
  await expectTotalMatchesApi({ categoryId: R1.id });

  await nodeByName(page, '全部').click();
  await expect(nodeByName(page, '全部')).toHaveClass(/selected/);
  // 列表默认勾着「隐藏停用商品」，所以对照口径要带 status（库里可能有停用商品）
  await expectTotalMatchesApi({ status: PRODUCT_STATUS.ENABLED });
});

// =========================== G 商品侧 ===========================

/** 打开列表的批量「移至分类」弹窗（需先选一行） */
async function openBatchCategory(productName: string): Promise<void> {
  const row = page.locator('table.pt-table tbody tr', { hasText: productName }).first();
  await row.locator('.n-checkbox').first().click();
  // NButton 在 mousedown 里 focus 自己（坑 136），批量下拉是 hover 触发：先悬停再点选项
  await page.getByRole('button', { name: /批量操作/ }).first().hover();
  await page.locator('.n-dropdown-option').filter({ hasText: '移至分类' }).first().click();
  await expect(modalOf(page, '移至分类')).toBeVisible();
}

/** 级联菜单是虚拟列表：新分类排在末尾，不在可视区就不在 DOM 里，要靠滚轮把它滚出来 */
async function cascaderPick(label: string): Promise<void> {
  const menu = page.locator('.n-cascader-menu').first();
  await menu.hover();
  for (let i = 0; i < 40; i++) {
    const opt = page.locator('.n-cascader-option').filter({ hasText: label }).first();
    if ((await opt.count()) > 0) {
      await opt.click();
      await page.waitForTimeout(250);
      return;
    }
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(150);
  }
  throw new Error(`级联菜单里找不到「${label}」`);
}

/** 在批量弹窗的分类级联里选中一条路径（逐级点开） */
async function pickCascaderPath(modalText: string, labels: string[]): Promise<void> {
  const modal = modalOf(page, modalText);
  // naive 的级联选择器是 div 选择器（不是 input），选项类名是 .n-cascader-option
  await modal.locator('.n-base-selection').first().click();
  await page.waitForTimeout(600);
  for (const label of labels) {
    await cascaderPick(label);
  }
}

test('G1 商品批量移至分类：级联选存并落库', async () => {
  await openList(page);
  await openBatchCategory(P2.name);
  await pickCascaderPath('移至分类', [R1.name, C1.name]);
  await modalOf(page, '移至分类').getByRole('button', { name: '确认' }).click();
  // 批量改分类的提示语带数量与去向（不是通用的「成功」）
  await expectToast(page, '已将 1 个商品移至目标分类');

  const r = await api(page, productContracts.productList, { keywords: P2.name } as never);
  const row = (r.data.list as Array<{ id: number; categoryId: number | null }>)[0];
  expect(row.categoryId).toBe(C1.id);
});

test('G2 商品批量移至未分类：清空分类', async () => {
  await openList(page);
  await openBatchCategory(P2.name);
  const modal = modalOf(page, '移至分类');
  await modal.locator('.n-checkbox').filter({ hasText: '移至未分类' }).click();
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '已将 1 个商品移至未分类');

  const r = await api(page, productContracts.productList, { keywords: P2.name } as never);
  const row = (r.data.list as Array<{ id: number; categoryId: number | null }>)[0];
  expect(row.categoryId).toBeNull();
});

test('G3 导入：5 级分类路径可解析并落到最深一级', async () => {
  await openList(page);
  const segs = [name('IMP'), name('I2'), name('I3'), name('I4'), name('I5')];
  let parent: number | null = null;
  for (const s of segs) {
    const node = await createCategory(page, s, parent);
    createdCats.push(node.id);
    parent = node.id;
  }
  const sku = name('IMPP');
  const res = await importRows(page, [
    { code: '', name: sku, categoryPath: segs.join('/'), unitName: '个', salePrice: '1.00' },
  ]);
  expect(res.code).toBe('OK');

  const r = await api(page, productContracts.productList, { keywords: sku } as never);
  const row = (r.data.list as Array<{ id: number; categoryId: number | null }>)[0];
  expect(row.categoryId).toBe(parent);
  createdProducts.push(row.id);
});

test('G4 导入：不存在的路径与超过 5 级都按行报中文错误', async () => {
  await openList(page);
  const missing = await importRows(page, [
    { code: '', name: name('IMPM'), categoryPath: `${PREFIX}-不存在/子级`, unitName: '个', salePrice: '1.00' },
  ]);
  expect(missing.code).toBe('OK');
  expect(JSON.stringify(missing.data)).toContain('不存在');

  // 分段名要短：categoryPath 契约上限 120 字符，超了会先在管道里被判 VALIDATION_FAILED
  const tooDeep = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'].map((t) => `d${t}`).join('/');
  const deep = await importRows(page, [
    { code: '', name: name('IMPD'), categoryPath: tooDeep, unitName: '个', salePrice: '1.00' },
  ]);
  expect(JSON.stringify(deep.data)).toContain('共 6 级，最多 5 级');
});

test('G5 改名后未分类口径不受影响、商品联表分类名跟着变', async () => {
  await openList(page);
  const cat = await createCategory(page, name('GR'), R1.id);
  createdCats.push(cat.id);
  const p = await createProduct(page, { name: name('GP'), categoryId: cat.id, unitId });
  createdProducts.push(p.id);

  const uncategorizedBefore = await productTotal(page, { uncategorized: true });
  const renamed = `${cat.name}-x`;
  const r = await api(page, categoryContracts.categoryUpdate, {
    id: cat.id,
    name: renamed,
    parentId: R1.id,
    version: cat.version,
  } as never);
  expect(r.code).toBe('OK');

  // 商品列表表格没有分类列，联表名在接口与详情抽屉里——这里核对接口口径
  const list = await api(page, productContracts.productList, { keywords: p.name } as never);
  const row = (list.data.list as Array<{ categoryName: string | null }>)[0];
  expect(row.categoryName).toBe(renamed);
  // 改名不动归属：未分类口径不变
  expect(await productTotal(page, { uncategorized: true })).toBe(uncategorizedBefore);
});

// =========================== H 错误文案 ===========================

test('H1 业务错误走 200 + 中文文案（不触发全局错误页）', async () => {
  await openList(page);
  // 同名同级：服务端 200 + 业务码 + 中文文案（不是 HTTP 4xx/5xx）
  const res = await api(page, categoryContracts.categoryCreate, { name: R1.name, parentId: null } as never);
  expect(res.code).toBe('PRODUCT_NAME_DUPLICATED');
  expect(res.message).toBe('同级下已存在同名分类');
});

test('H2 冲突类提示是中文句子、不泄露英文错误码', async () => {
  await openList(page);
  await enterEdit(page);
  await hoverAction(page, R1.name, '删除');
  await page.locator('.n-popconfirm').getByRole('button', { name: '确认' }).click();
  const toast = page.locator('.n-message').first();
  await expect(toast).toBeVisible();
  const text = await toast.innerText();
  expect(text).not.toMatch(/PRODUCT_/);
  expect(text).toMatch(/分类/);
});
