import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { relevanceOrderSql } from './product-search-rank.js';

/**
 * 词级相关性排序 SQL 构造单测（testing.md 分层：纯逻辑不连库）。
 * 排序语义（顺序对错）由接口级验证覆盖；本文件锁的是 SQL 契约——
 * 用户输入只进参数位（注入面）、每词一个次数表达式、空词退化不炸。
 * Prisma.Sql 的 strings 是 SQL 文本片段、values 是参数——输入出现在
 * strings 里即注入，测试用恶意样例直接断言这一点。
 */

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

describe('relevanceOrderSql', () => {
  it('用户输入只进参数位，SQL 结构无注入面', () => {
    const evil = "2'; DROP TABLE products;--";
    const { text, values } = parts(relevanceOrderSql(evil, `${evil}%`, [evil, '63']));
    assert.ok(!text.includes('DROP TABLE'), '查询串/词不得进入 SQL 文本');
    assert.ok(values.includes(evil), '查询串以参数传递');
    assert.ok(values.includes('63'), '词以参数传递');
  });

  it('多词：首词进 position，每词一个命中次数表达式，收尾稳定兜底', () => {
    const { text, values } = parts(relevanceOrderSql('2 63', '2 63\\%', ['2', '63']));
    assert.ok(text.includes('COALESCE(NULLIF(position('), '首词位置 + 未命中兜 +∞');
    assert.equal((text.match(/replace\(/g) ?? []).length, 2, '每词一个次数表达式');
    assert.ok(text.trimEnd().endsWith('name ASC, id ASC'), '名称/id 稳定兜底收尾');
    // position 只消费首词：'2' 在 '63' 之前出现在参数序列
    assert.ok(values.indexOf('2') < values.indexOf('63'));
  });

  it('空词（纯符号输入分词为空）退化：无 position/次数表达式，不产生 undefined 参数', () => {
    const { text, values } = parts(relevanceOrderSql('%%', '%%\\%', []));
    assert.ok(!text.includes('position('));
    assert.ok(!text.includes('replace('));
    assert.ok(values.every((v) => v !== undefined), '空词不产生 undefined 参数位');
  });
});
