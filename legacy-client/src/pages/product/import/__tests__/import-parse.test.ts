import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toImportRows, toMoneyText } from '../import-parse.js';

describe('importParse 金额字段', () => {
  it('合法金额保留规范文本', () => {
    assert.equal(toMoneyText('2.8'), '2.80');
  });

  it('非法可选金额不静默丢弃，原样交给后端校验', () => {
    assert.equal(toMoneyText('abc'), 'abc');
    assert.equal(toMoneyText('1.234'), '1.234');
    const row = toImportRows([
      {
        __row: 2,
        name: '测试品',
        unitName: '个',
        salePrice: '5',
        purchasePrice: 'abc',
        initialQty: '1.234',
        minStock: '很多',
        maxStock: '1.000',
      },
    ])[0];
    assert.equal(row.purchasePrice, 'abc');
    assert.equal(row.initialQty, '1.234');
    assert.equal(row.minStock, '很多');
    assert.equal(row.maxStock, '1.000');
  });
});
