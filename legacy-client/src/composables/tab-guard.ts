import { onScopeDispose } from 'vue';

// 页签归一签的换单守卫注册表（2026-10-09 编辑类单实例定稿）：
// 归一路由（meta.tabKey）的"换对象 = 原位替换内容"导航可能从任何页面发起（最常见 = 列表点
// 修改/复制），组件内 onBeforeRouteUpdate 只覆盖本组件发起的导航——守卫落全局 beforeEach，
// 组件经 registerTabGuard 上报「本键现场是否可放弃」（dirty 时弹确认，Promise false 拦截）。
// KeepAlive 失活不卸载作用域 → 缓存中的现场（未保存草稿）仍被保护；同组件多实例
//（新增/编辑并存）各注册各的键，互不干扰

const guards = new Map<string, () => Promise<boolean>>();

/** 注册某归一键的放行检查；返回 false = 拦下本次导航（现场保住） */
export function registerTabGuard(key: string, check: () => Promise<boolean>): void {
  guards.set(key, check);
  onScopeDispose(() => {
    if (guards.get(key) === check) guards.delete(key);
  });
}

/** 全局守卫查询口（router.beforeEach 调用）；未注册 = 无现场可保护，直接放行 */
export function tabGuardOf(key: string): (() => Promise<boolean>) | undefined {
  return guards.get(key);
}
