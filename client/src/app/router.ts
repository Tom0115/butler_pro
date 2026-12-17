import type { Component } from 'vue';
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import Placeholder from '@/pages/Placeholder.vue';
import Brand from '@/pages/product/Brand.vue';
import BrandEdit from '@/pages/product/BrandEdit.vue';
import { confirmTabDiscard, sweepDiscardDialog } from '@/composables/tabbar/tab-discard-confirm';
import { tabReplacementTargetOf } from '@/stores/tabbar/plan';
import { useTabbarStore } from '@/stores/tabbar';
import { NON_NAV_ROUTE_DEFS } from './route-defs.non-nav';
import { HOME_ROUTE_KEY, ROUTE_DEFS, type RouteKey } from './route-defs';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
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
          path: NON_NAV_ROUTE_DEFS.ProductBrandEdit.path,
          name: 'ProductBrandEdit',
          component: BrandEdit,
          meta: {
            title: NON_NAV_ROUTE_DEFS.ProductBrandEdit.title,
            tabKey: NON_NAV_ROUTE_DEFS.ProductBrandEdit.tabKey,
          },
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: HOME_ROUTE_KEY } },
  ],
});

router.beforeEach(() => {
  sweepDiscardDialog();
  return true;
});

router.beforeEach(async (to) => {
  const target = tabReplacementTargetOf(to, useTabbarStore().tabs);
  if (!target) return true;
  return await confirmTabDiscard([target]);
});

router.afterEach((to, _from, failure) => {
  if (failure) return;
  document.title = to.meta.title ? `${to.meta.title} · 管家进销存` : '管家进销存';
  useTabbarStore().openTab(to);
});
