import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, SETTLEMENT } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { parseDate } from '../../common/utils/date.js';
import {
  SALE_ORDER_HEAD_FIELDS,
  finalizeSaleOrderHead,
  planSaleOrderHead,
  resolveSaleDocHead,
  type SaleOrderHeadInput,
  type SaleOrderHeadSnapshot,
  type SaleOrderHeadTotals,
} from './sale-head.js';

function snapshot(over: Partial<SaleOrderHeadSnapshot> = {}): SaleOrderHeadSnapshot {
  return {
    customerId: 5n,
    settlement: SETTLEMENT.CREDIT,
    discountAmount: '30.00',
    saleDate: '2026-12-01',
    remark: '原备注',
    ...over,
  };
}

function headInput(over: Partial<SaleOrderHeadInput> = {}): SaleOrderHeadInput {
  return {
    saleDate: '2026-12-01',
    ...over,
  };
}

function totalsOf(over: Partial<SaleOrderHeadTotals> = {}): SaleOrderHeadTotals {
  return {
    totalAmount: '70.00',
    taxTotal: '0.00',
    discount: '30.00',
    ...over,
  };
}

describe('resolveSaleDocHead（单据头公共原语：客户/结算/备注）', () => {
  test('建单散客：无论传 cash 或 credit 都钳为现结，customerToValidate 为 null', () => {
    const res = resolveSaleDocHead({ customerId: null, settlement: SETTLEMENT.CREDIT, remark: null });
    assert.deepEqual(res, {
      customerId: null,
      customerToValidate: null,
      settlement: SETTLEMENT.CASH,
      remark: null,
    });
  });

  test('建单有客：解析 bigint 并标记 customerToValidate，省略结算默认现结', () => {
    const withCredit = resolveSaleDocHead({ customerId: '9', settlement: SETTLEMENT.CREDIT, remark: '赊' });
    assert.deepEqual(withCredit, {
      customerId: 9n,
      customerToValidate: 9n,
      settlement: SETTLEMENT.CREDIT,
      remark: '赊',
    });

    const defaultCash = resolveSaleDocHead({ customerId: '9' });
    assert.equal(defaultCash.settlement, SETTLEMENT.CASH);
    assert.equal(defaultCash.remark, null);
  });

  test('编辑保持原客户：省略与原样回传原 ID 产出完全一致，均免校验', () => {
    const cur = snapshot();
    const omitted = resolveSaleDocHead({}, cur);
    const echoed = resolveSaleDocHead({ customerId: '5' }, cur);
    assert.deepEqual(omitted, echoed);
    assert.deepEqual(omitted, {
      customerId: 5n,
      customerToValidate: null,
      settlement: SETTLEMENT.CREDIT,
      remark: '原备注',
    });
  });

  test('编辑切散客：显式 null 清空客户、强钳现结、免校验；remark 显式 null 清空', () => {
    const res = resolveSaleDocHead(
      { customerId: null, settlement: SETTLEMENT.CREDIT, remark: null },
      snapshot(),
    );
    assert.deepEqual(res, {
      customerId: null,
      customerToValidate: null,
      settlement: SETTLEMENT.CASH,
      remark: null,
    });
  });

  test('编辑换新客户：标记新客户需校验，省略结算沿用原单结算', () => {
    const res = resolveSaleDocHead({ customerId: '9' }, snapshot());
    assert.deepEqual(res, {
      customerId: 9n,
      customerToValidate: 9n,
      settlement: SETTLEMENT.CREDIT,
      remark: '原备注',
    });
  });

  test('原散客单编辑：省略客户且传 credit 仍钳现结；改挂客户需校验且默认沿用原单现结', () => {
    const walkinDoc = snapshot({ customerId: null, settlement: SETTLEMENT.CASH });
    const stayWalkin = resolveSaleDocHead({ settlement: SETTLEMENT.CREDIT }, walkinDoc);
    assert.equal(stayWalkin.customerId, null);
    assert.equal(stayWalkin.customerToValidate, null);
    assert.equal(stayWalkin.settlement, SETTLEMENT.CASH);

    const assignCustomer = resolveSaleDocHead({ customerId: '9' }, walkinDoc);
    assert.equal(assignCustomer.customerId, 9n);
    assert.equal(assignCustomer.customerToValidate, 9n);
    assert.equal(assignCustomer.settlement, SETTLEMENT.CASH);
  });

  test('非法客户 wire id 无论原单是否有客户都立即抛 VALIDATION.FAILED', () => {
    for (const current of [null, snapshot({ customerId: null }), snapshot()]) {
      assert.throws(
        () => resolveSaleDocHead({ customerId: 'abc' }, current),
        (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
      );
    }
  });
});

describe('planSaleOrderHead（销售单计价前意图）', () => {
  test('建单默认请求优惠 0.00，显式传入按入参', () => {
    assert.equal(planSaleOrderHead(headInput()).requestedDiscount, '0.00');
    assert.equal(planSaleOrderHead(headInput({ discountAmount: '12.50' })).requestedDiscount, '12.50');
  });

  test('编辑省略优惠沿用原单优惠，显式传入改写请求优惠', () => {
    assert.equal(planSaleOrderHead(headInput(), snapshot()).requestedDiscount, '30.00');
    assert.equal(
      planSaleOrderHead(headInput({ discountAmount: '0.66' }), snapshot()).requestedDiscount,
      '0.66',
    );
  });
});

describe('finalizeSaleOrderHead（计价后定稿：落库对象 + 终态审计 diff）', () => {
  test('建单定稿：writeData 使用计价定稿后的 discount 并转 Date，changed 为空数组', () => {
    const planned = planSaleOrderHead(
      headInput({ customerId: '9', settlement: SETTLEMENT.CREDIT, discountAmount: '50.00', remark: '首单' }),
    );
    const finalized = finalizeSaleOrderHead(planned, totalsOf({ totalAmount: '80.00', taxTotal: '5.00', discount: '20.00' }));
    assert.deepEqual(finalized.writeData, {
      customerId: 9n,
      settlement: SETTLEMENT.CREDIT,
      totalAmount: '80.00',
      taxTotal: '5.00',
      discountAmount: '20.00',
      saleDate: parseDate('2026-12-01'),
      remark: '首单',
    });
    assert.deepEqual(finalized.changed, []);
  });

  test('编辑全同（含优惠同值不同刻度 30 vs 30.00）：changed 为空数组', () => {
    const before = snapshot();
    const planned = planSaleOrderHead(headInput({ discountAmount: '30' }), before);
    const finalized = finalizeSaleOrderHead(planned, totalsOf({ discount: '30.00' }), before);
    assert.deepEqual(finalized.changed, []);
  });

  test('降额导致原优惠被静默钳制：即使未传 discountAmount，changed 仍如实记录 discountAmount', () => {
    const before = snapshot({ discountAmount: '30.00' });
    const planned = planSaleOrderHead(headInput(), before);
    assert.equal(planned.requestedDiscount, '30.00');
    const finalized = finalizeSaleOrderHead(planned, totalsOf({ totalAmount: '0.00', discount: '20.00' }), before);
    assert.equal(finalized.writeData.discountAmount, '20.00');
    assert.deepEqual(finalized.changed, ['discountAmount']);
  });

  test('传入超额优惠被钳回原值：实际落库未变，changed 不谎报 discountAmount', () => {
    const before = snapshot({ discountAmount: '100.00' });
    const planned = planSaleOrderHead(headInput({ discountAmount: '150.00' }), before);
    const finalized = finalizeSaleOrderHead(planned, totalsOf({ totalAmount: '0.00', discount: '100.00' }), before);
    assert.equal(finalized.writeData.discountAmount, '100.00');
    assert.deepEqual(finalized.changed, []);
  });

  test('单字段变化恰好命中对应键', () => {
    const before = snapshot();
    const cases: Array<[Partial<SaleOrderHeadInput>, Partial<SaleOrderHeadTotals>, string]> = [
      [{ customerId: '9' }, {}, 'customerId'],
      [{ discountAmount: '1.00' }, { discount: '1.00' }, 'discountAmount'],
      [{ saleDate: '2026-12-02' }, {}, 'saleDate'],
      [{ settlement: SETTLEMENT.CASH }, {}, 'settlement'],
      [{ remark: '改' }, {}, 'remark'],
      [{ remark: null }, {}, 'remark'],
    ];
    for (const [overInput, overTotals, expectedKey] of cases) {
      const planned = planSaleOrderHead(headInput(overInput), before);
      const finalized = finalizeSaleOrderHead(planned, totalsOf(overTotals), before);
      assert.deepEqual(finalized.changed, [expectedKey], expectedKey);
    }
  });

  test('多字段全变按 SALE_ORDER_HEAD_FIELDS 冻结键序输出', () => {
    const before = snapshot();
    const planned = planSaleOrderHead(
      headInput({
        customerId: null,
        discountAmount: '1.00',
        saleDate: '2026-12-02',
        settlement: SETTLEMENT.CASH,
        remark: '改',
      }),
      before,
    );
    const finalized = finalizeSaleOrderHead(planned, totalsOf({ discount: '1.00' }), before);
    assert.deepEqual(finalized.changed, [...SALE_ORDER_HEAD_FIELDS]);
  });

  test('非法 saleDate 在定稿转 Date 时抛 VALIDATION.FAILED', () => {
    const planned = planSaleOrderHead(headInput({ saleDate: '2026-02-30' }));
    assert.throws(
      () => finalizeSaleOrderHead(planned, totalsOf()),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
  });
});
