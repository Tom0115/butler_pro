import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { containsPattern, escapeLikePattern } from './like-escape.js';

describe('escapeLikePattern', () => {
  it('普通文本原样返回', () => {
    assert.equal(escapeLikePattern('正泰电器 Chint'), '正泰电器 Chint');
  });

  it('百分号与下划线被转义', () => {
    assert.equal(escapeLikePattern('50%_off'), '50\\%\\_off');
  });

  it('反斜杠自身也被转义', () => {
    assert.equal(escapeLikePattern('a\\b'), 'a\\\\b');
  });

  it('空串保持空串', () => {
    assert.equal(escapeLikePattern(''), '');
  });
});

describe('containsPattern', () => {
  it('转义 + 包裹一次成型', () => {
    assert.equal(containsPattern('a%b'), '%a\\%b%');
  });
});
