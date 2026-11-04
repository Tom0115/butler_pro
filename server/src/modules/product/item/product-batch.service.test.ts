import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { ProductBatchService } from './product-batch.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';

/**
 * 批量改分类/启停的「只写真变化行」（2026-11-04 商品域审查 F4）：
 * 未变的行不能白涨 version，否则别人开着的编辑表单保存时撞假冲突；
 * 审计与返回值只记实际变更的 id（坑 141/164）。
 */

type LogEntry = Record<string, unknown>;
const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

function makeService(opts: {
  category?: { id: bigint } | null;
  changed?: Array<{ id: bigint }>;
  logs: LogEntry[];
}) {
  const calls: Array<Record<string, unknown>> = [];
  const prisma = {
    category: {
      findUnique: async () => opts.category ?? null,
    },
    product: {
      updateManyAndReturn: async (args: Record<string, unknown>) => {
        calls.push(args);
        return opts.changed ?? [];
      },
    },
  };
  const service = new ProductBatchService(
    prisma as unknown as PrismaService,
    {} as unknown as InventoryService,
    { log: async (e: LogEntry) => opts.logs.push(e) } as unknown as OperationLogService,
  );
  return { service, calls };
}

describe('batchCategory 只写变化行', () => {
  it('移到未分类：where 用 NOT(categoryId=null) 只命中当前有分类的行', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [{ id: 2n }, { id: 5n }], logs });
    const r = await service.batchCategory({ ids: [1, 2, 5], categoryId: null }, operator, IP);
    assert.deepEqual(r, { updated: 2 });
    assert.deepEqual(calls[0]!.where, { id: { in: [1n, 2n, 5n] }, NOT: { categoryId: null } });
    // 审计只记真正变更的 id，count 与 ids 同源
    const detail = logs[0]!.detail as { count: number; ids: number[]; categoryId: number | null };
    assert.deepEqual(detail, { count: 2, categoryId: null, ids: [2, 5] });
    assert.match(String(logs[0]!.targetDesc), /2 个/);
  });

  it('移到具体分类：把「当前未分类」显式并进 OR（Prisma 的 not 不含 NULL）', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ category: { id: 9n }, changed: [{ id: 1n }], logs });
    await service.batchCategory({ ids: [1, 2], categoryId: 9 }, operator, IP);
    assert.deepEqual(calls[0]!.where, {
      id: { in: [1n, 2n] },
      OR: [{ categoryId: null }, { categoryId: { not: 9n } }],
    });
    assert.deepEqual(calls[0]!.data, { categoryId: 9n, version: { increment: 1 } });
  });

  it('目标分类不存在 → CATEGORY_NOT_FOUND，不触商品表', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ category: null, logs });
    await assert.rejects(
      () => service.batchCategory({ ids: [1], categoryId: 9 }, operator, IP),
      (e: unknown) =>
        e instanceof Error && (e as { bizCode?: string }).bizCode === ERR.PRODUCT.CATEGORY_NOT_FOUND,
    );
    assert.equal(calls.length, 0);
  });
});

describe('batchStatus 只写变化行', () => {
  it('where 带 status != 目标值，返回与审计只记实际变更的行', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [{ id: 3n }], logs });
    const r = await service.batchStatus({ ids: [3, 4], status: 'disabled' }, operator, IP);
    assert.deepEqual(r, { updated: 1 });
    assert.deepEqual(calls[0]!.where, { id: { in: [3n, 4n] }, status: { not: 'disabled' } });
    assert.deepEqual(calls[0]!.data, { status: 'disabled', version: { increment: 1 } });
    const detail = logs[0]!.detail as { count: number; ids: number[]; status: string };
    assert.deepEqual(detail, { count: 1, status: 'disabled', ids: [3] });
  });
});
