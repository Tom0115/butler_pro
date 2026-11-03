import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { productAuditSnapshot, type ProductAuditRow } from './product-audit.js';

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
    const snap = productAuditSnapshot(row({ spec: null, aliases: null, categoryId: null, remark: null }));
    for (const key of ['spec', 'aliases', 'categoryId', 'remark'] as const) {
      assert.equal(snap[key], null, key);
      assert.ok(key in snap, `${key} 必须出现在快照里`);
    }
  });

  it('进货价不在快照内（成本变动由价格历史单独成史）', () => {
    assert.ok(!('purchasePrice' in productAuditSnapshot(row())));
  });
});
