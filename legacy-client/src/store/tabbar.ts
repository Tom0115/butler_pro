import type { RouteLocationNormalized, Router } from 'vue-router';
import { useAuthStore } from './auth';
import { cacheNameOf, reconcileTabRecords, type TabRecord } from './tabbar-reconcile';

export type { TabRecord };
export { cacheNameOf };

/**
 * 页签栏状态（浏览器式多标签）：打开页面即建签、已开跳转、可关可拖、localStorage 持久化。
 * 关闭激活签的跳转目标 = MRU 访问序里最近的幸存签（2026-10-10 定稿"从哪来回哪去"）——
 * 打开是追加式、位置与来源脱钩，位置邻接会把人丢进无关上下文（末位签关闭必落左邻）；
 * 访问序不持久化：MRU 只在一次工作会话内有意义，刷新后由路由同步自然重建，空序退化
 * 位置邻接（右 → 左）→ 调用方兜底首页。
 *
 * 与 KeepAlive 的契约（frontend.md 约定）：
 * - 缓存钥匙 cacheName = 路由 meta.cacheName ?? 路由 name，必须等于页面组件 defineOptions 的 name
 *   （同一组件挂多条路由时各路由 name 唯一、meta.cacheName 指向组件名）；
 * - cachedNames 是 KeepAlive :include 的数据源，随 tabs 增删自动同步；
 * - 持久化水合出来的旧签必须过一遍 reconcileTabs（改名后老的 cacheName 会指向不存在的组件）。
 *
 * 数据模型与「路由 → 页签」换算规则在 tabbar-reconcile.ts（无 store 依赖，可直接单测）。
 */

const HOME_ROUTE_NAME = 'Dashboard';
const HOME_TAB: TabRecord = { fullPath: '/', cacheName: HOME_ROUTE_NAME, title: '首页', closable: false };

