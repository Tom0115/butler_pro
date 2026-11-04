import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../generated/prisma-client/client.js';
import {
  productAuditSnapshot,
  productDeleteLine,
  productDeleteSnapshot,
  type ProductAuditRow,
  type ProductDeleteRow,
} from './product-audit.js';

// 审计快照（建档 after / 编辑 before-after 共用）：锁两件事——库内形态转成 JSON 可读形态（bigint→number、Decimal→两位文本），
// 以及进货价不进快照（成本变更只走价格历史，2026-11-02 口径）。三处日志的字段清单只有这一份，测试也就只有这一份。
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

  it('进货价不在快照内（成本变动由价格历史单独成史）', () => {
    assert.ok(!('purchasePrice' in productAuditSnapshot(row())));
  });
});

// 删除专用快照：价格史随商品 CASCADE 一起消失，成本价只剩这一处（2026-11-04 审查 F1）
describe('productDeleteSnapshot', () => {
  const del = (over: Partial<ProductDeleteRow> = {}): ProductDeleteRow => ({
    ...row(),
    // id 只用于 targetId / 逐行快照定位，不进快照体（快照要能原样贴进日志详情）
    id: 9n,
    purchasePrice: new Prisma.Decimal('8.80'),
    ...over,
  });

  it('比审计快照多一个 purchasePrice，其余字段逐一相同', () => {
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
