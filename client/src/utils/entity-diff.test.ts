import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { diffFields } from './entity-diff';

describe('diffFields', () => {
  it('逐键比较：不同的键进 patch，相同的键不进', () => {
    const result = diffFields(['a', 'b'], { a: 1, b: 'x' }, { a: 1, b: 'y' });
    assert.deepEqual(result.patch, { b: 'x' });
    assert.equal(result.changed, true);
  });

  it('全键相同返回空 patch 且 changed=false', () => {
    const result = diffFields(['a', 'b'], { a: null, b: 2 }, { a: null, b: 2 });
    assert.deepEqual(result.patch, {});
    assert.equal(result.changed, false);
  });

  it('null 与 undefined 不相等（null=清空语义依赖此判定）', () => {
    const result = diffFields(['a'], { a: null }, { a: undefined });
    assert.deepEqual(result.patch, { a: null });
  });

  it('fields 之外的键不参与 diff', () => {
    const result = diffFields(['a'], { a: 1, b: 999 }, { a: 1, b: 0 });
    assert.deepEqual(result.patch, {});
    assert.equal(result.changed, false);
  });
});
