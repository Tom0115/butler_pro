import { expect, test, type Locator, type Page } from '@playwright/test';

// ProTable 统一表格（TanStack v9 引擎）的核心行为链回归护栏（58 用例 = entry 29 + display 29）：
// - entry 组（29 例，载体 /dev/pro-table?mode=entry）：键盘流与跳格链/候选竞态与定位几何/锁定与重搜
//   回填/校验标记与零值警示/基线留白与生效涌入/行增删与 Ctrl+D 抄行/固定行/列宽列配置持久化
// - display 组（29 例）：排序三态与数值排序/选择与翻页保持/本地分页/远程分页排序外抛/固定列 sticky
//   与滚动投影/手柄归属与层叠阶梯/右固定列左缘手柄反向拖拽/固定列调宽上限 cap/同侧多列固定偏移
//   实时跟随/总宽不变式与拖宽不动他列/拖宽跨界阴影同帧/面板固定与三分区/全选三态与位置墙/
//   重置与行序稳定/列宽自适应与首启基线/空态与加载遮罩/行双击豁免键
// 自包含：mock 数据（150ms 模拟延迟覆盖 suggest 竞态）、占位 auth + mock /auth/me 免登录，无需 server/数据库。
// 演示页列名：商品名称 | 规格型号 | 单位 | 数量 | 单价 | 折扣率 | 折扣价(静态) | 金额(静态) | 备注；
// 商品编码/品牌默认隐藏（面板可见）。mock 搜「开」首条 = 德力西小型断路器空气开关…

const DEMO = '/dev/pro-table';
const DEMO_ENTRY = '/dev/pro-table?mode=entry';

// entry 表格选择器前缀（演示页 entry 表在 #entry-demo 容器内；display 两实例另有 #display-* 容器）
const ET = '#entry-demo';
const SEL = {
  table: `${ET} .pt-table`,
  root: `${ET} .pt-root`,
  wrap: `${ET} .pt-wrap`,
  cell: `${ET} .pt-cell`,
  text: `${ET} .pt-text`,
  suggest: '.pt-suggest',
};

const E2E_USER = {
  id: 1,
  username: 'e2e',
  name: 'e2e',
  role: 'admin',
  permissions: [] as string[],
  mustChangePassword: false,
};

async function authBoot(page: Page, url: string) {
  // 占位登录态过纯前端守卫；Playwright 每 test 全新 context，storage 天然为空。
  // App.vue 启动会静默调 /auth/me 刷新权限快照——占位 token 在真实后端必 401，
  // 拦截器会清登录态跳 /login，故把该端点 mock 成成功响应（自包含，不依赖 server）。
  await page.addInitScript((user) => {
    localStorage.setItem('butler-auth', JSON.stringify({ token: 'e2e-placeholder', user }));
  }, E2E_USER);
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      json: { code: 'OK', message: 'OK', data: E2E_USER },
    }),
  );
  await page.goto(url);
}

// 按表头文本取某行某列的 td（表头数组含前导列首项，与 td 下标天然对齐）
async function cell(page: Page, row: number, header: string, tableSel = SEL.table): Promise<Locator> {
  const headers = await page.locator(`${tableSel} thead th`).allInnerTexts();
  const idx = headers.findIndex((h) => h.trim() === header);
  expect(idx, `列头存在：${header}`).toBeGreaterThan(0);
  return page.locator(`${tableSel} tbody tr`).nth(row).locator('td').nth(idx);
}

// 当前激活格所在列的表头名
async function activeHeader(page: Page): Promise<string> {
  const headers = await page.locator(`${SEL.table} thead th`).allInnerTexts();
  const td = page.locator('.pt-cell.is-active').first();
  const idx = await td.evaluate((el) => [...(el.parentElement as HTMLElement).children].indexOf(el));
  return (headers[idx] ?? '').trim();
}

// 非编辑态展示文本（编辑态下 span 不存在，返回空串）
async function cellText(page: Page, row: number, header: string, tableSel = SEL.table): Promise<string> {
  const td = await cell(page, row, header, tableSel);
  return (await td.locator('.pt-text').textContent()) ?? '';
}

// ============================================================================
// entry 组（开单形态：行为契约与 EntryTable 时代一致）
// ============================================================================

