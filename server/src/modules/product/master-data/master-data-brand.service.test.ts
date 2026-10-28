import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import { MasterDataBrandService } from './master-data-brand.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';

/**
 * brandDelete 单测（P2/P3 加固，纯逻辑不连库）。
 *
 * 四个不变量：
 * 1. 删除是幂等语义——目标不存在直接成功，不报错（P3）；
 * 2. 被商品引用（应用层或并发窗口 FK P2003）一律 IN_USE，不是 NOT_FOUND；
 * 3. 带 version 时 CAS（deleteMany id+version）；count=0 再区分「并发已删→幂等成功」
 *    与「版本已变→BRAND_VERSION_CONFLICT」；
 * 4. 成功删除写审计，detail 记录删除前的 name/status（P2）。
 */

type LogEntry = Record<string, unknown>;

function stubService(opts: {
  before?: { name: string; status: string } | null;
  referenced?: { id: bigint } | null;
  deleteMany?: () => Promise<{ count: number }>;
  afterDeleteFind?: { id: bigint } | null;
  captured?: { where?: Record<string, unknown> };
  logs?: LogEntry[];
}) {
  const logs = opts.logs ?? [];
  let findUniqueCalls = 0;
  const prisma = {
    brand: {
      findUnique: async () => {
        findUniqueCalls += 1;
        if (findUniqueCalls === 1) return opts.before ?? null;
        return opts.afterDeleteFind ?? null;
      },
      deleteMany: async (args?: { where?: Record<string, unknown> }) => {
        if (opts.captured) opts.captured.where = args?.where;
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
  const service = new MasterDataBrandService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs };
}

const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

describe('brandDelete', () => {
  it('目标不存在 → 幂等成功，不触发删除也不写审计（P3）', async () => {
    let deleted = false;
    const { service, logs } = stubService({
      before: null,
      deleteMany: async () => {
        deleted = true;
        return { count: 1 };
      },
    });
    const r = await service.brandDelete(1, 0, operator, IP);
    assert.deepEqual(r, { success: true });
    assert.equal(deleted, false);
    assert.equal(logs.length, 0);
  });

  it('被商品引用 → IN_USE，不触发删除', async () => {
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
      () => service.brandDelete(1, 0, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.IN_USE,
    );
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
      () => service.brandDelete(1, 0, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.IN_USE,
    );
  });

  it('version 不匹配（count=0 且仍存在）→ BRAND_VERSION_CONFLICT', async () => {
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED },
      deleteMany: async () => ({ count: 0 }),
      afterDeleteFind: { id: 1n },
    });
    await assert.rejects(
      () => service.brandDelete(1, 5, operator, IP),
      (e: unknown) =>
        e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT,
    );
  });

  it('count=0 且回查已不存在（并发已删）→ 幂等成功', async () => {
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED },
      deleteMany: async () => ({ count: 0 }),
      afterDeleteFind: null,
    });
    const r = await service.brandDelete(1, 5, operator, IP);
    assert.deepEqual(r, { success: true });
  });

  it('删除成功写审计，detail 记录 name/status', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({
      before: { name: '正泰', status: BRAND_STATUS.ENABLED },
      deleteMany: async () => ({ count: 1 }),
      logs,
    });
    const r = await service.brandDelete(1, 3, operator, IP);
    assert.deepEqual(r, { success: true });
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0].detail, { name: '正泰', status: BRAND_STATUS.ENABLED });
    assert.equal(logs[0].targetDesc, '品牌 正泰');
  });

  it('带 version 时 CAS 条件含 version；不带时退化为无条件 where', async () => {
    const withVersion: { where?: Record<string, unknown> } = {};
    const s1 = stubService({ before: { name: 'x', status: BRAND_STATUS.ENABLED }, captured: withVersion });
    await s1.service.brandDelete(1, 7, operator, IP);
    assert.deepEqual(withVersion.where, { id: 1n, version: 7 });

    const noVersion: { where?: Record<string, unknown> } = {};
    const s2 = stubService({ before: { name: 'x', status: BRAND_STATUS.ENABLED }, captured: noVersion });
    await s2.service.brandDelete(1, undefined, operator, IP);
    assert.deepEqual(noVersion.where, { id: 1n });
  });
});

