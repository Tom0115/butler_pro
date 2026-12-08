import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, SALE_ITEM_KIND, type SaleItemInput } from '@butler/api-contracts';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { SaleReturnService } from './sale-return.service.js';

const operator = { id: 1n, username: 't', name: 't', tokenVersion: 0 } as AuthUser;

const items: SaleItemInput[] = [
  { kind: SALE_ITEM_KIND.STANDARD, productId: '1', qty: '2', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', taxRate: '0', discountRate: '100', remark: null },
];

function makeHarness(
  options: {
    products?: unknown[];
    customerStatus?: string;
    orderCustomerId?: bigint | null;
    orderVersion?: number;
  } = {},
) {
  const events: string[] = [];
  const products: unknown[] = options.products ?? [
    {
      id: 1n,
      name: '商品A',
      code: 'C1',
      spec: null,
      aliases: null,
      status: 'enabled',
      brand: null,
      unit: { name: '箱' },
    },
  ];

  const auditTx: boolean[] = [];
  const detailTx: boolean[] = [];
  let createData: { salesOrderId?: unknown; customerId?: unknown; settlement?: unknown } | null = null;
  const tx = {
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('FROM customers')) {
        events.push('customerLock');
        return [{ id: 5n, status: options.customerStatus ?? 'enabled' }];
      }
      if (text.includes('FROM sale_return_orders')) {
        events.push('headerLock');
        return [
          {
            id: 1n,
            returnNo: 'TH-1',
            status: 'completed',
            version: options.orderVersion ?? 1,
            customerId: options.orderCustomerId ?? null,
            settlement: 'cash',
            returnAmount: '20.00',
            remark: null,
          },
        ];
      }
      if (text.includes('order_no_counters')) return [{ seq: 1 }];
      if (text.includes('FROM inventories')) {
        return [{ id: 1n, qty: '0.00' }];
      }
      if (text.includes('FOR NO KEY UPDATE')) {
        events.push('lock');
        return [];
      }
      return [];
    },
    product: {
      findMany: async () => {
        events.push('snapshot');
        return products;
      },
    },
    saleReturnOrder: {
      create: async (args: { data: { salesOrderId?: unknown; customerId?: unknown; settlement?: unknown } }) => {
        createData = args.data;
        events.push('insert');
        return { id: 1n };
      },
      updateManyAndReturn: async () => {
        events.push('update');
        return [{ id: 1n, version: (options.orderVersion ?? 1) + 1 }];
      },
      findUnique: async () => ({ version: options.orderVersion ?? 1 }),
    },
    saleReturnItem: {
      findMany: async () => {
        events.push('items');
        return [{ productId: 1n, qty: '2' }];
      },
      deleteMany: async () => {
        events.push('delete');
        return { count: 1 };
      },
      createMany: async () => ({ count: 1 }),
    },
    inventory: {
      update: async () => undefined,
    },
    inventoryRecord: {
      create: async () => {
        events.push('changeStock');
        return {};
      },
    },
  };

  const prisma = {
    product: { findMany: async () => products },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
    $queryRaw: async () => {
      events.push('orderNo');
      return [{ seq: 1 }];
    },
  };

  const opLog = {
    log: async (_args: unknown, opts?: { tx?: unknown }) => {
      events.push('log');
      auditTx.push(opts?.tx === tx);
    },
  };
  const querySvc = {
    detail: async (_id: unknown, db?: unknown) => {
      detailTx.push(db === tx);
      return { id: 1 };
    },
  };

  const service = new SaleReturnService(prisma as never, opLog as never, querySvc as never);
  return { service, events, createData: () => createData, auditTx, detailTx };
}

function idx(events: string[], name: string): number {
  return events.indexOf(name);
}

