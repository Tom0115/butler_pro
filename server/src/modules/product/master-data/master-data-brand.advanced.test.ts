import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { MasterDataBrandService } from './master-data-brand.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

/**
 * 品牌域高级能力单测（引用可见性 / 批量，纯逻辑不连库）。
 * 重点看守不变量：
 * 1. list 的 productCount 按当页 id 一次 groupBy，未引用品牌记 0；
 * 2. 批量删除：被引用/不存在的跳过并回报，只删可删行；deleted 取 deleteMany 的 count；
 * 3. 批量删除的「锁定即真相」：事务内按 id 升序 FOR NO KEY UPDATE 锁读，锁不到的行补进 skipped——
 *    deleted + skipped.length === attempted 恒成立（并发双删时也不会出现 {deleted:0, skipped:[]}）；
 * 4. 批量启停：updateManyAndReturn 同时 version 自增（让旧版本编辑失效），审计 detail.ids
 *    只记真正变更的行（勾了 3 个只改 2 个时，未变的那个不能进日志）。
 */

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

// ---------------- list：引用商品数 ----------------

describe('list 引用商品数', () => {
  it('按当页 id groupBy 计数，未引用品牌记 0，且 status 透传 where', async () => {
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
      product: {
        groupBy: async () => [{ brandId: 1n, _count: { _all: 3 } }],
      },
      // list 的 rows/total 现在走只读 RepeatableRead 快照事务（数组形式），桩把同一批查询并发执行即可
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
    assert.equal(r.list[0]!.productCount, 3);
    assert.equal(r.list[1]!.productCount, 0);
    assert.deepEqual(captured.where, { status: BRAND_STATUS.DISABLED });
    // rows 与 total 必须来自同一个只读快照（RepeatableRead），否则并发写会给出「total 说还有、list 空」的自相矛盾
    assert.equal(txCalls.length, 1);
    assert.equal(txCalls[0]!.opCount, 2);
    assert.equal(txCalls[0]!.opts?.isolationLevel, 'RepeatableRead');
  });
});

// ---------------- 品牌拼音/首字母搜索 ----------------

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

// ---------------- batchStatus ----------------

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
          // 勾了 3 个，其中 3 已是停用态、不进 where → RETURNING 只回 1/2
          return [{ id: 1n }, { id: 2n }];
        },
        // 没改的行要回查是否存在：3 还在 → already（本来就是目标状态）
        findMany: async () => [{ id: 3n }],
      },
      // 批量启停的写与审计同事务：桩把同一套 brand 委托透传进事务
      $transaction: async (fn: (tx: Record<string, unknown>) => Promise<unknown>) =>
        fn({ brand: prisma.brand }),
    };
    const service = makeService(prisma, logs);
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: BRAND_STATUS.DISABLED },
      operator,
      IP,
    );
    // 未改的行要说清「为什么没改」：3 还在库里 → already
    assert.deepEqual(r, { updated: 2, skipped: [{ id: 3, reason: 'already' }] });
    // 只更新状态需变化的行：where 必须排除已是目标状态的行
    assert.deepEqual(captured.where?.status, { not: BRAND_STATUS.DISABLED });
    assert.deepEqual(captured.data, { status: BRAND_STATUS.DISABLED, version: { increment: 1 } });
    // 只取 id 回来写审计（整行返回没必要）
    assert.deepEqual(captured.select, { id: true });
    assert.equal(logs[0]!.targetDesc, '品牌批量停用（2 个）');
    // 审计的 ids 必须是这次真正改动的行，未变的 3 不能出现
    assert.deepEqual((logs[0]!.detail as { ids: number[] }).ids, [1, 2]);
    assert.equal((logs[0]!.detail as { skipped: number }).skipped, 1);
  });

  it('勾了但库里已不存在的行 → skipped.reason = missing（前端据此提示刷新）', async () => {
    const prisma = {
      brand: {
        updateManyAndReturn: async () => [{ id: 1n }],
        // 2、3 都查不到：行已被并发删除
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

// ---------------- batchDelete ----------------

/** 记录审计调用时是否带 { tx }——删除与留痕同事务是硬约束，mock 必须能看见第二个参数 */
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
        // 引用预检走 groupBy：计数直接进 skipped 的 reason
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
        [2, '已被 2 个商品引用'],
        [3, '不存在或已被删除'],
      ],
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: Array<{ id: number; name: string }>;
      skipped: unknown[];
    };
    // 三个数必须能对上账：入参 3 = 删 1 + 跳过 2
    assert.equal(detail.attempted, 3);
    assert.equal(detail.deleted, 1);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
    // 审计记的是「本次尝试删除的行 + 名字」：行删掉后名字就再也查不到了
    assert.deepEqual(detail.candidates, [{ id: 1, name: '可删牌' }]);
    // 断言的第二参数是事务句柄：审计与删除必须同一事务，否则进程中断会「删了但无痕」
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
  });

  it('全部被跳过（0 删除）也留痕，且审计同样在事务内（写库失败不许静默成功）', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    // 0 删除分支只有审计 + 回填，没有业务写，事务句柄是空壳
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
        [2, '已被 1 个商品引用'],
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
    // candidates 只记真正锁到手的行（删掉的就是这些）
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