test.describe('ProTable entry 形态', () => {
  test.beforeEach(async ({ page }) => {
    await authBoot(page, DEMO_ENTRY);
    await expect(page.locator(`${SEL.table} thead th`)).toHaveCount(11); // 序号 + 9 默认列 + 常驻填充格
  });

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
    await expect(page.locator(SEL.suggest)).toHaveCount(0);
    // 选品写入：单位带出（onPick 写行）
    await expect.poll(async () => (await cellText(page, 0, '单位')).length).toBeGreaterThan(0);
  });

  test('IME 组合存活：候选结果回包重渲染不掐断打字中的中文组合（2026-10-05 POS 复现修复回归）', async ({ page }) => {
    // 根因：单元格输入用 :value + 手写 @input（ProTable 迁移时改写），无 Vue v-model 的组合
    // 守卫——第一字上屏触发防抖候选搜索，结果回包重渲染把 el.value 重置为行旧值，第二字的
    // 拼音组合被摧毁（"输入不了中文"）。修复 = v-model（Vue beforeUpdate 的 el.composing 守卫）。
    // fill() 只派发单个非组合 input 事件，对这类 bug 全盲——本用例走真实 IME 事件序列
    const name = await cell(page, 0, '商品名称');
    await name.click();
    const input = name.locator('input');
    await input.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const fire = (v: string, composing: boolean) => {
        setter.call(el, v);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: composing }));
      };
      // 第一字"德"：组合 → 提交（写行 + 触发防抖候选搜索）
      el.dispatchEvent(new CompositionEvent('compositionstart'));
      fire('de', true);
      fire('德', true);
      el.dispatchEvent(new CompositionEvent('compositionend'));
      fire('德', false);
      // 立刻开第二段组合（连续打"德力西"的常态）
      el.dispatchEvent(new CompositionEvent('compositionstart'));
      fire('德li', true);
    });
    // 等候选搜索结果回包（防抖 200ms + mock 150ms），重渲染发生
    await page.waitForTimeout(600);
    // 组合必须存活：DOM 值仍是"德li"而非被重置回"德"（修复前此断言失败）
    const domValue = await input.inputValue();
    expect(domValue).toBe('德li');
    // 第二段提交成功上屏"力"（编辑态 cellText 恒空——断输入框值）
    await input.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(el, '德力');
      el.dispatchEvent(new CompositionEvent('compositionend'));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: false }));
    });
    await expect(input).toHaveValue('德力');
    // 候选层随提交的重搜正常开着（组合存活不等于候选失效），且检索词完整
    await expect(page.locator(SEL.suggest)).toHaveCount(1);
    await expect(page.locator('.pt-suggest-hint, .pt-suggest')).toContainText(/德力|德力西/);
  });

  test('候选层表格形态：层内滚动后表头贴顶无缝隙、高亮行不被吸顶表头遮挡', async ({ page }) => {
    const name = await cell(page, 0, '商品名称');
    await name.click();
    await name.locator('input').fill('开');
    // 「开」命中 7 条（两行形态最大高 360 ≈ 表头 + 6 行），等待结果到达
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    const count = await page.locator('.pt-suggest-table tbody tr:not(.is-skel)').count();
    expect(count).toBeGreaterThanOrEqual(7);

    // ↓ 逐步走到末条：触发层内滚动（scrollIntoView 按 scroll-padding 避让吸顶表头）
    for (let i = 1; i < count; i++) await page.keyboard.press('ArrowDown');

    const geo = await page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement;
      const th = layer.querySelector('thead th') as HTMLElement;
      const hl = layer.querySelector('.is-highlight') as HTMLElement;
      return {
        scrollTop: layer.scrollTop,
        thOffset: th.getBoundingClientRect().top - layer.getBoundingClientRect().top,
        thBottom: th.getBoundingClientRect().bottom,
        hlTop: hl.getBoundingClientRect().top,
      };
    });
    expect(geo.scrollTop).toBeGreaterThan(0);
    expect(geo.thOffset).toBeLessThanOrEqual(2);
    expect(geo.hlTop).toBeGreaterThanOrEqual(geo.thBottom - 0.5);
  });

  test('候选层页面级滚动宿主：贴锚格正下方展开、锚格不被盖、层完整落在视口内（POS/DocShell 场景）', async ({ page }) => {
    // 宿主把 ProTable 放进页面级滚动容器（POS 经 DocShell 的 n-scrollbar 形态）：fixed 架构下
    // 层 teleport 到 body 不受 wrap/祖先裁剪——锚格正下方展开，锚格本身永不被盖，层完整落在视口内
    await page.evaluate(() => {
      const root = document.querySelector('#entry-demo .pt-root') as HTMLElement;
      const host = root.parentElement as HTMLElement;
      const scroller = document.createElement('div');
      scroller.style.cssText = 'height: 240px; overflow: auto';
      const inner = document.createElement('div');
      const spacer = document.createElement('div');
      spacer.style.height = '80px';
      inner.append(spacer, root);
      scroller.append(inner);
      host.append(scroller);
      root.style.height = '500px';
      scroller.scrollTop = 99999;
    });
    const rows = page.locator(`${SEL.table} tbody tr`);
    const n = await rows.count();
    const anchor = rows.nth(n - 1).locator('td.pt-cell').nth(0);
    await anchor.click();
    await anchor.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    await page.waitForTimeout(300);

    const geo = await page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement;
      const td = document.querySelector('.pt-cell.is-active') as HTMLElement;
      const lr = layer.getBoundingClientRect();
      const tr = td.getBoundingClientRect();
      return { layerTop: lr.top, layerH: lr.height, anchorBottom: tr.bottom, vh: innerHeight };
    });
    expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2);
    expect(geo.layerTop).toBeGreaterThanOrEqual(geo.anchorBottom - 0.5);
    expect(geo.layerTop + geo.layerH).toBeLessThanOrEqual(geo.vh + 1);
    expect(geo.layerH).toBeGreaterThanOrEqual(140);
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
    const qty = await cell(page, 0, '数量');
    await qty.click();
    await qty.locator('input').press('Enter');
    await expect.poll(() => activeHeader(page)).toBe('单价');
    await page.locator('.pt-cell.is-active input').press('Enter');
    await expect.poll(() => activeHeader(page)).toBe('折扣率');
    await page.locator('.pt-cell.is-active input').press('Enter');
    await expect.poll(() => activeHeader(page)).toBe('备注');
    await page.locator('.pt-cell.is-active input').press('Enter');
    await expect.poll(() => activeHeader(page)).toBe('商品名称');

    // 行增删：⊕ 在下方插入一行、⊖ 删除一行
    const rows = page.locator(`${SEL.table} tbody tr`);
    await expect(rows).toHaveCount(5);
    await page.locator('.pt-row-op.is-add').first().click();
    await expect(rows).toHaveCount(6);
    await page.locator('.pt-row-op.is-del').first().click();
    await expect(rows).toHaveCount(5);

    // 悬停行：⊕⊖ 浮现且序号恒显不消失（左移让位，display:none 方案已废弃）
    await rows.nth(0).hover();
    await expect(rows.nth(0).locator('.pt-idx-num')).toBeVisible();
    await expect(rows.nth(0).locator('.pt-row-op.is-add')).toBeVisible();
  });

  test('固定行文档（fixed=1）：无 ⊕⊖、末行末格 Enter 不续行、Ctrl+D 禁抄、悬停序号恒显', async ({ page }) => {
    await page.goto(`${DEMO_ENTRY}&fixed=1`);
    await expect(page.locator(SEL.root)).toHaveClass(/is-fixed-rows/);
    await expect(page.locator('.pt-row-op')).toHaveCount(0);

    // 末行末格（备注）Enter → 不请求插行：行数不变、编辑态驻留原格
    const rows = page.locator(`${SEL.table} tbody tr`);
    const count = await rows.count();
    const lastCell = await cell(page, count - 1, '备注');
    await lastCell.click();
    await lastCell.locator('input').press('Enter');
    await expect(rows).toHaveCount(count);
    await expect.poll(() => activeHeader(page)).toBe('备注');

    // Ctrl+D 禁抄：首行录名、次行空名格 Ctrl+D 不被抄入
    const r0name = await cell(page, 0, '商品名称');
    await r0name.click();
    await r0name.locator('input').fill('甲');
    await page.locator('.pt-cell.is-active input').press('Escape'); // 关候选层
    const r1name = await cell(page, 1, '商品名称');
    await r1name.click();
    await r1name.locator('input').press('Control+d');
    await expect(r1name.locator('input')).toHaveValue('');

    // 固定行：无 ⊕⊖ 且序号无让位动画（自由行悬停时序号左移让位给 ⊕⊖，但两者恒可见）
    await rows.nth(0).hover();
    await expect(rows.nth(0).locator('.pt-idx-num')).toBeVisible();
    await expect(rows.nth(0).locator('.pt-row-op')).toHaveCount(0);
  });

  test('面板：勾选显隐即时生效与落盘、唯一可见列禁用守卫、重置回默认集', async ({ page }) => {
    await page.locator('button[aria-label="配置展示列"]').first().click();
    const rows = page.locator('.col-settings-row');
    await expect(rows).toHaveCount(11); // 含隐藏列全列出

    // 勾选「商品编码」→ 表头出现该列 + hidden 落盘
    await page.locator('.col-settings-row[data-key="code"] .n-checkbox').click();
    await expect(page.locator(`${SEL.table} thead th`, { hasText: '商品编码' })).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-cols:dev-pro-table')))
      .toContain('"hidden":["brand"]');

    // 逐列取消到只剩「商品名称」→ 其 checkbox 禁用（至少保留一列守卫）
    for (const key of ['code', 'spec', 'unit', 'qty', 'price', 'discount', 'priceAfter', 'amount', 'remark']) {
      await page.locator(`.col-settings-row[data-key="${key}"] .n-checkbox`).click();
    }
    // 只剩名称一列时全表定宽 → 填充列上线（欠溢出承接），th 计数按数据列/前导列口径排除它
    await expect(page.locator(`${SEL.table} thead th:not(.pt-filler)`)).toHaveCount(2); // 序号 + 商品名称
    await expect(page.locator('.col-settings-row[data-key="name"] .n-checkbox')).toHaveClass(/n-checkbox--disabled/);

    // 重置 → 回默认集（编码/品牌收起）+ 按钮回禁用态
    await page.locator('.col-settings-head button', { hasText: '重置' }).click();
    await expect(page.locator(`${SEL.table} thead th`)).toHaveCount(11);
    await expect(page.locator('.col-settings-head button', { hasText: '重置' })).toBeDisabled();
  });

  test('面板拖拽排序：行换位提交、order 落盘、刷新后列序与落盘一致', async ({ page }) => {
    await page.locator('button[aria-label="配置展示列"]').first().click();
    await expect(page.locator('.col-settings-row')).toHaveCount(11);

    // 拖「单位」行手柄到「数量」行下方（SortableJS forceFallback 须分步移动且每步留间隔，
    // 负载下偶发不提交，带重试：每次拖完 2s 内轮询 order 落盘，未提交则重拖，最多 3 次）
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
        persisted = await page.evaluate(() => localStorage.getItem('butler-entry-table-cols:dev-pro-table'));
        if (!persisted) await page.waitForTimeout(200);
      }
    }

    expect(persisted).toBeTruthy();
    const order: string[] = JSON.parse(persisted!).order;
    expect(order).toHaveLength(11);
    expect(order.indexOf('unit')).not.toBe(4);

    // 刷新后表头顺序 === 落盘 order 过滤隐藏列（持久化恢复一致）。
    // reload 后表格异步挂载，先等表头齐再读文本（allInnerTexts 无自动重试，裸读会撞空）
    await page.reload();
    await expect(page.locator(`${SEL.table} thead th`)).toHaveCount(11);
    // 常驻填充格表头文本为空串，filter 掉后再比对列序
    const headers = (await page.locator(`${SEL.table} thead th`).allInnerTexts())
      .slice(1)
      .map((h) => h.trim())
      .filter((h) => h);
    const headerOf: Record<string, string> = {
      code: '商品编码', name: '商品名称', spec: '规格型号', brand: '品牌', unit: '单位',
      qty: '数量', price: '单价', discount: '折扣率', priceAfter: '折扣价', amount: '金额', remark: '备注',
    };
    expect(headers).toEqual(order.filter((k) => k !== 'code' && k !== 'brand').map((k) => headerOf[k]));
  });

  test('键盘回退：Shift+Tab 反向跳格、↑↓ 跨行同列导航、锁定行跳过、候选优先', async ({ page }) => {
    const activeRowIdx = () =>
      page
        .locator('.pt-cell.is-active')
        .first()
        .evaluate((el) => [...(el.closest('tbody') as HTMLElement).querySelectorAll('tr')].indexOf(el.closest('tr') as HTMLTableRowElement));
    const activeInput = page.locator('.pt-cell.is-active input');

    // ① Shift+Tab 链内回退：第 1 行数量 → 单位 → 规格型号 → 商品名称
    const qty1 = await cell(page, 1, '数量');
    await qty1.click();
    await qty1.locator('input').press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('单位');
    await activeInput.press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('规格型号');
    await activeInput.press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('商品名称');

    // ② 行首回退跨行：商品名称（第 1 行链首）Shift+Tab → 第 0 行备注（上一行链尾）
    await activeInput.press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('备注');
    await expect.poll(activeRowIdx).toBe(0);
    await activeInput.press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('折扣率');

    // ③ ↑ 跨行同列 + 边界无操作
    const qty0 = await cell(page, 0, '数量');
    await qty0.click();
    await qty0.locator('input').press('ArrowDown');
    await expect.poll(activeRowIdx).toBe(1);
    await expect.poll(() => activeHeader(page)).toBe('数量');
    await activeInput.press('ArrowUp');
    await expect.poll(activeRowIdx).toBe(0);
    await activeInput.press('ArrowUp');
    await expect.poll(activeRowIdx).toBe(0);

    // ④ 锁定行跳过：第 0 行选品绑定后，第 1 行规格格 ↑ → 第 0 行规格被锁，无操作
    const name0 = await cell(page, 0, '商品名称');
    await name0.click();
    await name0.locator('input').fill('开');
    await name0.locator('input').press('Enter');
    await expect.poll(() => cellText(page, 0, '商品名称')).toContain('德力西');
    const spec1 = await cell(page, 1, '规格型号');
    await spec1.click();
    await expect.poll(() => activeHeader(page)).toBe('规格型号');
    await spec1.locator('input').press('ArrowUp');
    await expect.poll(activeRowIdx).toBe(1);

    // ⑤ 候选开着时 ↑ 归候选高亮（不跨行导航）
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await name2.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel), .pt-suggest-item:not(.is-skel)').first()).toBeVisible();
    await expect.poll(activeRowIdx).toBe(2);
    await name2.locator('input').press('ArrowUp');
    await page.waitForTimeout(300);
    await expect.poll(activeRowIdx).toBe(2);
  });

  test('左右键行内导航：全选态即跳、边界跳、中间不劫持、行界无操作、候选开着归原生', async ({ page }) => {
    const activeInput = page.locator('.pt-cell.is-active input');

    const qty1 = await cell(page, 1, '数量');
    await qty1.click();
    await activeInput.press('ArrowRight');
    await expect.poll(() => activeHeader(page)).toBe('单价');
    await activeInput.press('ArrowLeft');
    await expect.poll(() => activeHeader(page)).toBe('数量');

    await activeInput.fill('2');
    await activeInput.press('ArrowRight');
    await expect.poll(() => activeHeader(page)).toBe('单价');

    await activeInput.fill('12.5');
    await activeInput.evaluate((el) => (el as HTMLInputElement).setSelectionRange(2, 2));
    await activeInput.press('ArrowLeft');
    await expect.poll(() => activeHeader(page)).toBe('单价');
    await activeInput.press('ArrowRight');
    await expect.poll(() => activeHeader(page)).toBe('单价');

    await activeInput.press('Home');
    await activeInput.press('ArrowLeft');
    await expect.poll(() => activeHeader(page)).toBe('数量');

    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await activeInput.press('ArrowLeft');
    await expect.poll(() => activeHeader(page)).toBe('商品名称');
    const remark1 = await cell(page, 1, '备注');
    await remark1.click();
    await activeInput.press('ArrowRight');
    await expect.poll(() => activeHeader(page)).toBe('备注');

    // 候选开着时 → 归原生光标（编辑搜索词），不跳格
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await name2.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel), .pt-suggest-item:not(.is-skel)').first()).toBeVisible();
    await name2.locator('input').press('ArrowRight');
    await expect.poll(() => activeHeader(page)).toBe('商品名称');
  });

  test('修饰键与搜索在途方向键：Ctrl+↓ 不劫持、防抖窗口内 ↑↓/←→ 不导航', async ({ page }) => {
    const activeRowIdx = () =>
      page
        .locator('.pt-cell.is-active')
        .first()
        .evaluate((el) => [...(el.closest('tbody') as HTMLElement).querySelectorAll('tr')].indexOf(el.closest('tr') as HTMLTableRowElement));

    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').press('Control+ArrowDown');
    await expect.poll(activeRowIdx).toBe(1);

    await name1.locator('input').fill('开');
    await name1.locator('input').press('ArrowDown');
    await expect.poll(activeRowIdx).toBe(1);
    await name1.locator('input').press('ArrowRight');
    await expect.poll(() => activeHeader(page)).toBe('商品名称');

    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    await name1.locator('input').press('Escape');
    await name1.locator('input').press('ArrowDown');
    await expect.poll(activeRowIdx).toBe(2);
    await expect.poll(() => activeHeader(page)).toBe('商品名称');
  });

  test('激活行指示与空态引导：行锚点类随激活切换、无匹配文案教键盘流', async ({ page }) => {
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await expect(page.locator(`${SEL.table} tbody tr`).nth(1)).toHaveClass(/is-row-active/);
    const qty3 = await cell(page, 3, '数量');
    await qty3.click();
    await expect(page.locator(`${SEL.table} tbody tr`).nth(1)).not.toHaveClass(/is-row-active/);
    await expect(page.locator(`${SEL.table} tbody tr`).nth(3)).toHaveClass(/is-row-active/);

    // 空态引导：无匹配时提示带"回车跳下一格"，且回车确实走普通跳格（未绑定行下一格 = 规格型号）
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await name2.locator('input').fill('zzzz-不匹配');
    await expect(page.locator('.pt-suggest-hint')).toHaveText(/回车跳下一格/);
    await name2.locator('input').press('Enter');
    await expect.poll(() => activeHeader(page)).toBe('规格型号');
  });

  test('校验失败标记：红描边落格与 title、输入即消、行增删全清', async ({ page }) => {
    await page.getByRole('button', { name: '模拟校验失败' }).click();
    const qty0 = await cell(page, 0, '数量');
    await expect(qty0).toHaveClass(/is-error/);
    await expect(qty0.locator('.pt-text')).toHaveAttribute('title', /数量必填/);
    const price1 = await cell(page, 1, '单价');
    await expect(price1).toHaveClass(/is-error/);
    const name2 = await cell(page, 2, '商品名称');
    await expect(name2).not.toHaveClass(/is-error/);

    // 输入即消：改第 0 行数量 → 该格撤下，第 1 行单价格仍在
    await qty0.click();
    await qty0.locator('input').fill('3');
    await expect(qty0).not.toHaveClass(/is-error/);
    await expect(price1).toHaveClass(/is-error/);

    // 行增删全清：末行 ⊕ 加一行 → 全部撤下
    await page.evaluate(() => {
      const rows = document.querySelectorAll('#entry-demo .pt-table tbody tr');
      (rows[rows.length - 1]!.querySelector('.pt-row-op.is-add') as HTMLElement).click();
    });
    await expect(price1).not.toHaveClass(/is-error/);
  });

  test('激活列状态标记与折扣率留白门：is-col-active 随激活格切换、空行基线留白/非基线恒显', async ({ page }) => {
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    const nameTh = page.locator(`${SEL.table} thead th`, { hasText: '商品名称' });
    await expect(nameTh).toHaveClass(/is-col-active/);
    await (await cell(page, 1, '数量')).click();
    await expect(nameTh).not.toHaveClass(/is-col-active/);
    await expect(page.locator(`${SEL.table} thead th`, { hasText: '数量' })).toHaveClass(/is-col-active/);

    // 满折扣弱色与空行留白门：空行录 100（基线）→ 留白；录 88（非基线）→ 实色 88%
    const disc1 = await cell(page, 1, '折扣率');
    await disc1.click();
    await disc1.locator('input').fill('100');
    await (await cell(page, 1, '备注')).click();
    await expect.poll(() => cellText(page, 1, '折扣率')).toBe('');
    await disc1.click();
    await disc1.locator('input').fill('88');
    await (await cell(page, 1, '备注')).click();
    await expect.poll(() => cellText(page, 1, '折扣率')).toBe('88%');
    await expect(disc1.locator('.pt-text')).not.toHaveClass(/is-weak/);
  });

  test('Ctrl+D 复制上一行：空行整行抄上一行、非空/首行无操作、光标保持在原格', async ({ page }) => {
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').fill('护套线');
    const qty1 = await cell(page, 1, '数量');
    await qty1.click();
    await qty1.locator('input').fill('100');
    const price1 = await cell(page, 1, '单价');
    await price1.click();
    await price1.locator('input').fill('4.5');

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
    await expect(price1.locator('.pt-text')).toHaveClass(/is-zero-warn/);

    await price1.click();
    await price1.locator('input').fill('12.5');
    await (await cell(page, 1, '备注')).click();
    await expect(price1.locator('.pt-text')).not.toHaveClass(/is-zero-warn/);

    const price2 = await cell(page, 2, '单价');
    await expect(price2.locator('.pt-text')).not.toHaveClass(/is-zero-warn/);
    const qty3 = await cell(page, 3, '数量');
    await qty3.click();
    await qty3.locator('input').fill('0');
    await (await cell(page, 3, '备注')).click();
    await expect(qty3.locator('.pt-text')).not.toHaveClass(/is-zero-warn/);
  });

  test('空行留白与生效涌入：未录行金额/折扣率空白，行生效后基线弱色涌入、真算值实色', async ({ page }) => {
    const amount1 = await cell(page, 1, '金额');
    await expect(amount1.locator('.pt-text')).toHaveText('');
    const disc1 = await cell(page, 1, '折扣率');
    await expect(disc1.locator('.pt-text')).toHaveText('');

    // 行生效：打名称 + 数量 2 × 单价 3 → 金额实色 ¥6.00、折扣率基线弱色 100%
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
    await expect(amount1.locator('.pt-text')).not.toHaveClass(/is-weak/);
    await expect.poll(() => cellText(page, 1, '折扣率')).toBe('100%');
    await expect(disc1.locator('.pt-text')).toHaveClass(/is-weak/);
  });

  test('Ctrl+D 抄入即清目标行校验标记：修复路径不残留红描边', async ({ page }) => {
    await page.getByRole('button', { name: '模拟校验失败' }).click();
    const price1 = await cell(page, 1, '单价');
    await expect(price1).toHaveClass(/is-error/);

    const name0 = await cell(page, 0, '商品名称');
    await name0.click();
    await name0.locator('input').fill('护套线');
    const qty0 = await cell(page, 0, '数量');
    await qty0.click();
    await qty0.locator('input').fill('100');

    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').press('Control+d');
    await expect(name1.locator('input')).toHaveValue('护套线');
    await expect.poll(() => cellText(page, 1, '数量')).toBe('100');
    await expect(price1).not.toHaveClass(/is-error/);
  });

  test('候选层定位：贴锚格正下方展开、锚格永不被盖（末行与中部行同守）', async ({ page }) => {
    const openAndGetGeo = async (rowIdx: number) => {
      const rows = page.locator(`${SEL.table} tbody tr`);
      await rows.nth(rowIdx).locator('td.pt-cell').nth(0).click();
      await rows.nth(rowIdx).locator('input').fill('开');
      await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
      return page.evaluate(() => {
        const layer = document.querySelector('.pt-suggest') as HTMLElement;
        const td = document.querySelector('.pt-cell.is-active') as HTMLElement;
        const lr = layer.getBoundingClientRect();
        const tr = td.getBoundingClientRect();
        return { layerTop: lr.top, layerBottom: lr.bottom, anchorBottom: tr.bottom, vh: innerHeight };
      });
    };

    const geoA = await openAndGetGeo(4);
    expect(Math.abs(geoA.layerTop - geoA.anchorBottom)).toBeLessThanOrEqual(2);
    expect(geoA.layerTop).toBeGreaterThanOrEqual(geoA.anchorBottom - 0.5);
    expect(geoA.layerBottom).toBeLessThanOrEqual(geoA.vh + 1);
    await page.keyboard.press('Escape');

    const geoB = await openAndGetGeo(1);
    expect(Math.abs(geoB.layerTop - geoB.anchorBottom)).toBeLessThanOrEqual(2);
    expect(geoB.layerTop).toBeGreaterThanOrEqual(geoB.anchorBottom - 0.5);
    expect(geoB.layerBottom).toBeLessThanOrEqual(geoB.vh + 1);
  });

  test('候选层滚动即关闭：视口滚动关列表、输入文本保留、再打字重开贴锚格底', async ({ page }) => {
    // min/max 高度是 used-value 层约束（min-height 压过 !important 的 height）——
    // 强制矮表须同时解除 entry 的上限滚动约束（2026-10-05 明细上限特性加入后补）
    await page.addStyleTag({
      content: '#entry-demo .pt-root { height: 180px !important; min-height: 0 !important; max-height: none !important; }',
    });
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();

    // wrap 滚动 → 层即关闭；输入框文本与焦点保留
    await page.evaluate(() => {
      (document.querySelector('#entry-demo .pt-wrap') as HTMLElement).scrollTop = 28;
    });
    await expect(page.locator(SEL.suggest)).toHaveCount(0);
    await expect(name1.locator('input')).toHaveValue('开');
    await expect(name1.locator('input')).toBeFocused();

    // 再打一个字符 → 防抖后列表重开，贴锚格正下方
    await name1.locator('input').fill('空气');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    const geo = await page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement;
      const td = document.querySelector('.pt-cell.is-active') as HTMLElement;
      return { layerTop: layer.getBoundingClientRect().top, anchorBottom: td.getBoundingClientRect().bottom };
    });
    expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2);

    // 层内滚动不误关：↑↓ 逐条走到末条
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('ArrowDown');
      await expect(page.locator(SEL.suggest)).toHaveCount(1);
    }
  });

  test('点击即候选：滚动/Esc 关闭后点击重开、键盘落格不弹、空格点击不弹', async ({ page }) => {
    // 同上：强制矮表须解除 entry 的 min/max 高度约束
    await page.addStyleTag({
      content: '#entry-demo .pt-root { height: 180px !important; min-height: 0 !important; max-height: none !important; }',
    });
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();

    // ① 滚动关闭 → 点击同格重开：文本不变、贴锚格正下方
    await page.evaluate(() => {
      (document.querySelector('#entry-demo .pt-wrap') as HTMLElement).scrollTop = 28;
    });
    await expect(page.locator(SEL.suggest)).toHaveCount(0);
    await name1.click();
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    const geo = await page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement;
      const td = document.querySelector('.pt-cell.is-active') as HTMLElement;
      return { layerTop: layer.getBoundingClientRect().top, anchorBottom: td.getBoundingClientRect().bottom };
    });
    expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2);
    await name1.locator('input').press('Escape');
    await expect(page.locator(SEL.suggest)).toHaveCount(0);

    // ② Esc 关闭 → 点击重开（再 Esc 收起）
    await name1.click();
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    await name1.locator('input').press('Escape');
    await expect(page.locator(SEL.suggest)).toHaveCount(0);

    // ③ 键盘落格不弹：Tab 跳走再 Shift+Tab 落回有文本的名称格——不弹列表
    await name1.locator('input').press('Tab');
    await expect.poll(() => activeHeader(page)).toBe('规格型号');
    await page.locator('.pt-cell.is-active input').press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('商品名称');
    await expect(page.locator(SEL.suggest)).toHaveCount(0);

    // ④ 空格点击不弹：第 2 行名称格为空
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await page.waitForTimeout(400);
    await expect(page.locator(SEL.suggest)).toHaveCount(0);
  });

  // openOnActivate 决策格（税率孪生，2026-10-05 开单页税率弹窗偏移复现）：落格即弹 +
  // 同步 search 的层在激活帧定位，而激活结算（input 挂载 → focus 揭示滚动）可能后至——
  // fixed 层不跟锚格就留空隙。统一几何 = 任何开法（打字/点击/落格）都贴锚格底
  const anchorGap = (page: Page) =>
    page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement | null;
      const td = document.querySelector('.pt-cell.is-active') as HTMLElement | null;
      if (!layer || !td) return null;
      const lr = layer.getBoundingClientRect();
      const ar = td.getBoundingClientRect();
      // 两个合法槽位：下方贴锚格底（combobox 自然向）或比较制上翻贴锚格顶（-4 视觉间隙），
      // 取两者最小——锚格被位移推进视口底时上翻是几何正确行为，不能按"下方贴合"误判
      const below = Math.abs(lr.top - ar.bottom);
      const above = Math.abs(lr.bottom - (ar.top - 4));
      return Math.min(below, above);
    });

  test('openOnActivate 决策格：落格即弹贴锚格——基线不弹、常态与 wrap 底缘半裁剪态（激活结算后仍贴合）', async ({ page }) => {
    // ⓪ 基线视同空（2026-10-05 与显示门控/Ctrl+D 口径对齐）：plain 模式行折扣率全为
    // 基线 100（= emptyDefault）→ 点击/落格都不弹——blur 落基线不该骗出无内容面板；
    // 编辑初值也从空开始（三面单源：浏览留白/警示不触发/编辑空初值）
    await page.goto(DEMO_ENTRY);
    await expect(page.locator(`${SEL.table} thead th`)).toHaveCount(11);
    const d0 = await cell(page, 1, '折扣率');
    await d0.click();
    await expect(d0.locator('input')).toHaveValue('');
    await expect(d0.locator('input')).toBeFocused();
    await page.waitForTimeout(400);
    await expect(page.locator(SEL.suggest)).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.goto(`${DEMO_ENTRY}&rows=20`);
    await expect(page.locator(`${SEL.table} thead th`)).toHaveCount(11);

    // ① 常态：点击折扣率格（mock 行值 90，真值非基线）→ 层即开且贴锚格底
    // （无 columns 配置的预设列表走 .pt-suggest-item:not(.is-skel) 简单列表分支，非商品那种 .pt-suggest-table）
    const d1 = await cell(page, 1, '折扣率');
    await d1.click();
    await expect(page.locator('.pt-suggest .pt-suggest-item:not(.is-skel)').first()).toBeVisible();
    await expect.poll(() => anchorGap(page)).toBeLessThanOrEqual(2);
    await page.keyboard.press('Escape');
    await expect(page.locator(SEL.suggest)).toHaveCount(0);

    // ② 底缘半裁剪态：滚 wrap 使行 10 的折扣率格探出 wrap 底缘 6px → 点击激活 →
    // focus 揭示滚动把格子上移，层必须跟到新位置（结算复测），不得停留在旧坐标留空隙
    await page.evaluate(() => {
      const wrap = document.querySelector('#entry-demo .pt-wrap') as HTMLElement;
      const headers = [...wrap.querySelectorAll('.pt-table thead th')].map((t) => t.textContent!.trim());
      const idx = headers.indexOf('折扣率');
      const td = wrap.querySelectorAll('.pt-table tbody tr')[10]!.children[idx] as HTMLElement;
      const over = td.getBoundingClientRect().bottom - wrap.getBoundingClientRect().bottom + 6;
      wrap.scrollTop += Math.max(0, over);
    });
    const d2 = await cell(page, 10, '折扣率');
    await d2.click();
    await expect(page.locator('.pt-suggest .pt-suggest-item:not(.is-skel)').first()).toBeVisible();
    await expect.poll(() => anchorGap(page), { timeout: 3000 }).toBeLessThanOrEqual(2);

    // ③ 无滚动事件的位移（布局位移 / n-scrollbar transform 滚动一族）：层开着时在表格
    // 上方插入撑高元素把锚格顶下去（无 scroll 事件、关层监听不触发）——层必须逐帧跟随
    // 锚格（2026-10-05 开单页税率弹窗偏移的统一解：跟随而非补触发点）
    await page.evaluate(() => {
      const div = document.createElement('div');
      div.id = 'e2e-shift-probe';
      div.style.height = '120px';
      const host = document.querySelector('#entry-demo')!;
      host.parentElement!.insertBefore(div, host);
    });
    await expect.poll(() => anchorGap(page), { timeout: 3000 }).toBeLessThanOrEqual(2);
    await expect(page.locator(SEL.suggest)).toHaveCount(1);
    await page.evaluate(() => document.getElementById('e2e-shift-probe')?.remove());
    await expect.poll(() => anchorGap(page), { timeout: 3000 }).toBeLessThanOrEqual(2);
  });

  test('候选层 Shift+Tab：同样选中但方向反转（跳上一格、pickJumpTo 不生效）；无匹配时不选只反向', async ({ page }) => {
    const activeRowIdx = () =>
      page
        .locator('.pt-cell.is-active')
        .first()
        .evaluate((el) => [...(el.closest('tbody') as HTMLElement).querySelectorAll('tr')].indexOf(el.closest('tr') as HTMLTableRowElement));

    // ① 有候选：第 2 行名称格 Shift+Tab → 选中首条（德力西）+ 落第 1 行备注
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await name2.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    await name2.locator('input').press('Shift+Tab');
    await expect.poll(() => cellText(page, 2, '商品名称')).toContain('德力西');
    await expect.poll(() => activeHeader(page)).toBe('备注');
    await expect.poll(activeRowIdx).toBe(1);

    // ② 无匹配：不选（文本保留）+ 普通反向跳格（第 1 行行首 → 第 0 行链尾）
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').fill('zzzz-不匹配');
    await expect(page.locator('.pt-suggest-hint')).toHaveText(/回车跳下一格/);
    await name1.locator('input').press('Shift+Tab');
    await expect.poll(() => activeHeader(page)).toBe('备注');
    await expect.poll(activeRowIdx).toBe(0);
    await expect.poll(() => cellText(page, 1, '商品名称')).toBe('zzzz-不匹配');
  });

  test('在途按键无匹配不落空：结果到达为空即按原方向普通跳格，不卡流程', async ({ page }) => {
    const name1 = await cell(page, 1, '商品名称');
    await name1.click();
    await name1.locator('input').fill('zzzz-不匹配');
    await name1.locator('input').press('Enter');
    await expect(page.locator(SEL.suggest)).toHaveCount(0);
    await expect.poll(() => activeHeader(page)).toBe('规格型号');
    await expect.poll(() => cellText(page, 1, '商品名称')).toBe('zzzz-不匹配');
  });

  test('候选层视口钳高：下方摆不下完整高度时钳高展开，不盖锚格不出视口', async ({ page }) => {
    // 视口 620：锚格底 ≈335（演示页头部更高），下方余量 ≈281——放不下完整 360 但 ≥ 最低可视高，
    // 且上方 ≈297 不满足比较制上翻偏置（≥ 下方 + 104）→ 走下方钳高分支（上翻分支有独立用例守）
    await page.setViewportSize({ width: 1440, height: 620 });
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await name2.locator('input').fill('开'); // 命中 7 条（完整高 360 ≫ 视口余量）
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    const geo = await page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement;
      const td = document.querySelector('.pt-cell.is-active') as HTMLElement;
      const lr = layer.getBoundingClientRect();
      return { vh: innerHeight, layerTop: lr.top, layerH: lr.height, anchorBottom: td.getBoundingClientRect().bottom };
    });
    expect(Math.abs(geo.layerTop - geo.anchorBottom)).toBeLessThanOrEqual(2);
    expect(geo.layerTop).toBeGreaterThanOrEqual(geo.anchorBottom - 0.5);
    expect(geo.layerTop + geo.layerH).toBeLessThanOrEqual(geo.vh + 1);
    expect(geo.layerH).toBeLessThanOrEqual(geo.vh - geo.anchorBottom - 3);
  });

  test('候选层比较制上翻：下方放不下完整且上方显著更宽时上翻，层底贴锚格顶', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 440 });
    const name2 = await cell(page, 2, '商品名称');
    await name2.click();
    await name2.locator('input').fill('开');
    await expect(page.locator('.pt-suggest-table tbody tr:not(.is-skel)').first()).toBeVisible();
    const geo = await page.evaluate(() => {
      const layer = document.querySelector('.pt-suggest') as HTMLElement;
      const td = document.querySelector('.pt-cell.is-active') as HTMLElement;
      const lr = layer.getBoundingClientRect();
      return { layerTop: lr.top, layerBottom: lr.bottom, anchorTop: td.getBoundingClientRect().top };
    });
    expect(Math.abs(geo.layerBottom - (geo.anchorTop - 4))).toBeLessThanOrEqual(2);
    expect(geo.layerBottom).toBeLessThanOrEqual(geo.anchorTop - 0.5);
    expect(geo.layerTop).toBeGreaterThanOrEqual(-0.5);
  });

  test('列宽拖拽：拖拽中实时跟手、加宽落盘、刷新保持、双击自适应、Shift+双击重置', async ({ page }) => {
    // 拖「单价」列表头右缘手柄 +80px（Pointer Events + setPointerCapture，真鼠标事件）
    const th = page.locator(`${SEL.table} thead th`, { hasText: '单价' });
    const box = await th.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width - 3;
    const y = box!.y + box!.height / 2;
    const colWidthOf = (header: string) =>
      page.evaluate((h) => {
        const ths = [...document.querySelectorAll('#entry-demo .pt-table thead th')] as HTMLElement[];
        // 匹配 .pt-th-label（表头文本节点定位，避开排序图标等兄弟节点）；查不到（瞬态
        // 重渲染窗口）返回 null 交给 expect.poll 重试，不抛异常
        const idx = ths.findIndex((t) => t.querySelector('.pt-th-label')?.textContent?.trim() === h);
        const col = [...document.querySelectorAll('#entry-demo .pt-table colgroup col')][idx] as
          | HTMLElement
          | undefined;
        return col?.style.width ?? null;
      }, header);
    await page.mouse.move(startX, y);
    await page.mouse.down();
    // 拖到中途（不松手）：列宽必须已实时跟手（rAF 直写 <col>，未被重渲染拉回定义值）
    for (let dx = 10; dx <= 40; dx += 10) {
      await page.mouse.move(startX + dx, y);
    }
    await expect.poll(() => colWidthOf('单价')).toBe('140px');
    for (let dx = 50; dx <= 80; dx += 10) {
      await page.mouse.move(startX + dx, y);
    }
    await page.mouse.up();

    // 宽度 100 → 180 + 覆盖值落盘
    await expect.poll(() => colWidthOf('单价')).toBe('180px');
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table')))
      .toContain('"price":180');

    // 刷新后宽度保持（持久化恢复）
    await page.reload();
    await expect.poll(() => colWidthOf('单价')).toBe('180px');

    // 双击手柄 = 自适应内容宽（新语义，行业共识）：宽度离开 180px、落盘为量宽值
    await th.locator('.pt-resizer').dblclick();
    await expect.poll(() => colWidthOf('单价')).not.toBe('180px');
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table')))
      .toContain('"price"');

    // Shift+双击 = 重置回列定义宽（旧语义承接）：覆盖值清除、回 100px
    await th.locator('.pt-resizer').dblclick({ modifiers: ['Shift'] });
    await expect.poll(() => colWidthOf('单价')).toBe('100px');
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table')))
      .toBe('{}');
  });
});

