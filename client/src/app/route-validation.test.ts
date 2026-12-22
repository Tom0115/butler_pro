import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOGIN_PATH, LOGIN_ROUTE_NAME } from './login-route';
import { APP_ROUTES, HOME_ROUTE_KEY } from './route-manifest';
import {
  assertRoutes,
  validateRoutes,
  type RouteValidationOptions,
  type RouteProblemCode,
  type RouteTable,
} from './route-validation';

const loader = () => Promise.resolve({ default: {} });

const reservedLogin = [{ name: LOGIN_ROUTE_NAME, path: LOGIN_PATH }];

const codes = (routes: RouteTable, options: RouteValidationOptions = {}): RouteProblemCode[] =>
  validateRoutes(routes, options).map((problem) => problem.code);

describe('route-validation', () => {
  it('生产路由清单通过联合断言', () => {
    assert.doesNotThrow(() =>
      assertRoutes(APP_ROUTES, {
        reservedRoutes: reservedLogin,
        homeRouteName: HOME_ROUTE_KEY,
      }),
    );
    assert.deepEqual(
      codes(APP_ROUTES, { reservedRoutes: reservedLogin, homeRouteName: HOME_ROUTE_KEY }),
      [],
    );
  });

  it('空标题 / 非法路径 / 重复路径 / 缺失组件 / 非法类型命中对应 code', () => {
    const result = codes({
      Home: { kind: 'nav', path: '/dup', title: '', component: loader, affix: true },
      Other: { kind: 'nav', path: '/dup', title: '其他', component: loader },
      Blank: { kind: 'nav', path: '', title: '空白', component: loader },
      NoLoader: { kind: 'nav', path: '/no-loader', title: '无组件' },
      BadKind: { kind: 'other', path: '/bad-kind', title: '坏类型', component: loader },
    });
    assert.ok(result.includes('empty-route-title'));
    assert.ok(result.includes('invalid-route-path'));
    assert.ok(result.includes('duplicate-route-path'));
    assert.ok(result.includes('invalid-route-component'));
    assert.ok(result.includes('invalid-route-kind'));
  });

  it('标题与页签键拒绝只含空白或首尾空白', () => {
    const result = codes({
      Home: { kind: 'nav', path: '/home', title: ' 首页 ', component: loader, affix: true },
      Other: { kind: 'nav', path: '/other', title: '   ', component: loader },
      Edit: { kind: 'hidden', path: '/edit', title: '编辑', component: loader, tabKey: ' Edit ' },
    });
    assert.equal(result.filter((code) => code === 'empty-route-title').length, 2);
    assert.ok(result.includes('invalid-route-tabkey'));
  });

  it('路径必须为规范站内路径', () => {
    const result = codes({
      Relative: { kind: 'nav', path: 'home', title: '相对', component: loader },
      Trailing: { kind: 'nav', path: '/trailing/', title: '尾斜杠', component: loader },
      Query: { kind: 'nav', path: '/query?a=1', title: '查询串', component: loader },
      Hash: { kind: 'nav', path: '/hash#x', title: '哈希', component: loader },
      Space: { kind: 'nav', path: '/with space', title: '空格', component: loader },
      Root: { kind: 'nav', path: '/', title: '根路径', component: loader },
    });
    assert.equal(result.filter((code) => code === 'invalid-route-path').length, 6);
  });

  it('页签键重复 / 与其他路由名冲突 / 与保留路由名冲突 / 与隐藏页签冲突', () => {
    const result = codes(
      {
        Home: { kind: 'nav', path: '/home', title: '首页', component: loader, affix: true },
        EditA: { kind: 'hidden', path: '/edit-a', title: '编辑甲', component: loader, tabKey: 'Home' },
        EditB: { kind: 'hidden', path: '/edit-b', title: '编辑乙', component: loader, tabKey: 'Shared' },
        EditC: { kind: 'hidden', path: '/edit-c', title: '编辑丙', component: loader, tabKey: 'Shared' },
        EditD: {
          kind: 'hidden',
          path: '/edit-d',
          title: '编辑丁',
          component: loader,
          tabKey: 'Login',
          hideTab: true,
        },
      },
      { reservedRoutes: reservedLogin },
    );
    assert.ok(result.includes('tabkey-collides-with-route-name'));
    assert.ok(result.includes('duplicate-route-tabkey'));
    assert.ok(result.includes('tabkey-collides-with-reserved-name'));
    assert.ok(result.includes('conflicting-tabkey-and-hide-tab'));
  });

  it('页签键允许与自身路由名相同', () => {
    const result = codes({
      Home: { kind: 'nav', path: '/home', title: '首页', component: loader, affix: true },
      ProductBrandEdit: {
        kind: 'hidden',
        path: '/product/brand/edit',
        title: '品牌编辑',
        component: loader,
        tabKey: 'ProductBrandEdit',
      },
    });
    assert.deepEqual(result, []);
  });

  it('隐藏路由不可固定页签，导航路由不可隐藏页签', () => {
    const result = codes({
      Home: { kind: 'nav', path: '/home', title: '首页', component: loader, affix: true, hideTab: true },
      Edit: {
        kind: 'hidden',
        path: '/edit',
        title: '编辑',
        component: loader,
        affix: true,
        hideTab: 'yes',
        cacheName: '',
      },
    });
    assert.ok(result.includes('affix-on-hidden-route'));
    assert.ok(result.includes('hide-tab-on-nav-route'));
    assert.ok(result.includes('invalid-route-hide-tab'));
    assert.ok(result.includes('invalid-route-cache-name'));
  });

  it('保留路由名与保留路径不可被占用', () => {
    const result = codes(
      {
        Login: { kind: 'hidden', path: '/login', title: '登录页', component: loader, hideTab: true },
      },
      { reservedRoutes: reservedLogin },
    );
    assert.ok(result.includes('reserved-route-name-conflict'));
    assert.ok(result.includes('reserved-route-path-conflict'));
  });

  it('首页路由必须存在、为导航路由且固定页签', () => {
    assert.deepEqual(codes({}, { homeRouteName: 'Home' }), ['missing-home-route']);
    assert.ok(
      codes(
        {
          Home: { kind: 'hidden', path: '/home', title: '首页', component: loader },
        },
        { homeRouteName: 'Home' },
      ).includes('home-route-not-nav'),
    );
    assert.ok(
      codes(
        {
          Home: { kind: 'nav', path: '/home', title: '首页', component: loader },
        },
        { homeRouteName: 'Home' },
      ).includes('home-route-not-affix'),
    );
  });

  it('非对象条目命中 invalid-route-entry', () => {
    assert.ok(codes({ Broken: null }).includes('invalid-route-entry'));
  });

  it('断言失败时抛错并列出问题', () => {
    assert.throws(() => assertRoutes({ Home: { kind: 'nav', path: '/dup', title: '' } }), /empty-route-title/);
  });
});
