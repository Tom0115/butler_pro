import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { productContracts, masterDataContracts } from '@butler/api-contracts';
import { api } from '../helpers/api';

// 幂等冲突弹窗的 GUI 实操护栏（2026-11-03）：真服务端 + 真浏览器，不打桩。
//
// 为什么要有它：后端那侧（probe:idempotency-timeout）证明了「同键换内容会被拒、不会多建一条」，
// 但用户能不能看懂这次拒绝，取决于前端有没有把 details.idempotency 翻译成「先去核对」的弹窗。
// 此前这块只有一个 `logger` 都没有的分支：错误被全局 toast 成一句「数据正被其他操作修改」，
// 用户看到会以为是网络问题，原地再点一次保存 —— 正好又撞一次键。
//
// 造场景（不碰库里既有数据，也不改后端）：
//   1. 用真实接口 + 幂等键 K 建一条**自己的**临时商品（内容是 A）→ 服务端把 K 记成 completed；
//   2. 把 K 写进 sessionStorage 的提交意图槽位（前端刷新后复用同一个键，见 client/src/api/idempotency.ts）；
//   3. 打开新增商品页，填一个**不同**的内容 B，点保存 → 真守卫判「键用过、内容变了」并拒绝；
//   4. 断言弹窗出现（文案要给出上一次那条的编码）、B 没被建出来；换键后原地重试必须成功建出 B（旧键不自愈 = 死锁，刷新也不换键）。
const INTENT_STORAGE_KEY = 'butler:submit-intent:product-create';
const stamp = `${Date.now()}`.slice(-8);
const NAME_SEED = `__e2e:幂等:种子${stamp}`;
const NAME_FORM = `__e2e:幂等:表单${stamp}`;

/** 页内发一次带幂等头的真实建档请求（同 helpers/api 的 api()，只是要多带一个头） */
async function createWithKey(
  page: Page,
  key: string,
  body: { name: string; unitId: number; salePrice: string },
): Promise<{ code: string; message?: string; data?: { id: number } }> {
  return page.evaluate(
    async ({ path, k, b }) => {
      const auth = JSON.parse(localStorage.getItem('butler-auth') || '{}');
      const res = await fetch(`/api${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
          'x-idempotency-key': k,
        },
        body: JSON.stringify(b),
      });
      return res.json();
    },
    { path: productContracts.productCreate.path, k: key, b: body },
  );
}

test.describe.serial('幂等冲突弹窗', () => {
  test('同一幂等键换了内容 → 弹「上一次提交已成功」并指出上一条编码，且不重复建档', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const units = await api(page, masterDataContracts.unitOptions);
    const unit = (units.data?.list ?? []).find(
      (u: { status: string }) => u.status === 'enabled',
    ) as { id: number; name: string } | undefined;
    expect(unit, '库里需要至少一个启用中的单位').toBeTruthy();
    if (!unit) return;

    // ① 真实建档：键 K 与内容 A 绑定，服务端行状态变 completed
    const key = randomUUID();
    const seed = await createWithKey(page, key, {
      name: NAME_SEED,
      unitId: unit.id,
      salePrice: '1.00',
    });
    expect(seed.code, `种子建档应成功：${seed.message ?? ''}`).toBe('OK');
    const seedId = seed.data?.id;
    expect(seedId).toBeTruthy();
    let createdId: number | undefined;

    try {
      // ② 把键写进提交意图槽位：刷新/重新进页面后前端仍会用它（这正是本次修复的持久化点）
      await page.evaluate(
        ([slot, k]) => sessionStorage.setItem(slot, JSON.stringify({ key: k, at: Date.now() })),
        [INTENT_STORAGE_KEY, key],
      );

      // ③ 打开新增页，填不同内容 B
      await page.goto('/product/create');
      await page.waitForLoadState('networkidle');
      await page
        .locator('.n-form-item')
        .filter({ hasText: '商品名称' })
        .locator('input')
        .first()
        .fill(NAME_FORM);

      const unitItem = page.locator('.n-form-item').filter({ hasText: '主单位' });
      await unitItem.locator('.n-base-selection').click();
      await page.getByText(unit.name, { exact: true }).last().click();
      await page.getByPlaceholder('必填').fill('2.00');

      await page.getByRole('button', { name: '保 存' }).click();

      // ④ 真守卫拒绝 → 前端必须说清「上一次已经成功、建的是哪条」（不是一句「数据正被其他操作修改」）
      await expect(page.getByText('上一次提交已成功')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(`上一次提交已经建好了商品「${NAME_SEED}」`)).toBeVisible();
      await expect(page.getByRole('button', { name: '去编辑已有商品' })).toBeVisible();

      // 留在本页：不自动重发；但键已经换掉（content-changed 的旧键在 24h 内不可再用）
      await page.getByRole('button', { name: '留在此页' }).click();
      await expect(page.getByText('上一次提交已成功')).toBeHidden();

      // ⑤ 拒绝的这一次确实没建出 B
      const listBefore = await api(page, productContracts.productList, {
        keywords: NAME_FORM,
        page: 1,
        pageSize: 10,
      });
      expect(listBefore.data?.total ?? 0, '改过内容的那条不该存在').toBe(0);

      // ⑥ 换键后原地重试 = 一次真正的新提交：必须建出 B 并跳回列表。
      // 旧行为是同键再撞同一句话（刷新也不换键），用户永远出不去 —— 这条断言就是那个死锁的回归护栏。
      await page.getByRole('button', { name: '保 存' }).click();
      await page.waitForURL((url) => url.pathname === '/product/list', { timeout: 10_000 });
      const listAfter = await api(page, productContracts.productList, {
        keywords: NAME_FORM,
        page: 1,
        pageSize: 10,
      });
      expect(listAfter.data?.total ?? 0, '换键重试应建出这条商品').toBe(1);
      createdId = (listAfter.data?.list ?? [])[0]?.id;

      // 成功即作废提交意图：下一次新建必须换新键（否则会回放上一次的响应）
      const slot = await page.evaluate((key) => sessionStorage.getItem(key), INTENT_STORAGE_KEY);
      expect(slot).toBeNull();
    } finally {
      await page.evaluate(
        (slot) => sessionStorage.removeItem(slot),
        INTENT_STORAGE_KEY,
      );
      if (createdId) {
        const delForm = await api(page, productContracts.productDelete, { id: createdId });
        expect(delForm.code, `清理表单商品应成功：${delForm.message ?? ''}`).toBe('OK');
      }
      if (seedId) {
        const del = await api(page, productContracts.productDelete, { id: seedId });
        expect(del.code, `清理种子商品应成功：${del.message ?? ''}`).toBe('OK');
      }
    }
  });
});
