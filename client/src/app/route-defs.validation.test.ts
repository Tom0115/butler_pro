import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROUTE_DEFS } from './route-defs';
import { NON_NAV_ROUTE_DEFS } from './route-defs.non-nav';
import {
  assertRouteDefs,
  assertRouteTables,
  validateRouteDefs,
  validateRouteTables,
  type RouteDefProblemCode,
  type RouteDefTable,
} from './route-defs.validation';

const codes = (routeDefs: RouteDefTable): RouteDefProblemCode[] =>
  validateRouteDefs(routeDefs).map((problem) => problem.code);

const tableCodes = (tables: Parameters<typeof validateRouteTables>[0]): RouteDefProblemCode[] =>
  validateRouteTables(tables).map((problem) => problem.code);

describe('route-defs', () => {
  it('断言通过（标题非空 / 路径非空且不重复）', () => {
    assert.doesNotThrow(() => assertRouteDefs());
    assert.deepEqual(codes(ROUTE_DEFS), []);
  });

  it('空标题 / 空路径 / 重复路径命中对应 code', () => {
    const routeDefs = {
      Home: { path: '/dup', title: '' },
      Other: { path: '/dup', title: '其他' },
      Blank: { path: '', title: '空白' },
    };
    const result = codes(routeDefs);
    assert.ok(result.includes('empty-route-title'));
    assert.ok(result.includes('duplicate-route-path'));
    assert.ok(result.includes('empty-route-path'));
  });

  it('断言失败时抛错并列出问题', () => {
    const routeDefs = { Home: { path: '/dup', title: '' } };
    assert.throws(() => assertRouteDefs(routeDefs), /empty-route-title/);
  });
});

describe('route-tables', () => {
  it('导航表与非导航表联合断言通过', () => {
    assert.doesNotThrow(() => assertRouteTables());
    assert.deepEqual(
      tableCodes({ nav: ROUTE_DEFS, nonNav: NON_NAV_ROUTE_DEFS }),
      [],
    );
  });

  it('非导航路由空路径 / 空标题命中对应 code', () => {
    const result = tableCodes({
      nav: ROUTE_DEFS,
      nonNav: {
        BlankPath: { path: '', title: '空白路径' },
        BlankTitle: { path: '/blank-title', title: '' },
      },
    });
    assert.ok(result.includes('non-nav-empty-path'));
    assert.ok(result.includes('non-nav-empty-title'));
  });

  it('跨表路径冲突 / 路由名冲突 / 页签键冲突命中对应 code', () => {
    const result = tableCodes({
      nav: ROUTE_DEFS,
      nonNav: {
        Home: { path: '/other', title: '撞名' },
        Conflict: { path: '/home', title: '撞路径', tabKey: 'StockList' },
      },
    });
    assert.ok(result.includes('name-collision'));
    assert.ok(result.includes('cross-table-path-conflict'));
    assert.ok(result.includes('tabkey-collision'));
  });

  it('非导航表内路径 / 页签键重复命中对应 code', () => {
    const result = tableCodes({
      nav: ROUTE_DEFS,
      nonNav: {
        EditA: { path: '/edit', title: '编辑甲', tabKey: 'EditTab' },
        EditB: { path: '/edit', title: '编辑乙', tabKey: 'EditTab' },
      },
    });
    assert.ok(result.includes('non-nav-duplicate-path'));
    assert.ok(result.includes('non-nav-duplicate-tabkey'));
  });

  it('联合断言失败时抛错并列出问题', () => {
    assert.throws(
      () =>
        assertRouteTables({
          nav: { Home: { path: '/home', title: '首页' } },
          nonNav: { Edit: { path: '', title: '编辑' } },
        }),
      /non-nav-empty-path/,
    );
  });
});
