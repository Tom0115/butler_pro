import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_OPTIONS_LIMIT, CUSTOMER_STATUS, CUSTOMER_UPDATE_FIELDS, ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { CustomerService } from './customer.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { OperationLogService } from '../system/operation-log.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { normalizeForDup } from '../../common/utils/name-dup.js';

type LogEntry = Record<string, unknown>;
const operator = { id: 1n, username: 'tester' } as never;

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

type RefReasonRow = { customerId: bigint; reason: string };

function refRaw(rows: RefReasonRow[], lockRows: unknown[]) {
  return async (q: unknown) => {
    const strings = Array.isArray(q)
      ? (q as string[])
      : ((q as { strings?: string[] })?.strings ?? []);
    if (strings.join('?').includes('sales_orders')) return rows;
    return lockRows;
  };
}

describe('list 单条 SQL 分页', () => {
  it('rows+total 由一条「count 子查询 LEFT JOIN 分页子查询」返回，显式列，分页参数化', async () => {
    const { prisma, calls } = captureRaw(() => [row({ total_count: 1n })]);
    const service = makeService(prisma, []);
    const r = await service.list({ status: CUSTOMER_STATUS.DISABLED, page: 2, pageSize: 20 });
    assert.equal(r.total, 1);
    assert.deepEqual(Object.keys(r.list[0]!).sort(), DTO_KEYS);
    assert.equal(calls.length, 1, '只发一条 SQL（rows 与 total 同快照）');
    assert.ok(calls[0]!.text.includes('count(*) AS total_count'));
    assert.ok(calls[0]!.text.includes('LEFT JOIN'));
    assert.ok(calls[0]!.text.includes('status::text ='));
    assert.ok(calls[0]!.text.includes('LIMIT'));
    assert.deepEqual(calls[0]!.values.slice(-2), [20, 20]);
  });

  it('空页只发一条 SQL：total 取自 LEFT JOIN 保底行并剥掉，不再二次计数', async () => {
    const { prisma, calls } = captureRaw(() => [{ id: null, total_count: 5n }]);
    const service = makeService(prisma, []);
    const r = await service.list({ page: 9, pageSize: 20 });
    assert.equal(r.total, 5);
    assert.deepEqual(r.list, []);
    assert.equal(calls.length, 1, '空页不得回退第二条 count');
  });
});

describe('关键字单列检索', () => {
  it('keyword 只对 search_token 做包含匹配，不再散到 name/phone/remark', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲', page: 1, pageSize: 20 });
    const text = calls[0]!.text;
    assert.ok(text.includes('search_token LIKE'));
    assert.ok(!text.includes('name ILIKE'));
    assert.ok(!text.includes('phone ILIKE'));
    assert.ok(!text.includes('remark ILIKE'));
    assert.ok(!text.includes('contact ILIKE'), '联系人已在 searchToken，不单独分支');
    assert.ok(text.includes('CASE WHEN name_norm ='), '精确/前缀优先排序');
  });

  it('关键词取 compact needle；纯符号回退 raw', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: 'K-1', page: 1, pageSize: 20 });
    assert.ok(calls[0]!.values.includes('%k1%'), 'compact needle');
    assert.ok(!calls[0]!.values.includes('%k-1%'), '不再双 needle');
    await service.list({ keyword: '★★★', page: 1, pageSize: 20 });
    assert.ok(calls[1]!.values.includes('%★★★%'), '纯符号关键词回退 raw');
  });

  it('多词仍按 AND 叠加，每个词一条 search_token 条件', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({ keyword: '甲 乙', page: 1, pageSize: 20 });
    const text = calls[0]!.text;
    assert.equal((text.match(/search_token LIKE/g) ?? []).length, 4, '两个词 × count/分页两处 WHERE');
    assert.ok(calls[0]!.values.includes('%甲%'));
    assert.ok(calls[0]!.values.includes('%乙%'));
  });

  it('status 传值收窄状态，缺省不过滤（管理面）', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.list({
      keyword: '甲',
      status: CUSTOMER_STATUS.ENABLED,
      page: 1,
      pageSize: 20,
    });
    assert.ok(calls[0]!.text.includes('status::text ='));
    assert.ok(calls[0]!.values.includes(CUSTOMER_STATUS.ENABLED));
    await service.list({ keyword: '甲', page: 1, pageSize: 20 });
    assert.ok(!calls[1]!.text.includes('status::text ='));
  });
});

