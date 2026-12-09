import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseKeywordQuery, splitKeywords, splitMixedWord, unitNeedles } from './keyword-query.js';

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

  it('不可见字符（零宽/控制符）被 normalize 消除——搜索天然免疫脏粘贴（与契约 text-clean 字符集对齐）', () => {
    assert.deepEqual(splitKeywords('可\u200B乐\uFEFF 63\u0000'), ['可乐', '63']);
  });

  it('词内容白名单（2026-11-29）：①/韩文成词不消失', () => {
    assert.deepEqual(splitKeywords('产品①号'), ['产品①号']);
    assert.deepEqual(splitKeywords('후루루차 __probe_search'), ['후루루차', 'probe', 'search'], '下划线是墙');
  });
});

describe('unitNeedles（needle 口径）', () => {
  it('有 compact 且与 raw 不同才两个，中文段只一个（不漏 id IN 空列表）', () => {
    assert.deepEqual(unitNeedles({ raw: 'k-1', compact: 'k1' }), ['k-1', 'k1']);
    assert.deepEqual(unitNeedles({ raw: '大瓶', compact: '大瓶' }), ['大瓶']);
    assert.deepEqual(unitNeedles({ raw: 'zt', compact: '' }), ['zt']);
  });
});

describe('splitMixedWord（2b 兜底切分，2026-11-29）', () => {
  it('混排词按 汉字/字母/数字 三类边界切开（纯拉丁拼音连打也切）', () => {
    assert.deepEqual(splitMixedWord('可乐330ml'), ['可乐', '330', 'ml']);
    assert.deepEqual(splitMixedWord('kekou可乐'), ['kekou', '可乐']);
    assert.deepEqual(splitMixedWord('农夫550ml山泉'), ['农夫', '550', 'ml', '山泉']);
    assert.deepEqual(splitMixedWord('feizhaishui330ml'), ['feizhaishui', '330', 'ml']);
  });

  it('单字母段与相邻数字粘住：p1001/33a44/1a 不切（编码词在精确阶段就该命中，精度不伤）', () => {
    assert.equal(splitMixedWord('p1001'), null);
    assert.equal(splitMixedWord('33a44'), null);
    assert.equal(splitMixedWord('1a'), null);
    assert.equal(splitMixedWord('1001'), null);
    assert.equal(splitMixedWord('可口可乐'), null);
  });

  it('护栏：汉字部件 <2 字符丢弃，切剩不足 2 部件维持 null', () => {
    assert.equal(splitMixedWord('乐3'), null, '乐 被弃后只剩一个部件，维持零命中');
    assert.deepEqual(splitMixedWord('可乐3'), ['可乐', '3'], '数字部件单字符保留');
    assert.deepEqual(splitMixedWord('乐330ml'), ['330', 'ml'], '弃 乐 后仍有两个部件');
  });

  it('空词直接 null（2026-12-09 防御钉：不做则 runs[0] 崩）', () => {
    assert.equal(splitMixedWord(''), null);
  });
});