// ---------------- brandEnsure ----------------
// 不变量：
// 1. 命中已有（同口径：快路径/归一兜底）直接复用，created:false，不新建；
// 2. 命中但停用 → BRAND_DISABLED（停用品牌不得作新引用）；
// 3. 新建走 create，写 searchToken（与检索同源）+ creatorId，并写审计 created:true；
// 4. 并发被抢先建（P2002）→ 回读已有行 created:false；回读发现停用仍抛 BRAND_DISABLED；
//    回读不到则原样上抛，不吞并发错。

type EnsureRow = { id: bigint; name: string; status: string };
type EnsureCreateData = { name: string; searchToken: string; creatorId: bigint };

function stubEnsure(opts: {
  queryResults?: EnsureRow[][]; // $queryRaw 每次调用返回：第 1 次=预检，第 2 次=P2002 回读
  fallbackRows?: EnsureRow[]; // 快路径查不到时 nameMatchKey 兜底比对的候选
  create?: (data: EnsureCreateData) => Promise<{ id: bigint; name: string }>;
  logs?: LogEntry[];
  captured?: { data?: EnsureCreateData; calls: number };
}) {
  const logs = opts.logs ?? [];
  const captured = opts.captured ?? { calls: 0 };
  let q = 0;
  const prisma = {
    $queryRaw: async () => opts.queryResults?.[q++] ?? [],
    brand: {
      findMany: async () => opts.fallbackRows ?? [],
      create: async (args: { data: EnsureCreateData }) => {
        captured.calls += 1;
        captured.data = args.data;
        return opts.create ? opts.create(args.data) : { id: 99n, name: args.data.name };
      },
    },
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

describe('brandEnsure', () => {
  it('已存在（快路径命中）→ 直接复用 created:false，不新建不写审计', async () => {
    const { service, captured, logs } = stubEnsure({
      queryResults: [[{ id: 3n, name: '正泰', status: BRAND_STATUS.ENABLED }]],
    });
    const r = await service.brandEnsure({ name: '正泰' }, operator, IP);
    assert.deepEqual(r, { id: 3, name: '正泰', created: false });
    assert.equal(captured.calls, 0);
    assert.equal(logs.length, 0);
  });

  it('已存在但停用 → BRAND_DISABLED', async () => {
    const { service } = stubEnsure({
      queryResults: [[{ id: 3n, name: '正泰', status: BRAND_STATUS.DISABLED }]],
    });
    await assert.rejects(
      () => service.brandEnsure({ name: '正泰' }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_DISABLED,
    );
  });

  it('快路径未命中、归一后同名（大小写/空白）→ 复用已有 created:false', async () => {
    const { service, captured } = stubEnsure({
      queryResults: [[]],
      fallbackRows: [{ id: 7n, name: 'CHINT', status: BRAND_STATUS.ENABLED }],
    });
    const r = await service.brandEnsure({ name: 'chint' }, operator, IP);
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
    const r = await service.brandEnsure({ name: '九牧' }, operator, IP);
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
    const r = await service.brandEnsure({ name: '某牌' }, operator, IP);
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
    await assert.rejects(
      () => service.brandEnsure({ name: '某牌' }, operator, IP),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.BRAND_DISABLED,
    );
  });

  it('P2002 但回读不到（极小窗口）→ 原样上抛，不吞并发错', async () => {
    const { service } = stubEnsure({
      queryResults: [[], []],
      create: async () => {
        throw p2002();
      },
    });
    await assert.rejects(
      () => service.brandEnsure({ name: '某牌' }, operator, IP),
      (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002',
    );
  });
});
