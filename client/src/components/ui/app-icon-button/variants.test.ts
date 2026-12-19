import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ICON_BUTTON_BASE, iconButtonClass } from './variants';

describe('iconButtonClass', () => {
  it('默认 md/default 保持骨架静默按钮形态', () => {
    const cls = iconButtonClass();
    assert.ok(cls.includes('size-8'));
    assert.ok(cls.includes('rounded-chip'));
    assert.ok(cls.includes('text-16'));
    assert.ok(cls.includes('text-(--bp-icon-secondary)'));
    assert.ok(cls.includes('hover:bg-state-veil-hover'));
    assert.ok(cls.includes('hover:text-(--bp-icon-strong)'));
    assert.ok(cls.includes('active:bg-state-veil-pressed'));
    assert.ok(cls.includes(ICON_BUTTON_BASE));
  });

  it('xs + muted 对应页签关闭钮', () => {
    const cls = iconButtonClass({ size: 'xs', tone: 'muted' });
    assert.ok(cls.includes('size-4'));
    assert.ok(cls.includes('rounded-minor'));
    assert.ok(cls.includes('text-14'));
    assert.ok(cls.includes('text-(--bp-icon-placeholder)'));
    assert.ok(cls.includes('hover:text-(--bp-icon-secondary)'));
  });

  it('lg + accent 对应面板行尾 + 按钮', () => {
    const cls = iconButtonClass({ size: 'lg', tone: 'accent', as: 'button' });
    assert.ok(cls.includes('size-10'));
    assert.ok(cls.includes('rounded-control'));
    assert.ok(cls.includes('text-18'));
    assert.ok(cls.includes('hover:bg-state-selected'));
    assert.ok(cls.includes('hover:text-primary-text'));
    assert.ok(cls.includes('active:bg-primary-border'));
  });

  it('disabled 去掉 hover/active 并转禁用墨，span 宿主禁鼠标事件', () => {
    const buttonCls = iconButtonClass({ disabled: true });
    assert.ok(buttonCls.includes('text-(--bp-icon-disabled)'));
    assert.ok(!buttonCls.includes('hover:bg-'));
    assert.ok(!buttonCls.includes('active:bg-'));
    assert.ok(!buttonCls.includes('pointer-events-none'));
    assert.ok(iconButtonClass({ disabled: true, as: 'span' }).includes('pointer-events-none'));
  });
});
