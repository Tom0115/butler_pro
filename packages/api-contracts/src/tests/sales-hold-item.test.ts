// 挂单行快照清洗单测：code/brand 与同级的 name/spec/unit 同口径（走 nullableTextField），避免档案脏值原样印到单据
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SaleHoldItemSchema } from '../sales/sales.js';

const base = { qty: '1', unitPrice: '10' };

test('挂单行 code/brand 全角折半角、剥零宽、空白压缩', () => {
  const row = SaleHoldItemSchema.parse({ ...base, code: ' ＡＢＣ１\u200B ', brand: 'ＴＣＬ\u3000电视' });
  assert.equal(row.code, 'ABC1');
  assert.equal(row.brand, 'TCL 电视');
});

test('挂单行 code/brand 空串归一 null（与 name/spec/unit 一致）', () => {
  const row = SaleHoldItemSchema.parse({ ...base, code: '', brand: '   ' });
  assert.equal(row.code, null);
  assert.equal(row.brand, null);
});
