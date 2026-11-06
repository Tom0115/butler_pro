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
  allIds?: bigint[];
  logs: LogEntry[];
}) {
  const calls: Array<Record<string, unknown>> = [];
  const tx = {
    category: { findUnique: async () => opts.category ?? null },
    product: {
      updateManyAndReturn: async (args: Record<string, unknown>) => {
        calls.push(args);
        return opts.changed ?? [];
      },
      // 未被改到的行：默认全「不存在」，用例可显式给 allIds 模拟「本来就是目标状态」
      findMany: async () => (opts.allIds ?? []).map((id) => ({ id })),
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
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
    assert.equal(r.updated, 2);
    // 没改到的 1 号行默认「库里已不存在」→ 逐行交代 missing（2026-11-06 起批量回报带 skipped）
    assert.deepEqual(r.skipped, [{ id: 1, reason: 'missing' }]);
    assert.deepEqual(calls[0]!.where, { id: { in: [1n, 2n, 5n] }, NOT: { categoryId: null } });
    // 审计只记真正变更的 id，count 与 ids 同源
    const detail = logs[0]!.detail as {
      count: number;
      ids: number[];
      categoryId: number | null;
    };
    assert.deepEqual(detail, { count: 2, categoryId: null, ids: [2, 5], skipped: 1 });
    assert.match(String(logs[0]!.targetDesc), /2 个/);
  });

  it('移到具体分类：把「当前未分类」显式并进 OR（Prisma 的 not 不含 NULL）', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({
      category: { id: 9n },
      changed: [{ id: 1n }],
      logs,
    });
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
        e instanceof Error &&
        (e as { bizCode?: string }).bizCode === ERR.PRODUCT.CATEGORY_NOT_FOUND,
    );
    assert.equal(calls.length, 0);
  });
});

describe('batchStatus 只写变化行', () => {
  it('where 带 status != 目标值，返回与审计只记实际变更的行', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = makeService({ changed: [{ id: 3n }], logs });
    const r = await service.batchStatus({ ids: [3, 4], status: 'disabled' }, operator, IP);
    assert.equal(r.updated, 1);
    assert.deepEqual(r.skipped, [{ id: 4, reason: 'missing' }]);
    assert.deepEqual(calls[0]!.where, { id: { in: [3n, 4n] }, status: { not: 'disabled' } });
    assert.deepEqual(calls[0]!.data, { status: 'disabled', version: { increment: 1 } });
    const detail = logs[0]!.detail as { count: number; ids: number[]; status: string };
    assert.deepEqual(detail, { count: 1, status: 'disabled', ids: [3], skipped: 1 });
  });
});

// ---- 批量删除：并发双删时「少掉的那个」必须被解释（2026-11-04 商品域审查 F2/F3）----
// 预检在事务外：A、B 两路同时删除 [1,2,3]，A 先提交。
// 进事务后内核先锁库存行、再 FOR NO KEY UPDATE 锁读商品：3 已被提交删除 → 锁不到 → vanished；
// 1、2 锁到手的行 deleteMany 必全中。此前是普通 findMany（看得见对方未提交的活行）+ deleteMany
// 等锁后 count=0，算出的 vanished 为空 → 响应 {deleted:0, skipped:[]}，deleted + skipped 小于入参。

