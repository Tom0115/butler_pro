import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { passwordCrypto } from '../../../common/security/password-crypto.js';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { UserService } from './user.service.js';
import type { UserRow } from './user-plan.js';

type LogEntry = Record<string, unknown>;
const operator = { id: 1n, username: 'admin' } as never;

function makeRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 5n,
    username: 'cashier',
    name: '收银员',
    status: 'enabled',
    version: 3,
    lastLoginAt: null,
    remark: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    passwordHash: 'x',
    tokenVersion: 0,
    updatedAt: new Date(),
    ...overrides,
  } as unknown as UserRow;
}

interface Harness {
  service: UserService;
  logs: LogEntry[];
  optsSeen: Array<{ tx?: unknown } | undefined>;
  tx: {
    user: {
      findUnique: (args?: unknown) => Promise<unknown>;
      create: (args: { data: Record<string, unknown> }) => Promise<UserRow>;
      updateManyAndReturn: (args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => Promise<UserRow[]>;
    };
    $queryRaw: <T>(sql: unknown) => Promise<T[]>;
  };
  createArgs: Array<{ data: Record<string, unknown> }>;
  updateArgs: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>;
  rawSqls: unknown[];
  txOpened: number;
}

function makeService(opts: {
  rowsOnFind: Array<Record<string, unknown> | null>;
  rawResult?: Array<Record<string, unknown>>;
}): Harness {
  const logs: LogEntry[] = [];
  const optsSeen: Array<{ tx?: unknown } | undefined> = [];
  const createArgs: Array<{ data: Record<string, unknown> }> = [];
  const updateArgs: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const rawSqls: unknown[] = [];
  let txOpened = 0;
  let findCalls = 0;
  const tx = {
    user: {
      findUnique: async () => {
        const row = opts.rowsOnFind[Math.min(findCalls, opts.rowsOnFind.length - 1)];
        findCalls += 1;
        return row;
      },
      create: async (args: { data: Record<string, unknown> }) => {
        createArgs.push(args);
        return makeRow({ remark: args.data.remark as string | null });
      },
      updateManyAndReturn: async (args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        updateArgs.push(args);
        return [makeRow(opts.rawResult?.[0] ?? {})];
      },
    },
    $queryRaw: async <T>(sql: unknown): Promise<T[]> => {
      rawSqls.push(sql);
      return (opts.rawResult ?? []).map((r) => makeRow(r)) as T[];
    },
  };
  const prisma = {
    $transaction: async (fn: (t: unknown) => Promise<unknown>) => {
      txOpened += 1;
      return fn(tx);
    },
  };
  const opLog = {
    log: async (entry: LogEntry, o?: { tx?: unknown }) => {
      logs.push(entry);
      optsSeen.push(o);
    },
  };
  const service = new UserService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, optsSeen, tx, createArgs, updateArgs, rawSqls, txOpened };
}

describe('UserService.create', () => {
  it('密码哈希后落库，审计快照与业务写同事务', async () => {
    const h = makeService({ rowsOnFind: [null] });
    const dto = { username: 'cashier', password: 'secret123', name: '收银员', remark: '一号台' } as never;
    const r = await h.service.create(dto, operator);
    assert.equal(r.id, '5');
    const data = h.createArgs[0]!.data;
    assert.equal(data.username, 'cashier');
    assert.ok(typeof data.passwordHash === 'string' && data.passwordHash !== 'secret123');
    const hashVerify = await passwordCrypto.compare('secret123', String(data.passwordHash));
    assert.equal(hashVerify, true);
    assert.equal(h.logs.length, 1);
    assert.deepEqual(h.logs[0]!.detail, { username: 'cashier', name: '收银员', remark: '一号台' });
    assert.ok(h.optsSeen[0]?.tx, '审计必须带 { tx }');
  });
});

