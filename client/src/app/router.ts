import type { Component } from 'vue';
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import Placeholder from '@/pages/Placeholder.vue';
import { ROUTE_DEFS, type RouteKey } from './route-defs';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    activeNav?: RouteKey;
    cacheName?: string;
    tabKey?: string;
    hideTab?: boolean;
  }
}

const pageComponents: Partial<Record<RouteKey, Component>> = {};

const navChildren: RouteRecordRaw[] = (Object.keys(ROUTE_DEFS) as RouteKey[]).map((key) => ({
  path: ROUTE_DEFS[key].path,
  name: key,
  component: pageComponents[key] ?? Placeholder,
  meta: { title: ROUTE_DEFS[key].title },
}));

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: AppLayout,
      children: [{ path: '', redirect: { name: 'Dashboard' } }, ...navChildren],
    },
    ...(import.meta.env.DEV
      ? [{ path: '/style/button', name: 'StyleButton', component: () => import('@/pages/style/button.vue') } satisfies RouteRecordRaw]
      : []),
    { path: '/:pathMatch(.*)*', redirect: { name: 'Dashboard' } },
  ],
});

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · 管家进销存` : '管家进销存';
});
