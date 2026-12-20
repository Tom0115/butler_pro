import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrollAnchorOf, shouldResetScroll } from './scroll-policy';

test('scrollAnchorOf 翻页/页大小/排序变化产生新锚点', () => {
  const base = scrollAnchorOf({ page: 1, pageSize: 20, sorter: null });
  assert.equal(base, scrollAnchorOf({ page: 1, pageSize: 20, sorter: null }));
  assert.equal(shouldResetScroll(base, base), false);
  assert.equal(
    shouldResetScroll(base, scrollAnchorOf({ page: 2, pageSize: 20, sorter: null })),
    true,
  );
  assert.equal(
    shouldResetScroll(base, scrollAnchorOf({ page: 1, pageSize: 50, sorter: null })),
    true,
  );
  assert.equal(
    shouldResetScroll(
      base,
      scrollAnchorOf({ page: 1, pageSize: 20, sorter: { key: 'qty', order: 'asc' } }),
    ),
    true,
  );
  const asc = scrollAnchorOf({ page: 1, pageSize: 20, sorter: { key: 'qty', order: 'asc' } });
  const desc = scrollAnchorOf({
    page: 1,
    pageSize: 20,
    sorter: { key: 'qty', order: 'desc' },
  });
  assert.equal(shouldResetScroll(asc, desc), true);
  const cleared = scrollAnchorOf({
    page: 1,
    pageSize: 20,
    sorter: { key: 'qty', order: null },
  });
  assert.equal(shouldResetScroll(desc, cleared), true);
});
