import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, UNIT_STATUS } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import {
  UNIT_REFERENCE_MISSING_MESSAGE,
  assertUnitUsable,
  lockUnitReference,
  unitRefQuery,
  type UnitLockDb,
} from './unit-reference.js';

/**
 * 商品写侧单位引用锁读单测（testing.md 分层：纯逻辑不连库）。
 *
 * 单位是「停用会改变引用合法性」的主数据，和品牌一样有「读到启用 → 被停用 → 商品仍挂停用单位」的窗口。
 * FK 拦不住：插入商品时 PG 对外键取的是 FOR KEY SHARE，而停用单位是 UPDATE status（FOR NO KEY UPDATE），两者不冲突。
 * 所以互斥只能由这里的 FOR SHARE 提供——锁级别被改成普通 SELECT 或 FOR KEY SHARE，这组测试必须红。
 */

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

describe('unitRefQuery', () => {
  it('带 FOR SHARE（与停用的 UPDATE 互斥，构成串行保证）', () => {
    const { text } = parts(unitRefQuery(1n));
    assert.ok(text.includes('FOR SHARE'), '必须是行级共享锁，普通 SELECT 不构成互斥');
    assert.ok(!text.includes('FOR KEY SHARE'), 'FK 取的正是 KEY SHARE，不阻塞 status 更新');
    assert.ok(!text.includes('FOR UPDATE'), '商品写侧不取排他锁（会与并发建档互相串行）');
  });

  it('只查 units 单行、显式列，不含宽范围扫描', () => {
    const { text } = parts(unitRefQuery(3n));
    assert.ok(text.includes('FROM units'), '目标表');
    assert.ok(text.includes('WHERE id ='), '按主键定位单行');
    assert.ok(text.includes('SELECT name, status::text AS status'), '只取用到的两列且枚举 cast 成 text');
    assert.ok(!text.includes('*'), '禁止 select *（随 schema 漂移）');
  });

  it('unitId 只进参数位', () => {
    const { text, values } = parts(unitRefQuery(42n));
    assert.ok(!text.includes('42'), 'id 不得拼进 SQL 文本');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });
});

describe('lockUnitReference', () => {
  it('命中返回单位行（调用方取停用判定用）', async () => {
    const db: UnitLockDb = {
      $queryRaw: async () => [{ name: '台', status: 'enabled' }],
    } as unknown as UnitLockDb;
    const row = await lockUnitReference(db, 5n);
    assert.equal(row?.name, '台');
    assert.equal(row?.status, 'enabled');
  });

  it('不存在返回 null（由调用方决定报 UNIT_NOT_FOUND 还是别的码）', async () => {
    const db: UnitLockDb = { $queryRaw: async () => [] } as unknown as UnitLockDb;
    assert.equal(await lockUnitReference(db, 404n), null);
  });
});

/**
 * 「所选单位」判定单源（2026-11-03）：事务外预检与事务内锁读共用 assertUnitUsable。
 * 这里锁死两件事：① 三个分支的码与文案只有一份（改文案不会一处新一处旧）；
 * ② retained（沿用商品原单位）时停用放行——否则编辑老商品连"只改备注"都保存不了。
 */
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
