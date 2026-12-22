import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { iconRegistry } from '../app-icon/icons';
import { APP_ALERT_TYPES, APP_ALERT_TYPE_CLASSES } from './variants';

describe('AppAlert variants', () => {
  it('每种类型都有完整静态样式与已注册图标', () => {
    for (const type of APP_ALERT_TYPES) {
      const item = APP_ALERT_TYPE_CLASSES[type];
      assert.ok(item);
      assert.equal(typeof item.iconName, 'string');
      assert.ok(item.iconName in iconRegistry);
      assert.ok(item.rootClass.includes(`border-${type}-border`));
      assert.ok(item.rootClass.includes(`bg-${type}-tint`));
      assert.equal(item.iconClass, `text-${type}`);
    }
  });
});
