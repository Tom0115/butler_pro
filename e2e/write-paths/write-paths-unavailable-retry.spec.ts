import { test, expect, type Page } from '@playwright/test';
import { ERR, productContracts, masterDataContracts } from '@butler/api-contracts';
import { api } from '../helpers/api';

// 「系统繁忙」自动重试一次的 GUI 护栏（2026-11-04）。
//
// 为什么要单独一条：`probe:statement-budget` 证明了「池满时服务端真的会回 SYSTEM_UNAVAILABLE」，
// 单测证明了「算出来的等待时长是对的」，但**两者之间那根线**没人验过——用户点保存、服务端回繁忙、
// 前端悄悄重发一次、最后只建出一条商品且屏幕上不该出现任何红字。这条用例就是那根线。
//
// 造场景：第一次请求让 Playwright 网关直接回服务端那种信封（code=SYSTEM_UNAVAILABLE +
// details.retryAfterMs=300，形状见 server http-exception.filter.ts），第二次放行给真服务端。
// 这样既不用真把 10 个连接打满（那要多进程和一个会 pg_sleep 的端点），又走的是**真的**拦截器、
// 真的幂等键、真的建档事务。
//
// 三个断言各有分工：
//   ① 两次请求的 x-idempotency-key 必须相同 —— 换键就等于「两次提交」，幂等键白给了；
//   ② 第二次必须真的发出去（且很快，不是等到用户再点）—— 「自动」二字的全部内容；
//   ③ 屏幕上一条 toast / 弹窗都没有，而库里只有一条商品 —— 自动重试不能把「中间那次失败」漏给用户看。
const stamp = `${Date.now()}`.slice(-8);
const NAME_AUTO_RETRY = `__e2e:繁忙重试${stamp}`;

/** 等两帧：naive 的 message 是 nextTick 才挂载，不刷帧就断「必须不存在」会空转绿灯（坑 160 教训二） */
async function flushUi(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

test.describe.serial('系统繁忙自动重试', () => {
  test('连接池排队超时 → 前端自动重发一次（同一个幂等键）→ 只建一条、屏幕无红字', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const units = await api(page, masterDataContracts.unitOptions);
    const unit = (units.data?.list ?? []).find(
      (u: { status: string }) => u.status === 'enabled',
    ) as { id: number; name: string } | undefined;
    expect(unit, '库里需要至少一个启用中的单位').toBeTruthy();
    if (!unit) return;

    await page.goto('/product/list');
    await page.getByRole('button', { name: '新增商品' }).click();
    await page.waitForURL('**/product/create');

    await page
      .locator('.n-form-item')
      .filter({ hasText: '商品名称' })
      .locator('input')
      .first()
      .fill(NAME_AUTO_RETRY);
    await page.locator('.n-form-item').filter({ hasText: '主单位' }).locator('.n-base-selection').click();
    await page.getByText(unit.name, { exact: true }).last().click();
    await page.getByPlaceholder('必填').fill('7.00');

    // 第一次：按服务端的信封回「繁忙」（真服务端在池满时发的就是这一份）；之后一律放行
    const attemptKeys: Array<string | undefined> = [];
    const attemptAt: number[] = [];
    let firstAttempt = true;
    await page.route('**/api/product/create', async (route) => {
      attemptKeys.push(route.request().headers()['x-idempotency-key']);
      attemptAt.push(Date.now());
      if (firstAttempt) {
        firstAttempt = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            code: ERR.SYSTEM.UNAVAILABLE,
            message: '系统繁忙（数据库连接排队已满），请约 5 秒后重试',
            data: null,
            details: { retryAfterMs: 300 },
          }),
        });
        return;
      }
      await route.continue();
    });

    try {
      await page.getByRole('button', { name: '保 存' }).click();

      // ② 自动重发：两次请求，且间隔在「服务端建议的 300ms」量级（不是等用户再点）
      await expect
        .poll(() => attemptKeys.length, { timeout: 15_000, message: '应自动重发一次' })
        .toBe(2);
      expect(attemptAt[1]! - attemptAt[0]!, '重试应几乎立刻发生（等待 = details.retryAfterMs）').toBeGreaterThanOrEqual(250);
      expect(attemptAt[1]! - attemptAt[0]!, '不该动不动等满服务端建议的 5 秒').toBeLessThan(5_000);

      // ① 同一个幂等键：重试是「同一次提交」，不是两次
      expect(attemptKeys[0], '第一次必须带幂等键').toBeTruthy();
      expect(attemptKeys[1], '重试必须沿用同一个键').toBe(attemptKeys[0]);

      // 重试成功后正常跳回列表
      await page.waitForURL('**/product/list', { timeout: 15_000 });

      // ③ 中间那次失败不许漏给用户：没有**错误** toast、没有弹窗。
      // 「保存成功」那条是正常成功提示，必须还在——它的存在正好证明重试走的是正常成功路径，
      // 而不是「失败被吞掉、页面靠别的机制跳走」。
      await flushUi(page);
      expect(
        await page.locator('.n-message--error-type').count(),
        '中间那次「系统繁忙」不该弹错误 toast（用户只该看到最后成功）',
      ).toBe(0);
      expect(await page.locator('.n-message').count(), '成功提示应当照常出现').toBeGreaterThan(0);
      expect(await page.locator('.n-dialog').count(), '自动重试成功不该弹任何对话框').toBe(0);

      const list = await api(page, productContracts.productList, {
        keywords: NAME_AUTO_RETRY,
        page: 1,
        pageSize: 10,
      });
      expect(list.data?.total ?? 0, '两次请求只该建出一条商品').toBe(1);
    } finally {
      await page.unroute('**/api/product/create');
      // 按名字清理，而不是只删 createdId：断言在半途失败时 createdId 还没赋值，
      // 那样每跑一次失败都会往库里留一条临时商品（本轮就漏了两条，坑 140 的同型）。
      const leftovers = await api(page, productContracts.productList, {
        keywords: NAME_AUTO_RETRY,
        page: 1,
        pageSize: 20,
      });
      for (const row of leftovers.data?.list ?? []) {
        const del = await api(page, productContracts.productDelete, { id: row.id });
        expect(del.code, `清理临时商品应成功：${del.message ?? ''}`).toBe('OK');
      }
    }
  });
});
