import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { SaleReturnService } from './sale-return.service.js';

const operator = { sub: '1', username: 't', name: 't', tokenVersion: 0 } as JwtUserPayload;

const items = [{ productId: 1, qty: '2', unitPrice: '10.00', taxRate: 0, discountRate: 0 }];

function makeHarness() {
  const events: string[] = [];
  const products = [
    { id: 1n, name: '商品A', code: 'C1', spec: null, aliases: null, brand: null, unit: { name: '箱' } },
  ];

  const tx = {
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('order_no_counters')) return [{ seq: 1 }];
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
    saleReturnOrder: {
      create: async () => {
        events.push('insert');
        return { id: 1n };
      },
      findUnique: async () => {
        events.push('order');
        return { status: 'completed', version: 1, salesOrderId: null };
      },
      update: async () => {
        events.push('update');
        return {};
      },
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
    },
  };

  const prisma = {
    idempotencyKey: { findUnique: async () => null },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
    product: {
      findMany: async () => {
        events.push('preSnapshot');
        return products;
      },
    },
    saleReturnOrder: { findUnique: async () => ({ salesOrderId: null }) },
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
  const querySvc = { detail: async () => ({ id: 1 }) };

  const service = new SaleReturnService(prisma as never, inventory as never, opLog as never, querySvc as never);
  return { service, events };
}

function idx(events: string[], name: string): number {
  return events.indexOf(name);
}

describe('SaleReturnService 建单/改单：先锁 products 行，再读商品快照', () => {
  it('create：锁 products 早于事务内 buildReturnLines 快照读，且早于落单', async () => {
    const { service, events } = makeHarness();
    await service.create(
      {
        items,
        returnDate: '2026-11-13',
        remark: null,
        idempotencyKey: 'k1',
      } as never,
      operator,
      '127.0.0.1',
    );
    const iLock = idx(events, 'lock');
    const iSnap = idx(events, 'snapshot');
    const iInsert = idx(events, 'insert');
    assert.ok(iLock >= 0, `缺少锁 products 行，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须晚于锁，事件=${events.join(',')}`);
    assert.ok(iInsert > iSnap, `落单必须晚于快照读，事件=${events.join(',')}`);
  });

  it('update：锁 products 早于重算快照读，且早于落单/扣库', async () => {
    const { service, events } = makeHarness();
    await service.update(
      {
        id: '1',
        items,
        returnDate: '2026-11-13',
        remark: null,
        expectedVersion: 1,
      } as never,
      operator,
      '127.0.0.1',
    );
    const iLock = idx(events, 'lock');
    const iSnap = idx(events, 'snapshot');
    const iStock = idx(events, 'changeStock');
    assert.ok(iLock >= 0, `缺少锁 products 行，事件=${events.join(',')}`);
    assert.ok(iSnap > iLock, `快照读必须晚于锁，事件=${events.join(',')}`);
    assert.ok(iStock > iSnap, `扣库必须晚于快照读，事件=${events.join(',')}`);
  });
});
