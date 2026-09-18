import { ref, onBeforeUnmount, type Ref } from 'vue';
import type { EntryColumn } from './types';

// 配置面板行拖拽（列顺序调整的交互态，纯 UI——落位结果经 onCommit 交回 useColumnSettings.setOrder）：
// - 手柄 pointerdown 激活（movable:false 的列无手柄，天然不可拖）；被拖行全程保持在 DOM 中，
//   拖拽中按 dragAt 实时预览落位（模板把被拖行插到落点渲染，半透明高亮，行自身即落位指示——
//   行被隐藏会让用户失去"在拖什么"的反馈）
// - 落点判定用 pointerdown 时刻的快照：各剩余行中点的"内容坐标"（视口坐标 − 列表顶 + scrollTop）。
//   预览重排会移动行、贴缘自动滚动会改 scrollTop，若按实时布局判定，指针附近的行会来回换位振荡；
//   内容坐标对两者都稳定：落点 = 快照中点在指针上方的行数
// - 指针捕获打在"面板列表元素"上而不是手柄上：指针快速甩出列表/手柄也不丢 move/up 事件；
//   列表元素全程常驻（行用 key 复用，不会被销毁重建）
// - 落点钳制在"位置墙"（movable:false）所在分段内——其他列的顺序不得跨越墙
// - 指针贴列表上下缘自动滚动（rAF 合帧），保证折叠在滚动区外的行拖拽时可达；松手才 onCommit
//   一次提交（拖拽期间表格不重排）
export function usePanelDrag(options: {
  listEl: Ref<HTMLElement | null>;
  columns: () => EntryColumn[];
  onCommit: (nextKeys: string[]) => void;
}) {
  const dragKey = ref<string | null>(null);
  const dragAt = ref(0);

  interface DragSession {
    key: string;
    // 被拖列在完整列序中的下标（墙钳制以此为基准）
    index: number;
    list: HTMLElement;
    // 拖拽开始时各剩余行中点的内容坐标（DOM 序 = 原顺序，已剔除被拖行）
    midlines: number[];
    lastY: number;
    raf: number;
  }
  let session: DragSession | null = null;

  // 插入落点的合法范围（剩余行序列下标）：上界 = 被拖列上方最近的墙之后，下界 = 下方最近的墙之前
  function clampAt(full: EntryColumn[], index: number, at: number, remainingCount: number): number {
    let upper = 0;
    for (let i = index - 1; i >= 0; i--) {
      if (full[i]!.movable === false) {
        upper = i + 1;
        break;
      }
    }
    let lower = remainingCount;
    for (let i = index + 1; i < full.length; i++) {
      if (full[i]!.movable === false) {
        lower = i - 1;
        break;
      }
    }
    return Math.min(Math.max(at, upper), lower);
  }

  // 快照各剩余行中点的内容坐标：拖拽中行会随预览让位、贴缘滚动会改 scrollTop，
  // 只有"相对列表内容"的坐标全程稳定
  function snapshotMidlines(list: HTMLElement, dragKeyOf: string): number[] {
    const listTop = list.getBoundingClientRect().top;
    const mids: number[] = [];
    for (const row of list.querySelectorAll<HTMLElement>('[data-key]')) {
      if (row.dataset.key === dragKeyOf) continue;
      const r = row.getBoundingClientRect();
      mids.push(r.top + r.height / 2 - listTop + list.scrollTop);
    }
    return mids;
  }

  // 指针 Y 落在哪两行之间：快照中点在指针上方（内容坐标）的行数
  function hitAt(list: HTMLElement, y: number): number {
    const s = session;
    if (!s) return 0;
    const contentY = y - list.getBoundingClientRect().top + list.scrollTop;
    let at = s.midlines.length;
    for (let i = 0; i < s.midlines.length; i++) {
      if (contentY < s.midlines[i]!) {
        at = i;
        break;
      }
    }
    return at;
  }

  function updateAt(y: number) {
    const s = session;
    const list = options.listEl.value;
    if (!s || !list) return;
    dragAt.value = clampAt(options.columns(), s.index, hitAt(list, y), options.columns().length - 1);
  }

  // 指针贴列表上下 20px 缘时滚动列表（rAF 合帧；pointermove 只在移动时触发，悬停住不动也要继续滚）
  function edgeTick() {
    const s = session;
    const list = options.listEl.value;
    if (!s || !list) return;
    const r = list.getBoundingClientRect();
    if (s.lastY < r.top + 20) list.scrollTop -= 6;
    else if (s.lastY > r.bottom - 20) list.scrollTop += 6;
    s.raf = requestAnimationFrame(edgeTick);
  }

  function onHandlePointerDown(e: PointerEvent, col: EntryColumn) {
    if (session || col.movable === false || e.button !== 0) return;
    const list = options.listEl.value;
    if (!list) return;
    // 阻止指针默认行为（文本选择等）；触屏拖拽由手柄上的 touch-action:none 保证
    e.preventDefault();
    session = {
      key: col.key,
      index: options.columns().findIndex((c) => c.key === col.key),
      list,
      midlines: snapshotMidlines(list, col.key),
      lastY: e.clientY,
      raf: 0,
    };
    dragKey.value = col.key;
    updateAt(e.clientY);
    // 指针已释放/合成事件等无有效 pointerId 时会抛 NotFoundError，不能中断后续监听注册
    try {
      list.setPointerCapture(e.pointerId);
    } catch {
      /* 无捕获则依赖 list 上的直接监听，行为不变 */
    }
    list.addEventListener('pointermove', onMove);
    list.addEventListener('pointerup', onUp);
    list.addEventListener('pointercancel', onCancel);
    edgeTick();
  }

  function onMove(e: PointerEvent) {
    if (!session) return;
    session.lastY = e.clientY;
    updateAt(e.clientY);
  }

  function finish(cancel: boolean) {
    const s = session;
    if (!s) return;
    session = null;
    if (s.raf) cancelAnimationFrame(s.raf);
    s.list.removeEventListener('pointermove', onMove);
    s.list.removeEventListener('pointerup', onUp);
    s.list.removeEventListener('pointercancel', onCancel);
    if (cancel) {
      dragKey.value = null;
      return;
    }
    const remaining = options.columns().filter((c) => c.key !== s.key).map((c) => c.key);
    remaining.splice(dragAt.value, 0, s.key);
    dragKey.value = null;
    options.onCommit(remaining);
  }

  function onUp() {
    finish(false);
  }

  function onCancel() {
    finish(true);
  }

  onBeforeUnmount(() => finish(true));

  return { dragKey, dragAt, onHandlePointerDown };
}
