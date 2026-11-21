import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForDup } from '../core/normalize-dup.js';

describe('normalizeForDup', () => {
  it('组合字符判同：NFD（e + U+0301）与 NFC（é）归出同一 name_norm', () => {
    assert.equal(normalizeForDup('e\u0301'), normalizeForDup('é'));
    assert.notEqual('e\u0301', 'é');
  });

  it('全角折半角 + 全空白删除（既有口径回归）', () => {
    assert.equal(normalizeForDup('Ａｂｃ　Ｄ'), normalizeForDup('abcd'));
    assert.equal(normalizeForDup('Ａｂｃ　Ｄ'), 'abcd');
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

  it('全空白串（含全角空格）→ 空串', () => {
    assert.equal(normalizeForDup('   '), '');
    assert.equal(normalizeForDup('　'), '');
  });
});
