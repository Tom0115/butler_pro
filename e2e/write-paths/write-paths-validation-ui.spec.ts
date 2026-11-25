import { test, expect, type Page } from '@playwright/test';

// 前端入参校验通路护栏（2026-10-27）：补 define-api 的「契约拒绝 → 人话 toast」链路。
//
// 为什么要单独一条：服务端那侧由 probe:validation 在 CI 里全量守着，但**前端先拒**
// 走的是另一条路——defineApi 的 parseBody → validationFailure → toastError →
// 抛 RequestError(handled=true)。这条链任何一环断了，用户看到的是"点了没反应"或
// 全局兜底那句"页面出现异常，请重试"，而真实原因（品牌名超 50 字）只在 console ——
// 2026-10 之前正是直接 `bodySchema.parse()` 抛裸 ZodError，落到 unhandledrejection。
//
// 用页面内直接调 api 模块而不是"输入框填超长值"：几乎所有输入框都有 maxlength，
// 打字路径打不出超限值（这正是 UI 侧已有的防线），要验的是**万一漏到 api 层**时的
// 表现。所以这里绕过输入框，直接以真实前端 bundle 调真实 api 函数。
//
// 断言四件事：
//   1. 抛出的 RequestError 带 code/message/details 三件套，与 VALIDATION_FAILED 同形；
//   2. toast 文案 = 契约原文（中文、带字段名），**不是**通用异常兜底话术；
//   3. 「页面出现异常」一次都不出现（防双弹/防退化成全局兜底）；
//   4. 全屏只弹了 1 条（parseBody 弹一次，全局兜底必须跳过）。

const GENERIC_TEXT = '页面出现异常';

// 页面内动态 import 的是 **Vite dev server 的源路径**（'/src/api/dictionaries.ts'），不是
// 模块 id——tsc 在 e2e/tsconfig.json 里解析不了它（TS2307）。刻意用拼接而不是字面量：
// 字面量写上去 tsc 会当成真实模块去解析，恒报错；而 `override` 之类指令又会把真实
// 漂移（文件搬家）一起静音。拼接后 tsc 放弃解析，运行时由 Vite 负责，路径错了
// 就在浏览器里当场 throw，比编译期指令更诚实。
function apiModulePath(): string {
  return ['', 'src', 'api', 'dictionaries.ts'].join('/');
}

/** 页面内直接调用真实 api 函数，捕获其抛出的 RequestError 形状 */
async function callBrandCreate(page: Page, name: string) {
  const modPath = apiModulePath();
  return page.evaluate(
    async ([p, n]: [string, string]) => {
      const mod = (await import(/* @vite-ignore */ p)) as {
        dictionariesApi: { brandCreate: (body: { name: string }) => Promise<unknown> };
      };
      try {
        await mod.dictionariesApi.brandCreate({ name: n });
        return { threw: false as const };
      } catch (err) {
        const e = err as { code?: string; message?: string; details?: unknown; handled?: boolean };
        return {
          threw: true as const,
          code: e.code,
          message: e.message,
          details: e.details,
          handled: e.handled,
        };
      }
    },
    [modPath, name] as [string, string],
  );
}

/** 当前可见的 toast 文本列表（naive 的 discrete message 落在 body 末尾） */
async function toastTexts(page: Page): Promise<string[]> {
  return page.locator('.n-message__content').allInnerTexts();
}

test.describe.serial('前端入参校验通路', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('v1 前端先拒：toast 是契约原文，不是「页面出现异常」', async ({ page }) => {
    // 品牌名上限 50（packages/api-contracts/src/dictionaries/brand.ts 的 requiredTextField('品牌名称', BRAND_NAME_MAX)）
    const result = await callBrandCreate(page, 'x'.repeat(51));

    expect(result.threw).toBe(true);
    if (!result.threw) return;
    expect(result.code).toBe('VALIDATION_FAILED');
    expect(result.handled).toBe(true);
    expect(result.message).toContain('品牌名称最长 50 个字符');
    // 字段定位可用（表单标红依赖它，与 probe:validation 的服务端断言同口径）
    expect(result.details).toEqual([{ field: 'name', message: '品牌名称最长 50 个字符' }]);

    const texts = await toastTexts(page);
    expect(texts.length).toBe(1);
    expect(texts[0]).toContain('品牌名称最长 50 个字符');
    expect(texts.join('\n')).not.toContain(GENERIC_TEXT);
  });

  test('v2 未 catch 也不双弹：全局兜底按 handled 跳过', async ({ page }) => {
    // 不 await / 不 catch —— 模拟"调用方忘了处理"的漏网情形
    const modPath = apiModulePath();
    await page.evaluate(
      async ([p, n]: [string, string]) => {
        const mod = (await import(/* @vite-ignore */ p)) as {
          dictionariesApi: { brandCreate: (body: { name: string }) => Promise<unknown> };
        };
        void mod.dictionariesApi.brandCreate({ name: n });
      },
      [modPath, 'y'.repeat(51)] as [string, string],
    );
    // 等一拍让 unhandledrejection 走到全局守卫
    await page.waitForTimeout(500);

    const texts = await toastTexts(page);
    expect(texts.length).toBe(1);
    expect(texts[0]).toContain('品牌名称最长 50 个字符');
    expect(texts.join('\n')).not.toContain(GENERIC_TEXT);
  });
});
