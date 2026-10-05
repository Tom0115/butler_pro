import { expect, test, type Locator, type Page } from '@playwright/test';

// EntryTable 开单表格的核心行为链持久化用例（组件回归护栏）：
// 载体 = 演示页 /dev/entry-table——mock 数据（150ms 模拟延迟恰好覆盖 suggest 竞态）、
// 免后端免登录（占位 butler-auth 过纯前端守卫）、静态样本、列定义覆盖全部特性
// （锁定/suggest/decimal/静态列/默认隐藏）。自包含：只需 webServer 起的 vite，无需 server/数据库。
// 演示页列名：商品名称 | 规格型号 | 单位 | 数量 | 单价 | 折扣率 | 折扣价(静态) | 金额(静态) | 备注；
// 商品编码/品牌默认隐藏（面板可见）。mock 搜「开」首条 = 德力西小型断路器空气开关…

const DEMO = '/dev/entry-table';

// 每用例独立环境：占位登录态过纯前端守卫。清理不需要——Playwright 每 test 全新 context，
// storage 天然为空；且 addInitScript 每次导航（含用例内的 reload）都会重跑，
// 若在此清持久化键会把用例中途落盘的数据自毁
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'butler-auth',
      JSON.stringify({
        token: 'e2e-placeholder',
        user: { id: 1, username: 'e2e', name: 'e2e', role: 'admin', permissions: [], mustChangePassword: false },
      }),
    );
  });
  await page.goto(DEMO);
  await expect(page.locator('.entry-table thead th')).toHaveCount(10); // 序号 + 9 默认列
});

// 按表头文本取某行某列的 td（表头数组含序号列首项，与 td 下标天然对齐）
async function cell(page: Page, row: number, header: string): Promise<Locator> {
  const headers = await page.locator('.entry-table thead th').allInnerTexts();
  const idx = headers.findIndex((h) => h.trim() === header);
  expect(idx, `列头存在：${header}`).toBeGreaterThan(0);
  return page.locator('.entry-table tbody tr').nth(row).locator('td').nth(idx);
}

// 当前激活格所在列的表头名
async function activeHeader(page: Page): Promise<string> {
  const headers = await page.locator('.entry-table thead th').allInnerTexts();
  const td = page.locator('.entry-cell.is-active').first();
  const idx = await td.evaluate((el) => [...(el.parentElement as HTMLElement).children].indexOf(el));
  return (headers[idx] ?? '').trim();
}

// 非编辑态展示文本（编辑态下 span 不存在，返回空串）
async function cellText(page: Page, row: number, header: string): Promise<string> {
  const td = await cell(page, row, header);
  return (await td.locator('.entry-text').textContent()) ?? '';
}

test('decimal 链路：全角净化 / 杂字符收敛 / 吞键恢复 / minimal 与 canonical 归一', async ({ page }) => {
  const qty = await cell(page, 0, '数量');
  await qty.click();
  const input = qty.locator('input');
  await expect(input).toBeFocused();

  // 全角数字与杂字符收敛为打字中间态
  await input.fill('１２');
  await expect(input).toHaveValue('12');
  await input.fill('12abc');
  await expect(input).toHaveValue('12');

  // 纯非法击键（全选替换为字母）：吞键恢复最近合法值
  await input.fill('abc');
  await expect(input).toHaveValue('12');

  // 退出激活归一：数量列 minimalDecimal（2.555 → 2.56）
  await input.fill('2.555');
  (await cell(page, 0, '单价')).click();
  await expect.poll(() => cellText(page, 0, '数量')).toBe('2.56');

  // 单价列 canonical（12.5 → 12.50）
  const price = await cell(page, 0, '单价');
  await price.click();
  await price.locator('input').fill('12.5');
  (await cell(page, 0, '折扣率')).click();
  await expect.poll(() => cellText(page, 0, '单价')).toBe('12.50');
});

test('suggest 竞态：输入后立即回车 → 到达即选首条 + pickJumpTo 落数量格', async ({ page }) => {
  const name = await cell(page, 0, '商品名称');
  await name.click();
  const input = name.locator('input');
  // 立即回车（防抖 200ms 未到）：立即搜并"到达即选首条"
  await input.fill('开');
  await input.press('Enter');

  await expect.poll(() => cellText(page, 0, '商品名称')).toContain('德力西');
  // 选中后焦点落数量格（pickJumpTo），候选层关闭
  await expect.poll(() => activeHeader(page)).toBe('数量');
  await expect(page.locator('.entry-suggest')).toHaveCount(0);
  // 选品写入：单位带出（onPick 写行）
  await expect.poll(async () => (await cellText(page, 0, '单位')).length).toBeGreaterThan(0);
});

test('候选层表格形态：层内滚动后表头贴顶无缝隙、高亮行不被吸顶表头遮挡', async ({ page }) => {
  const name = await cell(page, 0, '商品名称');
  await name.click();
  await name.locator('input').fill('开');
  // 「开」命中 7 条（两行形态最大高 360 ≈ 表头 + 6 行），等待结果到达
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  const count = await page.locator('.entry-suggest-table tbody tr').count();
  expect(count).toBeGreaterThanOrEqual(7);

  // ↓ 逐步走到末条：触发层内滚动（scrollIntoView 按 scroll-padding 避让吸顶表头）
  for (let i = 1; i < count; i++) await page.keyboard.press('ArrowDown');

  const geo = await page.evaluate(() => {
    const layer = document.querySelector('.entry-suggest') as HTMLElement;
    const th = layer.querySelector('thead th') as HTMLElement;
    const hl = layer.querySelector('.is-highlight') as HTMLElement;
    return {
      scrollTop: layer.scrollTop,
      thOffset: th.getBoundingClientRect().top - layer.getBoundingClientRect().top,
      thBottom: th.getBoundingClientRect().bottom,
      hlTop: hl.getBoundingClientRect().top,
    };
  });
  // 层内确实发生了滚动（滚动场景成立）
  expect(geo.scrollTop).toBeGreaterThan(0);
  // 表头贴滚动视口顶（1px 边框之内，无 padding 天窗缝隙）
  expect(geo.thOffset).toBeLessThanOrEqual(2);
  // 高亮行完整露出在表头下缘之下（不被吸顶表头盖住——修复前 scrollIntoView 不避让必被盖）
  expect(geo.hlTop).toBeGreaterThanOrEqual(geo.thBottom - 0.5);
});

