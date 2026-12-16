import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertNavRegistry, NAV_ENTRIES } from './nav-registry';
import type { NavEntry } from './nav-types';
import { ROUTE_DEFS } from './route-defs';

describe('NAV_ENTRIES', () => {
  it('断言通过（key 全局唯一 / 路由恰好各挂一次 / 结构非空）', () => {
    assert.doesNotThrow(() => assertNavRegistry());
  });

  it('三种入口形态：direct 直达、leaf 单页、group 多分区', () => {
    for (const entry of NAV_ENTRIES) {
      if (entry.kind === 'direct') {
        assert.equal('page' in entry, false);
        assert.equal('sections' in entry, false);
        assert.equal(Object.hasOwn(ROUTE_DEFS, entry.route), true);
      } else if (entry.kind === 'leaf') {
        assert.equal('sections' in entry, false);
        assert.equal('route' in entry, false);
        assert.equal(entry.page.kind === 'live' || entry.page.kind === 'reserved', true);
      } else {
        assert.equal('page' in entry, false);
        assert.equal('route' in entry, false);
        assert.ok(entry.sections.length > 0);
        for (const section of entry.sections) {
          assert.ok(section.pages.length > 0);
        }
      }
    }
    const home = NAV_ENTRIES.find((entry) => entry.key === 'home');
    assert.equal(home?.kind, 'direct');
    assert.equal(home?.route, 'Home');
  });

  it('所有 ROUTE_DEFS 路由恰好出现在一个入口或页面中', () => {
    const seen = new Set<string>();
    const add = (routeKey: string) => {
      assert.equal(seen.has(routeKey), false);
      seen.add(routeKey);
    };
    const visit = (entry: NavEntry) => {
      if (entry.kind === 'direct') {
        add(entry.route);
        return;
      }
      if (entry.kind === 'leaf') {
        if (entry.page.kind === 'live') add(entry.page.route);
        return;
      }
      for (const section of entry.sections) {
        for (const page of section.pages) {
          if (page.kind === 'live') add(page.route);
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
        page: { kind: 'live', route: 'Home' },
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
        kind: 'direct',
        key: 'home',
        label: '首页',
        icon: 'home',
        route: 'Home',
      },
    ];
    assert.throws(() => assertNavRegistry(broken), /路由未挂载到导航/);
  });

  it('路由重复挂载断言失败（direct 与页面共用路由也算重复）', () => {
    const broken: NavEntry[] = [
      {
        kind: 'direct',
        key: 'home',
        label: '首页',
        icon: 'home',
        route: 'Home',
      },
      {
        kind: 'leaf',
        key: 'dup-route',
        label: '重复',
        icon: 'home',
        page: { kind: 'live', route: 'Home' },
      },
    ];
    assert.throws(() => assertNavRegistry(broken), /路由重复挂载/);
  });
});
