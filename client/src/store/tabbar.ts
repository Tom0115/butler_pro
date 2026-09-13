import type { RouteLocationNormalized } from 'vue-router';
import { useAuthStore } from './auth';

/**
 * 页签栏状态（浏览器式多标签）：打开页面即建签、已开跳转、可关可拖可刷、localStorage 持久化。
 *
 * 与 KeepAlive 的契约（9.4 约定）：
 * - 缓存钥匙 cacheName = 路由 meta.cacheName ?? 路由 name，必须等于页面组件 defineOptions 的 name
 *   （同一组件挂多条路由时各路由 name 唯一、meta.cacheName 指向组件名）；
 * - cachedNames 是 KeepAlive :include 的数据源，随 tabs 增删自动同步；
 * - "刷新当前页"：组件先 evict(cacheName) 把该名从缓存逐出，再经 /redirect 中转页 replace 回原路径，
 *   布局的路由侦听重新 openTab → syncCache 把名字加回，页面重挂载并重新入缓存。
 */

/** 页签唯一身份 = fullPath（含 query）；同组件多路由（新增/编辑）各自成签、共享缓存名 */
export interface TabRecord {
  fullPath: string;
  cacheName: string;
  title: string;
  /** 首页固定首位不可关 */
  closable: boolean;
}

const HOME_ROUTE_NAME = 'Dashboard';
const HOME_TAB: TabRecord = { fullPath: '/', cacheName: HOME_ROUTE_NAME, title: '首页', closable: false };

/** 路由 → KeepAlive 缓存钥匙；无名路由（重定向等）返回空串 */
export function cacheNameOf(route: RouteLocationNormalized): string {
  return route.meta.cacheName ?? String(route.name ?? '');
}

export const useTabbarStore = defineStore(
  'butler-tabbar',
  () => {
    const tabs = ref<TabRecord[]>([{ ...HOME_TAB }]);
    const cachedNames = ref<string[]>([HOME_TAB.cacheName]);
    /** 当前激活页签（从路由同步，不持久化） */
    const activeFullPath = ref(HOME_TAB.fullPath);

    function syncCache() {
      cachedNames.value = [...new Set(tabs.value.map((t) => t.cacheName))];
    }

    /** 布局在路由变化时调用；hideTab 的中转路由（/redirect）不入签 */
    function openTab(route: RouteLocationNormalized) {
      activeFullPath.value = route.fullPath;
      // 无条件回填：refresh 的 evict 在中转跳转期间被这里恢复（页面重挂载时名字必须已在缓存）
      syncCache();
      if (route.meta.hideTab) return;
      const cacheName = cacheNameOf(route);
      if (!cacheName) return;
      if (tabs.value.some((t) => t.fullPath === route.fullPath)) return;
      tabs.value.push({
        fullPath: route.fullPath,
        cacheName,
        title: route.meta.title ?? cacheName,
        closable: route.name !== HOME_ROUTE_NAME,
      });
    }

    /** 关闭页签；若关的是激活签，返回应跳转的邻近签（右 → 左），由调用方 push */
    function closeTab(fullPath: string): TabRecord | null {
      const index = tabs.value.findIndex((t) => t.fullPath === fullPath);
      if (index < 0 || !tabs.value[index]?.closable) return null;
      const isActive = fullPath === activeFullPath.value;
      tabs.value.splice(index, 1);
      if (!isActive) return null;
      return tabs.value[index] ?? tabs.value[index - 1] ?? null;
    }

    /** 关闭其他：保留首页与目标签 */
    function closeOthers(fullPath: string) {
      tabs.value = tabs.value.filter((t) => !t.closable || t.fullPath === fullPath);
    }

    /** 全部关闭：仅留首页 */
    function closeAll() {
      tabs.value = tabs.value.filter((t) => !t.closable);
    }

    /** 拖拽换位；首页钉在首位 */
    function moveTab(from: number, to: number) {
      const index = Math.max(1, Math.min(to, tabs.value.length - 1));
      if (from < 1 || from === index) return;
      const [moved] = tabs.value.splice(from, 1);
      if (!moved) return;
      tabs.value.splice(index, 0, moved);
    }

    /** 把缓存名从 KeepAlive include 逐出（refresh 用；签还在，重新进入时自动回填） */
    function evict(cacheName: string) {
      cachedNames.value = cachedNames.value.filter((n) => n !== cacheName);
    }

    // 持久化只还原 tabs；缓存名与激活路径运行期推导（watch 兜底，含水合时机）
    watch(tabs, syncCache, { deep: true });
    // 退出登录清空页签（只留首页），换账号不会看到上一个人的页签
    const auth = useAuthStore();
    watch(
      () => auth.token,
      (token) => {
        if (!token) closeAll();
      },
    );

    return { tabs, cachedNames, activeFullPath, openTab, closeTab, closeOthers, closeAll, moveTab, evict };
  },
  { persist: { pick: ['tabs'] } },
);
