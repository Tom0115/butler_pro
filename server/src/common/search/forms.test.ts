import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFieldTokens,
  dedupeSubsumed,
  expandPinyinCompact,
  toCompactForm,
  toRawForm,
  toWordForm,
} from './forms.js';

describe('expandPinyinCompact（商品四形态拼音档，2026-11-29）', () => {
  it('混排名收口为全拼/首字母紧排各一串', () => {
    assert.deepEqual(expandPinyinCompact('可口可乐 330ml'), { full: 'kekoukele330ml', abbr: 'kkkl330ml' });
  });

  it('不含汉字返回 null（恒等展开不生成）', () => {
    assert.equal(expandPinyinCompact('330ml'), null);
    assert.equal(expandPinyinCompact('!!!'), null);
  });

  it('ü→v 收口（2026-12-09）：拼音库吐 ü，键盘惯例是 v——lv/nv 必须可命中', () => {
    assert.deepEqual(expandPinyinCompact('绿色女士'), { full: 'lvsenvshi', abbr: 'lsns' });
    assert.deepEqual(buildFieldTokens('绿色瓶'), ['绿色瓶', 'lvseping', 'lsp']);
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

describe('toCompactForm（compact 档：删非词内容，2026-11-29 换源 \\p{L}\\p{N}）', () => {
  it('常规输入零差异：符号空格删除、汉字字母数字保留', () => {
    assert.equal(toCompactForm('可乐（大瓶）'), '可乐大瓶');
    assert.equal(toCompactForm(toRawForm('K-1型 开关(大瓶)')), 'k1型开关大瓶');
    assert.equal(toCompactForm('330ml'), '330ml');
  });

  it('词内容收编：é/韩文/① 存活（假连写焊接消失）、全角自足折叠', () => {
    assert.equal(toCompactForm('café'), 'café');
    assert.equal(toCompactForm('한a글b'), '한a글b');
    assert.equal(toCompactForm('ＡＢＣ'), 'abc');
  });
});

describe('toWordForm（词内容白名单 \\p{L}\\p{N}，2026-11-29）', () => {
  it('任何文字的字母数字是词：圈号不劈、韩文存活、分解式 NFC 合成', () => {
    assert.equal(toWordForm('产品①号'), '产品①号');
    assert.equal(toWordForm('후루루차'), '후루루차');
    assert.equal(toWordForm('nai\u0308ve'), 'naïve');
  });

  it('toRawForm NFC 对齐（2026-11-29）：分解式存量在 raw 档合成，精确 needle 两侧同字节', () => {
    const raw = toRawForm('cafe\u0301 330ml');
    assert.equal(raw, 'café 330ml');
    assert.ok(!raw.includes('\u0301'), '组合音符已被合成，不再逐字节穿透');
  });

  it('符号仍是墙、全角仍折：既有口径零回归', () => {
    assert.equal(toWordForm('可乐（大瓶）'), '可乐 大瓶');
    assert.equal(toWordForm('Ａ／Ｂ'), 'a b');
    assert.equal(toWordForm('♥♥可乐！'), '可乐');
    assert.equal(toWordForm('K-1型开关'), 'k 1型开关');
  });
});
