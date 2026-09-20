import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

/** 悬浮卡片在鼠标离开 item/卡片后延迟关闭的毫秒数（给"跨过缝隙"留时间） */
const CLOSE_DELAY_MS = 120;
/** 轨迹采样窗口：取这段时间内的位移判断鼠标是"沿侧栏浏览"还是"斜向移向卡片" */
const TRAJECTORY_WINDOW_MS = 150;
/** 采样窗口内向右位移超过该值视为"正移向卡片"（卡片在侧栏右侧，纵向浏览不会持续向右） */
const TOWARD_CARD_THRESHOLD_PX = 10;

interface HoverItem {
  key: string;
  el: HTMLElement;
}

/**
 * 侧栏悬浮卡片的 hover-intent 状态机（Amazon 菜单栏同款思路，自 MainLayout 原样抽出）：
 * 斜向去卡片必经相邻 item，若 item-enter 立即切换，卡片会闪变成路过项。因此切换不由
 * enter 决定，而是在 document mousemove 里持续按轨迹评估：朝卡片（横向右移）→ 维持
 * 当前卡片；变成纵向浏览 → 立即切到指针所在项。
 * 边界：本模块只管"开/切/收"的状态与时机（含 document 级 mousemove 监听的挂载/卸载）；
 * 卡片定位归 NavHoverCard（自测高度对齐锚点）。`isPoppable` 由消费方注入——
 * 直达菜单不弹卡，悬停即收起已打开的卡片。
 */
export function useSidebarHoverIntent(options: { isPoppable: (key: string) => boolean }) {
  /** 当前展开卡片的菜单 key + 触发卡片的侧边栏菜单项元素（卡片按它对齐并跟随窗口缩放/侧栏滚动） */
  const openKey = ref<string | null>(null);
  const anchorEl = shallowRef<HTMLElement | null>(null);
  /** 指针当前停留的侧栏项（itemEnter/itemLeave 维护） */
  let hoverItem: HoverItem | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const trail: { t: number; x: number; y: number }[] = [];

  function cancelClose() {
    clearTimeout(closeTimer);
  }
  function scheduleClose() {
    cancelClose();
    closeTimer = setTimeout(close, CLOSE_DELAY_MS);
  }
  function close() {
    openKey.value = null;
    anchorEl.value = null;
  }
  function applyOpen(key: string, el: HTMLElement) {
    openKey.value = key;
    anchorEl.value = el;
  }

  function isMovingTowardCard(): boolean {
    const first = trail[0];
    const last = trail[trail.length - 1];
    if (!first || !last) return false;
    return last.x - first.x > TOWARD_CARD_THRESHOLD_PX;
  }

  function onPointerMove(e: MouseEvent) {
    if (openKey.value === null) {
      trail.length = 0;
      return;
    }
    const now = performance.now();
    trail.push({ t: now, x: e.clientX, y: e.clientY });
    while (trail.length > 2 && now - trail[0]!.t > TRAJECTORY_WINDOW_MS) trail.shift();
    // 指针悬在"非当前展开"的侧栏项上时持续评估：浏览（非朝卡片）即切换，朝卡片即维持
    if (hoverItem && hoverItem.key !== openKey.value && !isMovingTowardCard()) {
      applyOpen(hoverItem.key, hoverItem.el);
    }
  }

  /** 侧栏 item 悬停：取消关闭计时；直达菜单收起已开卡片；弹卡菜单按 intent 决定即时切还是交给轨迹评估 */
  function itemEnter(key: string, el: HTMLElement) {
    hoverItem = { key, el };
    cancelClose();
    if (!options.isPoppable(key)) {
      close();
      return;
    }
    // 无卡片（首次悬停）、回到当前项、或进入瞬间即为纵向浏览：立即切换；
    // 正斜向移向卡片时不切，交由 onPointerMove 持续评估（改纵向浏览的瞬间即切）
    if (openKey.value === null || key === openKey.value || !isMovingTowardCard()) {
      applyOpen(key, el);
    }
  }

  /** 鼠标离开侧栏 item：指针不再位于任何菜单项上 */
  function itemLeave() {
    hoverItem = null;
    scheduleClose();
  }

  /** 鼠标进入卡片：取消关闭计时（斜向路径已成功抵达卡片） */
  function cardEnter() {
    cancelClose();
  }

  /** 鼠标离开卡片：延迟收起（跨缝隙回侧栏还有机会取消） */
  function cardLeave() {
    scheduleClose();
  }

  onMounted(() => {
    document.addEventListener('mousemove', onPointerMove, { passive: true });
  });
  onBeforeUnmount(() => {
    document.removeEventListener('mousemove', onPointerMove);
    clearTimeout(closeTimer);
  });

  return { openKey, anchorEl, close, itemEnter, itemLeave, cardEnter, cardLeave };
}
