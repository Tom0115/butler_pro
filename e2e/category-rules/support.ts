import { expect, type Locator, type Page } from '@playwright/test';
import {
  categoryContracts,
  productContracts,
  unitContracts,
  productImportValidateContract,
  productImportCommitContract,
  type CategoryNode,
} from '@butler/api-contracts';
import { api } from '../helpers/api';

// ---------------------------------------------------------------------------
// 商品分类域 GUI 护栏的共用件（2026-10-30）：
// - 数据前缀统一，自建自清（AGENTS 用户约束：破坏性操作只碰本次会话自建的临时数据）；
// - API 帮手只用于「建数 / 核对结果」，用户可见行为一律走真实界面操作；
// - 选择器集中在 nodeByName / modalOf 等少数函数里，面板结构变化时只改一处。
// ---------------------------------------------------------------------------

/** 本次运行的唯一前缀（同一 worker 内共享，供清理与筛选） */
export const PREFIX = `e2e-cat-${Date.now().toString(36)}`;

let seq = 0;
/** 生成本次运行内唯一的分类/商品名 */
export function name(tag: string): string {
  seq += 1;
  return `${PREFIX}-${tag}${seq}`;
}

/** 生成本次运行内唯一的商品编码（编码必填且全库唯一） */
export function code(tag: string): string {
  seq += 1;
  return `E${Date.now().toString(36)}${tag}${seq}`.slice(0, 32);
}

/** 等待面板首屏（树渲染完成、查询落地） */
export async function openList(page: Page): Promise<void> {
  await page.goto('/product/list');
  await expect(page.locator('.n-tree-node').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** 进入编辑态（查看态看不到行尾的增改删按钮） */
export async function enterEdit(page: Page): Promise<void> {
  await page.locator('[title="编辑分类"]').click();
  await expect(page.getByRole('button', { name: '完成' })).toBeVisible();
}

/** 退出编辑态 */
export async function exitEdit(page: Page): Promise<void> {
  if (await page.getByRole('button', { name: '完成' }).isVisible().catch(() => false)) {
    await page.getByRole('button', { name: '完成' }).click();
  }
}

/** 单个树节点（按可见名称精确匹配；节点 title 属性即分类名） */
export function nodeByName(page: Page, n: string) {
  return page.locator(`.n-tree-node:has(.n-tree-node-content__text:text-is("${n}"))`);
}

/** 节点的可拖拽体（naive 把 draggable 放在内容 span 上，不在 .n-tree-node 上） */
export function dragHandleOf(page: Page, n: string) {
  return nodeByName(page, n).locator('.n-tree-node-content');
}

/** 点节点名字选中它（选中后 footer 出现上移/下移，商品列表按该分类过滤） */
export async function selectNode(page: Page, n: string): Promise<void> {
  await nodeByName(page, n).locator('.n-tree-node-content__text').click();
}

/** 悬停节点让行尾操作显形后，点其中某个按钮 */
export async function hoverAction(page: Page, nodeName: string, title: string): Promise<void> {
  const node = nodeByName(page, nodeName);
  await node.hover();
  await node.locator(`button[title="${title}"]`).click();
}

/** 在「上级分类」下拉里选中某个分类。
 *
 * 下拉是树形的（NTreeSelect，层级缩进 + 可选「无（作为一级大类）」），可搜索：
 * 输入名字把目标筛出来后点它的节点文本。名字在 e2e 里带前缀、全库唯一，过滤后只剩一条。
 */
export async function pickParentOption(page: Page, modal: Locator, label: string): Promise<void> {
  const select = modal.locator('.n-tree-select').first();
  const trigger = select.locator('.n-base-selection').first();
  await trigger.click();
  await select.locator('input').first().fill(label);
  const option = page
    .locator('.n-tree-select-menu .n-tree-node-content__text')
    .filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) })
    .first();
  // 输入过滤会重建节点，刚点下去可能撞上 detached —— 用"选中结果"作为判据重试，
  // 而不是假设一次点击必定生效（瞬时重渲染导致的假失败最费时间）
  for (let attempt = 0; attempt < 5; attempt++) {
    await expect(option, `「上级分类」树里找不到 ${label}（输入过滤后仍无匹配）`).toBeVisible({ timeout: 5000 });
    await option.click({ timeout: 2000 }).catch(() => undefined);
    if ((await trigger.innerText()).includes(label)) return;
    await page.waitForTimeout(150);
  }
  await expect(trigger, `「上级分类」没有选上 ${label}`).toContainText(label);
}

