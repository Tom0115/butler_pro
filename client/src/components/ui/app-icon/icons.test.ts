import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { iconRegistry } from './icons';

describe('iconRegistry', () => {
  it('非空', () => {
    assert.ok(Object.keys(iconRegistry).length >= 1);
  });

  it('name 全部 kebab-case（模板 <app-icon name> 直用）', () => {
    for (const name of Object.keys(iconRegistry)) {
      assert.match(name, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
    }
  });

  it('值全部为函数式图标组件（lucide 具名导入，非命名空间桶导）', () => {
    for (const component of Object.values(iconRegistry)) {
      assert.equal(typeof component, 'function');
    }
  });
});
