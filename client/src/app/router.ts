import type { Component } from 'vue';
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import Placeholder from '@/pages/Placeholder.vue';
import Brand from '@/pages/product/Brand.vue';
import BrandEdit from '@/pages/product/BrandEdit.vue';
import { tabGuardKeyOf, tabGuardOf } from '@/composables/tab-guard';
import { useTabbarStore } from '@/stores/tabbar';
import { BRAND_EDIT_ROUTE, HOME_ROUTE_KEY, ROUTE_DEFS, type RouteKey } from './route-defs';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    activeNav?: RouteKey;
    cacheName?: string;
    tabKey?: string;
    hideTab?: boolean;
    affix?: boolean;
  }
}

const pageComponents: Partial<Record<RouteKey, Component>> = { ProductBrand: Brand };

const navChildren: RouteRecordRaw[] = (Object.keys(ROUTE_DEFS) as RouteKey[]).map((key) => ({
  path: ROUTE_DEFS[key].path,
  name: key,
  component: pageComponents[key] ?? Placeholder,
  meta: { title: ROUTE_DEFS[key].title, affix: key === HOME_ROUTE_KEY },
}));

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: AppLayout,
      children: [
        { path: '', redirect: { name: HOME_ROUTE_KEY } },
        ...navChildren,
        {
          path: BRAND_EDIT_ROUTE.path,
          name: BRAND_EDIT_ROUTE.name,
          component: BrandEdit,
          meta: {
            title: BRAND_EDIT_ROUTE.title,
            tabKey: BRAND_EDIT_ROUTE.tabKey,
            activeNav: BRAND_EDIT_ROUTE.activeNav,
          },
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: HOME_ROUTE_KEY } },
  ],
});

router.beforeEach(async (to, from) => {
  const tabbar = useTabbarStore();
  const stayingInTab = from.meta.tabKey != null ? from.meta.tabKey === to.meta.tabKey : from.fullPath === to.fullPath;
  if (!stayingInTab && tabbar.tabs.some((t) => t.fullPath === from.fullPath)) {
    const leaveCheck = tabGuardOf(tabGuardKeyOf(from.meta.tabKey, from.fullPath));
    if (leaveCheck && !(await leaveCheck())) return false;
  }
  const key = to.meta.tabKey;
  if (!key) return true;
  if (tabbar.tabs.some((t) => t.tabKey === key && t.fullPath === to.fullPath)) return true;
  const check = tabGuardOf(key);
  if (!check) return true;
  return await check();
});

router.afterEach((to, _from, failure) => {
  if (failure) return;
  document.title = to.meta.title ? `${to.meta.title} · 管家进销存` : '管家进销存';
  useTabbarStore().openTab(to);
});
