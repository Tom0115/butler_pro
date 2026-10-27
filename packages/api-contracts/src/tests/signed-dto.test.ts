import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FundStatementDtoSchema, FundStatementItemSchema, FundStatementRowSchema } from '../fund/statement.js';
import { StocktakeItemDtoSchema } from '../inventory/stocktake.js';

/**
 * 可负字段的响应契约回归（坑 64 家族，2026-10-22 审计）：
 * 服务端会对退货行/负库存输出负值，DTO 若是非负工厂会让前端 `responseSchema.parse`
 * 直接抛错（整页不可用），且错误表现为「金额不能为负」而不是业务信息。
 * 这里锁死三条真实输出形态必须可解析。
 */
describe('可负字段 DTO（坑 64 回归）', () => {
  it('对账单明细：退货行 amount/qty 为负可通过', () => {
    const parsed = FundStatementItemSchema.safeParse({
      productName: 'e2e 退货流程锚点品',
      spec: null,
      unitName: '个',
      qty: '-2.00',
      price: '6.00',
      amount: '-12.00',
    });
    assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.issues[0].message);
  });

  it('对账单行：负收款（退款）的 received 为负可通过', () => {
    const parsed = FundStatementRowSchema.safeParse({
      date: '2026-10-21',
      kind: 'payment',
      refNo: 'SK20261021-0001',
      abstract: '转账收款',
      receivable: '0.00',
      received: '-50.00',
      writeOff: '0.00',
      amount: '50.00',
      balance: '50.00',
      refId: 1,
    });
    assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.issues[0].message);
  });

  it('对账单头：totalPay 为负可通过（窗口内净退款）', () => {
    const parsed = FundStatementDtoSchema.safeParse({
      customerId: 1,
      customerName: 'c',
      dateFrom: '2026-10-01',
      dateTo: '2026-10-31',
      openingBalance: '0.00',
      totalSale: '100.00',
      totalReturn: '0.00',
      totalPay: '-30.00',
      totalWriteOff: '0.00',
      closingBalance: '130.00',
      total: 0,
      rows: [],
    });
    assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.issues[0].message);
  });

  it('盘点明细：负库存商品的 bookQty 为负可通过', () => {
    const parsed = StocktakeItemDtoSchema.safeParse({
      id: 1,
      productId: 6,
      productName: 'test1234',
      productCode: '1006',
      spec: null,
      unitName: '个',
      bookQty: '-36.00',
      actualQty: null,
      diffQty: null,
    });
    assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.issues[0].message);
  });

  it('仍拒绝真正的非法形态（signed 不等于无校验）', () => {
    assert.equal(
      FundStatementItemSchema.safeParse({
        productName: 'x', spec: null, unitName: null,
        qty: '-2', price: '6.00', amount: '-12.00',
      }).success,
      false,
    );
    assert.equal(
      StocktakeItemDtoSchema.safeParse({
        id: 1, productId: 1, productName: 'x', productCode: '1', spec: null, unitName: null,
        bookQty: '-0.00', actualQty: null, diffQty: null,
      }).success,
      false,
    );
  });
});
