import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SALE_ITEM_KIND } from '@butler/api-contracts';
import {
  deriveRateFromUnitPrice,
  normRate,
  recalcDiscountedPrice,
  toSaleItemInputs,
  type SaleItemDraftLine,
  type TradePriceFields,
} from './trade-line';

describe('trade-line 价格三段联动', () => {
  it('normRate 支持 0.00 下界并钳入 0–100', () => {
    assert.equal(normRate('0'), '0.00');
    assert.equal(normRate('-5'), '0.00');
    assert.equal(normRate('120'), '100.00');
    assert.equal(normRate('85.5'), '85.50');
    assert.equal(normRate(''), '100.00');
  });

  it('recalcDiscountedPrice：0 折算出 0.00 赠品价', () => {
    const line: TradePriceFields = { listPrice: '100.00', discountRate: '0', unitPrice: '100.00' };
    recalcDiscountedPrice(line);
    assert.equal(line.unitPrice, '0.00');
  });

  it('deriveRateFromUnitPrice：抹零反算折扣率且保留折后单价', () => {
    const line: TradePriceFields = { listPrice: '300.00', discountRate: '100.00', unitPrice: '100.00' };
    deriveRateFromUnitPrice(line);
    assert.equal(line.listPrice, '300.00');
    assert.equal(line.unitPrice, '100.00');
    assert.equal(line.discountRate, '33.33');
  });

  it('deriveRateFromUnitPrice：折后单价高于折前单价时同步抬高折前单价并归 100.00', () => {
    const line: TradePriceFields = { listPrice: '100.00', discountRate: '80.00', unitPrice: '120.00' };
    deriveRateFromUnitPrice(line);
    assert.equal(line.listPrice, '120.00');
    assert.equal(line.unitPrice, '120.00');
    assert.equal(line.discountRate, '100.00');
  });

  it('deriveRateFromUnitPrice：未填折前价时直填折后价同步落折前价', () => {
    const line: TradePriceFields = { listPrice: null, discountRate: '100.00', unitPrice: '50.00' };
    deriveRateFromUnitPrice(line);
    assert.equal(line.listPrice, '50.00');
    assert.equal(line.discountRate, '100.00');
  });

  it('deriveRateFromUnitPrice：有折前价时直改 0.00 赠品价落 0.00%', () => {
    const line: TradePriceFields = { listPrice: '100.00', discountRate: '100.00', unitPrice: '0.00' };
    deriveRateFromUnitPrice(line);
    assert.equal(line.listPrice, '100.00');
    assert.equal(line.discountRate, '0.00');
  });

  it('toSaleItemInputs：直改折后价后生成合法契约入参', () => {
    const draft: SaleItemDraftLine = {
      productId: '7',
      listPrice: '300.00',
      unitPrice: '100.00',
      discountRate: '33.33',
      qty: '1',
      taxRate: '0',
      remark: null,
    };
    const inputs = toSaleItemInputs([draft]);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].kind, SALE_ITEM_KIND.STANDARD);
    assert.equal(inputs[0].preDiscountUnitPrice, '300.00');
    assert.equal(inputs[0].finalUnitPrice, '100.00');
    assert.equal(inputs[0].discountRate, '33.33');
  });
});
