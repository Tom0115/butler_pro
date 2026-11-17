import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PurchaseService } from './purchase.service.js';

const operator = { sub: '1', username: 't', name: 't', tokenVersion: 0 } as JwtUserPayload;

const items = [{ productId: 1, qty: '2', purchaseUnitPrice: '10.00' }];

function makeHarness() {
  const events: string[] = [];
  const products = [
    { id: 1n, name: '商品A', code: 'C1', spec: null, brand: null, unit: { name: '箱' } },
  ];
  const row = {
    id: 1n,
    orderNo: 'CG-1',
    supplierName: 'S',
    status: 'completed',
    totalAmount: new Prisma.Decimal('20.00'),
    purchaseDate: new Date('2026-11-13T02:00:00Z'),
    cancelReason: null,
    remark: null,
    creator: { name: 't' },
    createdAt: new Date('2026-11-13T02:00:00Z'),
    updatedAt: new Date('2026-11-13T02:00:00Z'),
    version: 1,
    items: [
      {
        id: 1n,
        productId: 1n,
        productName: 'A',
        productCode: 'C1',
        brandName: null,
        spec: null,
        unitName: '箱',
        qty: '2',
        purchaseUnitPrice: '10.00',
        lineAmount: '20.00',
      },
    ],
  };

  const tx = {
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('order_no_counters')) return [{ seq: 1 }];
      if (text.includes('FROM purchase_orders po')) {
        events.push('order');
        return [
          {
            id: row.id,
            orderNo: row.orderNo,
            supplierName: row.supplierName,
            status: row.status,
            totalAmount: row.totalAmount.toString(),
            purchaseDate: row.purchaseDate,
            cancelReason: row.cancelReason,
            remark: row.remark,
            creatorName: row.creator.name,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            version: row.version,
            items: row.items,
          },
        ];
      }
      if (text.includes('FROM purchase_orders')) {
        events.push('headerLock');
        return [{ status: 'completed', version: 1, orderNo: 'CG-1' }];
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
    idempotencyKey: {
      findUnique: async () => null,
      create: async () => ({}),
    },
    purchaseOrder: {
      create: async () => {
        events.push('insert');
        return { id: 1n };
      },
      findUnique: async () => {
        events.push('order');
        return row;
      },
      update: async () => {
        events.push('update');
        return row;
      },
    },
    purchaseItem: {
      findMany: async () => {
        events.push('items');
        return [{ productId: 1n, qty: '2' }];
      },
      deleteMany: async () => {
        events.push('delete');
        return { count: 1 };
      },
    },
  };

  const prisma = {
    idempotencyKey: { findUnique: async () => null },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
    $queryRaw: async () => {
      events.push('orderNo');
      return [{ seq: 1 }];
    },
    purchaseOrder: { findUnique: async () => ({ version: 1 }) },
    product: { findMany: async () => products },
  };

  const inventory = {
    changeStock: async () => {
      events.push('changeStock');
      return { afterQty: '0' };
    },
  };
  const opLog = {
    log: async () => {
      events.push('log');
    },
  };

  const service = new PurchaseService(prisma as never, inventory as never, opLog as never);
  return { service, events };
}

function idx(events: string[], name: string): number {
  return events.indexOf(name);
}

describe('PurchaseService 建单/改单：先锁 products 行，再读商品快照', () => {
  it('create：锁 products 早于 buildLines 快照读，且早于落单', async () => {
    const { service, events } = makeHarness();
    await service.create(
      {
        items,
        supplierName: 'S',
        purchaseDate: '2026-11-13',
        remark: null,
        idempotencyKey: 'k1',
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
  });

  it('update：锁 products 早于重算快照读，且早于冲正扣库', async () => {
    const { service, events } = makeHarness();
    await service.update(
      {
        id: '1',
        items,
        supplierName: 'S',
        purchaseDate: '2026-11-13',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
    );
    const iHeader = idx(events, 'headerLock');
    const iLock = idx(events, 'lock');
    const iSnap = idx(events, 'snapshot');
    const iStock = idx(events, 'changeStock');
    assert.ok(iHeader >= 0 && iLock > iHeader, `必须先锁进货单头再锁商品，事件=${events.join(',')}`);
    assert.ok(iLock >= 0, `缺少锁 products 行，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须晚于锁，事件=${events.join(',')}`);
    assert.ok(iStock > iSnap, `冲正扣库必须晚于快照读，事件=${events.join(',')}`);
  });

  it('cancel：先锁进货单头，再回滚库存/作废留痕', async () => {
    const { service, events } = makeHarness();
    await service.cancel({ id: '1', cancelReason: 'x' } as never, operator);
    const iHeader = idx(events, 'headerLock');
    const iStock = idx(events, 'changeStock');
    const iUpdate = idx(events, 'update');
    const iLog = idx(events, 'log');
    assert.ok(iHeader >= 0 && iStock > iHeader, `先锁头后回滚库存，事件=${events.join(',')}`);
    assert.ok(iUpdate > iStock && iLog > iUpdate, `先作废后审计，事件=${events.join(',')}`);
  });
});
