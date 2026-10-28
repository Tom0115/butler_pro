// master-data 查询关键字口径单测（随 pnpm test:packages）：brand/unit/category 三域
// keyword 限长一致对拍（坑 94 同型防线——同一规则多处手写必漂移；
// 2026-10-25 category 曾漏 max(100)，由本测试锁住不再回潮）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrandListQuerySchema } from '../master-data/brand.js';
import { CategoryTreeQuerySchema } from '../master-data/category.js';
import { UnitListQuerySchema } from '../master-data/unit.js';

test('master-data 三域查询关键字口径一致：100 字过、101 字拒、缺省过', () => {
  for (const schema of [BrandListQuerySchema, UnitListQuerySchema, CategoryTreeQuerySchema]) {
    assert.equal(schema.safeParse({ keyword: '词'.repeat(100) }).success, true);
    assert.equal(schema.safeParse({ keyword: '词'.repeat(101) }).success, false);
    assert.equal(schema.safeParse({}).success, true);
  }
});
