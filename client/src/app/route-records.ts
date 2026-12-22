import type { RouteComponent, RouteMeta, RouteRecordRaw } from 'vue-router';
import {
  APP_ROUTES,
  HOME_ROUTE_KEY,
  type AppRouteDef,
  type PageLoader,
} from './route-manifest';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    cacheName?: string;
    tabKey?: string;
    hideTab?: boolean;
    affix?: boolean;
  }
}

export interface LoginRouteRecordInput {
  readonly name: string;
  readonly path: string;
  readonly title: string;
  readonly component: PageLoader;
}

export interface RouterRecordsOptions {
  readonly layoutComponent: RouteComponent;
  readonly login: LoginRouteRecordInput;
}

export function buildRouteMeta(def: AppRouteDef): RouteMeta {
  const meta: RouteMeta = { title: def.title };
  if (def.cacheName !== undefined) meta.cacheName = def.cacheName;
  if (def.tabKey !== undefined) meta.tabKey = def.tabKey;
  if (def.kind === 'nav' && def.affix === true) meta.affix = true;
  if (def.kind === 'hidden' && def.hideTab === true) meta.hideTab = true;
  return meta;
}

function toRouteRecord(routeName: string, def: AppRouteDef): RouteRecordRaw {
  return {
    path: def.path,
    name: routeName,
    component: def.component,
    meta: buildRouteMeta(def),
  };
}

export function buildRouterRoutes(options: RouterRecordsOptions): RouteRecordRaw[] {
  const children: RouteRecordRaw[] = [
    { path: '', redirect: { name: HOME_ROUTE_KEY } },
    ...(Object.entries(APP_ROUTES) as [string, AppRouteDef][]).map(([routeName, def]) =>
      toRouteRecord(routeName, def),
    ),
  ];

  return [
    {
      path: options.login.path,
      name: options.login.name,
      component: options.login.component,
      meta: { title: options.login.title, hideTab: true },
    },
    {
      path: '/',
      component: options.layoutComponent,
      children,
    },
    { path: '/:pathMatch(.*)*', redirect: { name: HOME_ROUTE_KEY } },
  ];
}
