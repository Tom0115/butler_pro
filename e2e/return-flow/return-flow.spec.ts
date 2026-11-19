import { test, expect, type Page } from '@playwright/test';
import { masterDataContracts, productContracts, saleReturnContracts, salesContracts } from '@butler/api-contracts';
import { api } from '../helpers/api';

// 退货流程业务契约护栏（2026-10-10）：锁灵活退货模型的端到端不变量（退货单独立于原销售单）。锚点商品/单据
// 自建自清（收尾作废全部单据，库存复原 = 期初恒等式收口），token 每轮唯一防残留串数。
// 断言以 API + 库存数量为准（业务契约层），页面交互已由开发期 GUI 走查覆盖。

// 锚点商品用固定名称/编码（非每轮唯一）：商品被流水引用不可删，若每轮换名会在
// 实时库存/商品列表等基线视图持续制造新行——固定身份 + 复用 + 收尾恢复固定位，
// 跑一次基线刷新后视觉恒定。订单作废后默认视图不可见，不污染单据类基线
const PRODUCT_CODE = 'RA-E2E';
const PRODUCT_NAME = 'e2e 退货流程锚点品';
const token = PRODUCT_NAME; // 检索用例的关键词 = 锚点品名（行级 searchText 命中）
const INITIAL = '100'; // 锚点期初库存（收尾复原到该值）
const UNIT_PRICE = '10';

/** 锚点商品当前库存（product/list 关键词 = token 精确命中锚点品） */
async function stockOf(page: Page): Promise<string> {
  const r = await api(page, productContracts.productList, { page: 1, pageSize: 5, keywords: token });
  expect(r.code).toBe('OK');
  expect(r.data.total).toBe(1);
  return r.data.list[0].qty as string;
}