test('候选层页面级滚动宿主：贴锚格正下方展开、锚格不被盖、层完整落在视口内（POS/DocShell 场景）', async ({ page }) => {
  // 宿主把 EntryTable 放进页面级滚动容器（POS 经 DocShell 的 n-scrollbar 形态）：wrap 随内容
  // 膨胀、真正裁剪可视区的是祖先。fixed 架构（2026-09-22）下层 teleport 到 body 不受 wrap/祖先
  // 裁剪——锚格正下方展开（盖住下方/表外内容是接受的下拉语义），锚格本身永不被盖，层完整落在
  // 视口内。注入滚动祖先模拟该宿主做回归（Playwright click 自动滚容器让锚点入视）
  await page.evaluate(() => {
    const root = document.querySelector('.entry-table-root') as HTMLElement;
    const host = root.parentElement as HTMLElement;
    const scroller = document.createElement('div');
    scroller.style.cssText = 'height: 240px; overflow: auto';
    // 中间无高度层（模拟 DocShell 的内容 div）：断掉 height:100% 链，wrap 随内容膨胀、
    // 真正裁剪发生在 scroller——与 POS/DocShell 的实际形态一致
    const inner = document.createElement('div');
    const spacer = document.createElement('div');
    spacer.style.height = '80px';
    inner.append(spacer, root);
    scroller.append(inner);
    host.append(scroller);
    root.style.height = '500px';
    scroller.scrollTop = 99999;
  });
  const rows = page.locator('.entry-table tbody tr');
  const n = await rows.count();
  const anchor = rows.nth(n - 1).locator('td.entry-cell').nth(0);
  await anchor.click();
  await anchor.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  await page.waitForTimeout(300);

  const geo = await page.evaluate(() => {
    const layer = document.querySelector('.entry-suggest') as HTMLElement;
    const td = document.querySelector('.entry-cell.is-active') as HTMLElement;
    const lr = layer.getBoundingClientRect();
    const tr = td.getBoundingClientRect();
    return { layerTop: lr.top, layerH: lr.height, anchorBottom: tr.bottom, vh: innerHeight };
  });
  expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2); // 贴锚格正下方
  expect(geo.layerTop).toBeGreaterThanOrEqual(geo.anchorBottom - 0.5); // 锚格永不被盖
  expect(geo.layerTop + geo.layerH).toBeLessThanOrEqual(geo.vh + 1); // 层完整在视口内（不被注入容器裁剪）
  expect(geo.layerH).toBeGreaterThanOrEqual(140); // 不是被钳剩的细条
});

test('锁定双形态：绑定行身份格硬锁不可激活，名称格重搜入口离开未选回填', async ({ page }) => {
  // 先选品（竞态路径）绑定行
  const name = await cell(page, 0, '商品名称');
  await name.click();
  await name.locator('input').fill('开');
  await name.locator('input').press('Enter');
  await expect.poll(() => cellText(page, 0, '商品名称')).toContain('德力西');

  // 硬锁：规格格带 is-locked 且点击不出输入框
  const spec = await cell(page, 0, '规格型号');
  await expect(spec).toHaveClass(/is-locked/);
  await spec.click();
  await expect(spec.locator('input')).toHaveCount(0);

  // 重搜入口：名称格仍可激活，输入乱串后离开未选中 → 回填原值
  await name.click();
  await expect(name.locator('input')).toHaveCount(1);
  const before = await name.locator('input').inputValue();
  await name.locator('input').fill('xyz不选');
  (await cell(page, 0, '备注')).click();
  await expect.poll(() => cellText(page, 0, '商品名称')).toBe(before);
});

test('Enter 跳格链：行内逐格、静态列跳过、行尾落下一行首格；行增删', async ({ page }) => {
  // 数量 → Enter → 单价
  const qty = await cell(page, 0, '数量');
  await qty.click();
  await qty.locator('input').press('Enter');
  await expect.poll(() => activeHeader(page)).toBe('单价');
  // 单价 → Enter → 折扣率
  await page.locator('.entry-cell.is-active input').press('Enter');
  await expect.poll(() => activeHeader(page)).toBe('折扣率');
  // 折扣率 → Enter → 备注（折扣价/金额为静态列被跳过）
  await page.locator('.entry-cell.is-active input').press('Enter');
  await expect.poll(() => activeHeader(page)).toBe('备注');
  // 行尾 Enter → 下一行首格（商品名称）
  await page.locator('.entry-cell.is-active input').press('Enter');
  await expect.poll(() => activeHeader(page)).toBe('商品名称');

  // 行增删：⊕ 在下方插入一行、⊖ 删除一行
  const rows = page.locator('.entry-table tbody tr');
  await expect(rows).toHaveCount(5);
  await page.locator('.row-op.is-add').first().click();
  await expect(rows).toHaveCount(6);
  await page.locator('.row-op.is-del').first().click();
  await expect(rows).toHaveCount(5);
});

test('固定行文档（?fixed=1）：无 ⊕⊖、末行末格 Enter 不续行、Ctrl+D 禁抄、悬停序号恒显', async ({ page }) => {
  await page.goto(`${DEMO}?fixed=1`);
  await expect(page.locator('.entry-table-root')).toHaveClass(/is-fixed-rows/);
  await expect(page.locator('.row-op')).toHaveCount(0);

  // 末行末格（备注）Enter → 不请求插行：行数不变、编辑态驻留原格
  const rows = page.locator('.entry-table tbody tr');
  const count = await rows.count();
  const lastCell = await cell(page, count - 1, '备注');
  await lastCell.click();
  await lastCell.locator('input').press('Enter');
  await expect(rows).toHaveCount(count);
  await expect.poll(() => activeHeader(page)).toBe('备注');

  // Ctrl+D 禁抄：首行录名、次行空名格 Ctrl+D 不被抄入（自由行模式下该路径会复制上一行）
  const r0name = await cell(page, 0, '商品名称');
  await r0name.click();
  await r0name.locator('input').fill('甲');
  await page.locator('.entry-cell.is-active input').press('Escape'); // 关候选层
  const r1name = await cell(page, 1, '商品名称');
  await r1name.click();
  await r1name.locator('input').press('Control+d');
  await expect(r1name.locator('input')).toHaveValue('');

  // 悬停序号恒显（自由行模式悬停时序号让位给 ⊕⊖，固定行无让位）
  await rows.nth(0).hover();
  await expect(rows.nth(0).locator('.idx-num')).toBeVisible();
});

