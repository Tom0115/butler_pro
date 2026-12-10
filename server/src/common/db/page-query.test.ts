import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import { pagedListSql, pagedOffset, shapePagedList } from './page-query.js';

describe('pagedListSql', () => {
  it('组装 filtered/page/total 三段 CTE，参数按序嵌入', () => {
    const sql = pagedListSql({
      select: Prisma.sql`u.id, u.name`,
      from: Prisma.sql`users u`,
      where: Prisma.sql`u.id > ${7n}`,
      orderBy: Prisma.sql`id ASC`,
      outerOrderBy: Prisma.sql`p.id ASC`,
      page: 3,
      pageSize: 20,
    });
    assert.match(sql.text, /WITH filtered AS/);
    assert.match(sql.text, /SELECT count\(\*\)::bigint AS total FROM filtered/);
    assert.match(sql.text, /SELECT t\.total, p\.\* FROM total t LEFT JOIN page p ON TRUE/);
    assert.match(sql.text, /LIMIT \$\d+ OFFSET \$\d+/);
    assert.deepEqual(sql.values, [7n, 20, 40]);
  });

  it('空结果形状：LEFT JOIN 兜底行由消费端形件判空', () => {
    const sql = pagedListSql({
      select: Prisma.sql`id`,
      from: Prisma.sql`operation_logs`,
      where: Prisma.sql`TRUE`,
      orderBy: Prisma.sql`id DESC`,
      outerOrderBy: Prisma.sql`p.id DESC`,
      page: 1,
      pageSize: 1,
    });
    assert.match(sql.text, /ORDER BY id DESC\s+LIMIT/);
    assert.match(sql.text, /ORDER BY p\.id DESC/);
    assert.deepEqual(sql.values, [1, 0]);
  });
});

describe('pagedOffset', () => {
  it('第 1 页 offset 0，第 n 页 (n-1)*pageSize', () => {
    assert.equal(pagedOffset(1, 20), 0);
    assert.equal(pagedOffset(3, 20), 40);
  });
});

describe('shapePagedList', () => {
  type Row = { id: bigint | null; name: string; total: bigint };
  const map = (r: Row & { id: bigint }) => r.name;

  it('保底行判空 + total 提取 + 映射', () => {
    const rows: Row[] = [
      { id: null, name: 'ghost', total: 7n },
      { id: 2n, name: 'b', total: 7n },
      { id: 1n, name: 'a', total: 7n },
    ];
    assert.deepEqual(shapePagedList(rows, map), { list: ['b', 'a'], total: 7 });
  });

  it('空结果：total 0、list 空', () => {
    const rows: Row[] = [];
    assert.deepEqual(shapePagedList(rows, map), { list: [], total: 0 });
  });
});