test.describe.serial('退货流程业务契约', () => {
  let productId: number;
  let saleOrderId: number;
  const returnIds: number[] = [];

  test('c1 锚点准备：建商品 + 库存调整 +100 + 销售单卖出 30', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    // 重试/跨轮幂等：锚点品按固定编码找到即复用（上一轮收尾已把库存复原到期初）
    const existing = await api(page, productContracts.productList, { page: 1, pageSize: 1, keywords: token });
    if (existing.data.total === 0) {
      // 单位列表契约只有 keyword（全量返回、无分页字段——曾被静默剥离，typecheck 揪出）
      const units = await api(page, masterDataContracts.unitList);
      const unitId = units.data.list[0].id;
      const p = await api(page, productContracts.productCreate, {
        code: PRODUCT_CODE,
        name: PRODUCT_NAME,
        unitId,
        salePrice: UNIT_PRICE,
        initialQty: INITIAL,
      });
      expect(p.code).toBe('OK');
      productId = p.data.id;
    } else {
      productId = existing.data.list[0].id;
    }
    // 重试清场：作废上一轮尝试残留的锚点退货单与销售单（keyword=token 经行级检索命中），
    // 库存回到期初 100——c1 从此幂等，重试不继承残局
    const staleReturns = await api(page, saleReturnContracts.saleReturnList, { page: 1, pageSize: 50, keyword: token });
    for (const r of staleReturns.data.list) {
      if (r.status === 'completed') {
        await api(page, saleReturnContracts.saleReturnCancel, { id: r.id, cancelReason: 'e2e 重试清场' });
      }
    }
    const staleSales = await api(page, salesContracts.salesList, { page: 1, pageSize: 50, keyword: token });
    for (const s of staleSales.data.list) {
      if (s.status === 'completed') {
        await api(page, salesContracts.salesCancel, { id: s.id, cancelReason: 'e2e 重试清场' });
      }
    }
    await expect(stockOf(page)).resolves.toBe('100.00');

    const s = await api(page, salesContracts.salesCreate, {
      customerId: null,
      saleDate: new Date().toISOString().slice(0, 10),
      idempotencyKey: crypto.randomUUID(),
      remark: 'e2e 退货流程锚点单（自动清理）',
      discountAmount: '0',
      items: [{ productId, name: null, qty: '30', preDiscountUnitPrice: UNIT_PRICE, finalUnitPrice: UNIT_PRICE, discountRate: '100.00', taxRate: '0.00', remark: null }],
    });
    expect(s.code).toBe('OK');
    saleOrderId = s.data.id;
    await expect(stockOf(page)).resolves.toBe('70.00');
  });

  test('c2 无关联退货退 5：库存回增 + 行备注存档', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    const r = await api(page, saleReturnContracts.saleReturnCreate, {
      salesOrderId: null,
      customerId: null,
      returnDate: new Date().toISOString().slice(0, 10),
      idempotencyKey: crypto.randomUUID(),
      remark: 'e2e 无关联退货锚点',
      confirmOverReturn: false,
      items: [{ productId, name: null, unit: null, spec: null, qty: '5', preDiscountUnitPrice: UNIT_PRICE, finalUnitPrice: UNIT_PRICE, discountRate: '100.00', taxRate: '0.00', remark: '行备注锚点（磨损）' }],
    });
    expect(r.code).toBe('OK');
    returnIds.push(r.data.id);
    const d = await api(page, saleReturnContracts.saleReturnDetail, { id: r.data.id });
    expect(d.data.items[0].remark).toBe('行备注锚点（磨损）'); // 行备注存档（对齐销售明细）
    await expect(stockOf(page)).resolves.toBe('75.00');
  });

  test('c3 超退不阻断：超原售余量直接放行（库存 +40）', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    // 原售 30，已退（关联单）0 → 退 40 超余量；服务端不校验余量、直接放行（前端仅提示）
    const created = await api(page, saleReturnContracts.saleReturnCreate, {
      salesOrderId: saleOrderId,
      customerId: null,
      returnDate: new Date().toISOString().slice(0, 10),
      idempotencyKey: crypto.randomUUID(),
      remark: 'e2e 超退直接放行',
      confirmOverReturn: false,
      items: [{ productId, name: null, unit: null, spec: null, qty: '40', preDiscountUnitPrice: UNIT_PRICE, finalUnitPrice: UNIT_PRICE, taxRate: '0.00' }],
    });
    expect(created.code).toBe('OK');
    returnIds.push(created.data.id);
    await expect(stockOf(page)).resolves.toBe('115.00');
  });

  test('c4 编辑冲正重出：40 → 10 库存逐步吻合 + 乐观锁过期拒', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    const rid = returnIds[1]!;
    const d = await api(page, saleReturnContracts.saleReturnDetail, { id: rid });
    expect(d.data.canEdit).toBe(true);
    // 乐观锁 = version CAS（2026-10-21 上游由 expectedUpdatedAt 秒级串改整数版本）：
    // 版本号单调自增，不再需要「隔 1.5s 让两次格式化可分辨」，提交与过期断言都确定可复现
    const updateBody = {
      id: rid,
      customerId: null,
      returnDate: d.data.returnDate,
      remark: 'e2e 编辑冲正 40→10',
      confirmOverReturn: false, // 兼容字段：服务端不校验余量、不参与判定
      expectedVersion: d.data.version,
      // 计算器结构：unitPrice 提交折后价（10）、折扣率 80 仅存档（服务端金额 = qty × 折后）
      items: [{ productId, name: null, unit: null, spec: null, qty: '10', preDiscountUnitPrice: '12.50', finalUnitPrice: '10', discountRate: '80.00', taxRate: '0.00' }],
    };
    const u = await api(page, saleReturnContracts.saleReturnUpdate, updateBody);
    expect(u.code).toBe('OK');
    expect(u.data.returnAmount).toBe('100.00');
    expect(u.data.items[0].discountRate).toBe('80.00'); // 折扣率存档
    // 库存：115 − 40（冲正）+ 10（重出）= 85
    await expect(stockOf(page)).resolves.toBe('85.00');
    // 原单"本单已退"= 10
    const sd = await api(page, salesContracts.salesDetail, { id: saleOrderId });
    expect(sd.data.returnedQty).toBe('10.00');
    // 乐观锁：旧版本号（update 前取的 version）提交被拒——上面那次成功已让 version+1
    const stale = await api(page, saleReturnContracts.saleReturnUpdate, { ...updateBody, remark: 'e2e 过期版本' });
    expect(stale.code).toBe('ORDER_NOT_EDITABLE');
    await expect(stockOf(page)).resolves.toBe('85.00');
  });

  test('c5 自定义行退货：只退钱不动库存', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    const r = await api(page, saleReturnContracts.saleReturnCreate, {
      salesOrderId: null,
      customerId: null,
      returnDate: new Date().toISOString().slice(0, 10),
      idempotencyKey: crypto.randomUUID(),
      remark: 'e2e 自定义行退货锚点',
      confirmOverReturn: false,
      items: [{ productId: null, name: `${token}自定义退品`, unit: '个', spec: null, qty: '2', preDiscountUnitPrice: '3.5', finalUnitPrice: '3.5', taxRate: '0.00' }],
    });
    expect(r.code).toBe('OK');
    returnIds.push(r.data.id);
    const d = await api(page, saleReturnContracts.saleReturnDetail, { id: r.data.id });
    expect(d.data.returnAmount).toBe('7.00');
    expect(d.data.items[0].productId).toBeNull();
    expect(d.data.items[0].productName).toBe(`${token}自定义退品`);
    await expect(stockOf(page)).resolves.toBe('85.00'); // 库存纹丝不动
  });

  test('c6 退货全文检索：商品词命中全部锚点单 + 多词 AND + 零命中', async ({ page }) => {
    await page.goto('/sale/return-list');
    await page.waitForLoadState('networkidle');
    // hideCancelled：历史轮次作废的锚点单不计入——只数本轮 3 张 completed，跨轮确定性
    // 商品词（行级 searchText）：c2/c3 的标准行 + c5 自定义行名内嵌 token → 3 张全中
    const hit = await api(page, saleReturnContracts.saleReturnList, { page: 1, pageSize: 20, keyword: token, hideCancelled: true });
    expect(hit.data.total).toBe(3);
    // 多词 AND：商品词 × 退货单号词（取锚点单之一）同单。注意分词把 `-` 当词边界
    // （normalize 去符号替换为空格），单号词实为 th20261013 + 0001 两词；序号词是
    // 子串匹配且原销售单号参与单头命中——锚点原单恰为当日 XS-0001 时会合法串中
    // 关联该原单的退货单（日期相关，非回归）。断言用集合成员：单号词必中本单、
    // 必不串到序号不同的无关联退货单
    const first = await api(page, saleReturnContracts.saleReturnDetail, { id: returnIds[0] });
    const third = await api(page, saleReturnContracts.saleReturnDetail, { id: returnIds[2] });
    const two = await api(page, saleReturnContracts.saleReturnList, {
      page: 1,
      pageSize: 20,
      keyword: `${token} ${first.data.returnNo.toLowerCase()}`,
      hideCancelled: true,
    });
    const nos = two.data.list.map((r: { returnNo: string }) => r.returnNo);
    expect(nos).toContain(first.data.returnNo);
    expect(nos).not.toContain(third.data.returnNo);
    // 零命中
    const zero = await api(page, saleReturnContracts.saleReturnList, { page: 1, pageSize: 20, keyword: 'zzz不存在q9', hideCancelled: true });
    expect(zero.data.total).toBe(0);
  });

  test('c7 独立退货：原单挂有效退货单也可作废（库存 +30）', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    // 退货单是独立业务单据，原销售单作废不再被有效退货单拦截；作废销售单只回滚本单 30
    const canceled = await api(page, salesContracts.salesCancel, { id: saleOrderId, cancelReason: 'e2e 独立退货' });
    expect(canceled.code).toBe('OK');
    await expect(stockOf(page)).resolves.toBe('115.00'); // 85 + 30
  });

  test('c8 收尾：作废全部锚点单，库存复原 = 期初（恒等式收口）', async ({ page }) => {
    await page.goto('/sale/list');
    await page.waitForLoadState('networkidle');
    // c7 已作废原销售单（+30）；这里只作废退货单，冲减 5（c2）+ 10（c3，c4 已改成 10）
    for (const id of returnIds) {
      const r = await api(page, saleReturnContracts.saleReturnCancel, { id, cancelReason: 'e2e 退货流程锚点清理' });
      expect(r.code).toBe('OK');
    }
    // 115 − 15 = 100；自定义行（c5）作废不动库存
    await expect(stockOf(page)).resolves.toBe('100.00');
  });
});
