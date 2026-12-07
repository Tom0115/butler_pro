import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, LOG_ACTIONS, UNIT_STATUS } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { UnitService } from '../unit.service.js';
import { UnitQueryService } from '../unit-query.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { normalizeForDup } from '@butler/api-contracts';

type LogEntry = Record<string, unknown>;
type Row = { id: bigint; name: string; status: string; version: number; createdAt: Date };

const ROW: Row = {
  id: 7n,
  name: '件',
  status: 'enabled',
  version: 3,
  createdAt: new Date('2026-10-29T02:00:00Z'),
};

interface Captured {
  listWhere?: Record<string, unknown>;
  listCountWhere?: Record<string, unknown>;
  listSelect?: Record<string, unknown>;
  listSql?: string;
  listValues?: unknown[];
  groupByArgs?: Record<string, unknown>;
  updateWhere?: Record<string, unknown>;
  updateData?: Record<string, unknown>;
  deleteWhere?: Record<string, unknown>;
  createData?: Record<string, unknown>;

  rawCalls?: number;
  txDeleteWhere?: Record<string, unknown>;

  refProbe?: boolean;
}

interface StubOpts {
  listRows?: Row[];

  total?: number;

  grouped?: Array<{ unitId: bigint; _count: { _all: number } }>;

  findResults?: Array<unknown>;
  created?: Row;

  batchRows?: Array<{ id: bigint }>;

  updateRows?: Row[];

  casProbe?: () => void;
  referenced?: { id: bigint } | null;
  deleteMany?: () => Promise<{ count: number }>;

  txLocked?: Array<{ id: bigint; name: string }>;

  txDeleteCount?: number;

  txDeleteThrows?: unknown;

  createThrows?: unknown;

  updateThrows?: unknown;

  dupHits?: Array<{ id: bigint; name: string; status: string }>;

  captured?: Captured;
  logs?: LogEntry[];
}

function stubService(opts: StubOpts) {
  const logs = opts.logs ?? [];
  const queue = [...(opts.findResults ?? [])];
  const prisma = {
    unit: {
      findMany: async (args: { where?: Record<string, unknown>; select?: Record<string, unknown> }) => {
        if (opts.captured) {
          opts.captured.listWhere = args.where;
          opts.captured.listSelect = args.select;
        }
        return opts.listRows ?? [];
      },
      count: async (args: { where?: Record<string, unknown> }) => {
        if (opts.captured) opts.captured.listCountWhere = args?.where;
        return opts.total ?? (opts.listRows ?? []).length;
      },
      findUnique: async () => (queue.length > 0 ? queue.shift() : null),
      create: async (args: { data?: Record<string, unknown> }) => {
        if (opts.captured) opts.captured.createData = args?.data;
        if (opts.createThrows) throw opts.createThrows;
        return opts.created ?? ROW;
      },

      updateManyAndReturn: async (args: {
        where?: Record<string, unknown>;
        data?: Record<string, unknown>;
        select?: Record<string, unknown>;
      }) => {
        if (opts.captured) {
          opts.captured.updateWhere = args?.where;
          opts.captured.updateData = args?.data;
        }
        const whereId = (args?.where as { id?: unknown } | undefined)?.id;
        if (whereId !== null && typeof whereId === 'object' && 'in' in whereId) {
          return opts.batchRows ?? [{ id: 7n }];
        }
        if (opts.casProbe) opts.casProbe();
        if (opts.updateThrows) throw opts.updateThrows;
        if (opts.updateRows) return opts.updateRows;
        const data = args?.data ?? {};
        return [
          {
            ...ROW,
            name: (data.name as string | undefined) ?? ROW.name,
            status: (data.status as string | undefined) ?? ROW.status,
            version: ROW.version + 1,
          },
        ];
      },
      deleteMany: async (args: { where?: Record<string, unknown> }) => {
        if (opts.captured) opts.captured.deleteWhere = args?.where;
        return opts.deleteMany ? opts.deleteMany() : { count: 1 };
      },
    },
    product: {
      groupBy: async (args: Record<string, unknown>) => {
        if (opts.captured) {
          opts.captured.refProbe = true;
          opts.captured.groupByArgs = args;
        }
        return opts.grouped ?? (opts.referenced ? [{ unitId: ROW.id, _count: { _all: 1 } }] : []);
      },
    },

    $queryRaw: async (q?: { strings?: string[]; values?: unknown[] }) => {
      if (opts.captured) opts.captured.rawCalls = (opts.captured.rawCalls ?? 0) + 1;
      const text = q?.strings ? q.strings.join('?') : '';
      if (opts.captured && text.includes('count(*)::bigint AS total FROM filtered')) {
        opts.captured.listSql = text;
        opts.captured.listValues = q?.values;
      }
      if (text.includes('count(*)::bigint AS total FROM filtered')) {
        const rows = opts.listRows ?? [];
        const total = opts.total ?? rows.length;
        if (rows.length === 0) return [{ id: null, total }];
        return rows.map((r) => ({ ...r, total }));
      }
      return opts.dupHits ?? [];
    },
    $transaction: async (
      input: unknown,
      _opts?: { isolationLevel?: string },
    ) =>
      Array.isArray(input)
        ?
          Promise.all(input)
        :

          (input as (tx: unknown) => Promise<unknown>)({
            unit: {
              ...prisma.unit,
              deleteMany: async (args: { where?: Record<string, unknown> }) => {
                if (opts.captured) {
                  opts.captured.deleteWhere = args?.where;
                  opts.captured.txDeleteWhere = args?.where;
                }
                if (opts.txDeleteThrows) throw opts.txDeleteThrows;
                return { count: opts.txDeleteCount ?? opts.txLocked?.length ?? 1 };
              },
            },
            product: prisma.product,


            $queryRaw: async () => opts.txLocked ?? [],
          }),
  };
  const opLog = {
    log: async (entry: LogEntry) => {
      logs.push(entry);
    },
  };
  const service = new UnitService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    new UnitQueryService(prisma as unknown as PrismaService),
  );
  const queryService = new UnitQueryService(prisma as unknown as PrismaService);
  return { service, queryService, logs };
}

