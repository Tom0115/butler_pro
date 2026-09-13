/** 面板布局持久化 key（localStorage） */
const STORAGE_KEY = 'product.category-panel.layout';
const DEFAULT_WIDTH = 220;
/** 最小宽度与默认一致：面板不设横向滚动，拖窄会让分类名被裁，故下限即默认宽 */
const MIN_WIDTH = 220;
const MAX_WIDTH = 480;
/** 收起后只剩展开按钮的窄条宽度 */
const COLLAPSED_WIDTH = 32;

interface PanelLayout {
  width: number;
  collapsed: boolean;
}

const clampWidth = (w: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(w)));

function readLayout(): PanelLayout | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PanelLayout>;
    return {
      width: typeof v.width === 'number' ? clampWidth(v.width) : DEFAULT_WIDTH,
      collapsed: v.collapsed === true,
    };
  } catch {
    return null;
  }
}

/**
 * 可收起 + 可拖宽的侧栏面板布局状态：宽度与收起态持久化到 localStorage。
 * 拖拽用 Pointer Capture（move/up 都投递给手柄本身，指针离开手柄也不丢事件，无需 document 监听）。
 */
export function usePanelLayout() {
  const saved = readLayout();
  const width = ref(saved?.width ?? DEFAULT_WIDTH);
  const collapsed = ref(saved?.collapsed ?? false);
  const dragging = ref(false);

  function persist() {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ width: width.value, collapsed: collapsed.value } satisfies PanelLayout),
    );
  }

  function toggle() {
    collapsed.value = !collapsed.value;
    persist();
  }

  function startResize(e: PointerEvent) {
    if (collapsed.value || e.button !== 0) return;
    const handle = e.currentTarget as HTMLElement;
    const startX = e.clientX;
    const startWidth = width.value;
    handle.setPointerCapture(e.pointerId);
    dragging.value = true;
    const onMove = (ev: PointerEvent) => {
      width.value = clampWidth(startWidth + ev.clientX - startX);
    };
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      dragging.value = false;
      persist();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
    e.preventDefault(); // 阻止拖动时选中文本
  }

  /** 供根元素内联 width 使用（收起态固定为窄条宽度） */
  const styleWidth = computed(() => `${collapsed.value ? COLLAPSED_WIDTH : width.value}px`);

  return { width, collapsed, dragging, styleWidth, toggle, startResize };
}
