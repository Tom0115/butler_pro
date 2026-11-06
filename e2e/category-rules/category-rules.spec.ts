import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { categoryContracts, productContracts, type CategoryNode } from '@butler/api-contracts';
import { api } from '../helpers/api';
import {
  PREFIX,
  byName,
  createCategory,
  createProduct,
  deleteCategory,
  deleteCategoriesDeepestFirst,
  dragHandleOf,
  dragRow,
  scrollTreeToBottom,
  enterEdit,
  expectToast,
  exitEdit,
  hoverAction,
  modalOf,
  name,
  nodeByName,
  openList,
  pickParentOption,
  searchProducts,
  selectNode,
  treeOf,
  unitIdOf,
  updateCategory,
} from './support';

// ---------------------------------------------------------------------------
// 商品分类面板（A 骨架 / B 新建 / C 编辑 / D 删除 / E 排序）
// 2026-10-30：分类模块 GUI 全量护栏。数据一律 e2e-cat-<ts>- 前缀、自建自清。
// 断言口径：用户可见行为走真实鼠标键盘；API 只用于建数与核对最终状态。
// ---------------------------------------------------------------------------

let ctx: BrowserContext;
let page: Page;
let unitId = 0;

const createdCats: number[] = [];
const createdProducts: number[] = [];

// 全局夹具：三棵一级 / 两棵子级 / 一条 5 级链；顺序稳定，便于断言序号
let R1: CategoryNode;
let R2: CategoryNode;
let R3: CategoryNode;
let C1: CategoryNode;
let C2: CategoryNode;
let chain: CategoryNode[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({
    storageState: 'e2e/category-rules/category-rules-auth.json',
    viewport: { width: 1440, height: 900 },
  });
  page = await ctx.newPage();
  await openList(page);
  unitId = await unitIdOf(page);

  R1 = await createCategory(page, name('R1'));
  R2 = await createCategory(page, name('R2'));
  R3 = await createCategory(page, name('R3'));
  C1 = await createCategory(page, name('C1'), R1.id);
  C2 = await createCategory(page, name('C2'), R1.id);
  createdCats.push(R1.id, R2.id, R3.id, C1.id, C2.id);

  chain = [];
  let parent: number | null = null;
  for (let i = 1; i <= 5; i += 1) {
    const node = await createCategory(page, name(`L${i}`), parent);
    createdCats.push(node.id);
    chain.push(node);
    parent = node.id;
  }

  // 引用商品：C1 一个、C2 一个、未分类一个（F 组列表联动要用）
  createdProducts.push((await createProduct(page, { name: name('P1'), categoryId: C1.id, unitId })).id);
  createdProducts.push((await createProduct(page, { name: name('P2'), categoryId: C2.id, unitId })).id);
  createdProducts.push((await createProduct(page, { name: name('P3'), categoryId: null, unitId })).id);
});

test.afterAll(async () => {
  if (!page) return;
  if (createdProducts.length > 0) {
    await api(page, productContracts.productBatchDelete, { ids: createdProducts } as never);
  }
  // 分类自底向上删：深度排序与失败断言收在 helper 里（两处 afterAll 共用一份）
  await deleteCategoriesDeepestFirst(page, createdCats);
});

/** 面板树里某个节点的行尾按钮（悬停才显形）在不在 */
async function actionVisible(nodeName: string, title: string): Promise<boolean> {
  const node = nodeByName(page, nodeName);
  await node.hover();
  return node.locator(`button[title="${title}"]`).isVisible();
}

/** 用表单弹窗保存一次（新建或编辑） */
async function submitForm(n: string, parentLabel?: string): Promise<void> {
  const modal = modalOf(page, '分类名称');
  await modal.locator('input').first().fill(n);
  if (parentLabel != null) await pickParentOption(page, modal, parentLabel);
  await modal.getByRole('button', { name: '确认' }).click();
}

// =========================== A 面板骨架 ===========================

