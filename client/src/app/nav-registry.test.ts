import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertNavRegistry, NAV_ENTRIES } from './nav-registry';
import type { NavEntry } from './nav-types';
import { ROUTE_DEFS } from './route-defs';

describe('NAV_ENTRIES', () => {
  it('断言通过（key 全局唯一 / 路由恰好各挂一次 / 结构非空）', () => {
    assert.doesNotThrow(() => assertNavRegistry());
  });

  it('叶子与分组为判别联合：leaf 带 page，group 带 sections', () => {
    for (const entry of NAV_ENTRIES) {
      if (entry.kind === 'leaf') {
        assert.equal('sections' in entry, false);
        assert.equal(entry.page.kind === 'live' || entry.page.kind === 'reserved', true);
      } else {
        assert.equal('page' in entry, false);
        assert.ok(entry.sections.length > 0);
        for (const section of entry.sections) {
          assert.ok(section.pages.length > 0);
        }
      }
    }
  });

  it('所有 ROUTE_DEFS 路由恰好出现在一个 live page', () => {
    const seen = new Set<string>();
    const visit = (entry: NavEntry) => {
      if (entry.kind === 'leaf') {
        if (entry.page.kind === 'live') {
          assert.equal(seen.has(entry.page.route), false);
          seen.add(entry.page.route);
        }
        return;
      }
      for (const section of entry.sections) {
        for (const page of section.pages) {
          if (page.kind === 'live') {
            assert.equal(seen.has(page.route), false);
            seen.add(page.route);
          }
        }
      }
    };
    NAV_ENTRIES.forEach(visit);
    assert.deepEqual([...seen].sort(), Object.keys(ROUTE_DEFS).sort());
  });

  it('重复 key 断言失败', () => {
    const broken: NavEntry[] = [
      {
        kind: 'leaf',
        key: 'dup',
        label: '甲',
        icon: 'home',
        page: { kind: 'live', route: 'Dashboard' },
      },
      {
        kind: 'leaf',
        key: 'dup',
        label: '乙',
        icon: 'home',
        page: { kind: 'live', route: 'StockList' },
      },
    ];
    assert.throws(() => assertNavRegistry(broken), /导航 key 重复/);
  });

  it('路由漏挂断言失败', () => {
    const broken: NavEntry[] = [
      {
        kind: 'leaf',
        key: 'dashboard',
        label: '首页',
        icon: 'home',
        page: { kind: 'live', route: 'Dashboard' },
      },
    ];
    assert.throws(() => assertNavRegistry(broken), /路由未挂载到导航/);
  });

  it('路由重复挂载断言失败', () => {
    const broken: NavEntry[] = [
      {
        kind: 'leaf',
        key: 'dashboard',
        label: '首页',
        icon: 'home',
        page: { kind: 'live', route: 'Dashboard' },
      },
      {
        kind: 'leaf',
        key: 'dup-route',
        label: '重复',
        icon: 'home',
        page: { kind: 'live', route: 'Dashboard' },
      },
    ];
    assert.throws(() => assertNavRegistry(broken), /路由重复挂载/);
  });
});
