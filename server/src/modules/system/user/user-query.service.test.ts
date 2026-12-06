import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import { UserQueryService } from './user-query.service.js';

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
    service: new UserQueryService(prisma as unknown as PrismaService),
    sqls,
  };
}

const baseQuery = { page: 1, pageSize: 20 } as never;

describe('UserQueryService.list', () => {
  it('空页兜底行按 id 判空，total 取自 LEFT JOIN 兜底行', async () => {
    const { service } = makeService([
      { total: 0n, id: null, username: null, name: null, status: null, lastLoginAt: null, remark: null, createdAt: null },
    ]);
    const r = await service.list(baseQuery);
    assert.deepEqual(r, { list: [], total: 0 });
  });

  it('行映射为 wire DTO：id 字符串、total 取数值', async () => {
    const { service } = makeService([
      {
        total: 2n,
        id: 5n,
        username: 'cashier',
        name: '收银员',
        status: 'enabled',
        lastLoginAt: null,
        remark: '一号台',
        createdAt: new Date('2026-12-01T00:00:00Z'),
      },
      { total: 2n, id: null, username: null, name: null, status: null, lastLoginAt: null, remark: null, createdAt: null },
    ]);
    const r = await service.list(baseQuery);
    assert.equal(r.total, 2);
    assert.equal(r.list.length, 1);
    assert.equal(r.list[0]!.id, '5');
    assert.equal(r.list[0]!.remark, '一号台');
  });

  it('过滤条件按入参拼装：username/name 子串与 status', async () => {
    const { service, sqls } = makeService([
      { total: 0n, id: null, username: null, name: null, status: null, lastLoginAt: null, remark: null, createdAt: null },
    ]);
    await service.list({ page: 2, pageSize: 10, username: 'cash', name: '收银', status: 'disabled' } as never);
    const sql = sqls[0]!;
    assert.match(sql.text, /FROM users u/);
    assert.match(sql.text, /position\(/);
    assert.match(sql.text, /u\.status::text = /);
    assert.match(sql.text, /LIMIT .* OFFSET /);
    assert.ok(sql.values.includes('cash'));
    assert.ok(sql.values.includes('收银'));
    assert.ok(sql.values.includes('disabled'));
    assert.ok(sql.values.includes(10));
    assert.ok(sql.values.includes(10));
  });

  it('无过滤条件时仅 TRUE 兜底', async () => {
    const { service, sqls } = makeService([
      { total: 0n, id: null, username: null, name: null, status: null, lastLoginAt: null, remark: null, createdAt: null },
    ]);
    await service.list(baseQuery);
    assert.ok(!sqls[0]!.text.includes('position('));
  });

  it('分页骨架来自 pagedListSql：CTE 三段齐全', async () => {
    const { service, sqls } = makeService([
      { total: 0n, id: null, username: null, name: null, status: null, lastLoginAt: null, remark: null, createdAt: null },
    ]);
    await service.list(baseQuery);
    const text = sqls[0]!.text;
    assert.match(text, /WITH filtered AS/);
    assert.match(text, /page AS/);
    assert.match(text, /total AS/);
    assert.match(text, /ORDER BY id ASC/);
    assert.match(text, /ORDER BY p\.id ASC/);
  });
});
