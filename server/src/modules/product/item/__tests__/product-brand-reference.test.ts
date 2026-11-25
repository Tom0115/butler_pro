import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../../generated/prisma-client/client.js';
import { lockArchiveReference, type ArchiveLockDb } from '../../master-data/master-data-shared.js';

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

function stubLock(rows: Array<{ name: string; status: string }>) {
  const sink: { sql?: Prisma.Sql } = {};
  const db = {
    $queryRaw: async (q: Prisma.Sql) => {
      sink.sql = q;
      return rows;
    },
  } as unknown as ArchiveLockDb;
  return {
    db,
    sql: () => parts(sink.sql!),
  };
}

describe('lockArchiveReference（品牌）', () => {
  it('带 FOR SHARE（与改名的 FOR UPDATE 互斥，构成串行保证）', async () => {
    const { db, sql } = stubLock([{ name: 'Chint', status: 'enabled' }]);
    await lockArchiveReference(db, 'brand', 1n);
    const { text } = sql();
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR UPDATE'), '商品写侧不取排他锁（会与并发建档互相串行）');
  });

  it('只查 brands 单行、显式列，不含宽范围扫描', async () => {
    const { db, sql } = stubLock([{ name: 'Chint', status: 'enabled' }]);
    await lockArchiveReference(db, 'brand', 3n);
    const { text } = sql();
    assert.ok(text.includes('FROM brands'), '目标表（model→表名映射）');
    assert.ok(text.includes('WHERE id ='), '按主键定位单行');
    assert.ok(text.includes('SELECT name, status::text AS status'), '只取用到的两列且枚举 cast 成 text');
    assert.ok(!text.includes('*'), '禁止 select *（随 schema 漂移）');
  });

  it('brandId 只进参数位', async () => {
    const { db, sql } = stubLock([]);
    await lockArchiveReference(db, 'brand', 42n);
    const { text, values } = sql();
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });

  it('命中返回品牌行（调用方取值改名/停用判定）', async () => {
    const { db } = stubLock([{ name: 'Chint', status: 'enabled' }]);
    const row = await lockArchiveReference(db, 'brand', 5n);
    assert.equal(row?.name, 'Chint');
    assert.equal(row?.status, 'enabled');
  });

  it('不存在返回 null（由调用方决定报 BRAND_NOT_FOUND 还是别的码）', async () => {
    const { db } = stubLock([]);
    assert.equal(await lockArchiveReference(db, 'brand', 404n), null);
  });
});