/** 正则里的字面量转义（分类名里可能出现 . * + 等字符） */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 弹窗体（分类表单/批量移至分类等，按关键字段定位到具体那个） */
/**
 * 用真实鼠标拖拽把 src 行拖到 dst 行的上缘（before）或下缘（after）。
 *
 * 为什么不用 locator.dragTo：naive 的树是虚拟滚动，dragTo 会为"源"和"目标"反复滚动到可视区，
 * 长列表时两边互相把对方滚出渲染窗口，命中检查一直失败直到超时。
 */
export async function dragRow(page: Page, src: string, dst: string, where: 'before' | 'after' = 'before'): Promise<void> {
  const srcNode = nodeByName(page, src);
  // 虚拟滚动：新分类在底部时可能根本不在 DOM 里，先滚到底再找
  if ((await srcNode.count()) === 0) await scrollTreeToBottom(page);
  await srcNode.scrollIntoViewIfNeeded();
  const s = await srcNode.locator('.n-tree-node-content').boundingBox();
  const d = await nodeByName(page, dst).locator('.n-tree-node-content').boundingBox();
  if (!s || !d) throw new Error(`dragRow: 节点不可见（${src} / ${dst}）`);
  const y = where === 'before' ? d.y + 6 : d.y + d.height - 6;
  await page.mouse.move(s.x + 20, s.y + 12);
  await page.mouse.down();
  await page.mouse.move(s.x + 34, s.y + 16, { steps: 4 });
  await page.mouse.move(d.x + 20, y, { steps: 12 });
  await page.mouse.move(d.x + 22, y, { steps: 2 });
  await page.mouse.up();
}

/** 把分类树滚到底：虚拟滚动只渲染可视行，测试后段新建的分类在底部，不滚就根本不在 DOM 里 */
export async function scrollTreeToBottom(page: Page): Promise<void> {
  await page.evaluate(() => {
    const start = document.querySelector('.n-tree') as HTMLElement | null;
    let el: HTMLElement | null = start;
    while (el && el.scrollHeight <= el.clientHeight) el = el.parentElement;
    const box = el ?? start;
    if (box) box.scrollTop = box.scrollHeight;
  });
  await page.waitForTimeout(300);
}

export function modalOf(page: Page, marker: string) {
  return page.locator('.n-modal').filter({ hasText: marker });
}

/** 顶栏 tip 级反馈（naive message） */
export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.locator('.n-message').filter({ hasText: text }).first()).toBeVisible();
}

/** 列表总数（分页条「共 N 条」） */
export async function listTotal(page: Page): Promise<number> {
  const t = page.locator('.pt-pager-total');
  await expect(t).toContainText('共');
  const text = (await t.innerText()).replace(/\s+/g, '');
  const m = text.match(/(\d+)/);
  if (!m) throw new Error(`分页条无数字：${text}`);
  return Number(m[1]);
}

/** 等同分页条稳定为给定数字（查询落定） */
export async function expectTotal(page: Page, n: number): Promise<void> {
  await expect(page.locator('.pt-pager-total')).toContainText(`共 ${n} 条`);
}

/**
 * 带重试的 api：dev 栈（nest watch / vite 代理）重启窗口会返回 502 EMPTY_RESPONSE，
 * 建数这类前置动作不能因为这个偶发窗口整族失败。
 */
export type ApiResult<T = unknown> = { code: string; message: string; data: T };

