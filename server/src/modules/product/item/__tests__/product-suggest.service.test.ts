import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { ProductSuggestService } from '../product-suggest.service.js';
import { buildSuggestKeywordsWhere, buildSuggestPreciseWhere } from '../product-suggest-sql.js';

function makeService(ids: bigint[], rows: Array<Record<string, unknown>> = []) {
  const sql: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      sql.push(strings.join('?'));
      return ids.map((id) => ({ id }));
    },
    product: {
      findMany: async (args: { where: { id: { in: bigint[] } } }) =>
        rows.filter((row) => args.where.id.in.includes(row.id as bigint)),
    },
    brand: { findMany: async () => [] },
  };
  const prisma = {
    $transaction: async (cb: (t: unknown) => unknown) => cb(tx),
  };
  return { service: new ProductSuggestService(prisma as never), sql };
}

const productRow = (id: bigint) => ({
  id,
  code: 'P' + id,
  name: '商品' + id,
  spec: null,
  status: 'enabled',
  salePrice: new Prisma.Decimal('3.50'),
  purchasePrice: new Prisma.Decimal('2.20'),
  brand: { name: '品牌' },
  unit: { name: '瓶' },
  inventory: { qty: '10.00' },
});

test('suggest 只取 limit+1、返回 hasMore，并映射轻量字段', async () => {
  const { service, sql } = makeService([1n, 2n, 3n], [productRow(1n), productRow(2n)]);
  const result = await service.suggest({ keywords: '商品', limit: 2 });
  assert.deepEqual(result.hasMore, true);
  assert.equal(result.list.length, 2);
  assert.deepEqual(result.list[0], {
    id: 1,
    code: 'P1',
    name: '商品1',
    spec: null,
    brandName: '品牌',
    unitName: '瓶',
    salePrice: '3.50',
    purchasePrice: '2.20',
    qty: '10.00',
    status: 'enabled',
  });
  assert.equal(sql.length, 1);
});

test('suggest SQL 带启用过滤、关键词匹配，且不含 COUNT', () => {
  const keywordSql = buildSuggestKeywordsWhere(['商品'], new Map()).sql;
  assert.ok(keywordSql.includes('status::text ='));
  assert.ok(keywordSql.includes('search_text LIKE'));
  const preciseSql = buildSuggestPreciseWhere([{ raw: '商品', compact: '商品' }], new Map()).sql;
  assert.ok(preciseSql.includes('status::text ='));
  assert.ok(!preciseSql.includes('COUNT(*)'));
});

test('空关键字直接返回空，不请求候选', async () => {
  const { service, sql } = makeService([1n], [productRow(1n)]);
  assert.deepEqual(await service.suggest({ keywords: '   ', limit: 20 }), { list: [], hasMore: false });
  assert.equal(sql.length, 0);
});
