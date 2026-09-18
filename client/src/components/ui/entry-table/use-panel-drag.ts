import { ref, onBeforeUnmount, type Ref } from 'vue';
import type { EntryColumn } from './types';

// 配置面板行拖拽（列顺序调整的交互态，纯 UI——落位结果经 onCommit 交回 useColumnSettings.setOrder）：
// - 手柄 pointerdown 激活（movable:false 的列无手柄，天然不可拖）；被拖行从面板中隐藏（v-if），
//   其余行实时让位，插入线落点 = dragAt（剩余行序列的下标，0..剩余行数）
// - 指针捕获打在"面板列表元素"上而不是手柄上：被拖行隐藏会把手柄从 DOM 移除，浏览器对已移除
//   元素隐式释放指针捕获，真机上 pointerup 就再也送不回监听器（拖拽卡死）；列表元素全程常驻
// - 插入落点按指针 Y 对剩余行中点判定，并钳制在"位置墙"（movable:false）所在分段内——
//   其他列的顺序不得跨越墙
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

  // 指针 Y 落在哪两行之间：数剩余行中点在指针上方的行数
  function hitAt(list: HTMLElement, y: number): number {
    const rows = list.querySelectorAll<HTMLElement>('[data-key]');
    let at = rows.length;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!.getBoundingClientRect();
      if (y < r.top + r.height / 2) {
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
    const handle = e.currentTarget as HTMLElement | null;
    const list = options.listEl.value;
    if (!handle || !list) return;
    // 阻止指针默认行为（文本选择等）；触屏拖拽由手柄上的 touch-action:none 保证
    e.preventDefault();
    session = {
      key: col.key,
      index: options.columns().findIndex((c) => c.key === col.key),
      list,
      lastY: e.clientY,
      raf: 0,
    };
    dragKey.value = col.key;
    updateAt(e.clientY);
    list.setPointerCapture(e.pointerId);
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