async function apiRetry<T = unknown>(
  page: Page,
  endpoint: Parameters<typeof api>[1],
  body: unknown,
): Promise<ApiResult<T>> {
  let last: ApiResult<T> | undefined;
  for (let i = 0; i < 8; i += 1) {
    const r = (await api(page, endpoint, body as never)) as unknown as ApiResult<T>;
    last = r;
    if (r.code !== 'EMPTY_RESPONSE' && r.code !== 'SYSTEM_ERROR') return r;
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  return last as ApiResult<T>;
}

/** 商品列表顶部搜索：草稿态 + 回车才查（不回车永远不刷新） */
export async function searchProducts(page: Page, keyword: string): Promise<void> {
  const box = page.locator('input[placeholder*="商品名称"]');
  await box.fill(keyword);
  await box.press('Enter');
}

// ---------------- API 帮手（建数 / 核对） ----------------

export async function treeOf(page: Page): Promise<CategoryNode[]> {
  const r = await apiRetry<{ list: CategoryNode[] }>(page, categoryContracts.categoryTree, {});
  expect(r.code).toBe('OK');
  return r.data.list as CategoryNode[];
}

export async function byName(page: Page, n: string): Promise<CategoryNode | undefined> {
  return (await treeOf(page)).find((x) => x.name === n);
}

export async function createCategory(
  page: Page,
  n: string,
  parentId: number | null = null,
  sortOrder?: number,
): Promise<CategoryNode> {
  const r = await apiRetry<unknown>(page, categoryContracts.categoryCreate, {
    name: n,
    parentId,
    ...(sortOrder == null ? {} : { sortOrder }),
  });
  expect(r.code, `建分类失败：${r.code} ${r.message}`).toBe('OK');
  return r.data as CategoryNode;
}

export async function updateCategory(
  page: Page,
  dto: { id: number; name: string; parentId: number | null; version: number },
) {
  return apiRetry<unknown>(page, categoryContracts.categoryUpdate, dto);
}

// version 必填（2026-11-01 契约改必填）：删除是「看到即删」，不带版本等于关掉乐观锁
export async function deleteCategory(page: Page, id: number, version: number) {
  return apiRetry<unknown>(page, categoryContracts.categoryDelete, { id, version });
}

/** 自底向上删掉这批分类（含这批里的父子链）：一次取树算深度、深的先删、失败即抛。
 * 两处 afterAll 曾各自手写排序，其中一处只按「根 / 非根」二分——链内的父子相对
 * 顺序被稳定性保留（浅的先删），父级被 PRODUCT_CATEGORY_HAS_CHILDREN 拒，而调用方
 * 不看返回 code，于是每跑一轮就往库里堆一棵分类树（2026-11-01 清出 8 行残渣）。
 * 顺序与断言都收到这里，新增用例不必再想这件事。 */
export async function deleteCategoriesDeepestFirst(page: Page, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const all = await treeOf(page);
  const byId = new Map(all.map((n) => [n.id, n] as const));
  const depthOf = (n: CategoryNode): number => {
    let d = 0;
    let cur: CategoryNode | undefined = n;
    while (cur != null && cur.parentId != null) {
      d += 1;
      cur = byId.get(cur.parentId);
    }
    return d;
  };
  const mine = all.filter((n) => ids.includes(n.id)).sort((a, b) => depthOf(b) - depthOf(a));
  for (const node of mine) {
    const r = await deleteCategory(page, node.id, node.version);
    expect(r.code, `删分类 ${node.name} 失败：${r.code} ${r.message ?? ''}`).toBe('OK');
  }
}

export async function unitIdOf(page: Page): Promise<number> {
  const r = await apiRetry<{ list: { id: number }[] }>(page, unitContracts.unitOptions, {});
  expect(r.code).toBe('OK');
  return r.data.list[0].id as number;
}

export async function createProduct(
  page: Page,
  body: { name: string; categoryId: number | null; unitId: number },
) {
  const r = await apiRetry<unknown>(page, productContracts.productCreate, {
    code: code('P'),
    name: body.name,
    unitId: body.unitId,
    salePrice: '1.00',
    categoryId: body.categoryId,
  });
  expect(r.code, `建商品失败：${r.code} ${r.message}`).toBe('OK');
  return r.data as { id: number; name: string; categoryId: number | null };
}

export async function productTotal(
  page: Page,
  q: Record<string, unknown>,
): Promise<number> {
  const r = await api(page, productContracts.productList, { page: 1, pageSize: 1, ...q } as never);
  expect(r.code).toBe('OK');
  return r.data.total as number;
}

export async function importRows(page: Page, rows: Array<Record<string, unknown>>) {
  const validate = await apiRetry<unknown>(page, productImportValidateContract, { rows });
  const commit = await apiRetry<unknown>(page, productImportCommitContract, {
    rows,
    options: {},
    idempotencyKey: `e2e-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  return {
    code: commit.code,
    message: commit.message,
    data: { ...(commit.data as Record<string, unknown>), validate: validate.data },
  };
}
