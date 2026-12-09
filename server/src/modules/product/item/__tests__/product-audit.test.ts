import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import {
  productAuditSnapshot,
  type ProductAuditRow,
} from '../product-audit.js';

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
  it('bigint 转 number、Decimal 转 canonical 两位文本（数量/金额各走各的域函数）、逗号串别名原样', () => {
    assert.deepEqual(productAuditSnapshot(row()), {
      code: 'T1009',
      name: '农夫山泉 550ml',
      spec: '550ml',
      aliases: '农夫,山泉',
      categoryId: '3',
      brandId: null,
      brandName: null,
      unitId: '1',
      minStock: '1.00',
      maxStock: null,
      salePrice: '2.00',
      purchasePrice: '12.00',
      status: 'enabled',
      remark: '整箱 24 瓶',
    });
  });

  it('brandName 值快照冻结（品牌改名后历史审计语义不漂移）', () => {
    const snap = productAuditSnapshot(row({ brandId: 5n }), '农夫山泉');
    assert.equal(snap.brandName, '农夫山泉');
    assert.equal(snap.brandId, '5');
  });

  it('可空字段为空时输出 null（不输出 undefined，日志 JSON 里两者语义不同）', () => {
    const snap = productAuditSnapshot(
      row({ spec: null, aliases: null, categoryId: null, remark: null }),
    );
    for (const key of ['spec', 'aliases', 'categoryId', 'remark', 'brandName'] as const) {
      assert.equal(snap[key], null, key);
      assert.ok(key in snap, `${key} 必须出现在快照里`);
    }
  });

  it('进货价纳入快照（更新与前后的成本差异可追溯）', () => {
    assert.equal(productAuditSnapshot(row()).purchasePrice, '12.00');
  });
});

describe('productAuditSnapshot · 删除行', () => {
  const del = (over: Partial<ProductAuditRow> = {}): ProductAuditRow & { id: bigint } => ({
    ...row(),

    id: 9n,
    purchasePrice: new Prisma.Decimal('8.80'),
    ...over,
  });

  it('删除行沿用审计快照字段（id 不进入快照，由日志 targetId 承担）', () => {
    const snap = productAuditSnapshot(del());
    assert.deepEqual(snap, { ...productAuditSnapshot(row()), purchasePrice: '8.80' });
  });

  it('没有成本价时输出 null（不是 undefined、也不是 "0"）', () => {
    const snap = productAuditSnapshot(del({ purchasePrice: null }));
    assert.equal(snap.purchasePrice, null);
    assert.ok('purchasePrice' in snap);
  });
});