test('面板：勾选显隐即时生效与落盘、唯一可见列禁用守卫、重置回默认集', async ({ page }) => {
  await page.locator('button[aria-label="配置展示列"]').click();
  const rows = page.locator('.col-settings-row');
  await expect(rows).toHaveCount(11); // 含隐藏列全列出

  // 勾选「商品编码」→ 表头出现该列 + hidden 落盘（code 转可见，只剩 brand 隐藏）
  await page.locator('.col-settings-row[data-key="code"] .n-checkbox').click();
  await expect(page.locator('.entry-table thead th', { hasText: '商品编码' })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-cols:dev-entry-table')))
    .toContain('"hidden":["brand"]');

  // 逐列取消到只剩「商品名称」→ 其 checkbox 禁用（至少保留一列守卫）
  for (const key of ['code', 'spec', 'unit', 'qty', 'price', 'discount', 'priceAfter', 'amount', 'remark']) {
    await page.locator(`.col-settings-row[data-key="${key}"] .n-checkbox`).click();
  }
  await expect(page.locator('.entry-table thead th')).toHaveCount(2); // 序号 + 商品名称
  await expect(page.locator('.col-settings-row[data-key="name"] .n-checkbox')).toHaveClass(/n-checkbox--disabled/);

  // 重置 → 回默认集（编码/品牌收起）+ 按钮回禁用态
  await page.locator('.col-settings-head button', { hasText: '重置' }).click();
  await expect(page.locator('.entry-table thead th')).toHaveCount(10);
  await expect(page.locator('.col-settings-head button', { hasText: '重置' })).toBeDisabled();
});

test('面板拖拽排序：行换位提交、order 落盘、刷新后列序与落盘一致', async ({ page }) => {
  await page.locator('button[aria-label="配置展示列"]').click();
  await expect(page.locator('.col-settings-row')).toHaveCount(11);

  // 拖「单位」行手柄到「数量」行下方。分步移动且每步留间隔——SortableJS forceFallback 的换位
  // 计算依赖事件时间差，零间隔的瞬时 move 序列它不启动；负载下偶发不提交（SortableJS 层的
  // 时序抖动，非被测组件问题），故带重试：每次拖完 2s 内轮询 order 落盘，未提交则重拖（最多 3 次）。
  // 精确落点语义属 SortableJS 不属被测组件，断言只锚定"提交 + 持久化 + 恢复一致"
  const dragUnitRow = async () => {
    const from = await page.locator('.col-settings-row[data-key="unit"] .drag-handle').boundingBox();
    const to = await page.locator('.col-settings-row[data-key="qty"]').boundingBox();
    expect(from && to).toBeTruthy();
    await page.mouse.move(from!.x + 8, from!.y + from!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(50);
    const targetY = to!.y + to!.height - 2;
    for (let y = from!.y + from!.height / 2; y <= targetY; y += 6) {
      await page.mouse.move(from!.x + 8, y);
      await page.waitForTimeout(40);
    }
    await page.mouse.up();
  };
  let persisted: string | null = null;
  for (let attempt = 0; attempt < 3 && !persisted; attempt++) {
    await dragUnitRow();
    const deadline = Date.now() + 2000;
    while (!persisted && Date.now() < deadline) {
      persisted = await page.evaluate(() => localStorage.getItem('butler-entry-table-cols:dev-entry-table'));
      if (!persisted) await page.waitForTimeout(200);
    }
  }

  // order 落盘：完整 11 列顺序且 unit 离开了原位（第 5 项，前有 code/name/spec/brand）
  expect(persisted).toBeTruthy();
  const order: string[] = JSON.parse(persisted!).order;
  expect(order).toHaveLength(11);
  expect(order.indexOf('unit')).not.toBe(4);

  // 刷新后表头顺序 === 落盘 order 过滤隐藏列（持久化恢复一致）
  await page.reload();
  const headers = (await page.locator('.entry-table thead th').allInnerTexts()).slice(1).map((h) => h.trim());
  const headerOf: Record<string, string> = {
    code: '商品编码', name: '商品名称', spec: '规格型号', brand: '品牌', unit: '单位',
    qty: '数量', price: '单价', discount: '折扣率', priceAfter: '折扣价', amount: '金额', remark: '备注',
  };
  expect(headers).toEqual(order.filter((k) => k !== 'code' && k !== 'brand').map((k) => headerOf[k]));
});

test('键盘回退：Shift+Tab 反向跳格、↑↓ 跨行同列导航、锁定行跳过、候选优先', async ({ page }) => {
  const activeRowIdx = () =>
    page
      .locator('.entry-cell.is-active')
      .first()
      .evaluate((el) => [...(el.closest('tbody') as HTMLElement).querySelectorAll('tr')].indexOf(el.closest('tr') as HTMLElement));
  const activeInput = page.locator('.entry-cell.is-active input');

  // ① Shift+Tab 链内回退：第 1 行数量 → 单位 → 规格型号 → 商品名称（行首，未绑定行不锁身份列）
  const qty1 = await cell(page, 1, '数量');
  await qty1.click();
  await qty1.locator('input').press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('单位');
  await activeInput.press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('规格型号');
  await activeInput.press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('商品名称');

  // ② 行首回退跨行：商品名称（第 1 行链首）Shift+Tab → 第 0 行备注（上一行链尾）；
  // 继续回退到第 0 行折扣率
  await activeInput.press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('备注');
  await expect.poll(activeRowIdx).toBe(0);
  await activeInput.press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('折扣率');

  // ③ ↑ 跨行同列：第 1 行数量 ↑ → 第 0 行数量；第 0 行再 ↑ 边界无操作（仍在原格）
  const qty0 = await cell(page, 0, '数量');
  await qty0.click();
  await qty0.locator('input').press('ArrowDown');
  await expect.poll(activeRowIdx).toBe(1);
  await expect.poll(() => activeHeader(page)).toBe('数量');
  await activeInput.press('ArrowUp');
  await expect.poll(activeRowIdx).toBe(0);
  await activeInput.press('ArrowUp');
  await expect.poll(activeRowIdx).toBe(0); // 边界无操作

  // ④ 锁定行跳过：第 0 行选品绑定后，第 1 行（自定义行）规格格 ↑——第 0 行规格被锁、
  // 无更上的可跳行 → 无操作（仍在第 1 行）
  const name0 = await cell(page, 0, '商品名称');
  await name0.click();
  await name0.locator('input').fill('开');
  await name0.locator('input').press('Enter');
  await expect.poll(() => cellText(page, 0, '商品名称')).toContain('德力西');
  const spec1 = await cell(page, 1, '规格型号');
  await spec1.click();
  await expect.poll(() => activeHeader(page)).toBe('规格型号');
  await spec1.locator('input').press('ArrowUp');
  await expect.poll(activeRowIdx).toBe(1); // 未跳到第 0 行

  // ⑤ 候选开着时 ↑ 归候选高亮（不跨行导航）：第 2 行名称输入候选开着按 ↑——行不变
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await name2.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr, .entry-suggest-item').first()).toBeVisible();
  await expect.poll(activeRowIdx).toBe(2);
  await name2.locator('input').press('ArrowUp');
  await page.waitForTimeout(300);
  await expect.poll(activeRowIdx).toBe(2); // 未导航（候选接管 ↑）
});

test('左右键行内导航：全选态即跳、边界跳、中间不劫持、行界无操作、候选开着归原生', async ({ page }) => {
  const activeInput = page.locator('.entry-cell.is-active input');

  // ① 全选态（激活默认）按 → 跳下一格、按 ← 跳回
  const qty1 = await cell(page, 1, '数量');
  await qty1.click();
  await activeInput.press('ArrowRight');
  await expect.poll(() => activeHeader(page)).toBe('单价');
  await activeInput.press('ArrowLeft');
  await expect.poll(() => activeHeader(page)).toBe('数量');

  // ② 输入后无选区、光标在右边界（打字后光标落末尾）→ → 跳格
  await activeInput.fill('2');
  await activeInput.press('ArrowRight');
  await expect.poll(() => activeHeader(page)).toBe('单价');

  // ③ 光标在文本中间 → ←/→ 原生移动不跳格（改中间字符的基础操作）
  await activeInput.fill('12.5');
  await activeInput.evaluate((el) => el.setSelectionRange(2, 2)); // 光标落在 1 与 2 之间
  await activeInput.press('ArrowLeft');
  await expect.poll(() => activeHeader(page)).toBe('单价'); // 仍在单价格
  await activeInput.press('ArrowRight');
  await expect.poll(() => activeHeader(page)).toBe('单价');

  // ④ 无选区光标在左边界 → ← 跳左邻格（单价格的左邻是数量）
  await activeInput.press('Home'); // 光标到 0（收起任何选区）
  await activeInput.press('ArrowLeft');
  await expect.poll(() => activeHeader(page)).toBe('数量');

  // ⑤ 行首 ← / 行尾 → 无操作（同行边界即停）
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await activeInput.press('ArrowLeft');
  await expect.poll(() => activeHeader(page)).toBe('商品名称'); // 行首无操作
  const remark1 = await cell(page, 1, '备注');
  await remark1.click();
  await activeInput.press('ArrowRight');
  await expect.poll(() => activeHeader(page)).toBe('备注'); // 行尾无操作

  // ⑥ 候选开着时 → 归原生光标（编辑搜索词），不跳格
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await name2.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr, .entry-suggest-item').first()).toBeVisible();
  await name2.locator('input').press('ArrowRight');
  await expect.poll(() => activeHeader(page)).toBe('商品名称'); // 未跳格
});

test('修饰键与搜索在途方向键：Ctrl+↓ 不劫持、防抖窗口内 ↑↓/←→ 不导航', async ({ page }) => {
  const activeRowIdx = () =>
    page
      .locator('.entry-cell.is-active')
      .first()
      .evaluate((el) => [...(el.closest('tbody') as HTMLElement).querySelectorAll('tr')].indexOf(el.closest('tr') as HTMLElement));

  // ① 修饰键组合不劫持：Ctrl+↓ 归原生（单行 input 内无语义），不跨行导航
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').press('Control+ArrowDown');
  await expect.poll(activeRowIdx).toBe(1);

  // ② 防抖窗口内（打完字 200ms 未到、列表未开）↓：不跨行导航——此刻在编辑搜索词，
  // 在途语义与 Enter 的"到达即选"一致；修复前此键会直接跳到下一行
  await name1.locator('input').fill('开');
  await name1.locator('input').press('ArrowDown');
  await expect.poll(activeRowIdx).toBe(1);
  // ③ 同窗口内 →：归原生光标不跳格（修复前会跳到数量格）
  await name1.locator('input').press('ArrowRight');
  await expect.poll(() => activeHeader(page)).toBe('商品名称');

  // ④ 结果到达后语义回归：Esc 关列表，↓ 恢复跨行同列导航
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  await name1.locator('input').press('Escape');
  await name1.locator('input').press('ArrowDown');
  await expect.poll(activeRowIdx).toBe(2);
  await expect.poll(() => activeHeader(page)).toBe('商品名称');
});

test('激活行指示与空态引导：行锚点类随激活切换、无匹配文案教键盘流', async ({ page }) => {
  // ① 激活行指示（宽表横向扫视的行锚点）：激活第 1 行 → 该行 is-row-active；
  // 换到第 3 行数量格 → 旧行移除、新行命中
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await expect(page.locator('.entry-table tbody tr').nth(1)).toHaveClass(/is-row-active/);
  const qty3 = await cell(page, 3, '数量');
  await qty3.click();
  await expect(page.locator('.entry-table tbody tr').nth(1)).not.toHaveClass(/is-row-active/);
  await expect(page.locator('.entry-table tbody tr').nth(3)).toHaveClass(/is-row-active/);

  // ② 空态引导：无匹配时提示带"回车跳下一格"，且回车确实走普通跳格——未绑定行的下一可编辑格
  // 是规格型号（链 = 名称 → 规格型号 → 单位 → 数量…；绑定行才会跳过身份格落数量）
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await name2.locator('input').fill('zzzz-不匹配');
  await expect(page.locator('.entry-suggest-hint')).toHaveText(/回车跳下一格/);
  await name2.locator('input').press('Enter');
  await expect.poll(() => activeHeader(page)).toBe('规格型号');
});

test('校验失败标记：红描边落格与 title、输入即消、行增删全清', async ({ page }) => {
  // 「模拟校验失败」标 0:qty 与 1:price（每次点击传新对象 = 新一轮标记）
  await page.getByRole('button', { name: '模拟校验失败' }).click();
  const qty0 = await cell(page, 0, '数量');
  await expect(qty0).toHaveClass(/is-error/);
  await expect(qty0.locator('.entry-text')).toHaveAttribute('title', /数量必填/);
  const price1 = await cell(page, 1, '单价');
  await expect(price1).toHaveClass(/is-error/);
  const name2 = await cell(page, 2, '商品名称');
  await expect(name2).not.toHaveClass(/is-error/); // 其余格不带标记

  // 输入即消：改第 0 行数量 → 该格撤下，第 1 行单价格仍在（错误态信息独立衰减）
  await qty0.click();
  await qty0.locator('input').fill('3');
  await expect(qty0).not.toHaveClass(/is-error/);
  await expect(price1).toHaveClass(/is-error/);

  // 行增删全清（下标锚定的标记在增删后必然错位，宁可全清）：末行 ⊕ 加一行 → 全部撤下
  await page.evaluate(() => {
    const rows = document.querySelectorAll('.entry-table tbody tr');
    (rows[rows.length - 1].querySelector('.row-op.is-add')).click();
  });
  await expect(price1).not.toHaveClass(/is-error/);
});

test('激活列状态标记与折扣率留白门：is-col-active 随激活格切换、空行基线留白/非基线恒显', async ({ page }) => {
  // ① 激活列状态标记（2026-09-28 起无视觉——蓝色指示条已移除；类保留为本断言与
  //    activeHeader 辅助的定位契约，亦即"当前列持有激活格"的语义状态）：随激活格切换
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  const nameTh = page.locator('.entry-table thead th', { hasText: '商品名称' });
  await expect(nameTh).toHaveClass(/is-col-active/);
  await (await cell(page, 1, '数量')).click();
  await expect(nameTh).not.toHaveClass(/is-col-active/);
  await expect(page.locator('.entry-table thead th', { hasText: '数量' })).toHaveClass(/is-col-active/);

  // ② 满折扣弱色与空行留白门（2026-09-29 二次定稿）：空行录 100（基线）→ 仍留白（基线不算
  // 数据）；录 88（非基线）→ 实色 88%——用户改过的值任何时候都显示（用户数据永不见原则）
  const disc1 = await cell(page, 1, '折扣率');
  await disc1.click();
  await disc1.locator('input').fill('100');
  await (await cell(page, 1, '备注')).click();
  await expect.poll(() => cellText(page, 1, '折扣率')).toBe('');
  await disc1.click();
  await disc1.locator('input').fill('88');
  await (await cell(page, 1, '备注')).click();
  await expect.poll(() => cellText(page, 1, '折扣率')).toBe('88%');
  await expect(disc1.locator('.entry-text')).not.toHaveClass(/is-weak/);
});

test('Ctrl+D 复制上一行：空行整行抄上一行、非空/首行无操作、光标保持在原格', async ({ page }) => {
  // 第 1 行录入手打行内容（护套线场景；离格归一后单价为 canonical '4.50'）
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('护套线');
  const qty1 = await cell(page, 1, '数量');
  await qty1.click();
  await qty1.locator('input').fill('100');
  const price1 = await cell(page, 1, '单价');
  await price1.click();
  await price1.locator('input').fill('4.5');

  // 第 2 行空行按 Ctrl+D：整行抄第 1 行，光标保持在原格（激活格经 input 断言，浏览格经文本）
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await name2.locator('input').press('Control+d');
  await expect(name2.locator('input')).toHaveValue('护套线');
  await expect.poll(() => cellText(page, 2, '数量')).toBe('100');
  await expect.poll(() => cellText(page, 2, '单价')).toBe('4.50');
  await expect.poll(() => activeHeader(page)).toBe('商品名称');

  // 非空行拒绝：第 3 行已有部分输入，Ctrl+D 不覆盖、不抄入
  const name3 = await cell(page, 3, '商品名称');
  await name3.click();
  await name3.locator('input').fill('已有输入');
  await name3.locator('input').press('Control+d');
  await expect(name3.locator('input')).toHaveValue('已有输入');
  await expect.poll(() => cellText(page, 3, '数量')).toBe('');

  // 第 0 行没有上一行：无操作
  const name0 = await cell(page, 0, '商品名称');
  await name0.click();
  await name0.locator('input').press('Control+d');
  await expect(name0.locator('input')).toHaveValue('');
});

test('零值警示：金额列 0 浏览态红字、非 0 即消、空白与非金额列不标', async ({ page }) => {
  const price1 = await cell(page, 1, '单价');
  await price1.click();
  await price1.locator('input').fill('0');
  await (await cell(page, 1, '备注')).click();
  await expect(price1.locator('.entry-text')).toHaveClass(/is-zero-warn/);

  // 改成非 0 离格 → 红字即消（值驱动无状态）
  await price1.click();
  await price1.locator('input').fill('12.5');
  await (await cell(page, 1, '备注')).click();
  await expect(price1.locator('.entry-text')).not.toHaveClass(/is-zero-warn/);

  // 空白不标（未提交的空）；非金额列（数量 0）不标
  const price2 = await cell(page, 2, '单价');
  await expect(price2.locator('.entry-text')).not.toHaveClass(/is-zero-warn/);
  const qty3 = await cell(page, 3, '数量');
  await qty3.click();
  await qty3.locator('input').fill('0');
  await (await cell(page, 3, '备注')).click();
  await expect(qty3.locator('.entry-text')).not.toHaveClass(/is-zero-warn/);
});

test('空行留白与生效涌入：未录行金额/折扣率空白，行生效后基线弱色涌入、真算值实色', async ({ page }) => {
  // 显示时机（2026-09-29 二次定稿"有数据才显示"）：空行是壳——基线 100 与派生 0.00 都不算
  // 数据，留白（基线悬停可见 data-placeholder）；行生效（打名称 = 自定义行）值即涌入
  const amount1 = await cell(page, 1, '金额');
  await expect(amount1.locator('.entry-text')).toHaveText('');
  const disc1 = await cell(page, 1, '折扣率');
  await expect(disc1.locator('.entry-text')).toHaveText('');

  // 行生效：打名称 + 数量 2 × 单价 3 → 金额实色 ¥6.00（真算值）、折扣率基线弱色 100%
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('护套线');
  const qty1 = await cell(page, 1, '数量');
  await qty1.click();
  await qty1.locator('input').fill('2');
  const price1 = await cell(page, 1, '单价');
  await price1.click();
  await price1.locator('input').fill('3');
  await (await cell(page, 1, '备注')).click();
  await expect.poll(() => cellText(page, 1, '金额')).toBe('¥6.00');
  await expect(amount1.locator('.entry-text')).not.toHaveClass(/is-weak/);
  await expect.poll(() => cellText(page, 1, '折扣率')).toBe('100%');
  await expect(disc1.locator('.entry-text')).toHaveClass(/is-weak/);
});

test('Ctrl+D 抄入即清目标行校验标记：修复路径不残留红描边', async ({ page }) => {
  // 第 2 行单价格带校验标记（模拟保存失败的 items.1.unitPrice）
  await page.getByRole('button', { name: '模拟校验失败' }).click();
  const price1 = await cell(page, 1, '单价');
  await expect(price1).toHaveClass(/is-error/);

  // 第 1 行录入手打行内容（数量 100 离格归一）
  const name0 = await cell(page, 0, '商品名称');
  await name0.click();
  await name0.locator('input').fill('护套线');
  const qty0 = await cell(page, 0, '数量');
  await qty0.click();
  await qty0.locator('input').fill('100');

  // 光标到第 2 行名称格 → Ctrl+D 抄入第 1 行：值修复与描边撤下同步发生——不再等单格输入/下次保存
  // （修复前：Object.assign 不触发单格 input，红描边残留，"值对了还喊着错"）
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').press('Control+d');
  await expect(name1.locator('input')).toHaveValue('护套线');
  await expect.poll(() => cellText(page, 1, '数量')).toBe('100');
  await expect(price1).not.toHaveClass(/is-error/);
});

test('候选层定位：贴锚格正下方展开、锚格永不被盖（末行与中部行同守）', async ({ page }) => {
  // fixed 架构定稿行为（2026-09-22 二次修订，用户拍板）：层顶 = 锚格底——贴身是硬要求；盖住
  // 下方行/合计/表外内容是明确接受的标准下拉语义（选完即回）；唯一不可覆盖物是锚格本身
  // （正在打字的格恒完整可见）。下方放不下最低可视高才上翻，两侧都极矮整层放空间大一侧
  const openAndGetGeo = async (rowIdx: number) => {
    const rows = page.locator('.entry-table tbody tr');
    await rows.nth(rowIdx).locator('td.entry-cell').nth(0).click();
    await rows.nth(rowIdx).locator('input').fill('开');
    await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
    return page.evaluate(() => {
      const layer = document.querySelector('.entry-suggest') as HTMLElement;
      const td = document.querySelector('.entry-cell.is-active') as HTMLElement;
      const lr = layer.getBoundingClientRect();
      const tr = td.getBoundingClientRect();
      return {
        layerTop: lr.top,
        layerBottom: lr.bottom,
        anchorBottom: tr.bottom,
        vh: innerHeight,
      };
    });
  };

  // A. 末行锚定（POS 全流程）：层贴锚格底、锚格完整露出、层不出视口
  const geoA = await openAndGetGeo(4);
  expect(Math.abs(geoA.layerTop - geoA.anchorBottom)).toBeLessThanOrEqual(2);
  expect(geoA.layerTop).toBeGreaterThanOrEqual(geoA.anchorBottom - 0.5);
  expect(geoA.layerBottom).toBeLessThanOrEqual(geoA.vh + 1);
  await page.keyboard.press('Escape');

  // B. 中部行锚定：同样贴锚格底（盖住下方行是接受行为，不再断言不盖行）
  const geoB = await openAndGetGeo(1);
  expect(Math.abs(geoB.layerTop - geoB.anchorBottom)).toBeLessThanOrEqual(2);
  expect(geoB.layerTop).toBeGreaterThanOrEqual(geoB.anchorBottom - 0.5);
  expect(geoB.layerBottom).toBeLessThanOrEqual(geoB.vh + 1);
});

test('候选层滚动即关闭：视口滚动关列表、输入文本保留、再打字重开贴锚格底', async ({ page }) => {
  // 滚动 = 注意力离开搜索任务（看已录行/结算/准备下一步）：关闭优于「隐藏 + 停止复现」——
  // 复现会在用户停手后把他刚要去看的内容重新盖住（POS 里层正盖在结算区上方），未经请求的
  // pop-in 劣于多打一字。关闭即清全部状态（在途响应按竞态序号丢弃）；恢复 = 打任意字符重触发
  // 强制短视口注入 root（wrap 是列 flex 的 flex:1 子项，flex-basis 0% 会覆盖 height 属性——
  // 注入 wrap 无效；消费方约束的也是根尺寸，2026-09-28 合计条改表外后 wrap 恒 flex:1）
  await page.addStyleTag({ content: '.entry-table-root { height: 180px !important; }' });
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();

  // wrap 滚动 → 层即关闭（卸载）；输入框文本与焦点保留（滚动不移焦）
  await page.evaluate(() => {
    (document.querySelector('.entry-table-wrap') as HTMLElement).scrollTop = 28;
  });
  await expect(page.locator('.entry-suggest')).toHaveCount(0);
  await expect(name1.locator('input')).toHaveValue('开');
  await expect(name1.locator('input')).toBeFocused();

  // 再打一个字符 → 防抖后列表重开，贴锚格正下方
  await name1.locator('input').fill('空气');
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  const geo = await page.evaluate(() => {
    const layer = document.querySelector('.entry-suggest') as HTMLElement;
    const td = document.querySelector('.entry-cell.is-active') as HTMLElement;
    return {
      layerTop: layer.getBoundingClientRect().top,
      anchorBottom: td.getBoundingClientRect().bottom,
    };
  });
  expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2);

  // 层内滚动不误关：↑↓ 逐条走到末条（scrollIntoView 滚层内 overflow 容器），
  // 若误判为视口滚动，每次方向键层都会被关掉——排除逻辑的守卫
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.entry-suggest')).toHaveCount(1);
  }
});

