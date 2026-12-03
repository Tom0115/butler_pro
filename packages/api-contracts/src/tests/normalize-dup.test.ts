import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForDup } from '../core/normalize-dup.js';
import { prepareDerivedText } from '../core/text-field.js';

describe('prepareDerivedText', () => {
  it('断行变空格 + NFC + 剥不可见 + 全角折半角（供判重与检索三档共用）', () => {
    assert.equal(prepareDerivedText('Ａ－１\t可\u200B乐\ne\u0301　（大）'), 'A-1 可乐 é (大)');
  });
});

describe('normalizeForDup', () => {
  it('组合字符判同：NFD（e + U+0301）与 NFC（é）归出同一 name_norm', () => {
    assert.equal(normalizeForDup('e\u0301'), normalizeForDup('é'));
    assert.notEqual('e\u0301', 'é');
  });

  it('全角折半角 + 全空白删除（既有口径回归）', () => {
    assert.equal(normalizeForDup('Ａｂｃ　Ｄ'), normalizeForDup('abcd'));
    assert.equal(normalizeForDup('Ａｂｃ　Ｄ'), 'abcd');
  });

  it('保符号且去断行与不可见字符（与 toCompactForm 弃符号区分）', () => {
    assert.equal(normalizeForDup('Ｋ－１\t\n（大瓶）'), 'k-1(大瓶)');
    assert.equal(normalizeForDup('!!!'), '!!!');
    assert.equal(normalizeForDup('可\u200B乐\r\n大瓶'), '可乐大瓶');
  });

  it('幂等：f(f(x)) === f(x)', () => {
    const x = 'Ａｂｃ　Ｄ';
    assert.equal(normalizeForDup(normalizeForDup(x)), normalizeForDup(x));
    const composed = 'e\u0301';
    assert.equal(normalizeForDup(normalizeForDup(composed)), normalizeForDup(composed));
  });

  it('null / undefined / 空串 → 空串', () => {
    assert.equal(normalizeForDup(null), '');
    assert.equal(normalizeForDup(undefined), '');
    assert.equal(normalizeForDup(''), '');
  });

  it('全空白串（含全角空格与断行）→ 空串', () => {
    assert.equal(normalizeForDup('   '), '');
    assert.equal(normalizeForDup('　'), '');
    assert.equal(normalizeForDup('\t\n\r'), '');
  });
});
