import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildFieldTokens, buildSearchForms, dedupeSubsumed, expandPinyinCompact, normalize } from './search-forms.js';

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

describe('expandPinyinCompact（商品四形态拼音档，2026-11-29）', () => {
  it('混排名收口为全拼/首字母紧排各一串', () => {
    assert.deepEqual(expandPinyinCompact('可口可乐 330ml'), { full: 'kekoukele330ml', abbr: 'kkkl330ml' });
  });

  it('不含汉字返回 null（恒等展开不生成）', () => {
    assert.equal(expandPinyinCompact('330ml'), null);
    assert.equal(expandPinyinCompact('!!!'), null);
  });
});

describe('buildFieldTokens（商品单字段四形态）', () => {
  it('K-1型开关：raw 保符号 + compact 连写 + 双紧排', () => {
    assert.deepEqual(buildFieldTokens('K-1型开关'), ['k-1型开关', 'k1型开关', 'k1xingkaiguan', 'k1xkg']);
  });

  it('纯符号字段只留 raw；单字名首字母丢弃、全拼保留', () => {
    assert.deepEqual(buildFieldTokens('！！！'), ['!!!']);
    assert.deepEqual(buildFieldTokens('笔'), ['笔', 'bi']);
  });
});

describe('dedupeSubsumed（子串裁剪）', () => {
  it('被任一其他 token 包含即删（别名组被名称组整体吃掉），保留首次出现顺序', () => {
    assert.deepEqual(dedupeSubsumed(['可乐', 'kele', 'kl', '可口可乐', 'kekoukele', 'kkkl']), [
      '可口可乐',
      'kekoukele',
      'kkkl',
    ]);
  });

  it('先 Set 去重再裁剪', () => {
    assert.deepEqual(dedupeSubsumed(['ab', 'abc', 'ab']), ['abc']);
  });
});

describe('normalize（词内容白名单 \\p{L}\\p{N}，2026-11-29）', () => {
  it('任何文字的字母数字是词：圈号不劈、韩文存活、分解式 NFC 合成', () => {
    assert.equal(normalize('产品①号'), '产品①号');
    assert.equal(normalize('후루루차'), '후루루차');
    assert.equal(normalize('nai\u0308ve'), 'naïve');
  });

  it('符号仍是墙、全角仍折：既有口径零回归', () => {
    assert.equal(normalize('可乐（大瓶）'), '可乐 大瓶');
    assert.equal(normalize('Ａ／Ｂ'), 'a b');
    assert.equal(normalize('♥♥可乐！'), '可乐');
    assert.equal(normalize('K-1型开关'), 'k 1型开关');
  });
});
