import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { InventoryAdjustService } from '../inventory-adjust.service.js';
import type { InventoryService } from '../inventory.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';

const operator = { sub: '1', username: '测试员', name: '测试员', tokenVersion: 0 };

function build(product: { id: bigint; name: string } | null) {
  const logs: Array<{ detail?: Record<string, unknown>; targetId?: bigint }> = [];
  const stockInputs: Array<Record<string, unknown>> = [];
  const tx = {
    $queryRaw: async () => (product ? [product] : []),
    idempotencyKey: { create: async () => ({}) },
  };
  const prisma = {
    idempotencyKey: { findUnique: async () => null },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
  } as unknown as PrismaService;
  const inventory = {
    changeStock: async (_tx: unknown, input: Record<string, unknown>) => {
      stockInputs.push(input);
      return { beforeQty: '10.00', afterQty: '12.00' };
    },
  } as unknown as InventoryService;
  const opLog = {
    log: async (entry: { detail?: Record<string, unknown>; targetId?: bigint }) => logs.push(entry),
  } as unknown as OperationLogService;
  const service = new InventoryAdjustService(prisma, inventory, opLog);
  return { service, logs, stockInputs };
}

const dto = {
  idempotencyKey: '00000000-0000-4000-8000-000000000001',
  productId: 42,
  changeQty: '2',
  reason: '破损' as const,
  remark: '测试调整',
};

test('adjust：成功后库存流水输入与审计均带 before/after', async () => {
  const { service, logs, stockInputs } = build({ id: 42n, name: '测试商品' });
  const result = await service.create(dto, operator as never);
  assert.deepEqual(result, { afterQty: '12.00' });
  assert.equal(stockInputs.length, 1);
  assert.equal(stockInputs[0]?.productId, 42n);
  assert.equal(stockInputs[0]?.changeQty, '2');
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.targetId, 42n);
  assert.deepEqual(logs[0]?.detail, {
    before: { qty: '10.00' },
    after: { qty: '12.00' },
    changeQty: '2',
    reason: '破损',
    remark: '测试调整',
  });
});

test('adjust：拼接后的流水备注超过 200 字符 → VALIDATION_FAILED，不写库存', async () => {
  const { service, stockInputs } = build({ id: 42n, name: '测试商品' });
  await assert.rejects(
    () => service.create({ ...dto, remark: 'x'.repeat(194) }, operator as never),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.VALIDATION.FAILED,
  );
  assert.equal(stockInputs.length, 0);
});

test('adjust：商品不存在 → PRODUCT_NOT_FOUND，不调库存写入', async () => {
  const { service, logs, stockInputs } = build(null);
  await assert.rejects(() => service.create(dto, operator as never), (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.NOT_FOUND);
  assert.equal(stockInputs.length, 0);
  assert.equal(logs.length, 0);
});

test('adjust：数量为 0 → VALIDATION_FAILED，不开事务', async () => {
  const { service } = build({ id: 42n, name: '测试商品' });
  await assert.rejects(
    () => service.create({ ...dto, changeQty: '0' }, operator as never),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.VALIDATION.FAILED,
  );
});
