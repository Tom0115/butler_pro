import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffFields } from './entity-diff';

test('逐键 !== 比较：不同的键进 patch，相同的键不进', () => {
  const r = diffFields(['a', 'b'], { a: 1, b: 'x' }, { a: 1, b: 'y' });
  assert.deepEqual(r.patch, { b: 'x' });
  assert.equal(r.changed, true);
});

test('全键相同 → 空 patch 且 changed=false', () => {
  const r = diffFields(['a', 'b'], { a: null, b: 2 }, { a: null, b: 2 });
  assert.deepEqual(r.patch, {});
  assert.equal(r.changed, false);
});

test('null 与 undefined 不相等（null=清空语义依赖此判定）', () => {
  const r = diffFields(
    ['a'],
    { a: null } as Record<string, unknown>,
    { a: undefined } as Record<string, unknown>,
  );
  assert.deepEqual(r.patch, { a: null });
});

test('fields 之外的键不参与 diff（字段清单是唯一依据）', () => {
  const r = diffFields(['a'], { a: 1, b: 999 }, { a: 1, b: 0 });
  assert.deepEqual(r.patch, {});
  assert.equal(r.changed, false);
});