const operator = { id: 1n, username: 'tester' } as never;

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
}

describe('list', () => {
  it('关键字 % 被转义（否则 LIKE 通配符命中全表）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { queryService } = stubService({ listRows: [ROW], captured });
    await queryService.list({ keyword: '%' } as never);
    assert.ok(captured.listSql?.includes('name ILIKE'));
    assert.ok(captured.listValues?.includes('%\\%%'));
  });

  it('关键字缺省 → 不加 name 条件；单条窗口查询', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { queryService } = stubService({ listRows: [ROW], captured });
    const r = await queryService.list({} as never);
    assert.ok(captured.listSql?.includes('count(*)::bigint AS total FROM filtered'));
    assert.equal(captured.listSql?.includes('ILIKE'), false);
    assert.equal(r.total, 1);
  });
});

describe('create', () => {
  it('status 契约不收、服务层也不透传 dto 值，建档显式落默认启用（语义源在服务层，不靠 DB default）；审计带快照', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const logs: LogEntry[] = [];
    const { service } = stubService({ captured, logs });
    await service.create({ name: '件', status: 'disabled' } as never, operator);
    assert.deepEqual(captured.createData, {
      name: '件',
      nameNorm: normalizeForDup('件'),
      status: UNIT_STATUS.ENABLED,
    });
    assert.deepEqual(logs[0]?.detail, { snapshot: { name: '件', status: 'enabled' } });
  });

  it('撞唯一键 → DICTIONARY_UNIT_EXISTS（不落 500），且失败不写审计', async () => {    const { service, logs } = stubService({
      createThrows: p2002(),
      dupHits: [{ id: 9n, name: '件', status: 'enabled' }],
    });
    await assert.rejects(
      service.create({ name: '件' } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.UNIT_EXISTS);
        assert.match(e.message, /已存在/);
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });

});