describe('options 选择面', () => {
  it('默认只给启用，浏览面不分页、LIMIT 取契约上限', async () => {
    const { prisma, calls } = captureRaw(() => [
      { id: 7n, name: '甲公司', status: CUSTOMER_STATUS.ENABLED },
    ]);
    const service = makeService(prisma, []);
    const r = await service.options({});
    const text = calls[0]!.text;
    assert.ok(text.includes('status::text ='));
    assert.ok(calls[0]!.values.includes(CUSTOMER_STATUS.ENABLED));
    assert.ok(text.includes('LIMIT'));
    assert.ok(calls[0]!.values.includes(CUSTOMER_OPTIONS_LIMIT));
    assert.ok(!text.includes('id IN'));
    assert.ok(!text.includes('CASE WHEN name_norm ='), '无关键字不加相关性排序');
    assert.deepEqual(r.list, [{ id: '7', name: '甲公司', status: CUSTOMER_STATUS.ENABLED }]);
  });

  it('includeDisabled 去掉状态条件（浏览全部含停用）', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.options({ includeDisabled: true });
    assert.ok(!calls[0]!.text.includes('status::text ='));
    assert.ok(calls[0]!.text.includes('TRUE'));
  });

  it('keyword 复用 search_token 单列检索：compact needle、多词 AND', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.options({ keyword: 'K-1' });
    assert.ok(calls[0]!.text.includes('search_token LIKE'));
    assert.ok(calls[0]!.values.includes('%k1%'));
    assert.ok(!calls[0]!.values.includes('%k-1%'));
    await service.options({ keyword: '甲 乙' });
    assert.equal((calls[1]!.text.match(/search_token LIKE/g) ?? []).length, 2);
    assert.ok(calls[1]!.values.includes('%甲%'));
    assert.ok(calls[1]!.values.includes('%乙%'));
    assert.ok(calls[1]!.text.includes('CASE WHEN name_norm ='), '有关键字加相关性排序');
  });

  it('selectedIds 恒回填：绕过关键字/状态、置顶、LIMIT 随已选数量放宽', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.options({ keyword: '甲', selectedIds: ['155', '156'] });
    const text = calls[0]!.text;
    assert.ok(text.includes('OR id IN'), '回填走独立的 OR 分支，不被关键字 AND 掉');
    assert.ok(text.includes('ORDER BY (id IN'), '已选客户钉在结果最前');
    assert.ok(calls[0]!.values.includes(155n));
    assert.ok(calls[0]!.values.includes(156n));
    assert.ok(calls[0]!.values.includes(2 + CUSTOMER_OPTIONS_LIMIT), 'LIMIT = 已选数 + 浏览面上限');
  });

  it('通配符关键词转义，% 不命中全表', async () => {
    const { prisma, calls } = captureRaw(() => []);
    const service = makeService(prisma, []);
    await service.options({ keyword: '%' });
    assert.ok(calls[0]!.values.includes('%\\%%'));
  });
});

