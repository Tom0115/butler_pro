import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  add as oldAdd,
  allocate as oldAllocate,
  applyDiscountRate as oldApplyDiscountRate,
  inclusiveSplit as oldInclusiveSplit,
  invoiceReference as oldInvoiceReference,
  lineAmount as oldLineAmount,
  moneyText as oldMoneyText,
  neg as oldNeg,
  qtyText as oldQtyText,
  round2 as oldRound2,
  sub as oldSub,
  taxOf as oldTaxOf,
} from '@butler/api-contracts';
import * as compat from './money.js';

const cases: Array<[string, () => unknown, () => unknown]> = [
  ['round2', () => oldRound2('1.005').toString(), () => compat.round2('1.005').toString()],
  ['moneyText', () => oldMoneyText('1.2'), () => compat.moneyText('1.2')],
  ['qtyText', () => oldQtyText('0.5'), () => compat.qtyText('0.5')],
  ['add', () => oldAdd('0.1', '0.2').toString(), () => compat.add('0.1', '0.2').toString()],
  ['sub', () => oldSub('1.00', '0.30').toString(), () => compat.sub('1.00', '0.30').toString()],
  ['neg', () => oldNeg('1.23').toString(), () => compat.neg('1.23').toString()],
  ['lineAmount', () => oldLineAmount('99.99', '3').toString(), () => compat.lineAmount('99.99', '3').toString()],
  ['applyDiscountRate', () => oldApplyDiscountRate('100.00', 88).toString(), () => compat.applyDiscountRate('100.00', 88).toString()],
  ['taxOf', () => oldTaxOf('100.00', 13).toString(), () => compat.taxOf('100.00', 13).toString()],
  ['allocate', () => oldAllocate('100.00', ['1', '1', '1']).map((x) => x.toString()).join(','), () => compat.allocate('100.00', ['1', '1', '1']).map((x) => x.toString()).join(',')],
];

describe('money compat parity', () => {
  for (const [name, oldFn, newFn] of cases) {
    it(name, () => assert.deepEqual(newFn(), oldFn()));
  }

  it('inclusiveSplit', () => {
    const oldValue = oldInclusiveSplit('113.00', 13);
    const newValue = compat.inclusiveSplit('113.00', 13);
    assert.deepEqual(
      { net: newValue.net.toString(), tax: newValue.tax.toString() },
      { net: oldValue.net.toString(), tax: oldValue.tax.toString() },
    );
  });

  it('invoiceReference', () => {
    const items = [
      { amount: '100.00', taxAmount: '13.00', taxRate: 13 },
      { amount: '200.00', taxAmount: '18.00', taxRate: 9 },
    ];
    assert.deepEqual(compat.invoiceReference(items, '10.00'), oldInvoiceReference(items, '10.00'));
  });

  it('random lineAmount/taxOf/inclusiveSplit parity', () => {
    for (let i = 1; i <= 300; i++) {
      const price = String((i * 37) % 100000) + '.00';
      const qty = String(1 + (i % 50));
      const rate = i % 101;
      assert.equal(compat.lineAmount(price, qty).toString(), oldLineAmount(price, qty).toString());
      assert.equal(compat.taxOf(price, rate).toString(), oldTaxOf(price, rate).toString());
      const oldSplit = oldInclusiveSplit(price, rate);
      const newSplit = compat.inclusiveSplit(price, rate);
      assert.equal(newSplit.net.toString(), oldSplit.net.toString());
      assert.equal(newSplit.tax.toString(), oldSplit.tax.toString());
    }
  });
});
