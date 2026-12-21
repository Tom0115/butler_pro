import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSuggestTableScrollTop } from './suggest-scroll';

const base = {
  rowHeight: 44,
  headerHeight: 40,
  clientHeight: 348,
  scrollTop: 0,
};

test('高亮行在完整可见区内时不滚动', () => {
  for (let index = 0; index < 7; index += 1) {
    assert.equal(resolveSuggestTableScrollTop({ ...base, activeIndex: index }), null);
  }
});

test('向下越界按整行页步进到目标行完整可见位置', () => {
  const down = resolveSuggestTableScrollTop({ ...base, activeIndex: 7 });
  assert.equal(down, (7 - 7 + 1) * 44);
  const next = resolveSuggestTableScrollTop({
    ...base,
    activeIndex: 8,
    scrollTop: 44,
  });
  assert.equal(next, 88);
  assert.equal(next! % base.rowHeight, 0);
});

test('向上越界回到目标行顶部且始终为行高整数倍', () => {
  const up = resolveSuggestTableScrollTop({
    ...base,
    activeIndex: 2,
    scrollTop: 220,
  });
  assert.equal(up, 88);
  assert.equal(up! % base.rowHeight, 0);
});

test('滚轮造成的任意滚动位置下，越界目标仍对齐行边界', () => {
  const result = resolveSuggestTableScrollTop({
    ...base,
    activeIndex: 10,
    scrollTop: 90,
  });
  assert.equal(result, (10 - 7 + 1) * 44);
  assert.equal(result! % base.rowHeight, 0);
});

test('极端高度至少按一行处理', () => {
  assert.equal(
    resolveSuggestTableScrollTop({ ...base, clientHeight: 40, activeIndex: 3 }),
    132,
  );
  assert.equal(
    resolveSuggestTableScrollTop({ ...base, clientHeight: 60, activeIndex: 3 }),
    132,
  );
});

test('高亮为 -1 时滚回顶部，已顶部则不重复滚动', () => {
  assert.equal(resolveSuggestTableScrollTop({ ...base, activeIndex: -1 }), null);
  assert.equal(
    resolveSuggestTableScrollTop({ ...base, activeIndex: -1, scrollTop: 132 }),
    0,
  );
});

test('非法行高返回 null，文件尾部钳制不产生负数', () => {
  assert.equal(
    resolveSuggestTableScrollTop({ ...base, activeIndex: 3, rowHeight: 0 }),
    null,
  );
  assert.equal(
    resolveSuggestTableScrollTop({ ...base, activeIndex: 1, clientHeight: 900 }),
    null,
  );
});
