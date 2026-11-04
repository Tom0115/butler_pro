import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { MasterDataBrandService } from './master-data-brand.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

/**
 * 品牌域高级能力单测（引用可见性 / 批量 / 合并，纯逻辑不连库）。
 * 重点看守不变量：
 * 1. list 的 productCount 按当页 id 一次 groupBy，未引用品牌记 0；
 * 2. 批量删除：被引用/不存在的跳过并回报，只删可删行；deleted 取 deleteMany 的 count
 *    （并发下另一路先删时本路删 0 行），审计记 candidates = 尝试删除的行 + 名字；
 * 3. 批量启停：updateManyAndReturn 同时 version 自增（让旧版本编辑失效），审计 detail.ids
 *    只记真正变更的行（勾了 3 个只改 2 个时，未变的那个不能进日志）；
 * 4. 合并：源=目标入口即拒；源/目标不存在拒绝；成功时先迁移商品再删源并写审计；
 *    源版本 CAS 落空 → BRAND_VERSION_CONFLICT（事务内抛出即回滚）。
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
      },
    };
    const service = makeService(prisma, logs);
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: BRAND_STATUS.DISABLED },
      operator,
      IP,
    );
    assert.deepEqual(r, { updated: 2 });
    // 只更新状态需变化的行：where 必须排除已是目标状态的行
    assert.deepEqual(captured.where?.status, { not: BRAND_STATUS.DISABLED });
    assert.deepEqual(captured.data, { status: BRAND_STATUS.DISABLED, version: { increment: 1 } });
    // 只取 id 回来写审计（整行返回没必要）
    assert.deepEqual(captured.select, { id: true });
    assert.equal(logs[0]!.targetDesc, '品牌批量停用（2 个）');
    // 审计的 ids 必须是这次真正改动的行，未变的 3 不能出现
    assert.deepEqual((logs[0]!.detail as { ids: number[] }).ids, [1, 2]);
  });
});

// ---------------- batchDelete ----------------

describe('batchDelete', () => {
  it('被引用/不存在的品牌跳过，只删可删行并回报 skipped', async () => {
    const logs: LogEntry[] = [];
    const deletedIds: bigint[] = [];
    const tx = {
      brand: {
        findMany: async (args: { where: { id: { in: bigint[] } } }) =>
          args.where.id.in.map((id) => ({ id })),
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
    const service = makeService(prisma, logs);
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
    assert.equal(logs[0]!.targetDesc, '品牌批量删除（1 个，跳过 2 个）');
    // 审计记的是「本次尝试删除的行 + 名字」：行删掉后名字就再也查不到了
    assert.deepEqual(
      (logs[0]!.detail as { candidates: Array<{ id: number; name: string }> }).candidates,
      [{ id: 1, name: '可删牌' }],
    );
  });

  it('事务内实际存活少于候选时，deleted 取 count，candidates 只记尝试过的存活行', async () => {
    const logs: LogEntry[] = [];
    const tx = {
      brand: {
        findMany: async () => [{ id: 1n }],
        deleteMany: async () => ({ count: 1 }),
      },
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
    const service = makeService(prisma, logs);
    const r = await service.batchDelete({ ids: [1, 2] }, operator, IP);
    assert.equal(r.deleted, 1);
    assert.deepEqual(
      (logs[0]!.detail as { candidates: Array<{ id: number; name: string }> }).candidates,
      [{ id: 1, name: 'A' }],
    );
    assert.equal(logs[0]!.targetDesc, '品牌批量删除（1 个，跳过 0 个）');
  });

  it('并发下另一路先删掉同一批：count=0 → deleted 0，candidates 仍含尝试行', async () => {
    const logs: LogEntry[] = [];
    const tx = {
      brand: {
        findMany: async () => [{ id: 1n }],
        deleteMany: async () => ({ count: 0 }),
      },
    };
    const prisma = {
      brand: { findMany: async () => [{ id: 1n, name: 'A' }] },
      product: { groupBy: async () => [] },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const service = makeService(prisma, logs);
    const r = await service.batchDelete({ ids: [1] }, operator, IP);
    // 真删几行只能听 count：事务内那次 findMany 看到的是"删除前还活着"
    assert.equal(r.deleted, 0);
    assert.equal(logs[0]!.targetDesc, '品牌批量删除（0 个，跳过 0 个）');
    assert.deepEqual(
      (logs[0]!.detail as { candidates: Array<{ id: number; name: string }> }).candidates,
      [{ id: 1, name: 'A' }],
    );
  });

  it('预检之后、删除瞬间挂上引用（FK 竞态）→ PRODUCT_IN_USE，整批不删', async () => {
    const logs: LogEntry[] = [];
    const tx = {
      brand: {
        findMany: async () => [{ id: 1n }],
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
    const service = makeService(prisma, logs);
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

// ---------------- merge ----------------

function stubMerge(opts: {
  source?: { id: bigint; name: string } | null;
  target?: { id: bigint; name: string; status?: string } | null;
  /** 模拟事务内 FOR SHARE 复检结果：目标在预检后被并发删除/停用 */
  targetLocked?: 'missing' | 'disabled';
  moved?: number;
  deleted?: number;
  stillExists?: boolean;
  logs?: LogEntry[];
  /** 合并唯一性预检命中的商品（非空时 merge 必须整体拒绝，不搬迁任何商品） */
  mergeCollisions?: Array<{ code: string; name: string }>;
  /** 模拟 rekey 撞 products_dup_key_key：raw SQL → P2010 + 23505（F2） */
  rekeyError?: Error;
}) {
  const logs = opts.logs ?? [];
  const calls: string[] = [];
  const lockSqls: string[] = [];
  // $queryRaw 两用：第一次按 id 升序 FOR UPDATE 锁两把品牌行（F1 锁序修复），第二次是合并唯一性预检（2026-11-02）
  let rawCall = 0;
  const tx = {
    $queryRaw: async (q?: { sql?: string }) => {
      rawCall += 1;
      if (rawCall > 1) {
        calls.push('dupPrecheck');
        return opts.mergeCollisions ?? [];
      }
      calls.push('lockBoth');
      lockSqls.push(q?.sql ?? '');
      if (!opts.source) return [];
      const sourceRow = { id: opts.source.id, name: opts.source.name, status: 'enabled' };
      if (opts.targetLocked === 'missing') return [sourceRow];
      if (!opts.target) return [sourceRow];
      const targetRow = {
        id: opts.target!.id,
        name: opts.target!.name,
        status: opts.targetLocked === 'disabled' ? 'disabled' : (opts.target?.status ?? 'enabled'),
      };
      return [sourceRow, targetRow].sort((a, b) => (a.id < b.id ? -1 : 1));
    },
    // 键随品牌改挂的重算语句（dup_key 末段是 brand_id）
    $executeRaw: async () => {
      calls.push('rekey');
      if (opts.rekeyError) throw opts.rekeyError;
      return opts.moved ?? 0;
    },
    product: {
      updateMany: async () => {
        calls.push('updateProducts');
        return { count: opts.moved ?? 0 };
      },
    },
    brand: {
      deleteMany: async () => ({ count: opts.deleted ?? 1 }),
      findUnique: async () => (opts.stillExists === false ? null : { id: 1n }),
    },
  };
  let findCall = 0;
  const prisma = {
    brand: {
      findUnique: async () => {
        findCall += 1;
        return findCall === 1 ? (opts.source ?? null) : (opts.target ?? null);
      },
    },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  return { service: makeService(prisma, logs), logs, calls, lockSqls };
}

describe('merge', () => {
  it('源=目标 → BRAND_MERGE_SAME，不触库', async () => {
    const { service } = stubMerge({});
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 1, sourceVersion: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_MERGE_SAME,
    );
  });

  it('源品牌不存在 → BRAND_NOT_FOUND', async () => {
    const { service } = stubMerge({ source: null, target: { id: 2n, name: 'B' } });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('目标品牌不存在 → BRAND_NOT_FOUND', async () => {
    const { service } = stubMerge({ source: { id: 1n, name: 'A' }, target: null });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('目标品牌已停用 → BRAND_DISABLED（接口层兜底，不把商品并入停用档）', async () => {
    const { service } = stubMerge({
      source: { id: 1n, name: 'A' },
      target: { id: 2n, name: 'B', status: 'disabled' },
    });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_DISABLED,
    );
  });

  it('合并会产生同名同规格（唯一键撞车）→ 整体拒绝，一个商品都不搬', async () => {
    const { service, calls } = stubMerge({
      source: { id: 1n, name: 'A' },
      target: { id: 2n, name: 'B' },
      mergeCollisions: [
        { code: 'P1001', name: '螺丝' },
        { code: 'P1002', name: '垫片' },
      ],
    });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        assert.match(e.bizMessage, /2 个商品/);
        assert.match(e.bizMessage, /P1001 螺丝/);
        return true;
      },
    );
    // 预检在搬迁之前：拒绝时不应出现 updateProducts / rekey
    assert.equal(calls.includes('updateProducts'), false);
    assert.equal(calls.includes('rekey'), false);
  });

  it('目标品牌在事务内被并发删除 → BRAND_NOT_FOUND（P2 锁内复检）', async () => {
    const { service } = stubMerge({
      source: { id: 1n, name: 'A' },
      target: { id: 2n, name: 'B' },
      targetLocked: 'missing',
    });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('目标品牌在事务内被并发停用 → BRAND_DISABLED（P2 锁内复检）', async () => {
    const { service } = stubMerge({
      source: { id: 1n, name: 'A' },
      target: { id: 2n, name: 'B' },
      targetLocked: 'disabled',
    });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_DISABLED,
    );
  });

  it('事务开头按 id 升序 FOR UPDATE 锁两把品牌（与商品写/品牌删除同锁序，防 40P01 死锁）', async () => {
    const { service, calls, lockSqls } = stubMerge({
      source: { id: 7n, name: 'A' },
      target: { id: 3n, name: 'B' },
    });
    await service.merge({ sourceId: 7, targetId: 3, sourceVersion: 0 }, operator, IP);
    assert.equal(calls[0], 'lockBoth');
    assert.equal(lockSqls.length, 1);
    // 锁两条品牌行且用 FOR UPDATE（共享锁挡不住商品写与品牌删除，仍会成环）
    assert.match(lockSqls[0]!, /ORDER BY id/);
    assert.match(lockSqls[0]!, /FOR UPDATE/);
    assert.match(lockSqls[0]!, /brands/);
  });

  it('rekey 撞 raw 唯一冲突（P2010 + 23505）→ NAME_DUPLICATED，而不是 500', async () => {
    const { service } = stubMerge({
      source: { id: 1n, name: 'A' },
      target: { id: 2n, name: 'B' },
      rekeyError: new Prisma.PrismaClientKnownRequestError('unique violation', {
        code: 'P2010',
        clientVersion: '0.0.0-test',
        meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
      }),
    });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 0 }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.NAME_DUPLICATED);
        return true;
      },
    );
  });

  it('成功：先迁移商品再删源，返回迁移数并写审计', async () => {
    const logs: LogEntry[] = [];
    const { service, calls } = stubMerge({
      source: { id: 1n, name: '小米' },
      target: { id: 2n, name: 'Xiaomi' },
      moved: 5,
      deleted: 1,
      logs,
    });
    const r = await service.merge({ sourceId: 1, targetId: 2, sourceVersion: 3 }, operator, IP);
    assert.deepEqual(r, { sourceId: 1, targetId: 2, movedProducts: 5 });
    // 顺序即语义：锁两把品牌（id 升序）→ 唯一性预检（撞了就整体拒绝）→ 搬商品 → 重算 dup_key
    assert.deepEqual(calls, ['lockBoth', 'dupPrecheck', 'updateProducts', 'rekey']);
    assert.equal(logs[0]!.targetDesc, '品牌合并 小米 → Xiaomi');
    assert.equal((logs[0]!.detail as { movedProducts: number }).movedProducts, 5);
  });

  it('源版本 CAS 落空且源仍存在 → BRAND_VERSION_CONFLICT（事务内抛出即回滚）', async () => {
    const { service } = stubMerge({
      source: { id: 1n, name: 'A' },
      target: { id: 2n, name: 'B' },
      deleted: 0,
      stillExists: true,
    });
    await assert.rejects(
      () => service.merge({ sourceId: 1, targetId: 2, sourceVersion: 9 }, operator, IP),
      (e: unknown) =>
        e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT,
    );
  });
});
