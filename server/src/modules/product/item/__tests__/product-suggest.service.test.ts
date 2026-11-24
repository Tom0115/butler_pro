import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { ProductSuggestService } from '../product-suggest.service.js';
import { buildProductSearchPlan, buildProductSearchWhere } from '../product-search-core.js';

function makeService(rows: Array<Record<string, unknown>> = []) {
  const sql: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      sql.push(strings.join('?'));
      return rows;
    },
    brand: { findMany: async () => [] },
  };
  const prisma = { $queryRaw: tx.$queryRaw, brand: tx.brand };
  return { service: new ProductSuggestService(prisma as never), sql };
}

const productRow = (id: bigint) => ({
  id,
  code: 'P' + id,
  name: '商品' + id,
  spec: null,
  status: 'enabled',
  salePrice: '3.50',
  purchasePrice: '2.20',
  brandName: '品牌',
  unitName: '瓶',
  qty: '10.00',
});

test('suggest 单SQL返回 limit+1、计算 hasMore 并映射轻量字段', async () => {
  const { service, sql } = makeService([productRow(1n), productRow(2n), productRow(3n)]);
  const result = await service.suggest({ keywords: '商品', limit: 2 });
  assert.deepEqual(result.hasMore, true);
  assert.equal(result.list.length, 2);
  assert.deepEqual(result.list[0], {
    id: '1',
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

test('suggest SQL 使用统一搜索核心且不含 COUNT', async () => {
  const plan = buildProductSearchPlan('商品');
  const db = { brand: { findMany: async () => [] } };
  const keywordSql = (
    await buildProductSearchWhere(db as never, plan, 'fallback', [Prisma.sql`TRUE`], 'products')
  ).sql;
  assert.ok(keywordSql.includes('search_text LIKE'));
  assert.ok(!keywordSql.includes('COUNT(*)'));
});

test('空关键字直接返回空，不请求候选', async () => {
  const { service, sql } = makeService([productRow(1n)]);
  assert.deepEqual(await service.suggest({ keywords: '   ', limit: 20 }), { list: [], hasMore: false });
  assert.equal(sql.length, 0);
});