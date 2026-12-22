export type RouteTable = Readonly<Record<string, unknown>>;

export interface ReservedRouteRef {
  readonly name: string;
  readonly path: string;
}

export interface RouteValidationOptions {
  readonly reservedRoutes?: readonly ReservedRouteRef[];
  readonly homeRouteName?: string;
}

export type RouteProblemCode =
  | 'invalid-route-entry'
  | 'invalid-route-kind'
  | 'empty-route-title'
  | 'invalid-route-path'
  | 'duplicate-route-path'
  | 'invalid-route-component'
  | 'invalid-route-tabkey'
  | 'duplicate-route-tabkey'
  | 'conflicting-tabkey-and-hide-tab'
  | 'invalid-route-affix'
  | 'affix-on-hidden-route'
  | 'invalid-route-hide-tab'
  | 'hide-tab-on-nav-route'
  | 'invalid-route-cache-name'
  | 'reserved-route-name-conflict'
  | 'reserved-route-path-conflict'
  | 'tabkey-collides-with-route-name'
  | 'tabkey-collides-with-reserved-name'
  | 'missing-home-route'
  | 'home-route-not-nav'
  | 'home-route-not-affix';

export interface RouteProblem {
  readonly code: RouteProblemCode;
  readonly message: string;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function isCanonicalPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length <= 1) return false;
  if (value !== value.trim()) return false;
  if (!value.startsWith('/') || value.endsWith('/')) return false;
  if (value.includes('?') || value.includes('#') || value.includes('//')) return false;
  return !/\s/.test(value);
}

function isCanonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim();
}

export function validateRoutes(
  routes: RouteTable,
  options: RouteValidationOptions = {},
): RouteProblem[] {
  const problems: RouteProblem[] = [];
  const add = (code: RouteProblemCode, message: string) => problems.push({ code, message });

  const routeNames = Object.keys(routes);
  const reservedRoutes = options.reservedRoutes ?? [];
  const reservedNames = new Set(reservedRoutes.map((route) => route.name));
  const reservedPaths = new Set(reservedRoutes.map((route) => route.path));
  const pathOwners = new Map<string, string>();
  const tabKeyOwners = new Map<string, string>();

  for (const routeKey of routeNames) {
    if (reservedNames.has(routeKey)) {
      add('reserved-route-name-conflict', `路由名与系统保留路由冲突: ${routeKey}`);
    }
  }

  for (const [routeKey, rawEntry] of Object.entries(routes)) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      add('invalid-route-entry', `路由条目不是对象: ${routeKey}`);
      continue;
    }

    const { kind, path, title, component, affix, hideTab, tabKey, cacheName } = entry;

    if (typeof title !== 'string' || !isCanonicalText(title)) {
      add('empty-route-title', `路由标题为空或含首尾空白: ${routeKey}`);
    }

    if (!isCanonicalPath(path)) {
      add('invalid-route-path', `路由路径不合法: ${routeKey}（${String(path)}）`);
    } else {
      const owner = pathOwners.get(path);
      if (owner !== undefined) {
        add('duplicate-route-path', `路由路径重复: ${path}（${owner} / ${routeKey}）`);
      } else {
        pathOwners.set(path, routeKey);
        if (reservedPaths.has(path)) {
          add('reserved-route-path-conflict', `路由路径与系统保留路由冲突: ${path}（${routeKey}）`);
        }
      }
    }

    if (kind !== 'nav' && kind !== 'hidden') {
      add('invalid-route-kind', `路由类型不合法: ${routeKey}（${String(kind)}）`);
    }

    if (typeof component !== 'function') {
      add('invalid-route-component', `路由组件加载器缺失: ${routeKey}`);
    }

    if (affix !== undefined && typeof affix !== 'boolean') {
      add('invalid-route-affix', `固定页签标记必须为布尔值: ${routeKey}`);
    }
    if (affix === true && kind === 'hidden') {
      add('affix-on-hidden-route', `非导航路由不能固定页签: ${routeKey}`);
    }

    if (hideTab !== undefined && typeof hideTab !== 'boolean') {
      add('invalid-route-hide-tab', `隐藏页签标记必须为布尔值: ${routeKey}`);
    }
    if (hideTab === true && kind === 'nav') {
      add('hide-tab-on-nav-route', `导航路由不能隐藏页签: ${routeKey}`);
    }

    if (cacheName !== undefined && !isCanonicalText(cacheName)) {
      add('invalid-route-cache-name', `缓存名必须为非空且无首尾空白的字符串: ${routeKey}`);
    }

    if (tabKey !== undefined) {
      if (!isCanonicalText(tabKey)) {
        add('invalid-route-tabkey', `页签键必须为非空且无首尾空白的字符串: ${routeKey}`);
      } else {
        if (hideTab === true) {
          add('conflicting-tabkey-and-hide-tab', `隐藏页签的路由不能声明页签键: ${routeKey}`);
        }
        const owner = tabKeyOwners.get(tabKey);
        if (owner !== undefined) {
          add('duplicate-route-tabkey', `页签键重复: ${tabKey}（${owner} / ${routeKey}）`);
        } else {
          tabKeyOwners.set(tabKey, routeKey);
        }
        const otherName = routeNames.find((name) => name !== routeKey && name === tabKey);
        if (otherName !== undefined) {
          add('tabkey-collides-with-route-name', `页签键与其他路由名冲突: ${tabKey}（${routeKey}）`);
        }
        if (reservedNames.has(tabKey)) {
          add('tabkey-collides-with-reserved-name', `页签键与系统保留路由名冲突: ${tabKey}（${routeKey}）`);
        }
      }
    }
  }

  if (options.homeRouteName !== undefined) {
    const homeKey = options.homeRouteName;
    if (!Object.hasOwn(routes, homeKey)) {
      add('missing-home-route', `首页路由不存在: ${homeKey}`);
    } else {
      const homeEntry = asRecord(routes[homeKey]);
      if (!homeEntry || homeEntry.kind !== 'nav') {
        add('home-route-not-nav', `首页路由必须是导航路由: ${homeKey}`);
      } else if (homeEntry.affix !== true) {
        add('home-route-not-affix', `首页路由必须固定页签: ${homeKey}`);
      }
    }
  }

  return problems;
}

export function assertRoutes(
  routes: RouteTable,
  options: RouteValidationOptions = {},
): void {
  const problems = validateRoutes(routes, options);
  if (problems.length) {
    throw new Error(
      `[route-manifest] 断言失败：\n${problems
        .map((problem) => `  - ${problem.code}: ${problem.message}`)
        .join('\n')}`,
    );
  }
}
