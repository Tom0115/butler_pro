// dictionaries 查询关键字口径单测（随 pnpm test:packages）：brand/unit 两域
// keyword 限长一致对拍（坑 94 同型防线——同一规则多处手写必漂移；
// 2026-10-25 category 曾漏 max(100)，由本测试锁住不再回潮）。
// 2026-10-30 category 退出对拍：分类树改为全量平铺返回（keyword 会把中间层裁掉、
// 前端按 parentId 组树时整枝消失），搜索交给前端内存过滤，不再有服务端关键字参数。
// 2026-11-25 categoryTree 连空体声明一并移除（零参端点一律省略 body，见 backend.md 契约模式）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrandListQuerySchema } from '../dictionaries/brand.js';
import { UnitListQuerySchema } from '../dictionaries/unit.js';

test('dictionaries 查询关键字口径一致：100 字过、101 字拒、缺省过', () => {
  for (const schema of [BrandListQuerySchema, UnitListQuerySchema]) {
    assert.equal(schema.safeParse({ keyword: '词'.repeat(100) }).success, true);
    assert.equal(schema.safeParse({ keyword: '词'.repeat(101) }).success, false);
    assert.equal(schema.safeParse({}).success, true);
  }
});
