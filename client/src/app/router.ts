import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import Placeholder from '@/pages/Placeholder.vue';
import { ROUTE_DEFS, type RouteKey } from './route-defs';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    activeNav?: RouteKey;
  }
}

const navChildren: RouteRecordRaw[] = (Object.keys(ROUTE_DEFS) as RouteKey[]).map((key) => ({
  path: ROUTE_DEFS[key].path,
  name: key,
  component: Placeholder,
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
    {
      path: '/style/button',
      name: 'StyleButton',
      component: () => import('@/pages/style/button.vue'),
    },
  ],
});