test('点击即候选：滚动/Esc 关闭后点击重开、键盘落格不弹、空格点击不弹', async ({ page }) => {
  // 出现时机（2026-09-22 定稿）：打字触发为主；鼠标点击非空 suggest 格 = "我要看候选"的明确
  // 手势，立即搜索展开（不走防抖）；键盘落格（跳格/↑↓）不弹——移动 ≠ 查看；空格不弹。
  // 修的缺口：此前列表关闭后（滚动/Esc）想再看必须重打一个字
  // 短视口注入 root（wrap 为列 flex 的 flex:1 子项，height 注入会被 flex-basis 覆盖，见上用例注）
  await page.addStyleTag({ content: '.entry-table-root { height: 180px !important; }' });
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();

  // ① 滚动关闭 → 点击同格重开：文本不变、贴锚格正下方
  await page.evaluate(() => {
    (document.querySelector('.entry-table-wrap') as HTMLElement).scrollTop = 28;
  });
  await expect(page.locator('.entry-suggest')).toHaveCount(0);
  await name1.click();
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  const geo = await page.evaluate(() => {
    const layer = document.querySelector('.entry-suggest') as HTMLElement;
    const td = document.querySelector('.entry-cell.is-active') as HTMLElement;
    return { layerTop: layer.getBoundingClientRect().top, anchorBottom: td.getBoundingClientRect().bottom };
  });
  expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2);
  await name1.locator('input').press('Escape');
  await expect(page.locator('.entry-suggest')).toHaveCount(0);

  // ② Esc 关闭 → 点击重开（再 Esc 收起）
  await name1.click();
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  await name1.locator('input').press('Escape');
  await expect(page.locator('.entry-suggest')).toHaveCount(0);

  // ③ 键盘落格不弹：Tab 跳走再 Shift+Tab 落回有文本的名称格——不弹列表
  await name1.locator('input').press('Tab');
  await expect.poll(() => activeHeader(page)).toBe('规格型号');
  await page.locator('.entry-cell.is-active input').press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('商品名称');
  await expect(page.locator('.entry-suggest')).toHaveCount(0);

  // ④ 空格点击不弹（打字触发为主）：第 2 行名称格为空
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await page.waitForTimeout(400);
  await expect(page.locator('.entry-suggest')).toHaveCount(0);
});

