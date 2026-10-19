import { expect, type Page } from '@playwright/test';

// 视觉基线固件（B1-pre，2026-10-19）：把视觉族从「依赖库里恰好有数据」改造成「自给自足」。
// 与行为族（return-flow / sale-search）的差别：行为族锚点自建自清，视觉基线需要一份**持久**数据集
// （基线拍的就是它的像素），故本固件只确保存在、不清理——隔离靠统一前缀「视觉基线」+ 固定业务日期。
// 幂等：每个实体先按固定标识查库，存在即复用，任何一轮重跑都不新增行（不新增行 = 单号/时间戳不漂）。
// 与冻结时钟（FIXED_NOW）配套：业务日期钉在冻结月内，故「本月／今日」默认窗恒能看见固件。
//
// 库重置后：跑一次本固件 + 重采一次基线即可（重置必然改变单号/服务端时间戳，这是固有的，
// 不试图抹平；抹平它需要绕过库存服务直写库，违反铁律 7，不做）。

/** 冻结的「今天」：浏览器端 Date 被钉死在此，日期窗与快捷项默认值不再随真实日期漂移。
 *  取**过去**的固定月（2026-01）而非「定格今天」——真实时间的任何业务动作（2026-10 起）
 *  都落在冻结窗之外，基线不会被日常开发/试用的数据污染；定格在今天则每天都会漂一个日期位 */
export const FIXED_NOW = new Date('2026-01-15T10:00:00+08:00');

/** 固件业务日期（全部落在冻结月内，且 ≤ 冻结日） */
export const FIXED = {
  monthStart: '2026-01-01',
  purchase: '2026-01-05',
  sale1: '2026-01-06',
  sale2: '2026-01-12',
  saleReturn: '2026-01-13',
  payment: '2026-01-14',
  sale3: '2026-01-15',
} as const;

/** 固件标识：统一前缀便于识别、清理与检索 */
export const FIXTURE = {
  catParent: '视觉基线分类',
  catChild: '视觉基线子类',
  brand: '视觉基线品牌',
  supplier: '视觉基线供应商',
  customerA: '视觉基线客户甲',
  customerB: '视觉基线客户乙',
  user: { username: 'vf-baseline', name: '视觉基线用户' },
  remark: '视觉基线固件',
  /** 商品：甲=正常 / 乙=正常 / 丙=低于下限（红）/ 丁=停用 */
  products: [
    { code: 'VF-0001', name: '视觉基线商品甲', spec: '500ml', salePrice: '12.50', purchasePrice: '8.00', initialQty: '120', minStock: '20', maxStock: '500', status: 'enabled' },
    { code: 'VF-0002', name: '视觉基线商品乙', spec: '1kg', salePrice: '38.00', purchasePrice: '25.00', initialQty: '60', minStock: '10', maxStock: '100', status: 'enabled' },
    { code: 'VF-0003', name: '视觉基线商品丙', spec: '盒', salePrice: '5.00', purchasePrice: '3.00', initialQty: '6', minStock: '20', maxStock: null, status: 'enabled' },
    { code: 'VF-0004', name: '视觉基线商品丁', spec: null, salePrice: '99.00', purchasePrice: '60.00', initialQty: null, minStock: null, maxStock: null, status: 'disabled' },
  ],
} as const;

/** 固件落盘产物：spec 拼详情页路由要用到的 id（gitignore；id 本身不进像素，故与基线无关） */
export interface VisualFixtureIds {
  /** 客户甲：对账单页 ?customerId= 用 */
  customerA: number;
  /** 固件盘点单：盘点详情页 :id 用 */
  stocktake: number;
  /** 固件用户：/system/user 未立基线（见 visual.spec.ts 说明），留 id 供手动核验页面 */
  userId: number;
}

/** 冻结时钟：与动画冻结同为「把非确定性钉成确定态」，须在 page.goto 之前调用 */
export async function freezeClock(page: Page): Promise<void> {
  await page.clock.setFixedTime(FIXED_NOW);
}

