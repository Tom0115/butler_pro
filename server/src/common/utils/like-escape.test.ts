import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeLikePattern } from './like-escape.js';

/**
 * LIKE 通配符转义单测（纯逻辑不连库）。锁的是：普通文本原样、三类通配符逐一加反斜杠、
 * 反斜杠自身先转义（不能被后续规则吃掉）。关键字最终只进 Prisma 参数位，注入面由
 * Prisma 保证；本文件只保证"通配符按字面匹配"这一语义。
 */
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
