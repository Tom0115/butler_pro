import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { BrandService } from '../brand.service.js';
import { BrandQueryService } from '../brand-query.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { buildBrandSearchText } from '../brand-search-text.js';

type LogEntry = Record<string, unknown>;

function stubService(opts: {
  before?: { name: string; status: string; remark?: string | null; version?: number } | null;
  referenced?: { id: bigint } | null;
  deleteMany?: () => Promise<{ count: number }>;
  afterDeleteFind?: { id: bigint; version: number } | null;
  captured?: { where?: Record<string, unknown> };
  logs?: LogEntry[];
}) {
  const logs = opts.logs ?? [];

  const txSeen: unknown[] = [];
  let findUniqueCalls = 0;
  const brand = {
    findUnique: async () => {
      findUniqueCalls += 1;
      if (findUniqueCalls === 1) return opts.before ? { version: 0, ...opts.before } : null;
      return opts.afterDeleteFind ?? null;
    },
    deleteMany: async (args?: { where?: Record<string, unknown> }) => {
      if (opts.captured) opts.captured.where = args?.where;
      return opts.deleteMany ? opts.deleteMany() : { count: 1 };
    },
  };
  const product = {
    groupBy: async () => (opts.referenced ? [{ brandId: 1n, _count: { _all: 1 } }] : []),
  };

  const prisma = {
    brand,
    product,
    $transaction: async (fn: (tx: Record<string, unknown>) => Promise<unknown>) =>
      fn({ brand, product }),
  };
  const opLog = {
    log: async (entry: LogEntry, o?: { tx?: unknown }) => {
      logs.push(entry);
      if (o?.tx) txSeen.push(o.tx);
    },
  };
  const service = new BrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    new BrandQueryService(prisma as unknown as PrismaService),
  );
  return { service, logs, txSeen };
}

const operator = { id: 1n, username: 'tester' } as never;

describe('delete', () => {
  it('目标不存在 → BRAND_NOT_FOUND，不触发删除也不写审计', async () => {
    let deleted = false;
    const { service, logs } = stubService({
      before: null,
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      () => service.delete({ id: '1', version: 0 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
    assert.equal(deleted, false);
    assert.equal(logs.length, 0);
  });

  it('被商品引用 → IN_USE，文案中性（不再报引用数/指向抽屉），不触发删除', async () => {
    let deleted = false;
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED },
      referenced: { id: 7n },
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      () => service.delete({ id: '1', version: 0 }, operator),
      (e: unknown) =>
        e instanceof BizException &&
        e.bizCode === ERR.PRODUCT.IN_USE &&
        e.bizMessage === '该品牌已被商品引用，无法删除',
    );
    assert.equal(deleted, false);
  });

  it('版本已过期且被引用 → 先说 BRAND_VERSION_CONFLICT（不查引用、不发删除）', async () => {
    let deleted = false;
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, version: 1 },
      referenced: { id: 7n },
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    let caught: BizException | undefined;
    try {
      await service.delete({ id: '1', version: 0 }, operator);
    } catch (e) {
      caught = e as BizException;
    }
    assert.equal(caught?.bizCode, ERR.DICTIONARY.BRAND_VERSION_CONFLICT);

    assert.deepEqual(caught?.bizDetails, { currentVersion: 1, expectedVersion: 0 });
    assert.equal(deleted, false);
  });

  it('删除瞬间被挂商品（FK P2003）→ 映射为 IN_USE', async () => {
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED },
      deleteMany: async () => {
        throw new Prisma.PrismaClientKnownRequestError('fk', {
          code: 'P2003',
          clientVersion: 'test',
        });
      },
    });
    await assert.rejects(
      () => service.delete({ id: '1', version: 0 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.IN_USE,
    );
  });

  it('version 不匹配（count=0 且仍存在）→ BRAND_VERSION_CONFLICT', async () => {
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, version: 5 },
      deleteMany: async () => ({ count: 0 }),
      afterDeleteFind: { id: 1n, version: 9 },
    });
    let caught: BizException | undefined;
    try {
      await service.delete({ id: '1', version: 5 }, operator);
    } catch (e) {
      caught = e as BizException;
    }
    assert.equal(caught?.bizCode, ERR.DICTIONARY.BRAND_VERSION_CONFLICT);
    assert.deepEqual(caught?.bizDetails, { currentVersion: 9, expectedVersion: 5 });
  });

  it('count=0 且回查已不存在（并发已删）→ BRAND_NOT_FOUND（非幂等，与单位/分类/商品同口径）', async () => {
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, version: 5 },
      deleteMany: async () => ({ count: 0 }),
      afterDeleteFind: null,
    });
    await assert.rejects(
      () => service.delete({ id: '1', version: 5 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
  });

  it('删除成功写审计，detail.snapshot 带全字段基线', async () => {
    const logs: LogEntry[] = [];
    const { service, txSeen } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: '老牌', version: 3 },
      deleteMany: async () => ({ count: 1 }),
      logs,
    });
    const r = await service.delete({ id: '1', version: 3 }, operator);
    assert.deepEqual(r, { success: true });
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0].detail, {
      snapshot: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: '老牌' },
    });
    assert.equal(logs[0].targetDesc, '品牌 正泰');

    assert.equal(txSeen.length, 1);
  });

  it('CAS 条件恒含 version（契约层必填，2026-11-04 起没有无条件删除路径）', async () => {
    const withVersion: { where?: Record<string, unknown> } = {};
    const s1 = stubService({
      before: { name: 'x', status: BRAND_STATUS.ENABLED, version: 7 },
      captured: withVersion,
    });
    await s1.service.delete({ id: '1', version: 7 }, operator);
    assert.deepEqual(withVersion.where, { id: 1n, version: 7 });

    const zero: { where?: Record<string, unknown> } = {};
    const s2 = stubService({ before: { name: 'x', status: BRAND_STATUS.ENABLED, version: 0 }, captured: zero });
    await s2.service.delete({ id: '1', version: 0 }, operator);
    assert.deepEqual(zero.where, { id: 1n, version: 0 });
  });
});


