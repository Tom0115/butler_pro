import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import { pagedListSql } from './page-query.js';

describe('pagedListSql', () => {
  it('组装 filtered/page/total 三段 CTE，参数按序嵌入', () => {
    const sql = pagedListSql({
      select: Prisma.sql`u.id, u.name`,
      from: Prisma.sql`users u`,
      where: Prisma.sql`u.id > ${7n}`,
      orderBy: Prisma.sql`id ASC`,
      outerOrderBy: Prisma.sql`p.id ASC`,
      pageSize: 20,
      offset: 40,
    });
    assert.match(sql.text, /WITH filtered AS/);
    assert.match(sql.text, /SELECT count\(\*\)::bigint AS total FROM filtered/);
    assert.match(sql.text, /SELECT t\.total, p\.\* FROM total t LEFT JOIN page p ON TRUE/);
    assert.match(sql.text, /LIMIT \$\d+ OFFSET \$\d+/);
    assert.deepEqual(sql.values, [7n, 20, 40]);
  });

  it('空结果形状：LEFT JOIN 兜底行由消费方按 id 判空', () => {
    const sql = pagedListSql({
      select: Prisma.sql`id`,
      from: Prisma.sql`operation_logs`,
      where: Prisma.sql`TRUE`,
      orderBy: Prisma.sql`id DESC`,
      outerOrderBy: Prisma.sql`p.id DESC`,
      pageSize: 1,
      offset: 0,
    });
    assert.match(sql.text, /ORDER BY id DESC\s+LIMIT/);
    assert.match(sql.text, /ORDER BY p\.id DESC/);
    assert.deepEqual(sql.values, [1, 0]);
  });
});
