import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyError } from '@butler/money-kernel';
import type { SaleAmountLine, SaleQtyLine } from './sale-totals.js';
import {
  calculateSaleOrderTotals,
  calculateSaleReturnAmount,
  sumSaleQty,
  summarizeSaleAmounts,
} from './sale-totals.js';

function amountLine(lineAmount: string, taxAmount = '0.00'): SaleAmountLine {
  return { lineAmount, taxAmount };
}

function qtyLine(qty: string): SaleQtyLine {
  return { qty };
}

function assertMoneyError(fn: () => unknown, code: MoneyError['code'], message = ''): void {
  assert.throws(
    fn,
    (err: unknown) => err instanceof MoneyError && err.code === code,
    message,
  );
}

describe('summarizeSaleAmounts（单遍非负闸门汇总，subtotal + taxTotal ≡ gross）', () => {
  it('多行汇总：subtotal=Σ行金额、taxTotal=Σ税额、gross=价税合计（两位精确）', () => {
    const t = summarizeSaleAmounts([
      amountLine('30.00'),
      amountLine('100.00', '13.00'),
      amountLine('0.01'),
    ]);
    assert.deepEqual(t, { subtotal: '130.01', taxTotal: '13.00', gross: '143.01' });
  });

  it('空行集合计为 0.00（加法单位元口径锚定）', () => {
    assert.deepEqual(summarizeSaleAmounts([]), { subtotal: '0.00', taxTotal: '0.00', gross: '0.00' });
  });

  it('-0.00 行归一为 0.00，不出负零', () => {
    const t = summarizeSaleAmounts([amountLine('-0.00'), amountLine('0.01', '-0.00')]);
    assert.deepEqual(t, { subtotal: '0.01', taxTotal: '0.00', gross: '0.01' });
  });

  it('负行金额拒 NEGATIVE_NOT_ALLOWED（正负行不得静默抵消）', () => {
    assertMoneyError(
      () => summarizeSaleAmounts([amountLine('100.00'), amountLine('-30.00')]),
      'NEGATIVE_NOT_ALLOWED',
    );
  });

  it('负行税额拒 NEGATIVE_NOT_ALLOWED（不得穿透成负 taxTotal）', () => {
    assertMoneyError(
      () => summarizeSaleAmounts([amountLine('100.00', '-10.00')]),
      'NEGATIVE_NOT_ALLOWED',
    );
  });

  it('超两位小数拒 SCALE_EXCEEDED（不静默舍入）', () => {
    assertMoneyError(
      () => summarizeSaleAmounts([amountLine('30.00', '1.234')]),
      'SCALE_EXCEEDED',
    );
  });

  it('非法文本拒 INVALID_DECIMAL（number 形态与科学计数均不进金额域）', () => {
    assertMoneyError(() => summarizeSaleAmounts([amountLine('abc')]), 'INVALID_DECIMAL');
    assertMoneyError(() => summarizeSaleAmounts([amountLine('1e3')]), 'INVALID_DECIMAL');
  });

  it('subtotal + taxTotal 跨界超 MONEY_MAX 拒 OUT_OF_RANGE（单行各自合法仍拒绝）', () => {
    assertMoneyError(
      () => summarizeSaleAmounts([amountLine('9999999999.99', '9999999999.99')]),
      'OUT_OF_RANGE',
    );
  });
});

describe('calculateSaleOrderTotals（整单优惠走内核 splitOrderDiscount，无第二份实现）', () => {
  it('零优惠：应收 = 折前价税合计，税额合计照常单头存档', () => {
    const t = calculateSaleOrderTotals(
      [amountLine('30.00'), amountLine('100.00', '13.00')],
      '0',
    );
    assert.deepEqual(t, {
      subtotal: '130.00',
      taxTotal: '13.00',
      gross: '143.00',
      discount: '0.00',
      totalAmount: '143.00',
    });
  });

  it('正常优惠：应收 = 折前价税合计 − 优惠（抹零落整）', () => {
    const t = calculateSaleOrderTotals([amountLine('1023.66')], '0.66');
    assert.equal(t.discount, '0.66');
    assert.equal(t.totalAmount, '1023.00');
  });

  it('优惠超折前合计：钳制到应收 0.00（REQUIREMENTS 的既定口径，不报错）', () => {
    const t = calculateSaleOrderTotals([amountLine('30.00')], '150');
    assert.equal(t.discount, '30.00');
    assert.equal(t.totalAmount, '0.00');
  });

  it('折前为 0：任何优惠钳制为 0', () => {
    const t = calculateSaleOrderTotals([], '10');
    assert.deepEqual(t, {
      subtotal: '0.00',
      taxTotal: '0.00',
      gross: '0.00',
      discount: '0.00',
      totalAmount: '0.00',
    });
  });

  it('空行集仍校验优惠：负优惠与超两位小数由内核严格拒绝（校验先于分支）', () => {
    assertMoneyError(() => calculateSaleOrderTotals([], '-5'), 'NEGATIVE_NOT_ALLOWED');
    assertMoneyError(() => calculateSaleOrderTotals([], '3.456'), 'SCALE_EXCEEDED');
  });

  it('返回值无冗余 net 键（折后含税应收只叫 totalAmount，防与开票参考不含税 net 撞词）', () => {
    const t = calculateSaleOrderTotals([amountLine('30.00')], '0');
    assert.deepEqual(Object.keys(t).sort(), ['discount', 'gross', 'subtotal', 'taxTotal', 'totalAmount']);
  });

  it('折前价税合计 − 优惠 ≡ 应收（逐例固定期望）', () => {
    const cases: Array<[string, string, string]> = [
      ['0', '0.00', '30.00'],
      ['0.01', '0.01', '29.99'],
      ['29.99', '29.99', '0.01'],
      ['30.00', '30.00', '0.00'],
      ['99.99', '30.00', '0.00'],
    ];
    for (const [input, discount, total] of cases) {
      const t = calculateSaleOrderTotals([amountLine('30.00')], input);
      assert.deepEqual(
        { discount: t.discount, totalAmount: t.totalAmount },
        { discount, totalAmount: total },
        input,
      );
    }
  });

  it('恒等式 totalAmount + discount ≡ gross ≡ subtotal + taxTotal（多行带税逐例验证）', () => {
    const cases: Array<[string, string, string]> = [
      ['0', '113.00', '0.00'],
      ['10', '103.00', '10.00'],
      ['113.00', '0.00', '113.00'],
    ];
    for (const [discountInput, totalAmount, discount] of cases) {
      const t = calculateSaleOrderTotals([amountLine('100.00', '13.00')], discountInput);
      assert.deepEqual(
        { subtotal: t.subtotal, taxTotal: t.taxTotal, gross: t.gross, discount: t.discount, totalAmount: t.totalAmount },
        { subtotal: '100.00', taxTotal: '13.00', gross: '113.00', discount, totalAmount },
        discountInput,
      );
    }
  });
});

