import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { MasterDataUnitService } from './master-data-unit.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { runWithIdempotency } from '../../../common/idempotency/idempotency.complete.js';

/**
 * 单位档案写路径单测（2026-10-29 与品牌对齐后补，纯逻辑不连库）。
 *
 * 六条不变量：
 * 1. 列表关键字走共享构造器：`%` 必须被转义（漏转义的症状是「搜 % 命中全表」）；
 * 2. 编辑是乐观锁 CAS（updateManyAndReturn where id+version，version 自增；
 *    写与返回同一条语句，所以拿到的必然是本次写入的行）；
 *    返回空数组二义：行已删 → NOT_FOUND、version 陈旧 → UNIT_VERSION_CONFLICT；
 * 3. 删除引用预检命中即停（findFirst），有引用 → IN_USE 且不触发删除；
 * 4. 删除**非**幂等（与品牌相反）：并发窗口内该行已消失 → NOT_FOUND 而非 success；
 * 5. create 只落 name（契约层已不收 status），删除审计带 detail{name,status}；
 * 6. create/update 撞唯一键都走 guardDb → refineNameConflict：失败不落 500、不写审计，
 *    重名文案按同名档状态细化（已停用 → 引导先启用）；
 * 7. 批量启停 updated 只计真实变化行，审计 detail.ids 只记这些行（勾了 3 个只改 2 个时，
 *    未变的那个不能进日志——否则事后按日志追责会算错人）；
 * 8. 批量删除的 deleted 取 deleteMany 返回的 count（事务内那次 findMany 只是"删除前还活着"），
 *    审计记 detail.candidates = 本次尝试删除的行（带名字），并发时会多于 count。
 */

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
  groupByArgs?: Record<string, unknown>;
  updateWhere?: Record<string, unknown>;
  updateData?: Record<string, unknown>;
  deleteWhere?: Record<string, unknown>;
  createData?: Record<string, unknown>;
  /** $queryRaw（findMasterDataByName 快路径）被调用次数：用于证明「撞键后确实回查了」 */
  rawCalls?: number;
  txDeleteWhere?: Record<string, unknown>;
  /** 引用预检（product.findFirst）是否被真的发出：证明「版本先去引用之前返回」 */
  refProbe?: boolean;
}

interface StubOpts {
  listRows?: Row[];
  /** unit.count 的返回值（缺省 = listRows.length） */
  total?: number;
  /** product.groupBy 的分组计数：只看批量删除的引用预检（列表已不再显示引用数） */
  grouped?: Array<{ unitId: bigint; _count: { _all: number } }>;
  /** unit.findUnique 依次返回的结果；用尽后返回 null */
  findResults?: Array<unknown>;
  created?: Row;
  /** 批量启停 RETURNING 回来的行（= 真正变更的行）；缺省 = 命中 1 行 */
  batchRows?: Array<{ id: bigint }>;
  /** updateManyAndReturn 返回的行：缺省 = 命中并返回写入后的行；[] = CAS 未命中 */
  updateRows?: Row[];
  /** 探针：CAS 语句被真的发出时回调（用于断言「不该发 CAS」的路径） */
  casProbe?: () => void;
  referenced?: { id: bigint } | null;
  deleteMany?: () => Promise<{ count: number }>;
  /** 批量删除事务内锁读到的行（FOR NO KEY UPDATE；名字进审计 candidates） */
  txLocked?: Array<{ id: bigint; name: string }>;
  /** 事务内 deleteMany 实际删除行数；缺省 = txAlive.length（并发下另一路先删时可给 0） */
  txDeleteCount?: number;
  /** 事务内 deleteMany 抛出的错误（模拟预检之后、删除瞬间挂上引用的 FK 竞态） */
  txDeleteThrows?: unknown;
  /** unit.create 抛出的错误（模拟并发撞唯一键 P2002） */
  createThrows?: unknown;
  /** unit.updateMany 抛出的错误（模拟改名撞唯一键 P2002） */
  updateThrows?: unknown;
  /** findMasterDataByName 快路径（$queryRaw）命中的同名行，用于重名文案细化 */
  dupHits?: Array<{ id: bigint; name: string; status: string }>;
  /** 事务内幂等回填的桩（配合 runWithIdempotency 断言「回填发生在事务里」） */
  idempotencyUpdateMany?: (args: Record<string, unknown>) => Promise<{ count: number }>;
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
      // 乐观锁 CAS 与批量启停都走 updateManyAndReturn（写与返回同一语句）：
      // 带 select 的是批量启停（只要 id，用 batchRows 指定真正变更的行）；
      // 不带 select 的是 CAS，缺省 = 命中一行并带回写入后的行；updateRows: [] = CAS 未命中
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
    // refineNameConflict → findMasterDataByName 的快路径（lower(name) 表达式唯一索引）
    $queryRaw: async () => {
      if (opts.captured) opts.captured.rawCalls = (opts.captured.rawCalls ?? 0) + 1;
      return opts.dupHits ?? [];
    },
    $transaction: async (
      input: unknown,
      _opts?: { isolationLevel?: string },
    ) =>
      Array.isArray(input)
        ? // list 的 rows/total 用数组形式（只读 RepeatableRead 快照）
          Promise.all(input)
        : // 事务里给的是同一套委托（写路径全部搬进事务后，findUnique/create/updateManyAndReturn
          // 都要能拿到），只有 $queryRaw 保持「锁读 → txLocked」的语义；deleteMany 额外记 txDeleteWhere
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
            // completeIdempotency 在没有 ALS 上下文时是 no-op；给了桩就用来断言「确实在事务里回填」
            idempotencyKey: {
              updateMany: opts.idempotencyUpdateMany ?? (async () => ({ count: 0 })),
            },
            // 批量删除的「锁定即真相」：锁读按 id 升序，锁不到的行由 service 补进 skipped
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

// Prisma 已知错误可直接实例化（坑 61 之外的老套路，见 guard-db.test.ts）——不走真库也能驱动 guardDb
function p2002() {
  return new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
}

describe('list', () => {
  it('关键字 % 被转义（否则 LIKE 通配符命中全表）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ listRows: [ROW], captured });
    await service.list({ keyword: '%' } as never);
    assert.deepEqual(captured.listWhere, {
      name: { contains: '\\%', mode: 'insensitive' },
    });
  });

  it('关键字缺省 → 不加 name 条件；select 带 version', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ listRows: [ROW], captured });
    const r = await service.list({} as never);
    assert.deepEqual(captured.listWhere, {});
    assert.equal(captured.listSelect?.version, true);
    assert.equal(r.list[0]?.version, 3);
  });
});

