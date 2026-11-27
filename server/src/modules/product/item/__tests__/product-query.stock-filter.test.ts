import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProductQueryService } from '../product-query.service.js';

function sqlOf(stock: string): string {
  const svc = new ProductQueryService({} as never);
  const parts = (svc as unknown as {
    filterSqlConditions(
      query: { stock: string },
      categoryIds: undefined,
    ): Array<{ sql: string }>;
  }).filterSqlConditions({ stock }, undefined);
  return parts.map((p) => p.sql).join(' ');
}

test('stock=zero：只匹配 qty=0 或无库存行，不再把负库存算作零库存', () => {
  const sql = sqlOf('zero');
  assert.ok(sql.includes('NOT EXISTS'), sql);
  assert.ok(sql.includes('i.qty <> 0'), sql);
});

test('stock=negative：只匹配 qty<0', () => {
  assert.ok(sqlOf('negative').includes('i.qty < 0'));
});

test('stock=in：只匹配 qty>0', () => {
  assert.ok(sqlOf('in').includes('i.qty > 0'));
});
