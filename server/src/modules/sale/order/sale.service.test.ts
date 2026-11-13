import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { SaleService } from './sale.service.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';

const operator = { sub: '1', username: 't', name: 't', tokenVersion: 0 } as JwtUserPayload;

const items = [
  { productId: 1, name: null, unit: null, spec: null, qty: '2', unitPrice: '10.00', discountRate: 0, taxRate: 0, remark: null },
];

function makeHarness(options: { existing?: unknown; customerStatus?: string } = {}) {
  const events: string[] = [];
  const auditTx: boolean[] = [];
  const detailTx: boolean[] = [];
  const products = [
    {
      id: 1n,
      name: '商品A',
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
      if (text.includes('FOR NO KEY UPDATE')) {
        events.push('lock');
        return [];
      }
      if (text.includes('FROM sales_orders')) {
        events.push('lock-order');
        return [
          {
            status: 'completed',
            order_no: 'XS-1',
            customer_id: null,
            sale_date: new Date('2026-11-13T02:00:00Z'),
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
    idempotencyKey: {
      findUnique: async () => null,
      create: async () => ({}),
    },
    salesOrder: {
      create: async () => {
        events.push('insert');
        return { id: 99n, orderNo: 'XS-1' };
      },
      update: async () => {
        events.push('update');
        return {};
      },
    },
    salesOrderItem: {
      findMany: async () => {
        events.push('items');
        return [{ productId: 1n, qty: '3' }];
      },
      deleteMany: async () => {
        events.push('delete');
        return { count: 1 };
      },
    },
  };

  const prisma = {
    idempotencyKey: { findUnique: async () => options.existing ?? null },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
    $queryRaw: async () => {
      events.push('orderNo');
      return [{ seq: 1 }];
    },
    salesOrder: { findUnique: async () => ({ customerId: null }) },
    product: { findMany: async () => products },
  };

  const inventory = {
    changeStock: async () => {
      events.push('changeStock');
      return { afterQty: '0' };
    },
  };
  const opLog = {
    log: async (_args: unknown, opts?: { tx?: unknown }) => {
      events.push('log');
      auditTx.push(opts?.tx === tx);
    },
  };
  const outboundSvc = {
    outbound: async () => {
      events.push('outbound');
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
    inventory as never,
    opLog as never,
    outboundSvc as never,
    querySvc as never,
  );
  return { service, events, auditTx, detailTx };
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
        saleDate: '2026-11-13 10:00:00',
        remark: null,
        idempotencyKey: 'k1',
      } as never,
      operator,
      '127.0.0.1',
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
        customerId: 5,
        settlement: 'credit',
        discountAmount: '0',
        saleDate: '2026-11-13 10:00:00',
        remark: null,
        idempotencyKey: 'k-customer',
      } as never,
      operator,
      '127.0.0.1',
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
            customerId: 5,
            settlement: 'credit',
            discountAmount: '0',
            saleDate: '2026-11-13 10:00:00',
            remark: null,
            idempotencyKey: 'k-disabled',
          } as never,
          operator,
          '127.0.0.1',
        ),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.CUSTOMER.DISABLED,
    );
    assert.ok(disabled.events.includes('customerLock'));
    assert.ok(!disabled.events.includes('lock'), `停用客户不应锁商品，事件=${disabled.events.join(',')}`);
    assert.ok(!disabled.events.includes('insert'), `停用客户不应落单，事件=${disabled.events.join(',')}`);
  });

  it('create：同一幂等键重放不执行取号与客户校验', async () => {
    const dto = {
      items,
      customerId: 5,
      settlement: 'credit',
      discountAmount: '0',
      saleDate: '2026-11-13 10:00:00',
      remark: null,
      idempotencyKey: 'k-replay',
    };
    const { service, events } = makeHarness({
      existing: { requestHash: hashIdempotencyRequest(dto), responseJson: { id: 88 } },
    });
    const result = await service.create(dto as never, operator, '127.0.0.1');
    assert.deepEqual(result, { id: 88 });
    assert.deepEqual(events, [], `幂等重放不应进入业务事务，事件=${events.join(',')}`);
  });

  it('update：客户行 FOR SHARE 早于销售单单头锁', async () => {
    const { service, events } = makeHarness();
    await service.update(
      {
        id: '1',
        items,
        customerId: 5,
        settlement: 'credit',
        discountAmount: '0',
        saleDate: '2026-11-13 10:00:00',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
      '127.0.0.1',
    );
    const iCustomer = firstIndex(events, 'customerLock');
    const iOrder = firstIndex(events, 'lock-order');
    assert.ok(iCustomer >= 0 && iOrder > iCustomer, `客户锁必须先于单头锁，事件=${events.join(',')}`);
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
        saleDate: '2026-11-13 10:00:00',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
      '127.0.0.1',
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
    await service.cancel({ id: '1', cancelReason: 'x' } as never, operator, '127.0.0.1');
    const iLockOrder = firstIndex(events, 'lock-order');
    const iStock = firstIndex(events, 'changeStock');
    const iUpdate = firstIndex(events, 'update');
    const iLog = firstIndex(events, 'log');
    assert.ok(iLockOrder >= 0 && iStock > iLockOrder, `先锁单头后回滚库存，事件=${events.join(',')}`);
    assert.ok(iUpdate > iStock && iLog > iUpdate, `先作废后审计，事件=${events.join(',')}`);
    assert.equal(auditTx.at(-1), true, '作废审计必须在事务内');
  });
});
