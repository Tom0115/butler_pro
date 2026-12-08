import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, SALE_ITEM_KIND, type SaleItemInput } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import type { AuthUser } from '../../../../common/security/auth-context.js';
import { SaleService } from '../sale.service.js';

const operator = { id: 1n, username: 't', name: 't', tokenVersion: 0 } as AuthUser;

const items: SaleItemInput[] = [
  { kind: SALE_ITEM_KIND.STANDARD, productId: '1', qty: '2', preDiscountUnitPrice: '10.00', finalUnitPrice: '10.00', discountRate: '100', taxRate: '0', remark: null },
];

function makeHarness(
  options: {
    customerStatus?: string;
    productStatus?: string;
    products?: Array<Record<string, unknown>>;
    oldProductId?: bigint | null;
    docCustomerId?: bigint | null;
    docSettlement?: 'cash' | 'credit';
    docDiscountAmount?: string;
  } = {},
) {
  const events: string[] = [];
  const auditTx: boolean[] = [];
  const detailTx: boolean[] = [];
  const logs: Array<{ detail?: Record<string, unknown> }> = [];
  const updatedHeads: Array<Record<string, unknown>> = [];
  const products = options.products ?? [
    {
      id: 1n,
      name: '商品A',
      status: options.productStatus ?? 'enabled',
      salePrice: new Prisma.Decimal('12.00'),
      purchasePrice: null,
      spec: null,
      code: 'C1',
      aliases: null,
      brand: null,
      unit: { name: '箱' },
    },
  ];

  const tx = {
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('order_no_counters')) return [{ seq: 1 }];
      if (text.includes('FROM customers')) {
        events.push('customerLock');
        return [{ id: 5n, status: options.customerStatus ?? 'enabled' }];
      }
      if (text.includes('FROM inventories')) {
        return [{ id: 1n, qty: '0.00' }];
      }
      if (text.includes('FOR NO KEY UPDATE')) {
        events.push('lock');
        return [];
      }
      if (text.includes('FROM sales_orders')) {
        events.push('lock-order');
        return [
          {
            id: 1n,
            status: 'completed',
            order_no: 'XS-1',
            customer_id: options.docCustomerId ?? null,
            settlement: options.docSettlement ?? 'cash',
            total_amount: '20.00',
            discount_amount: options.docDiscountAmount ?? '0.00',
            sale_date: '2026-11-13',
            remark: null,
            version: 1,
          },
        ];
      }
      return [];
    },
    product: {
      findMany: async () => {
        events.push('snapshot');
        return products;
      },
    },
    salesOrder: {
      create: async () => {
        events.push('insert');
        return { id: 99n, orderNo: 'XS-1' };
      },
      updateManyAndReturn: async (args: { data: Record<string, unknown> }) => {
        events.push('update');
        updatedHeads.push(args.data);
        return [{ id: 99n, version: 2 }];
      },
      findUnique: async () => ({ version: 2 }),
    },
    salesOrderItem: {
      findMany: async () => {
        events.push('items');
        return [{ productId: options.oldProductId === undefined ? 1n : options.oldProductId, qty: '3' }];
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
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
    $queryRaw: async () => {
      events.push('orderNo');
      return [{ seq: 1 }];
    },
    salesOrder: { findUnique: async () => ({ customerId: null }) },
    product: { findMany: async () => products },
  };

  const opLog = {
    log: async (entry: { detail?: Record<string, unknown> }, opts?: { tx?: unknown }) => {
      events.push('log');
      logs.push(entry);
      auditTx.push(opts?.tx === tx);
    },
  };
  const querySvc = {
    detail: async (_id: unknown, db?: unknown) => {
      events.push('detail');
      detailTx.push(db === tx);
      return {};
    },
  };

  const service = new SaleService(
    prisma as never,
    opLog as never,
    querySvc as never,
  );
  return { service, events, auditTx, detailTx, logs, updatedHeads };
}

function firstIndex(events: string[], name: string): number {
  return events.indexOf(name);
}

