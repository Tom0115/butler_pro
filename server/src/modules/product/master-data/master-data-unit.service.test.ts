import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { MasterDataUnitService } from './master-data-unit.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

/**
 * 单位档案写路径单测（2026-10-29 与品牌对齐后补，纯逻辑不连库）。
 *
 * 五个不变量：
 * 1. 列表关键字走共享构造器：`%` 必须被转义（漏转义的症状是「搜 % 命中全表」）；
 * 2. 编辑是乐观锁 CAS（updateMany where id+version，version 自增），
 *    count=0 二义：行已删 → NOT_FOUND、version 陈旧 → UNIT_VERSION_CONFLICT；
 * 3. 删除引用预检命中即停（findFirst），有引用 → IN_USE 且不触发删除；
 * 4. 删除**非**幂等（与品牌相反）：并发窗口内该行已消失 → NOT_FOUND 而非 success；
 * 5. create 只落 name（契约层已不收 status），删除审计带 detail{name,status}。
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

function stubService(opts: {
  listRows?: Row[];
  /** unit.findUnique 依次返回的结果；用尽后返回 null */
  findResults?: Array<unknown>;
  created?: Row;
  updateMany?: () => Promise<{ count: number }>;
  referenced?: { id: bigint } | null;
  deleteMany?: () => Promise<{ count: number }>;
  captured?: {
    listWhere?: Record<string, unknown>;
    listSelect?: Record<string, unknown>;
    updateWhere?: Record<string, unknown>;
    updateData?: Record<string, unknown>;
    deleteWhere?: Record<string, unknown>;
    createData?: Record<string, unknown>;
  };
  logs?: LogEntry[];
}) {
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
      findUnique: async () => (queue.length > 0 ? queue.shift() : null),
      create: async (args: { data?: Record<string, unknown> }) => {
        if (opts.captured) opts.captured.createData = args?.data;
        return opts.created ?? ROW;
      },
      updateMany: async (args: { where?: Record<string, unknown>; data?: Record<string, unknown> }) => {
        if (opts.captured) {
          opts.captured.updateWhere = args?.where;
          opts.captured.updateData = args?.data;
        }
        return opts.updateMany ? opts.updateMany() : { count: 1 };
      },
      deleteMany: async (args: { where?: Record<string, unknown> }) => {
        if (opts.captured) opts.captured.deleteWhere = args?.where;
        return opts.deleteMany ? opts.deleteMany() : { count: 1 };
      },
    },
    product: {
      findFirst: async () => opts.referenced ?? null,
    },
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

describe('unitList', () => {
  it('关键字 % 被转义（否则 LIKE 通配符命中全表）', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ listRows: [ROW], captured });
    await service.unitList({ keyword: '%' } as never);
    assert.deepEqual(captured.listWhere, {
      name: { contains: '\\%', mode: 'insensitive' },
    });
  });

  it('关键字缺省 → 不加 name 条件；select 带 version', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ listRows: [ROW], captured });
    const r = await service.unitList({} as never);
    assert.deepEqual(captured.listWhere, {});
    assert.equal(captured.listSelect?.version, true);
    assert.equal(r.list[0]?.version, 3);
  });
});

describe('unitCreate', () => {
  it('只落 name：status 不在契约里，服务层也不透传', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({ captured });
    await service.unitCreate({ name: '件' } as never, operator, IP);
    assert.deepEqual(captured.createData, { name: '件' });
  });
});

describe('unitUpdate', () => {
  it('命中 version：CAS where 带 id+version，并自增 version', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled' }, { ...ROW, name: '箱' }],
    });
    const r = await service.unitUpdate(7, { id: 7, name: '箱', version: 2 } as never, operator, IP);
    assert.deepEqual(captured.updateWhere, { id: 7n, version: 2 });
    assert.deepEqual(captured.updateData, {
      name: '箱',
      status: undefined,
      version: { increment: 1 },
    });
    assert.equal(r.name, '箱');
    assert.equal(logs.length, 1);
    assert.equal((logs[0]?.detail as Record<string, unknown>).after, '箱');
  });

  it('count=0 且行仍在 → UNIT_VERSION_CONFLICT（并发丢失更新）', async () => {
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled' }, { id: 7n }],
      updateMany: async () => ({ count: 0 }),
    });
    await assert.rejects(
      service.unitUpdate(7, { id: 7, name: '箱', version: 1 } as never, operator, IP),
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
      updateMany: async () => ({ count: 0 }),
    });
    await assert.rejects(
      service.unitUpdate(7, { id: 7, name: '箱', version: 1 } as never, operator, IP),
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
      updateMany: async () => {
        cas = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      service.unitUpdate(7, { id: 7, name: '箱', version: 0 } as never, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_NOT_FOUND,
    );
    assert.equal(cas, false);
  });
});

describe('unitDelete', () => {
  it('被商品引用 → IN_USE，且不触发删除', async () => {
    let deleted = false;
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled' }],
      referenced: { id: 1n },
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    await assert.rejects(
      service.unitDelete(7, 0, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.IN_USE,
    );
    assert.equal(deleted, false);
  });

  it('带 version：deleteMany where 带 id+version，成功写 detail{name,status}', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service, logs } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled' }],
    });
    const r = await service.unitDelete(7, 2, operator, IP);
    assert.deepEqual(r, { success: true });
    assert.deepEqual(captured.deleteWhere, { id: 7n, version: 2 });
    assert.deepEqual(logs[0]?.detail, { name: '件', status: 'enabled' });
  });

  it('不带 version（旧调用方）：where 退化为仅 id', async () => {
    const captured: Parameters<typeof stubService>[0]['captured'] = {};
    const { service } = stubService({
      captured,
      findResults: [{ name: '件', status: 'enabled' }],
    });
    await service.unitDelete(7, undefined, operator, IP);
    assert.deepEqual(captured.deleteWhere, { id: 7n });
  });

  it('count=0 且行仍在 → UNIT_VERSION_CONFLICT', async () => {
    const { service } = stubService({
      findResults: [{ name: '件', status: 'enabled' }, { id: 7n }],
      deleteMany: async () => ({ count: 0 }),
    });
    await assert.rejects(
      service.unitDelete(7, 1, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_VERSION_CONFLICT,
    );
  });

  it('count=0 且行已在前一刻被删 → NOT_FOUND（单位删除非幂等，与品牌相反）', async () => {
    const { service, logs } = stubService({
      findResults: [{ name: '件', status: 'enabled' }, null],
      deleteMany: async () => ({ count: 0 }),
    });
    await assert.rejects(
      service.unitDelete(7, 1, operator, IP),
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
      service.unitDelete(7, 0, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.UNIT_NOT_FOUND,
    );
    assert.equal(deleted, false);
  });
});