function p2002() {
  return new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
}


type BrandRow = {
  id: bigint;
  name: string;
  status: string;
  remark: string | null;
  createdAt: Date;
  version: number;
};

const UPDATE_ROW: BrandRow = {
  id: 1n,
  name: '正泰',
  status: BRAND_STATUS.ENABLED,
  remark: null,
  createdAt: new Date('2026-10-29T02:00:00Z'),
  version: 3,
};

function stubUpdate(opts: {
  before?: { name: string; status: string; remark: string | null } | null;

  rows?: BrandRow[] | null;
  existsAfter?: boolean;
  updateThrows?: unknown;
  dupHits?: { id: bigint; name: string; status: string }[];
  logs?: LogEntry[];
  captured?: { where?: Record<string, unknown>; data?: Record<string, unknown> };
}) {
  const logs = opts.logs ?? [];
  let findUniqueCalls = 0;
  const prisma = {
    brand: {
      findUnique: async () => {
        findUniqueCalls += 1;

        if (findUniqueCalls === 1) return opts.before ? { ...UPDATE_ROW, ...opts.before } : null;
        return opts.existsAfter ? { id: 1n, version: 7 } : null;
      },
      updateManyAndReturn: async (args: {
        where?: Record<string, unknown>;
        data?: Record<string, unknown>;
      }) => {
        if (opts.captured) {
          opts.captured.where = args?.where;
          opts.captured.data = args?.data;
        }
        if (opts.updateThrows) throw opts.updateThrows;
        if (opts.rows) return opts.rows;
        const data = args?.data ?? {};
        return [
          {
            ...UPDATE_ROW,
            name: (data.name as string | undefined) ?? UPDATE_ROW.name,
            remark: (data.remark as string | null | undefined) ?? UPDATE_ROW.remark,
            status: (data.status as string | undefined) ?? UPDATE_ROW.status,
            version: UPDATE_ROW.version + 1,
          },
        ];
      },
    },

    $queryRaw: async () => opts.dupHits ?? [],
  };

  const withTx = {
    ...prisma,
    $transaction: async (fn: (t: typeof prisma) => Promise<unknown>) => fn(prisma),
  };
  const opLog = {
    log: async (entry: LogEntry) => {
      logs.push(entry);
    },
  };
  const service = new BrandService(
    withTx as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    new BrandQueryService(withTx as unknown as PrismaService),
  );
  return { service, logs };
}

