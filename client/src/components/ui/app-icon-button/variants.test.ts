import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ICON_BUTTON_BASE, iconButtonClass } from './variants';

describe('iconButtonClass', () => {
  it('默认 md 保持骨架 + 内置 default 色系', () => {
    const cls = iconButtonClass();
    assert.ok(cls.includes('size-8'));
    assert.ok(cls.includes('rounded-chip'));
    assert.ok(cls.includes('text-16'));
    assert.ok(cls.includes('text-(--bp-icon-secondary)'));
    assert.ok(cls.includes('hover:bg-(--bp-icon-hover)'));
    assert.ok(cls.includes('active:bg-(--bp-icon-pressed)'));
    assert.ok(cls.includes(ICON_BUTTON_BASE));
  });

  it('color 传入即整组替换内置色系（消费方自持）', () => {
    const cls = iconButtonClass({
      color: 'text-(--bp-icon-placeholder) hover:text-(--bp-icon-secondary)',
    });
    assert.ok(cls.includes('text-(--bp-icon-placeholder)'));
    assert.ok(cls.includes('hover:text-(--bp-icon-secondary)'));
    assert.ok(!cls.includes('hover:bg-(--bp-icon-hover)'));
    assert.ok(cls.includes('size-8'));
  });

  it('lg + as button 尺寸档生效', () => {
    const cls = iconButtonClass({ size: 'lg', as: 'button' });
    assert.ok(cls.includes('size-10'));
    assert.ok(cls.includes('rounded-control'));
    assert.ok(cls.includes('text-18'));
  });

  it('disabled 接管颜色并 pointer-events-none（消费方 hover 类自动失效）', () => {
    const buttonCls = iconButtonClass({ disabled: true });
    assert.ok(buttonCls.includes('text-(--bp-icon-disabled)'));
    assert.ok(buttonCls.includes('pointer-events-none'));
    assert.ok(!buttonCls.includes('hover:bg-'));
    assert.ok(!buttonCls.includes('cursor-pointer'));
    assert.ok(iconButtonClass({ disabled: true, as: 'span' }).includes('pointer-events-none'));
  });
});