/** 页内带登录态调 API（token 在 localStorage，storageState 已恢复）——同 return-flow 手法 */
export async function api(
  page: Page,
  path: string,
  body: unknown,
): Promise<{ code: string; data: any; message?: string }> {
  return page.evaluate(
    async ({ p, b }) => {
      const auth = JSON.parse(localStorage.getItem('butler-auth') || '{}');
      const res = await fetch(`/api${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify(b),
      });
      return res.json();
    },
    { p: path, b: body },
  );
}

/** 断言成功并返回 data（失败时把 code/message 带进断言消息，避免「code 不匹配」式哑失败） */
async function ok<T = any>(p: Promise<{ code: string; data: T; message?: string }>): Promise<T> {
  const r = await p;
  expect(r.code, `API 失败：${r.message ?? ''}`).toBe('OK');
  return r.data;
}

/** 按关键词找一条，找不到返回 null（幂等判定的统一入口） */
async function findOne(page: Page, path: string, query: Record<string, unknown>, pick: (row: any) => boolean) {
  const data = await ok(api(page, path, { page: 1, pageSize: 50, ...query }));
  const rows: any[] = data.list ?? [];
  return rows.find(pick) ?? null;
}

/**
 * 确保视觉基线固件存在（幂等）。返回 id 集合供 spec 拼路由。
 * 全程走应用自身 API —— 库存唯一入口（铁律 7）不被绕过。
 */
export async function ensureVisualFixtures(page: Page): Promise<VisualFixtureIds> {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // 单位：seed 已提供 14 个，取首个
  const units = await ok(api(page, '/product/unit/list', { page: 1, pageSize: 1 }));
  const unitId: number = units.list[0].id;

  // 分类：一级 + 子级
  let tree = await ok(api(page, '/product/category/tree', {}));
  let catParent = (tree.list ?? tree).find?.((n: any) => n.name === FIXTURE.catParent);
  if (!catParent) {
    catParent = await ok(api(page, '/product/category/create', { name: FIXTURE.catParent, parentId: null }));
  }
  tree = await ok(api(page, '/product/category/tree', {}));
  const flat = (nodes: any[]): any[] => nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);
  let catChild = flat(tree.list ?? tree).find((n) => n.name === FIXTURE.catChild);
  if (!catChild) {
    catChild = await ok(api(page, '/product/category/create', { name: FIXTURE.catChild, parentId: catParent.id }));
  }

  // 品牌
  let brand = await findOne(page, '/product/brand/list', {}, (r) => r.name === FIXTURE.brand);
  if (!brand) brand = await ok(api(page, '/product/brand/create', { name: FIXTURE.brand }));

  // 商品（编码检索：product/list 的 keywords 覆盖名称/编码/规格/品牌/别名）
  const productIds: Record<string, number> = {};
  for (const p of FIXTURE.products) {
    const existing = await findOne(page, '/product/list', { keywords: p.code }, (r) => r.code === p.code);
    if (existing) {
      productIds[p.code] = existing.id;
      continue;
    }
    const created = await ok(
      api(page, '/product/create', {
        code: p.code,
        name: p.name,
        categoryId: catChild.id,
        brandId: brand.id,
        spec: p.spec,
        unitId,
        salePrice: p.salePrice,
        purchasePrice: p.purchasePrice,
        minStock: p.minStock,
        maxStock: p.maxStock,
        status: p.status,
        remark: FIXTURE.remark,
        ...(p.initialQty ? { initialQty: p.initialQty } : {}),
      }),
    );
    productIds[p.code] = created.id;
  }

  // 客户
  const customerIds: Record<string, number> = {};
  for (const name of [FIXTURE.customerA, FIXTURE.customerB]) {
    const existing = await findOne(page, '/partner/customer/list', { keyword: name }, (r) => r.name === name);
    const created =
      existing ??
      (await ok(
        api(page, '/partner/customer/create', {
          name,
          contact: '张三',
          phone: '13800000000',
          address: '视觉基线路 1 号',
          remark: FIXTURE.remark,
        }),
      ));
    customerIds[name] = created.id;
  }
  const customerA = customerIds[FIXTURE.customerA];
  const customerB = customerIds[FIXTURE.customerB];

  // 期初欠款（客户甲）
  const openings = await ok(api(page, '/fund/opening/list', { customerId: customerA }));
  if ((openings.list ?? []).length === 0) {
    await ok(
      api(page, '/fund/opening/create', { customerId: customerA, amount: '200.00', debtDate: FIXED.monthStart, remark: FIXTURE.remark }),
    );
  }

  // 进货单（供应商名可检索）
  const purchase = await findOne(page, '/purchase/list', { keyword: FIXTURE.supplier }, (r) => r.supplierName === FIXTURE.supplier);
  if (!purchase) {
    await ok(
      api(page, '/purchase/create', {
        supplierName: FIXTURE.supplier,
        purchaseDate: FIXED.purchase,
        remark: FIXTURE.remark,
        items: [
          { productId: productIds['VF-0001'], qty: '100', unitPrice: '8.00' },
          { productId: productIds['VF-0002'], qty: '50', unitPrice: '25.00' },
        ],
      }),
    );
  }

  // 销售单 ×3（关键词 VF-0001 覆盖首单，用于幂等判定）
  const sales = await ok(api(page, '/sale/list', { page: 1, pageSize: 50, keyword: 'VF-0001' }));
  const saleIds: number[] = (sales.list ?? []).map((r: any) => r.id);
  if (saleIds.length === 0) {
    const s1 = await ok(
      api(page, '/sale/create', {
        customerId: customerA,
        saleDate: FIXED.sale1,
        remark: FIXTURE.remark,
        discountAmount: '0',
        items: [
          { productId: productIds['VF-0001'], name: null, qty: '10', unitPrice: '12.50', discountRate: 100, taxRate: 0, remark: null },
          { productId: productIds['VF-0003'], name: null, qty: '4', unitPrice: '5.00', discountRate: 100, taxRate: 0, remark: null },
        ],
      }),
    );
    saleIds.push(s1.id);
    const s2 = await ok(
      api(page, '/sale/create', {
        customerId: null,
        saleDate: FIXED.sale2,
        remark: FIXTURE.remark,
        discountAmount: '1.00',
        items: [{ productId: productIds['VF-0002'], name: null, qty: '3', unitPrice: '38.00', discountRate: 100, taxRate: 0, remark: null }],
      }),
    );
    saleIds.push(s2.id);
    const s3 = await ok(
      api(page, '/sale/create', {
        customerId: customerB,
        saleDate: FIXED.sale3,
        remark: FIXTURE.remark,
        discountAmount: '0',
        items: [
          { productId: productIds['VF-0001'], name: null, qty: '5', unitPrice: '12.50', discountRate: 100, taxRate: 0, remark: null },
          { productId: productIds['VF-0002'], name: null, qty: '2', unitPrice: '38.00', discountRate: 100, taxRate: 0, remark: null },
        ],
      }),
    );
    saleIds.push(s3.id);
  }

  // 退货单（挂首张销售单）
  const returns = await ok(api(page, '/sale/return/list', { page: 1, pageSize: 50, keyword: 'VF-0001' }));
  let saleReturnId: number | undefined = (returns.list ?? [])[0]?.id;
  if (!saleReturnId) {
    const r = await ok(
      api(page, '/sale/return/create', {
        salesOrderId: saleIds[0],
        customerId: customerA,
        returnDate: FIXED.saleReturn,
        remark: FIXTURE.remark,
        confirmOverReturn: false,
        settlement: 'cash',
        items: [
          { productId: productIds['VF-0001'], name: null, qty: '2', unitPrice: '12.50', discountRate: 100, unit: null, spec: null, taxRate: 0, remark: null },
        ],
      }),
    );
    saleReturnId = r.id;
  }

  // 收款单（客户甲）
  const payments = await findOne(page, '/fund/payment/list', { keyword: FIXTURE.customerA }, (r) => r.customerName === FIXTURE.customerA);
  if (!payments) {
    await ok(
      api(page, '/fund/payment/create', {
        customerId: customerA,
        amount: '50.00',
        writeOffAmount: null,
        paymentDate: FIXED.payment,
        method: '现金',
        remark: FIXTURE.remark,
      }),
    );
  }

  // 库存调整（报损：甲 −3）
  const adjustRecords = await ok(api(page, '/inventory/records/list', { page: 1, pageSize: 50, keyword: 'VF-0001', bizType: 'adjust' }));
  if ((adjustRecords.list ?? []).length === 0) {
    await ok(
      api(page, '/inventory/adjust/create', {
        productId: productIds['VF-0001'],
        changeQty: '-3',
        reason: '破损',
        remark: FIXTURE.remark,
      }),
    );
  }

  // 盘点单：生成（全部启用商品）→ 录入实盘（甲盘亏 2）→ 确认
  let stocktakeId: number | undefined;
  const stocktakes = await ok(api(page, '/inventory/stocktake/list', { page: 1, pageSize: 50 }));
  const found = (stocktakes.list ?? []).find((r: any) => r.remark === FIXTURE.remark);
  if (found) {
    stocktakeId = found.id;
  } else {
    const created = await ok(api(page, '/inventory/stocktake/create', { scope: 'all', remark: FIXTURE.remark }));
    const detail = await ok(api(page, '/inventory/stocktake/detail', { id: created.id }));
    const items = (detail.items ?? []).map((it: any) => ({
      itemId: it.id,
      actualQty: it.productCode === 'VF-0001' ? String(Number(it.bookQty) - 2) : String(it.bookQty),
    }));
    await ok(api(page, '/inventory/stocktake/save-actual', { id: created.id, items }));
    await ok(api(page, '/inventory/stocktake/confirm', { id: created.id }));
    stocktakeId = created.id;
  }

  // 系统用户（让用户列表非空且有两行）
  let userId: number;
  const existingUser = await findOne(page, '/system/user/list', {}, (r) => r.username === FIXTURE.user.username);
  if (existingUser) {
    userId = existingUser.id;
  } else {
    const roles = await ok(api(page, '/system/user/role-options', {}));
    const roleId: number = roles.list[0].id;
    const created = await ok(
      api(page, '/system/user/create', {
        username: FIXTURE.user.username,
        name: FIXTURE.user.name,
        password: '123456',
        roleId,
        remark: FIXTURE.remark,
      }),
    );
    userId = created.id;
  }

  return {
    customerA,
    stocktake: stocktakeId,
    userId,
  };
}
