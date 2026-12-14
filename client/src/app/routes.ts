import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import { ROUTES, type RouteKey } from './route-keys.ts';

function layoutChildren(): RouteRecordRaw[] {
  return (Object.keys(ROUTES) as RouteKey[]).map((key) => ({
    path: ROUTES[key].path,
    name: key,
    component: () => import('@/pages/placeholder-page.vue'),
    meta: { title: ROUTES[key].title },
  }));
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: AppLayout,
      children: [{ path: '', redirect: { name: 'Dashboard' } }, ...layoutChildren()],
    },
    {
      path: '/style/button',
      name: 'StyleButton',
      component: () => import('@/pages/style/button.vue'),
    },
  ],
});