describe('create', () => {
  it('只落 name：status 不在契约里，服务层也不透传', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ captured });
    await service.create({ name: '件' } as never, operator, IP);
    assert.deepEqual(captured.createData, { name: '件' });
  });

  it('幂等回填在事务内：写成功后把 (scope,key) 标成 completed', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const { service } = stubService({
      idempotencyUpdateMany: async (args) => {
        calls.push(args);
        return { count: 1 };
      },
    });
    await runWithIdempotency({ scope: 'unit-create', key: 'k-1', requestHash: 'h-1' }, () =>
      service.create({ name: '件' } as never, operator, IP),
    );
    assert.equal(calls.length, 1);
    assert.equal((calls[0]?.data as Record<string, unknown>).status, 'completed');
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
      findResults: [{ name: '件', status: 'enabled' }],
    });
    const r = await service.update({ id: 7, name: '箱', version: 2 } as never, operator, IP);
    assert.deepEqual(captured.updateWhere, { id: 7n, version: 2 });
    // 差量：只带 name 的请求，data 里不能出现 status（否则会把别人刚改的状态写回旧值）
    assert.deepEqual(captured.updateData, {
      name: '箱',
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

  it('三个字段都没变 → 不发 CAS、不涨 version、不写审计（陈旧令牌也不误报冲突）', async () => {
    let cas = false;
    const { service, logs } = stubService({
      findResults: [{ name: '件', status: 'enabled', version: 9, createdAt: ROW.createdAt }],
      casProbe: () => {
        cas = true;
      },
    });
    const r = await service.update({ id: 7, name: '件', version: 3 } as never, operator, IP);
    assert.equal(cas, false);
    assert.equal(r.version, 9);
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
      findResults: [{ name: '件', status: 'enabled' }, null],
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
      findResults: [{ name: '件', status: 'enabled' }],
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
    // 撞键后必须回查一次定位同名档（去掉 .catch(refineNameConflict) 时这里是 0）
    assert.equal(captured.rawCalls, 1);
    assert.equal(logs.length, 0);
  });

  it('改名撞已停用档 → 文案带档名并给出"看不到它在哪"的真相（不是笼统重名）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled' }],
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
  it('total 透传 + 行与 DTO 同形（无 productCount）+ rows/total 走同一只读快照事务', async () => {
    const captured: Captured = {};
    const { service } = stubService({
      listRows: [ROW, { ...ROW, id: 8n, name: '箱' }],
      total: 42,
      captured,
    });
    const r = await service.list({ page: 2, pageSize: 20 } as never);
    assert.equal(r.total, 42);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), ['createdAt', 'id', 'name', 'status', 'version']);
    // 引用数已下线：不该再发任何 groupBy
    assert.equal(captured.groupByArgs, undefined);
  });

  it('status 与关键字同时并入 where（隐藏停用 = status:enabled）', async () => {
    const captured: Captured = {};
    const { service } = stubService({ listRows: [], captured });
    await service.list({ page: 1, pageSize: 20, keyword: '件', status: 'enabled' } as never);
    assert.deepEqual(captured.listWhere, {
      name: { contains: '件', mode: 'insensitive' },
      status: 'enabled',
    });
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
    // 勾了 3 个（7/8/9），其中 9 已是停用态、不进 where → RETURNING 只回 7/8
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
    // 审计只记真正变更的行：未变的 9 不能出现在 ids 里（否则事后追责会算到它头上）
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
    // 另一路已经删掉：本路必须告诉调用方「这个 id 没删成、原因是不存在」，而不是静默零反馈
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
