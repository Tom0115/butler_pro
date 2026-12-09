import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOMER_STATUS,
  ERR,
  PRODUCT_STATUS,
  SALE_DOC_STATUS,
  SETTLEMENT,
} from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  extractSaleItemProductIds,
  loadSaleItems,
  loadSaleReturnItems,
  lockAndLoadSaleProducts,
  lockSaleCustomerIfNeeded,
  lockSaleOrderForWrite,
  lockSaleProducts,
  lockSaleReturnOrderForWrite,
  type SaleLockTx,
} from './sale-lock.js';

type CapturedQuery = { text: string; values: unknown[] };

function stubTx(rows: unknown[] = []) {
  const calls: CapturedQuery[] = [];
  const tx: SaleLockTx = {
    $queryRaw: ((strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join('?'), values });
      return Promise.resolve(rows);
    }) as SaleLockTx['$queryRaw'],
  };
  return { tx, calls };
}

function joinedValues(call: CapturedQuery): unknown[] {
  const arg = call.values[0] as { values?: unknown[] };
  return Array.isArray(arg?.values) ? arg.values : [];
}

describe('lockSaleOrderForWrite（销售单头 FOR UPDATE 写锁与边界规范化）', () => {
  const validRow = {
    id: 12n,
    orderNo: 'XS202612080001',
    status: SALE_DOC_STATUS.COMPLETED,
    version: 3,
    customerId: 7n,
    settlement: SETTLEMENT.CREDIT,
    totalAmount: '100.5',
    discountAmount: '0',
    saleDate: '2026-12-08',
    remark: '老客户',
  };

  it('显式列投影 + to_char 日期 + FOR UPDATE + bigint 参数绑定，并规范化两位金额', async () => {
    const { tx, calls } = stubTx([validRow]);
    const doc = await lockSaleOrderForWrite(tx, 12n);
    assert.equal(calls.length, 1);
    const [q] = calls;
    assert.ok(q.text.includes('FROM sales_orders'));
    assert.ok(q.text.includes('FOR UPDATE'));
    assert.ok(q.text.includes("to_char(sale_date, 'YYYY-MM-DD')"));
    assert.ok(!q.text.includes('*'));
    assert.deepEqual(q.values, [12n]);
    assert.deepEqual(doc, {
      id: 12n,
      orderNo: 'XS202612080001',
      status: SALE_DOC_STATUS.COMPLETED,
      version: 3,
      customerId: 7n,
      settlement: SETTLEMENT.CREDIT,
      totalAmount: '100.50',
      discountAmount: '0.00',
      saleDate: '2026-12-08',
      remark: '老客户',
    });
  });

  it('查无此单：抛 SALE.ORDER_NOT_FOUND', async () => {
    const { tx } = stubTx([]);
    await assert.rejects(
      () => lockSaleOrderForWrite(tx, 999n),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.SALE.ORDER_NOT_FOUND &&
        err.bizMessage === '销售单不存在或已被删除',
    );
  });

  it('非法状态 / 非法结算 / 畸形日期 / 缺失金额：立即抛 SYSTEM.DATA_CONFLICT', async () => {
    const badCases: Array<Record<string, unknown>> = [
      { status: 'draft' },
      { settlement: 'wire' },
      { saleDate: '2026-02-31' },
      { totalAmount: undefined },
      { discountAmount: 'not-a-number' },
    ];
    for (const patch of badCases) {
      const { tx } = stubTx([{ ...validRow, ...patch }]);
      await assert.rejects(
        () => lockSaleOrderForWrite(tx, 12n),
        (err: unknown) => err instanceof BizException && err.bizCode === ERR.SYSTEM.DATA_CONFLICT,
      );
    }
  });
});

describe('lockSaleReturnOrderForWrite（退货单头 FOR UPDATE 写锁与边界规范化）', () => {
  const validRow = {
    id: 21n,
    returnNo: 'TH202612080001',
    status: SALE_DOC_STATUS.COMPLETED,
    version: 2,
    customerId: null,
    settlement: SETTLEMENT.CASH,
    returnAmount: '88',
    returnDate: '2026-12-08',
    remark: null,
  };

  it('显式列投影 + FOR UPDATE + bigint 参数绑定，并规范化退货金额与日期', async () => {
    const { tx, calls } = stubTx([validRow]);
    const doc = await lockSaleReturnOrderForWrite(tx, 21n);
    assert.equal(calls.length, 1);
    const [q] = calls;
    assert.ok(q.text.includes('FROM sale_return_orders'));
    assert.ok(q.text.includes('FOR UPDATE'));
    assert.ok(q.text.includes("to_char(return_date, 'YYYY-MM-DD')"));
    assert.ok(!q.text.includes('*'));
    assert.deepEqual(q.values, [21n]);
    assert.deepEqual(doc, {
      id: 21n,
      returnNo: 'TH202612080001',
      status: SALE_DOC_STATUS.COMPLETED,
      version: 2,
      customerId: null,
      settlement: SETTLEMENT.CASH,
      returnAmount: '88.00',
      returnDate: '2026-12-08',
      remark: null,
    });
  });

  it('查无此单：抛 SALE.RETURN_NOT_FOUND', async () => {
    const { tx } = stubTx([]);
    await assert.rejects(
      () => lockSaleReturnOrderForWrite(tx, 999n),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.SALE.RETURN_NOT_FOUND &&
        err.bizMessage === '退货单不存在或已被删除',
    );
  });

  it('非法枚举或畸形金额：抛 SYSTEM.DATA_CONFLICT', async () => {
    const badCases: Array<Record<string, unknown>> = [
      { status: 'void' },
      { settlement: 'other' },
      { returnAmount: undefined },
    ];
    for (const patch of badCases) {
      const { tx } = stubTx([{ ...validRow, ...patch }]);
      await assert.rejects(
        () => lockSaleReturnOrderForWrite(tx, 21n),
        (err: unknown) => err instanceof BizException && err.bizCode === ERR.SYSTEM.DATA_CONFLICT,
      );
    }
  });
});

