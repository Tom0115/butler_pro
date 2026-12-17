import { ROUTE_DEFS } from './route-defs';

export type RouteDefTable = Readonly<Record<string, { readonly path: string; readonly title: string }>>;

export type RouteDefProblemCode = 'empty-route-title' | 'empty-route-path' | 'duplicate-route-path';

export interface RouteDefProblem {
  code: RouteDefProblemCode;
  message: string;
}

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

export function assertRouteDefs(routeDefs: RouteDefTable = ROUTE_DEFS): void {
  const problems = validateRouteDefs(routeDefs);
  if (problems.length) {
    throw new Error(
      `[route-defs] 断言失败：\n${problems.map((problem) => `  - ${problem.code}: ${problem.message}`).join('\n')}`,
    );
  }
}