test('候选层 Shift+Tab：同样选中但方向反转（跳上一格、pickJumpTo 不生效）；无匹配时不选只反向', async ({ page }) => {
  // 修饰键只反转方向、不改变接受语义（拒绝走 Esc）：Shift+Tab = 选中高亮项 + 反向跳。
  // pickJumpTo（数量格）是前进流提示，显式反向时不生效——落点 = 上一可编辑格（行首 → 上一行链尾）
  const activeRowIdx = () =>
    page
      .locator('.entry-cell.is-active')
      .first()
      .evaluate((el) => [...(el.closest('tbody') as HTMLElement).querySelectorAll('tr')].indexOf(el.closest('tr') as HTMLElement));

  // ① 有候选：第 2 行名称格 Shift+Tab → 选中首条（德力西）+ 落第 1 行备注（第 2 行链首的上一格），
  // 而非 pickJumpTo 的本行数量格
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await name2.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  await name2.locator('input').press('Shift+Tab');
  await expect.poll(() => cellText(page, 2, '商品名称')).toContain('德力西');
  await expect.poll(() => activeHeader(page)).toBe('备注');
  await expect.poll(activeRowIdx).toBe(1);

  // ② 无匹配：不选（文本保留）+ 普通反向跳格（第 1 行行首 → 第 0 行链尾）。
  // 等空态文案而非 toBeVisible——loading 提示同 class，按进在途分支会让本键落空
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('zzzz-不匹配');
  await expect(page.locator('.entry-suggest-hint')).toHaveText(/回车跳下一格/);
  await name1.locator('input').press('Shift+Tab');
  await expect.poll(() => activeHeader(page)).toBe('备注');
  await expect.poll(activeRowIdx).toBe(0);
  await expect.poll(() => cellText(page, 1, '商品名称')).toBe('zzzz-不匹配');
});

