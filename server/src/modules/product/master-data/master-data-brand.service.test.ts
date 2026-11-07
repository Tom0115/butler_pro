import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { MasterDataBrandService } from './master-data-brand.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { runWithIdempotency } from '../../../common/idempotency/idempotency.complete.js';



type LogEntry = Record<string, unknown>;

function stubService(opts: {
  before?: { name: string; status: string; version?: number } | null;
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
    findFirst: async () => opts.referenced ?? null,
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
  const service = new MasterDataBrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, txSeen };
}

const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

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
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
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
      () => service.delete({ id: 1, version: 0 }, operator, IP),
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
      await service.delete({ id: 1, version: 0 }, operator, IP);
    } catch (e) {
      caught = e as BizException;
    }
    assert.equal(caught?.bizCode, ERR.PRODUCT.BRAND_VERSION_CONFLICT);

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
      () => service.delete({ id: 1, version: 0 }, operator, IP),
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
      await service.delete({ id: 1, version: 5 }, operator, IP);
    } catch (e) {
      caught = e as BizException;
    }
    assert.equal(caught?.bizCode, ERR.PRODUCT.BRAND_VERSION_CONFLICT);
    assert.deepEqual(caught?.bizDetails, { currentVersion: 9, expectedVersion: 5 });
  });

  it('count=0 且回查已不存在（并发已删）→ BRAND_NOT_FOUND（非幂等，与单位/分类/商品同口径）', async () => {
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, version: 5 },
      deleteMany: async () => ({ count: 0 }),
      afterDeleteFind: null,
    });
    await assert.rejects(
      () => service.delete({ id: 1, version: 5 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('删除成功写审计，detail 记录 name/status', async () => {
    const logs: LogEntry[] = [];
    const { service, txSeen } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, version: 3 },
      deleteMany: async () => ({ count: 1 }),
      logs,
    });
    const r = await service.delete({ id: 1, version: 3 }, operator, IP);
    assert.deepEqual(r, { success: true });
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0].detail, { name: '正泰', status: BRAND_STATUS.ENABLED });
    assert.equal(logs[0].targetDesc, '品牌 正泰');

    assert.equal(txSeen.length, 1);
  });

  it('CAS 条件恒含 version（契约层必填，2026-11-04 起没有无条件删除路径）', async () => {
    const withVersion: { where?: Record<string, unknown> } = {};
    const s1 = stubService({
      before: { name: 'x', status: BRAND_STATUS.ENABLED, version: 7 },
      captured: withVersion,
    });
    await s1.service.delete({ id: 1, version: 7 }, operator, IP);
    assert.deepEqual(withVersion.where, { id: 1n, version: 7 });


    const zero: { where?: Record<string, unknown> } = {};
    const s2 = stubService({ before: { name: 'x', status: BRAND_STATUS.ENABLED, version: 0 }, captured: zero });
    await s2.service.delete({ id: 1, version: 0 }, operator, IP);
    assert.deepEqual(zero.where, { id: 1n, version: 0 });
  });
});









type EnsureRow = { id: bigint; name: string; status: string };
type EnsureCreateData = { name: string; searchToken: string; creatorId: bigint };

function stubEnsure(opts: {
  queryResults?: EnsureRow[][];
  fallbackRows?: EnsureRow[];
  create?: (data: EnsureCreateData) => Promise<{ id: bigint; name: string }>;
  logs?: LogEntry[];
  captured?: { data?: EnsureCreateData; calls: number };
}) {
  const logs = opts.logs ?? [];
  const captured = opts.captured ?? { calls: 0 };
  let q = 0;
  const brand = {
    findMany: async () => opts.fallbackRows ?? [],
    create: async (args: { data: EnsureCreateData }) => {
      captured.calls += 1;
      captured.data = args.data;
      return opts.create ? opts.create(args.data) : { id: 99n, name: args.data.name };
    },
  };

  const prisma = {
    $queryRaw: async () => opts.queryResults?.[q++] ?? [],
    brand,
    $transaction: async (fn: (tx: Record<string, unknown>) => Promise<unknown>) => fn({ brand }),
  };
  const opLog = {
    log: async (entry: LogEntry) => {
      logs.push(entry);
    },
  };
  const service = new MasterDataBrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, captured };
}

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
}