describe('update', () => {
  it('命中 version：CAS where 带 id+version，并自增 version', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 2 }],
    });
    const r = await service.update({ id: '7', name: '箱', version: 2 } as never, operator);
    assert.deepEqual(captured.updateWhere, { id: 7n, version: 2 });

    assert.deepEqual(captured.updateData, {
      name: '箱',
      nameNorm: normalizeForDup('箱'),
      version: { increment: 1 },
    });
    assert.equal('status' in (captured.updateData ?? {}), false);
    assert.equal(r.name, '箱');
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0]?.detail, {
      changed: ['name'],
      before: { name: '件' },
      after: { name: '箱' },
    });
  });

  it('只改 status：data 里不带 name，审计只记 status 变化', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 5 }],
    });
    await service.update({ id: '7', status: 'disabled', version: 5 } as never, operator);
    assert.deepEqual(captured.updateData, { status: 'disabled', version: { increment: 1 } });
    assert.equal('name' in (captured.updateData ?? {}), false);
    assert.deepEqual(logs[0]?.detail, {
      changed: ['status'],
      before: { status: 'enabled' },
      after: { status: 'disabled' },
    });
  });

  it('三个字段都没变但令牌陈旧 → 仍报 UNIT_VERSION_CONFLICT（P2-1：空改动不绕过乐观锁）', async () => {
    const { service, logs } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 9, createdAt: ROW.createdAt }],
    });
    await assert.rejects(
      () => service.update({ id: '7', name: '件', version: 3 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.UNIT_VERSION_CONFLICT);
        assert.deepEqual(e.bizDetails, { currentVersion: 9, expectedVersion: 3 });
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });

  it('count=0 且行仍在 → UNIT_VERSION_CONFLICT（并发丢失更新）', async () => {
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled' }, { id: 7n }],
      updateRows: [],
    });
    await assert.rejects(
      service.update({ id: '7', name: '箱', version: 1 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.UNIT_VERSION_CONFLICT);
        return true;
      },
    );
  });

  it('count=0 且行已删 → UNIT_NOT_FOUND（不是版本冲突）', async () => {
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 1 }, null],
      updateRows: [],
    });
    await assert.rejects(
      service.update({ id: '7', name: '箱', version: 1 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.UNIT_NOT_FOUND);
        return true;
      },
    );
  });

  it('改前快照不存在 → 直接 NOT_FOUND，不发 CAS', async () => {
    let cas = false;
    const { service } = stubService({
      findResults: [null],
      casProbe: () => {
        cas = true;
      },
    });
    await assert.rejects(
      service.update({ id: '7', name: '箱', version: 0 } as never, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.UNIT_NOT_FOUND,
    );
    assert.equal(cas, false);
  });

  it('改名撞唯一键 → DICTIONARY_UNIT_EXISTS（不落 500），失败不写审计', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 3 }],
      updateThrows: p2002(),
      dupHits: [{ id: 9n, name: '箱', status: 'enabled' }],
    });
    await assert.rejects(
      service.update({ id: '7', name: '箱', version: 3 } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.DICTIONARY.UNIT_EXISTS);
        assert.equal(e.bizMessage, '单位名称已存在（停用档同样占用名称）；请换一个名称，或到单位管理核对同名档案');
        return true;
      },
    );

    assert.equal(logs.length, 0);
  });

});

describe('delete', () => {
  it('被商品引用 → IN_USE，文案中性（不再报引用数），且不触发删除', async () => {
    let deleted = false;
    const captured: Captured = {};
    const { service } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 0 }],
      referenced: { id: 1n },
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      service.delete({ id: '7', version: 0 }, operator),
      (e: unknown) =>
        e instanceof BizException &&
        e.bizCode === ERR.PRODUCT.IN_USE &&
        e.bizMessage === '该单位已被商品引用，无法删除',
    );
    assert.equal(deleted, false);
    assert.equal(captured.refProbe, true);
  });

  it('版本已过期且被引用 → 先说 UNIT_VERSION_CONFLICT（不查引用、不发删除）', async () => {
    let deleted = false;
    const captured: Captured = {};
    const { service } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 5 }],
      referenced: { id: 1n },
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      service.delete({ id: '7', version: 4 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.UNIT_VERSION_CONFLICT,
    );
    assert.equal(captured.refProbe, undefined);
    assert.equal(deleted, false);
  });

  it('带 version：deleteMany where 带 id+version，成功写 detail{name,status}', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 2 }],
    });
    const r = await service.delete({ id: '7', version: 2 }, operator);
    assert.deepEqual(r, { success: true });
    assert.deepEqual(captured.deleteWhere, { id: 7n, version: 2 });
    assert.deepEqual(logs[0]?.detail, { snapshot: { name: '件', status: 'enabled' } });
  });

  it('version=0 也必须进 CAS 条件（0 是合法版本号，不能走真值判断）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 0 }],
    });
    await service.delete({ id: '7', version: 0 }, operator);
    assert.deepEqual(captured.deleteWhere, { id: 7n, version: 0 });
  });

  it('count=0 且行仍在 → UNIT_VERSION_CONFLICT（读与删之间被别人改过）', async () => {
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 1 }, { id: 7n }],
      txDeleteCount: 0,
    });
    await assert.rejects(
      service.delete({ id: '7', version: 1 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.UNIT_VERSION_CONFLICT,
    );
  });

  it('count=0 且行已在前一刻被删 → NOT_FOUND（非幂等，与品牌/分类同口径）', async () => {
    const { service, logs } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 1 }, null],
      txDeleteCount: 0,
    });
    await assert.rejects(
      service.delete({ id: '7', version: 1 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.UNIT_NOT_FOUND,
    );
    assert.equal(logs.length, 0);
  });

  it('目标本就不存在 → NOT_FOUND，不触发删除（非幂等，与品牌同口径）', async () => {
    let deleted = false;
    const { service } = stubService({
      findResults: [null],
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      service.delete({ id: '7', version: 0 }, operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.DICTIONARY.UNIT_NOT_FOUND,
    );
    assert.equal(deleted, false);
  });
});

