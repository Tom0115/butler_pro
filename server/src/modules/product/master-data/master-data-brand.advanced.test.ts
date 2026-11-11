import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { MasterDataBrandService } from './master-data-brand.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

type LogEntry = Record<string, unknown>;
const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

function makeService(prisma: Record<string, unknown>, logs: LogEntry[]) {
  const opLog = { log: async (entry: LogEntry) => logs.push(entry) };
  return new MasterDataBrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
}

describe('list 分页同快照', () => {
  it('rows/total 走同一只读快照事务，status 透传 where，行与 DTO 同形（无 productCount）', async () => {
    const captured: { where?: Record<string, unknown> } = {};
    const txCalls: { opCount: number; opts?: { isolationLevel?: string } }[] = [];
    const prisma = {
      brand: {
        findMany: async (args: { where?: Record<string, unknown> }) => {
          captured.where = args.where;
          return [
            { id: 1n, name: '正泰', status: 'enabled', remark: null, createdAt: new Date(), version: 0 },
            { id: 2n, name: '德力西', status: 'disabled', remark: null, createdAt: new Date(), version: 0 },
          ];
        },
        count: async () => 2,
      },

      $transaction: async (ops: Promise<unknown>[], opts?: { isolationLevel?: string }) => {
        txCalls.push({ opCount: ops.length, opts });
        return Promise.all(ops);
      },
    };
    const service = makeService(prisma, []);
    const r = await service.list({
      keyword: undefined,
      status: BRAND_STATUS.DISABLED,
      page: 1,
      pageSize: 20,
    });
    assert.equal(r.total, 2);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), ['createdAt', 'id', 'name', 'remark', 'status', 'version']);
    assert.deepEqual(captured.where, { status: BRAND_STATUS.DISABLED });

    assert.equal(txCalls.length, 1);
    assert.equal(txCalls[0]!.opCount, 2);
    assert.equal(txCalls[0]!.opts?.isolationLevel, 'RepeatableRead');
  });
});

describe('品牌关键字走 searchToken', () => {
  it('list 的 keyword 同时匹配 searchToken 与 name（兜底旧行）', async () => {
    const captured: { where?: Record<string, unknown> } = {};
    const prisma = {
      brand: {
        findMany: async (args: { where?: Record<string, unknown> }) => {
          captured.where = args.where;
          return [];
        },
        count: async () => 0,
      },
      product: { groupBy: async () => [] },
      $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    };
    const service = makeService(prisma, []);
    await service.list({ keyword: 'GONGNIU', page: 1, pageSize: 20 });
    assert.deepEqual(captured.where, {
      OR: [
        { searchToken: { contains: 'gongniu' } },
        { name: { contains: 'gongniu', mode: 'insensitive' } },
      ],
    });
  });

  it('options 按 token 过滤，并把 searchToken 回传给前端本地 filter', async () => {
    const captured: { where?: Record<string, unknown> } = {};
    const prisma = {
      brand: {
        findMany: async (args: { where?: Record<string, unknown> }) => {
          captured.where = args.where;
          return [{ id: 1n, name: '公牛', status: 'enabled', searchToken: '公牛 gongniu gn' }];
        },
      },
    };
    const service = makeService(prisma, []);
    const r = await service.options('gn');
    assert.deepEqual(captured.where, {
      OR: [
        { searchToken: { contains: 'gn' } },
        { name: { contains: 'gn', mode: 'insensitive' } },
      ],
    });
    assert.deepEqual(r.list, [
      { id: 1, name: '公牛', status: BRAND_STATUS.ENABLED, searchToken: '公牛 gongniu gn' },
    ]);
  });
});

describe('batchStatus', () => {
  it('updateManyAndReturn 同时 version 自增，审计只记真正变更的 id', async () => {
    const captured: {
      data?: Record<string, unknown>;
      where?: Record<string, unknown>;
      select?: Record<string, unknown>;
    } = {};
    const logs: LogEntry[] = [];
    const prisma = {
      brand: {
        updateManyAndReturn: async (args: {
          data?: Record<string, unknown>;
          where?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          captured.data = args.data;
          captured.where = args.where;
          captured.select = args.select;

          return [{ id: 1n }, { id: 2n }];
        },

        findMany: async () => [{ id: 3n }],
      },

      $transaction: async (fn: (tx: Record<string, unknown>) => Promise<unknown>) =>
        fn({ brand: prisma.brand }),
    };
    const service = makeService(prisma, logs);
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: BRAND_STATUS.DISABLED },
      operator,
      IP,
    );

    assert.deepEqual(r, { updated: 2, skipped: [{ id: 3, reason: 'already' }] });

    assert.deepEqual(captured.where?.status, { not: BRAND_STATUS.DISABLED });
    assert.deepEqual(captured.data, { status: BRAND_STATUS.DISABLED, version: { increment: 1 } });

    assert.deepEqual(captured.select, { id: true });
    assert.equal(logs[0]!.targetDesc, '品牌批量停用（2 个）');

    assert.deepEqual((logs[0]!.detail as { ids: number[] }).ids, [1, 2]);
    assert.equal((logs[0]!.detail as { skipped: number }).skipped, 1);
  });

  it('勾了但库里已不存在的行 → skipped.reason = missing（前端据此提示刷新）', async () => {
    const prisma = {
      brand: {
        updateManyAndReturn: async () => [{ id: 1n }],

        findMany: async () => [],
      },
      $transaction: async (fn: (tx: Record<string, unknown>) => Promise<unknown>) =>
        fn({ brand: prisma.brand }),
    };
    const service = makeService(prisma, []);
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: BRAND_STATUS.DISABLED },
      operator,
      IP,
    );
    assert.deepEqual(r, {
      updated: 1,
      skipped: [
        { id: 2, reason: 'missing' },
        { id: 3, reason: 'missing' },
      ],
    });
  });
});

