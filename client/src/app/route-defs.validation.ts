import { NON_NAV_ROUTE_DEFS } from './route-defs.non-nav';
import { ROUTE_DEFS } from './route-defs';

export type RouteDefTable = Readonly<Record<string, { readonly path: string; readonly title: string }>>;

export type NonNavRouteDefTable = Readonly<
  Record<string, { readonly path: string; readonly title: string; readonly tabKey?: string }>
>;

export interface RouteTables {
  readonly nav: RouteDefTable;
  readonly nonNav: NonNavRouteDefTable;
}

export type RouteDefProblemCode =
  | 'empty-route-title'
  | 'empty-route-path'
  | 'duplicate-route-path'
  | 'non-nav-empty-path'
  | 'non-nav-empty-title'
  | 'non-nav-duplicate-path'
  | 'non-nav-duplicate-tabkey'
  | 'cross-table-path-conflict'
  | 'name-collision'
  | 'tabkey-collision';

export interface RouteDefProblem {
  code: RouteDefProblemCode;
  message: string;
}

const DEFAULT_ROUTE_TABLES: RouteTables = { nav: ROUTE_DEFS, nonNav: NON_NAV_ROUTE_DEFS };

export function validateRouteDefs(routeDefs: RouteDefTable = ROUTE_DEFS): RouteDefProblem[] {
  const problems: RouteDefProblem[] = [];
  const paths = new Map<string, string>();

  for (const [routeKey, def] of Object.entries(routeDefs)) {
    if (!def.title) {
      problems.push({ code: 'empty-route-title', message: `路由标题为空: ${routeKey}` });
    }
    if (!def.path) {
      problems.push({ code: 'empty-route-path', message: `路由路径为空: ${routeKey}` });
    } else if (paths.has(def.path)) {
      problems.push({
        code: 'duplicate-route-path',
        message: `路由路径重复: ${def.path}（${paths.get(def.path)} / ${routeKey}）`,
      });
    } else {
      paths.set(def.path, routeKey);
    }
  }

  return problems;
}

export function validateRouteTables(tables: RouteTables = DEFAULT_ROUTE_TABLES): RouteDefProblem[] {
  const problems = validateRouteDefs(tables.nav);
  const navPaths = new Map<string, string>();

  for (const [routeKey, def] of Object.entries(tables.nav)) {
    if (def.path) navPaths.set(def.path, routeKey);
  }

  const nonNavPaths = new Map<string, string>();
  const nonNavTabKeys = new Map<string, string>();

  for (const [routeKey, def] of Object.entries(tables.nonNav)) {
    if (!def.path) {
      problems.push({ code: 'non-nav-empty-path', message: `非导航路由路径为空: ${routeKey}` });
    }
    if (!def.title) {
      problems.push({ code: 'non-nav-empty-title', message: `非导航路由标题为空: ${routeKey}` });
    }
    if (def.path) {
      const firstPathOwner = nonNavPaths.get(def.path);
      if (firstPathOwner) {
        problems.push({
          code: 'non-nav-duplicate-path',
          message: `非导航路由路径重复: ${def.path}（${firstPathOwner} / ${routeKey}）`,
        });
      } else {
        nonNavPaths.set(def.path, routeKey);
      }
    }
    if (def.tabKey) {
      const firstTabKeyOwner = nonNavTabKeys.get(def.tabKey);
      if (firstTabKeyOwner) {
        problems.push({
          code: 'non-nav-duplicate-tabkey',
          message: `非导航路由页签键重复: ${def.tabKey}（${firstTabKeyOwner} / ${routeKey}）`,
        });
      } else {
        nonNavTabKeys.set(def.tabKey, routeKey);
      }
    }
    if (Object.hasOwn(tables.nav, routeKey)) {
      problems.push({ code: 'name-collision', message: `路由名冲突: ${routeKey}` });
    }
    if (def.path && navPaths.has(def.path)) {
      problems.push({
        code: 'cross-table-path-conflict',
        message: `路由路径冲突: ${def.path}（${navPaths.get(def.path)} / ${routeKey}）`,
      });
    }
    if (def.tabKey && Object.hasOwn(tables.nav, def.tabKey)) {
      problems.push({ code: 'tabkey-collision', message: `页签键冲突: ${def.tabKey}（${routeKey}）` });
    }
  }

  return problems;
}

export function assertRouteDefs(routeDefs: RouteDefTable = ROUTE_DEFS): void {
  const problems = validateRouteDefs(routeDefs);
  if (problems.length) {
    throw new Error(
      `[route-defs] 断言失败：\n${problems.map((problem) => `  - ${problem.code}: ${problem.message}`).join('\n')}`,
    );
  }
}

export function assertRouteTables(tables: RouteTables = DEFAULT_ROUTE_TABLES): void {
  const problems = validateRouteTables(tables);
  if (problems.length) {
    throw new Error(
      `[route-defs] 断言失败：\n${problems.map((problem) => `  - ${problem.code}: ${problem.message}`).join('\n')}`,
    );
  }
}