describe('list 分页', () => {
  it('total 透传 + 行与 DTO 同形（无 productCount）+ 单条语句取 rows+total', async () => {
    const captured: Captured = {};
    const { queryService } = stubService({
      listRows: [ROW, { ...ROW, id: 8n, name: '箱' }],
      total: 42,
      captured,
    });
    const r = await queryService.list({ page: 2, pageSize: 20 } as never);
    assert.equal(r.total, 42);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), ['createdAt', 'id', 'name', 'status', 'version']);
    assert.ok(captured.listSql?.includes('WITH filtered AS'));
    assert.ok(captured.listSql?.includes('count(*)::bigint AS total FROM filtered'));
    assert.ok(captured.listSql?.includes('LEFT JOIN page p ON TRUE'));
    assert.deepEqual(captured.listValues?.slice(-2), [20, 20]);
  });

  it('status 与关键字同时并入 WHERE（隐藏停用 = status:enabled）', async () => {
    const captured: Captured = {};
    const { queryService } = stubService({ listRows: [], captured });
    await queryService.list({ page: 1, pageSize: 20, keyword: '件', status: 'enabled' } as never);
    assert.ok(captured.listSql?.includes('status ='));
    assert.ok(captured.listSql?.includes('name ILIKE'));
    assert.ok(captured.listValues?.includes('%件%'));
  });

  it('空页返回 {list:[], total:0}，且只发一条 SQL（rows 与 total 同快照）', async () => {
    const captured: Captured = {};
    const { queryService } = stubService({ listRows: [], captured });
    const r = await queryService.list({ page: 1, pageSize: 20 } as never);
    assert.deepEqual(r.list, []);
    assert.equal(r.total, 0);
    assert.equal(captured.rawCalls, 1);
  });

  it('超界空页 total 来自同一语句的保底行（空 list + 真实 total 不再二次计数）', async () => {
    const captured: Captured = {};
    const { queryService } = stubService({ listRows: [], total: 42, captured });
    const r = await queryService.list({ page: 99, pageSize: 20 } as never);
    assert.deepEqual(r.list, []);
    assert.equal(r.total, 42);
    assert.equal(captured.rawCalls, 1);
  });
});

describe('batchStatus', () => {
  it('已处于目标状态的行不进 where（updated 只计真实变化），version 自增', async () => {
    const captured: Captured = {};

    const { service, logs } = stubService({
      captured,
      batchRows: [{ id: 7n }, { id: 8n }],
    });
    const r = await service.batchStatus(
      { ids: ['7', '8', '9'], status: 'disabled' } as never,
      operator,
    );
    assert.deepEqual(captured.updateWhere, {
      id: { in: [7n, 8n, 9n] },
      status: { not: 'disabled' },
    });
    assert.deepEqual(captured.updateData, { status: 'disabled', version: { increment: 1 } });
    assert.equal(r.updated, 2);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.action, LOG_ACTIONS.UNIT_BATCH_STATUS);
    const detail = logs[0]?.detail as Record<string, unknown>;
    assert.equal(detail.count, 2);

    assert.deepEqual(detail.ids, ['7', '8']);
  });

  it('全部已是目标状态（updated=0）仍留审计日志，且 ids 为空', async () => {
    const { service, logs } = stubService({ batchRows: [] });
    const r = await service.batchStatus(
      { ids: ['7'], status: 'enabled' } as never,
      operator,
    );
    assert.equal(r.updated, 0);
    assert.equal(logs.length, 1);
    assert.deepEqual((logs[0]?.detail as Record<string, unknown>).ids, []);
  });
});

