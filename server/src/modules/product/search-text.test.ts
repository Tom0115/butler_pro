import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchText, splitKeywords } from './search-text.js';

/**
 * search_text 生成单测（testing.md 测试分层：纯逻辑不连库）。
 * 验收口径见 M2.md：多关键词搜索 `zt nxb 63` 式碎片（品牌拼音+名称拼音+数字）能命中。
 */
describe('buildSearchText', () => {
  it('汉字生成 原词 + 全拼 + 首字母 三种形态', () => {
    const st = buildSearchText({ name: '农心辛拉面', code: '1001' });
    assert.ok(st.includes('农心辛拉面'), '原词保留');
    assert.ok(st.includes('nongxinxinlamian'), '全拼');
    assert.ok(st.includes('nxxlm'), '首字母');
  });

  it('混合中英数：非汉字原样保留小写（500ml×24/箱）', () => {
    const st = buildSearchText({ name: '康师傅', code: '1002', spec: '500ml×24/箱' });
    assert.ok(st.includes('500ml'), '数字字母原样');
    assert.ok(st.includes('kangshifu'), '品牌名全拼');
    assert.ok(st.includes('ksf'), '首字母');
  });

  it('品牌与别名都进入聚合字段', () => {
    const st = buildSearchText({
      name: '可乐',
      code: '1003',
      brandName: '可口可乐',
      aliases: ['快乐水', '肥宅水'],
    });
    assert.ok(st.includes('kele'));
    assert.ok(st.includes('kekoukele'));
    assert.ok(st.includes('kls')); // 快乐水首字母
    assert.ok(st.includes('fzs')); // 肥宅水首字母
  });

  it('统一小写与去符号：空格分隔词形互不粘连', () => {
    const st = buildSearchText({ name: 'ZT 农心白罐', code: '1004' });
    for (const t of st.split(' ')) {
      assert.doesNotMatch(t, /[A-Z]/);
      assert.doesNotMatch(t, /[^\p{Script=Han}a-z0-9]/u);
    }
    assert.ok(st.includes('zt'));
    assert.ok(st.includes('nx'), '农心 → nx');
    assert.ok(st.includes('bg'), '白罐 → bg');
  });
});

describe('splitKeywords', () => {
  it('空格分词并小写', () => {
    assert.deepEqual(splitKeywords('ZT nxb 63'), ['zt', 'nxb', '63']);
  });

  it('全角空格与多余空白', () => {
    assert.deepEqual(splitKeywords('可乐　  肥宅水'), ['可乐', '肥宅水']);
  });

  it('纯符号输入分词为空', () => {
    assert.deepEqual(splitKeywords('%% __ '), []);
  });
});
