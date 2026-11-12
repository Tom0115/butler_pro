import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_STATUS, CUSTOMER_UPDATE_FIELDS, CustomerSaveSchema, ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { CustomerService } from './customer.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { OperationLogService } from '../system/operation-log.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';

type LogEntry = Record<string, unknown>;
const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

function row(over: Record<string, unknown> = {}) {
  return {
    id: 1n,
    name: '甲公司',
    status: 'enabled',
    contact: null,
    phone: null,
    address: null,
    email: null,
    wechat: null,
    taxNo: null,
    bankName: null,
    bankAccount: null,
    remark: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    version: 0,
    ...over,
  };
}

const DTO_KEYS = [
  'address',
  'bankAccount',
  'bankName',
  'contact',
  'createdAt',
  'email',
  'id',
  'name',
  'phone',
  'remark',
  'status',
  'taxNo',
  'version',
  'wechat',
].sort();

function makeService(prisma: Record<string, unknown>, logs: LogEntry[]) {
  const opLog = { log: async (entry: LogEntry) => logs.push(entry) };
  return new CustomerService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
}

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
  return new CustomerService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
}

type SqlCall = { text: string; values: unknown[] };

function captureRaw(handler: (call: SqlCall, index: number) => unknown) {
  const calls: SqlCall[] = [];
  const prisma = {
    $queryRaw: async (q: { strings: string[]; values: unknown[] }) => {
      const call = { text: q.strings.join('?'), values: q.values };
      calls.push(call);
      return handler(call, calls.length - 1);
    },
  };
  return { prisma, calls };
}

describe('list 单条 SQL 分页', () => {
  it('rows+total 由一条 count(*) OVER() 查询返回，显式列，分页参数化', async () => {
    const { prisma, calls } = captureRaw(() => [row({ total_count: 1n })]);
    const service = makeService(prisma, []);
    const r = await service.list({ status: CUSTOMER_STATUS.DISABLED, page: 2, pageSize: 20 });
    assert.equal(r.total, 1);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), DTO_KEYS);
    assert.equal(calls.length, 1, '命中时只发一条 SQL（不再 findMany+count 两往返）');
    assert.ok(calls[0]!.text.includes('count(*) OVER()'));
    assert.ok(calls[0]!.text.includes('status::text ='));
    assert.ok(calls[0]!.text.includes('LIMIT'));
    assert.deepEqual(calls[0]!.values.slice(-2), [20, 20]);
  });

  it('翻到空页仍给出真实 total（回退一次 count）', async () => {
    const { prisma, calls } = captureRaw((call) =>
      call.text.includes('count(*) OVER()') ? [] : [{ total: 5n }],
    );
    const service = makeService(prisma, []);
    const r = await service.list({ page: 9, pageSize: 20 });
    assert.equal(r.total, 5);
    assert.deepEqual(r.list, []);
    assert.equal(calls.length, 2);
  });
});