test('在途按键无匹配不落空：结果到达为空即按原方向普通跳格，不卡流程', async ({ page }) => {
  // 竞态缺口（2026-09-22 修复）：结果在途时按 Enter/Tab，按键被"到达即选首条"消费——若到达
  // 无匹配则整键落空（没选中也不跳格，用户需再按一次）。修复后到达无匹配即关列表 + 按方向
  // 普通跳格（Shift+Tab 反向同理）。打完立刻回车 = 命中防抖窗口（200ms）→ 在途分支
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('zzzz-不匹配');
  await name1.locator('input').press('Enter');
  // 到达无匹配 → Enter 转普通跳格：列表关闭、焦点落下一格（规格型号），无需第二次按键
  await expect(page.locator('.entry-suggest')).toHaveCount(0);
  await expect.poll(() => activeHeader(page)).toBe('规格型号');
  await expect.poll(() => cellText(page, 1, '商品名称')).toBe('zzzz-不匹配'); // 未选中，文本保留
});

test('候选层视口钳高：下方摆不下完整高度时钳高展开，不盖锚格不出视口', async ({ page }) => {
  // 下方优先 + 高度钳制的常态护栏：视口余量 < 完整候选高（360）时，层仍从锚格底展开、
  // maxHeight 钳到视口（内部滚动看其余候选），锚格永不被盖、层不出视口。
  // 取第 2 行：锚格底 ≈266px，视口 500 下方余量 ~226px（< 360 钳高成立），且距上翻边界
  // （下方 + 2 行偏置 104px）留有 ≥100px 裕量——第 3 行曾骑在上翻判定边界上（两侧余量
  // 差恰好 ±几 px），布局微调（2026-10-05 tabbar 40→44）即漂移翻层，用例意图失焦
  await page.setViewportSize({ width: 1440, height: 500 });
  const name1 = await cell(page, 1, '商品名称');
  await name1.click();
  await name1.locator('input').fill('开'); // 命中 7 条（完整高 360 ≫ 视口余量）
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  const geo = await page.evaluate(() => {
    const layer = document.querySelector('.entry-suggest') as HTMLElement;
    const td = document.querySelector('.entry-cell.is-active') as HTMLElement;
    const lr = layer.getBoundingClientRect();
    return {
      vh: innerHeight,
      layerTop: lr.top,
      layerH: lr.height,
      anchorBottom: td.getBoundingClientRect().bottom,
    };
  });
  expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2); // 锚定激活格底
  expect(geo.layerTop).toBeGreaterThanOrEqual(geo.anchorBottom - 0.5); // 永不向上盖过锚定格
  expect(geo.layerTop + geo.layerH).toBeLessThanOrEqual(geo.vh + 1); // 高度钳进视口
  expect(geo.layerH).toBeLessThanOrEqual(geo.vh - geo.anchorBottom - 3); // 确实被钳（非完整 360）
});

