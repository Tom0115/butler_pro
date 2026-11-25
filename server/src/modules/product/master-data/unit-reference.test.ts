import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, UNIT_STATUS } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import {
  UNIT_REFERENCE_MISSING_MESSAGE,
  assertUnitUsable,
  lockArchiveReference,
  type ArchiveLockDb,
} from './master-data-shared.js';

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

describe('lockArchiveReference（单位）', () => {
  it('带 FOR SHARE（与停用的 UPDATE 互斥，构成串行保证）', async () => {
    const { db, sql } = stubLock([{ name: '台', status: 'enabled' }]);
    await lockArchiveReference(db, 'unit', 1n);
    const { text } = sql();
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR KEY SHARE'), 'FK 取的正是 KEY SHARE，不阻塞 status 更新');
    assert.ok(!text.includes('FOR UPDATE'), '商品写侧不取排他锁（会与并发建档互相串行）');
  });

  it('只查 units 单行、显式列，不含宽范围扫描', async () => {
    const { db, sql } = stubLock([{ name: '台', status: 'enabled' }]);
    await lockArchiveReference(db, 'unit', 3n);
    const { text } = sql();
    assert.ok(text.includes('FROM units'), '目标表（model→表名映射）');
    assert.ok(text.includes('WHERE id ='), '按主键定位单行');
    assert.ok(text.includes('SELECT name, status::text AS status'), '只取用到的两列且枚举 cast 成 text');
    assert.ok(!text.includes('*'), '禁止 select *（随 schema 漂移）');
  });

  it('unitId 只进参数位', async () => {
    const { db, sql } = stubLock([]);
    await lockArchiveReference(db, 'unit', 42n);
    const { text, values } = sql();
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });

  it('命中返回单位行（调用方取停用判定用）', async () => {
    const { db } = stubLock([{ name: '台', status: 'enabled' }]);
    const row = await lockArchiveReference(db, 'unit', 5n);
    assert.equal(row?.name, '台');
    assert.equal(row?.status, 'enabled');
  });

  it('不存在返回 null（由调用方决定报 UNIT_NOT_FOUND 还是别的码）', async () => {
    const { db } = stubLock([]);
    assert.equal(await lockArchiveReference(db, 'unit', 404n), null);
  });
});

describe('assertUnitUsable', () => {
  it('不存在 → UNIT_NOT_FOUND，文案是可定位到字段的同一句', () => {
    assert.throws(
      () => assertUnitUsable(null),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizMessage?: string };
        assert.equal(err.bizCode, ERR.PRODUCT.UNIT_NOT_FOUND);
        assert.equal(err.bizMessage, UNIT_REFERENCE_MISSING_MESSAGE);
        return true;
      },
    );
  });

  it('已停用 → UNIT_DISABLED，文案带单位名（告诉用户是哪一个）', () => {
    assert.throws(
      () => assertUnitUsable({ name: '箱', status: UNIT_STATUS.DISABLED }),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizMessage?: string };
        assert.equal(err.bizCode, ERR.PRODUCT.UNIT_DISABLED);
        assert.ok(err.bizMessage?.includes('箱'), '文案必须带单位名，否则用户不知道改哪个');
        return true;
      },
    );
  });

  it('已停用但 retained（沿用商品原单位）→ 放行', () => {
    const row = assertUnitUsable({ name: '箱', status: UNIT_STATUS.DISABLED }, { retained: true });
    assert.equal(row.name, '箱');
  });

  it('启用单位 → 原样返回', () => {
    const row = assertUnitUsable({ name: '台', status: UNIT_STATUS.ENABLED });
    assert.equal(row.name, '台');
  });
});
