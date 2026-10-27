import type { RouteLocationNormalized, RouteMeta } from 'vue-router';

/**
 * 页签数据模型与路由校正（纯逻辑、无 store 依赖，便于 node:test 直接跑）。
 * 状态与副作用在 store/tabbar.ts，这里只放「路由 → 页签记录」的换算规则。
 */

/** 页签唯一身份 = fullPath（含 query）；同组件多路由（新增/编辑）各自成签、共享缓存名。
 *  tabKey（2026-10-09 编辑类单实例定稿）：声明了归一键的路由（编辑商品/客户、销售开单）
 *  以 tabKey 为页签身份——同键已开则原位更新 fullPath（换对象 = 替换内容），不再随参数裂签 */
export interface TabRecord {
  fullPath: string;
  cacheName: string;
  title: string;
  /** 首页固定首位不可关 */
  closable: boolean;
  /** 页签归一键（meta.tabKey）；无 = 普通签（fullPath 身份）。持久化旧签无此字段按普通签处理 */
  tabKey?: string;
}

/** 校正只需要这几个字段：从 RouteLocationNormalized 投影出来，
 *  单测可手搓对象而不必造整条路由记录 */
export interface ResolvedTabRoute {
  fullPath: string;
  /** 路由 name（meta.cacheName 缺省时的缓存钥匙来源） */
  name?: unknown;
  /** 命中链；空 = 路由表里没有它（catch-all 兜底） */
  matched: readonly unknown[];
  meta: RouteMeta;
}

/** 路由 → KeepAlive 缓存钥匙；无名路由（重定向等）返回空串。
 *  注意 name 是 RouteRecordName（可能是 symbol），故 String() 归一 */
export function cacheNameOf(route: ResolvedTabRoute | RouteLocationNormalized): string {
  return route.meta.cacheName ?? String(route.name ?? '');
}

/**
 * 用当前路由表校正持久化页签（2026-10-27 域改名收尾）。
 *
 * 为什么需要：localStorage 里的签是**用户设备上的副本**，它存着建签当时的 cacheName。
 * 一旦路由的 meta.cacheName / 路由 name / 组件 defineOptions 名发生改名，老签就指向一个
 * 已不存在的组件名，而 openTab 的归一签分支只更新 fullPath（cacheName 建签后不再刷新），
 * 于是该签永远进不了 KeepAlive :include——页面照常能开，但切走再回来状态全丢，
 * 且没有任何报错（坑 126：改名最难的一类是"写进用户设备"的副本）。
 *
 * 校正规则（逐条对应一种失效形态）：
 * - 路由表里已没有这个路径（改名删页 / 拼错）→ 弃签；catch-all 会把它解析成 '/'，
 *   所以判据是「命中链为空 或 解析后的 fullPath 与记录不一致」，不是只看 matched；
 * - 存活签 → cacheName / title / tabKey 全部按当前路由重算；
 * - 同一 tabKey 或同一 fullPath 出现重复 → 只留首条（归一签与普通签各自的唯一性）。
 *
 * 纯函数（不碰 store 状态，解析器注入），单测覆盖上面四种形态。
 */
export function reconcileTabRecords(
  records: readonly TabRecord[],
  resolve: (fullPath: string) => ResolvedTabRoute,
): { tabs: TabRecord[]; changed: boolean } {
  const tabs: TabRecord[] = [];
  const seenPaths = new Set<string>();
  const seenKeys = new Set<string>();
  let changed = false;
  for (const record of records) {
    const resolved = resolve(record.fullPath);
    const cacheName = cacheNameOf(resolved);
    const gone = resolved.matched.length === 0 || resolved.fullPath !== record.fullPath;
    if (gone || !cacheName || resolved.meta.hideTab) {
      changed = true;
      continue;
    }
    const tabKey = resolved.meta.tabKey;
    if (seenPaths.has(record.fullPath) || (tabKey != null && seenKeys.has(tabKey))) {
      changed = true;
      continue;
    }
    seenPaths.add(record.fullPath);
    if (tabKey != null) seenKeys.add(tabKey);
    const title = resolved.meta.title ?? cacheName;
    if (record.cacheName !== cacheName || record.title !== title || record.tabKey !== tabKey) {
      changed = true;
    }
    tabs.push({
      fullPath: record.fullPath,
      cacheName,
      title,
      closable: record.closable,
      ...(tabKey != null ? { tabKey } : {}),
    });
  }
  return { tabs, changed };
}