describe('update', () => {
  it('命中 version：CAS where 带 id+version，返回行 version 自增且 searchText 按新名重算', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      captured,
    });
    const r = await service.update(
      { id: '1', name: '正泰电工', remark: '新备注', version: 3 } as never,
      operator,
    );
    assert.deepEqual(captured.where, { id: 1n, version: 3 });
    assert.equal(captured.data?.searchText, buildBrandSearchText('正泰电工'));
    assert.deepEqual(captured.data?.version, { increment: 1 });

    assert.equal(r.version, 4);
    assert.equal(r.name, '正泰电工');
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0]?.detail, {
      changed: ['name', 'remark'],
      before: { name: '正泰', remark: null },
      after: { name: '正泰电工', remark: '新备注' },
    });
  });

  it('返回空数组且行仍在 → BRAND_VERSION_CONFLICT（并发丢失更新），details 带当前版本', async () => {
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      rows: [],
      existsAfter: true,
    });
    await assert.rejects(
      () => service.update({ id: '1', name: '正泰电工', version: 3 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.BRAND_VERSION_CONFLICT);

        assert.deepEqual(e.bizDetails, { currentVersion: 7, expectedVersion: 3 });
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });

  it('三列都没变 → 不发写语句、不涨版本、不写审计，直接回当前行', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: '旧备注' },
      captured,
    });
    const r = await service.update(
      { id: '1', name: '正泰', status: BRAND_STATUS.ENABLED, remark: '旧备注', version: 3 } as never,
      operator,
    );
    assert.equal(captured.where, undefined, '没有可写的变化就不该发 updateManyAndReturn');
    assert.equal(logs.length, 0, '空保存不该留「改前 = 改后」的审计噪声');
    assert.equal(r.version, 3, 'version 不前进');
    assert.equal(r.remark, '旧备注');
  });

  it('陈旧令牌且内容确实没变 → 仍报 BRAND_VERSION_CONFLICT（P2-1：空改动不绕过乐观锁）', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      captured,
    });
    await assert.rejects(
      () => service.update({ id: '1', name: '正泰', remark: null, version: 1 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.BRAND_VERSION_CONFLICT);
        assert.deepEqual(e.bizDetails, { currentVersion: 3, expectedVersion: 1 });
        return true;
      },
    );
    assert.equal(captured.where, undefined);
    assert.equal(logs.length, 0);
  });

  it('只改状态（name 缺省）→ data 里没有 name/searchText，名字不会被 undefined 覆盖', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      captured,
    });
    const r = await service.update(
      { id: '1', status: BRAND_STATUS.DISABLED, version: 3 } as never,
      operator,
    );

    assert.equal('name' in (captured.data ?? {}), false);
    assert.equal('searchText' in (captured.data ?? {}), false);
    assert.equal('remark' in (captured.data ?? {}), false);
    assert.equal(captured.data?.status, BRAND_STATUS.DISABLED);
    assert.equal(r.version, 4);

    assert.deepEqual(logs[0]?.detail, {
      changed: ['status'],
      before: { status: BRAND_STATUS.ENABLED },
      after: { status: BRAND_STATUS.DISABLED },
    });
  });

  it('返回空数组且行已删 → BRAND_NOT_FOUND（不是版本冲突）', async () => {
    const { service } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      rows: [],
      existsAfter: false,
    });
    await assert.rejects(
      () => service.update({ id: '1', name: '正泰电工', version: 3 } as never, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
  });

  it('改名撞唯一键 → BRAND_EXISTS（不落 500），失败不写审计', async () => {
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      updateThrows: p2002(),
      dupHits: [{ id: 9n, name: '正泰电工', status: BRAND_STATUS.ENABLED }],
    });
    await assert.rejects(
      () => service.update({ id: '1', name: '正泰电工', version: 3 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.BRAND_EXISTS);
        assert.equal(e.bizMessage, '品牌名称已存在（停用档同样占用名称）；请换一个名称，或到品牌管理核对同名档案');
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });

});

function stubBatchStatus(opts: { changed?: bigint[]; existing?: bigint[]; logs?: LogEntry[] } = {}) {
  const logs = opts.logs ?? [];
  const txSeen: unknown[] = [];
  const brand = {
    updateManyAndReturn: async () => (opts.changed ?? []).map((id) => ({ id })),

    findMany: async () => (opts.existing ?? []).map((id) => ({ id })),
  };
  const tx = {
    brand,
  };
  const prisma = {
    brand,
    $transaction: async (fn: (t: Record<string, unknown>) => Promise<unknown>) => fn(tx),
  };
  const opLog = {
    log: async (entry: LogEntry, o?: { tx?: unknown }) => {
      logs.push(entry);
      if (o?.tx) txSeen.push(o.tx);
    },
  };
  const service = new BrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    new BrandQueryService(prisma as unknown as PrismaService),
  );
  return { service, logs, txSeen };
}

describe('batchStatus', () => {
  it('写与审计同事务，detail 只记真正变更的 id（已是目标状态的行不算进来）', async () => {

    const { service, logs, txSeen } = stubBatchStatus({ changed: [1n, 3n], existing: [2n] });
    const r = await service.batchStatus(
      { ids: ['1', '2', '3'], status: BRAND_STATUS.DISABLED } as never,
      operator,
    );
    assert.deepEqual(r, { updated: 2, skipped: [{ id: '2', reason: 'already' }] });
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0].detail, {
      count: 2,
      status: BRAND_STATUS.DISABLED,
      ids: ['1', '3'],
      skipped: [{ id: '2', reason: 'already' }],
    });
    assert.equal(txSeen.length, 1);
  });
});