describe('batchDelete', () => {
  it('被引用与不存在分别进 skipped，其余在事务内删并留一条批量日志', async () => {
    const captured: Captured = {};
    const { service, logs } = stubService({
      listRows: [
        { ...ROW, id: 7n, name: '件' },
        { ...ROW, id: 8n, name: '箱' },
      ],
      grouped: [{ unitId: 8n, _count: { _all: 2 } }],
      txLocked: [{ id: 7n, name: '件' }],
      captured,
    });
    const r = await service.batchDelete({ ids: ['7', '8', '9'] } as never, operator);
    assert.equal(r.deleted, 1);
    assert.deepEqual(r.skipped, [
      { id: '8', name: '箱', reason: '已被商品引用', reasonCode: 'referenced' },
      { id: '9', name: '#9', reason: '不存在或已被删除', reasonCode: 'missing' },
    ]);
    assert.deepEqual(captured.txDeleteWhere, { id: { in: [7n] } });
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.action, LOG_ACTIONS.UNIT_BATCH_DELETE);
    const detail = logs[0]?.detail as Record<string, unknown>;
    assert.equal(detail.deleted, 1);
    assert.deepEqual(detail.candidates, [{ id: '7', name: '件' }]);
  });

  it('并发双删：锁读到 0 行 → deleted 0 且该 id 进 skipped（不给 {deleted:0, skipped:[]}）', async () => {
    const { service, logs } = stubService({
      listRows: [{ ...ROW, id: 7n, name: '件' }],
      txLocked: [],
      captured: {},
    });
    const r = await service.batchDelete({ ids: ['7'] } as never, operator);
    assert.equal(r.deleted, 0);

    assert.deepEqual(r.skipped, [
      { id: '7', name: '件', reason: '不存在或已被删除', reasonCode: 'missing' },
    ]);
    const detail = logs[0]?.detail as Record<string, unknown>;
    assert.equal(detail.deleted, 0);
    assert.equal(detail.attempted, 1);
    assert.equal((detail.skipped as unknown[]).length, 1);
    assert.deepEqual(detail.candidates, []);
  });

  it('预检之后、删除瞬间挂上引用（FK 竞态）→ PRODUCT_IN_USE，整批不删', async () => {
    const { service } = stubService({
      listRows: [{ ...ROW, id: 7n, name: '件' }],
      txLocked: [{ id: 7n, name: '件' }],
      txDeleteThrows: new Prisma.PrismaClientKnownRequestError('fk', {
        code: 'P2003',
        clientVersion: 'test',
      }),
    });
    await assert.rejects(
      service.batchDelete({ ids: ['7'] } as never, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.IN_USE);
        assert.match(e.message, /本次未删除任何单位/);
        return true;
      },
    );
  });

  it('全部跳过 → 也进事务留痕（审计与幂等回填同事务，写不进去就不许报成功）', async () => {
    const captured: Captured = {};
    const { service, logs } = stubService({
      listRows: [{ ...ROW, id: 8n, name: '箱' }],
      grouped: [{ unitId: 8n, _count: { _all: 1 } }],
      captured,
    });
    const r = await service.batchDelete({ ids: ['8'] } as never, operator);
    assert.equal(r.deleted, 0);
    assert.equal(r.skipped.length, 1);
    assert.equal(captured.txDeleteWhere, undefined);
    assert.equal(logs.length, 1);
  });
});

describe('options', () => {
  it('零参全量：findMany 无 where 含停用、id asc 保持预置单位序，行形 id/name/status（无 searchText）', async () => {
    let args: Record<string, unknown> | undefined;
    const prisma = {
      unit: {
        findMany: async (a: Record<string, unknown>) => {
          args = a;
          return [
            { id: 7n, name: '件', status: 'enabled' },
            { id: 3n, name: '箱', status: 'disabled' },
          ];
        },
      },
    };
    const service = new UnitQueryService(prisma as unknown as PrismaService);
    const r = await service.options();
    assert.deepEqual(args, {
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    assert.deepEqual(r.list, [
      { id: '7', name: '件', status: 'enabled' },
      { id: '3', name: '箱', status: 'disabled' },
    ]);
  });
});
