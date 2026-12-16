import { isNavActionId } from './nav-actions';
import { isNavBadgeToken, type NavEntry, type NavPage, type NavSection } from './nav-types';
import { ROUTE_DEFS } from './route-defs';

export type NavProblemCode =
  | 'duplicate-key'
  | 'unknown-route'
  | 'duplicate-route'
  | 'missing-route'
  | 'empty-entry-label'
  | 'empty-section-title'
  | 'empty-section-pages'
  | 'empty-group-sections'
  | 'unknown-quick-add'
  | 'unknown-badge'
  | 'empty-route-title'
  | 'empty-route-path'
  | 'duplicate-route-path';

export interface NavProblem {
  code: NavProblemCode;
  message: string;
}

export type RouteDefTable = Readonly<Record<string, { readonly path: string; readonly title: string }>>;

function assertNever(value: never): never {
  throw new Error(`[nav-validation] 未处理入口类型: ${String(value)}`);
}

export function validateNavRegistry(
  entries: readonly NavEntry[],
  routeDefs: RouteDefTable = ROUTE_DEFS,
): NavProblem[] {
  const problems: NavProblem[] = [];
  const add = (code: NavProblemCode, message: string) => problems.push({ code, message });
  const keys = new Set<string>();
  const liveRoutes = new Set<string>();
  const paths = new Map<string, string>();

  for (const [routeKey, def] of Object.entries(routeDefs)) {
    if (!def.title) add('empty-route-title', `路由标题为空: ${routeKey}`);
    if (!def.path) add('empty-route-path', `路由路径为空: ${routeKey}`);
    else if (paths.has(def.path)) add('duplicate-route-path', `路由路径重复: ${def.path}（${paths.get(def.path)} / ${routeKey}）`);
    else paths.set(def.path, routeKey);
  }

  const claim = (key: string, where: string) => {
    if (keys.has(key)) add('duplicate-key', `导航 key 重复: ${key}（${where}）`);
    keys.add(key);
  };

  const claimRoute = (route: string, where: string) => {
    claim(route, where);
    if (!Object.hasOwn(routeDefs, route)) {
      add('unknown-route', `未知路由: ${String(route)}（${where}）`);
    } else if (liveRoutes.has(route)) {
      add('duplicate-route', `路由重复挂载: ${route}（${where}）`);
    }
    liveRoutes.add(route);
  };

  const visitPage = (page: NavPage, where: string) => {
    claimRoute(page.route, where);
    if (page.quickAdd !== undefined && !isNavActionId(page.quickAdd)) {
      add('unknown-quick-add', `未知快捷操作: ${String(page.quickAdd)}（${where}）`);
    }
    if (page.badge !== undefined && !isNavBadgeToken(page.badge)) {
      add('unknown-badge', `未知徽标 token: ${String(page.badge)}（${where}）`);
    }
  };

  const visitSection = (section: NavSection, entryKey: string) => {
    claim(section.key, `分区·${entryKey}`);
    if (!section.title) add('empty-section-title', `分区标题为空: ${section.key}（${entryKey}）`);
    if (section.pages.length === 0) add('empty-section-pages', `分区页面为空: ${section.key}（${entryKey}）`);
    for (const page of section.pages) visitPage(page, `分区·${section.key}`);
  };

  const visitEntry = (entry: NavEntry) => {
    claim(entry.key, `入口·${entry.label}`);
    if (!entry.label) add('empty-entry-label', `入口 label 为空: ${entry.key}`);
    switch (entry.kind) {
      case 'direct':
        claimRoute(entry.route, `直达入口·${entry.key}`);
        break;
      case 'leaf':
        visitPage(entry.page, `入口·${entry.key}`);
        break;
      case 'group':
        if (entry.sections.length === 0) add('empty-group-sections', `入口分区为空: ${entry.key}`);
        for (const section of entry.sections) visitSection(section, entry.key);
        break;
      default:
        assertNever(entry);
    }
  };

  for (const entry of entries) visitEntry(entry);

  for (const routeKey of Object.keys(routeDefs)) {
    if (!liveRoutes.has(routeKey)) add('missing-route', `路由未挂载到导航: ${routeKey}`);
  }

  return problems;
}