function makeServiceWithOpts(
  prisma: Record<string, unknown>,
  logs: LogEntry[],
  optsSeen: Array<{ tx?: unknown } | undefined>,
) {
  const opLog = {
    log: async (entry: LogEntry, opts?: { tx?: unknown }) => {
      logs.push(entry);
      optsSeen.push(opts);
    },
  };
  return new MasterDataBrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
}

describe('batchDelete', () => {
  it('被引用/不存在的品牌跳过，只删可删行，审计带 attempted 且与删除同事务', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const deletedIds: bigint[] = [];
    const tx = {
      $queryRaw: async () => [{ id: 1n, name: '可删牌' }],
      product: { groupBy: async () => [] },
      brand: {
        deleteMany: async (args: { where: { id: { in: bigint[] } } }) => {
          deletedIds.push(...args.where.id.in);
          return { count: args.where.id.in.length };
        },
      },
    };
    const prisma = {
      brand: {
        findMany: async () => [
          { id: 1n, name: '可删牌' },
          { id: 2n, name: '在用牌' },
        ],
      },
      product: {

        groupBy: async () => [{ brandId: 2n, _count: { _all: 2 } }],
      },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [1, 2, 3] }, operator, IP);
    assert.equal(r.deleted, 1);
    assert.deepEqual(deletedIds, [1n]);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        [2, '已被商品引用'],
        [3, '不存在或已被删除'],
      ],
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: Array<{ id: number; name: string }>;
      skipped: unknown[];
    };

    assert.equal(detail.attempted, 3);
    assert.equal(detail.deleted, 1);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);

    assert.deepEqual(detail.candidates, [{ id: 1, name: '可删牌' }]);

    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
  });

  it('全部被跳过（0 删除）也留痕，且审计同样在事务内（写库失败不许静默成功）', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];

    const tx = {};
    const prisma = {
      brand: { findMany: async () => [{ id: 2n, name: '在用牌' }] },
      product: { groupBy: async () => [{ brandId: 2n, _count: { _all: 1 } }] },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [2, 9] }, operator, IP);
    assert.equal(r.deleted, 0);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        [2, '已被商品引用'],
        [9, '不存在或已被删除'],
      ],
    );
    const detail = logs[0]!.detail as { attempted: number; deleted: number; skipped: unknown[] };
    assert.equal(detail.attempted, 2);
    assert.equal(detail.deleted, 0);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
    assert.ok(optsSeen[0]?.tx, '0 删除的审计也必须在事务内，否则 opLog 吞错后「报成功但无痕」');
  });

  it('锁读只拿到部分候选：锁不到的行补进 skipped，deleted + skipped = attempted', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const tx = {
      $queryRaw: async () => [{ id: 1n, name: 'A' }],
      product: { groupBy: async () => [] },
      brand: { deleteMany: async () => ({ count: 1 }) },
    };
    const prisma = {
      brand: {
        findMany: async () => [
          { id: 1n, name: 'A' },
          { id: 2n, name: 'B' },
        ],
      },
      product: { groupBy: async () => [] },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [1, 2] }, operator, IP);
    assert.equal(r.deleted, 1);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [[2, '不存在或已被删除']],
    );
    const detail = logs[0]!.detail as { attempted: number; deleted: number; skipped: unknown[] };
    assert.equal(detail.attempted, 2);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);

    assert.deepEqual(
      (logs[0]!.detail as { candidates: Array<{ id: number; name: string }> }).candidates,
      [{ id: 1, name: 'A' }],
    );
  });

  it('并发双删：锁读到 0 行 → 不白调 deleteMany，且响应不会给出 {deleted:0, skipped:[]}', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    let deleteCalled = false;
    const tx = {
      $queryRaw: async () => [],
      product: { groupBy: async () => [] },
      brand: {
        deleteMany: async () => {
          deleteCalled = true;
          return { count: 0 };
        },
      },
    };
    const prisma = {
      brand: { findMany: async () => [{ id: 1n, name: 'A' }] },
      product: { groupBy: async () => [] },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [1] }, operator, IP);
    assert.equal(r.deleted, 0);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [[1, '不存在或已被删除']],
    );
    assert.equal(deleteCalled, false);
    const detail = logs[0]!.detail as { attempted: number; deleted: number; skipped: unknown[] };
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
  });

  it('预检之后、删除瞬间挂上引用（FK 竞态）→ PRODUCT_IN_USE，整批不删', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const tx = {
      $queryRaw: async () => [{ id: 1n, name: 'A' }],
      product: { groupBy: async () => [] },
      brand: {
        deleteMany: async () => {
          throw new Prisma.PrismaClientKnownRequestError('fk', {
            code: 'P2003',
            clientVersion: 'test',
          });
        },
      },
    };
    const prisma = {
      brand: { findMany: async () => [{ id: 1n, name: 'A' }] },
      product: { groupBy: async () => [] },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    await assert.rejects(
      () => service.batchDelete({ ids: [1] }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.IN_USE);
        assert.match(e.message, /本次未删除任何品牌/);
        return true;
      },
    );
  });
});
