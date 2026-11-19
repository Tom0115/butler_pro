import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as compat from './money.js';

describe('money compat snapshots', () => {
  const cases: Array<[string, () => string, string]> = [
    ['round2', () => compat.round2('1.005').toString(), '1.01'],
    ['moneyText', () => compat.moneyText('1.2'), '1.20'],
    ['qtyText', () => compat.qtyText('0.5'), '0.50'],
    ['add', () => compat.add('0.1', '0.2').toString(), '0.3'],
    ['sub', () => compat.sub('1.00', '0.30').toString(), '0.7'],
    ['neg', () => compat.neg('1.23').toString(), '-1.23'],
    ['lineAmount', () => compat.lineAmount('99.99', '3').toString(), '299.97'],
    ['applyDiscountRate', () => compat.applyDiscountRate('100.00', 88).toString(), '88'],
    ['taxOf', () => compat.taxOf('100.00', 13).toString(), '13'],
  ];
  for (const [name, fn, expected] of cases) {
    it(name, () => assert.equal(fn(), expected));
  }

  it('inclusiveSplit', () => {
    const split = compat.inclusiveSplit('113.00', 13);
    assert.equal(split.net.toString(), '100');
    assert.equal(split.tax.toString(), '13');
  });

  it('allocate largest remainder', () => {
    const parts = compat.allocate('100.00', ['1', '1', '1']).map((x) => x.toString());
    assert.deepEqual(parts, ['33.34', '33.33', '33.33']);
  });

  it('invoiceReference invariants', () => {
    const ref = compat.invoiceReference(
      [
        { amount: '100.00', taxAmount: '13.00', taxRate: 13 },
        { amount: '200.00', taxAmount: '18.00', taxRate: 9 },
      ],
      '10.00',
    );
    assert.equal(ref.lines.length, 2);
    assert.equal(compat.add(ref.net, ref.tax).toFixed(2), ref.gross);
    for (const line of ref.lines) assert.equal(compat.add(line.net, line.tax).toFixed(2), line.gross);
  });
});
