import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterBrandOption } from './brand-option-filter.js';

const gongniu = { label: '公牛', value: 1, searchToken: '公牛 gongniu gn' };

test('filterBrandOption: 中文名、全拼、首字母都能命中', () => {
  assert.equal(filterBrandOption('公牛', gongniu), true);
  assert.equal(filterBrandOption('gongniu', gongniu), true);
  assert.equal(filterBrandOption('GONGNIU', gongniu), true);
  assert.equal(filterBrandOption('gn', gongniu), true);
  assert.equal(filterBrandOption('chint', gongniu), false);
});

test('filterBrandOption: 空输入放行；token 缺失时回退 label', () => {
  assert.equal(filterBrandOption('  ', gongniu), true);
  assert.equal(filterBrandOption('公牛', { label: '公牛', value: 2 }), true);
  assert.equal(filterBrandOption('gongniu', { label: '公牛', value: 2 }), false);
});