describe('ensure', () => {
  it('已存在（快路径命中）→ 直接复用 created:false，不新建不写审计', async () => {
    const { service, captured, logs } = stubEnsure({
      queryResults: [[{ id: 3n, name: '正泰', status: BRAND_STATUS.ENABLED }]],
    });
    const r = await service.ensure({ name: '正泰' }, operator, IP);
    assert.deepEqual(r, { id: 3, name: '正泰', created: false });
    assert.equal(captured.calls, 0);
    assert.equal(logs.length, 0);
  });

  it('已存在但停用 → BRAND_DISABLED', async () => {
    const { service } = stubEnsure({
      queryResults: [[{ id: 3n, name: '正泰', status: BRAND_STATUS.DISABLED }]],
    });
    let caught: BizException | undefined;
    try {
      await service.ensure({ name: '正泰' }, operator, IP);
    } catch (e) {
      caught = e as BizException;
    }
    assert.equal(caught?.bizCode, ERR.PRODUCT.BRAND_DISABLED);

    assert.deepEqual(caught?.bizDetails, {
      reason: 'archive_disabled_conflict',
      existing: { id: 3, name: '正泰', status: BRAND_STATUS.DISABLED },
    });
  });

  it('快路径未命中、归一后同名（大小写/空白）→ 复用已有 created:false', async () => {
    const { service, captured } = stubEnsure({
      queryResults: [[]],
      fallbackRows: [{ id: 7n, name: 'CHINT', status: BRAND_STATUS.ENABLED }],
    });
    const r = await service.ensure({ name: 'chint' }, operator, IP);
    assert.deepEqual(r, { id: 7, name: 'CHINT', created: false });
    assert.equal(captured.calls, 0);
  });

  it('不存在 → 新建，写 searchToken（与检索同源）+ creatorId，created:true 且记审计', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: EnsureCreateData; calls: number } = { calls: 0 };
    const { service } = stubEnsure({
      queryResults: [[]],
      fallbackRows: [],
      create: async (d) => ({ id: 42n, name: d.name }),
      logs,
      captured,
    });
    const r = await service.ensure({ name: '九牧' }, operator, IP);
    assert.deepEqual(r, { id: 42, name: '九牧', created: true });
    assert.equal(captured.calls, 1);
    assert.deepEqual(captured.data, {
      name: '九牧',
      searchToken: buildBrandSearchText('九牧'),
      creatorId: 1n,
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].targetDesc, '品牌 九牧（随手建）');
    assert.equal(logs[0].targetId, 42n);
  });

  it('并发被抢先建（P2002）→ 回读已有行 created:false，不写审计', async () => {
    const { service, logs } = stubEnsure({
      queryResults: [[], [{ id: 5n, name: '某牌', status: BRAND_STATUS.ENABLED }]],
      create: async () => {
        throw p2002();
      },
    });
    const r = await service.ensure({ name: '某牌' }, operator, IP);
    assert.deepEqual(r, { id: 5, name: '某牌', created: false });
    assert.equal(logs.length, 0);
  });

  it('P2002 回读发现已停用 → 仍抛 BRAND_DISABLED（竞态窗口不挂停用牌）', async () => {
    const { service } = stubEnsure({
      queryResults: [[], [{ id: 5n, name: '某牌', status: BRAND_STATUS.DISABLED }]],
      create: async () => {
        throw p2002();
      },
    });
    let caught: BizException | undefined;
    try {
      await service.ensure({ name: '某牌' }, operator, IP);
    } catch (e) {
      caught = e as BizException;
    }
    assert.equal(caught?.bizCode, ERR.PRODUCT.BRAND_DISABLED);
    assert.deepEqual(caught?.bizDetails, {
      reason: 'archive_disabled_conflict',
      existing: { id: 5, name: '某牌', status: BRAND_STATUS.DISABLED },
    });
  });

  it('P2002 但回读不到（极小窗口）→ 原样上抛，不吞并发错', async () => {
    const { service } = stubEnsure({
      queryResults: [[], []],
      create: async () => {
        throw p2002();
      },
    });
    await assert.rejects(
      () => service.ensure({ name: '某牌' }, operator, IP),
      (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002',
    );
  });
});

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
  const service = new MasterDataBrandService(
    withTx as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs };
}

