import { createRouter, createWebHistory } from 'vue-router';
import Placeholder from '@/pages/Placeholder.vue';
import ThemeMatrix from '@/pages/ThemeMatrix.vue';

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
      component: ThemeMatrix,
    },
  ],
});
