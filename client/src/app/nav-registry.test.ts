import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertNavRegistry, NAV_ENTRIES, type NavEntry } from './nav-registry';

function isParent(entry: NavEntry): entry is Extract<NavEntry, { children: unknown }> {
  return 'children' in entry;
}

describe('NAV_ENTRIES', () => {
  it('断言通过（菜单 key 全局唯一 / 子菜单非空）', () => {
    assert.doesNotThrow(() => assertNavRegistry());
  });

  it('两层封顶：子项不再携带 children', () => {
    for (const entry of NAV_ENTRIES) {
      if (isParent(entry)) {
        for (const child of entry.children) {
          assert.equal('children' in child, false);
        }
      }
    }
  });

  it('live 条目无 label 字段（显示名恒取事实表 title，无漂移面）', () => {
    for (const entry of NAV_ENTRIES) {
      if (isParent(entry)) continue;
      if (entry.phase !== 'live') continue;
      assert.equal('label' in entry, false);
    }
  });

  it('reserved 条目必无 route 字段', () => {
    for (const entry of NAV_ENTRIES) {
      if (isParent(entry)) {
        for (const child of entry.children) {
          if (child.phase === 'reserved') assert.equal('route' in child, false);
        }
      } else if (entry.phase === 'reserved') {
        assert.equal('route' in entry, false);
      }
    }
  });
});