test('A1 收起/展开关闭面板并持久化', async () => {
  await openList(page);
  await page.locator('[title="收起分类"]').click();
  await expect(page.locator('[title="展开分类"]')).toBeVisible();
  const collapsed = await page.evaluate(
    () => (JSON.parse(localStorage.getItem('product.category-panel.layout') ?? '{}') as { collapsed?: boolean }).collapsed,
  );
  expect(collapsed).toBe(true);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[title="展开分类"]')).toBeVisible();

  await page.locator('[title="展开分类"]').click();
  await expect(page.locator('[title="收起分类"]')).toBeVisible();
});

test('A2 拖右缘调宽并在刷新后保持', async () => {
  await openList(page);
  const handle = page.locator('div.cursor-col-resize');
  const box = await handle.boundingBox();
  expect(box).not.toBeNull();
  const before = (await page.evaluate(
    () => (JSON.parse(localStorage.getItem('product.category-panel.layout') ?? '{}') as { width?: number }).width,
  )) ?? 220;

  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + 120, box!.y + box!.height / 2, { steps: 8 });
  await page.mouse.up();

  const widened = (await page.evaluate(
    () => (JSON.parse(localStorage.getItem('product.category-panel.layout') ?? '{}') as { width?: number }).width,
  )) ?? 0;
  expect(widened).toBeGreaterThan(before);

  await page.reload();
  await page.waitForLoadState('networkidle');
  const afterReload = (await page.evaluate(
    () => (JSON.parse(localStorage.getItem('product.category-panel.layout') ?? '{}') as { width?: number }).width,
  )) ?? 0;
  expect(afterReload).toBe(widened);
});

test('A3 查看态无行尾按钮、编辑态才出现', async () => {
  await openList(page);
  await exitEdit(page);
  expect(await actionVisible(R1.name, '编辑')).toBe(false);
  expect(await actionVisible(R1.name, '删除')).toBe(false);
  await expect(page.locator('[title="编辑分类"]')).toBeVisible();

  await enterEdit(page);
  expect(await actionVisible(R1.name, '编辑')).toBe(true);
  expect(await actionVisible(R1.name, '删除')).toBe(true);
});

test('A4 搜索过滤隐藏未命中节点、过滤态禁拖、清空后恢复', async () => {
  await openList(page);
  await enterEdit(page);
  await page.locator('[title="搜索分类"]').click();
  const box = page.locator('input[placeholder="名称关键字"]');
  await expect(box).toBeVisible();

  // 真实键盘输入（NInput 的 fill 只改 DOM 值，naive 的 pattern 要等输入事件才刷新）
  await box.pressSequentially('zzz-no-such-node', { delay: 30 });
  await expect.poll(async () => nodeByName(page, R1.name).count(), { timeout: 15_000 }).toBe(0);
  await expect.poll(async () => nodeByName(page, R3.name).count(), { timeout: 15_000 }).toBe(0);
  // 虚拟节点恒在
  await expect(nodeByName(page, '全部')).toBeVisible();
  // 过滤态禁拖：命中的是子集，拖拽会改写未显示同级的顺序
  await expect(dragHandleOf(page, R1.name)).toHaveCount(0);

  // 关闭搜索即解除 pattern（比清空输入框更可靠：naive 的过滤态要等输入事件才刷新）
  // 开着搜索时按钮 title 会变成「收起搜索」
  await page.locator('[title="收起搜索"]').click();
  await expect.poll(async () => nodeByName(page, R1.name).count(), { timeout: 15_000 }).toBe(1);
  await expect(dragHandleOf(page, R1.name)).toHaveAttribute('draggable', 'true');
  await expect(nodeByName(page, R3.name)).toBeVisible();
});

