import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { MasterDataUnitService } from './master-data-unit.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';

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
        if (args?.select) return opts.batchRows ?? [{ id: 7n }];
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
      findFirst: async () => {
        if (opts.captured) opts.captured.refProbe = true;
        return opts.referenced ?? null;
      },
      groupBy: async (args: Record<string, unknown>) => {
        if (opts.captured) opts.captured.groupByArgs = args;
        return opts.grouped ?? [];
      },
    },

    $queryRaw: async (q?: { strings?: string[]; values?: unknown[] }) => {
      if (opts.captured) opts.captured.rawCalls = (opts.captured.rawCalls ?? 0) + 1;
      const text = q?.strings ? q.strings.join('?') : '';
      if (opts.captured && text.includes('count(*) OVER()')) {
        opts.captured.listSql = text;
        opts.captured.listValues = q?.values;
      }
      if (text.includes('count(*) OVER()')) {
        const rows = opts.listRows ?? [];
        const total = opts.total ?? rows.length;
        return rows.map((r) => ({ ...r, total_count: total }));
      }
      if (text.includes('SELECT count(*) AS total FROM units')) {
        return [{ total: opts.total ?? 0 }];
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
  const service = new MasterDataUnitService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs };
}

const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
}

describe('list', () => {
  it('关键字 % 被转义（否则 LIKE 通配符命中全表）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ listRows: [ROW], captured });
    await service.list({ keyword: '%' } as never);
    assert.ok(captured.listSql?.includes('name ILIKE'));
    assert.ok(captured.listValues?.includes('%\\%%'));
  });

  it('关键字缺省 → 不加 name 条件；单条窗口查询', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ listRows: [ROW], captured });
    const r = await service.list({} as never);
    assert.ok(captured.listSql?.includes('count(*) OVER()'));
    assert.equal(captured.listSql?.includes('ILIKE'), false);
    assert.equal(r.total, 1);
  });
});

describe('create', () => {
  it('只落 name：status 不在契约里，服务层也不透传', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ captured });
    await service.create({ name: '件' } as never, operator, IP);
    assert.deepEqual(captured.createData, { name: '件', nameNorm: normalizeForDup('件') });
  });

  it('撞唯一键 → PRODUCT_UNIT_EXISTS（不落 500），且失败不写审计', async () => {    const { service, logs } = stubService({
      createThrows: p2002(),
      dupHits: [{ id: 9n, name: '件', status: 'enabled' }],
    });
    await assert.rejects(
      service.create({ name: '件' } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_EXISTS);
        assert.match(e.message, /已存在/);
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });

  it('撞唯一键且同名档已停用 → 文案说明"被停用档占用"并给启用/改名两条出路', async () => {
    const { service } = stubService({
      createThrows: p2002(),
      dupHits: [{ id: 9n, name: '件', status: 'disabled' }],
    });
    await assert.rejects(
      service.create({ name: '件' } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_EXISTS);
        assert.match(e.message, /停用状态/);
        assert.match(e.message, /启用/);
        assert.match(e.message, /隐藏停用单位/, '要说清为什么在单位管理里看不到它');
        assert.equal(
          (e.bizDetails as { reason?: string }).reason,
          'archive_disabled_conflict',
          'details 给程序看：将来做引导或统计频率不必解析中文',
        );
        return true;
      },
    );
  });
});

