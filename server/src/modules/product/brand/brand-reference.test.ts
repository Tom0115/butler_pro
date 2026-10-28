import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { brandRefQuery, lockBrandReference, type BrandLockDb } from './brand-reference.js';

/**
 * 商品写侧品牌引用锁读单测（testing.md 分层：纯逻辑不连库）。
 *
 * 这是 P0-A 的正确性载体：品牌改名持 FOR UPDATE，商品写侧必须 FOR SHARE 互斥，
 * 否则"读旧名 → 改名提交 → 商品落旧名 searchText"会留下永久冻结的脏搜索键。
 * 锁级别一旦被改成空查询或普通 SELECT，这组测试必须红——它是那条不变量的守门人。
 */

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

describe('brandRefQuery', () => {
  it('带 FOR SHARE（与改名的 FOR UPDATE 互斥，构成串行保证）', () => {
    const { text } = parts(brandRefQuery(1n));
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR UPDATE'), '商品写侧不取排他锁（会与并发建档互相串行）');
  });

  it('只查 brands 单行、显式列，不含宽范围扫描', () => {
    const { text } = parts(brandRefQuery(3n));
    assert.ok(text.includes('FROM brands'), '目标表');
    assert.ok(text.includes('WHERE id ='), '按主键定位单行');
    assert.ok(text.includes('SELECT name, status::text AS status'), '只取用到的两列且枚举 cast 成 text');
    assert.ok(!text.includes('*'), '禁止 select *（随 schema 漂移）');
  });

  it('brandId 只进参数位', () => {
    const { text, values } = parts(brandRefQuery(42n));
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });
});

describe('lockBrandReference', () => {
  it('命中返回品牌行（调用方取值改名/停用判定）', async () => {
    const db: BrandLockDb = {
      $queryRaw: async () => [{ name: 'Chint', status: 'enabled' }],
    } as unknown as BrandLockDb;
    const row = await lockBrandReference(db, 5n);
    assert.equal(row?.name, 'Chint');
    assert.equal(row?.status, 'enabled');
  });

  it('不存在返回 null（由调用方决定报 BRAND_NOT_FOUND 还是别的码）', async () => {
    const db: BrandLockDb = { $queryRaw: async () => [] } as unknown as BrandLockDb;
    assert.equal(await lockBrandReference(db, 404n), null);
  });
});
