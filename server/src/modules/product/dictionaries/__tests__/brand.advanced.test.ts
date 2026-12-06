import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { BrandService } from '../brand.service.js';
import { BrandQueryService } from '../brand-query.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';

type LogEntry = Record<string, unknown>;
const operator = { id: 1n, username: 'tester' } as never;

function makeQueryService(prisma: Record<string, unknown>) {
  return new BrandQueryService(prisma as unknown as PrismaService);
}

function makeService(prisma: Record<string, unknown>, logs: LogEntry[]) {
  const opLog = { log: async (entry: LogEntry) => logs.push(entry) };
  return new BrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    makeQueryService(prisma),
  );
}

describe('list 单条语句查询', () => {
  it('rows+total 由一条「WITH filtered/page/total 三段 CTE」返回，status 参数化，行与 DTO 同形（无 productCount）', async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const prisma = {
      $queryRaw: async (q: { strings: string[]; values: unknown[] }) => {
        calls.push({ text: q.strings.join('?'), values: q.values });
        return [
          { id: 1n, name: '正泰', status: 'enabled', remark: null, createdAt: new Date(), version: 0, total: 2n },
          { id: 2n, name: '德力西', status: 'disabled', remark: null, createdAt: new Date(), version: 0, total: 2n },
        ];
      },
    };
    const service = makeQueryService(prisma);
    const r = await service.list({
      keyword: undefined,
      status: BRAND_STATUS.DISABLED,
      page: 1,
      pageSize: 20,
    });
    assert.equal(r.total, 2);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), ['createdAt', 'id', 'name', 'remark', 'status', 'version']);
    assert.ok(calls[0]!.text.includes('WITH filtered AS'));
    assert.ok(calls[0]!.text.includes('count(*)::bigint AS total FROM filtered'));
    assert.ok(calls[0]!.text.includes('LEFT JOIN page p ON TRUE'));
    assert.ok(calls[0]!.text.includes('status ='));
    assert.deepEqual(calls[0]!.values.slice(-2), [20, 0]);
  });

  it('空页只发一条 SQL：total 取自 LEFT JOIN 保底行并剥掉，不再二次计数', async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const prisma = {
      $queryRaw: async (q: { strings: string[]; values: unknown[] }) => {
        calls.push({ text: q.strings.join('?'), values: q.values });
        return [{ id: null, name: null, status: null, remark: null, createdAt: null, version: null, total: 7n }];
      },
    };
    const service = makeQueryService(prisma);
    const r = await service.list({ keyword: undefined, page: 99, pageSize: 20 });
    assert.deepEqual(r.list, []);
    assert.equal(r.total, 7);
    assert.equal(calls.length, 1);
  });
});

describe('品牌关键字走 searchText', () => {
  it('list 的 keyword 走 parseKeywordQuery 纯 token 单路（不再 ILIKE name），精确/前缀 rank 进 ORDER BY', async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const prisma = {
      $queryRaw: async (q: { strings: string[]; values: unknown[] }) => {
        calls.push({ text: q.strings.join('?'), values: q.values });
        return [];
      },
    };
    const service = makeQueryService(prisma);
    await service.list({ keyword: 'GONGNIU', page: 1, pageSize: 20 });
    assert.ok(calls[0]!.text.includes('search_text LIKE'));
    assert.equal(calls[0]!.text.includes('name ILIKE'), false);
    assert.ok(calls[0]!.values.includes('%gongniu%'));
    assert.ok(calls[0]!.text.includes('name_norm'), 'nameRankSql 的 CASE 进 ORDER BY');
  });

  it('双形态词元：符号词 raw+compact 两 needle（%ab-cd% OR %abcd%），多词元 AND', async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const prisma = {
      $queryRaw: async (q: { strings: string[]; values: unknown[] }) => {
        calls.push({ text: q.strings.join('?'), values: q.values });
        return [];
      },
    };
    const service = makeQueryService(prisma);
    await service.list({ keyword: 'AB-CD 电机', page: 1, pageSize: 20 });
    assert.ok(calls[0]!.values.includes('%ab-cd%'), 'raw needle 保符号');
    assert.ok(calls[0]!.values.includes('%abcd%'), 'compact needle 兜符号变体');
    assert.ok(calls[0]!.values.includes('%电机%'));
    assert.equal(
      calls[0]!.text.split('search_text LIKE').length - 1,
      3,
      'precise 档：符号词 raw+compact 两枚、纯汉字词合一，CTE WHERE 单写（3）',
    );
  });

});