describe('update', () => {
  it('命中 version：CAS where 带 id+version，并自增 version', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 2 }],
    });
    const r = await service.update({ id: 7, name: '箱', version: 2 } as never, operator, IP);
    assert.deepEqual(captured.updateWhere, { id: 7n, version: 2 });

    assert.deepEqual(captured.updateData, {
      name: '箱',
      nameNorm: normalizeForDup('箱'),
      version: { increment: 1 },
    });
    assert.equal('status' in (captured.updateData ?? {}), false);
    assert.equal(r.name, '箱');
    assert.equal(logs.length, 1);
    assert.equal((logs[0]?.detail as Record<string, unknown>).after, '箱');
  });

  it('只改 status：data 里不带 name，审计只记 status 变化', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 5 }],
    });
    await service.update({ id: 7, status: 'disabled', version: 5 } as never, operator, IP);
    assert.deepEqual(captured.updateData, { status: 'disabled', version: { increment: 1 } });
    assert.equal('name' in (captured.updateData ?? {}), false);
    assert.deepEqual(logs[0]?.detail, { statusBefore: 'enabled', statusAfter: 'disabled' });
  });

  it('三个字段都没变但令牌陈旧 → 仍报 UNIT_VERSION_CONFLICT（P2-1：空改动不绕过乐观锁）', async () => {
    const { service, logs } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 9, createdAt: ROW.createdAt }],
    });
    await assert.rejects(
      () => service.update({ id: 7, name: '件', version: 3 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_VERSION_CONFLICT);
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
      service.update({ id: 7, name: '箱', version: 1 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_VERSION_CONFLICT);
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
      service.update({ id: 7, name: '箱', version: 1 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_NOT_FOUND);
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
      service.update({ id: 7, name: '箱', version: 0 } as never, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_NOT_FOUND,
    );
    assert.equal(cas, false);
  });

  it('改名撞唯一键 → PRODUCT_UNIT_EXISTS（不落 500），失败不写审计', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 3 }],
      updateThrows: p2002(),
      dupHits: [{ id: 9n, name: '箱', status: 'enabled' }],
    });
    await assert.rejects(
      service.update({ id: 7, name: '箱', version: 3 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_EXISTS);
        assert.match(e.message, /已存在/);
        return true;
      },
    );

    assert.equal(captured.rawCalls, 1);
    assert.equal(logs.length, 0);
  });

  it('改名撞已停用档 → 文案带档名并给出"看不到它在哪"的真相（不是笼统重名）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 3 }],
      updateThrows: p2002(),
      dupHits: [{ id: 9n, name: '箱', status: 'disabled' }],
    });
    await assert.rejects(
      service.update({ id: 7, name: '箱', version: 3 } as never, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal(e.bizCode, ERR.PRODUCT.UNIT_EXISTS);
        assert.match(e.message, /箱/);
        assert.match(e.message, /停用状态/);
        assert.match(e.message, /启用/);
        assert.equal((e.bizDetails as { reason?: string }).reason, 'archive_disabled_conflict');
        return true;
      },
    );
    assert.equal(captured.rawCalls, 1);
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
      service.delete({ id: 7, version: 0 }, operator, IP),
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
      service.delete({ id: 7, version: 4 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_VERSION_CONFLICT,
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
    const r = await service.delete({ id: 7, version: 2 }, operator, IP);
    assert.deepEqual(r, { success: true });
    assert.deepEqual(captured.deleteWhere, { id: 7n, version: 2 });
    assert.deepEqual(logs[0]?.detail, { name: '件', status: 'enabled' });
  });

  it('version=0 也必须进 CAS 条件（0 是合法版本号，不能走真值判断）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled', version: 0 }],
    });
    await service.delete({ id: 7, version: 0 }, operator, IP);
    assert.deepEqual(captured.deleteWhere, { id: 7n, version: 0 });
  });

  it('count=0 且行仍在 → UNIT_VERSION_CONFLICT（读与删之间被别人改过）', async () => {
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 1 }, { id: 7n }],
      txDeleteCount: 0,
    });
    await assert.rejects(
      service.delete({ id: 7, version: 1 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_VERSION_CONFLICT,
    );
  });

  it('count=0 且行已在前一刻被删 → NOT_FOUND（单位删除非幂等，与品牌相反）', async () => {
    const { service, logs } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 1 }, null],
      txDeleteCount: 0,
    });
    await assert.rejects(
      service.delete({ id: 7, version: 1 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_NOT_FOUND,
    );
    assert.equal(logs.length, 0);
  });

  it('目标本就不存在 → NOT_FOUND，不触发删除（与品牌幂等语义区分）', async () => {
    let deleted = false;
    const { service } = stubService({
      findResults: [null],
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      service.delete({ id: 7, version: 0 }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_NOT_FOUND,
    );
    assert.equal(deleted, false);
  });
});