describe('create', () => {
  it('走 withWriteTx 写 creatorId，审计同事务，detail 带 11 字段基线快照', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const captured: { args?: { data?: Record<string, unknown> } } = {};
    const customer = {
      create: async (args: { data?: Record<string, unknown> }) => {
        captured.args = args;
        return row({ id: 7n, name: '新客户', contact: '张三', phone: '13900001111' });
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.create({ name: '新客户A', contact: '张三', phone: '13900001111' }, operator);
    assert.equal(r.id, '7');
    assert.equal(captured.args?.data?.creatorId, 1n);
    assert.equal(captured.args?.data?.nameNorm, normalizeForDup('新客户A'), 'create 写 nameNorm（大写被归一小写）');
    const token = String(captured.args?.data?.searchToken);
    assert.match(token, /xinkehu/, 'create 写 searchToken（按名称生成）');
    assert.match(token, /zhangsan/, 'create 的 searchToken 含联系人');
    assert.ok(token.includes('13900001111'), 'create 的 searchToken 含电话');
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
    assert.deepEqual(Object.keys((logs[0]!.detail as { snapshot: Record<string, unknown> }).snapshot).sort(), [
      'address', 'bankAccount', 'bankName', 'contact', 'email', 'name', 'phone', 'remark', 'status', 'taxNo', 'wechat',
    ]);
    assert.equal((logs[0]!.detail as { snapshot: { contact: string } }).snapshot.contact, '张三');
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
      { ids: ['1', '2', '3'], status: CUSTOMER_STATUS.DISABLED },
      operator,
    );
    assert.deepEqual(r, { updated: 2, skipped: [{ id: '3', reason: 'already' }] });
    assert.deepEqual(captured.where?.status, { not: CUSTOMER_STATUS.DISABLED });
    assert.deepEqual(captured.data, {
      status: CUSTOMER_STATUS.DISABLED,
      version: { increment: 1 },
    });
    assert.deepEqual(captured.select, { id: true });
    assert.deepEqual((logs[0]!.detail as { ids: string[] }).ids, ['1', '2']);
    assert.deepEqual(
      (logs[0]!.detail as { skipped: Array<{ id: string; reason: string }> }).skipped,
      [{ id: '3', reason: 'already' }],
    );
  });

  it('勾了但库里已不存在的行 → skipped.reason = missing', async () => {
    const customer = {
      updateManyAndReturn: async () => [{ id: 1n }],
      findMany: async () => [],
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, []);
    const r = await service.batchStatus(
      { ids: ['1', '2', '3'], status: CUSTOMER_STATUS.DISABLED },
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
    const refs = [{ customerId: 2n, reason: '已有销售单' }];
    const tx = {
      $queryRaw: refRaw(refs, [{ id: 1n, name: '可删客户' }]),
      customer,
    };
    const prisma = {
      customer,
      $queryRaw: refRaw(refs, []),
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: ['1', '2', '3'] }, operator);
    assert.equal(r.deleted, 1);
    assert.deepEqual(deletedIds, [1n]);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        ['2', '已有销售单'],
        ['3', '不存在或已被删除'],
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
    assert.deepEqual(detail.candidates, [{ id: '1', name: '可删客户' }]);
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
  });

  it('全部被跳过（0 删除）也留痕，且审计在事务内', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const customer = {
      findMany: async () => [{ id: 2n, name: '在用客户' }],
      deleteMany: async () => ({ count: 0 }),
    };
    const refs = [{ customerId: 2n, reason: '已有销售单' }];
    const tx = {
      customer,
      $queryRaw: refRaw(refs, []),
    };
    const prisma = {
      customer,
      $queryRaw: refRaw(refs, []),
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: ['2', '9'] }, operator);
    assert.equal(r.deleted, 0);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [
        ['2', '已有销售单'],
        ['9', '不存在或已被删除'],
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
      $queryRaw: refRaw([], [{ id: 1n, name: 'A' }]),
      customer,
    };
    const prisma = {
      customer,
      $queryRaw: refRaw([], []),
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    const r = await service.batchDelete({ ids: ['1', '2'] }, operator);
    assert.equal(r.deleted, 1);
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason]),
      [['2', '不存在或已被删除']],
    );
    const detail = logs[0]!.detail as {
      attempted: number;
      deleted: number;
      skipped: unknown[];
      candidates: Array<{ id: number; name: string }>;
    };
    assert.equal(detail.deleted + detail.skipped.length, detail.attempted);
    assert.deepEqual(detail.candidates, [{ id: '1', name: 'A' }]);
  });

  it('并发双删锁读到 0 行 → deleteMany 收空集，且不会返回 {deleted:0, skipped:[]}', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    let deletedIds: bigint[] | null = null;
    const customer = {
      findMany: async () => [{ id: 1n, name: 'A' }],
      deleteMany: async (args: { where: { id: { in: bigint[] } } }) => {
        deletedIds = args.where.id.in;
        return { count: 0 };
      },
    };
    const tx = {
      $queryRaw: refRaw([], []),
      customer,
    };
    const prisma = {
      customer,
      $queryRaw: refRaw([], []),
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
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
      $queryRaw: refRaw([], [{ id: 1n, name: 'A' }]),
      customer,
    };
    const prisma = {
      customer,
      $queryRaw: refRaw([], []),
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeServiceWithOpts(prisma, logs, optsSeen);
    await assert.rejects(
      () => service.batchDelete({ ids: ['1'] }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.IN_USE);
        assert.match(err.message, /本次删除未生效/);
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
      () => service.update({ id: '1', version: 3, name: '新名' }, operator),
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
    const r = await service.update({ id: '1', version: 2, name: '同名' }, operator);
    assert.equal(r.name, '同名');
    assert.equal(r.version, 2);
    assert.equal(updateCalled, false);
    assert.equal(logs.length, 0);
  });

  it('name 变更 → patch 带 searchToken（按新名重算并保留电话），审计 changed 只含 name', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      findUnique: async () => row({ name: '旧名', contact: null, phone: '13900001111', version: 2 }),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return [row({ name: '新名', contact: null, phone: '13900001111', version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    const r = await service.update({ id: '1', version: 2, name: '新名A' }, operator);
    assert.equal(r.name, '新名');
    const token = String(captured.data?.searchToken);
    assert.match(token, /xinming/, '改名重算 searchToken');
    assert.ok(token.includes('13900001111'), '未变的电话仍在 searchToken');
    assert.equal(captured.data?.nameNorm, normalizeForDup('新名A'), '改名重算 nameNorm（大写被归一小写）');
    assert.deepEqual((logs[0]!.detail as { changed: string[] }).changed, ['name']);
  });

  it('contact 变更 → 按终态重算 searchToken（保留未变电话），审计 changed 只含 contact', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      findUnique: async () => row({ name: '同名', contact: '张三', phone: '13900001111', version: 2 }),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return [row({ name: '同名', contact: '李四', phone: '13900001111', version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await service.update({ id: '1', version: 2, contact: '李四' }, operator);
    const token = String(captured.data?.searchToken);
    assert.match(token, /lisi/, '新联系人进 searchToken');
    assert.ok(token.includes('13900001111'), '未变的电话仍在 searchToken');
    assert.deepEqual((logs[0]!.detail as { changed: string[] }).changed, ['contact']);
  });

  it('phone 变更 → 按终态重算 searchToken（保留未变联系人），审计 changed 只含 phone', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      findUnique: async () => row({ name: '同名', contact: '张三', phone: '13900001111', version: 2 }),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return [row({ name: '同名', contact: '张三', phone: '13900002222', version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await service.update({ id: '1', version: 2, phone: '13900002222' }, operator);
    const token = String(captured.data?.searchToken);
    assert.ok(token.includes('13900002222'), '新电话进 searchToken');
    assert.ok(!token.includes('13900001111'), '旧电话不在 searchToken');
    assert.match(token, /zhangsan/, '未变的联系人仍在 searchToken');
    assert.deepEqual((logs[0]!.detail as { changed: string[] }).changed, ['phone']);
  });

  it('多字段变更 → 审计 detail 三件套 {changed,before,after} 与终态逐键一致', async () => {
    const logs: LogEntry[] = [];
    const customer = {
      findUnique: async () =>
        row({ name: '旧名', contact: '张三', phone: '13900001111', remark: null, version: 2 }),
      updateManyAndReturn: async () =>
        [row({ name: '新名', contact: '张三', phone: '13900001111', remark: '回头客', version: 3 })],
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await service.update({ id: '1', version: 2, name: '新名', remark: '回头客' }, operator);
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0]!.detail, {
      changed: ['name', 'remark'],
      before: { name: '旧名', remark: null },
      after: { name: '新名', remark: '回头客' },
    });
  });

  it('contact 清空（null）→ 写 null 且 searchToken 去旧联系人留电话，审计 changed 只含 contact', async () => {
    const logs: LogEntry[] = [];
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      findUnique: async () => row({ name: '同名', contact: '张三', phone: '13900001111', version: 2 }),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return [row({ name: '同名', contact: null, phone: '13900001111', version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await service.update({ id: '1', version: 2, contact: null }, operator);
    assert.equal(captured.data?.contact, null, '清空语义：写入 null 而非回填旧值');
    const token = String(captured.data?.searchToken);
    assert.ok(!token.includes('zhangsan'), '清空后旧联系人不在 searchToken');
    assert.ok(token.includes('13900001111'), '未变的电话仍在 searchToken');
    assert.deepEqual((logs[0]!.detail as { changed: string[] }).changed, ['contact']);
  });

  it('档案不存在 → CUSTOMER_NOT_FOUND（loadBefore 即拦截，不进入写、不写审计）', async () => {
    const logs: LogEntry[] = [];
    let updateCalled = false;
    const customer = {
      findUnique: async () => null,
      updateManyAndReturn: async () => {
        updateCalled = true;
        return [];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await assert.rejects(
      () => service.update({ id: '1', version: 2, name: '新名' }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal((e as BizException).bizCode, ERR.CUSTOMER.NOT_FOUND);
        return true;
      },
    );
    assert.equal(updateCalled, false);
    assert.equal(logs.length, 0);
  });

  it('只改 status（name/contact/phone 缺省）→ data 不带 searchToken', async () => {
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
    await service.update({ id: '1', version: 2, status: CUSTOMER_STATUS.DISABLED }, operator);
    assert.equal('searchToken' in (captured.data ?? {}), false);
  });

  it('改名撞唯一键 → CUSTOMER_EXISTS（update 专属文案，不引导启用停用档），失败不写审计', async () => {
    const logs: LogEntry[] = [];
    const customer = {
      findUnique: async () => row({ name: '旧名', contact: null, version: 2 }),
      updateManyAndReturn: async () => {
        throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const service = makeService(prisma, logs);
    await assert.rejects(
      () => service.update({ id: '1', version: 2, name: '新名' }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.EXISTS);
        assert.equal(
          err.bizMessage,
          '客户名称已存在（含已停用客户）。请换一个名称，或到客户管理核对同名客户',
        );
        return true;
      },
    );
    assert.equal(logs.length, 0);
  });
  it('P2034 重试后按重读 before 重算补丁（无状态闭包）', async () => {
    const captured: Array<Record<string, unknown> | undefined> = [];
    let attempt = 0;
    const customer = {
      findUnique: async () =>
        row(
          attempt === 0
            ? { name: '旧名', phone: '13900000001', version: 2 }
            : { name: '改', phone: '13900000002', version: 2 },
        ),
      updateManyAndReturn: async (args: { data?: Record<string, unknown> }) => {
        attempt += 1;
        captured.push(args.data);
        if (attempt === 1) {
          throw new Prisma.PrismaClientKnownRequestError('write conflict', {
            code: 'P2034',
            clientVersion: 'test',
          });
        }
        return [row({ name: '新名', phone: '13900000002', version: 3 })];
      },
    };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }) };
    const logs: LogEntry[] = [];
    const service = makeService(prisma, logs);
    const r = await service.update({ id: '1', version: 2, name: '新名' }, operator);
    assert.equal(attempt, 2, 'P2034 触发一次真实重试');
    assert.match(String(captured[0]?.searchToken), /13900000001/, '第一次尝试按当时的 before 算派生列');
    assert.ok(!String(captured[1]?.searchToken).includes('13900000001'), '重试不残留上一轮派生列');
    assert.match(String(captured[1]?.searchToken), /13900000002/, '重试按重读的 before 重算派生列');
    assert.deepEqual(logs[0]?.detail, { changed: ['name'], before: { name: '改' }, after: { name: '新名' } });
    assert.equal(r.version, 3);
  });
});

describe('update 契约一致性', () => {
  it('CUSTOMER_UPDATE_FIELDS 钉死 12 键字面清单（wire 面变更需同步服务端 SELECT/快照/toData/toDto）', () => {
    assert.deepEqual([...CUSTOMER_UPDATE_FIELDS], [
      'name',
      'contact',
      'phone',
      'address',
      'email',
      'wechat',
      'taxNo',
      'bankName',
      'bankAccount',
      'remark',
      'status',
    ]);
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
      () => service.update({ id: '1', version: 3, name: '同名' }, operator),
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
  it('成功删除 → 审计 detail.snapshot 带锁读行的 11 字段快照', async () => {
    const logs: LogEntry[] = [];
    const full = row({ contact: '李四', phone: '13800002222', taxNo: '91110000TAX' });
    const customer = {
      findUnique: async (args: { select?: Record<string, unknown> }) =>
        args.select && Object.keys(args.select).length === 1 ? { version: full.version } : full,
      deleteMany: async () => ({ count: 1 }),
    };
    const tx = { customer, $queryRaw: refRaw([], []) };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) };
    const service = makeService(prisma, logs);
    const r = await service.delete({ id: '1', version: full.version }, operator);
    assert.deepEqual(r, { success: true });
    const snapshot = (logs[0]!.detail as { snapshot: Record<string, unknown> }).snapshot;
    assert.equal(Object.keys(snapshot).length, 11);
    assert.equal(snapshot.contact, '李四');
    assert.equal(snapshot.taxNo, '91110000TAX');
    assert.equal((logs[0]!.detail as Record<string, unknown>).name, undefined, '旧 {name,status} 形已收编');
  });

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
      $queryRaw: refRaw([], []),
    };
    const prisma = {
      customer,
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const service = makeService(prisma, []);
    await assert.rejects(
      () => service.delete({ id: '1', version: 3 }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        assert.equal((e as BizException).bizCode, ERR.SYSTEM.DATA_CONFLICT);
        return true;
      },
    );
  });

  it('被引用（预检命中）→ CUSTOMER_IN_USE 友好文案，不进删除、不留审计', async () => {
    const logs: LogEntry[] = [];
    let deleteCalled = false;
    const before = row({ contact: '李四' });
    const customer = {
      findUnique: async (args: { select?: Record<string, unknown> }) =>
        args.select && Object.keys(args.select).length === 1 ? { version: before.version } : before,
      deleteMany: async () => {
        deleteCalled = true;
        return { count: 1 };
      },
    };
    const tx = { customer, $queryRaw: refRaw([{ customerId: 1n, reason: '已有销售单' }], []) };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) };
    const service = makeService(prisma, logs);
    await assert.rejects(
      () => service.delete({ id: '1', version: before.version }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.IN_USE);
        assert.match(err.message, /已有销售单/);
        assert.match(err.message, /可改为停用/);
        return true;
      },
    );
    assert.equal(deleteCalled, false, '预检命中应在 deleteMany 前拦截');
    assert.equal(logs.length, 0, '被拦不留审计');
  });

  it('预检通过但删除瞬间挂上引用（P2003 FK 竞态）→ CUSTOMER_IN_USE 竞态文案', async () => {
    const before = row();
    const customer = {
      findUnique: async (args: { select?: Record<string, unknown> }) =>
        args.select && Object.keys(args.select).length === 1 ? { version: before.version } : before,
      deleteMany: async () => {
        throw new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'test' });
      },
    };
    const tx = { customer, $queryRaw: refRaw([], []) };
    const prisma = { customer, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) };
    const service = makeService(prisma, []);
    await assert.rejects(
      () => service.delete({ id: '1', version: before.version }, operator),
      (e: unknown) => {
        assert.ok(e instanceof BizException);
        const err = e as BizException;
        assert.equal(err.bizCode, ERR.CUSTOMER.IN_USE);
        assert.match(err.message, /本次未删除/);
        assert.match(err.message, /请刷新后重试/);
        assert.doesNotMatch(err.message, /可改为停用/);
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
      () => service.ensure({ name: '客户A' }, operator),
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

  it('不存在 → 新建时写 searchToken（按名称生成）+ creatorId + 基线快照', async () => {
    const captured: { data?: Record<string, unknown> } = {};
    const customer = {
      create: async (args: { data?: Record<string, unknown> }) => {
        captured.data = args.data;
        return {
          id: 9n,
          name: '新客',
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
        };
      },
      findMany: async () => [],
    };
    const prisma = {
      $queryRaw: async () => [],
      customer,
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }),
    };
    const service = makeService(prisma, []);
    const r = await service.ensure({ name: '新客B' }, operator);
    assert.equal(r.created, true);
    assert.equal(captured.data?.creatorId, 1n);
    assert.equal(captured.data?.nameNorm, normalizeForDup('新客B'), 'ensure 写 nameNorm（大写被归一小写）');
    assert.match(String(captured.data?.searchToken), /xinke/, 'ensure 写 searchToken');
  });

  it('不存在 → 审计 detail 带 11 字段基线快照', async () => {
    const logs: LogEntry[] = [];
    const customer = {
      create: async () => ({
        id: 9n,
        name: '新客',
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
      }),
      findMany: async () => [],
    };
    const prisma = {
      $queryRaw: async () => [],
      customer,
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ customer }),
    };
    const service = makeService(prisma, logs);
    await service.ensure({ name: '新客' }, operator);
    assert.equal((logs[0]!.detail as { snapshot: { name: string } }).snapshot.name, '新客');
    assert.equal(
      Object.keys((logs[0]!.detail as { snapshot: Record<string, unknown> }).snapshot).length,
      11,
    );
  });
});
