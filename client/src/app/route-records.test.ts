import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RouteComponent, RouteRecordRaw } from 'vue-router';
import { buildRouteMeta, buildRouterRoutes } from './route-records';
import { APP_ROUTES, HOME_ROUTE_KEY } from './route-manifest';

const loginLoader = () => Promise.resolve({ default: {} });
const layoutComponent = {} as RouteComponent;

describe('route-records', () => {
  it('meta 由路由条目单点生成，只携带实际声明的标记', () => {
    const homeMeta = buildRouteMeta(APP_ROUTES.Home);
    assert.equal(homeMeta.title, '首页');
    assert.equal(homeMeta.affix, true);
    assert.equal(Object.hasOwn(homeMeta, 'tabKey'), false);
    assert.equal(Object.hasOwn(homeMeta, 'hideTab'), false);

    const hiddenMeta = buildRouteMeta({
      kind: 'hidden',
      path: '/sample/edit',
      title: '示例编辑',
      component: loginLoader,
      tabKey: 'SampleEdit',
    });
    assert.equal(hiddenMeta.title, '示例编辑');
    assert.equal(hiddenMeta.tabKey, 'SampleEdit');
    assert.equal(Object.hasOwn(hiddenMeta, 'affix'), false);

    const demoMeta = buildRouteMeta(APP_ROUTES.DevTableDemo);
    assert.equal(demoMeta.title, '表格组件演示');
    assert.equal(demoMeta.hideTab, true);
    assert.equal(Object.hasOwn(demoMeta, 'tabKey'), false);
  });

  it('构建登录路由、布局子路由、根重定向与兜底重定向', () => {
    const routes = buildRouterRoutes({
      layoutComponent,
      login: {
        name: 'Login',
        path: '/login',
        title: '登录',
        component: loginLoader,
      },
    });

    assert.equal(routes.length, 3);
    assert.equal(routes[0]?.path, '/login');
    assert.equal(routes[0]?.name, 'Login');
    assert.equal(routes[0]?.meta?.title, '登录');
    assert.equal(routes[0]?.meta?.hideTab, true);

    const root = routes[1] as unknown as {
      path: string;
      component: unknown;
      children: RouteRecordRaw[];
    };
    assert.equal(root.path, '/');
    assert.equal(root.component, layoutComponent);
    assert.deepEqual(root.children[0], { path: '', redirect: { name: HOME_ROUTE_KEY } });
    assert.equal(root.children.length, Object.keys(APP_ROUTES).length + 1);

    const childRecords = root.children.slice(1);
    for (const [routeName, def] of Object.entries(APP_ROUTES)) {
      const record = childRecords.find((item) => item.name === routeName);
      assert.ok(record);
      assert.equal(record.path, def.path);
      assert.equal(record.component, def.component);
      assert.deepEqual(record.meta, buildRouteMeta(def));
    }

    assert.deepEqual(routes[2], {
      path: '/:pathMatch(.*)*',
      redirect: { name: HOME_ROUTE_KEY },
    });
  });
});