describe('list 分页', () => {
  it('total 透传 + 行与 DTO 同形（无 productCount）+ 单条窗口查询取 rows+total', async () => {
    const captured: Captured = {};
    const { service } = stubService({
      listRows: [ROW, { ...ROW, id: 8n, name: '箱' }],
      total: 42,
      captured,
    });
    const r = await service.list({ page: 2, pageSize: 20 } as never);
    assert.equal(r.total, 42);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), ['createdAt', 'id', 'name', 'status', 'version']);
    assert.ok(captured.listSql?.includes('count(*) OVER()'));
    assert.deepEqual(captured.listValues?.slice(-2), [20, 20]);
  });

  it('status 与关键字同时并入 WHERE（隐藏停用 = status:enabled）', async () => {
    const captured: Captured = {};
    const { service } = stubService({ listRows: [], captured });
    await service.list({ page: 1, pageSize: 20, keyword: '件', status: 'enabled' } as never);
    assert.ok(captured.listSql?.includes('status::text ='));
    assert.ok(captured.listSql?.includes('name ILIKE'));
    assert.ok(captured.listValues?.includes('%件%'));
  });

  it('空页返回 {list:[], total:0}', async () => {
    const captured: Captured = {};
    const { service } = stubService({ listRows: [], captured });
    const r = await service.list({ page: 1, pageSize: 20 } as never);
    assert.deepEqual(r.list, []);
    assert.equal(r.total, 0);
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
      { ids: [7, 8, 9], status: 'disabled' } as never,
      operator,
      IP,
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

    assert.deepEqual(detail.ids, [7, 8]);
  });

  it('全部已是目标状态（updated=0）仍留审计日志，且 ids 为空', async () => {
    const { service, logs } = stubService({ batchRows: [] });
    const r = await service.batchStatus(
      { ids: [7], status: 'enabled' } as never,
      operator,
      IP,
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
    const r = await service.batchDelete({ ids: [7, 8, 9] } as never, operator, IP);
    assert.equal(r.deleted, 1);
    assert.deepEqual(r.skipped, [
      { id: 8, name: '箱', reason: '已被商品引用' },
      { id: 9, name: '#9', reason: '不存在或已被删除' },
    ]);
    assert.deepEqual(captured.txDeleteWhere, { id: { in: [7n] } });
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.action, LOG_ACTIONS.UNIT_BATCH_DELETE);
    const detail = logs[0]?.detail as Record<string, unknown>;
    assert.equal(detail.deleted, 1);
    assert.deepEqual(detail.candidates, [{ id: 7, name: '件' }]);
  });

  it('并发双删：锁读到 0 行 → deleted 0 且该 id 进 skipped（不给 {deleted:0, skipped:[]}）', async () => {
    const { service, logs } = stubService({
      listRows: [{ ...ROW, id: 7n, name: '件' }],
      txLocked: [],
      captured: {},
    });
    const r = await service.batchDelete({ ids: [7] } as never, operator, IP);
    assert.equal(r.deleted, 0);

    assert.deepEqual(r.skipped, [{ id: 7, name: '#7', reason: '不存在或已被删除' }]);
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
      service.batchDelete({ ids: [7] } as never, operator, IP),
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
    const r = await service.batchDelete({ ids: [8] } as never, operator, IP);
    assert.equal(r.deleted, 0);
    assert.equal(r.skipped.length, 1);
    assert.equal(captured.txDeleteWhere, undefined);
    assert.equal(logs.length, 1);
  });
});