describe('update', () => {
  it('命中 version：CAS where 带 id+version，返回行 version 自增且 searchToken 按新名重算', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      captured,
    });
    const r = await service.update(
      { id: 1, name: '正泰电工', remark: '新备注', version: 3 } as never,
      operator,
      IP,
    );
    assert.deepEqual(captured.where, { id: 1n, version: 3 });
    assert.equal(captured.data?.searchToken, buildBrandSearchText('正泰电工'));
    assert.deepEqual(captured.data?.version, { increment: 1 });

    assert.equal(r.version, 4);
    assert.equal(r.name, '正泰电工');
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0]?.detail, {
      before: '正泰',
      after: '正泰电工',
      remarkBefore: null,
      remarkAfter: '新备注',
    });
  });

  it('返回空数组且行仍在 → BRAND_VERSION_CONFLICT（并发丢失更新），details 带当前版本', async () => {
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      rows: [],
      existsAfter: true,
    });
    await assert.rejects(
      () => service.update({ id: 1, name: '正泰电工', version: 1 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_VERSION_CONFLICT);

        assert.deepEqual(e.bizDetails, { currentVersion: 7, expectedVersion: 1 });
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
      { id: 1, name: '正泰', status: BRAND_STATUS.ENABLED, remark: '旧备注', version: 3 } as never,
      operator,
      IP,
    );
    assert.equal(captured.where, undefined, '没有可写的变化就不该发 updateManyAndReturn');
    assert.equal(logs.length, 0, '空保存不该留「改前 = 改后」的审计噪声');
    assert.equal(r.version, 3, 'version 不前进');
    assert.equal(r.remark, '旧备注');
  });

  it('陈旧令牌但内容确实没变 → 返回成功与当前行，不凭空造冲突', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      captured,
    });
    const r = await service.update(
      { id: 1, name: '正泰', remark: null, version: 1 } as never,
      operator,
      IP,
    );
    assert.equal(captured.where, undefined);
    assert.equal(logs.length, 0);
    assert.equal(r.version, 3, '回的是当前版本，不是陈旧令牌');
  });

  it('只改状态（name 缺省）→ data 里没有 name/searchToken，名字不会被 undefined 覆盖', async () => {
    const captured: { where?: Record<string, unknown>; data?: Record<string, unknown> } = {};
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      captured,
    });
    const r = await service.update(
      { id: 1, status: BRAND_STATUS.DISABLED, version: 3 } as never,
      operator,
      IP,
    );

    assert.equal('name' in (captured.data ?? {}), false);
    assert.equal('searchToken' in (captured.data ?? {}), false);
    assert.equal('remark' in (captured.data ?? {}), false);
    assert.equal(captured.data?.status, BRAND_STATUS.DISABLED);
    assert.equal(r.version, 4);

    assert.deepEqual(logs[0]?.detail, {
      statusBefore: BRAND_STATUS.ENABLED,
      statusAfter: BRAND_STATUS.DISABLED,
    });
  });

  it('返回空数组且行已删 → BRAND_NOT_FOUND（不是版本冲突）', async () => {
    const { service } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      rows: [],
      existsAfter: false,
    });
    await assert.rejects(
      () => service.update({ id: 1, name: '正泰电工', version: 1 } as never, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('改名撞唯一键 → BRAND_EXISTS（不落 500），失败不写审计', async () => {
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      updateThrows: p2002(),
      dupHits: [{ id: 9n, name: '正泰电工', status: BRAND_STATUS.ENABLED }],
    });
    await assert.rejects(
      () => service.update({ id: 1, name: '正泰电工', version: 3 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_EXISTS);
        assert.match(e.message, /已存在/);
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });

  it('改名撞已停用档 → 文案带档名并引导启用（锁 refineNameConflict 接线）', async () => {
    const { service, logs } = stubUpdate({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null },
      updateThrows: p2002(),
      dupHits: [{ id: 9n, name: '正泰电工', status: BRAND_STATUS.DISABLED }],
    });
    await assert.rejects(
      () => service.update({ id: 1, name: '正泰电工', version: 3 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.BRAND_EXISTS);

        assert.match(e.message, /正泰电工/);
        assert.match(e.message, /停用状态/);
        assert.equal((e.bizDetails as { reason?: string }).reason, 'archive_disabled_conflict');
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });
});


function stubBatchStatus(opts: { changed?: bigint[]; existing?: bigint[]; logs?: LogEntry[] } = {}) {
  const logs = opts.logs ?? [];
  const txSeen: unknown[] = [];
  const completed: number[] = [];
  const brand = {
    updateManyAndReturn: async () => (opts.changed ?? []).map((id) => ({ id })),

    findMany: async () => (opts.existing ?? []).map((id) => ({ id })),
  };
  const tx = {
    brand,
    idempotencyKey: {
      updateMany: async () => {
        completed.push(1);
        return { count: 1 };
      },
    },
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
  const service = new MasterDataBrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, txSeen, completed };
}

describe('batchStatus', () => {
  it('写与审计同事务，detail 只记真正变更的 id（已是目标状态的行不算进来）', async () => {

    const { service, logs, txSeen } = stubBatchStatus({ changed: [1n, 3n], existing: [2n] });
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: BRAND_STATUS.DISABLED } as never,
      operator,
      IP,
    );
    assert.deepEqual(r, { updated: 2, skipped: [{ id: 2, reason: 'already' }] });
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0].detail, {
      count: 2,
      status: BRAND_STATUS.DISABLED,
      ids: [1, 3],
      skipped: 1,
    });
    assert.equal(txSeen.length, 1);
  });

  it('幂等回填在业务事务内完成（同键重放回放 {updated:N}，不再写一条 count=0 审计）', async () => {
    const { service, completed } = stubBatchStatus({ changed: [2n] });
    await runWithIdempotency({ scope: 's', key: 'k', requestHash: 'h' }, () =>
      service.batchStatus({ ids: [2], status: BRAND_STATUS.DISABLED } as never, operator, IP),
    );
    assert.equal(completed.length, 1);
  });
});
