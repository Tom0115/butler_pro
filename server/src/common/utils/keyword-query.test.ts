import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseKeywordQuery, splitKeywords, unitNeedles } from './keyword-query.js';

describe('parseKeywordQuery（两阶段搜索的输入侧）', () => {
  it('k-1 是一段：raw 保符号，compact 去掉符号', () => {
    const [p] = parseKeywordQuery('K-1');
    assert.equal(p.raw, 'k-1');
    assert.equal(p.compact, 'k1');
  });

  it('按空白分段（全角空格也算）', () => {
    const ps = parseKeywordQuery('可乐　大瓶');
    assert.equal(ps.length, 2);
    assert.equal(ps[0].raw, '可乐');
    assert.equal(ps[1].raw, '大瓶');
  });

  it('空/纯空白 → 空数组；纯符号段 compact 为空、raw 保留', () => {
    assert.deepEqual(parseKeywordQuery('   '), []);
    const [p] = parseKeywordQuery('!!!');
    assert.equal(p.raw, '!!!');
    assert.equal(p.compact, '');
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

  it('不可见字符（零宽/控制符）被 normalize 消除——搜索天然免疫脏粘贴（与 text-field 字符集对齐）', () => {
    assert.deepEqual(splitKeywords('可\u200B乐\uFEFF 63\u0000'), ['可乐', '63']);
  });
});

describe('unitNeedles（needle 口径）', () => {
  it('有 compact 且与 raw 不同才两个，中文段只一个（不漏 id IN 空列表）', () => {
    assert.deepEqual(unitNeedles({ raw: 'k-1', compact: 'k1' }), ['k-1', 'k1']);
    assert.deepEqual(unitNeedles({ raw: '大瓶', compact: '大瓶' }), ['大瓶']);
    assert.deepEqual(unitNeedles({ raw: 'zt', compact: '' }), ['zt']);
  });
});