test('候选层比较制上翻：下方放不下完整且上方显著更宽（≥2 行偏置）时上翻，层底贴锚格顶', async ({
  page,
}) => {
  // 上翻判定（2026-09-22 三次修订）：旧版绝对阈值只在「下方连表头+2 行都放不下」才翻——
  // 下方挤成两三行的缝、上方完整空间时不翻，层内滚动画廊体验差。新版比较制：上方 ≥ 最低可视高
  // 且 ≥ 下方 + 2 行高（FLIP_BIAS_ROWS 派生偏置）才翻。压矮视口让锚格贴近屏底复现该几何
  // （演示页 MainLayout 头部 + 表格上部：锚格顶 ≈268px，视口 440 时下方 ~134px < 完整 360、
  // 上方 ~264px ≥ 134+104 → 上翻分支命中）
  await page.setViewportSize({ width: 1440, height: 440 });
  const name2 = await cell(page, 2, '商品名称');
  await name2.click();
  await name2.locator('input').fill('开');
  await expect(page.locator('.entry-suggest-table tbody tr').first()).toBeVisible();
  const geo = await page.evaluate(() => {
    const layer = document.querySelector('.entry-suggest') as HTMLElement;
    const td = document.querySelector('.entry-cell.is-active') as HTMLElement;
    const lr = layer.getBoundingClientRect();
    return { layerTop: lr.top, layerBottom: lr.bottom, anchorTop: td.getBoundingClientRect().top };
  });
  expect(Math.abs(geo.layerBottom - (geo.anchorTop - 4))).toBeLessThanOrEqual(2); // 层底贴锚格顶留 4px 缝
  expect(geo.layerBottom).toBeLessThanOrEqual(geo.anchorTop - 0.5); // 不盖锚格
  expect(geo.layerTop).toBeGreaterThanOrEqual(-0.5); // 不出视口顶
});