test('A5 虚拟节点不可编辑/拖（全部只有新建一级、未分类无动作）', async () => {
  await openList(page);
  await enterEdit(page);

  const allNode = nodeByName(page, '全部');
  await allNode.hover();
  await expect(allNode.locator('button[title="新建一级分类"]')).toBeVisible();
  await expect(allNode.locator('button[title="编辑"]')).toHaveCount(0);
  await expect(allNode.locator('button[title="删除"]')).toHaveCount(0);

  const uncategorized = nodeByName(page, '未分类');
  await uncategorized.hover();
  await expect(uncategorized.locator('button')).toHaveCount(0);

  // 虚拟节点不可拖：naive 给所有内容 span 都标 draggable，所以判据看行为——把「未分类」拖到真实
  // 一级分类上，既不能发出排序请求，也不能真的改到顺序（handleDrop 里 isVirtualKey 直接忽略）
  const sortRequests: string[] = [];
  const spy = (req: { url: () => string }) => {
    if (req.url().includes('category/sort')) sortRequests.push(req.url());
  };
  page.on('request', spy as never);
  const before = (await treeOf(page)).filter((n) => n.parentId === null).map((n) => n.name);
  await dragHandleOf(page, '未分类').dragTo(dragHandleOf(page, R1.name), { targetPosition: { x: 40, y: 6 } });
  await page.waitForTimeout(1200);
  page.off('request', spy as never);
  expect(sortRequests).toHaveLength(0);
  expect((await treeOf(page)).filter((n) => n.parentId === null).map((n) => n.name)).toEqual(before);
});

// =========================== B 新建 ===========================

test('B1 新建一级分类：落库 version=0、树里出现', async () => {
  await openList(page);
  await enterEdit(page);
  const n = name('NEWR');
  const node = nodeByName(page, '全部');
  await node.hover();
  await node.locator('button[title="新建一级分类"]').click();
  await expect(modalOf(page, '分类名称').getByText('新建分类')).toBeVisible();
  await submitForm(n);
  await expectToast(page, '成功');
  await expect(nodeByName(page, n)).toBeVisible();

  const saved = await byName(page, n);
  expect(saved?.parentId).toBeNull();
  expect(saved?.version).toBe(0);
  expect(saved?.sortOrder).toBeGreaterThan(0);
  if (saved) createdCats.push(saved.id);
});

test('B2 新建子分类：上级选择器回显父级名、parentId 正确', async () => {
  await openList(page);
  await enterEdit(page);
  const n = name('NEWC');
  await hoverAction(page, R2.name, '加子分类');
  const modal = modalOf(page, '分类名称');
  await expect(modal.getByText('新建分类')).toBeVisible();
  await modal.locator('input').first().fill(n);
  await pickParentOption(page, modal, R2.name);
  await expect(modal.locator('.n-base-selection')).toContainText(R2.name);
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');
  const saved = await byName(page, n);
  expect(saved?.parentId).toBe(R2.id);
  if (saved) createdCats.push(saved.id);
});

test('B3 第 5 级没有「加子分类」入口，接口也拒绝第 6 级', async () => {
  await openList(page);
  await enterEdit(page);
  const l5 = chain[4];
  await nodeByName(page, l5.name).hover();
  await expect(nodeByName(page, l5.name).locator('button[title="加子分类"]')).toHaveCount(0);
  // 5 级仍有编辑/删除
  await expect(nodeByName(page, l5.name).locator('button[title="编辑"]')).toBeVisible();

  const r = await api(page, categoryContracts.categoryCreate, { name: name('L6'), parentId: l5.id } as never);
  expect(r.code).toBe('PRODUCT_CATEGORY_LEVEL_EXCEEDED');
  expect(r.message).toContain('该上级已在第 5 级，不能再建子级');
});

test('B4 同级重名被拒且弹窗不关闭', async () => {
  await openList(page);
  await enterEdit(page);
  const n = name('DUP');
  await hoverAction(page, R2.name, '加子分类');
  await submitForm(n);
  await expectToast(page, '成功');
  const first = await byName(page, n);
  if (first) createdCats.push(first.id);

  await hoverAction(page, R2.name, '加子分类');
  await submitForm(n);
  await expectToast(page, '同级下已存在同名分类');
  await expect(modalOf(page, '分类名称')).toBeVisible();
  await modalOf(page, '分类名称').getByRole('button', { name: '取消' }).click();
});

