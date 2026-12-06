import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { UserService } from './user.service.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { OperationLogService } from '../../common/logger/operation-log.service.js';

type LogEntry = Record<string, unknown>;
const operator = { id: 1n, username: 'admin' } as never;

describe('user create', () => {
  it('审计 detail 带 username/name/remark 快照且与写同事务', async () => {
    const logs: LogEntry[] = [];
    const optsSeen: Array<{ tx?: unknown } | undefined> = [];
    const created = {
      id: 5n,
      username: ' cashier',
      name: '收银员',
      remark: '一号台',
      status: 'enabled',
      lastLoginAt: null,
      createdAt: new Date('2026-11-23T00:00:00Z'),
    };
    const prisma = {
      user: {
        create: async () => created,
      },
      $transaction: async (fn: (t: unknown) => Promise<unknown>) =>
        fn({ user: { create: async () => created } }),
    };
    const opLog = {
      log: async (entry: LogEntry, opts?: { tx?: unknown }) => {
        logs.push(entry);
        optsSeen.push(opts);
      },
    };
    const service = new UserService(
      prisma as unknown as PrismaService,
      opLog as unknown as OperationLogService,
    );
    const r = await service.create(
      { username: 'cashier', password: 'secret123', name: '收银员', remark: '一号台' } as never,
      operator,
    );
    assert.equal(r.id, '5');
    assert.deepEqual(logs[0]!.detail, { username: ' cashier', name: '收银员', remark: '一号台' });
    assert.ok(optsSeen[0]?.tx, '审计必须带 { tx }');
  });
});
