import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ICON_BUTTON_SIZE_CLASS, iconButtonSizeClass } from './variants';

describe('iconButtonSizeClass', () => {
  it('默认返回 md 档类名', () => {
    assert.equal(iconButtonSizeClass(), 'ib-size-md');
    assert.equal(iconButtonSizeClass('md'), ICON_BUTTON_SIZE_CLASS.md);
  });

  it('xs/lg 映射到对应尺寸档且互不重复', () => {
    assert.equal(iconButtonSizeClass('xs'), 'ib-size-xs');
    assert.equal(iconButtonSizeClass('lg'), 'ib-size-lg');
    assert.equal(new Set(Object.values(ICON_BUTTON_SIZE_CLASS)).size, 3);
  });
});