test('B5 大小写与零宽字符也算同级重名（服务端归一）', async () => {
  await openList(page);
  const base = name('Case');
  const first = await api(page, categoryContracts.categoryCreate, { name: `${base}Abc`, parentId: R2.id } as never);
  expect(first.code).toBe('OK');
  createdCats.push((first.data as CategoryNode).id);

  const upper = await api(page, categoryContracts.categoryCreate, { name: `${base}ABC`, parentId: R2.id } as never);
  expect(upper.code).toBe('PRODUCT_NAME_DUPLICATED');

  const zeroWidth = await api(page, categoryContracts.categoryCreate, {
    name: `${base}A\u200bbC`,
    parentId: R2.id,
  } as never);
  expect(zeroWidth.code).toBe('PRODUCT_NAME_DUPLICATED');
});

// =========================== C 编辑 ===========================

test('C1 改名后商品详情抽屉的分类同步显示新名（不刷新页面）', async () => {
  // 商品列表表格本身没有「分类」列（只在详情抽屉与库存列表露联表名），所以这里以抽屉为观察点：
  // 抽屉的分类来自 ['product'] 联表查询——分类写不失效 product 前缀就还是旧名（坑 135）
  const cat = await createCategory(page, name('Rename'));
  createdCats.push(cat.id);
  const product = await createProduct(page, { name: name('PRN'), categoryId: cat.id, unitId });
  createdProducts.push(product.id);

  await openList(page);
  await searchProducts(page, product.name);
  await expectTotalSafe(product.name);
  const row = page.locator('table.pt-table tbody tr', { hasText: product.name });
  await row.getByRole('button', { name: '查看' }).click();
  const drawer = page.locator('.n-drawer');
  await expect(drawer.getByText(cat.name)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await enterEdit(page);
  const renamed = `${cat.name}-已改`;
  await hoverAction(page, cat.name, '编辑');
  const modal = modalOf(page, '分类名称');
  await expect(modal.getByText('编辑分类')).toBeVisible();
  await modal.locator('input').first().fill(renamed);
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');

  await row.getByRole('button', { name: '查看' }).click();
  await expect.poll(async () => drawer.innerText(), { timeout: 15_000 }).toContain(renamed);
  await page.keyboard.press('Escape');
});

test('C2 换父后落到新同级末位且 parentId 更新', async () => {
  await openList(page);
  const mov = await createCategory(page, name('Move'), R2.id);
  createdCats.push(mov.id);
  const siblingsBefore = (await treeOf(page)).filter((n) => n.parentId === R3.id);
  const expectOrder = Math.max(0, ...siblingsBefore.map((n) => n.sortOrder)) + 1;

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, mov.name, '编辑');
  const modal = modalOf(page, '分类名称');
  await pickParentOption(page, modal, R3.name);
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');

  const after = await byName(page, mov.name);
  expect(after?.parentId).toBe(R3.id);
  expect(after?.sortOrder).toBe(expectOrder);
  expect(after?.version).toBe(1);
});

test('C3 移到自己或自己的子孙下 → CATEGORY_CYCLE', async () => {
  await openList(page);
  const self = await updateCategory(page, { id: R1.id, name: R1.name, parentId: R1.id, version: R1.version });
  expect(self.code).toBe('PRODUCT_CATEGORY_CYCLE');

  const intoChild = await updateCategory(page, { id: R1.id, name: R1.name, parentId: C1.id, version: R1.version });
  expect(intoChild.code).toBe('PRODUCT_CATEGORY_CYCLE');
});

test('C4 移动导致超深 → LEVEL_EXCEEDED 带实际层级', async () => {
  await openList(page);
  // 把 5 级链整体挂到 R1 下（R1 已有 C1/C2，挂链顶 = 链顶变第 2 级、尾变第 6 级）
  const l1 = chain[0];
  const r = await updateCategory(page, { id: l1.id, name: l1.name, parentId: R1.id, version: l1.version });
  expect(r.code).toBe('PRODUCT_CATEGORY_LEVEL_EXCEEDED');
  expect(r.message).toMatch(/移动后该分支将到第 [5-9] 级/);
});