test('列宽拖拽：加宽落盘、刷新保持、双击重置', async ({ page }) => {
  // 拖「单价」列表头右缘手柄 +80px（Pointer Events + setPointerCapture，真鼠标事件）
  const th = page.locator('.entry-table thead th', { hasText: '单价' });
  const box = await th.boundingBox();
  expect(box).toBeTruthy();
  const startX = box!.x + box!.width - 3;
  const y = box!.y + box!.height / 2;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  for (let dx = 10; dx <= 80; dx += 10) {
    await page.mouse.move(startX + dx, y);
  }
  await page.mouse.up();

  // 宽度 100 → 180 + 覆盖值落盘
  await expect
    .poll(() =>
      page.evaluate(() => {
        const ths = [...document.querySelectorAll('.entry-table thead th')] as HTMLElement[];
        const idx = ths.findIndex((t) => t.textContent?.trim() === '单价');
        const col = [...document.querySelectorAll('.entry-table colgroup col')][idx] as HTMLElement;
        return col.style.width;
      }),
    )
    .toBe('180px');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-entry-table')))
    .toContain('"price":180');

  // 刷新后宽度保持（持久化恢复）
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const ths = [...document.querySelectorAll('.entry-table thead th')] as HTMLElement[];
        const idx = ths.findIndex((t) => t.textContent?.trim() === '单价');
        const col = [...document.querySelectorAll('.entry-table colgroup col')][idx] as HTMLElement;
        return col.style.width;
      }),
    )
    .toBe('180px');

  // 双击手柄重置：覆盖值清除、宽度离开 180px（回到列定义宽）
  await th.locator('.col-resizer').dblclick();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const ths = [...document.querySelectorAll('.entry-table thead th')] as HTMLElement[];
        const idx = ths.findIndex((t) => t.textContent?.trim() === '单价');
        const col = [...document.querySelectorAll('.entry-table colgroup col')][idx] as HTMLElement;
        return col.style.width;
      }),
    )
    .not.toBe('180px');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-entry-table')))
    .toBe('{}');
});
