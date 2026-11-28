import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchForms } from './search-forms.js';

describe('buildSearchForms（三形态：raw 保符号 / compact 连写 / words 分词）', () => {
  it('K-1型开关：raw 保横线、compact 连写、words 拆开', () => {
    const f = buildSearchForms('K-1型开关');
    assert.equal(f.raw, 'k-1型开关');
    assert.equal(f.compact, 'k1型开关');
    assert.ok(f.words.join(' ').includes('1型开关'), '分词形态把符号变空格');
    assert.ok(f.words.join(' ').includes('xingkaiguan'), '拼音仍在 words 里');
  });

  it('全角括号折半角后 raw 一致；【】只在 compact 里被吃掉', () => {
    assert.equal(buildSearchForms('可乐（大瓶）').raw, '可乐(大瓶)');
    assert.equal(buildSearchForms('可乐【大瓶】').compact, '可乐大瓶');
    assert.equal(buildSearchForms('  A  B  ').raw, 'a b', '内部空白压成一个');
  });

  it('initials 模式不出全拼（行级快照口径）', () => {
    const f = buildSearchForms('断路器', 'initials');
    assert.ok(f.words.includes('dlq'));
    assert.ok(!f.words.includes('duanluqi'));
  });

  it('混排词拼音展开带紧排变体：连打空界不漏（2026-11-28）', () => {
    const f = buildSearchForms('可口可乐 330ml');
    assert.ok(f.words.includes('kekoukele 330ml'), '全拼原态（空界继承建档名）');
    assert.ok(f.words.includes('kekoukele330ml'), '全拼紧排（建档空格习惯查询方无法复现）');
    assert.ok(f.words.includes('kkkl330ml'), '首字母紧排（快打自然连打）');
  });

  it('纯汉字词紧排变体与原态去重，词袋零增量', () => {
    assert.deepEqual(buildSearchForms('可乐').words, ['可乐', 'kele', 'kl']);
    assert.deepEqual(buildSearchForms('断路器', 'initials').words, ['断路器', 'dlq']);
  });
});
