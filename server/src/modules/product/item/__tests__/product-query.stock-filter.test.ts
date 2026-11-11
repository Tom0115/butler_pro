import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProductQueryService } from '../product-query.service.js';

interface Captured {
  where?: {
    AND?: Array<Captured['where']>;
    OR?: Array<{ inventory?: unknown }>;
    inventory?: unknown;
  };
}

function stubCapturing(): { prisma: never; captured: Captured } {
  const captured: Captured = {};
  const tx = {
    product: {
      findMany: async (args: { where: Captured['where'] }) => {
        captured.where = args.where;
        return [];
      },
      count: async () => 0,
    },
    category: { findMany: async () => [] },
  };
  const prisma = {
    product: tx.product,
    category: tx.category,
    $transaction: async (arg: unknown) =>
      Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(tx),
  };
  return { prisma: prisma as never, captured };
}

const baseQuery = { page: 1, pageSize: 20 } as const;

test('stock=zero：只匹配 qty=0 或无库存行，不再把负库存算作零库存', async () => {
  const { prisma, captured } = stubCapturing();
  const svc = new ProductQueryService(prisma);
  await svc.list({ ...baseQuery, stock: 'zero' } as never);
  const where = captured.where;
  assert.ok(where?.AND?.[0]?.OR, '应生成 OR 条件');
  assert.deepEqual(where.AND?.[0]?.OR?.[1].inventory, { qty: { equals: 0 } });
  assert.equal(JSON.stringify(where).includes('"lte"'), false);
});

test('stock=negative：只匹配 qty<0', async () => {
  const { prisma, captured } = stubCapturing();
  const svc = new ProductQueryService(prisma);
  await svc.list({ ...baseQuery, stock: 'negative' } as never);
  assert.deepEqual(captured.where?.AND?.[0]?.inventory, { qty: { lt: 0 } });
});

test('stock=in：只匹配 qty>0', async () => {
  const { prisma, captured } = stubCapturing();
  const svc = new ProductQueryService(prisma);
  await svc.list({ ...baseQuery, stock: 'in' } as never);
  assert.deepEqual(captured.where?.AND?.[0]?.inventory, { qty: { gt: 0 } });
});
