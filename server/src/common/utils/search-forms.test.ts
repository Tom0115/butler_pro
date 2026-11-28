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
});