test('C5 陈旧 version 保存被拒：冲突弹窗「保留我的修改」用最新版本号重发，不覆盖他人改动', async () => {
  await openList(page);
  const cat = await createCategory(page, name('Race'), R2.id);
  createdCats.push(cat.id);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '编辑');
  const modal = modalOf(page, '分类名称');
  const mine = `${cat.name}-我改`;
  await modal.locator('input').first().fill(mine);

  // 弹窗打开期间，别人（API）先改了名
  const other = `${cat.name}-别人改`;
  const otherRes = await updateCategory(page, { id: cat.id, name: other, parentId: R2.id, version: cat.version });
  expect(otherRes.code).toBe('OK');

  await modal.getByRole('button', { name: '确认' }).click();

  // 冲突不再是一条死胡同的 toast：弹窗给出两条真出路（坑 164）
  const conflict = page.locator('.n-dialog').filter({ hasText: '刚被其他人改过' });
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: '保留我的修改' }).click();
  await expectToast(page, '保存成功');

  // 我的内容留下、别人的那次改名被覆盖（这是我明确选的），且令牌真的前进了
  const now = await byName(page, mine);
  expect(now?.name).toBe(mine);
  expect(now?.version).toBe(cat.version + 2);
  await expect(byName(page, other)).resolves.toBeUndefined();
});

test('C5b 冲突弹窗「重新加载最新数据」：弹窗回填服务端最新内容，不保存我的改动', async () => {
  await openList(page);
  const cat = await createCategory(page, name('Race2'), R2.id);
  createdCats.push(cat.id);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '编辑');
  const modal = modalOf(page, '分类名称');
  const mine = `${cat.name}-我改`;
  await modal.locator('input').first().fill(mine);

  const other = `${cat.name}-别人改`;
  await updateCategory(page, { id: cat.id, name: other, parentId: R2.id, version: cat.version });

  await modal.getByRole('button', { name: '确认' }).click();
  const conflict = page.locator('.n-dialog').filter({ hasText: '刚被其他人改过' });
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: '重新加载最新数据' }).click();
  await expectToast(page, '已加载服务端最新内容');

  // 弹窗仍在、内容换成了别人的最新值；库里没有我的改动
  await expect(modal.locator('input').first()).toHaveValue(other);
  await expect(byName(page, mine)).resolves.toBeUndefined();
  await modal.getByRole('button', { name: '取消' }).click();
});

test('C6 无变化保存不推进 version（客户端直接短路，不发写请求）', async () => {
  await openList(page);
  const cat = await createCategory(page, name('Noop'), R2.id);
  createdCats.push(cat.id);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '编辑');
  const modal = modalOf(page, '分类名称');
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '没有需要保存的改动');

  const after = await byName(page, cat.name);
  expect(after?.version).toBe(cat.version);
});

test('C7 差量：只改名不碰上级（parentId 原样保留，不会把别人改过的位置写回旧值）', async () => {
  await openList(page);
  const cat = await createCategory(page, name('Diff'), R2.id);
  createdCats.push(cat.id);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '编辑');
  const modal = modalOf(page, '分类名称');
  const renamed = `${cat.name}-改名`;
  await modal.locator('input').first().fill(renamed);
  await modal.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '保存成功');

  const after = await byName(page, renamed);
  expect(after?.parentId).toBe(R2.id);
  expect(after?.version).toBe(cat.version + 1);
});

// =========================== D 删除 ===========================

test('D1 删除叶子分类成功、节点消失', async () => {
  await openList(page);
  const leaf = await createCategory(page, name('Del'), R2.id);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);

  await hoverAction(page, leaf.name, '删除');
  const confirm = page.locator('.n-popconfirm');
  // 确认层带分类名：同名分类散布在不同父级下时，"删的是哪一个"必须写在脸上
  await expect(confirm).toContainText(`确认删除「${leaf.name}」？`);
  await expect(confirm).toContainText('无子分类');
  // 商品数提示已下线（2026-11-05）：确认层不再现查、也不再显示「无商品 / 含 N 个商品」
  await expect(confirm).not.toContainText('商品');
  await confirm.getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');
  await expect(nodeByName(page, leaf.name)).toHaveCount(0);
  expect(await byName(page, leaf.name)).toBeUndefined();
});