export const useTabbarStore = defineStore(
  'butler-tabbar',
  () => {
    const tabs = ref<TabRecord[]>([{ ...HOME_TAB }]);
    const cachedNames = ref<string[]>([HOME_TAB.cacheName]);
    /** 当前激活页签（从路由同步，不持久化） */
    const activeFullPath = ref(HOME_TAB.fullPath);
    /** MRU 访问序（最近激活在前，存 fullPath，不持久化）：关闭激活签时回"上一个访问
     *  的签"。归一签原位换 fullPath 时同键旧路径在压序时一并摘除，防失效引用堆积 */
    const visitOrder = ref<string[]>([]);

    /** 激活压序（去重；同 tabKey 的旧 fullPath 视为同一签摘除） */
    function touchVisit(fullPath: string, tabKey?: string) {
      visitOrder.value = visitOrder.value.filter((f) => {
        if (f === fullPath) return false;
        if (tabKey) {
          const same = tabs.value.find((t) => t.fullPath === f);
          if (same?.tabKey === tabKey) return false;
        }
        return true;
      });
      visitOrder.value.unshift(fullPath);
    }

    function syncCache() {
      cachedNames.value = [...new Set(tabs.value.map((t) => t.cacheName))];
    }

    /** 布局在路由变化时调用；hideTab 路由（如 /dev 演示页）不入签也不入访问序 */
    function openTab(route: RouteLocationNormalized) {
      activeFullPath.value = route.fullPath;
      // 无条件回填：缓存名始终与页签集合对齐（含持久化水合后的重同步）
      syncCache();
      if (route.meta.hideTab) return;
      const cacheName = cacheNameOf(route);
      if (!cacheName) return;
      const tabKey = route.meta.tabKey;
      if (tabKey) {
        // 归一签：同键已开 → 原位更新 fullPath（换对象 = 替换内容，KeepAlive 渲染键同为 tabKey
        // → 单实例，组件自行响应参数变化重装载）。旧多开时代的无键签不参与归一（用户手动关）
        const exist = tabs.value.find((t) => t.tabKey === tabKey);
        if (exist) {
          exist.fullPath = route.fullPath;
          // 归一签换对象时同步刷新缓存名与标题：改名（cacheName / meta.title 变了）后
          // 若只更新 fullPath，这个签会一直挂着旧缓存名、静默不保活（坑 126）
          exist.cacheName = cacheName;
          exist.title = route.meta.title ?? cacheName;
          syncCache();
          touchVisit(route.fullPath, tabKey);
          return;
        }
      }
      if (tabs.value.some((t) => t.fullPath === route.fullPath)) {
        touchVisit(route.fullPath);
        return;
      }
      tabs.value.push({
        fullPath: route.fullPath,
        cacheName,
        title: route.meta.title ?? cacheName,
        closable: route.name !== HOME_ROUTE_NAME,
        ...(tabKey ? { tabKey } : {}),
      });
      touchVisit(route.fullPath, tabKey);
    }

    /** 关闭页签；若关的是激活签，返回跳转目标——MRU 访问序里最近的幸存签（从哪来
     *  回哪去），空序（如刷新后直接关）退化位置邻接（右 → 左），调用方兜底首页；
     *  关非激活签激活不动 */
    function closeTab(fullPath: string): TabRecord | null {
      const index = tabs.value.findIndex((t) => t.fullPath === fullPath);
      if (index < 0 || !tabs.value[index]?.closable) return null;
      const isActive = fullPath === activeFullPath.value;
      tabs.value.splice(index, 1);
      // 访问序摘除被关签并修剪失效引用（归一签换路径等）
      visitOrder.value = visitOrder.value.filter(
        (f) => f !== fullPath && tabs.value.some((t) => t.fullPath === f),
      );
      if (!isActive) return null;
      const mru = visitOrder.value
        .map((f) => tabs.value.find((t) => t.fullPath === f))
        .find((t) => t != null);
      return mru ?? tabs.value[index] ?? tabs.value[index - 1] ?? null;
    }

    /** 关闭其他：保留首页与目标签（访问序同步修剪） */
    function closeOthers(fullPath: string) {
      tabs.value = tabs.value.filter((t) => !t.closable || t.fullPath === fullPath);
      visitOrder.value = visitOrder.value.filter((f) => tabs.value.some((t) => t.fullPath === f));
    }

    /** 全部关闭：仅留首页（访问序清空，首页由路由同步自然入序） */
    function closeAll() {
      tabs.value = tabs.value.filter((t) => !t.closable);
      visitOrder.value = [];
    }

    /** 拖拽换位；首页钉在首位 */
    function moveTab(from: number, to: number) {
      const index = Math.max(1, Math.min(to, tabs.value.length - 1));
      if (from < 1 || from === index) return;
      const [moved] = tabs.value.splice(from, 1);
      if (!moved) return;
      tabs.value.splice(index, 0, moved);
    }

    /** 启动期校正：把 localStorage 里水合出来的旧签对齐到当前路由表（规则见 reconcileTabRecords）。
     *  必须在首屏渲染 KeepAlive 之前调用——校正晚一步，第一屏的 :include 就是旧集合。
     *  返回是否发生了变更（供调用方决定要不要打日志）。 */
    function reconcileTabs(router: Router): boolean {
      const { tabs: next, changed } = reconcileTabRecords(tabs.value, (fullPath) =>
        router.resolve(fullPath),
      );
      if (!changed) {
        syncCache();
        return false;
      }
      tabs.value = next.length > 0 ? next : [{ ...HOME_TAB }];
      // 访问序与页签集合重新对齐（丢弃的签不能留在 MRU 里当跳转目标）
      visitOrder.value = visitOrder.value.filter((f) => tabs.value.some((t) => t.fullPath === f));
      syncCache();
      return true;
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

    return {
      tabs,
      cachedNames,
      activeFullPath,
      openTab,
      closeTab,
      closeOthers,
      closeAll,
      moveTab,
      reconcileTabs,
    };
  },
  { persist: { pick: ['tabs'] } },
);
