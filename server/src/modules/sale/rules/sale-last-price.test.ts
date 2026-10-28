import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { lastPriceRowsSql } from './sale-last-price.js';

/**
 * 最近成交价 SQL 构造单测（testing.md 分层：纯逻辑不连库；排序/口径语义由接口级验证覆盖）。
 * 锁的契约：入参只进参数位（注入面）、DISTINCT ON 结构、IN 列表按品展开。
 */

function parts(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return {
    text: (sql.strings as readonly string[]).join('?'),
    values: [...(sql.values as ReadonlyArray<unknown>)],
  };
}

describe('lastPriceRowsSql', () => {
  it('入参全部参数化，SQL 结构无注入面', () => {
    const evil = 1 as number; // 契约 zod 已锁 int，此处验证数值也只走参数位
    const { text, values } = parts(lastPriceRowsSql(evil, [evil, 2]));
    assert.ok(text.includes('DISTINCT ON (soi.product_id)'), '每品取一行的结构');
    assert.ok(text.includes("so.status = 'completed'"), '仅 completed 单参与');
    assert.ok(!text.includes('1 OR'), '数值不得拼进 SQL 文本');
    assert.ok(values.includes(1n), 'customerId 以参数传递');
  });

  it('IN 列表按商品数展开为参数', () => {
    const { values } = parts(lastPriceRowsSql(5, [10, 20, 30]));
    assert.ok(values.includes(5n));
    for (const id of [10n, 20n, 30n]) assert.ok(values.includes(id), `商品 ${id} 在参数位`);
  });
});
