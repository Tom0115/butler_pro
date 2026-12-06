import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { Prisma as PrismaNs } from '../../generated/prisma-client/client.js';
import type { OperationLogService } from '../../common/logger/operation-log.service.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import { InventoryAdjustService } from './inventory-adjust.service.js';

const operator = { id: 1n, username: '测试员', name: '测试员', tokenVersion: 0 };

function build(product: { id: bigint; name: string } | null, lockQty = '10.00') {
  const logs: Array<{ detail?: Record<string, unknown>; targetId?: bigint }> = [];
  const records: Array<Record<string, unknown>> = [];
  let txOpened = 0;
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async (q: Prisma.Sql | TemplateStringsArray) => {
      const text = ((q as { strings?: readonly string[] }).strings ?? (q as unknown as string[])).join('?');
      if (text.includes('FROM inventories')) return [{ id: 77n, qty: lockQty }];
      return product ? [product] : [];
    },
    inventory: {
      update: async () => undefined,
    },
    inventoryRecord: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        records.push(data);
      },
    },
    operationLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        logs.push(data);
      },
    },
  } as unknown as PrismaNs.TransactionClient;
  const prisma = {
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => {
      txOpened += 1;
      return cb(tx);
    },
  } as unknown as PrismaService;
  const opLog = {
    log: async (entry: { detail?: Record<string, unknown>; targetId?: bigint }) => logs.push(entry),
  } as unknown as OperationLogService;
  const service = new InventoryAdjustService(prisma, opLog);
  return { service, logs, records, txOpened: () => txOpened };
}

const dto = {
  productId: '42',
  changeQty: '2',
  reason: '破损' as const,
  remark: '测试调整',
};

test('adjust：成功后库存流水与审计均带 before/after，事务内审计落痕', async () => {
  const { service, logs, records } = build({ id: 42n, name: '测试商品' });
  const result = await service.create(dto, operator as never);
  assert.deepEqual(result, { afterQty: '12.00' });
  assert.equal(records.length, 1);
  assert.equal(records[0]?.productId, 42n);
  assert.equal(records[0]?.changeQty, '2.00');
  assert.equal(records[0]?.remark, '报溢（破损）：测试调整');
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.targetId, 42n);
  assert.deepEqual(logs[0]?.detail, {
    before: { qty: '10.00' },
    after: { qty: '12.00' },
    changeQty: '2.00',
    reason: '破损',
    remark: '测试调整',
  });
});

test('adjust：拼接后的流水备注超物理底线 → VALIDATION_FAILED，不开事务不写库存', async () => {
  const { service, logs, records, txOpened } = build({ id: 42n, name: '测试商品' });
  await assert.rejects(
    () => service.create({ ...dto, remark: 'x'.repeat(194) }, operator as never),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.VALIDATION.FAILED,
  );
  assert.equal(records.length, 0);
  assert.equal(logs.length, 0);
  assert.equal(txOpened(), 0);
});

test('adjust：商品不存在 → PRODUCT_NOT_FOUND，不写库存不落审计', async () => {
  const { service, logs, records } = build(null);
  await assert.rejects(
    () => service.create(dto, operator as never),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.NOT_FOUND,
  );
  assert.equal(records.length, 0);
  assert.equal(logs.length, 0);
});

test('adjust：数量为 0 → VALIDATION_FAILED，不开事务', async () => {
  const { service, txOpened } = build({ id: 42n, name: '测试商品' });
  await assert.rejects(
    () => service.create({ ...dto, changeQty: '0' }, operator as never),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.VALIDATION.FAILED,
  );
  assert.equal(txOpened(), 0);
});