test('D2 有子级不可删且文案带子级数量', async () => {
  await openList(page);
  await enterEdit(page);
  const children = (await treeOf(page)).filter((n) => n.parentId === R2.id);
  expect(children.length).toBeGreaterThan(0);

  await hoverAction(page, R2.name, '删除');
  await page.locator('.n-popconfirm').getByRole('button', { name: '确认' }).click();
  await expectToast(page, new RegExp(`该分类下存在 ${children.length} 个子分类`));
  expect(await byName(page, R2.name)).toBeDefined();
});

test('D3 被（停用）商品引用不可删，文案提示隐藏停用商品', async () => {
  await openList(page);
  const cat = await createCategory(page, name('InUse'));
  createdCats.push(cat.id);
  const product = await createProduct(page, { name: name('PU'), categoryId: cat.id, unitId });
  createdProducts.push(product.id);
  // 停用该商品 → 列表默认「隐藏停用商品」，用户按分类筛会看到空表，文案必须提示
  const off = await api(page, productContracts.productBatchStatus, { ids: [product.id], status: 'disabled' } as never);
  expect(off.code).toBe('OK');

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '删除');
  await page.locator('.n-popconfirm').getByRole('button', { name: '确认' }).click();
  await expectToast(page, /隐藏停用商品/);
  expect(await byName(page, cat.name)).toBeDefined();
});

test('D4 陈旧 version 删除被拒、当前 version 可删', async () => {
  await openList(page);
  const cat = await createCategory(page, name('DelV'), R2.id);

  const stale = await deleteCategory(page, cat.id, cat.version + 5);
  expect(stale.code).toBe('PRODUCT_CATEGORY_VERSION_CONFLICT');

  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '删除');
  await page.locator('.n-popconfirm').getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');
  expect(await byName(page, cat.name)).toBeUndefined();
});

test('D5 删除当前选中分类后回落到「全部」', async () => {
  await openList(page);
  const cat = await createCategory(page, name('Sel'), R2.id);
  await page.reload();
  await page.waitForLoadState('networkidle');

  await nodeByName(page, cat.name).click();
  await expect(nodeByName(page, cat.name)).toHaveClass(/selected/);

  await enterEdit(page);
  await hoverAction(page, cat.name, '删除');
  await page.locator('.n-popconfirm').getByRole('button', { name: '确认' }).click();
  await expectToast(page, '成功');

  await expect(nodeByName(page, '全部')).toHaveClass(/selected/);
});

test('D6 删除确认提前给出子分类数（商品数提示已下线，不必等服务端拒绝）', async () => {
  await openList(page);
  await enterEdit(page);

  // ① 有子分类：直接说清"要先删子分类"，而不是点完才弹「该分类下存在 N 个子分类」
  const parent = await createCategory(page, name('HintP'));
  createdCats.push(parent.id);
  const child = await createCategory(page, name('HintC'), parent.id);
  createdCats.push(child.id);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, parent.name, '删除');
  await expect(page.locator('.n-popconfirm')).toContainText(`确认删除「${parent.name}」？`);
  await expect(page.locator('.n-popconfirm')).toContainText(/含 \d+ 个子分类，要先删子分类/);

  // ② 有商品：商品数提示已下线（2026-11-05 删除引用计数），确认层只给子分类口径，不再现查商品数
  const cat = await createCategory(page, name('Hint'));
  createdCats.push(cat.id);
  const product = await createProduct(page, { name: name('HP'), categoryId: cat.id, unitId });
  createdProducts.push(product.id);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);
  await hoverAction(page, cat.name, '删除');
  const confirm = page.locator('.n-popconfirm');
  await expect(confirm).toContainText('无子分类');
  await expect(confirm).not.toContainText('个商品');
});

