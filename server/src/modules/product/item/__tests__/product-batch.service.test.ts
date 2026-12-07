import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { ProductBatchService } from '../product-batch.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';

type LogEntry = Record<string, unknown>;
const operator = { id: 1n, username: 'tester' } as never;

function makeService(opts: {
  category?: { id: bigint } | null;
  changed?: Array<{ id: bigint }>;
  allIds?: bigint[];
  logs: LogEntry[];
}) {
  const calls: Array<Record<string, unknown>> = [];
  const tx = {
    category: { findUnique: async () => opts.category ?? null },
    $queryRaw: async () => (opts.category ? [{ id: opts.category.id }] : []),
    product: {
      updateManyAndReturn: async (args: Record<string, unknown>) => {
        calls.push(args);
        return opts.changed ?? [];
      },

      findMany: async () => (opts.allIds ?? []).map((id) => ({ id })),
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
  };
  const service = new ProductBatchService(
    prisma as unknown as PrismaService,
    { log: async (e: LogEntry) => opts.logs.push(e) } as unknown as OperationLogService,
  );
  return { service, calls };
}

describe('batchCategory 只写变化行', () => {
  it('移到未分类：where 用 NOT(categoryId=null) 只命中当前有分类的行', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [{ id: 2n }, { id: 5n }], logs });
    const r = await service.batchCategory({ ids: ['1', '2', '5'], categoryId: null }, operator);
    assert.equal(r.updated, 2);

    assert.deepEqual(r.skipped, [{ id: '1', reason: 'missing' }]);
    assert.deepEqual(calls[0]!.where, { id: { in: [1n, 2n, 5n] }, NOT: { categoryId: null } });

    const detail = logs[0]!.detail as {
      count: number;
      ids: number[];
      categoryId: number | null;
      skipped: Array<{ id: string; reason: string }>;
    };
    assert.deepEqual(detail, {
      count: 2,
      categoryId: null,
      ids: ['2', '5'],
      skipped: [{ id: '1', reason: 'missing' }],
    });
    assert.match(String(logs[0]!.targetDesc), /2 个，跳过 1 个/);
  });

  it('移到具体分类：把「当前未分类」显式并进 OR（Prisma 的 not 不含 NULL）', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({
      category: { id: 9n },
      changed: [{ id: 1n }],
      logs,
    });
    await service.batchCategory({ ids: ['1', '2'], categoryId: '9' }, operator);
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
      () => service.batchCategory({ ids: ['1'], categoryId: '9' }, operator),
      (e: unknown) =>
        e instanceof Error &&
        (e as { bizCode?: string }).bizCode === ERR.DICTIONARY.CATEGORY_NOT_FOUND,
    );
    assert.equal(calls.length, 0);
  });

  it('skipped 全体按 id 升序：入参乱序且含重复时先去重升序再分类', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [], allIds: [], logs });
    const r = await service.batchCategory({ ids: ['5', '1', '5', '1'], categoryId: null }, operator);
    assert.equal(r.updated, 0);
    assert.deepEqual(calls[0]!.where, { id: { in: [1n, 5n] }, NOT: { categoryId: null } });
    assert.deepEqual(r.skipped, [
      { id: '1', reason: 'missing' },
      { id: '5', reason: 'missing' },
    ]);
  });
});

describe('batchStatus 只写变化行', () => {
  it('入参含重复 id 时去重，不产出重复 skipped', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [{ id: 3n }], logs });
    const r = await service.batchStatus({ ids: ['4', '3', '4', '3'], status: 'disabled' }, operator);
    assert.equal(r.updated, 1);
    assert.deepEqual(calls[0]!.where, { id: { in: [3n, 4n] }, status: { not: 'disabled' } });
    assert.deepEqual(r.skipped, [{ id: '4', reason: 'missing' }]);
  });

  it('where 带 status != 目标值，返回与审计只记实际变更的行', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [{ id: 3n }], logs });
    const r = await service.batchStatus({ ids: ['3', '4'], status: 'disabled' }, operator);
    assert.equal(r.updated, 1);
    assert.deepEqual(r.skipped, [{ id: '4', reason: 'missing' }]);
    assert.deepEqual(calls[0]!.where, { id: { in: [3n, 4n] }, status: { not: 'disabled' } });
    assert.deepEqual(calls[0]!.data, { status: 'disabled', version: { increment: 1 } });
    const detail = logs[0]!.detail as {
      count: number;
      ids: string[];
      status: string;
      skipped: Array<{ id: string; reason: string }>;
    };
    assert.deepEqual(detail, {
      count: 1,
      status: 'disabled',
      ids: ['3'],
      skipped: [{ id: '4', reason: 'missing' }],
    });
  });

  it('skipped 全体按 id 升序：入参乱序时 restIds 先升序再分类', async () => {
    const logs: LogEntry[] = [];
    const { service } = makeService({ changed: [], allIds: [], logs });
    const r = await service.batchStatus({ ids: ['9', '4'], status: 'disabled' }, operator);
    assert.equal(r.updated, 0);
    assert.deepEqual(r.skipped, [
      { id: '4', reason: 'missing' },
      { id: '9', reason: 'missing' },
    ]);
  });
});