describe('SaleService 建单/改单：先锁 products 行，再读商品快照', () => {
  it('create：products FOR NO KEY UPDATE 早于 buildLines 快照读，且早于落单', async () => {
    const { service, events, auditTx, detailTx } = makeHarness();
    await service.create(
      {
        items,
        customerId: null,
        settlement: 'cash',
        discountAmount: '0',
        saleDate: '2026-11-13',
        remark: null,
      } as never,
      operator,
    );
    const iOrderNo = firstIndex(events, 'orderNo');
    const iLock = firstIndex(events, 'lock');
    const iSnap = firstIndex(events, 'snapshot');
    const iInsert = firstIndex(events, 'insert');
    assert.ok(iOrderNo >= 0 && iOrderNo < iLock, `取号必须在业务事务（锁商品）之前，事件=${events.join(',')}`);
    assert.ok(iLock >= 0, `缺少锁 products 行，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须先于锁？锁=${iLock} 快照=${iSnap} 事件=${events.join(',')}`);
    assert.ok(iInsert > iSnap, `落单必须在读快照之后，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '建单审计必须在事务内');
    assert.equal(detailTx.at(-1), true, '建单响应必须在事务内读取');
  });

  it('create：客户行 FOR SHARE 早于商品锁，停用客户拒绝且不进入商品环节', async () => {
    const enabled = makeHarness();
    await enabled.service.create(
      {
        items,
        customerId: '5',
        settlement: 'credit',
        discountAmount: '0',
        saleDate: '2026-11-13',
        remark: null,
      } as never,
      operator,
    );
    assert.ok(
      firstIndex(enabled.events, 'customerLock') >= 0 &&
        firstIndex(enabled.events, 'customerLock') < firstIndex(enabled.events, 'lock'),
      `客户行必须先于商品行锁定，事件=${enabled.events.join(',')}`,
    );

    const disabled = makeHarness({ customerStatus: 'disabled' });
    await assert.rejects(
      () =>
        disabled.service.create(
          {
            items,
            customerId: '5',
            settlement: 'credit',
            discountAmount: '0',
            saleDate: '2026-11-13',
            remark: null,
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.CUSTOMER.DISABLED,
    );
    assert.ok(disabled.events.includes('customerLock'));
    assert.ok(!disabled.events.includes('lock'), `停用客户不应锁商品，事件=${disabled.events.join(',')}`);
    assert.ok(!disabled.events.includes('insert'), `停用客户不应落单，事件=${disabled.events.join(',')}`);
  });

  it('update：换新客户时锁序为单头 → 客户 FOR SHARE → 旧明细 → 商品，且停用新客快速失败', async () => {
    const enabled = makeHarness();
    await enabled.service.update(
      {
        id: '1',
        items,
        customerId: '5',
        settlement: 'credit',
        discountAmount: '0',
        saleDate: '2026-11-13',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
    );
    const iOrder = firstIndex(enabled.events, 'lock-order');
    const iCustomer = firstIndex(enabled.events, 'customerLock');
    const iItems = firstIndex(enabled.events, 'items');
    const iLock = firstIndex(enabled.events, 'lock');
    assert.ok(
      iOrder >= 0 && iCustomer > iOrder && iItems > iCustomer && iLock > iItems,
      `锁序应为单头→客户→旧明细→商品，事件=${enabled.events.join(',')}`,
    );

    const disabled = makeHarness({ customerStatus: 'disabled' });
    await assert.rejects(
      () =>
        disabled.service.update(
          {
            id: '1',
            items,
            customerId: '5',
            settlement: 'credit',
            discountAmount: '0',
            saleDate: '2026-11-13',
            remark: null,
            expectedVersion: 1,
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.CUSTOMER.DISABLED,
    );
    assert.ok(!disabled.events.includes('items'), `停用新客不应读旧明细，事件=${disabled.events.join(',')}`);
    assert.ok(!disabled.events.includes('lock'), `停用新客不应锁商品，事件=${disabled.events.join(',')}`);
  });

  it('update：挂留原客户（省略或原样回传原 ID）均零查询免锁，停用原客户照常放行', async () => {
    for (const customerId of [undefined, '5']) {
      const h = makeHarness({
        docCustomerId: 5n,
        docSettlement: 'credit',
        customerStatus: 'disabled',
      });
      await h.service.update(
        {
          id: '1',
          items,
          customerId,
          saleDate: '2026-11-13',
          expectedVersion: 1,
        } as never,
        operator,
      );
      assert.ok(!h.events.includes('customerLock'), `挂留客户不应查客户表，事件=${h.events.join(',')}`);
      assert.equal(h.updatedHeads.at(-1)?.customerId, 5n);
    }
  });

  it('update：优惠被钳制时，审计 changed 与实际落库 discountAmount 严格一致', async () => {
    const clampedDown = makeHarness({ docDiscountAmount: '30.00' });
    await clampedDown.service.update(
      {
        id: '1',
        items,
        saleDate: '2026-11-13',
        expectedVersion: 1,
      } as never,
      operator,
    );
    assert.equal(clampedDown.updatedHeads.at(-1)?.discountAmount, '20.00');
    assert.deepEqual(clampedDown.logs.at(-1)?.detail?.changed, ['discountAmount']);

    const clampedSame = makeHarness({ docDiscountAmount: '20.00' });
    await clampedSame.service.update(
      {
        id: '1',
        items,
        discountAmount: '50.00',
        saleDate: '2026-11-13',
        expectedVersion: 1,
      } as never,
      operator,
    );
    assert.equal(clampedSame.updatedHeads.at(-1)?.discountAmount, '20.00');
    assert.deepEqual(clampedSame.logs.at(-1)?.detail?.changed, []);
  });

  it('update：锁 products 早于重算快照读，且早于冲正扣库', async () => {
    const { service, events, auditTx, detailTx } = makeHarness();
    await service.update(
      {
        id: '1',
        items,
        customerId: null,
        settlement: 'cash',
        discountAmount: '0',
        saleDate: '2026-11-13',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
    );
    const iLockOrder = firstIndex(events, 'lock-order');
    const iLock = firstIndex(events, 'lock');
    const iSnap = firstIndex(events, 'snapshot');
    const iStock = firstIndex(events, 'changeStock');
    assert.ok(iLock >= 0, `缺少锁 products 行，事件=${events.join(',')}`);
    assert.ok(iLock > iLockOrder, `锁商品应在锁单据头之后，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须先于锁？事件=${events.join(',')}`);
    assert.ok(iStock > iSnap, `冲正扣库必须在读快照之后，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '改单审计必须在事务内');
    assert.equal(detailTx.at(-1), true, '改单响应必须在事务内读取');
  });

  it('cancel：先锁单头，事务内回滚库存、作废并审计，不再被退货单拦截', async () => {
    const { service, events, auditTx } = makeHarness();
    await service.cancel({ id: '1', cancelReason: 'x' } as never, operator);
    const iLockOrder = firstIndex(events, 'lock-order');
    const iStock = firstIndex(events, 'changeStock');
    const iUpdate = firstIndex(events, 'update');
    const iLog = firstIndex(events, 'log');
    assert.ok(iLockOrder >= 0 && iStock > iLockOrder, `先锁单头后回滚库存，事件=${events.join(',')}`);
    assert.ok(iUpdate > iStock && iLog > iUpdate, `先作废后审计，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '作废审计必须在事务内');
  });
});

describe('SaleService 开单停售校验（与客户停用同构：create 全拦、update 挂留放行）', () => {
  const createDto = { customerId: null, settlement: 'cash', discountAmount: '0', saleDate: '2026-11-13', remark: null };
  const updateDto = (extra: Record<string, unknown> = {}) =>
    ({
      id: '1',
      items,
      customerId: null,
      settlement: 'cash',
      discountAmount: '0',
      saleDate: '2026-11-13',
      remark: null,
      expectedVersion: 1,
      ...extra,
    }) as never;

  it('create：停售商品拒 PRODUCT_DISABLED，仅查一次快照、不落单不扣库存', async () => {
    const { service, events } = makeHarness({ productStatus: 'disabled' });
    await assert.rejects(
      () => service.create({ items, ...createDto } as never, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.DISABLED,
    );
    assert.equal(events.filter((e) => e === 'snapshot').length, 1, `停售校验应复用单次快照读，事件=${events.join(',')}`);
    assert.ok(!events.includes('insert'), `停售拒单不应落单，事件=${events.join(',')}`);
    assert.ok(!events.includes('changeStock'), `停售拒单不应扣库存，事件=${events.join(',')}`);
  });

  it('create：同单既有缺失品又有停售品时优先报 PRODUCT_NOT_FOUND（存在性 → 判重 → 停售）', async () => {
    const { service, events } = makeHarness({ productStatus: 'disabled' });
    await assert.rejects(
      () =>
        service.create(
          {
            ...createDto,
            items: [
              ...items,
              {
                kind: SALE_ITEM_KIND.STANDARD,
                productId: '999',
                qty: '1',
                preDiscountUnitPrice: '10.00',
                finalUnitPrice: '10.00',
                discountRate: '100',
                taxRate: '0',
                remark: null,
              },
            ],
          } as never,
          operator,
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.NOT_FOUND,
    );
    assert.equal(events.filter((e) => e === 'snapshot').length, 1);
  });

  it('update：挂留商品停售放行（原单已有该商品）且仅查一次快照', async () => {
    const { service, events } = makeHarness({ productStatus: 'disabled' });
    await service.update(updateDto(), operator);
    assert.equal(events.filter((e) => e === 'snapshot').length, 1);
    assert.ok(events.includes('update') && events.includes('changeStock'), `挂留放行应完成改单，事件=${events.join(',')}`);
  });

  it('update：新增行含停售商品拒 PRODUCT_DISABLED，仅查一次快照、不冲正不重出', async () => {
    const { service, events } = makeHarness({ productStatus: 'disabled', oldProductId: null });
    await assert.rejects(
      () => service.update(updateDto(), operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.DISABLED,
    );
    assert.equal(events.filter((e) => e === 'snapshot').length, 1);
    assert.ok(!events.includes('delete'), `停售拒单不应冲正旧明细，事件=${events.join(',')}`);
    assert.ok(!events.includes('changeStock'), `停售拒单不应扣库存，事件=${events.join(',')}`);
  });
});
