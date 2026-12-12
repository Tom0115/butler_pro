import { createRouter, createWebHistory } from 'vue-router';
import Placeholder from '@/pages/Placeholder.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'Placeholder',
      component: Placeholder,
    },
    {
      path: '/dev/theme',
      name: 'ThemeMatrix',
      component: () => import('@/pages/ThemeMatrix.vue'),
    },
  ],
});