describe('关键字多字段包含匹配', () => {
  it('keyword 对 search_token/name/phone 做 OR（manage 另含 remark，不含冗余 contact）', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', page: 1, pageSize: 20 });
    const text = calls[0]!.text;
    assert.ok(text.includes('search_token LIKE'));
    assert.ok(text.includes('name ILIKE'));
    assert.ok(text.includes('phone ILIKE'));
    assert.ok(text.includes('remark ILIKE'), 'manage 默认含备注');
    assert.ok(!text.includes('contact ILIKE'), '联系人已在 searchToken，不单独分支');
    assert.ok(text.includes('CASE WHEN name_norm ='), '精确/前缀优先排序');
  });

  it('searchScope=picker 不搜备注', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', searchScope: 'picker', page: 1, pageSize: 20 });
    const text = calls[0]!.text;
    assert.ok(text.includes('search_token LIKE'));
    assert.ok(text.includes('phone ILIKE'));
    assert.ok(!text.includes('remark ILIKE'));
    assert.ok(!text.includes('contact ILIKE'));
  });

  it('只传 surface=picker 不搜备注且只给启用', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', surface: 'picker', page: 1, pageSize: 20 });
    const text = calls[0]!.text;
    assert.ok(!text.includes('remark ILIKE'));
    assert.ok(text.includes('status::text ='));
    assert.ok(calls[0]!.values.includes(CUSTOMER_STATUS.ENABLED));
  });

  it('surface=manage 与 searchScope=picker 冲突时以 surface 为准（仍搜备注）', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', surface: 'manage', searchScope: 'picker', page: 1, pageSize: 20 });
    assert.ok(calls[0]!.text.includes('remark ILIKE'));
    assert.ok(!calls[0]!.text.includes('status::text ='));
  });

  it('surface=picker 与 searchScope=manage 冲突时以 surface 为准（不搜备注、只给启用）', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', surface: 'picker', searchScope: 'manage', page: 1, pageSize: 20 });
    assert.ok(!calls[0]!.text.includes('remark ILIKE'));
    assert.ok(calls[0]!.text.includes('status::text ='));
  });

  it('只传 searchScope=picker（漏 surface）也按 picker 口径只给启用', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', searchScope: 'picker', page: 1, pageSize: 20 });
    assert.ok(calls[0]!.text.includes('status::text ='), '缺 surface 时仍应补启用过滤');
    assert.ok(calls[0]!.values.includes(CUSTOMER_STATUS.ENABLED));
  });

  it('manage 面（无 searchScope/surface）不加状态条件', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', page: 1, pageSize: 20 });
    assert.ok(!calls[0]!.text.includes('status::text ='));
  });
});