describe('lockSaleCustomerIfNeeded（仅新绑定/切换客户 FOR SHARE 锁行并校验启用）', () => {
  it('customerToValidate 为 null：零查询放行', async () => {
    const { tx, calls } = stubTx([]);
    await lockSaleCustomerIfNeeded(tx, { customerToValidate: null });
    assert.equal(calls.length, 0);
  });

  it('启用客户：FOR SHARE 锁 customers 行并放行', async () => {
    const { tx, calls } = stubTx([{ id: 9n, status: CUSTOMER_STATUS.ENABLED }]);
    await lockSaleCustomerIfNeeded(tx, { customerToValidate: 9n });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].text.includes('FROM customers'));
    assert.ok(calls[0].text.includes('FOR SHARE'));
    assert.deepEqual(calls[0].values, [9n]);
  });

  it('停用客户：拒 CUSTOMER.DISABLED', async () => {
    const { tx } = stubTx([{ id: 5n, status: CUSTOMER_STATUS.DISABLED }]);
    await assert.rejects(
      () => lockSaleCustomerIfNeeded(tx, { customerToValidate: 5n }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.DISABLED,
    );
  });

  it('不存在客户：拒 CUSTOMER.NOT_FOUND', async () => {
    const { tx } = stubTx([]);
    await assert.rejects(
      () => lockSaleCustomerIfNeeded(tx, { customerToValidate: 99n }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.NOT_FOUND,
    );
  });
});

describe('loadSaleItems / loadSaleReturnItems（旧明细瘦身双列读 + 稳定排序 + 数量规范化）', () => {
  it('loadSaleItems：只查 product_id/qty 两列，按 product_id NULLS LAST + id 升序并规范化 qty', async () => {
    const { tx, calls } = stubTx([
      { productId: 3n, qty: '2' },
      { productId: null, qty: '1.5' },
    ]);
    const items = await loadSaleItems(tx, 10n);
    assert.equal(calls.length, 1);
    const [q] = calls;
    assert.ok(q.text.includes('FROM sales_order_items'));
    assert.ok(q.text.includes('ORDER BY product_id ASC NULLS LAST, id ASC'));
    assert.ok(!q.text.includes('*'));
    assert.deepEqual(q.values, [10n]);
    assert.deepEqual(items, [
      { productId: 3n, qty: '2.00' },
      { productId: null, qty: '1.50' },
    ]);
  });

  it('loadSaleReturnItems：只查 product_id/qty 两列并规范化 qty', async () => {
    const { tx, calls } = stubTx([{ productId: 8n, qty: '4.25' }]);
    const items = await loadSaleReturnItems(tx, 20n);
    assert.equal(calls.length, 1);
    const [q] = calls;
    assert.ok(q.text.includes('FROM sale_return_items'));
    assert.ok(q.text.includes('ORDER BY product_id ASC NULLS LAST, id ASC'));
    assert.ok(!q.text.includes('*'));
    assert.deepEqual(q.values, [20n]);
    assert.deepEqual(items, [{ productId: 8n, qty: '4.25' }]);
  });

  it('旧明细数量异常或缺失：抛 SYSTEM.DATA_CONFLICT', async () => {
    const { tx } = stubTx([{ productId: 3n, qty: undefined }]);
    await assert.rejects(
      () => loadSaleItems(tx, 10n),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );
  });
});

