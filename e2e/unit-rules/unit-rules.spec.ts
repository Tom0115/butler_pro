import { test, expect, type Page } from '@playwright/test';
import {
  dictionariesContracts,
  productContracts,
  productImportCommitContract,
} from '@butler/api-contracts';
import { api, deleteProductById } from '../helpers/api';

// 单位域护栏（2026-11-05）。断言口径：业务字段（name/status/version）与「发没发请求」，
// 不看视觉；锚点全部本文件自建、末尾自清（删除带行上的 version，走真实乐观锁）。
const SFX = Date.now().toString(36).slice(-5).toUpperCase();
const N_EMPTY = `zpE${SFX}`;
const N_TOGGLE = `zpT${SFX}`;
const N_CONFLICT = `zpC${SFX}`;
const N_CONFLICT_UI = `zpC${SFX}x`;
const N_RELOAD = `zpR${SFX}`;
const N_RELOAD_SRV = `zpR${SFX}s`;
const N_BS1 = `zpB1${SFX}`;
const N_BS2 = `zpB2${SFX}`;
const N_REF_U = `zpV${SFX}`;
const N_REF_P = `zpV${SFX}品`;
const REF_CODE = `ZV${SFX}`;
const N_IMP_U = `zpW${SFX}`;
const IMP_P1 = `zpW${SFX}甲`;
const IMP_P2 = `zpW${SFX}乙`;
const ALL = [
  N_EMPTY,
  N_TOGGLE,
  N_CONFLICT,
  N_CONFLICT_UI,
  N_RELOAD,
  N_RELOAD_SRV,
  N_BS1,
  N_BS2,
  N_REF_U,
  N_IMP_U,
];

type UnitRow = { id: string; name: string; status: string; version: number };

async function listUnits(page: Page): Promise<UnitRow[]> {
  const r = await api(page, dictionariesContracts.unitList, { page: 1, pageSize: 100 });
  expect(r.code).toBe('OK');
  return r.data.list as UnitRow[];
}
async function findUnit(page: Page, name: string): Promise<UnitRow | undefined> {
  return (await listUnits(page)).find((u) => u.name === name);
}
async function createUnit(page: Page, name: string): Promise<number> {
  const r = await api(page, dictionariesContracts.unitCreate, { name });
  expect(r.code).toBe('OK');
  return Number(r.data.id);
}
async function patchUnit(page: Page, name: string, patch: { name?: string; status?: 'enabled' | 'disabled' }) {
  const u = await findUnit(page, name);
  expect(u).toBeTruthy();
  return api(page, dictionariesContracts.unitUpdate, { id: u!.id, version: u!.version, ...patch });
}
async function gotoUnits(page: Page) {
  await page.goto('/product/unit');
  await page.waitForLoadState('networkidle');
}
function rowOf(page: Page, name: string) {
  return page.locator('tbody tr', { hasText: name }).first();
}
/** 列表按 id 升序，新建的行落在最后一页 → 先按关键字收窄到目标行（只触发 list，不改数据） */
async function focusKeyword(page: Page, keyword: string) {
  const wait = page.waitForResponse((r) => r.url().includes('/api/product/unit/list'));
  await page.getByPlaceholder('单位名称').fill(keyword);
  await wait;
  await expect(page.locator('tbody tr', { hasText: keyword }).first()).toBeVisible();
}

