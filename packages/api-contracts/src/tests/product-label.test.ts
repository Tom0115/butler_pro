import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatProductLabel } from '../product/label.js';

test('全段齐全：名（spec，品牌，code）', () => {
  assert.equal(
    formatProductLabel({ name: '可乐', spec: '500ml', brandName: '可口可乐', code: 'P1001' }),
    '可乐（500ml，可口可乐，P1001）',
  );
});

test('逐段省略：缺品牌缺规格退化为 名（code）', () => {
  assert.equal(formatProductLabel({ name: '可乐', spec: null, brandName: null, code: 'P1001' }), '可乐（P1001）');
  assert.equal(formatProductLabel({ name: '可乐', spec: '500ml', brandName: null, code: 'P1001' }), '可乐（500ml，P1001）');
  assert.equal(formatProductLabel({ name: '可乐', spec: null, brandName: '百事', code: 'P1001' }), '可乐（百事，P1001）');
});

test('全空退化为裸名，空白段视同缺失', () => {
  assert.equal(formatProductLabel({ name: '运费' }), '运费');
  assert.equal(formatProductLabel({ name: '运费', spec: '  ', brandName: '', code: null }), '运费');
  assert.equal(
    formatProductLabel({ name: '可乐', spec: ' 500ml ', brandName: ' 可口可乐 ', code: ' P1001 ' }),
    '可乐（500ml，可口可乐，P1001）',
  );
});