describe('create', () => {
  it('走 withWriteTx 写 creatorId，审计同事务', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const captured: { args?: { data?: Record<string, unknown> } } = {};
    const customer = {
      create: async (args: { data?: Record<string, unknown> }) => {
        captured.args = args;
        return row({ id: 7n, name: '新客户' });
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.create({ name: '新客户' }, operator, IP);
    assert.equal(r.id, 7);
    assert.equal(captured.args?.data?.creatorId, 1n);
    assert.match(String(captured.args?.data?.searchToken), /xinkehu/, 'create 写 searchToken（按名称生成）');
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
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
    const customer = {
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
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: CUSTOMER_STATUS.DISABLED },
      operator,
      IP,
    );
    assert.deepEqual(r, { updated: 2, skipped: [{ id: 3, reason: 'already' }] });
    assert.deepEqual(captured.where?.status, { not: CUSTOMER_STATUS.DISABLED });
    assert.deepEqual(captured.data, {
      status: CUSTOMER_STATUS.DISABLED,
      version: { increment: 1 },
    });
    assert.deepEqual(captured.select, { id: true });
    assert.deepEqual((logs[0]!.detail as { ids: number[] }).ids, [1, 2]);
    assert.equal((logs[0]!.detail as { skipped: number }).skipped, 1);
  });

  it('勾了但库里已不存在的行 → skipped.reason = missing', async () => {
    const customer = {
      updateManyAndReturn: async () => [{ id: 1n }],
      findMany: async () => [],
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, []);
    const r = await service.batchStatus(
      { ids: [1, 2, 3], status: CUSTOMER_STATUS.DISABLED },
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

describe('batchDelete', () => {
  it('被引用/不存在的客户跳过，只删可删行，审计带 attempted 且与删除同事务', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const deletedIds: bigint[] = [];
    const customer = {
      findMany: async () => [
        { id: 1n, name: '可删客户' },
        { id: 2n, name: '在用客户' },
      ],
      deleteMany: async (args: { where: { id: { in: bigint[] } } }) => {
        deletedIds.push(...args.where.id.in);
        return { count: args.where.id.in.length };
      },
    };
    const tx = {
      $queryRaw: async () => [{ id: 1n, name: '可删客户' }],
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
    };
    const prisma = {
      customer,
      salesOrder: { findMany: async () => [{ customerId: 2n }] },
      saleReturnOrder: { findMany: async () => [] },
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [1, 2, 3] }, operator, IP);
    assert.equal(r.deleted, 1);
    assert.deepEqual(deletedIds, [1n]);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        [2, '已有销售单'],
        [3, '不存在或已被删除'],
      ],
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      candidates: Array<{ id: number; name: string }>;
      skipped: unknown[];
    };
    assert.equal(detail.attempted, 3);
    assert.equal(detail.deleted, 1);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
    assert.deepEqual(detail.candidates, [{ id: 1, name: '可删客户' }]);
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
  });

  it('全部被跳过（0 删除）也留痕，且审计在事务内', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const customer = {
      findMany: async () => [{ id: 2n, name: '在用客户' }],
      deleteMany: async () => ({ count: 0 }),
    };
    const tx = {
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
    };
    const prisma = {
      customer,
      salesOrder: { findMany: async () => [{ customerId: 2n }] },
      saleReturnOrder: { findMany: async () => [] },
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [2, 9] }, operator, IP);
    assert.equal(r.deleted, 0);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        [2, '已有销售单'],
        [9, '不存在或已被删除'],
      ],
    );
    const detail = logs[0]!.detail as { attempted: number; deleted: number; skipped: unknown[] };
    assert.equal(detail.attempted, 2);
    assert.equal(detail.deleted, 0);
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
    assert.ok(optsSeen[0]?.tx, '0 删除的审计也必须在事务内');
  });

  it('锁读只拿到部分候选：锁不到的补 skipped，deleted + skipped = attempted', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const customer = {
      findMany: async () => [
        { id: 1n, name: 'A' },
        { id: 2n, name: 'B' },
      ],
      deleteMany: async () => ({ count: 1 }),
    };
    const tx = {
      $queryRaw: async () => [{ id: 1n, name: 'A' }],
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
    };
    const prisma = {
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: [1, 2] }, operator, IP);
    assert.equal(r.deleted, 1);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [[2, '不存在或已被删除']],
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      skipped: unknown[];
      candidates: Array<{ id: number; name: string }>;
    };
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
    assert.deepEqual(detail.candidates, [{ id: 1, name: 'A' }]);
  });

  it('并发双删锁读到 0 行 → 不白调 deleteMany，且不会返回 {deleted:0, skipped:[]}', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    let deleteCalled = false;
    const customer = {
      findMany: async () => [{ id: 1n, name: 'A' }],
      deleteMany: async () => {
        deleteCalled = true;
        return { count: 0 };
      },
    };
    const tx = {
      $queryRaw: async () => [],
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
    };
    const prisma = {
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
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

  it('删除瞬间挂上引用（FK 竞态）→ CUSTOMER_IN_USE，整批不删', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const customer = {
      findMany: async () => [{ id: 1n, name: 'A' }],
      deleteMany: async () => {
        throw new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'test' });
      },
    };
    const tx = {
      $queryRaw: async () => [{ id: 1n, name: 'A' }],
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
    };
    const prisma = {
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    await assert.rejects(
      () => service.batchDelete({ ids: [1] }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.IN_USE);
        assert.match(err.message, /本次未删除任何客户/);
        return true;
      },
    );
  });
});

