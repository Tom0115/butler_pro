import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_ENTRIES, assertNavRegistry } from './nav-registry';
import type { NavEntry } from './nav-types';
import { validateNavRegistry, type NavProblemCode } from './nav-validation';
import { ROUTE_DEFS } from './route-defs';

const codes = (entries: readonly NavEntry[], routeDefs?: Parameters<typeof validateNavRegistry>[1]): NavProblemCode[] =>
  validateNavRegistry(entries, routeDefs).map((problem) => problem.code);

describe('NAV_ENTRIES', () => {
  it('断言通过（key 全局唯一 / 路由恰好各挂一次 / 结构非空 / route-defs 合法）', () => {
    assert.doesNotThrow(() => assertNavRegistry());
    assert.deepEqual(codes(NAV_ENTRIES), []);
  });

  it('三种入口形态：direct 直达、leaf 单页、group 多分区，页面均为在线路由', () => {
    for (const entry of NAV_ENTRIES) {
      if (entry.kind === 'direct') {
        assert.equal('page' in entry, false);
        assert.equal('sections' in entry, false);
        assert.equal(Object.hasOwn(ROUTE_DEFS, entry.route), true);
      } else if (entry.kind === 'leaf') {
        assert.equal('sections' in entry, false);
        assert.equal('route' in entry, false);
        assert.equal(Object.hasOwn(ROUTE_DEFS, entry.page.route), true);
      } else {
        assert.equal('page' in entry, false);
        assert.equal('route' in entry, false);
        assert.ok(entry.sections.length > 0);
        for (const section of entry.sections) {
          assert.ok(section.pages.length > 0);
          for (const page of section.pages) {
            assert.equal(Object.hasOwn(ROUTE_DEFS, page.route), true);
          }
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
    for (const entry of NAV_ENTRIES) {
      if (entry.kind === 'direct') add(entry.route);
      else if (entry.kind === 'leaf') add(entry.page.route);
      else {
        for (const section of entry.sections) {
          for (const page of section.pages) add(page.route);
        }
      }
    }
    assert.deepEqual([...seen].sort(), Object.keys(ROUTE_DEFS).sort());
  });

  it('重复 key 命中 duplicate-key', () => {
    const broken: NavEntry[] = [
      { kind: 'leaf', key: 'dup', label: '甲', icon: 'home', page: { route: 'Home' } },
      { kind: 'leaf', key: 'dup', label: '乙', icon: 'home', page: { route: 'StockList' } },
    ];
    assert.ok(codes(broken).includes('duplicate-key'));
  });

  it('路由漏挂命中 missing-route', () => {
    const broken: NavEntry[] = [
      { kind: 'direct', key: 'home', label: '首页', icon: 'home', route: 'Home' },
    ];
    assert.ok(codes(broken).includes('missing-route'));
  });

  it('路由重复挂载命中 duplicate-route（direct 与页面共用路由也算重复）', () => {
    const broken: NavEntry[] = [
      { kind: 'direct', key: 'home', label: '首页', icon: 'home', route: 'Home' },
      { kind: 'leaf', key: 'dup-route', label: '重复', icon: 'home', page: { route: 'Home' } },
    ];
    assert.ok(codes(broken).includes('duplicate-route'));
  });

  it('未知 route / quickAdd / badge token 命中对应 code', () => {
    const broken = [
      {
        kind: 'leaf',
        key: 'bad',
        label: '坏项',
        icon: 'home',
        page: { route: 'NoSuchRoute', quickAdd: 'no-such-action', badge: 'no-such-badge' },
      },
    ] as unknown as NavEntry[];
    const result = codes(broken);
    assert.ok(result.includes('unknown-route'));
    assert.ok(result.includes('unknown-quick-add'));
    assert.ok(result.includes('unknown-badge'));
  });

  it('route-defs 空标题 / 空路径 / 重复路径命中对应 code', () => {
    const entries: NavEntry[] = [
      { kind: 'direct', key: 'a', label: 'A', icon: 'home', route: 'Home' },
    ];
    const routeDefs = {
      Home: { path: '/dup', title: '' },
      Other: { path: '/dup', title: '其他' },
      Blank: { path: '', title: '空白' },
    };
    const result = codes(entries, routeDefs);
    assert.ok(result.includes('empty-route-title'));
    assert.ok(result.includes('duplicate-route-path'));
    assert.ok(result.includes('empty-route-path'));
  });
});
