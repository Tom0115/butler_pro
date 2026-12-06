import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import { LogQueryService } from './log-query.service.js';

type CapturedSql = { text: string; values: unknown[] };

function makeService(result: Array<Record<string, unknown>>) {
  const sqls: CapturedSql[] = [];
  const prisma = {
    $queryRaw: async <T>(sql: { text: string; values: unknown[] }): Promise<T[]> => {
      sqls.push(sql);
      return result as T[];
    },
  };
  return {
    service: new LogQueryService(prisma as unknown as PrismaService),
    sqls,
  };
}

const emptyRow = {
  total: 0n,
  id: null,
  username: null,
  module: null,
  action: null,
  targetDesc: null,
  detail: null,
  createdAt: null,
};

describe('LogQueryService.list', () => {
  it('空页兜底行按 id 判空', async () => {
    const { service } = makeService([emptyRow]);
    const r = await service.list({ page: 1, pageSize: 20 } as never);
    assert.deepEqual(r, { list: [], total: 0 });
  });

  it('行映射 wire DTO：中文标签 + 截断 detail', async () => {
    const { service } = makeService([
      {
        total: 1n,
        id: 9n,
        username: 'admin',
        module: 'system',
        action: 'user_create',
        targetDesc: '用户 cashier（收银员）',
        detail: { username: 'cashier' },
        createdAt: new Date('2026-12-01T00:00:00Z'),
      },
    ]);
    const r = await service.list({ page: 1, pageSize: 20 } as never);
    assert.equal(r.total, 1);
    assert.equal(r.list[0]!.moduleName, '系统');
    assert.equal(r.list[0]!.actionName, '新增用户');
    assert.equal(r.list[0]!.detail, '{\n  "username": "cashier"\n}');
  });

  it('查 operation_logs、id DESC 倒序、CTE 三段齐全', async () => {
    const { service, sqls } = makeService([emptyRow]);
    await service.list({ page: 3, pageSize: 10 } as never);
    const text = sqls[0]!.text;
    assert.match(text, /FROM operation_logs/);
    assert.match(text, /ORDER BY id DESC\s+LIMIT/);
    assert.match(text, /WITH filtered AS/);
    assert.match(text, /total AS/);
    assert.deepEqual(sqls[0]!.values, [10, 20]);
  });
});