// ============================================================================
// display 组（数据表格形态：排序/选择/分页/固定列/空态/加载/行事件）
// ============================================================================

test.describe('ProTable display 形态', () => {
  const DT = '#display-local .pt-table';
  const RT = '#display-remote .pt-table';

  test.beforeEach(async ({ page }) => {
    await authBoot(page, DEMO);
    await expect(page.locator(`${DT} thead th`)).toHaveCount(12); // 选择 + 序号 + 9 列 + 常驻填充格
    await expect(page.locator(`${DT} tbody tr`)).toHaveCount(8); // 本地分页 8/页（26 行）
  });

  // 某列当页文本（.pt-text；slot 列无 .pt-text 返回空串）
  async function columnTexts(page: Page, header: string, tableSel = DT): Promise<string[]> {
    const headers = await page.locator(`${tableSel} thead th`).allInnerTexts();
    const idx = headers.findIndex((h) => h.trim() === header);
    expect(idx).toBeGreaterThan(0);
    const cells = page.locator(`${tableSel} tbody tr`).locator(`td:nth-child(${idx + 1}) .pt-text`);
    const n = await cells.count();
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push((await cells.nth(i).textContent())?.trim() ?? '');
    return out;
  }

  // 面板行拖拽（SortableJS forceFallback 须分步移动且每步留间隔——与 entry 组拖序用例同打法）：
  // 从 fromKey 行手柄拖到 toKey 行；after=true 落点在该行底部（触发"插到其后"意图）
  async function dragPanelRow(page: Page, fromKey: string, toKey: string, after = false) {
    const from = await page.locator(`.col-settings-row[data-key="${fromKey}"] .drag-handle`).boundingBox();
    const to = await page.locator(`.col-settings-row[data-key="${toKey}"]`).boundingBox();
    expect(from && to).toBeTruthy();
    const startY = from!.y + from!.height / 2;
    const targetY = after ? to!.y + to!.height - 2 : to!.y + to!.height / 2;
    await page.mouse.move(from!.x + 8, startY);
    await page.mouse.down();
    await page.waitForTimeout(50);
    const step = startY <= targetY ? 6 : -6;
    for (let y = startY; step > 0 ? y <= targetY : y >= targetY; y += step) {
      await page.mouse.move(from!.x + 8, y);
      await page.waitForTimeout(40);
    }
    await page.mouse.move(from!.x + 8, targetY);
    await page.mouse.up();
  }

  // 某列 <col> 的 style.width（覆盖值/基线提交后的生效宽；th 文本与 col 下标同位对齐）
  async function colStyleWidth(page: Page, header: string): Promise<string> {
    return page.evaluate((h) => {
      const root = document.querySelector('#display-local .pt-root');
      const ths = [...root.querySelectorAll('thead th')];
      const cols = [...root.querySelectorAll('colgroup col')];
      const i = ths.findIndex((t) => t.textContent?.trim().includes(h));
      return i >= 0 ? (cols[i] as HTMLElement).style.width : '';
    }, header);
  }

  test('排序三态：asc → desc → 无，数值列按值排序（非字符串）', async ({ page }) => {
    const th = page.locator(`${DT} thead th`, { hasText: '库存数量' });
    await expect(th).toHaveAttribute('aria-sort', 'none');

    // 第一击 asc：整列数值非降序（'2' 排在 '10' 之前——按值不按字符串）
    await th.click();
    await expect(th).toHaveAttribute('aria-sort', 'ascending');
    const asc = (await columnTexts(page, '库存数量')).map(Number);
    for (let i = 1; i < asc.length; i++) expect(asc[i]).toBeGreaterThanOrEqual(asc[i - 1]!);
    expect(asc[0]).toBe(1);

    // 第二击 desc：非升序
    await th.click();
    await expect(th).toHaveAttribute('aria-sort', 'descending');
    const desc = (await columnTexts(page, '库存数量')).map(Number);
    for (let i = 1; i < desc.length; i++) expect(desc[i]).toBeLessThanOrEqual(desc[i - 1]!);

    // 第三击回未排序（恢复默认数据序）
    await th.click();
    await expect(th).toHaveAttribute('aria-sort', 'none');
    const none = (await columnTexts(page, '库存数量')).map(Number);
    expect(none[0]).toBe(1); // 数据序首行 qty=1（i=0）
  });

  test('行选择：勾选行、表头全选当前页、翻页保持已选、已选计数联动', async ({ page }) => {
    // 勾选第 1、2 行 → 已选计数 = 2
    await page.locator(`${DT} tbody tr`).nth(0).locator('.n-checkbox').click();
    await page.locator(`${DT} tbody tr`).nth(1).locator('.n-checkbox').click();
    await expect(page.locator('#display-local .pt-summary')).toContainText(/已选\s*2\s*项/);
    await expect(page.locator(`${DT} tbody tr`).nth(0)).toHaveClass(/is-selected/);

    // 表头全选当前页 → 8 行全勾（已选 = 8）
    await page.locator(`${DT} thead .pt-sel-head .n-checkbox`).click();
    await expect(page.locator('#display-local .pt-summary')).toContainText(/已选\s*8\s*项/);
    await expect(page.locator(`${DT} tbody tr.is-selected`)).toHaveCount(8);

    // 翻到第 2 页：新页行未选、已选保持 8（跨页保持）、行内勾选新增为 9
    await page.locator('#display-local .pt-pager .n-pagination-item').filter({ hasText: '2' }).click();
    await expect(page.locator(`${DT} tbody tr.is-selected`)).toHaveCount(0);
    await expect(page.locator('#display-local .pt-summary')).toContainText(/已选\s*8\s*项/);
    await page.locator(`${DT} tbody tr`).nth(0).locator('.n-checkbox').click();
    await expect(page.locator('#display-local .pt-summary')).toContainText(/已选\s*9\s*项/);
  });

  test('本地分页：共 N 条、翻页行数与序号连续、行点击事件', async ({ page }) => {
    await expect(page.locator('#display-local .pt-pager-total')).toHaveText('共 26 条');
    // 第一页序号 1..8；行点击事件外抛
    await page.locator(`${DT} tbody tr`).nth(0).locator('td.pt-cell').nth(1).click();
    await expect(page.locator('#display-local span', { hasText: '点击：' })).toContainText(/点击：.+/);

    await page.locator('#display-local .pt-pager .n-pagination-item').filter({ hasText: '2' }).click();
    await expect(page.locator(`${DT} tbody tr`)).toHaveCount(8);
    // 序号连续（display index 跨页连续：第 2 页从 9 起）
    const firstNum = await page.locator(`${DT} tbody tr`).nth(0).locator('.pt-idx-num').textContent();
    expect(firstNum?.trim()).toBe('9');
  });

  test('远程分页与远程排序：数据页面给、排序只外抛不本地重排、翻页拉新数据', async ({ page }) => {
    await expect(page.locator(`${RT} tbody tr`)).toHaveCount(8);
    await expect(page.locator('#display-remote .pt-pager-total')).toHaveText('共 26 条');

    // 远程排序：点表头 → v-model:sorter 外抛（demo 标签断言），行序由"服务端"（demo 模拟）给出
    await page.locator(`${RT} thead th`, { hasText: '库存数量' }).click();
    await expect(page.locator('#display-remote .remote-sorter-label')).toHaveText(/qty asc/);
    // demo 服务端按 qty asc 排序后切片：首行 = qty 最小的 i=0（编码 100001）
    await expect
      .poll(() => columnTexts(page, '编码', RT))
      .toEqual(expect.arrayContaining(['100001']));

    // 翻到第 2 页：页面切片数据更新。qty 升序的稳定排序下第 9 位是 i=2（qty=75）→ 编码 100003
    await page.locator('#display-remote .pt-pager .n-pagination-item').filter({ hasText: '2' }).click();
    await expect.poll(async () => (await columnTexts(page, '编码', RT))[0]).toBe('100003');
  });

  test('固定列：声明式 fixed 左右生效、sticky 偏移正确、横向滚动后固定列不动且出投影', async ({ page }) => {
    // 名称固定左、操作固定右
    const nameTh = page.locator(`${DT} thead th`, { hasText: '名称' });
    const actionTh = page.locator(`${DT} thead th`, { hasText: '操作' });
    await expect(nameTh).toHaveClass(/is-pin-start/);
    await expect(actionTh).toHaveClass(/is-pin-end/);

    // sticky 偏移：名称列左缘 = 选择列 40 + 序号列 48 = 88px
    const left = await nameTh.evaluate((el) => getComputedStyle(el).left);
    expect(Math.round(Number.parseFloat(left))).toBe(88);

    // 先收窄容器制造横向溢出（未溢出时 is-scroll-end 本就该挂上——没有内容被固定列压住）
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.style.minWidth = '0px';
      wrap.style.width = '600px';
      wrap.scrollTop = 0;
      wrap.scrollLeft = 0;
    });
    await page.waitForTimeout(100);
    // 溢出且未滚动：右固定列阴影亮（无 is-scroll-end）、左阴影灭（无 is-scroll-start）
    const rootCls = () => page.locator('#display-local .pt-root');
    await expect(rootCls()).not.toHaveClass(/is-scroll-start/);
    await expect(rootCls()).not.toHaveClass(/is-scroll-end/);

    // 滚到最右：左阴影亮（is-scroll-start）、右阴影熄（is-scroll-end）
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.scrollLeft = 999;
    });
    await page.waitForTimeout(100);
    await expect(rootCls()).toHaveClass(/is-scroll-start/);
    await expect(rootCls()).toHaveClass(/is-scroll-end/);
    const geo = await page.evaluate(() => {
      const name = [...document.querySelectorAll('#display-local thead th')].find(
        (t) => t.textContent?.trim() === '名称',
      ) as HTMLElement;
      const code = [...document.querySelectorAll('#display-local thead th')].find(
        (t) => t.textContent?.trim() === '编码',
      ) as HTMLElement;
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      return {
        nameLeft: name.getBoundingClientRect().left - wrap.getBoundingClientRect().left,
        codeRight: code.getBoundingClientRect().right - wrap.getBoundingClientRect().left,
        wrapW: wrap.getBoundingClientRect().width,
      };
    });
    expect(geo.nameLeft).toBeCloseTo(88, 0); // 钉住
    expect(geo.codeRight).toBeLessThan(0); // 编码列已滚出左缘
  });

  test('手柄归属（AG Grid 原生语义）与层叠阶梯：右固定列左缘手柄、外缘无手柄、固定表头抬层', async ({ page }) => {
    // AG Grid v36 源码语义：中心/左固定列手柄挂右缘（末列右缘=表格外缘不挂）；右固定列
    // 手柄挂左缘（.ag-grid-pinned-right-cells 定位规则）且调的是固定列自己 → 全表 9 颗
    await expect(page.locator(`${DT} thead .pt-resizer`)).toHaveCount(9);
    // 操作（右固定）：唯一手柄在左缘（is-left）；首列（名称）左缘=外缘无左缘手柄
    const actionsHandle = page.locator(`${DT} thead th`, { hasText: '操作' }).locator('.pt-resizer');
    await expect(actionsHandle).toHaveCount(1);
    await expect(actionsHandle).toHaveClass(/is-left/);
    await expect(page.locator(`${DT} thead .pt-resizer.is-left`)).toHaveCount(1);
    // 编码（中心列）右缘手柄在（非 is-left）
    await expect(page.locator(`${DT} thead th`, { hasText: '编码' }).locator('.pt-resizer:not(.is-left)')).toHaveCount(1);

    // 层叠阶梯：固定表头 3 > 普通表头 2。渲染序把 start 固定列排在 DOM 最前，同层时后渲染
    // 的普通表头会盖住固定表头（滚动复现的覆盖 bug 的静态断言形态）
    const zs = await page.evaluate(() => {
      const ths = [...document.querySelectorAll('#display-local thead th')] as HTMLElement[];
      const z = (label: string) => {
        const el = ths.find((x) => x.textContent?.trim() === label) as HTMLElement;
        return Number(getComputedStyle(el).zIndex);
      };
      return { name: z('名称'), actions: z('操作'), code: z('编码') };
    });
    expect(zs.name).toBe(3);
    expect(zs.actions).toBe(3);
    expect(zs.code).toBe(2);
  });

  test('右固定列左缘手柄（AG Grid 语义）：向左拖加宽、只动本列、贴右缘不变', async ({ page }) => {
    const read = () =>
      page.evaluate(() => {
        const root = document.querySelector('#display-local .pt-root');
        const wrap = root.querySelector('.pt-wrap');
        const ths = [...root.querySelectorAll('thead th')];
        const cols = [...root.querySelectorAll('colgroup col')];
        const idx = (label) => ths.findIndex((t) => t.textContent.trim() === label);
        const actions = ths[idx('操作')];
        return {
          actionsCol: (cols[idx('操作')] as HTMLElement).style.width,
          statusThW: Math.round(ths[idx('状态')].getBoundingClientRect().width),
          actionsRightGap: Math.round(
            wrap.getBoundingClientRect().left + wrap.clientWidth - actions.getBoundingClientRect().right,
          ),
          wrapW: wrap.clientWidth,
          tableW: Math.round(root.querySelector('.pt-table').getBoundingClientRect().width),
        };
      });
    const before = await read();
    // 操作（右固定，demo 定义宽 120）唯一手柄在左缘且方向取反：向左拖 60 = 加宽 60；增量由
    // 弹性列（规格）消化，其余列纹丝不动（AG Grid normaliseResizeAmount 同款）
    const th = page.locator(`${DT} thead th`, { hasText: '操作' });
    const box = await th.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + 3; // 左缘命中区（骑界压左邻 3px，左缘内侧 3px 在区内）
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = -12; dx >= -60; dx -= 12) {
      await page.mouse.move(startX + dx, y);
    }
    await page.mouse.up();
    const after = await read();
    expect(after.actionsCol).toBe('180px'); // 120 + 60
    expect(after.statusThW).toBe(before.statusThW);
    expect(Math.abs(after.actionsRightGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.tableW - after.wrapW)).toBeLessThanOrEqual(1);
  });

  test('固定列调宽上限（AG Grid cap）：固定总宽 ≤ 容器 − 50，到上限即停', async ({ page }) => {
    // 收窄容器到 700：唯一固定列（操作）的上限 = clientWidth − 50（AG Grid ResizeFeature
    // 原公式的中心地板）；向左拖出超量增量，宽度精确停在 cap（逐帧判定、超限忽略）
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.style.minWidth = '0px';
      wrap.style.width = '700px';
      wrap.scrollLeft = 0;
    });
    await page.waitForTimeout(100);
    const th = page.locator(`${DT} thead th`, { hasText: '操作' });
    const box = await th.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + 3;
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = -100; dx >= -700; dx -= 100) {
      await page.mouse.move(Math.max(5, startX + dx), y);
    }
    await page.mouse.up();
    const geo = await page.evaluate(() => {
      const root = document.querySelector('#display-local .pt-root');
      const wrap = root.querySelector('.pt-wrap');
      const ths = [...root.querySelectorAll('thead th')];
      const cols = [...root.querySelectorAll('colgroup col')];
      const idx = (label) => ths.findIndex((t) => t.textContent.trim() === label);
      // demo 还有名称固定在左（200）——期望上限 = 容器 − 50 − 左侧固定列宽
      return {
        actionsCol: (cols[idx('操作')] as HTMLElement).style.width,
        nameThW: Math.round(ths[idx('名称')].getBoundingClientRect().width),
        cap: wrap.clientWidth - 50,
      };
    });
    expect(Math.round(Number.parseFloat(geo.actionsCol))).toBe(Math.round(geo.cap - geo.nameThW));
  });

  test('同侧多列固定：拖首列宽时后续固定列偏移实时跟随（拖拽中即对齐，不待松手）', async ({ page }) => {
    // 名称已声明固定左；面板把「编码」也固定到左侧 → start 区 [名称, 编码]
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const codeRow = page.locator('.col-settings-row[data-key="code"]');
    await codeRow.locator('.row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '固定在左侧' }).click();
    await page.keyboard.press('Escape');
    const codeTh = page.locator(`${DT} thead th`, { hasText: '编码' });
    await expect(codeTh).toHaveClass(/is-pin-start/);

    // 拖名称右缘 +60（不松手）：编码表头 left 应实时 = 前导 88 + 名称 live 宽 260 = 348
    // （修复前引擎偏移滞后到提交，拖拽中停在 288、松手才跳）
    const nameTh = page.locator(`${DT} thead th`, { hasText: '名称' });
    const box = await nameTh.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width - 3;
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = 15; dx <= 60; dx += 15) {
      await page.mouse.move(startX + dx, y);
    }
    const readLeft = () =>
      page.evaluate(() => {
        const root = document.querySelector('#display-local .pt-root');
        const wrap = root.querySelector('.pt-wrap');
        const code = [...root.querySelectorAll('thead th')].find((t) => t.textContent.trim() === '编码');
        return Math.round(code.getBoundingClientRect().left - wrap.getBoundingClientRect().left);
      });
    expect(await readLeft()).toBe(348);
    await page.mouse.up();
    // 松手提交后绑定重渲染，偏移稳定在同一值
    await expect.poll(readLeft).toBe(348);
  });

  test('总宽不变式（AG Grid 模式）：余量归填充列、拖宽只动本列、右固定列贴死右缘', async ({ page }) => {
    // 藏掉弹性列（规格）→ 全表定宽 → 填充列上线（首个右固定列之前）。修复前：表格 width 钉死
    // Σpx 窄于容器，右固定列随表格右缘脱离容器右缘；上一版：余量由「状态」列弹性承接（拖别的
    // 列它会跟着动）——现在归无名填充列（AG Grid 空白区等价），数据列恒精确 px
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    await page.locator('.col-settings-row[data-key="spec"] .n-checkbox').click();
    await expect(page.locator(`${DT} thead th`, { hasText: '规格' })).toHaveCount(0);
    await expect(page.locator(`${DT} thead th.pt-filler`)).toHaveCount(1);
    await expect(page.locator(`${DT} tbody td.pt-filler`)).toHaveCount(8);

    const read = () =>
      page.evaluate(() => {
        const root = document.querySelector('#display-local .pt-root');
        const wrap = root.querySelector('.pt-wrap');
        const table = root.querySelector('.pt-table');
        const ths = [...root.querySelectorAll('thead th')];
        const cols = [...root.querySelectorAll('colgroup col')];
        const thW = (label) =>
          Math.round(
            (ths.find((t) => t.textContent.trim() === label) || ths[0]).getBoundingClientRect().width,
          );
        const colStyle = (label) =>
          (cols[ths.findIndex((t) => t.textContent.trim() === label)] as HTMLElement).style.width;
        const actions = ths.find((t) => t.textContent.trim() === '操作');
        return {
          wrapW: wrap.clientWidth,
          tableW: Math.round(table.getBoundingClientRect().width),
          tableWidth: (table as HTMLElement).style.width,
          fillerThW: Math.round(
            root.querySelector('thead th.pt-filler').getBoundingClientRect().width,
          ),
          codeCol: colStyle('编码'),
          nameCol: colStyle('名称'),
          statusCol: colStyle('状态'),
          statusThW: thW('状态'),
          brandCol: colStyle('品牌'),
          actionsCol: colStyle('操作'),
          actionsRight: Math.round(
            wrap.getBoundingClientRect().left + wrap.clientWidth - actions.getBoundingClientRect().right,
          ),
        };
      });
    const before = await read();
    // 表格撑满容器（填充列吃余量）、width 不钉 Σpx；数据列全部精确 px（状态不再被弹性化）
    expect(Math.abs(before.tableW - before.wrapW)).toBeLessThanOrEqual(1);
    expect(before.tableWidth).toBe('');
    expect(before.statusCol).toBe('80px');
    expect(before.actionsCol).toBe('120px');
    expect(before.fillerThW).toBeGreaterThan(100);
    // 右固定列贴死容器右缘（脱离 = 负值）
    expect(Math.abs(before.actionsRight)).toBeLessThanOrEqual(1);

    // 拖「编码」+60：只有编码变宽、填充列等量收缩，其余列一个像素都不动（AG Grid 语义）
    const th = page.locator(`${DT} thead th`, { hasText: '编码' });
    const box = await th.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width - 3;
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = 15; dx <= 60; dx += 15) {
      await page.mouse.move(startX + dx, y);
    }
    await page.mouse.up();

    const after = await read();
    expect(after.codeCol).toBe('150px');
    expect(after.nameCol).toBe('200px');
    expect(after.statusCol).toBe('80px');
    expect(after.statusThW).toBe(before.statusThW);
    expect(after.brandCol).toBe('100px');
    // 仍撑满容器：增量由填充列消化（466 → 406）
    expect(Math.abs(after.tableW - after.wrapW)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.fillerThW - (before.fillerThW - 60))).toBeLessThanOrEqual(1);
    expect(Math.abs(after.actionsRight)).toBeLessThanOrEqual(1);
  });

  test('拖宽跨界：增量先吃吸收列余量，耗尽出滚动条的当帧右阴影即亮（无滚动事件参与）', async ({ page }) => {
    // 收窄到 1050：Σ地板（规格弹性列按 60 下限计）= 1002 < 1050 → 欠溢出无滚动条，
    // 右阴影灭（is-scroll-end 在：未滚到最右的判定在无溢出时恒真）
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.style.minWidth = '0px';
      wrap.style.width = '1050px';
      wrap.scrollLeft = 0;
    });
    const rootCls = () => page.locator('#display-local .pt-root');
    await expect(rootCls()).toHaveClass(/is-scroll-end/);

    // 拖「名称」右缘手柄 +180：先吃掉规格列 48px 余量，随后 Σ 越过容器宽出滚动条——
    // 阴影开关必须由拖拽帧内的同步重算点亮（不依赖 scroll 事件 / RO 送达时机）
    const th = page.locator(`${DT} thead th`, { hasText: '名称' });
    const box = await th.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width - 3;
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = 10; dx <= 40; dx += 10) {
      await page.mouse.move(startX + dx, y);
    }
    // 余量尚未耗尽（+40 < 48）：仍无溢出，阴影保持灭
    await expect(rootCls()).toHaveClass(/is-scroll-end/);
    for (let dx = 60; dx <= 180; dx += 20) {
      await page.mouse.move(startX + dx, y);
    }
    // 越过 48：滚动条出生的当帧，右阴影亮（is-scroll-end 摘除）
    await expect(rootCls()).not.toHaveClass(/is-scroll-end/);
    await page.mouse.up();

    const geo = await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      const table = document.querySelector('#display-local .pt-table') as HTMLElement;
      const ths = [...document.querySelectorAll('#display-local thead th')] as HTMLElement[];
      const cols = [...document.querySelectorAll('#display-local colgroup col')] as HTMLElement[];
      const idx = ths.findIndex((x) => x.textContent?.trim() === '名称');
      const actions = ths.find((x) => x.textContent?.trim() === '操作') as HTMLElement;
      return {
        nameCol: cols[idx]?.style.width ?? '(缺)',
        tableW: table.getBoundingClientRect().width,
        minW: Number.parseFloat(table.style.minWidth),
        scrollW: wrap.scrollWidth,
        clientW: wrap.clientWidth,
        actionsRight: wrap.getBoundingClientRect().left + wrap.clientWidth - actions.getBoundingClientRect().right,
      };
    });
    // 名称 200 → 380；总宽精确 1002+180 = 1182 > 1050（溢出，规格列落回 60 地板）
    expect(geo.nameCol).toBe('380px');
    expect(Math.round(geo.minW)).toBe(1182);
    expect(Math.abs(geo.tableW - 1182)).toBeLessThanOrEqual(1);
    expect(geo.scrollW).toBeGreaterThan(geo.clientW);
    // 右固定列仍贴死右缘（sticky 溢出态）
    expect(Math.abs(geo.actionsRight)).toBeLessThanOrEqual(1);
  });

  test('前导列兜底左固定区边缘：无左固定数据列时序号列承接滚动阴影', async ({ page }) => {
    // demo 默认名称固定左——面板取消后左固定区只剩前导列（checkbox+序号），边缘类应兜底到
    // 序号列（修复前：商品列表这类无左固定数据列的页面滚动时序号列下内容穿过零反馈）
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const nameRow = page.locator('.col-settings-row[data-key="name"]');
    await nameRow.locator('.row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '取消固定' }).click();
    await expect(page.locator(`${DT} thead th`, { hasText: '名称' })).not.toHaveClass(/is-pin-start/);
    await expect(page.locator(`${DT} thead th.pt-lead.pt-idx`)).toHaveClass(/is-pin-start-edge/);
    await expect(page.locator(`${DT} tbody td.pt-lead.pt-idx`).first()).toHaveClass(/is-pin-start-edge/);

    // 收窄容器制造溢出：未滚无阴影 → 滚离左端序号列阴影亮（naive boxShadowAfter 原值）
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.style.minWidth = '0px';
      wrap.style.width = '600px';
      wrap.scrollLeft = 0;
    });
    await page.waitForTimeout(100);
    const rootCls = () => page.locator('#display-local .pt-root');
    await expect(rootCls()).not.toHaveClass(/is-scroll-start/);
    await page.evaluate(() => {
      document.querySelector('#display-local .pt-wrap').scrollLeft = 60;
    });
    await expect(rootCls()).toHaveClass(/is-scroll-start/);
    // 阴影带 0.2s 过渡（naive 同款）——轮询到过渡终值而非起始帧
    await expect
      .poll(() =>
        page.evaluate(() => {
          const th = [...document.querySelectorAll('#display-local thead th')].find((t) =>
            t.classList.contains('pt-idx'),
          );
          return getComputedStyle(th, '::after').boxShadow;
        }),
      )
      .toContain('rgba(0, 0, 0, 0.18)');
  });

  test('取消固定后末列获得右缘手柄（无调宽死角）：可拖宽、无左缘手柄残留', async ({ page }) => {
    // 操作列默认固定右（左缘手柄）。面板取消固定 → 变为非固定末列：按 AG Grid 真实行为
    // （源码无末列抑制）应获得右缘手柄——修复前"末列右缘=外缘不挂"规则使其无任何调宽入口
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const actionsRow = page.locator('.col-settings-row[data-key="actions"]');
    await actionsRow.locator('.row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '取消固定' }).click();
    await expect(page.locator(`${DT} thead th`, { hasText: '操作' })).not.toHaveClass(/is-pin-end/);
    const actionsHandle = page.locator(`${DT} thead th`, { hasText: '操作' }).locator('.pt-resizer');
    await expect(actionsHandle).toHaveCount(1);
    await expect(actionsHandle).not.toHaveClass(/is-left/);
    // 末列手柄全内置（is-last）：外伸不撑 scrollWidth
    await expect(actionsHandle).toHaveClass(/is-last/);
    await expect(page.locator(`${DT} thead .pt-resizer.is-left`)).toHaveCount(0);
    // 9 列数据列全有右缘手柄（首列左缘除外——外缘规则仅存于首列左缘）
    await expect(page.locator(`${DT} thead .pt-resizer`)).toHaveCount(9);

    // 拖右缘 +40 真调宽（demo 操作列宽 120；增量由弹性列规格消化，其他列不动）
    const box = await page.locator(`${DT} thead th`, { hasText: '操作' }).boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width - 3;
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = 10; dx <= 40; dx += 10) {
      await page.mouse.move(startX + dx, y);
    }
    await page.mouse.up();
    const width = await page.evaluate(() => {
      const root = document.querySelector('#display-local .pt-root');
      const ths = [...root.querySelectorAll('thead th')];
      const cols = [...root.querySelectorAll('colgroup col')];
      return (cols[ths.findIndex((t) => t.textContent.trim() === '操作')] as HTMLElement).style.width;
    });
    expect(width).toBe('160px'); // 120 + 40

    // 3px 缝隙根除：收窄制造溢出、滚到最右——表格右缘与滚动条零缝隙（修复前骑界外伸
    // 计入可滚动区域，scrollWidth 多 3px、滚到最右留 3px 白缝）
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.style.minWidth = '0px';
      wrap.style.width = '600px';
      wrap.scrollLeft = 99999;
    });
    await page.waitForTimeout(100);
    const gap = await page.evaluate(() => {
      const root = document.querySelector('#display-local .pt-root');
      const wrap = root.querySelector('.pt-wrap');
      const table = root.querySelector('.pt-table');
      const wr = wrap.getBoundingClientRect();
      return Math.round(wr.left + wrap.clientWidth - table.getBoundingClientRect().right);
    });
    expect(gap).toBe(0);
  });

  test('display 单元格内容格内裁剪：固定列窄于内容不产生幽灵滚动区间、滚到最右恒贴右', async ({ page }) => {
    // 根因回归（2026-10-04 商品列表复现）：列窄于 slot 内容时内容逃出表格右缘会计入
    // scrollWidth，多出的幽灵滚动区间使 sticky 越过行缘被钳制、固定列随滚动位移
    // （60px 列 + 108px 按钮实测：scrollW +48、滚到最右固定列左移 48px）。
    // 修法 = .pt-cell-inner 格内裁剪（AG Grid 固定容器同款）。demo 按钮内容较窄不会自然
    // 溢出，注入一段超宽内容作确定性的机制回归向量
    await page.evaluate(() => {
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.style.minWidth = '0px';
      wrap.style.width = '800px';
      wrap.scrollLeft = 0;
    });
    const th = page.locator(`${DT} thead th`, { hasText: '操作' });
    const box = await th.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + 3; // 左缘手柄（右固定）
    const y = box!.y + box!.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = 10; dx <= 60; dx += 10) {
      await page.mouse.move(startX + dx, y); // 左缘手柄向右拖 = 收窄至 60
    }
    await page.mouse.up();

    // 注入 300px 超宽内容进首个操作格（模拟列窄于内容），滚到最右
    await page.evaluate(() => {
      const td = document.querySelector('#display-local tbody td.is-pin-end');
      const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:300px;white-space:nowrap;';
      probe.textContent = 'x'.repeat(80);
      probe.setAttribute('data-overflow-probe', '');
      td.querySelector('.pt-cell-inner').appendChild(probe);
      const wrap = document.querySelector('#display-local .pt-wrap') as HTMLElement;
      wrap.scrollLeft = 99999;
    });
    await page.waitForTimeout(100);
    const geo = await page.evaluate(() => {
      const root = document.querySelector('#display-local .pt-root');
      const wrap = root.querySelector('.pt-wrap');
      const table = root.querySelector('.pt-table');
      const td = root.querySelector('tbody td.is-pin-end');
      const wr = wrap.getBoundingClientRect();
      return {
        scrollW: wrap.scrollWidth,
        tableW: Math.round(table.getBoundingClientRect().width),
        tdGap: Math.round(wr.left + wrap.clientWidth - td.getBoundingClientRect().right),
      };
    });
    // 格内裁剪生效：内容不逃出表格（无幽灵区间），滚到最右固定列仍贴右（修复前 +240/+0）
    expect(geo.scrollW).toBe(geo.tableW);
    expect(geo.tdGap).toBe(0);
    await page.evaluate(() => document.querySelector('[data-overflow-probe]')?.remove());
  });

  test('缝两侧手柄各归其半（seam split）：中心↔右固定缝零重叠、左右各 8px 独立可拖', async ({ page }) => {
    // 复现：状态|操作缝上两把手柄各骑界 ±3 → 命中区重叠 6px，右固定 z3 全胜致状态列仅剩
    // 2px 有效区（想调中心列十把有八把抓成操作列）。修法 = 两侧各收进本列拼 16px 交互带
    const thsLoc = (label: string) => page.locator(`${DT} thead th`, { hasText: label });
    const zones = await page.evaluate(() => {
      const ths = [...document.querySelectorAll('#display-local thead th')] as HTMLElement[];
      const hOf = (label: string) =>
        ths.find((t) => t.textContent?.trim() === label)?.querySelector('.pt-resizer');
      const r = (el: Element | null | undefined) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { left: b.left, right: b.right, w: b.width };
      };
      return { status: r(hOf('状态')), actions: r(hOf('操作')) };
    });
    // 命中区零交集（恰相邻），且各自完整 8px
    expect(zones.status!.w).toBeCloseTo(8, 0);
    expect(zones.actions!.w).toBeCloseTo(8, 0);
    expect(zones.status!.right).toBeLessThanOrEqual(zones.actions!.left + 0.5);

    // 左半（状态右缘手柄区中点）拖 +40：只动状态列
    const sBox = await thsLoc('状态').boundingBox();
    expect(sBox).toBeTruthy();
    const sStart = sBox!.x + sBox!.width - 4; // 收进本列后区为 [右-8, 右]，取中点
    const y = sBox!.y + sBox!.height / 2;
    await page.mouse.move(sStart, y);
    await page.mouse.down();
    for (let dx = 10; dx <= 40; dx += 10) {
      await page.mouse.move(sStart + dx, y);
    }
    await page.mouse.up();
    const wOf = () =>
      page.evaluate(() => {
        const root = document.querySelector('#display-local .pt-root');
        const ths = [...root.querySelectorAll('thead th')] as HTMLElement[];
        const cols = [...root.querySelectorAll('colgroup col')] as HTMLElement[];
        const w = (label: string) =>
          cols[ths.findIndex((t) => t.textContent?.trim() === label)].style.width;
        return { status: w('状态'), actions: w('操作') };
      });
    const w1 = await wOf();
    expect(w1.status).toBe('120px'); // 80 + 40
    expect(w1.actions).toBe('120px'); // 纹丝不动

    // 右半（操作左缘手柄区中点）向左拖 30（反向=加宽）：只动操作列
    const aBox = await thsLoc('操作').boundingBox();
    expect(aBox).toBeTruthy();
    const aStart = aBox!.x + 4; // 收进本列后区为 [左, 左+8]，取中点
    await page.mouse.move(aStart, y);
    await page.mouse.down();
    for (let dx = -6; dx >= -30; dx -= 6) {
      await page.mouse.move(aStart + dx, y);
    }
    await page.mouse.up();
    const w2 = await wOf();
    expect(w2.actions).toBe('150px'); // 120 + 30（左缘反向）
    expect(w2.status).toBe('120px'); // 纹丝不动
  });

  test('拖弹性列全程满宽（常驻填充列实时接管）：中途其他列纹丝不动、无空白、松手零跳变', async ({ page }) => {
    // 根因回归（2026-10-04 首页复现）：拖唯一弹性列（demo 的规格）时它被物化为 px，全表
    // 瞬时无 auto 列而 width 判定读引擎静止源仍放开 100%——欠溢出盈余被浏览器按比例摊，
    // 其他列中途漂移、松手填充列上线才弹回。修法（二阶段，替代初版会话钉宽）= 填充列常驻
    // + applyTableLayout 命令式 0/auto：拖弹性列的会话里填充列实时吃余量，表格全程满宽
    const specTh = page.locator(`${DT} thead th`, { hasText: '规格' });
    const box = await specTh.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width - 3;
    const y = box!.y + box!.height / 2;
    const read = () =>
      page.evaluate(() => {
        const root = document.querySelector('#display-local .pt-root');
        const ths = [...root.querySelectorAll('thead th')] as HTMLElement[];
        const cols = [...root.querySelectorAll('colgroup col')] as HTMLElement[];
        const r = (label: string) => {
          const i = ths.findIndex((t) => t.textContent?.trim() === label);
          return {
            def: cols[i].style.width || '(auto)',
            rendered: Math.round(ths[i].getBoundingClientRect().width),
          };
        };
        const fillerTh = root.querySelector('thead th.pt-filler') as HTMLElement | null;
        return {
          name: r('名称'),
          code: r('编码'),
          brand: r('品牌'),
          spec: r('规格'),
          actions: r('操作'),
          fillerColW: (root.querySelector('col.pt-col-filler') as HTMLElement)?.style.width ?? null,
          fillerRendered: fillerTh ? Math.round(fillerTh.getBoundingClientRect().width) : -1,
          tableW: Math.round(root.querySelector('.pt-table').getBoundingClientRect().width),
          wrapW: root.querySelector('.pt-wrap').clientWidth,
        };
      });
    const before = await read();
    expect(before.fillerColW).toBe('0px'); // 弹性列在场：填充列让位
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let dx = -10; dx >= -40; dx -= 10) {
      await page.mouse.move(startX + dx, y);
    }
    // 拖拽中途（不松手）：其他列渲染宽 == 定义宽（无浏览器按比例摊），被拖列精确跟手，
    // 填充列已实时接管余量（auto、宽 > 0）——表格全程满宽无空白
    const mid = await read();
    expect(mid.name).toEqual({ def: '200px', rendered: 200 });
    expect(mid.code).toEqual({ def: '90px', rendered: 90 });
    expect(mid.brand).toEqual({ def: '100px', rendered: 100 });
    expect(mid.actions).toEqual({ def: '120px', rendered: 120 });
    expect(mid.spec.def).not.toBe('(auto)'); // 已物化
    expect(mid.spec.rendered).toBe(Number.parseInt(mid.spec.def)); // 写多少渲染多少
    expect(mid.fillerColW).toBe('auto');
    expect(mid.fillerRendered).toBeGreaterThan(0); // 余量在填充列，不在右缘空白
    expect(Math.abs(mid.tableW - mid.wrapW)).toBeLessThanOrEqual(1); // 满宽
    await page.mouse.up();
    // 松手：规格提交覆盖值 → 全定宽，填充列继续接管——状态与拖拽中一致（零跳变）
    const after = await read();
    expect(after.fillerColW).toBe('auto');
    expect(after.name.rendered).toBe(200);
    expect(after.code.rendered).toBe(90);
    expect(after.actions.rendered).toBe(120);
    expect(Math.abs(after.tableW - after.wrapW)).toBeLessThanOrEqual(1);
  });

  test('面板固定列：固定到左侧 → 列头入固定区，取消固定 → 移除', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const brandRow = page.locator('.col-settings-row[data-key="brand"]');
    await expect(brandRow).toHaveCount(1);

    // 打开品牌行的固定菜单 → 固定在左侧
    await brandRow.locator('.row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '固定在左侧' }).click();
    const brandTh = page.locator(`${DT} thead th`, { hasText: '品牌' });
    await expect(brandTh).toHaveClass(/is-pin-start/);

    // 固定列在面板中仍有真手柄（三分区模型：区内可调序、跨区拖出 = 取消固定；
    // 旧单列表"固定列不可拖"规则已退役，只有 movable:false 的列是墙）
    await expect(brandRow.locator('.drag-handle')).not.toHaveClass(/is-placeholder/);

    // 取消固定 → 移除固定类
    await brandRow.locator('.row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '取消固定' }).click();
    await expect(brandTh).not.toHaveClass(/is-pin-start/);
  });

  test('面板三分区（AG Grid 范式）：拖入固定区即固定、拖回未固定区取消', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    // 三分区头可见且计数正确（声明集：名称左 1 / 未固定 7 / 操作右 1）
    await expect(page.locator('.col-zone-head', { hasText: '固定在左侧' })).toContainText('（1）');
    await expect(page.locator('.col-zone-head', { hasText: '未固定' })).toContainText('（7）');
    await expect(page.locator('.col-zone-head', { hasText: '固定在右侧' })).toContainText('（1）');

    // 拖「品牌」行到「固定在左侧」分区的名称行上 → 品牌列固定左（th 类 + 面板分区归属）。
    // 拖拽带重试轮询：forceFallback 负载下偶发不提交（与 entry 组拖序用例同款策略）
    const brandTh = page.locator(`${DT} thead th`, { hasText: '品牌' });
    const brandPinnedStart = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('#display-local thead th')].some(
          (t) => t.textContent?.includes('品牌') && t.classList.contains('is-pin-start'),
        ),
      );
    for (let attempt = 0; attempt < 3 && !(await brandPinnedStart()); attempt++) {
      await dragPanelRow(page, 'brand', 'name');
      const deadline = Date.now() + 2000;
      while (!(await brandPinnedStart()) && Date.now() < deadline) await page.waitForTimeout(150);
    }
    await expect(brandTh).toHaveClass(/is-pin-start/);
    await expect(
      page.locator('.col-zone-list[data-zone="start"] .col-settings-row[data-key="brand"]'),
    ).toHaveCount(1);
    // 固定列仍有真手柄（区内可调固定顺序、跨区拖出 = 取消固定；旧"固定列不可拖"规则退役）
    await expect(page.locator('.col-settings-row[data-key="brand"] .drag-handle')).not.toHaveClass(/is-placeholder/);
    await expect(page.locator('.col-zone-head', { hasText: '固定在左侧' })).toContainText('（2）');

    // 拖回「未固定」分区的规格行上 → 取消固定（分区归属回中）
    for (let attempt = 0; attempt < 3 && (await brandPinnedStart()); attempt++) {
      await dragPanelRow(page, 'brand', 'spec');
      const deadline = Date.now() + 2000;
      while ((await brandPinnedStart()) && Date.now() < deadline) await page.waitForTimeout(150);
    }
    await expect(brandTh).not.toHaveClass(/is-pin-start/);
    await expect(
      page.locator('.col-zone-list[data-zone="center"] .col-settings-row[data-key="brand"]'),
    ).toHaveCount(1);
  });

  test('面板全选三态：尽藏保一列（引擎防线）、全显恢复；搜索按标题过滤定位列', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const count = page.locator('.col-settings-count');
    await expect(count).toHaveText('9/9'); // demo display 无默认隐藏列
    const dataTh = `${DT} thead th:not(.pt-filler)`;

    // 藏两列 → 部分态（indeterminate）+ 计数 7/9
    await page.locator('.col-settings-row[data-key="brand"] .n-checkbox').click();
    await page.locator('.col-settings-row[data-key="unit"] .n-checkbox').click();
    await expect(count).toHaveText('7/9');
    await expect(page.locator('.col-settings-all .n-checkbox')).toHaveClass(/n-checkbox--indeterminate/);
    await expect(page.locator(dataTh)).toHaveCount(9); // 前导 2 + 数据 7

    // 点全选 → 全显恢复
    await page.locator('.col-settings-all .n-checkbox').click();
    await expect(count).toHaveText('9/9');
    await expect(page.locator(dataTh)).toHaveCount(11); // 前导 2 + 数据 9

    // 再点全选（尽藏）→ 只保显示序首个可见列（固定左的名称），该列 checkbox 禁用（唯一可见守卫）
    await page.locator('.col-settings-all .n-checkbox').click();
    await expect(count).toHaveText('1/9');
    await expect(page.locator(dataTh)).toHaveCount(3); // 前导 2 + 名称
    await expect(page.locator('.col-settings-row[data-key="name"] .n-checkbox')).toHaveClass(/n-checkbox--disabled/);

    // 搜索：按标题过滤（「价」→ 销售价 1 行；「名称」→ 名称 1 行；过滤不清空隐藏语义）
    const search = page.locator('.col-settings-search input');
    await search.fill('价');
    await expect(page.locator('.col-settings-row')).toHaveCount(1);
    await expect(page.locator('.col-settings-row').first()).toHaveAttribute('data-key', 'price');
    await search.fill('名称');
    await expect(page.locator('.col-settings-row')).toHaveCount(1);
    await expect(page.locator('.col-settings-row').first()).toHaveAttribute('data-key', 'name');
  });

  test('面板位置墙（movable:false）：墙列不可拖、跨墙换位被拒（表头序不变）、菜单下移禁用', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    // 状态列是墙（demo 声明 movable:false）：手柄占位不可拖
    const statusRow = page.locator('.col-settings-row[data-key="status"]');
    await expect(statusRow.locator('.drag-handle')).toHaveClass(/is-placeholder/);

    // 销售价行菜单：下移禁用（换位会挤动墙列状态）；上移可用（前一位库存数量可动）。
    // naive 的 disabled 修饰类在 option-body 上（n-dropdown-option-body--disabled）
    await page.locator('.col-settings-row[data-key="price"] .row-menu').click();
    await expect(page.locator('.n-dropdown-option-body--disabled', { hasText: '下移' })).toHaveCount(1);
    await expect(page.locator('.n-dropdown-option-body--disabled', { hasText: '上移' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // 拖「销售价」到状态列之后（跨墙意图）：@move 拖入即拒——松手还原，表头顺序不变
    const before = await page.locator(`${DT} thead th`).allInnerTexts();
    await dragPanelRow(page, 'price', 'status', true);
    await expect(page.locator(`${DT} thead th`)).toHaveText(before);
  });

  test('面板重置含固定态：固定品牌后重置回声明固定集，按钮亮灭覆盖 pin 维度', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const resetBtn = page.locator('.col-settings-head button', { hasText: '重置' });
    await expect(resetBtn).toBeDisabled(); // 声明默认态（isAtDefault 现含 pin 维度）

    // 菜单固定品牌到左侧 → 重置按钮亮
    await page.locator('.col-settings-row[data-key="brand"] .row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '固定在左侧' }).click();
    const brandTh = page.locator(`${DT} thead th`, { hasText: '品牌' });
    await expect(brandTh).toHaveClass(/is-pin-start/);
    await expect(resetBtn).toBeEnabled();

    // 重置 → 固定态回声明集（品牌回中心、名称左/操作右恢复）
    await resetBtn.click();
    await expect(brandTh).not.toHaveClass(/is-pin-start/);
    await expect(page.locator(`${DT} thead th`, { hasText: '名称' })).toHaveClass(/is-pin-start/);
    await expect(page.locator(`${DT} thead th`, { hasText: '操作' })).toHaveClass(/is-pin-end/);
    await expect(resetBtn).toBeDisabled();
  });

  test('面板行序稳定：取消勾选/恢复勾选，行在分区内位置不动（显隐是视角不动结构）', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const idxInCenter = (key: string) =>
      page.evaluate((k) => {
        const zone = document.querySelector('.col-zone-list[data-zone="center"]');
        const rows = [...(zone?.querySelectorAll<HTMLElement>(':scope > .col-settings-row') ?? [])];
        return rows.findIndex((r) => r.dataset.key === k);
      }, key);
    const before = await idxInCenter('brand'); // center = [code, spec, brand, unit, qty, price, status]
    expect(before).toBe(2);

    // 取消勾选 → 列出表，但面板行仍在原 index（旧构造会掉到分区内末尾）
    await page.locator('.col-settings-row[data-key="brand"] .n-checkbox').click();
    await expect(page.locator(`${DT} thead th`, { hasText: '品牌' })).toHaveCount(0);
    expect(await idxInCenter('brand')).toBe(before);

    // 恢复勾选 → 列回表，行位置依旧
    await page.locator('.col-settings-row[data-key="brand"] .n-checkbox').click();
    await expect(page.locator(`${DT} thead th`, { hasText: '品牌' })).toHaveCount(1);
    expect(await idxInCenter('brand')).toBe(before);
  });

  test('面板行菜单「自动调整列宽」：单列按内容收放（与双击手柄同链同钳制）', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    // 品牌 demo 定义宽 100，mock 数据最长「可口可乐」量宽更窄 → 菜单自适应收窄（≥ 最小宽 60）
    expect(await colStyleWidth(page, '品牌')).toBe('100px');
    await page.locator('.col-settings-row[data-key="brand"] .row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '自动调整列宽' }).click();
    await expect
      .poll(async () => Number.parseFloat(await colStyleWidth(page, '品牌')))
      .toBeLessThan(100);
    // 提交为覆盖值落盘（与双击手柄同一条链）
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table-display')))
      .toContain('"brand"');
  });

  test('面板头部「自适应全部列宽」：一次收放全部可见列、slot 列只放不收', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    await page.locator('.col-settings-head-actions button[aria-label="自适应全部列宽"]').click();
    // 品牌（定义 100，内容更窄）收窄；操作列（slot，定义 120，表头量宽更窄）只放不收保持 120
    await expect
      .poll(async () => Number.parseFloat(await colStyleWidth(page, '品牌')))
      .toBeLessThan(100);
    await expect.poll(() => colStyleWidth(page, '操作')).toBe('120px');
    // 多列覆盖值一次落盘
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table-display')))
      .toContain('"brand"');
  });

  test('面板重置含列宽：自适应产生覆盖值后重置回定义宽、宽度落盘清空', async ({ page }) => {
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    const resetBtn = page.locator('.col-settings-head button', { hasText: '重置' });
    await expect(resetBtn).toBeDisabled();
    // 自适应品牌产生覆盖值（宽度维度非默认 → 重置按钮亮）
    await page.locator('.col-settings-row[data-key="brand"] .row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '自动调整列宽' }).click();
    await expect(resetBtn).toBeEnabled();
    // 重置（四维度）→ 品牌回定义宽 100px、宽度覆盖全清
    await resetBtn.click();
    await expect.poll(() => colStyleWidth(page, '品牌')).toBe('100px');
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table-display')))
      .toBe('{}');
    await expect(resetBtn).toBeDisabled();
  });

  test('首启自适应基线（?bl=1）：未定制定宽列按内容定默认宽，slot 列与用户覆盖不受动', async ({ page }) => {
    await page.goto(`${DEMO}?bl=1`);
    await expect(page.locator(`${DT} thead th`)).toHaveCount(12);
    // 品牌按内容收窄（≠ 定义 100）；操作（slot）只放不收保持 120；规格（无宽弹性列）不物化
    await expect
      .poll(async () => Number.parseFloat(await colStyleWidth(page, '品牌')))
      .toBeLessThan(100);
    await expect.poll(() => colStyleWidth(page, '操作')).toBe('120px');
    expect(await colStyleWidth(page, '规格')).toBe('');
    // 基线是内存层：不落宽度盘、不点亮重置按钮（isAtDefault 不受基线影响）
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table-display')))
      .toBe(null);
    await page.locator('#display-local button[aria-label="配置展示列"]').click();
    await expect(page.locator('.col-settings-head button', { hasText: '重置' })).toBeDisabled();
    // 用户意愿优先：对品牌手动自适应（覆盖值落盘）后重置 → 回出厂基线态（与刷新一致；
    // 2026-10-11 修复：重置曾只回定义宽 100px，刷新后基线重算呈现另一种模式）
    await page.locator('.col-settings-row[data-key="brand"] .row-menu').click();
    await page.locator('.n-dropdown-option', { hasText: '自动调整列宽' }).click();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table-display')))
      .toContain('brand');
    await page.locator('.col-settings-head button', { hasText: '重置' }).click();
    await expect
      .poll(async () => Number.parseFloat(await colStyleWidth(page, '品牌')))
      .toBeLessThan(100);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('butler-entry-table-widths:dev-pro-table-display')))
      .toBe('{}');
  });

  test('空态覆盖层（AG Grid overlay 同构）：?empty=1 无占位行、视口居中、不拦指针，表头保留', async ({ page }) => {
    await page.goto(`${DEMO}?empty=1`);
    await expect(page.locator(`${DT} thead th`)).toHaveCount(12);
    // 无占位行（tbody 干净——旧行方案的 tr.hover 反馈随之根除）
    await expect(page.locator(`${DT} tbody tr`)).toHaveCount(0);
    // 覆盖层住在表外（wrap 内、table 的兄弟——AG Grid overlay 不占表格结构）
    const overlay = page.locator('#display-local .pt-root .pt-empty');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('未找到匹配商品，试试用空格分开关键词');
    const geo = await page.evaluate(() => {
      const root = document.querySelector('#display-local .pt-root');
      const wrap = root.querySelector('.pt-wrap');
      const emptyEl = root.querySelector('.pt-empty');
      const cs = getComputedStyle(emptyEl);
      const wr = wrap.getBoundingClientRect();
      const er = emptyEl.getBoundingClientRect();
      return {
        pointerEvents: cs.pointerEvents,
        position: cs.position,
        centerDx: Math.abs(er.left + er.width / 2 - (wr.left + wrap.clientWidth / 2)),
        width: Math.round(er.width),
        clientW: wrap.clientWidth,
        scrollH: wrap.scrollHeight,
        clientH: wrap.clientHeight,
      };
    });
    // pointer-events:none = 空态区域零指针反馈/零遮挡（AG Grid overlay 原样）
    expect(geo.pointerEvents).toBe('none');
    // body 层绝对定位（不在滚动容器内：横/纵向滚动都不带走覆盖层）
    expect(geo.position).toBe('absolute');
    // 相对视口居中（旧占位行按整表宽居中，横向溢出时文案偏出视口）
    expect(geo.centerDx).toBeLessThanOrEqual(1);
    expect(geo.width).toBe(geo.clientW);
    // 覆盖层自身不引入纵向溢出
    expect(geo.scrollH).toBeLessThanOrEqual(geo.clientH + 1);
  });

  test('加载遮罩：开关即时出现/消失', async ({ page }) => {
    await page.getByRole('button', { name: '模拟加载' }).click();
    await expect(page.locator('#display-local .pt-loading')).toBeVisible();
    await page.getByRole('button', { name: '模拟加载' }).click();
    await expect(page.locator('#display-local .pt-loading')).toHaveCount(0);
  });

  test('行双击与列键豁免：双击名称格带列 key，双击操作列（slot）同样带 key', async ({ page }) => {
    // 双击第 1 行名称格（固定列渲染在数据区首位）→ lastDblclick 带 #name
    await page.locator(`${DT} tbody tr`).nth(0).locator('td.pt-cell').nth(0).dblclick();
    await expect(page.locator('#display-local span', { hasText: '双击：' })).toContainText('#name');
    // 双击操作列（固定在尾）→ #actions（消费方按 key 豁免行内编辑列不进详情的样板）。
    // 落点取格内左上空白区（2026-10-08 slot 格默认内衬后内容居中，td 中心正落在
    // 按钮上会被其 @dblclick.stop 截走——落 padding 区证明"格"级双击仍带 key）
    await page
      .locator(`${DT} tbody tr`)
      .nth(0)
      .locator('td.pt-cell')
      .last()
      .dblclick({ position: { x: 6, y: 20 } });
    await expect(page.locator('#display-local span', { hasText: '双击：' })).toContainText('#actions');
  });
});