// =========================== E 排序 ===========================
/** 建一个只含自建子级的父级（一级组里还有既有真实分类，不能拿根组断言 1..n） */
async function sortableGroup(tag: string, count: number): Promise<{ parent: CategoryNode; kids: CategoryNode[] }> {
  const parent = await createCategory(page, name(tag));
  createdCats.push(parent.id);
  const kids: CategoryNode[] = [];
  for (let i = 1; i <= count; i += 1) {
    const k = await createCategory(page, name(`${tag}${i}`), parent.id);
    createdCats.push(k.id);
    kids.push(k);
  }
  return { parent, kids };
}

async function kidsOf(parentId: number): Promise<CategoryNode[]> {
  return (await treeOf(page)).filter((n) => n.parentId === parentId).sort((a, b) => a.sortOrder - b.sortOrder);
}

test('E1 同级拖拽重排：落库顺序正确、version 不动、刷新后保持', async () => {
  const { parent, kids } = await sortableGroup('Sort', 3);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);

  await dragRow(page, kids[2].name, kids[0].name);

  await expect.poll(async () => (await kidsOf(parent.id)).map((n) => n.id), { timeout: 15_000 }).toEqual([
    kids[2].id,
    kids[0].id,
    kids[1].id,
  ]);
  const ordered = await kidsOf(parent.id);
  expect(ordered.map((n) => n.sortOrder)).toEqual([1, 2, 3]);
  // 位置是同一父级下的组内相对顺序，不进行级乐观锁（2026-11-01）：拖一次序不该把
  // 别人开着的改名弹窗顶成「已被他人修改」——旧快照打不回旧顺序靠的是 update 不收 sortOrder
  for (const n of ordered) expect(n.version).toBe(0);

  await page.reload();
  await page.waitForLoadState('networkidle');
  const texts = await page
    .locator(`.n-tree-node:has-text("${kids[2].name}")`)
    .first()
    .innerText()
    .catch(() => '');
  expect(texts.length).toBeGreaterThan(0);
  expect((await kidsOf(parent.id)).map((n) => n.id)).toEqual([kids[2].id, kids[0].id, kids[1].id]);
});

test('E2 跨父拖拽被忽略：不发请求、顺序不变', async () => {
  const { parent, kids } = await sortableGroup('Cross', 2);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);

  const before = (await kidsOf(parent.id)).map((n) => n.id);
  await dragHandleOf(page, kids[0].name).dragTo(dragHandleOf(page, R1.name), {
    targetPosition: { x: 30, y: 6 },
  });
  await page.waitForTimeout(500);
  expect((await kidsOf(parent.id)).map((n) => n.id)).toEqual(before);
  expect((await byName(page, kids[0].name))?.parentId).toBe(parent.id);
});

test('E3 排序时结构已变化 → 中文可重试提示且库未改', async () => {
  const { parent, kids } = await sortableGroup('Stale', 3);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await enterEdit(page);

  // 页面视图之后，别人又加了一个同级 → 本次提交的列表不完整
  const extra = await createCategory(page, name('StaleExtra'), parent.id);
  createdCats.push(extra.id);

  const before = (await kidsOf(parent.id)).map((n) => n.id);
  await dragRow(page, kids[2].name, kids[0].name);
  await expectToast(page, /请刷新后重试/);
  expect((await kidsOf(parent.id)).map((n) => n.id)).toEqual(before);
});

test('E4 排序请求提交的是整组同级 id（契约要求全量），刷新后顺序与接口一致', async () => {
  const { parent, kids } = await sortableGroup('Order', 4);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await scrollTreeToBottom(page);
  await enterEdit(page);

  // 抓请求体：契约要求 ids 是"该上级下全部同级"的有序列表，少发一个服务端会判结构已变化
  let payload: { parentId: number | null; ids: number[] } | null = null;
  const onRequest = (r: { url(): string; postData(): string | null }) => {
    if (!r.url().includes('category/sort')) return;
    payload = JSON.parse(r.postData() ?? '{}');
  };
  page.on('request', onRequest);
  await dragRow(page, kids[3].name, kids[0].name);
  await expect.poll(async () => (await kidsOf(parent.id)).map((n) => n.id), { timeout: 15_000 }).toEqual([
    kids[3].id,
    kids[0].id,
    kids[1].id,
    kids[2].id,
  ]);
  page.off('request', onRequest);

  expect(payload).not.toBeNull();
  expect(payload!.parentId).toBe(parent.id);
  expect(payload!.ids).toEqual([kids[3].id, kids[0].id, kids[1].id, kids[2].id]);

  await page.reload();
  await page.waitForLoadState('networkidle');
  await scrollTreeToBottom(page);
  const ordered = await kidsOf(parent.id);
  const visible = await page.locator('.n-tree-node-content__text').allInnerTexts();
  expect(visible.filter((t) => ordered.some((n) => n.name === t))).toEqual(ordered.map((n) => n.name));
});

