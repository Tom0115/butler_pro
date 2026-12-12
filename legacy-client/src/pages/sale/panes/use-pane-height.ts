import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue';

// 明细底窗高度机构单源（2026-10-10 自 OrderItemsPane 上提，销售/退货两底窗共用）：
// 拖高（分割线 mousedown → window move/up，单击零变化、拖动 1:1 跟手）+ 高度显式
// 量测驱动（CSS 过渡只插值显式高度、auto↔auto 不可插值——量 pt-wrap 滚动区；换单/
// 首开 100ms ease-out 缓动，拖拽中摘除过渡保跟手）。
// 上限不做跨会话记忆（2026-10-08 用户定稿）：每次从满容量起步（正好塞下 9 行明细），
// 本会话内拖过的上限自然保留；换单/收起重开解除钉住回贴内容态。
// 面板 chrome 高（分割线 1 + tab 行 27 + 表格岛边框 2 + 合计条 36 + 底部呼吸位 8 = 74）
// 与行高档联动，源头 ProTable --pt-row-h；横向滚动条占位 8px（ProTable 滚动条规格）
// 在滚动区外另计。

export const PANE_CHROME = 74;
export const PANE_H_MAX = (9 + 1) * 40 + PANE_CHROME; // (表头 + 9 行) × 40 + chrome = 474
const H_MIN = 180;
const H_DEFAULT = 300;

export function usePaneHeight(options: {
  paneEl: Ref<HTMLElement | null>;
  /** 首载中且无上一单数据可 keep（稳定帧防"表头条带→弹出"抖动） */
  initialLoading: Ref<boolean>;
  /** 解除钉住/量测清零的监听源（如 () => [order?.id, open]） */
  resetSource: () => unknown;
  /** 触发重量测的监听源（如 () => [order?.id, open, detail]） */
  measureSource: () => unknown;
}) {
  let dragStartY = 0;
  let dragBaseH = 0;
  let dragFloor = 0;
  let dragMoved = false;
  const dragging = ref(false);
  // null = 贴内容态；数值 = 钉住态（面板高度恒为该值）
  const pinnedH = ref<number | null>(null);
  const capHeight = ref(PANE_H_MAX);
  const contentH = ref(0);

  function onDragStart(e: MouseEvent) {
    e.preventDefault();
    // 按下以面板当前实际高为基准（先量再进拖拽态）——单击（未拖）零视觉变化
    dragBaseH = Math.round(options.paneEl.value?.getBoundingClientRect().height ?? capHeight.value);
    dragFloor = Math.min(H_MIN, dragBaseH);
    dragMoved = false;
    dragStartY = e.clientY;
    dragging.value = true;
    pinnedH.value = dragBaseH;
    // 拖动中指针常越过分割线到上方表格，body 层锁 resize 光标避免中途变箭头
    document.body.style.cursor = 'row-resize';
    window.addEventListener('mousemove', onDragMove);
    window.addEventListener('mouseup', onDragEnd);
  }
  function onDragMove(e: MouseEvent) {
    dragMoved = true;
    // 底窗在下、分割线在上缘：向上拖（dy 负）增高
    pinnedH.value = Math.min(capHeight.value, Math.max(dragFloor, dragBaseH + (dragStartY - e.clientY)));
  }
  function onDragEnd() {
    dragging.value = false;
    document.body.style.cursor = '';
    window.removeEventListener('mousemove', onDragMove);
    window.removeEventListener('mouseup', onDragEnd);
    // 真拖过才更新会话内上限（单击零副作用，不偷改大单的展开容量）
    if (dragMoved && pinnedH.value != null) capHeight.value = pinnedH.value;
  }
  onBeforeUnmount(onDragEnd);

  // 切换单据/收起重开：解除钉住回贴内容态；量测值清零让重开从稳定帧起步（不闪旧高）
  watch(options.resetSource, () => {
    pinnedH.value = null;
    contentH.value = 0;
  });

  watch(options.measureSource, async () => {
    await nextTick();
    const wrap = options.paneEl.value?.querySelector<HTMLElement>('.pt-wrap');
    if (!wrap) return;
    const hScroll = wrap.scrollWidth > wrap.clientWidth + 1 ? 8 : 0;
    contentH.value = PANE_CHROME + wrap.scrollHeight + hScroll;
  });

  const paneStyle = computed(() => {
    if (pinnedH.value != null) return { height: `${pinnedH.value}px` };
    if (options.initialLoading.value) return { height: `${Math.min(capHeight.value, H_DEFAULT)}px` };
    return { height: `${Math.min(contentH.value || H_DEFAULT, capHeight.value)}px` };
  });

  return { dragging, paneStyle, onDragStart };
}
