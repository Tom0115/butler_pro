// dictionaries 查询关键字口径单测（随 pnpm test:packages）：brand/unit 两域
// keyword 限长一致对拍（坑 94 同型防线——同一规则多处手写必漂移；
// 2026-10-25 category 曾漏 max(100)，由本测试锁住不再回潮）。
// 2026-10-30 category 退出对拍：分类树改为全量平铺返回（keyword 会把中间层裁掉、
// 前端按 parentId 组树时整枝消失），搜索交给前端内存过滤，不再有服务端关键字参数。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrandListQuerySchema } from '../dictionaries/brand.js';
import { CategoryTreeQuerySchema } from '../dictionaries/category.js';
import { UnitListQuerySchema } from '../dictionaries/unit.js';

test('dictionaries 查询关键字口径一致：100 字过、101 字拒、缺省过', () => {
  for (const schema of [BrandListQuerySchema, UnitListQuerySchema]) {
    assert.equal(schema.safeParse({ keyword: '词'.repeat(100) }).success, true);
    assert.equal(schema.safeParse({ keyword: '词'.repeat(101) }).success, false);
    assert.equal(schema.safeParse({}).success, true);
  }
});

test('分类树查询无入参：{} 过、非对象体拒（keyword 已移除）', () => {
  assert.equal(CategoryTreeQuerySchema.safeParse({}).success, true);
  assert.equal(CategoryTreeQuerySchema.safeParse('POISON').success, false);
  // 未知键被剥离而不是报错：旧客户端仍发 keyword 也不会炸（服务端已忽略该语义）
  assert.equal(CategoryTreeQuerySchema.safeParse({ keyword: '插座' }).success, true);
});
