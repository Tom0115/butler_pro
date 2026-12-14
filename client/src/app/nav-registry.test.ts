import test from 'node:test';
import assert from 'node:assert/strict';
import { NAV_GROUPS, NAV_ITEMS, assertNavRegistry } from './nav-registry.ts';
import { ROUTES } from './route-keys.ts';

test('nav-registry 不变量（key/路由/图标/badge 唯一且引用完整）', () => {
  assertNavRegistry();
});

test('域槽位表含预留组与预留项', () => {
  assert.ok(NAV_GROUPS.some((g) => g.key === 'purchase'), '采购预留槽应在组表中登记');
  const reserved = NAV_ITEMS.filter((item) => item.phase === 'reserved');
  assert.ok(reserved.length > 0, '预留导航项应登记');
  for (const item of reserved) {
    assert.equal(item.label.length > 0, true);
  }
});

test('live 导航项的 route 都存在于路由表', () => {
  for (const item of NAV_ITEMS) {
    if (item.phase === 'live') {
      assert.ok(item.route in ROUTES, `${item.route} 应在 ROUTES 中`);
    }
  }
});

test('导航标签不超过六字（防膨胀规则）', () => {
  for (const item of NAV_ITEMS) {
    assert.ok(item.label.length <= 6, `${item.label} 超过六字`);
  }
});
