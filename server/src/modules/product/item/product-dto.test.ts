import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toProductDto, type ProductDetailRow, type ProductListRow } from './product-dto.js';

// 期初语义锁（2026-11-03）：期初只落 >0 的 INIT 流水，所以「填了 0」和「没填」都没有行——
// 详情端点必须把两者都输出 0.00（而不是 null/缺失），否则界面这一格从「数量」退化成「不知道填没填」。
const base = {
  id: 7n,
  code: 'P1001',
  name: '农夫山泉 550ml',
  aliases: '农夫',
  categoryId: 3n,
  brandId: null,
  spec: '550ml',
  unitId: 1n,
  salePrice: new Prisma.Decimal('2.00'),
  purchasePrice: null,
  minStock: null,
  maxStock: null,
  status: 'enabled',
  version: 2,
  remark: null,
  createdAt: new Date('2026-11-03T02:00:00.000Z'),
  category: { name: '饮料' },
  brand: null,
  unit: { name: '瓶' },
  inventory: { qty: new Prisma.Decimal('0.00') },
};

const detailRow = (records: Array<{ changeQty: Prisma.Decimal }>): ProductDetailRow =>
  ({ ...base, inventoryRecords: records }) as unknown as ProductDetailRow;

describe('toProductDto · initialQty（期初归档）', () => {
  it('有 INIT 流水 → 取流水数量（两位文本）', () => {
    assert.equal(toProductDto(detailRow([{ changeQty: new Prisma.Decimal('5.00') }])).initialQty, '5.00');
  });

  it('没有 INIT 流水 → 0.00（建档填 0 与没填同义，不再是 null）', () => {
    assert.equal(toProductDto(detailRow([])).initialQty, '0.00');
  });

  it('列表行不查流水 → 不输出该字段（契约 optional，undefined 不进 JSON）', () => {
    const dto = toProductDto(base as unknown as ProductListRow);
    assert.equal(dto.initialQty, undefined);
  });
});