// 锁读返回的行：金额/数量列是 raw SQL 的 ::text（服务端再归一成 Decimal）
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
  // 锁读真正拿到的行（对方先提交的行不在这里）
  locked: bigint[];
  deletedCount?: number;
  // 预检里「被引用」的计数：productId → 引用行数
  refCounts?: Array<{ productId: bigint; count: number }>;
  // 预检里「有流水」的计数
  recordCounts?: Array<{ productId: bigint; count: number }>;
  logs: LogEntry[];
}) {
  const row = (id: bigint): LockedRow => ({
    id,
    code: `T${id}`,
    name: '测试商品',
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
    $queryRaw: async () => opts.locked.map(row),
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
    lockCalls: 0,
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
    // groupBy 而不是 findMany({ distinct })：后者是内存去重（坑 172）
    inventoryRecord: { groupBy: async () => records },
    inventory: { findMany: empty },
    salesOrderItem: { groupBy: async () => refs },
    purchaseItem: { groupBy: empty },
    saleReturnItem: { groupBy: empty },
    stocktakingItem: { groupBy: empty },
    $transaction: async (
      cb: (t: unknown) => Promise<unknown>,
      o?: Record<string, unknown>,
    ) => {
      state.txOpts.push(o);
      return cb(tx);
    },
  };
  const inventory = {
    lockStockRows: async () => {
      state.lockCalls += 1;
      return new Map<string, string>();
    },
    purgeZeroStock: async (_tx: unknown, ids: bigint[]) => {
      state.purged.push(...ids);
      return ids.length;
    },
  };
  const opLog = {
    // 两个分支如实模拟：带 tx 走调用方事务（失败即抛），不带 tx 走连接池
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
    inventory as unknown as InventoryService,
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
      // 3 号在另一路并发删除里先提交了，锁不到
      locked: [1n, 2n],
      deletedCount: 2,
      logs,
    });
    const r = await service.batchDelete({ ids: [1, 2, 3] }, operator, IP);
    assert.equal(r.deleted, 2);
    assert.deepEqual(r.skipped, [{ id: 3, name: '尺子', reason: '不存在或已被删除' }]);
    assert.equal(r.deleted + r.skipped.length, 3, 'deleted + skipped 必须等于入参数量');
    assert.equal(state.lockCalls, 1, '内核第一步必须锁库存行（锁序 inventories → products）');
    assert.deepEqual(state.logInTx, [true], '批次审计与删除同一事务');
    // 审计里同时能看到「真删了哪两行」与「3 号是并发消失的」
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: Array<Record<string, unknown>>;
      skipped: Array<{ id: number }>;
    };
    assert.equal(detail.attempted, 3);
    assert.equal(detail.deleted, 2);
    assert.deepEqual(
      detail.skipped.map((s) => s.id),
      [3],
    );
    // 批量删除也带成本价与规格：价格史随商品级联删除后，只能靠这两行追溯
    assert.deepEqual(detail.candidates, [
      {
        id: 1,
        code: 'T1',
        name: '测试商品',
        spec: null,
        unitId: 1,
        salePrice: '12.5',
        purchasePrice: '8.8',
      },
      {
        id: 2,
        code: 'T2',
        name: '测试商品',
        spec: null,
        unitId: 1,
        salePrice: '12.5',
        purchasePrice: '8.8',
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
    const r = await service.batchDelete({ ids: [5] }, operator, IP);
    assert.equal(r.deleted, 0);
    assert.deepEqual(r.skipped, [{ id: 5, name: '笔记本', reason: '不存在或已被删除' }]);
    assert.deepEqual(state.purged, [], '没有活着的行时不该清库存');
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: unknown[];
    };
    assert.equal(detail.attempted, 1);
    assert.deepEqual(detail.candidates, [], '一行都没删时不该有快照');
  });

  it('删除事务带 businessTxOptions（第二参）', async () => {
    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [{ id: 1n, name: '铅笔' }],
      locked: [1n],
      logs,
    });
    await service.batchDelete({ ids: [1] }, operator, IP);
    assert.equal(state.txOpts.length, 1);
    assert.equal(typeof state.txOpts[0]?.timeout, 'number');
    assert.equal(typeof state.txOpts[0]?.maxWait, 'number');
  });

  it('skip 原因带计数（流水数 / 引用数），且全被拒时照样留一条日志', async () => {
    // 2026-11-04 F1：groupBy 顺手拿到的计数必须用起来——用户第一个问题就是「被多少张单占着」；
    // 而「点过批量删除、全被拒」若不留日志，事后查不到这个人试过什么
    const logs: LogEntry[] = [];
    const { service, state } = makeDeleteService({
      products: [
        { id: 1n, name: '铅笔' },
        { id: 2n, name: '橡皮' },
      ],
      locked: [],
      recordCounts: [{ productId: 1n, count: 3 }],
      refCounts: [{ productId: 2n, count: 4 }],
      logs,
    });
    const r = await service.batchDelete({ ids: [1, 2] }, operator, IP);
    assert.equal(r.deleted, 0);
    assert.deepEqual(r.skipped, [
      { id: 1, name: '铅笔', reason: '已有 3 条出入库流水或单据记录' },
      { id: 2, name: '橡皮', reason: '已被 4 条单据明细引用（销售/进货/退货/盘点）' },
    ]);
    assert.equal(state.lockCalls, 0, '没有可删的行就不该锁商品行');
    assert.deepEqual(
      state.logInTx,
      [true],
      '全被拒的 0 删除日志也要进事务（2026-11-06：日志写不进去就不许报成功）',
    );
    assert.equal(logs.length, 1);
  });
});
