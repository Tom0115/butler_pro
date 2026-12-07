import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatProductLabel } from '../product/label.js';

test('全段齐全：code 名 spec（品牌），电商商品行形态', () => {
  assert.equal(
    formatProductLabel({ name: '可乐', spec: '500ml', brandName: '可口可乐', code: 'P1001' }),
    'P1001 可乐 500ml（可口可乐）',
  );
  assert.equal(
    formatProductLabel({ name: '小型断路器', spec: 'NXB-63 2P C63', brandName: '正泰', code: '10086' }),
    '10086 小型断路器 NXB-63 2P C63（正泰）',
  );
});

test('逐段省略：品牌括号整段消失，不出孤括号', () => {
  assert.equal(formatProductLabel({ name: '可乐', spec: '500ml', brandName: null, code: 'P1001' }), 'P1001 可乐 500ml');
  assert.equal(formatProductLabel({ name: '可乐', spec: null, brandName: '百事', code: 'P1001' }), 'P1001 可乐（百事）');
  assert.equal(formatProductLabel({ name: '可乐', spec: null, brandName: null, code: 'P1001' }), 'P1001 可乐');
});

test('全空退化为裸名，空白段视同缺失', () => {
  assert.equal(formatProductLabel({ name: '运费' }), '运费');
  assert.equal(formatProductLabel({ name: '运费', spec: '  ', brandName: '', code: null }), '运费');
  assert.equal(
    formatProductLabel({ name: '可乐', spec: ' 500ml ', brandName: ' 可口可乐 ', code: ' P1001 ' }),
    'P1001 可乐 500ml（可口可乐）',
  );
});
