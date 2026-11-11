import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SaleHoldService } from '../sale-hold.service.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';

function payload(customerId: number | null): string {
  return JSON.stringify({
    customerId,
    saleDate: '2026-11-11',
    remark: null,
    items: [],
    discountAmount: '0',
    settlement: 'cash',
  });
}

function holdRow(id: bigint, customerId: number | null) {
  return {
    id,
    name: `挂单${id}`,
    itemCount: 0,
    amountText: '0.00',
    payload: payload(customerId),
    creator: { name: '张三' },
    createdAt: new Date('2026-11-11T10:00:00+08:00'),
  };
}

function makeService(customerExists: Set<number>) {
  const prisma = {
    saleHold: {
      findMany: async () => [holdRow(1n, 7), holdRow(2n, 8)],
      findUnique: async () => holdRow(3n, 99),
      deleteMany: async () => ({ count: 1 }),
    },
    customer: {
      findMany: async (args: { where: { id: { in: bigint[] } } }) =>
        args.where.id.in
          .map((id) => Number(id))
          .filter((id) => customerExists.has(id))
          .map((id) => ({ id: BigInt(id), name: `客户${id}` })),
      findUnique: async (args: { where: { id: bigint } }) =>
        customerExists.has(Number(args.where.id)) ? { name: `客户${Number(args.where.id)}` } : null,
    },
  } as unknown as PrismaService;
  return new SaleHoldService(prisma, {} as OperationLogService);
}

test('list：客户已被删的挂单降级为散客并剥掉 customerId', async () => {
  const service = makeService(new Set([7]));
  const { list } = await service.list();
  const gone = list.find((r) => r.id === 2)!;
  const alive = list.find((r) => r.id === 1)!;
  assert.equal(gone.customerId, null);
  assert.equal(gone.customerName, '散客');
  assert.equal(alive.customerId, 7);
  assert.equal(alive.customerName, '客户7');
});

test('take：客户已被删则返回散客且不夹带悬空 customerId', async () => {
  const service = makeService(new Set());
  const r = await service.take(3);
  assert.equal(r.customerId, null);
  assert.equal(r.customerName, '散客');
});