test('E5 拖排序后旧 version 仍可改名：排序不再顶掉别人开着的编辑弹窗', async () => {
  const { parent, kids } = await sortableGroup('Keep', 3);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await scrollTreeToBottom(page);
  await enterEdit(page);

  // 模拟"别人开着的弹窗"：先记下拖拽前的 version 快照
  const staleVersion = kids[0].version;
  await dragRow(page, kids[2].name, kids[0].name);
  await expect
    .poll(async () => (await kidsOf(parent.id))[0].id, { timeout: 15_000 })
    .toBe(kids[2].id);

  // 排序不涨 version → 拿着旧快照改名应当成功（此前会报「该分类已被他人修改」）
  const renamed = name('KeepRenamed');
  const r = await updateCategory(page, {
    id: kids[0].id,
    name: renamed,
    parentId: parent.id,
    version: staleVersion,
  });
  expect(r.code, `改名失败：${r.code} ${r.message}`).toBe('OK');
  // 改名本身仍走乐观锁：成功即自增一格
  expect((await byName(page, renamed))?.version).toBe(staleVersion + 1);
  // 而且没把位置写回旧值——顺序仍是拖拽后的那套
  expect((await kidsOf(parent.id)).map((n) => n.id)).toEqual([kids[2].id, kids[0].id, kids[1].id]);
});

test('E6 footer 上移/下移：不拖拽也能改顺序，落库并保持', async () => {
  const { parent, kids } = await sortableGroup('MoveBtn', 3);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await scrollTreeToBottom(page);
  await enterEdit(page);

  // 选中真实分类后 footer 才出现这两个按钮；首位没有"上移"（禁用而不是消失，边界规则不用记）
  await selectNode(page, kids[0].name);
  await expect(page.locator(`button[title="上移「${kids[0].name}」"]`)).toBeDisabled();
  await expect(page.locator(`button[title="下移「${kids[0].name}」"]`)).toBeEnabled();

  // 末位上移一位：k1、k3、k2
  await selectNode(page, kids[2].name);
  await page.locator(`button[title="上移「${kids[2].name}」"]`).click();
  await expect.poll(async () => (await kidsOf(parent.id)).map((n) => n.id), { timeout: 15_000 }).toEqual([
    kids[0].id,
    kids[2].id,
    kids[1].id,
  ]);
  // 整组重写后序号仍是 1..n（按钮通路与拖拽共用同一个排序端点，不该出现重号）
  expect((await kidsOf(parent.id)).map((n) => n.sortOrder)).toEqual([1, 2, 3]);

  await page.reload();
  await page.waitForLoadState('networkidle');
  expect((await kidsOf(parent.id)).map((n) => n.id)).toEqual([kids[0].id, kids[2].id, kids[1].id]);
});

/** 关键字筛选后等总数落定（避免读到上一轮的 total） */async function expectTotalSafe(marker: string): Promise<void> {
  await expect.poll(async () => page.locator('table.pt-table tbody tr', { hasText: marker }).count(), {
    timeout: 15_000,
  }).toBeGreaterThan(0);
  // 触发一次分页条读取，确保 total 文本已刷新
  await expect(page.locator('.pt-pager-total')).toContainText('共');
}

// 供后续联动组复用的导出（同一 worker 内顺序执行）
export { PREFIX };
