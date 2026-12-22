import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import { confirmTabDiscard, sweepDiscardDialog } from '@/composables/tabbar/tab-discard-confirm';
import { useAuthStore } from '@/stores/auth';
import { tabReplacementTargetOf } from '@/stores/tabbar/plan';
import { useTabbarStore } from '@/stores/tabbar';
import { LOGIN_PATH, LOGIN_ROUTE_NAME, LOGIN_TITLE, sanitizeLoginRedirect } from './login-route';
import { NON_NAV_ROUTE_DEFS, type NonNavRouteKey } from './route-defs.non-nav';
import { HOME_ROUTE_KEY, ROUTE_DEFS, type RouteKey } from './route-defs';
import { pageModules, type PageLoader } from './page-modules';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    cacheName?: string;
    tabKey?: string;
    hideTab?: boolean;
    affix?: boolean;
  }
}

const TITLE_SUFFIX = '管家进销存';

const nonNavPageModules = {
  ProductBrandEdit: () => import('@/pages/product/BrandEdit.vue'),
  DevTableDemo: () => import('@/pages/dev/TableDemo.vue'),
} satisfies Record<NonNavRouteKey, PageLoader>;

const navChildren: RouteRecordRaw[] = (Object.keys(ROUTE_DEFS) as RouteKey[]).map((key) => {
  const def = ROUTE_DEFS[key];
  return {
    path: def.path,
    name: key,
    component: pageModules[key],
    meta: {
      title: def.title,
      affix: 'affix' in def && def.affix === true,
    },
  };
});

const nonNavChildren: RouteRecordRaw[] = (Object.keys(NON_NAV_ROUTE_DEFS) as NonNavRouteKey[]).map(
  (key) => {
    const def = NON_NAV_ROUTE_DEFS[key];
    return {
      path: def.path,
      name: key,
      component: nonNavPageModules[key],
      meta: {
        title: def.title,
        ...('tabKey' in def ? { tabKey: def.tabKey } : {}),
      },
    };
  },
);

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: LOGIN_PATH,
      name: LOGIN_ROUTE_NAME,
      component: () => import('@/pages/login/Login.vue'),
      meta: { title: LOGIN_TITLE, hideTab: true },
    },
    {
      path: '/',
      component: AppLayout,
      children: [
        { path: '', redirect: { name: HOME_ROUTE_KEY } },
        ...navChildren,
        ...nonNavChildren,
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
  const auth = useAuthStore();
  const isLogin = to.name === LOGIN_ROUTE_NAME;

  if (!auth.token) {
    if (isLogin) return true;
    return { name: LOGIN_ROUTE_NAME, query: { redirect: to.fullPath } };
  }

  if (auth.sessionState !== 'authenticated' && auth.sessionState !== 'anonymous') {
    try {
      await auth.ensureSession();
    } catch {
      return true;
    }
  }

  if (!auth.token || auth.sessionState === 'anonymous') {
    if (isLogin) return true;
    return { name: LOGIN_ROUTE_NAME, query: { redirect: to.fullPath } };
  }

  if (isLogin) {
    if (auth.loggingOut) return true;
    const target = sanitizeLoginRedirect(to.query.redirect);
    return target ?? { name: HOME_ROUTE_KEY };
  }

  return true;
});

router.beforeEach(async (to) => {
  const target = tabReplacementTargetOf(to, useTabbarStore().tabs);
  if (!target) return true;
  return await confirmTabDiscard([target]);
});

router.afterEach((to, _from, failure) => {
  if (failure) return;
  document.title = to.meta.title ? `${to.meta.title} · ${TITLE_SUFFIX}` : TITLE_SUFFIX;
  useTabbarStore().openTab(to);
});