interface LockedRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
}

function makeDeleteService(opts: {
  products: Array<{ id: bigint; name: string }>;

  locked: bigint[];
  deletedCount?: number;

  refCounts?: Array<{ productId: bigint; count: number }>;

  recordCounts?: Array<{ productId: bigint; count: number }>;
  stockQty?: Array<{ productId: bigint; qty: string }>;
  logs: LogEntry[];
}) {
  const row = (id: bigint): LockedRow => ({
    id,
    code: `T${id}`,
    name: opts.products.find((p) => p.id === id)?.name ?? '测试商品',
    spec: null,
    aliases: null,
    categoryId: null,
    brandId: null,
    unitId: 1n,
    minStock: null,
    maxStock: null,
    salePrice: '12.50',
    purchasePrice: '8.80',
    status: 'enabled',
    remark: null,
  });
  const tx = {
    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      const sql = strings.join('?');
      if (sql.includes('sales_order_items')) {
        state.sqlOrder.push('refs');
        return (opts.refCounts ?? []).map((r) => ({ productId: r.productId, count: r.count }));
      }
      if (sql.includes('FROM inventories')) {
        state.sqlOrder.push('stock-lock');
        return (opts.stockQty ?? []).map((r) => ({ product_id: r.productId, qty: r.qty }));
      }
      state.sqlOrder.push('products-lock');
      return opts.locked.map(row);
    },
    inventoryRecord: {
      groupBy: async () =>
        (opts.recordCounts ?? []).map((r) => ({
          productId: r.productId,
          _count: { _all: r.count },
        })),
    },
    inventory: {
      findMany: async () => [],
      deleteMany: async (args: { where: { productId: { in: bigint[] } } }) => {
        state.purged.push(...args.where.productId.in);
        return { count: args.where.productId.in.length };
      },
    },
    salesOrderItem: {
      groupBy: async () =>
        (opts.refCounts ?? []).map((r) => ({
          productId: r.productId,
          _count: { _all: r.count },
        })),
    },
    saleReturnItem: { groupBy: async () => [] },
    product: {
      deleteMany: async (args: { where: { id: { in: bigint[] } } }) => ({
        count: opts.deletedCount ?? args.where.id.in.length,
      }),
    },
    operationLog: {
      create: async (args: { data: LogEntry }) => opts.logs.push(args.data),
    },
  };
  const state = {
    txOpts: [] as Array<Record<string, unknown> | undefined>,
    purged: [] as bigint[],
    logInTx: [] as boolean[],
    sqlOrder: [] as string[],
  };
  const empty = async () => [];
  const refs = (opts.refCounts ?? []).map((r) => ({
    productId: r.productId,
    _count: { _all: r.count },
  }));
  const records = (opts.recordCounts ?? []).map((r) => ({
    productId: r.productId,
    _count: { _all: r.count },
  }));
  const prisma = {
    product: { findMany: async () => opts.products },

    inventoryRecord: { groupBy: async () => records },
    inventory: {
      findMany: empty,
      deleteMany: async (args: { where: { productId: { in: bigint[] } } }) => {
        state.purged.push(...args.where.productId.in);
        return { count: args.where.productId.in.length };
      },
    },
    salesOrderItem: { groupBy: async () => refs },
    saleReturnItem: { groupBy: empty },
    $transaction: async (
      cb: (t: unknown) => Promise<unknown>,
      o?: Record<string, unknown>,
    ) => {
      state.txOpts.push(o);
      return cb(tx);
    },
  };
  const opLog = {

    log: async (e: LogEntry, o?: { tx?: unknown }) => {
      state.logInTx.push(o?.tx != null);
      if (o?.tx) {
        await (
          o.tx as { operationLog: { create: (a: unknown) => Promise<unknown> } }
        ).operationLog.create({
          data: e,
        });
        return;
      }
      opts.logs.push(e);
    },
  };
  const service = new ProductBatchService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, state };
}