describe('options', () => {
  it('空体全量：findMany 无状态过滤含停用、id desc 排序，searchText 回传前端本地 filter', async () => {
    let args: Record<string, unknown> | undefined;
    const prisma = {
      brand: {
        findMany: async (a: Record<string, unknown>) => {
          args = a;
          return [
            { id: 2n, name: '德力西', status: 'disabled', searchText: '德力西 delixi dlx' },
            { id: 1n, name: '公牛', status: 'enabled', searchText: '公牛 gongniu gn' },
          ];
        },
      },
    };
    const service = makeQueryService(prisma);
    const r = await service.options();
    assert.deepEqual(args, {
      orderBy: { id: 'desc' },
      select: { id: true, name: true, status: true, searchText: true },
    });
    assert.deepEqual(r.list, [
      { id: '2', name: '德力西', status: BRAND_STATUS.DISABLED, searchText: '德力西 delixi dlx' },
      { id: '1', name: '公牛', status: BRAND_STATUS.ENABLED, searchText: '公牛 gongniu gn' },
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
      { ids: ['1', '2', '3'], status: BRAND_STATUS.DISABLED },
      operator,
    );

    assert.deepEqual(r, { updated: 2, skipped: [{ id: '3', reason: 'already' }] });

    assert.deepEqual(captured.where?.status, { not: BRAND_STATUS.DISABLED });
    assert.deepEqual(captured.data, { status: BRAND_STATUS.DISABLED, version: { increment: 1 } });

    assert.deepEqual(captured.select, { id: true });
    assert.equal(logs[0]!.targetDesc, '品牌批量停用（2 个，跳过 1 个）');

    assert.deepEqual((logs[0]!.detail as { ids: string[] }).ids, ['1', '2']);
    assert.deepEqual(
      (logs[0]!.detail as { skipped: Array<{ id: string; reason: string }> }).skipped,
      [{ id: '3', reason: 'already' }],
    );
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
      { ids: ['1', '2', '3'], status: BRAND_STATUS.DISABLED },
      operator,
    );
    assert.deepEqual(r, {
      updated: 1,
      skipped: [
        { id: '2', reason: 'missing' },
        { id: '3', reason: 'missing' },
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
  return new BrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    makeQueryService(prisma),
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
    const r = await service.batchDelete({ ids: ['1', '2', '3'] }, operator);
    assert.equal(r.deleted, 1);
    assert.deepEqual(deletedIds, [1n]);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        ['2', '已被商品引用'],
        ['3', '不存在或已被删除'],
      ],
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: Array<{ id: string; name: string }>;
      skipped: unknown[];
    };

    assert.equal(detail.attempted, 3);
    assert.equal(detail.deleted, 1);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);

    assert.deepEqual(detail.candidates, [{ id: '1', name: '可删牌' }]);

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
    const r = await service.batchDelete({ ids: ['2', '9'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        ['2', '已被商品引用'],
        ['9', '不存在或已被删除'],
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
    const r = await service.batchDelete({ ids: ['1', '2'] }, operator);
    assert.equal(r.deleted, 1);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [['2', '不存在或已被删除']],
    );
    const detail = logs[0]!.detail as { attempted: number; deleted: number; skipped: unknown[] };
    assert.equal(detail.attempted, 2);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);

    assert.deepEqual(
      (logs[0]!.detail as { candidates: Array<{ id: number; name: string }> }).candidates,
      [{ id: '1', name: 'A' }],
    );
  });

  it('并发双删：锁读到 0 行 → deleteMany 收空集，且响应不会给出 {deleted:0, skipped:[]}', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    let deletedIds: bigint[] | null = null;
    const tx = {
      $queryRaw: async () => [],
      product: { groupBy: async () => [] },
      brand: {
        deleteMany: async (args: { where: { id: { in: bigint[] } } }) => {
          deletedIds = args.where.id.in;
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
    const r = await service.batchDelete({ ids: ['1'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [['1', '不存在或已被删除']],
    );
    assert.deepEqual(deletedIds, []);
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
      () => service.batchDelete({ ids: ['1'] }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.IN_USE);
        assert.match(e.message, /本次未删除任何品牌/);
        return true;
      },
    );
  });
});