describe('calculateSaleReturnAmount（退货退款 = Σ行(金额+税额)，与销售折前合计同源一公式）', () => {
  it('正常多行含税/免税：退款金额 = 价税合计', () => {
    assert.equal(
      calculateSaleReturnAmount([amountLine('30.00'), amountLine('100.00', '13.00')]),
      '143.00',
    );
    assert.equal(calculateSaleReturnAmount([amountLine('0.01')]), '0.01');
  });

  it('空行集 = 0.00', () => {
    assert.equal(calculateSaleReturnAmount([]), '0.00');
  });

  it('负行金额/负行税额拒 NEGATIVE_NOT_ALLOWED（不裸撞 DB 非负 CHECK）', () => {
    assertMoneyError(() => calculateSaleReturnAmount([amountLine('-30.00')]), 'NEGATIVE_NOT_ALLOWED');
    assertMoneyError(() => calculateSaleReturnAmount([amountLine('30.00', '-0.01')]), 'NEGATIVE_NOT_ALLOWED');
  });

  it('超两位小数拒 SCALE_EXCEEDED', () => {
    assertMoneyError(() => calculateSaleReturnAmount([amountLine('30.004')]), 'SCALE_EXCEEDED');
  });

  it('与 summarizeSaleAmounts(lines).gross 逐例等价（防第二份求和公式漂移）', () => {
    const cases = [
      [amountLine('30.00')],
      [amountLine('1023.66', '66.54'), amountLine('0.01')],
      [],
    ];
    for (const lines of cases) {
      assert.equal(calculateSaleReturnAmount(lines), summarizeSaleAmounts(lines).gross);
    }
  });
});

describe('sumSaleQty（明细数量求和，拒负穿透审计 totalQty）', () => {
  it('多行含两位小数求和', () => {
    assert.equal(sumSaleQty([qtyLine('2.00'), qtyLine('3.50')]), '5.50');
  });

  it('空集合为 0.00，-0.00 归一', () => {
    assert.equal(sumSaleQty([]), '0.00');
    assert.equal(sumSaleQty([qtyLine('-0.00')]), '0.00');
  });

  it('负数量拒 NEGATIVE_NOT_ALLOWED（不得静默抵消）', () => {
    assertMoneyError(() => sumSaleQty([qtyLine('3.00'), qtyLine('-1.00')]), 'NEGATIVE_NOT_ALLOWED');
  });

  it('超两位小数拒 SCALE_EXCEEDED', () => {
    assertMoneyError(() => sumSaleQty([qtyLine('1.234')]), 'SCALE_EXCEEDED');
  });

  it('非法文本拒 INVALID_DECIMAL', () => {
    assertMoneyError(() => sumSaleQty([qtyLine('abc')]), 'INVALID_DECIMAL');
  });

  it('总量超 QUANTITY_MAX 拒 OUT_OF_RANGE（各行各自合法仍拒绝）', () => {
    assertMoneyError(
      () => sumSaleQty([qtyLine('9999999999.99'), qtyLine('9999999999.99')]),
      'OUT_OF_RANGE',
    );
  });
});

test('窄结构入参：轻量行对象即可调用（不强绑 FinalizedSaleLine 15 字段全量快照）', () => {
  assert.equal(summarizeSaleAmounts([{ lineAmount: '1.00', taxAmount: '0.00' }]).gross, '1.00');
  assert.equal(sumSaleQty([{ qty: '1.00' }]), '1.00');
});
