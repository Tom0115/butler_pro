import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBrandSearchText } from './brand-search-text.js';

describe('buildBrandSearchText（方案 A：品牌检索令牌）', () => {
  it('名称生成 原词 + 全拼 + 首字母，与商品档案同源', () => {
    const st = buildBrandSearchText('可口可乐');
    assert.ok(st.includes('可口可乐'), '原词');
    assert.ok(st.includes('kekoukele'), '全拼');
    assert.ok(st.includes('kkl'), '首字母');
  });

  it('非汉字名原样小写', () => {
    assert.equal(buildBrandSearchText('CHINT'), 'chint');
  });
});