describe('update 乐观锁', () => {
  it('CAS 失败（updateManyAndReturn 空）→ CUSTOMER_VERSION_CONFLICT 带 currentVersion/expectedVersion', async () => {
    const customer = {
      findUnique: async (args: { select?: unknown }) =>
        args.select ? { version: 5 } : row({ name: '旧名', version: 5 }),
      updateManyAndReturn: async () => [],
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, []);
    await assert.rejects(
      () => service.update({ id: 1, version: 3, name: '新名' }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.VERSION_CONFLICT);
        const d = err.bizDetails as { currentVersion: number; expectedVersion: number };
        assert.equal(d.currentVersion, 5);
        assert.equal(d.expectedVersion, 3);
        return true;
      },
    );
  });

  it('差量无改动 → 直接返回 before，不涨 version、不写审计', async () => {
    const logs: LogEntry[] = [];
    let updateCalled = false;
    const customer = {
      findUnique: async () => row({ name: '同名', version: 2 }),
      updateManyAndReturn: async () => {
        updateCalled = true;
        return [];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    const r = await service.update({ id: 1, version: 2, name: '同名' }, operator, IP);
    assert.equal(r.name, '同名');
    assert.equal(r.version, 2);
    assert.equal(updateCalled, false);
    assert.equal(logs.length, 0);
  });

  it('name 变更 → patch 带 searchToken（按新名重算），审计 changed 只含 name', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      findUnique: async () => row({ name: '旧名', contact: null, version: 2 }),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return [row({ name: '新名', contact: null, version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    const r = await service.update({ id: 1, version: 2, name: '新名' }, operator, IP);
    assert.equal(r.name, '新名');
    assert.match(String(captured.data?.searchToken), /xinming/, '改名重算 searchToken');
    assert.deepEqual((logs[0]!.detail as { changed: string[] }).changed, ['name']);
  });

  it('只改 status（name/contact 缺省）→ data 不带 searchToken', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      findUnique: async () => row({ name: '同名', contact: null, version: 2 }),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return [row({ name: '同名', contact: null, status: 'disabled', version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await service.update({ id: 1, version: 2, status: CUSTOMER_STATUS.DISABLED }, operator, IP);
    assert.equal('searchToken' in (captured.data ?? {}), false);
  });
});

describe('update 契约一致性', () => {
  it('CUSTOMER_UPDATE_FIELDS 与 CustomerSaveSchema 字段集合一致（+status），防手工清单漂移', () => {
    const expected = [...Object.keys(CustomerSaveSchema.shape), 'status'].sort();
    assert.deepEqual([...CUSTOMER_UPDATE_FIELDS].sort(), expected);
  });

  it('陈旧 version + 无改动 → 仍抛 CUSTOMER_VERSION_CONFLICT（P2-1 回归）', async () => {
    let updateCalled = false;
    const customer = {
      findUnique: async () => row({ name: '同名', version: 5 }),
      updateManyAndReturn: async () => {
        updateCalled = true;
        return [];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, []);
    await assert.rejects(
      () => service.update({ id: 1, version: 3, name: '同名' }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.VERSION_CONFLICT);
        const d = err.bizDetails as { currentVersion: number; expectedVersion: number };
        assert.equal(d.currentVersion, 5);
        assert.equal(d.expectedVersion, 3);
        return true;
      },
    );
    assert.equal(updateCalled, false, '版本不符应在 diff 前拦截，不应进入写');
  });
});

describe('delete 边界', () => {
  it('删除 0 行但行仍在且版本一致 → DATA_CONFLICT（不静默成功）', async () => {
    const customer = {
      findUnique: async (args: { select?: Record<string, unknown> }) =>
        args.select && Object.keys(args.select).length === 1
          ? { version: 3 }
          : { name: 'A', status: 'enabled', version: 3 },
      deleteMany: async () => ({ count: 0 }),
    };
    const tx = {
      customer,
      salesOrder: { findMany: async () => [] },
      saleReturnOrder: { findMany: async () => [] },
    };
    const prisma = {
      customer,
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeService(prisma, []);
    await assert.rejects(
      () => service.delete({ id: 1, version: 3 }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal((e as BizException).bizCode, ERR.SYSTEM.DATA_CONFLICT);
        return true;
      },
    );
  });
});

describe('ensure', () => {
  it('同名且已停用 → CUSTOMER_DISABLED，details.reason=archive_disabled_conflict', async () => {
    const prisma = {
      $queryRaw: async () => [{ id: 1n, name: '客户A', status: 'disabled' }],
      customer: { findMany: async () => [] },
    };
    const service = makeService(prisma, []);
    await assert.rejects(
      () => service.ensure({ name: '客户A' }, operator, IP),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.DISABLED);
        const d = err.bizDetails as { reason: string };
        assert.equal(d.reason, 'archive_disabled_conflict');
        return true;
      },
    );
  });

  it('不存在 → 新建时写 searchToken（按名称生成）+ creatorId', async () => {
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      create: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return { id: 9n, name: '新客' };
      },
      findMany: async () => [],
    };
    const prisma = {
      $queryRaw: async () => [],
      customer,
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }),
    };
    const service = makeService(prisma, []);
    const r = await service.ensure({ name: '新客' }, operator, IP);
    assert.equal(r.created, true);
    assert.equal(captured.data?.creatorId, 1n);
    assert.match(String(captured.data?.searchToken), /xinke/, 'ensure 写 searchToken');
  });
});
