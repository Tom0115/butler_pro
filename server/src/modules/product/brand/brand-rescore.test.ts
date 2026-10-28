import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { productSearchTextUpdate } from './brand-rescore.js';

/**
 * 品牌改名批量重算 SQL 单测（testing.md 分层：纯逻辑不连库）。
 *
 * 锁的是三件事：
 * 1. 一条语句覆盖全部商品（原 Promise.all 串行 N 次往返 → 交互事务 5s 超时 P2028）；
 * 2. id / searchText 全进参数位（注入面）；cast 写在行元组内（坑㊸：VALUES 列别名不收标注）；
 * 3. 空输入返回 null（调用方据此跳过执行，不发空 VALUES）。
 */

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

describe('productSearchTextUpdate', () => {
  it('空输入返回 null（不产生空 VALUES 语句）', () => {
    assert.equal(productSearchTextUpdate([]), null);
  });

  it('单条 UPDATE ... FROM (VALUES ...) 覆盖全部商品，不做 N 次往返', () => {
    const sql = productSearchTextUpdate([
      { id: 1n, searchText: 'a' },
      { id: 2n, searchText: 'b' },
      { id: 3n, searchText: 'c' },
    ]);
    assert.ok(sql);
    const { text } = parts(sql);
    assert.equal((text.match(/UPDATE /g) ?? []).length, 1, '只发一条 UPDATE');
    assert.ok(text.includes('FROM (VALUES'), '用 VALUES 批量承载行，而非逐行语句');
    assert.ok(text.includes('SET search_text = v.search_text'), '取新值来源');
    assert.ok(text.includes('WHERE p.id = v.id'), '按 id 对齐');
  });

  it('id 与 searchText 全进参数位，SQL 文本无注入面', () => {
    const evil = "x'); DROP TABLE products;--";
    const sql = productSearchTextUpdate([{ id: 42n, searchText: evil }]);
    assert.ok(sql);
    const { text, values } = parts(sql);
    assert.ok(!text.includes('DROP TABLE'), '搜索文本不得进入 SQL 文本');
    assert.ok(values.includes(evil), '搜索文本以参数传递');
    assert.ok(values.includes(42n), 'id 以参数传递');
  });

  it('cast 写在行元组内（坑㊸：VALUES 列别名不接受类型标注）', () => {
    const sql = productSearchTextUpdate([{ id: 7n, searchText: '甲' }]);
    assert.ok(sql);
    const { text } = parts(sql);
    assert.ok(text.includes('::bigint') && text.includes('::text'), '行元组内显式 cast');
    assert.ok(!/AS v\([^)]*::/.test(text), '列别名列表内不得出现 cast 标注');
  });

  it('预览与落库同源：行数等于入参条数（不丢行、不重复）', () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: BigInt(i + 1), searchText: `t${i}` }));
    const sql = productSearchTextUpdate(rows);
    assert.ok(sql);
    const { values } = parts(sql);
    const ids = values.filter((v): v is bigint => typeof v === 'bigint');
    assert.equal(ids.length, 5, '每行一个 id 参数');
    assert.deepEqual(ids, rows.map((r) => r.id), '顺序与入参一致');
  });
});
