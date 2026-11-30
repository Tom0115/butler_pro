import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toProductDto, type ProductRow } from '../product-row.js';

const base: ProductRow = {
  id: 7n,
  code: 'P1001',
  name: '农夫山泉 550ml',
  aliases: '农夫',
  categoryId: 3n,
  categoryName: '饮料',
  brandId: null,
  brandName: null,
  spec: '550ml',
  unitId: 1n,
  unitName: '瓶',
  salePrice: '2.00',
  purchasePrice: null,
  minStock: null,
  maxStock: null,
  status: 'enabled',
  version: 2,
  remark: null,
  createdAt: new Date('2026-11-03T02:00:00.000Z'),
  stockQty: '0.00',
};

const detailRow = (initialQty: string | null): ProductRow => ({ ...base, initialQty });

describe('toProductDto · initialQty（期初归档）', () => {
  it('有 INIT 流水 → 取流水数量（两位文本）', () => {
    assert.equal(toProductDto(detailRow('5.00')).initialQty, '5.00');
  });

  it('没有 INIT 流水 → 0.00（建档填 0 与没填同义，不再是 null）', () => {
    assert.equal(toProductDto(detailRow(null)).initialQty, '0.00');
  });

  it('列表行不查流水 → 不输出该字段（契约 optional，undefined 不进 JSON）', () => {
    const dto = toProductDto(base);
    assert.equal(dto.initialQty, undefined);
  });
});