describe('UserService.update', () => {
  it('无变更 → 不写不审计，直接返回当前行', async () => {
    const before = makeRow({ name: '同名', remark: null });
    const h = makeService({ rowsOnFind: [before] });
    const r = await h.service.update({ id: '5', name: '同名' } as never, operator);
    assert.equal(r.name, '同名');
    assert.equal(h.updateArgs.length, 0);
    assert.equal(h.logs.length, 0);
  });

  it('有变更 → updateManyAndReturn 带 id+version 谓词与 version 递增，审计同事务', async () => {
    const before = makeRow({ name: '旧名', remark: null });
    const h = makeService({ rowsOnFind: [before], rawResult: [{ name: '新名', remark: '备注' }] });
    const r = await h.service.update({ id: '5', name: '新名', remark: '备注' } as never, operator);
    assert.deepEqual(h.updateArgs[0]!.where, { id: 5n, version: 3 });
    assert.deepEqual(h.updateArgs[0]!.data, {
      name: '新名',
      remark: '备注',
      version: { increment: 1 },
    });
    assert.deepEqual(h.logs[0]!.detail, {
      changed: ['name', 'remark'],
      before: { name: '旧名', remark: null },
      after: { name: '新名', remark: '备注' },
    });
    assert.ok(h.optsSeen[0]?.tx);
    assert.equal(r.name, '新名');
  });

  it('用户不存在 → USER_NOT_FOUND', async () => {
    const h = makeService({ rowsOnFind: [null] });
    const err = await h.service.update({ id: '99', name: 'x' } as never, operator).catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.SYSTEM.USER_NOT_FOUND);
  });
});

describe('UserService.resetPassword', () => {
  it('tokenVersion 与 version 同步递增，审计无 detail', async () => {
    const before = makeRow({ version: 2 });
    const h = makeService({ rowsOnFind: [before] });
    const r = await h.service.resetPassword({ id: '5', newPassword: 'NewPass1' } as never, operator);
    assert.deepEqual(r, { success: true });
    const data = h.updateArgs[0]!.data;
    assert.deepEqual(data.tokenVersion, { increment: 1 });
    assert.deepEqual(data.version, { increment: 1 });
    assert.ok(typeof data.passwordHash === 'string');
    assert.equal(h.logs.length, 1);
    assert.equal(h.logs[0]!.detail, undefined);
    assert.equal(h.logs[0]!.action, 'user_reset_password');
  });

  it('用户不存在 → USER_NOT_FOUND 且不写', async () => {
    const h = makeService({ rowsOnFind: [null] });
    const err = await h.service
      .resetPassword({ id: '99', newPassword: 'NewPass1' } as never, operator)
      .catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.SYSTEM.USER_NOT_FOUND);
    assert.equal(h.updateArgs.length, 0);
  });
});

describe('UserService.toggleStatus', () => {
  it('操作自己 → CANNOT_DISABLE_SELF，不发 UPDATE', async () => {
    const h = makeService({ rowsOnFind: [makeRow({ id: 1n })] });
    const err = await h.service.toggleStatus('1', operator).catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.SYSTEM.CANNOT_DISABLE_SELF);
    assert.equal(h.rawSqls.length, 0);
  });

  it('目标不存在 → USER_NOT_FOUND', async () => {
    const h = makeService({ rowsOnFind: [null] });
    const err = await h.service.toggleStatus('99', operator).catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.SYSTEM.USER_NOT_FOUND);
  });

  it('启用 → 停用：CAS UPDATE 带 version 谓词，审计 before/after', async () => {
    const h = makeService({
      rowsOnFind: [makeRow({ status: 'enabled', version: 4 })],
      rawResult: [{ status: 'disabled', version: 5 }],
    });
    const r = await h.service.toggleStatus('5', operator);
    const sql = h.rawSqls[0] as { text: string; values: unknown[] };
    assert.match(sql.text, /u\.version = /);
    assert.match(sql.text, /token_version = token_version \+ CASE/);
    assert.ok(sql.values.includes(5n));
    assert.ok(sql.values.includes(4));
    assert.deepEqual(h.logs[0]!.detail, { before: 'enabled', after: 'disabled' });
    assert.equal(r.status, 'disabled');
  });

  it('停用最后一个启用账号 → LAST_USER（UPDATE 0 行且行未变）', async () => {
    const h = makeService({
      rowsOnFind: [makeRow({ status: 'enabled', version: 4 }), { version: 4 }],
      rawResult: [],
    });
    const err = await h.service.toggleStatus('5', operator).catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.SYSTEM.LAST_USER);
    assert.equal(h.logs.length, 0);
  });

  it('并发改过 → UPDATE 0 行且版本不符 → DATA_CONFLICT', async () => {
    const h = makeService({
      rowsOnFind: [makeRow({ status: 'enabled', version: 4 }), { version: 5 }],
      rawResult: [],
    });
    const err = await h.service.toggleStatus('5', operator).catch((e: unknown) => e);
    assert.ok(err instanceof BizException);
    assert.equal(err.bizCode, ERR.SYSTEM.DATA_CONFLICT);
  });
});