describe('SaleReturnService 建单/改单：先锁 products 行，再读商品快照', () => {
  it('create：锁 products 早于事务内 buildReturnLines 快照读，且早于落单', async () => {
    const { service, events, auditTx } = makeHarness();
    await service.create(
      {
        items,
        returnDate: '2026-11-13',
        remark: null,
      } as never,
      operator,
    );
    const iOrderNo = idx(events, 'orderNo');
    const iLock = idx(events, 'lock');
    const iSnap = idx(events, 'snapshot');
    const iInsert = idx(events, 'insert');
    assert.ok(iOrderNo >= 0 && iOrderNo < iLock, `取号必须在业务事务（锁商品）之前，事件=${events.join(',')}`);
    assert.ok(iLock >= 0, `缺少锁 products 行，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须晚于锁，事件=${events.join(',')}`);
    assert.ok(iInsert > iSnap, `落单必须晚于快照读，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '建单审计必须在事务内');
  });

  it('create：原销售单只作软引用，不读取原单/不继承客户与结算', async () => {
    const { service, createData } = makeHarness();
    await service.create(
      {
        items,
        salesOrderId: 999,
        customerId: 5,
        settlement: 'credit',
        returnDate: '2026-11-13',
        remark: null,
      } as never,
      operator,
    );
    const data = createData()!;
    assert.equal(String(data.salesOrderId), '999');
    assert.equal(String(data.customerId), '5');
    assert.equal(data.settlement, 'credit');
  });

  it('update：锁 products 早于重算快照读，且早于落单/扣库', async () => {
    const { service, events, auditTx, detailTx } = makeHarness();
    await service.update(
      {
        id: '1',
        items,
        returnDate: '2026-11-13',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
    );
    const iHeader = idx(events, 'headerLock');
    const iLock = idx(events, 'lock');
    const iSnap = idx(events, 'snapshot');
    const iStock = idx(events, 'changeStock');
    assert.ok(iHeader >= 0, `缺少退货单头锁，事件=${events.join(',')}`);
    assert.ok(iLock > iHeader, `退货单头锁必须先于商品锁，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须晚于锁，事件=${events.join(',')}`);
    assert.ok(iStock > iSnap, `扣库必须晚于快照读，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '改单审计必须在事务内');
    assert.equal(detailTx.at(-1), true, '改单响应必须在事务内读取');
  });

  it('update：商品不存在报 PRODUCT_NOT_FOUND，事务内失败且不落单', async () => {
    const { service, events } = makeHarness({ products: [] });
    await assert.rejects(
      () =>
        service.update(
          {
            id: '1',
            items,
            returnDate: '2026-11-13',
            remark: null,
            expectedVersion: 1,
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.NOT_FOUND,
    );
    assert.ok(events.includes('headerLock'), `应锁单头，事件=${events.join(',')}`);
    assert.ok(events.includes('snapshot'), `应在事务内读商品快照，事件=${events.join(',')}`);
    assert.ok(!events.includes('insert'), `不应落单，事件=${events.join(',')}`);
    assert.ok(!events.includes('changeStock'), `不应动库存，事件=${events.join(',')}`);
  });

  it('create：停用客户 → CUSTOMER_DISABLED，不落单', async () => {
    const { service, createData } = makeHarness({ customerStatus: 'disabled' });
    await assert.rejects(
      () =>
        service.create(
          {
            items,
            customerId: 5,
            settlement: 'credit',
            returnDate: '2026-11-13',
            remark: null,
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.CUSTOMER.DISABLED,
    );
    assert.equal(createData(), null, '停用客户不得落单');
  });

  it('update：历史单原客户已停用（挂留）零查询免锁放行', async () => {
    const { service, events } = makeHarness({ customerStatus: 'disabled', orderCustomerId: 5n });
    await service.update(
      {
        id: '1',
        items,
        customerId: 5,
        settlement: 'credit',
        returnDate: '2026-11-13',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
    );
    assert.ok(!events.includes('customerLock'), `挂留客户不应查客户表，事件=${events.join(',')}`);
  });

  it('update：换新停用客户在锁单头后快速失败，不读旧明细不锁商品', async () => {
    const { service, events } = makeHarness({ customerStatus: 'disabled', orderCustomerId: null });
    await assert.rejects(
      () =>
        service.update(
          {
            id: '1',
            items,
            customerId: '5',
            settlement: 'credit',
            returnDate: '2026-11-13',
            remark: null,
            expectedVersion: 1,
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.CUSTOMER.DISABLED,
    );
    assert.ok(idx(events, 'headerLock') >= 0 && idx(events, 'customerLock') > idx(events, 'headerLock'));
    assert.ok(!events.includes('items'));
    assert.ok(!events.includes('lock'));
  });

  it('update：版本陈旧拒 SALE_RETURN_VERSION_CONFLICT 且不读旧明细不冲正', async () => {
    const { service, events } = makeHarness({ orderVersion: 3 });
    await assert.rejects(
      () =>
        service.update(
          {
            id: '1',
            items,
            returnDate: '2026-11-13',
            remark: null,
            expectedVersion: 1,
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.SALE.RETURN_VERSION_CONFLICT,
    );
    assert.ok(!events.includes('items'));
    assert.ok(!events.includes('changeStock'));
  });

  it('cancel：先锁退货单头，再读明细/回滚库存/作废留痕', async () => {
    const { service, events, auditTx } = makeHarness();
    await service.cancel({ id: '1', cancelReason: 'x' } as never, operator);
    const iHeader = idx(events, 'headerLock');
    const iItems = idx(events, 'items');
    const iStock = idx(events, 'changeStock');
    const iUpdate = idx(events, 'update');
    const iLog = idx(events, 'log');
    assert.ok(iHeader >= 0 && iItems > iHeader, `先锁头后读明细，事件=${events.join(',')}`);
    assert.ok(iStock > iItems && iUpdate > iStock, `先回滚库存后作废，事件=${events.join(',')}`);
    assert.ok(iLog > iUpdate, `作废审计必须在事务内且晚于状态更新，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '作废审计必须在事务内');
  });
});
