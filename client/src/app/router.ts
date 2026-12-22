import {
  createRouter,
  createWebHistory,
  type NavigationGuardReturn,
} from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import { confirmTabDiscard, sweepDiscardDialog } from '@/composables/tabbar/tab-discard-confirm';
import { useAuthStore } from '@/stores/auth';
import { tabReplacementTargetOf } from '@/stores/tabbar/plan';
import { useTabbarStore } from '@/stores/tabbar';
import { LOGIN_PATH, LOGIN_ROUTE_NAME, LOGIN_TITLE } from './login-route';
import { assertNavRegistry } from './nav/registry';
import {
  decideAuthAfterProbe,
  decideAuthNavigation,
  type AuthGuardDecision,
  type AuthGuardSnapshot,
} from './route-guards';
import { APP_ROUTES, HOME_ROUTE_KEY } from './route-manifest';
import { buildRouterRoutes } from './route-records';
import { assertRoutes } from './route-validation';

const TITLE_SUFFIX = '管家进销存';

assertRoutes(APP_ROUTES, {
  reservedRoutes: [{ name: LOGIN_ROUTE_NAME, path: LOGIN_PATH }],
  homeRouteName: HOME_ROUTE_KEY,
});
assertNavRegistry();

export const router = createRouter({
  history: createWebHistory(),
  routes: buildRouterRoutes({
    layoutComponent: AppLayout,
    login: {
      name: LOGIN_ROUTE_NAME,
      path: LOGIN_PATH,
      title: LOGIN_TITLE,
      component: () => import('@/pages/login/Login.vue'),
    },
  }),
});

function authSnapshotOf(auth: ReturnType<typeof useAuthStore>): AuthGuardSnapshot {
  return {
    token: auth.token,
    sessionState: auth.sessionState,
    loggingOut: auth.loggingOut,
  };
}

function resolveAuthDecision(decision: AuthGuardDecision): NavigationGuardReturn {
  switch (decision.kind) {
    case 'allow':
    case 'probe-session':
      return true;
    case 'login':
      return { name: LOGIN_ROUTE_NAME, query: { redirect: decision.redirect } };
    case 'home':
      return { name: HOME_ROUTE_KEY };
    case 'path':
      return decision.path;
  }
}

router.beforeEach(async (to) => {
  sweepDiscardDialog();

  const auth = useAuthStore();
  const input = {
    isLogin: to.name === LOGIN_ROUTE_NAME,
    fullPath: to.fullPath,
    redirect: to.query.redirect,
  };

  const initial = decideAuthNavigation(authSnapshotOf(auth), input);
  if (initial.kind === 'probe-session') {
    let probeFailed = false;
    try {
      await auth.ensureSession();
    } catch {
      probeFailed = true;
    }
    const decision = decideAuthAfterProbe(authSnapshotOf(auth), input, probeFailed);
    const resolved = resolveAuthDecision(decision);
    if (resolved !== true) return resolved;
  } else {
    const resolved = resolveAuthDecision(initial);
    if (resolved !== true) return resolved;
  }

  const target = tabReplacementTargetOf(to, useTabbarStore().tabs);
  if (!target) return true;
  return await confirmTabDiscard([target]);
});

router.afterEach((to, _from, failure) => {
  if (failure) return;
  document.title = to.meta.title ? `${to.meta.title} · ${TITLE_SUFFIX}` : TITLE_SUFFIX;
  useTabbarStore().openTab(to);
});
