import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, ERR, UNIT_STATUS } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertUnitExists,
  lockBrandRow,
  lockCategoryRow,
  lockUnitRow,
} from './reference-lock.js';

type LockDb = Parameters<typeof lockBrandRow>[0];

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
  } as unknown as LockDb;
  return { db, sql: () => parts(sink.sql!) };
}

async function catchBiz(fn: () => Promise<unknown>): Promise<{ code?: string; message?: string }> {
  try {
    await fn();
  } catch (e) {
    const err = e as { bizCode?: string; bizMessage?: string };
    return { code: err.bizCode, message: err.bizMessage };
  }
  assert.fail('应当抛 BizException');
}

describe('lockBrandRow', () => {
  it('FOR SHARE 锁 brands 单行、显式两列（与停用/改名的 UPDATE 互斥，又不取排他锁）', async () => {
    const { db, sql } = stubLock([{ name: 'Chint', status: 'enabled' }]);
    await lockBrandRow(db, '5');
    const { text } = sql();
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR UPDATE'), '商品写侧不取排他锁（会与并发建档互相串行）');
    assert.ok(text.includes('FROM brands'), '目标表（model→表名映射）');
    assert.ok(text.includes('WHERE id ='), '按主键定位单行');
    assert.ok(text.includes('SELECT name, status::text AS status'), '只取用到的两列且枚举 cast 成 text');
    assert.ok(!text.includes('*'), '禁止 select *（随 schema 漂移）');
  });

  it('brandId 只进参数位', async () => {
    const { db, sql } = stubLock([]);
    await catchBiz(() => lockBrandRow(db, '42'));
    const { text, values } = sql();
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });

  it('停用 → BRAND_DISABLED，文案带品牌名（用户知道改哪一个）', async () => {
    const { db } = stubLock([{ name: 'Chint', status: BRAND_STATUS.DISABLED }]);
    const { code, message } = await catchBiz(() => lockBrandRow(db, '5'));
    assert.equal(code, ERR.PRODUCT.BRAND_DISABLED);
    assert.ok(message?.includes('Chint'));
  });

  it('停用但 retained（编辑时沿用原品牌）→ 放行', async () => {
    const { db } = stubLock([{ name: 'Chint', status: BRAND_STATUS.DISABLED }]);
    await lockBrandRow(db, '5', true);
  });

  it('不存在 → BRAND_NOT_FOUND', async () => {
    const { db } = stubLock([]);
    const { code } = await catchBiz(() => lockBrandRow(db, '5'));
    assert.equal(code, ERR.PRODUCT.BRAND_NOT_FOUND);
  });
});

describe('lockUnitRow', () => {
  it('FOR SHARE 锁 units 单行（不能是 FOR KEY SHARE，否则停用的 UPDATE 不互斥）', async () => {
    const { db, sql } = stubLock([{ name: '台', status: 'enabled' }]);
    await lockUnitRow(db, '5');
    const { text } = sql();
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR KEY SHARE'), 'FK 取的正是 KEY SHARE，不阻塞 status 更新');
    assert.ok(!text.includes('FOR UPDATE'), '商品写侧不取排他锁（会与并发建档互相串行）');
    assert.ok(text.includes('FROM units'), '目标表（model→表名映射）');
    assert.ok(text.includes('SELECT name, status::text AS status'), '只取用到的两列且枚举 cast 成 text');
    assert.ok(!text.includes('*'), '禁止 select *（随 schema 漂移）');
  });

  it('unitId 只进参数位', async () => {
    const { db, sql } = stubLock([]);
    await catchBiz(() => lockUnitRow(db, '42'));
    const { text, values } = sql();
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });

  it('不存在 → UNIT_NOT_FOUND，文案是可定位到字段的同一句', async () => {
    const { db } = stubLock([]);
    const { code, message } = await catchBiz(() => lockUnitRow(db, '5'));
    assert.equal(code, ERR.PRODUCT.UNIT_NOT_FOUND);
    assert.equal(message, '所选单位不存在或已被删除，请重新选择');
  });

  it('停用 → UNIT_DISABLED，文案带单位名', async () => {
    const { db } = stubLock([{ name: '箱', status: UNIT_STATUS.DISABLED }]);
    const { code, message } = await catchBiz(() => lockUnitRow(db, '5'));
    assert.equal(code, ERR.PRODUCT.UNIT_DISABLED);
    assert.ok(message?.includes('箱'));
  });

  it('停用但 retained（编辑时沿用原单位）→ 放行', async () => {
    const { db } = stubLock([{ name: '箱', status: UNIT_STATUS.DISABLED }]);
    await lockUnitRow(db, '5', true);
  });

  it('放行路径返回单位名（审计 unitChange 快照用）', async () => {
    const { db } = stubLock([{ name: '个', status: 'enabled' }]);
    assert.equal(await lockUnitRow(db, '5'), '个');
  });
});

describe('lockCategoryRow', () => {
  it('FOR SHARE 锁 categories 单行（商品改分类前锁住目标分类，锁序 categories → products）', async () => {
    const { db, sql } = stubLock([{ name: '电器', status: 'enabled' }]);
    await lockCategoryRow(db, '9');
    const { text } = sql();
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR UPDATE'), '改分类路径不取排他锁');
    assert.ok(text.includes('FROM categories'), '目标表（model→表名映射）');
    assert.ok(text.includes('SELECT id FROM'), '只取主键：categories 无 status 列，不能套品牌/单位的列清单');
    assert.ok(!text.includes('status'), '抄 brand/unit 的 SELECT name, status 会撞 42703 column does not exist');
    assert.ok(text.includes('WHERE id ='), '按主键定位单行');
  });

  it('categoryId 只进参数位', async () => {
    const { db, sql } = stubLock([]);
    await catchBiz(() => lockCategoryRow(db, '42'));
    const { text, values } = sql();
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });

  it('不存在 → CATEGORY_NOT_FOUND，文案可定位到分类字段', async () => {
    const { db } = stubLock([]);
    const { code, message } = await catchBiz(() => lockCategoryRow(db, '9'));
    assert.equal(code, ERR.PRODUCT.CATEGORY_NOT_FOUND);
    assert.equal(message, '所选分类不存在或已被删除，请重新选择');
  });
});

describe('assertUnitExists（ORM 路径，不持锁）', () => {
  function rowDb(row: { name: string; status: string } | null) {
    const seen: Array<{ where?: unknown; select?: unknown }> = [];
    const db = {
      unit: {
        findUnique: async (args: { where?: unknown; select?: unknown }) => {
          seen.push(args);
          return row;
        },
      },
    } as unknown as PrismaService;
    return { db, seen };
  }

  it('只读 name/status，停用 + retained 放行', async () => {
    const { db, seen } = rowDb({ name: '箱', status: UNIT_STATUS.DISABLED });
    await assertUnitExists(db, '5', true);
    assert.deepEqual(seen[0]?.select, { name: true, status: true });
  });

  it('不存在 → UNIT_NOT_FOUND，与锁路径同一句文案', async () => {
    const { db } = rowDb(null);
    const { code, message } = await catchBiz(() => assertUnitExists(db, '5'));
    assert.equal(code, ERR.PRODUCT.UNIT_NOT_FOUND);
    assert.equal(message, '所选单位不存在或已被删除，请重新选择');
  });
});
