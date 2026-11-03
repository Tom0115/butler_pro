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
// 原位换单那条用例的三条数据：种子（拿去复制）/ 被放弃的草稿 / 换单后真正要建的
const NAME_COPY_SEED = `__e2e:换单:种子${stamp}`;
const NAME_ABANDONED = `__e2e:换单:草稿${stamp}`;
const NAME_AFTER_SWITCH = `__e2e:换单:结果${stamp}`;

/** 填「商品名称 / 主单位 / 销售价」三个必填项（表单页结构见 client/src/pages/product/Form.vue） */
async function fillNameUnitPrice(page: Page, name: string, unitName: string, price: string) {
  await page
    .locator('.n-form-item')
    .filter({ hasText: '商品名称' })
    .locator('input')
    .first()
    .fill(name);
  await page.locator('.n-form-item').filter({ hasText: '主单位' }).locator('.n-base-selection').click();
  await page.getByText(unitName, { exact: true }).last().click();
  await page.getByPlaceholder('必填').fill(price);
}

/** 换单/离开表单时若弹了「放弃未保存的修改？」，按「放弃修改并切换」确认（tab 守卫，Form.vue 注册） */
async function discardIfAsked(page: Page) {
  const discard = page.getByRole('button', { name: '放弃修改并切换' });
  // 守卫是同步弹的，但要给它一点渲染时间；没弹（表单不脏）就什么都不做
  const appeared = await discard
    .waitFor({ state: 'visible', timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (appeared) await discard.click();
}

/**
 * 等两帧，让「刚刚同步触发的」UI 副作用（toast / 弹窗）真的挂到 DOM 上。
 * 对「某元素必须不存在」这类断言必须有这一步：naive 的 message 是 nextTick 才挂载的，
 * 直接断言 count=0 会在挂载之前就通过——空转的绿灯（2026-11-03 实测：故意让 toast 与弹窗并存，断言照样绿）。
 */
async function flushUi(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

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

      // 同一次失败只给一个提示（frontend.md「唯一弹点」，2026-11-03 改为 presentFailure 单点）：
      // 弹窗接管了这次失败，拦截器就不许再叠一条 toast。toast 默认存活 3s，与弹窗同屏可见，计数必须是 0。
      await flushUi(page); // 先等两帧：message 是 nextTick 才挂载的，不刷帧就在挂载前断言恒绿（空转）
      // 负断言必须取快照判：`toHaveCount(0)` 会一直重试到 5s 超时，而 toast 3s 就自己消失了——无论有没有弹过都绿
      expect(await page.locator('.n-message').count(), '失败已由弹窗呈现，不该再弹 toast').toBe(0);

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

  // 原位换单 = 同一个签（tabKey 只有一个实例）换一份内容，见 client/src/router/index.ts 的 ProductCreate。
  // 修复前的行为：上一次提交失败后内存里的 submitIntent 还握着旧键，换单不清 → 新内容用旧键提交
  // → 守卫判 content-changed，弹出「上一次提交可能已成功」，用户必须手动换键才能存下这条。
  test('同签原位换单（列表 → 复制）不沿用上一次失败的提交意图，换单后一次保存即成功', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const units = await api(page, masterDataContracts.unitOptions);
    const unit = (units.data?.list ?? []).find((item) => item.status === 'enabled');
    expect(unit, '需要一个启用单位才能建档').toBeTruthy();
    if (!unit) return;

    const seed = await createWithKey(page, randomUUID(), {
      name: NAME_COPY_SEED,
      unitId: unit.id,
      salePrice: '5.00',
    });
    expect(seed.code, `种子建档应成功：${seed.message ?? ''}`).toBe('OK');
    const seedId = seed.data?.id as number;

    let abandonedId: number | undefined;
    let createdId: number | undefined;
    try {
      // ① 用户路径：列表 → 点「新增商品」（SPA 内导航，不是直接 goto 表单页）
      await page.goto('/product/list');
      await page.waitForLoadState('networkidle');
      await page.getByRole('button', { name: '新增商品' }).click();
      await page.waitForURL((url) => url.pathname === '/product/create');
      await fillNameUnitPrice(page, NAME_ABANDONED, unit.name, '1.00');

      // ② 让服务端真收下这次提交、但把响应丢掉：表单留在原页，内存里的提交意图还握着这个键
      let dropped = false;
      await page.route('**/api/product/create', async (route) => {
        if (dropped) {
          await route.continue();
          return;
        }
        dropped = true;
        await route.fetch(); // 业务要真的成功，否则测不出「同键换内容」
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'SYSTEM_ERROR', message: '模拟响应丢失' }),
        });
      });
      await page.getByRole('button', { name: '保 存' }).click();
      await expect.poll(() => dropped, { timeout: 15_000 }).toBe(true);
      await expect(page, '响应丢失后应留在表单页').toHaveURL(/\/product\/create/);

      // 应用方不接管的失败（SYSTEM_ERROR 不在 presentSubmitFailure 的分支里）必须回落成 toast：
      // 既证明「没人接就弹」的不变式成立，也让下面那条「弹窗时 .n-message 计数 0」不是空转（选择器自证）
      await expect(page.locator('.n-message')).toHaveCount(1, { timeout: 5_000 });
      const abandonedList = await api(page, productContracts.productList, {
        keywords: NAME_ABANDONED,
        page: 1,
        pageSize: 10,
      });
      abandonedId = (abandonedList.data?.list ?? [])[0]?.id;

      // ③ 回列表，对种子行点「更多 → 复制」：同一个签原位换单
      await page.goBack();
      await page.waitForURL((url) => url.pathname === '/product/list');
      await discardIfAsked(page);
      const seedRow = page.locator('tbody tr').filter({ hasText: NAME_COPY_SEED }).first();
      await expect(seedRow).toBeVisible();
      await seedRow.getByRole('button', { name: '更多' }).click();
      await page.getByText('复制', { exact: true }).click();
      // 表单是脏的（草稿 A），换签会先被 tab 守卫拦住——确认放弃后 watcher 才跑，loadFor 才重置提交意图
      await discardIfAsked(page);
      await page.waitForURL(
        (url) => url.pathname === '/product/create' && url.searchParams.get('copy') === String(seedId),
      );

      // ④ 只改名称，点一次保存：换单即换意图，必须换新键、一次成功
      await page
        .locator('.n-form-item')
        .filter({ hasText: '商品名称' })
        .locator('input')
        .first()
        .fill(NAME_AFTER_SWITCH);
      await page.getByRole('button', { name: '保 存' }).click();
      await page.waitForURL((url) => url.pathname === '/product/list', { timeout: 10_000 });
      await expect(page.getByText('上一次提交已成功'), '换单后不该再撞上一次的键').toBeHidden();

      const afterList = await api(page, productContracts.productList, {
        keywords: NAME_AFTER_SWITCH,
        page: 1,
        pageSize: 10,
      });
      expect(afterList.data?.total ?? 0, '换单后应一次建成').toBe(1);
      createdId = (afterList.data?.list ?? [])[0]?.id;

      const slot = await page.evaluate((key) => sessionStorage.getItem(key), INTENT_STORAGE_KEY);
      expect(slot, '成功后提交意图槽位应清空').toBeNull();
    } finally {
      await page.evaluate((key) => sessionStorage.removeItem(key), INTENT_STORAGE_KEY);
      for (const [id, label] of [
        [createdId, '换单后'],
        [abandonedId, '被放弃的草稿'],
        [seedId, '种子'],
      ] as const) {
        if (!id) continue;
        const del = await api(page, productContracts.productDelete, { id });
        expect(del.code, `清理${label}商品应成功：${del.message ?? ''}`).toBe('OK');
      }
    }
  });
});