describe('batchDelete 并发双删的一致性', () => {
  it('锁读时已消失的行进 skipped，deleted + skipped 等于入参数量', async () => {
    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [
        { id: 1n, name: '铅笔' },
        { id: 2n, name: '橡皮' },
        { id: 3n, name: '尺子' },
      ],

      locked: [1n, 2n],
      deletedCount: 2,
      logs,
    });
    const r = await service.batchDelete({ ids: ['1', '2', '3'] }, operator);
    assert.equal(r.deleted, 2);
    assert.deepEqual(r.skipped, [
      { id: '3', name: '#3', reason: '商品不存在或已被删除', reasonCode: 'missing' },
    ]);
    assert.equal(r.deleted + r.skipped.length, 3, 'deleted + skipped 必须等于入参数量');
    assert.deepEqual(
      state.sqlOrder,
      ['products-lock', 'stock-lock', 'refs'],
      '锁序 products → inventories，引用计数收尾',
    );
    assert.deepEqual(state.logInTx, [true], '批次审计与删除同一事务');

    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: Array<Record<string, unknown>>;
      skipped: Array<{ id: string }>;
    };
    assert.equal(detail.attempted, 3);
    assert.equal(detail.deleted, 2);
    assert.deepEqual(
      detail.skipped.map((s) => s.id),
      ['3'],
    );

    assert.deepEqual(detail.candidates, [
      {
        id: '1',
        snapshot: {
          code: 'T1',
          name: '铅笔',
          spec: null,
          aliases: null,
          categoryId: null,
          brandId: null,
          brandName: null,
          unitId: '1',
          minStock: null,
          maxStock: null,
          salePrice: '12.50',
          purchasePrice: '8.80',
          status: 'enabled',
          remark: null,
        },
      },
      {
        id: '2',
        snapshot: {
          code: 'T2',
          name: '橡皮',
          spec: null,
          aliases: null,
          categoryId: null,
          brandId: null,
          brandName: null,
          unitId: '1',
          minStock: null,
          maxStock: null,
          salePrice: '12.50',
          purchasePrice: '8.80',
          status: 'enabled',
          remark: null,
        },
      },
    ]);
  });

  it('全部在事务内消失（另一路已删完）→ 0 删除但每行都有解释，且不白跑 purge', async () => {
    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [{ id: 5n, name: '笔记本' }],
      locked: [],
      logs,
    });
    const r = await service.batchDelete({ ids: ['5'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(r.skipped, [
      { id: '5', name: '#5', reason: '商品不存在或已被删除', reasonCode: 'missing' },
    ]);
    assert.deepEqual(state.purged, [], '没有活着的行时不该清库存');
    assert.deepEqual(
      state.sqlOrder,
      ['products-lock'],
      '无活行时不该再锁库存、不查引用',
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: unknown[];
    };
    assert.equal(detail.attempted, 1);
    assert.deepEqual(detail.candidates, [], '一行都没删时不该有快照');
  });

  it('库存非 0 进 skipped（has_stock），复用 lockExistingStockRows 的库存 Map', async () => {
    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [{ id: 1n, name: '铅笔' }],
      locked: [1n],
      stockQty: [{ productId: 1n, qty: '3.00' }],
      logs,
    });
    const r = await service.batchDelete({ ids: ['1'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(r.skipped, [
      { id: '1', name: '铅笔', reason: '仍有库存（3.00）且有出入库流水', reasonCode: 'has_stock' },
    ]);
    assert.deepEqual(state.purged, [], '有库存的行不能清库存');
  });

  it('删除事务带超时 options（第二参）', async () => {
    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [{ id: 1n, name: '铅笔' }],
      locked: [1n],
      logs,
    });
    await service.batchDelete({ ids: ['1'] }, operator);
    assert.equal(state.txOpts.length, 1);
    assert.equal(typeof state.txOpts[0]?.timeout, 'number');
    assert.equal(typeof state.txOpts[0]?.maxWait, 'number');
  });

  it('skip 原因带计数（流水数 / 引用数），且全被拒时照样留一条日志', async () => {

    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [
        { id: 1n, name: '铅笔' },
        { id: 2n, name: '橡皮' },
      ],
      locked: [1n, 2n],
      recordCounts: [{ productId: 1n, count: 3 }],
      refCounts: [{ productId: 2n, count: 4 }],
      logs,
    });
    const r = await service.batchDelete({ ids: ['1', '2'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(r.skipped, [
      { id: '1', name: '铅笔', reason: '已有 3 条出入库流水', reasonCode: 'has_records' },
      { id: '2', name: '橡皮', reason: '已被 4 条单据明细引用（销售/退货）', reasonCode: 'referenced' },
    ]);
    assert.deepEqual(
      state.sqlOrder,
      ['products-lock', 'stock-lock', 'refs'],
      '锁全部候选行后再复核引用（FOR UPDATE 挡住并发新增明细）',
    );
    assert.deepEqual(
      state.logInTx,
      [true],
      '全被拒的 0 删除日志也要进事务（2026-11-06：日志写不进去就不许报成功）',
    );
    assert.equal(logs.length, 1);
  });

  it('skipped 全体按 id 升序：missing id 大于 in-use id 时不得按「先 missing 后 in-use」分段输出', async () => {
    const logs: LogEntry[] = [];
    const { service } = makeDeleteService({
      products: [{ id: 1n, name: '铅笔' }],
      locked: [1n],
      stockQty: [{ productId: 1n, qty: '3.00' }],
      logs,
    });
    const r = await service.batchDelete({ ids: ['1', '3'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(r.skipped, [
      { id: '1', name: '铅笔', reason: '仍有库存（3.00）且有出入库流水', reasonCode: 'has_stock' },
      { id: '3', name: '#3', reason: '商品不存在或已被删除', reasonCode: 'missing' },
    ]);
  });
});
