import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StockItemDtoSchema } from '../inventory/stock.js';

/**
 * 可负字段的响应契约回归（坑 64 家族，2026-10-22 审计）：
 * 服务端会对负库存输出负值，DTO 若是非负工厂会让前端 `responseSchema.parse`
 * 直接抛错（整页不可用），且错误表现为「数量不能为负」而不是业务信息。
 * 这里锁死真实输出形态必须可解析（库存数量可负）。
 */
describe('可负字段 DTO（坑 64 回归）', () => {
  it('实时库存：负库存商品的 qty 为负可通过', () => {
    const parsed = StockItemDtoSchema.safeParse({
      productId: '6',
      productCode: '1006',
      productName: 'test1234',
      spec: null,
      brandName: null,
      categoryName: null,
      unitName: '个',
      status: 'enabled',
      qty: '-36.00',
      minStock: null,
      maxStock: null,
      warningType: 'negative',
    });
    assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.issues[0].message);
  });

  it('仍拒绝真正的非法形态（signed 不等于无校验）', () => {
    assert.equal(
      StockItemDtoSchema.safeParse({
        productId: '1', productCode: '1', productName: 'x', spec: null,
        brandName: null, categoryName: null, unitName: null, status: 'enabled',
        qty: '-0.00', minStock: null, maxStock: null, warningType: null,
      }).success,
      false,
    );
  });
});
