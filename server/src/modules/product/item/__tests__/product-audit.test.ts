import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import {
  productAuditSnapshot,
  productDeleteLine,
  productDeleteSnapshot,
  type ProductAuditRow,
  type ProductDeleteRow,
} from '../product-shared.js';

const row = (over: Partial<ProductAuditRow> = {}): ProductAuditRow => ({
  code: 'T1009',
  name: '农夫山泉 550ml',
  spec: '550ml',
  aliases: '农夫,山泉',
  categoryId: 3n,
  brandId: null,
  unitId: 1n,
  minStock: new Prisma.Decimal('1.00'),
  maxStock: null,
  salePrice: new Prisma.Decimal('2.00'),
  purchasePrice: new Prisma.Decimal('12.00'),
  status: 'enabled',
  remark: '整箱 24 瓶',
  ...over,
});

describe('productAuditSnapshot', () => {
  it('bigint 转 number、Decimal 转十进制文本（末尾零按 decimal.js 省略）、逗号串别名原样', () => {
    assert.deepEqual(productAuditSnapshot(row()), {
      code: 'T1009',
      name: '农夫山泉 550ml',
      spec: '550ml',
      aliases: '农夫,山泉',
      categoryId: 3,
      brandId: null,
      unitId: 1,
      minStock: '1',
      maxStock: null,
      salePrice: '2',
      purchasePrice: '12',
      status: 'enabled',
      remark: '整箱 24 瓶',
    });
  });

  it('可空字段为空时输出 null（不输出 undefined，日志 JSON 里两者语义不同）', () => {
    const snap = productAuditSnapshot(
      row({ spec: null, aliases: null, categoryId: null, remark: null }),
    );
    for (const key of ['spec', 'aliases', 'categoryId', 'remark'] as const) {
      assert.equal(snap[key], null, key);
      assert.ok(key in snap, `${key} 必须出现在快照里`);
    }
  });

  it('进货价纳入快照（更新与前后的成本差异可追溯）', () => {
    assert.equal(productAuditSnapshot(row()).purchasePrice, '12');
  });
});

describe('productDeleteSnapshot', () => {
  const del = (over: Partial<ProductDeleteRow> = {}): ProductDeleteRow => ({
    ...row(),

    id: 9n,
    purchasePrice: new Prisma.Decimal('8.80'),
    ...over,
  });

  it('与审计快照字段一致，可被删除快照直接复用', () => {
    const snap = productDeleteSnapshot(del());
    assert.deepEqual(snap, { ...productAuditSnapshot(row()), purchasePrice: '8.8' });
  });

  it('没有成本价时输出 null（不是 undefined、也不是 "0"）', () => {
    const snap = productDeleteSnapshot(del({ purchasePrice: null }));
    assert.equal(snap.purchasePrice, null);
    assert.ok('purchasePrice' in snap);
  });
});

describe('productDeleteLine', () => {
  it('raw SQL 的 ::text 价格归一成与单删快照逐字可比（"12.50" → "12.5"），bigint 转 number', () => {
    assert.deepEqual(
      productDeleteLine({
        id: 7n,
        code: 'T2001',
        name: '得力 A4 复印纸',
        spec: '500 张/包',
        unitId: 1n,
        salePrice: '12.50',
        purchasePrice: '8.80',
      }),
      {
        id: 7,
        code: 'T2001',
        name: '得力 A4 复印纸',
        spec: '500 张/包',
        unitId: 1,
        salePrice: '12.5',
        purchasePrice: '8.8',
      },
    );
  });

  it('没有成本价时输出 null', () => {
    const line = productDeleteLine({
      id: 7n,
      code: 'T2001',
      name: '得力 A4 复印纸',
      spec: null,
      unitId: 1n,
      salePrice: '12.50',
      purchasePrice: null,
    });
    assert.equal(line.purchasePrice, null);
  });
});