test.describe.serial('单位域业务契约', () => {
  test('u0 锚点准备（全部新建，确保干净起点）', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    for (const name of [N_EMPTY, N_TOGGLE, N_CONFLICT, N_RELOAD, N_BS1, N_BS2]) {
      const stale = await findUnit(page, name);
      if (stale) await api(page, dictionariesContracts.unitDelete, { id: stale.id, version: stale.version });
      await createUnit(page, name);
    }
  });

  test('u1 打开编辑不改直接确认 → 不发更新请求、版本不涨', async ({ page }) => {
    let updates = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/product/unit/update')) updates += 1;
    });
    await gotoUnits(page);
    await focusKeyword(page, N_EMPTY);
    const before = await findUnit(page, N_EMPTY);
    expect(before).toBeTruthy();

    await rowOf(page, N_EMPTY).getByRole('button', { name: '编辑' }).click();
    await page.getByRole('button', { name: '确认', exact: true }).click();

    await expect(page.getByText('没有需要保存的改动')).toBeVisible();
    expect(updates).toBe(0);
    expect((await findUnit(page, N_EMPTY))!.version).toBe(before!.version);
  });

  test('u2 行内启停只翻状态：名称不动、版本 +1', async ({ page }) => {
    await gotoUnits(page);
    await focusKeyword(page, N_TOGGLE);
    const before = await findUnit(page, N_TOGGLE);
    expect(before).toBeTruthy();

    await rowOf(page, N_TOGGLE).getByRole('button', { name: '停用', exact: true }).click();
    await expect(page.getByText('已停用单位')).toBeVisible();

    const after = await findUnit(page, N_TOGGLE);
    expect(after!.name).toBe(N_TOGGLE);
    expect(after!.status).toBe('disabled');
    expect(after!.version).toBe(before!.version + 1);
  });

  test('u3 版本冲突 →「保留我的修改」用新令牌重发同一份差量', async ({ page }) => {
    await gotoUnits(page);
    // 页面先加载（手上是旧 version），再用 API 把服务端推进一版 → 行上的令牌必过期
    await focusKeyword(page, N_CONFLICT);
    expect(await findUnit(page, N_CONFLICT)).toBeTruthy();
    const bumped = await patchUnit(page, N_CONFLICT, { status: 'disabled' });
    expect(bumped.code).toBe('OK');

    await rowOf(page, N_CONFLICT).getByRole('button', { name: '编辑' }).click();
    const nameInput = page.locator('.n-modal input[type="text"]').first();
    await nameInput.fill(N_CONFLICT_UI);
    await page.getByRole('button', { name: '确认', exact: true }).click();

    await expect(page.getByText('这个单位刚被其他人改过')).toBeVisible();
    await page.getByRole('button', { name: '保留我的修改' }).click();
    await expect(page.getByText('保存成功')).toBeVisible();

    const after = await findUnit(page, N_CONFLICT_UI);
    expect(after).toBeTruthy();
    // 差量语义（与 brand 同构）：重发的只有我这轮改的 {name}——我的改动落库、令牌前进；
    // 对方的停用不是我这轮改的字段，不被整份旧值覆盖回去
    expect(after!.status).toBe('disabled');
    expect(after!.version).toBe(Number((bumped.data as { version: number }).version) + 1);
  });

  test('u4 版本冲突 →「重新加载最新」按 id 实取，输入框回到服务端值且不写库', async ({ page }) => {
    await gotoUnits(page);
    await focusKeyword(page, N_RELOAD);
    const bumped = await patchUnit(page, N_RELOAD, { name: N_RELOAD_SRV });
    expect(bumped.code).toBe('OK');

    await rowOf(page, N_RELOAD).getByRole('button', { name: '编辑' }).click();
    const nameInput = page.locator('.n-modal input[type="text"]').first();
    await nameInput.fill(N_RELOAD + 'x');
    await page.getByRole('button', { name: '确认', exact: true }).click();

    await expect(page.getByText('这个单位刚被其他人改过')).toBeVisible();
    await page.getByRole('button', { name: '重新加载最新' }).click();
    await expect(page.getByText('已加载服务端最新内容，请确认后再保存')).toBeVisible();
    await expect(nameInput).toHaveValue(N_RELOAD_SRV);
    // 没有落库：服务端仍是 API 改的那个名字
    expect(await findUnit(page, N_RELOAD_SRV)).toBeTruthy();
  });

  test('u5 批量停用：全是目标状态时如实说「无需变更」', async ({ page }) => {
    // 先进应用页：api() 要在页面上下文里读 localStorage 拿 token
    await gotoUnits(page);
    // 默认勾着「隐藏停用单位」，停用后就看不到行 → 先取消勾选，否则选不中
    const hideDisabled = page.getByRole('checkbox', { name: '隐藏停用单位' });
    if (await hideDisabled.isChecked()) await hideDisabled.click();
    for (const n of [N_BS1, N_BS2]) {
      expect((await patchUnit(page, n, { status: 'disabled' })).code).toBe('OK');
    }
    await focusKeyword(page, 'zpB');
    for (const n of [N_BS1, N_BS2]) {
      await rowOf(page, n).locator('.n-checkbox').first().click();
    }
    await page.getByRole('button', { name: /批量操作/ }).hover();
    await page.locator('.n-dropdown-option', { hasText: '批量停用' }).click();
    await expect(page.getByText('所选单位均已是停用状态，无需变更')).toBeVisible();
  });

  test('u6 停用引用语义：新商品挂停用单位拒 UNIT_DISABLED + 编辑沿用放行', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const l = await api(page, productContracts.productList, { page: 1, pageSize: 20, keywords: N_REF_P });
    for (const p of l.data.list) await deleteProductById(page, p.id);
    const stale = await findUnit(page, N_REF_U);
    if (stale) await api(page, dictionariesContracts.unitDelete, { id: stale.id, version: stale.version });

    const u = await createUnit(page, N_REF_U);
    const unitId = String(u);
    const created = await api(page, productContracts.productCreate, {
      code: REF_CODE,
      name: N_REF_P,
      aliases: [],
      unitId,
      salePrice: '10',
    });
    expect(created.code).toBe('OK');

    const off = await patchUnit(page, N_REF_U, { status: 'disabled' });
    expect(off.code).toBe('OK');

    const deny = await api(page, productContracts.productCreate, {
      code: `${REF_CODE}X`,
      name: `${N_REF_P}新`,
      aliases: [],
      unitId,
      salePrice: '10',
    });
    expect(deny.code).toBe('DICTIONARY_UNIT_DISABLED');

    // 编辑沿用放行（retained：unitId 同值沿用 → 停用不拦）
    const d = await api(page, productContracts.productDetail, { id: created.data.id });
    expect(d.code).toBe('OK');
    const update = await api(page, productContracts.productUpdate, {
      id: created.data.id,
      version: d.data.version,
      code: REF_CODE,
      name: N_REF_P,
      aliases: [],
      unitId,
      salePrice: '11',
    });
    expect(update.code).toBe('OK');

    const on = await patchUnit(page, N_REF_U, { status: 'enabled' });
    expect(on.code).toBe('OK');
  });

  test('u7 删除双防线：被商品引用 IN_USE 拒，删商品后可删', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const refUnit = await findUnit(page, N_REF_U);
    expect(refUnit).toBeTruthy();
    const denied = await api(page, dictionariesContracts.unitDelete, {
      id: refUnit!.id,
      version: refUnit!.version,
    });
    expect(denied.code).toBe('PRODUCT_IN_USE');
    expect(denied.message).toContain('引用');

    const l = await api(page, productContracts.productList, { page: 1, pageSize: 20, keywords: N_REF_P });
    const p = l.data.list.find((x: any) => x.name === N_REF_P);
    expect(p).toBeTruthy();
    const delProduct = await deleteProductById(page, p.id);
    expect(delProduct.code).toBe('OK');

    const refUnit2 = await findUnit(page, N_REF_U);
    expect(refUnit2).toBeTruthy();
    const del = await api(page, dictionariesContracts.unitDelete, {
      id: refUnit2!.id,
      version: refUnit2!.version,
    });
    expect(del.code).toBe('OK');
    expect(await findUnit(page, N_REF_U)).toBeUndefined();
  });

  test('u8 导入路径单位解析：缺失拒 + 停用拒（行级 issue，不整批失败）', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    for (const kw of [IMP_P1, IMP_P2]) {
      const l = await api(page, productContracts.productList, { page: 1, pageSize: 20, keywords: kw });
      for (const p of l.data.list) await deleteProductById(page, p.id);
    }
    const staleU = await findUnit(page, N_IMP_U);
    if (staleU) await api(page, dictionariesContracts.unitDelete, { id: staleU.id, version: staleU.version });

    const created = await api(page, dictionariesContracts.unitCreate, { name: N_IMP_U });
    expect(created.code).toBe('OK');
    const off = await patchUnit(page, N_IMP_U, { status: 'disabled' });
    expect(off.code).toBe('OK');

    const missing = await api(page, productImportCommitContract, {
      rows: [{ name: IMP_P1, unitName: `${N_IMP_U}不存在`, salePrice: '10' }],
      options: {},
    });
    expect(missing.code).toBe('OK');
    expect(missing.data.summary.imported).toBe(0);
    expect(missing.data.summary.failed).toBe(1);
    expect(missing.data.results[0].issues.map((i: any) => i.message).join(' ')).toContain('不存在');

    const disabled = await api(page, productImportCommitContract, {
      rows: [{ name: IMP_P2, unitName: N_IMP_U, salePrice: '10' }],
      options: {},
    });
    expect(disabled.code).toBe('OK');
    expect(disabled.data.summary.imported).toBe(0);
    expect(disabled.data.summary.failed).toBe(1);
    expect(disabled.data.results[0].issues.map((i: any) => i.message).join(' ')).toContain('已停用');

    const impUnit = await findUnit(page, N_IMP_U);
    expect(impUnit).toBeTruthy();
    const del = await api(page, dictionariesContracts.unitDelete, {
      id: impUnit!.id,
      version: impUnit!.version,
    });
    expect(del.code).toBe('OK');
  });

  test('u9 清理本次新建的锚点', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const rows = await listUnits(page);
    for (const row of rows) {
      if (ALL.includes(row.name)) {
        const r = await api(page, dictionariesContracts.unitDelete, { id: row.id, version: row.version });
        expect(['OK']).toContain(r.code);
      }
    }
  });
});