describe('extractSaleItemProductIds / lockSaleProducts（纯商品 ID 提取与纯锁入口）', () => {
  it('extractSaleItemProductIds 跳过自定义行 null', () => {
    assert.deepEqual(
      extractSaleItemProductIds([{ productId: 5n }, { productId: null }, { productId: 2n }]),
      [5n, 2n],
    );
  });

  it('lockSaleProducts：空集零查询；非空去重升序 FOR NO KEY UPDATE', async () => {
    const empty = stubTx();
    await lockSaleProducts(empty.tx, []);
    assert.equal(empty.calls.length, 0);

    const nonEmpty = stubTx();
    await lockSaleProducts(nonEmpty.tx, [9n, 3n, 9n, 5n]);
    assert.equal(nonEmpty.calls.length, 1);
    assert.ok(nonEmpty.calls[0].text.includes('ORDER BY id FOR NO KEY UPDATE'));
    assert.deepEqual(joinedValues(nonEmpty.calls[0]), [3n, 5n, 9n]);
  });
});

describe('lockAndLoadSaleProducts（先单表 FOR NO KEY UPDATE 锁商品，再单 SQL JOIN 取快照）', () => {
  const row7 = {
    id: 7n,
    code: 'P0007',
    name: '可乐',
    spec: '500ml',
    aliases: '肥宅水',
    status: PRODUCT_STATUS.DISABLED,
    brandName: '可口可乐',
    unitName: '瓶',
  };
  const row9 = {
    id: 9n,
    code: 'P0009',
    name: '矿泉水',
    spec: null,
    aliases: null,
    status: PRODUCT_STATUS.ENABLED,
    brandName: null,
    unitName: '瓶',
  };

  function stubTwoStepTx(snapshotRows: unknown[]) {
    const calls: CapturedQuery[] = [];
    const tx: SaleLockTx = {
      $queryRaw: ((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        calls.push({ text, values });
        if (text.includes('FOR NO KEY UPDATE')) return Promise.resolve([]);
        return Promise.resolve(snapshotRows);
      }) as SaleLockTx['$queryRaw'],
    };
    return { tx, calls };
  }

  it('全空集：零查询返回空 Map', async () => {
    const { tx, calls } = stubTwoStepTx([]);
    const map = await lockAndLoadSaleProducts(tx, { lockIds: [] });
    assert.equal(map.size, 0);
    assert.equal(calls.length, 0);
  });

  it('开单模式（省略 snapshotIds）：先单表升序 FOR NO KEY UPDATE 锁商品，再单 SQL JOIN 取快照', async () => {
    const { tx, calls } = stubTwoStepTx([row7, row9]);
    const map = await lockAndLoadSaleProducts(tx, { lockIds: [9n, 7n, 9n] });
    assert.equal(calls.length, 2);
    assert.ok(calls[0].text.includes('SELECT id FROM products'));
    assert.ok(calls[0].text.includes('ORDER BY id FOR NO KEY UPDATE'));
    assert.ok(!calls[0].text.includes('JOIN'));
    assert.deepEqual(joinedValues(calls[0]), [7n, 9n]);

    assert.ok(calls[1].text.includes('FROM products p'));
    assert.ok(calls[1].text.includes('LEFT JOIN brands b ON b.id = p.brand_id'));
    assert.ok(calls[1].text.includes('INNER JOIN units u ON u.id = p.unit_id'));
    assert.ok(!calls[1].text.includes('FOR NO KEY UPDATE'));
    assert.deepEqual(joinedValues(calls[1]), [7n, 9n]);

    assert.deepEqual(map.get(7n), row7);
    assert.deepEqual(map.get(9n), row9);
    assert.equal(map.size, 2);
  });

  it('改单模式（lockIds ∪ snapshotIds）：按并集升序加锁，快照查询只拉取 snapshotIds', async () => {
    const { tx, calls } = stubTwoStepTx([row9]);
    const map = await lockAndLoadSaleProducts(tx, { lockIds: [7n], snapshotIds: [9n] });
    assert.equal(calls.length, 2);
    assert.deepEqual(joinedValues(calls[0]), [7n, 9n]);
    assert.deepEqual(joinedValues(calls[1]), [9n]);
    assert.equal(map.has(7n), false);
    assert.deepEqual(map.get(9n), row9);
    assert.equal(map.size, 1);
  });

  it('改单成纯自定义行（snapshotIds 为空数组但 lockIds 非空）：仅发单表锁，不发快照查询', async () => {
    const { tx, calls } = stubTwoStepTx([]);
    const map = await lockAndLoadSaleProducts(tx, { lockIds: [7n, 3n], snapshotIds: [] });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].text.includes('SELECT id FROM products'));
    assert.ok(calls[0].text.includes('ORDER BY id FOR NO KEY UPDATE'));
    assert.ok(!calls[0].text.includes('JOIN'));
    assert.deepEqual(joinedValues(calls[0]), [3n, 7n]);
    assert.equal(map.size, 0);
  });

  it('商品状态枚举非法：抛 SYSTEM.DATA_CONFLICT', async () => {
    const { tx } = stubTwoStepTx([{ ...row9, status: 'archived' }]);
    await assert.rejects(
      () => lockAndLoadSaleProducts(tx, { lockIds: [9n] }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );
  });
});
