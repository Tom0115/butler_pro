import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildErrorMap, dismissError, errorOf, errorKey } from './errors';

test('error map keys by rowKey and column key', () => {
  const map = buildErrorMap([
    { rowKey: 'r1', key: 'qty', message: '数量必须大于 0' },
    { rowKey: 'r1', key: 'price' },
  ]);
  assert.equal(errorOf(map, new Set(), 'r1', 'qty'), '数量必须大于 0');
  assert.equal(errorOf(map, new Set(), 'r1', 'price'), '');
  assert.equal(errorOf(map, new Set(), 'r2', 'qty'), undefined);
  assert.equal(errorKey('a', 'b'), 'a\u0000b');
});

test('dismissError hides only the edited cell until replaced', () => {
  const map = buildErrorMap([{ rowKey: 'r1', key: 'qty', message: 'bad' }]);
  const dismissed = dismissError(new Set(), 'r1', 'qty');
  assert.equal(errorOf(map, dismissed, 'r1', 'qty'), undefined);
  assert.equal(errorOf(map, new Set(), 'r1', 'qty'), 'bad');
  assert.equal(dismissError(dismissed, 'r1', 'qty'), dismissed);
});
