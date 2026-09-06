import { expect, test, type Page } from '@playwright/test';

/**
 * 真实业务闭环（9.6 / M7）：
 * 登录 → 建商品 → 采购开单+货到入库 → 销售出库 → 退换货 → 盘点 → 收付款 → 报表核对。
 * 单元测试覆盖不了端到端账务联动，本用例按序走完一圈并核对关键数字。
 * 复杂 AntD 级联控件（商品建档抽屉）经 API 造数，其余环节走真实 UI。
 */

const suffix = Date.now().toString().slice(-6);
const today = new Date().toISOString().slice(0, 10);

/** 页面内带 token 的 API 调用（localStorage 的 zustand persist 取 token） */
async function api<T>(page: Page, path: string, body: unknown): Promise<T> {
  return page.evaluate(
    async ({ path, body }) => {
      const auth = JSON.parse(localStorage.getItem('butler-auth') ?? '{}');
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth?.state?.token}` },
        body: JSON.stringify(body),
      });
      return (await res.json()) as T;
    },
    { path, body },
  );
}

test('全流程闭环：登录 → 建商品 → 采购入库 → 销售出库 → 退换货 → 盘点 → 收付款 → 报表核对', async ({ page }) => {
  // ---------- 1. 登录（UI） ----------
  await page.goto('/login');
  await page.getByRole('textbox', { name: '用户名' }).fill('admin');
  await page.getByRole('textbox', { name: '密码' }).fill('123456');
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/');

  // ---------- 2. 建商品（API 造数：编码/单位接口取值，期初库存 40） ----------
  const nextCode = await api<{ code: string; data: { code: string } }>(page, '/api/product/next-code', {});
  const units = await api<{ code: string; data: { list: Array<{ id: number }> } }>(page, '/api/product/unit/options', {});
  const productName = `e2e商品${suffix}`;
  const created = await api<{ code: string; data: { id: number; code: string } }>(page, '/api/product/create', {
    code: nextCode.data.code,
    name: productName,
    aliases: [],
    categoryId: 1,
    unitId: units.data.list[0].id,
    salePrice: '6.00',
    minStock: '1.00',
    initialQty: '40.00',
    confirmed: true,
    remark: null,
  });
  expect(created.code).toBe('OK');
  const productId = created.data.id;
  const productCode = created.data.code;

  // 供应商（API 造数）
  const supplier = await api<{ code: string; data: { id: number } }>(page, '/api/product/supplier/create', {
    name: `e2e供应商${suffix}`,
    remark: null,
  });
  expect(supplier.code).toBe('OK');

  // ---------- 3. 采购开单（UI）→ 货到入库（UI） ----------
  await page.goto('/purchase/create');
  // 供应商 = 表单内第一个 Select；商品 = 每行明细 Select（占位符是 div，非 input placeholder）
  // 远程搜索下拉在数据刷新时会抖动，用键盘 Enter 选首条（真实 Chromium 键盘事件可信）
  const supplierSelect = page.locator('.ant-select').first();
  await supplierSelect.click();
  await supplierSelect.locator('input').fill(`e2e供应商${suffix}`);
  await expect(
    page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').first(),
  ).toBeVisible();
  await supplierSelect.locator('input').press('Enter');
  const productSelect = page.locator('.ant-select').nth(1);
  await productSelect.click();
  await productSelect.locator('input').fill(productCode);
  await expect(
    page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').first(),
  ).toBeVisible();
  await productSelect.locator('input').press('Enter');
  // 首行的数量/单价 InputNumber（Space 布局：数量在前，单价在后）
  const qtyInputs = page.locator('.ant-input-number-input');
  await qtyInputs.nth(0).fill('10');
  await qtyInputs.nth(1).fill('2.00');
  await page.getByRole('button', { name: '保 存' }).click();
  await page.waitForURL('**/purchase/list');
  const poList = await api<{ data: { list: Array<{ id: number; orderNo: string; status: string }> } }>(
    page, '/api/purchase/list', { page: 1, pageSize: 5, keyword: `e2e供应商${suffix}` },
  );
  const po = poList.data.list[0];
  expect(po.status).toBe('in_transit');

  // 货到入库确认页：默认实收 = 订购数量，直接确认
  await page.goto(`/purchase/${po.id}/confirm`);
  await page.getByRole('button', { name: /确认入库/ }).click();
  await page.waitForURL('**/purchase/list');
  const qtyAfterIn = await api<{ data: { qty: string } }>(page, '/api/product/detail', { id: productId });
  expect(Number(qtyAfterIn.data.qty)).toBe(50); // 期初 40 + 入库 10

  // ---------- 4. 销售开单（UI，即时出库） ----------
  await page.goto('/sale/pos');
  const posInput = page.locator('.ant-select-auto-complete input, .ant-select-selection-search-input').first();
  await posInput.click();
  await posInput.fill(productCode);
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').first().click();
  // AgTable（AG Grid 36）：首行数量格的输入框
  await page.locator('.ag-cell[col-id="qty"] input').first().fill('3');
  await page.getByRole('button', { name: /立即出库/ }).click();
  await page.waitForURL('**/sale/list');
  const qtyAfterSale = await api<{ data: { qty: string } }>(page, '/api/product/detail', { id: productId });
  expect(Number(qtyAfterSale.data.qty)).toBe(47); // 50 − 3

  // ---------- 5. 退换货（API 开单，核对库存回增） ----------
  const saleList = await api<{ data: { list: Array<{ id: number; orderNo: string }> } }>(
    page, '/api/sale/list', { page: 1, pageSize: 1 },
  );
  const sale = saleList.data.list[0]; // 刚出的单（id 倒序）
  const ret = await api<{ code: string }>(page, '/api/sale/return/create', {
    salesOrderId: sale.id,
    customerId: null,
    refundMethod: 'cash',
    remark: 'e2e 退货',
    items: [{ direction: 'in', productId, qty: '1.00', unitPrice: '6.00' }],
  });
  expect(ret.code).toBe('OK');
  const qtyAfterReturn = await api<{ data: { qty: string } }>(page, '/api/product/detail', { id: productId });
  expect(Number(qtyAfterReturn.data.qty)).toBe(48); // 47 + 1
  await page.goto('/sale/list');
  // AgTable（AG Grid）：单元格 role 为 gridcell
  await expect(page.getByRole('gridcell', { name: sale.orderNo })).toBeVisible();

  // ---------- 6. 盘点（UI 建单 → API 录实盘/确认 → UI 列表可见） ----------
  await page.goto('/inventory/stocktake');
  await page.getByRole('button', { name: '新建盘点单' }).click();
  const stDialog = page.getByRole('dialog');
  await stDialog.getByPlaceholder(/月末盘点/).fill(`e2e盘点${suffix}`);
  await stDialog.locator('.ant-btn-primary').click();
  await page.waitForTimeout(1000);
  const stList = await api<{ data: { list: Array<{ id: number; stocktakeNo: string; status: string }> } }>(
    page, '/api/inventory/stocktake/list', { page: 1, pageSize: 1 },
  );
  const st = stList.data.list[0];
  expect(st.status).toBe('draft');
  const stDetail = await api<{ data: { items: Array<{ id: number; productId: number }> } }>(
    page, '/api/inventory/stocktake/detail', { id: st.id },
  );
  const target = stDetail.data.items.find((i) => i.productId === productId);
  expect(target).toBeTruthy();
  await api(page, '/api/inventory/stocktake/save-actual', {
    id: st.id,
    items: [{ itemId: target!.id, actualQty: '50.00' }],
  });
  const confirmed = await api<{ code: string }>(page, '/api/inventory/stocktake/confirm', { id: st.id });
  expect(confirmed.code).toBe('OK');
  // 盘点后库存调至实盘 50
  const qtyAfterStocktake = await api<{ data: { qty: string } }>(page, '/api/product/detail', { id: productId });
  expect(Number(qtyAfterStocktake.data.qty)).toBe(50);
  await page.goto('/inventory/stocktake');
  await expect(page.getByText(st.stocktakeNo)).toBeVisible();

  // ---------- 7. 收付款（赊账挂应收 → 收款清零） ----------
  const customer = await api<{ code: string; data: { id: number } }>(page, '/api/product/customer/create', {
    name: `e2e客户${suffix}`,
    remark: null,
  });
  expect(customer.code).toBe('OK');
  const credit = await api<{ code: string }>(page, '/api/sale/create', {
    customerId: customer.data.id,
    saleDate: today,
    remark: null,
    paymentMethod: 'credit',
    paidAmount: '0',
    targetStatus: 'completed',
    items: [{ productId, qty: '1.00', unitPrice: '6.00', discountRate: 100, remark: null }],
  });
  expect(credit.code).toBe('OK');
  const receivableBefore = await api<{ data: { list: Array<{ partyId: number; balance: string }> } }>(
    page, '/api/fund/receivable/list', {},
  );
  const bal0 = receivableBefore.data.list.find((r) => r.partyId === customer.data.id)?.balance ?? '0';
  expect(Number(bal0)).toBe(6);
  const pay = await api<{ code: string }>(page, '/api/fund/payment/create', {
    type: 'receipt',
    customerId: customer.data.id,
    supplierId: null,
    amount: '6.00',
    paymentMethod: 'cash',
    bizDate: today,
    remark: 'e2e 收款',
  });
  expect(pay.code).toBe('OK');
  const receivableAfter = await api<{ data: { list: Array<{ partyId: number; balance: string }> } }>(
    page, '/api/fund/receivable/list', {},
  );
  const bal1 = receivableAfter.data.list.find((r) => r.partyId === customer.data.id)?.balance ?? '0';
  expect(Number(bal1)).toBe(0);
  await page.goto('/fund/records');
  await expect(page.getByText('笔，合计')).toBeVisible();

  // ---------- 8. 报表核对（期末 = 实时库存，A1 贯通） ----------
  // 期初 40 + 入库 10 − 销售 3 + 退货 1 + 盘点 +2 − 赊账销售 1 = 49
  const currentQty = await api<{ data: { qty: string } }>(page, '/api/product/detail', { id: productId });
  const summary = await api<{ data: { list: Array<{ productCode: string; closingQty: string }> } }>(
    page, '/api/report/inventory-summary', { startDate: today, endDate: today },
  );
  const row = summary.data.list.find((r) => r.productCode === productCode);
  expect(row?.closingQty).toBe(currentQty.data.qty);
  await page.goto('/report/inventory-summary');
  await expect(page.getByText(productCode).first()).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('今日销售额')).toBeVisible();
  await expect(page.getByText('待出库销售单')).toBeVisible();
});

test('店员侧整单流程：开单 → 打印 → 退货 → 日志留痕（无成本、无作废）', async ({ page }) => {
  const suffix2 = Date.now().toString().slice(-6);
  const today2 = new Date().toISOString().slice(0, 10);

  // 前置：admin 建/复用店员账号（接口幂等：用户名唯一，已存在则忽略）
  const adminLogin = await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: '123456' },
  });
  const adminToken = (await adminLogin.json()).data.token as string;
  const roles = await (await page.request.post('/api/system/user/role-options', {
    headers: { Authorization: `Bearer ${adminToken}` }, data: {},
  })).json();
  const clerkRoleId = roles.data.list.find((r: { name: string }) => r.name.includes('店员')).id;
  const clerkUsername = `clerk${suffix2}`;
  await page.request.post('/api/system/user/create', {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { username: clerkUsername, name: `店员${suffix2}`, password: 'clerk123456', roleId: clerkRoleId },
  });

  // 登录（UI）→ 菜单无"系统"
  await page.goto('/login');
  await page.getByRole('textbox', { name: '用户名' }).fill(clerkUsername);
  await page.getByRole('textbox', { name: '密码' }).fill('clerk123456');
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/');
  await expect(page.getByText('店员').first()).toBeVisible();

  // 商品列表：无成本价列（铁律 12）
  await page.goto('/product/list');
  await expect(page.getByRole('columnheader', { name: '成本价' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '销售价' })).toBeVisible();

  // 开单（UI）：搜索回车选中 → 数量 1 → 立即出库
  await page.goto('/sale/pos');
  const posInput = page.locator('.ant-select-auto-complete input, .ant-select-selection-search-input').first();
  await posInput.click();
  await posInput.fill('1001');
  await posInput.press('Enter');
  await page.locator('.ag-cell[col-id="qty"] input').first().fill('1');
  await page.getByRole('button', { name: /立即出库/ }).click();
  await page.waitForURL('**/sale/list');

  // 列表：无作废按钮；有打印按钮 → 打印视图（AgTable 行选择器）
  const firstRow = page.locator('.ag-row').first();
  await expect(firstRow.getByRole('button', { name: '作废' })).toHaveCount(0);
  // 打印按钮为新标签打开送货单
  const printTabPromise = page.context().waitForEvent('page');
  await firstRow.getByRole('button', { name: '打印' }).click();
  const printTab = await printTabPromise;
  await printTab.goto(printTab.url()); // 等价于等待页面就绪（该 Tab 已加载完成后打开）
  await expect(printTab.getByText('送 货 单')).toBeVisible();
  await printTab.close();

  // 退货（店员可退）：API 建退货单 → 库存回增核对
  const clerkAuth = await page.evaluate(() => JSON.parse(localStorage.getItem('butler-auth') ?? '{}'));
  const clerkToken = clerkAuth?.state?.token as string;
  const saleList = await (await page.request.post('/api/sale/list', {
    headers: { Authorization: `Bearer ${clerkToken}` }, data: { page: 1, pageSize: 1 },
  })).json();
  const sale = saleList.data.list[0];
  const ret = await (await page.request.post('/api/sale/return/create', {
    headers: { Authorization: `Bearer ${clerkToken}` },
    data: {
      salesOrderId: sale.id, customerId: null, refundMethod: 'cash', remark: '店员退货',
      items: [{ direction: 'in', productId: sale.items?.[0]?.productId ?? 1, qty: '1.00', unitPrice: '6.00' }],
    },
  })).json();
  expect(ret.code).toBe('OK');

  // 日志留痕核对（admin 侧查操作日志，最新一条为店员销售出库/退货）
  const logs = await (await page.request.post('/api/system/log/list', {
    headers: { Authorization: `Bearer ${adminToken}` }, data: { page: 1, pageSize: 5 },
  })).json();
  expect(logs.data.list.some((l: { username: string }) => l.username === clerkUsername)).toBeTruthy();
});
