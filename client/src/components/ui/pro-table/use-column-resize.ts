import { nextTick, ref, watch, type Ref } from 'vue';
import type { ProColumn } from './types';

// 一次拖拽会话的瞬时状态（不进响应式：拖拽期间直写 DOM，Vue 状态零变动；松手才提交引擎）
interface ResizeDrag {
  col: ProColumn;
  // Shift 邻列补偿模式的受偿列（总宽不变，AG Grid colResizeDefault:'shift' 同款）；null = 只改本列
  neighbor: ProColumn | null;
  colEl: HTMLTableColElement;
  neighborEl: HTMLTableColElement | null;
  handle: HTMLElement;
  startX: number;
  startWidth: number;
  neighborStartWidth: number;
  delta: number;
  raf: number;
  // 拖拽开始时各列的像素宽快照（供全定宽场景累加表格总宽）
  widths: Map<string, number>;
}

const MIN_COL_WIDTH = 60;
// 双击自适应的宽度上限（防止超长文本把列撑到离谱；AG Grid 同款护栏）
const AUTOSIZE_MAX = 480;

// 列宽拖拽（Pointer Events + rAF 直写 <col>，行业最舒服基线的实现层）：
// - 拖拽期间零 Vue 状态抖动（直写 col 元素宽度），松手提交进引擎 columnSizing（静止源）
// - Shift+拖拽 = 邻列补偿（总宽不变）；默认只改本列、总宽增减出滚动条（AG Grid/Excel 默认）
// - 双击 = 自适应内容宽（canvas measureText 量表头 + 各行文本，AG Grid/MUI/Excel 共识）；
//   Shift+双击 = 重置回列定义宽度
// - 拖拽中显示实时像素浮标（AG Grid/MUI/Airtable 同款）
// - 手柄可聚焦 + ←→ 键盘微调（±2px，Shift ±10px，WAI-ARIA separator 模式）
// - 表格总宽同步（弹性列纪律）：有弹性列 width:100% + min-width=Σ声明宽；全定宽钉住总宽
export function useColumnResize(options: {
  columns: () => ProColumn[];
  leadColumnWidth: () => number;
  tableEl: Ref<HTMLTableElement | null>;
  widthOf: (col: ProColumn) => string | undefined;
  commitWidths: (entries: Record<string, number>) => void;
  resetWidth: (key: string) => void;
  // 自适应量宽的文本样本（表头 + 当前可见行的展示文本；slot 列消费方自理时仅表头）
  contentTexts: (col: ProColumn) => string[];
}) {
  const { tableEl } = options;

  // 拖拽中的实时像素（浮标显示；null = 非拖拽态）
  const resizeState = ref<{ key: string; width: number } | null>(null);

  // ---------------- 宽度解析 ----------------

  // 列定义宽的 px 数值（含覆盖值）；百分比/未定宽返回 undefined
  function definedPx(col: ProColumn): number | undefined {
    const w = options.widthOf(col);
    const n = w?.endsWith('px') ? Number.parseFloat(w) : Number.NaN;
    return Number.isFinite(n) ? n : undefined;
  }

  // 列的像素宽：px 定义直接取数；百分比/未定宽从当前渲染尺寸物化
  function pixelWidth(col: ProColumn): number {
    return definedPx(col) ?? colEls.get(col.key)?.getBoundingClientRect().width ?? MIN_COL_WIDTH;
  }

  function clampWidth(col: ProColumn, width: number): number {
    return Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.round(width));
  }

  // ---------------- <col> 的 DOM 句柄 ----------------

  // 拖拽期间直写宽度（不经 Vue 状态，原生重排零重渲染）
  const colEls = new Map<string, HTMLTableColElement>();
  function setColEl(key: string) {
    return (el: unknown) => {
      if (el) colEls.set(key, el as HTMLTableColElement);
      else colEls.delete(key);
    };
  }

  // ---------------- 表格总宽同步 ----------------

  let drag: ResizeDrag | null = null;

  // 各列参与"表格最小宽"的像素和。只有拖拽中的列取实时值（此刻覆盖值还没提交），
  // 松手后覆盖值生效、表达式自然一致——其余调用点传空 Map 即全按定义/下限计。
  // 弹性/百分比列按 MIN_COL_WIDTH 下限计：弹性列的当前渲染宽是 min-width 的产物而非来源，
  // 纳入会形成正反馈把撑大的宽度固化（重置缩不回，pitfalls ㉚）
  function totalWidth(widths: Map<string, number>): number {
    let sum = options.leadColumnWidth();
    for (const c of options.columns()) {
      const live = widths.get(c.key);
      sum += Math.round(live ?? definedPx(c) ?? MIN_COL_WIDTH);
    }
    return sum;
  }

  // 无弹性列（全部定宽）：width = 各列之和（横向滚动消化，拖拽不被浏览器按比例"回弹"）；
  // 有弹性列：width:100%（增量由弹性列吸收），min-width 恒等于"各列宽之和（弹性列按下限）"
  function syncTableWidth(widths: Map<string, number>) {
    const table = tableEl.value;
    if (!table) return;
    const sum = totalWidth(widths);
    table.style.minWidth = `${sum}px`;
    if (options.columns().some((c) => options.widthOf(c) == null)) {
      table.style.width = '';
      return;
    }
    table.style.width = `${sum}px`;
  }

  // 可见列集合变化（显隐/顺序/列定义增删）后重判定总宽的钉住/放开；immediate 兼做挂载首跑
  watch(
    options.columns,
    () => void nextTick(() => syncTableWidth(new Map())),
    { immediate: true },
  );

  // ---------------- 拖拽会话 ----------------

  // Shift 邻列补偿的受偿列：优先右侧邻列（定义了宽度的），否则左侧；两侧都无定宽列则无补偿
  function neighborOf(col: ProColumn): ProColumn | null {
    const cols = options.columns();
    const idx = cols.findIndex((c) => c.key === col.key);
    if (idx < 0) return null;
    const next = cols[idx + 1];
    if (next && definedPx(next) != null) return next;
    const prev = cols[idx - 1];
    if (prev && definedPx(prev) != null) return prev;
    return null;
  }

  // 指针事件 + setPointerCapture：鼠标/触屏统一，拖出表头仍持续跟踪；pointermove 经 rAF 合帧后
  // 直写 <col>（补偿模式双列同写，总宽恒定）
  function onResizeStart(e: PointerEvent, col: ProColumn) {
    if (drag || col.resizable === false || e.button !== 0) return;
    const colEl = colEls.get(col.key);
    const handle = e.currentTarget as HTMLElement | null;
    if (!colEl || !handle) return;
    e.preventDefault();
    const widths = new Map(options.columns().map((c) => [c.key, pixelWidth(c)] as const));
    const startWidth = widths.get(col.key) ?? MIN_COL_WIDTH;
    // 未定宽/百分比列先物化为 px，之后的增量才有确定基准
    colEl.style.width = `${startWidth}px`;
    // Shift 补偿仅在拖拽发起时按住 Shift 才启用（会话中不切换，避免语义漂移）
    const shiftMode = e.shiftKey;
    const neighbor = shiftMode ? neighborOf(col) : null;
    const neighborEl = neighbor ? (colEls.get(neighbor.key) ?? null) : null;
    let neighborStartWidth = 0;
    if (neighbor && neighborEl) {
      neighborStartWidth = widths.get(neighbor.key) ?? MIN_COL_WIDTH;
      neighborEl.style.width = `${neighborStartWidth}px`;
    }
    drag = {
      col,
      neighbor: neighbor && neighborEl ? neighbor : null,
      colEl,
      neighborEl,
      handle,
      startX: e.clientX,
      startWidth,
      neighborStartWidth,
      delta: 0,
      raf: 0,
      widths,
    };
    handle.classList.add('is-resizing');
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', onResizeMove);
    handle.addEventListener('pointerup', onResizeEnd);
    handle.addEventListener('pointercancel', onResizeEnd);
  }

  function onResizeMove(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    d.delta = e.clientX - d.startX;
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      d.raf = 0;
      if (drag !== d) return;
      const width = clampWidth(d.col, d.startWidth + d.delta);
      d.colEl.style.width = `${width}px`;
      d.widths.set(d.col.key, width);
      // 邻列补偿：受偿列让出/收回等量宽度（各自钳下限），表格总宽不变
      if (d.neighbor && d.neighborEl) {
        const neighborWidth = clampWidth(d.neighbor, d.neighborStartWidth - d.delta);
        d.neighborEl.style.width = `${neighborWidth}px`;
        d.widths.set(d.neighbor.key, neighborWidth);
        resizeState.value = { key: d.col.key, width };
        syncTableWidth(d.widths);
        return;
      }
      resizeState.value = { key: d.col.key, width };
      syncTableWidth(d.widths);
    });
  }

  function onResizeEnd() {
    const d = drag;
    if (!d) return;
    drag = null;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.handle.classList.remove('is-resizing');
    d.handle.removeEventListener('pointermove', onResizeMove);
    d.handle.removeEventListener('pointerup', onResizeEnd);
    d.handle.removeEventListener('pointercancel', onResizeEnd);
    // 未真正拖动（如双击前的单击）：不产生覆盖值，物化的内联宽度还原为定义值
    if (Math.abs(d.delta) < 1) {
      d.colEl.style.width = options.widthOf(d.col) ?? '';
      if (d.neighborEl) d.neighborEl.style.width = options.widthOf(d.neighbor!) ?? '';
      resizeState.value = null;
      syncTableWidth(d.widths);
      return;
    }
    const width = clampWidth(d.col, d.startWidth + d.delta);
    const entries: Record<string, number> = { [d.col.key]: width };
    d.colEl.style.width = `${width}px`;
    d.widths.set(d.col.key, width);
    if (d.neighbor && d.neighborEl) {
      const neighborWidth = clampWidth(d.neighbor, d.neighborStartWidth - d.delta);
      entries[d.neighbor.key] = neighborWidth;
      d.neighborEl.style.width = `${neighborWidth}px`;
      d.widths.set(d.neighbor.key, neighborWidth);
    }
    options.commitWidths(entries);
    resizeState.value = null;
    syncTableWidth(d.widths);
  }

  // ---------------- 双击：自适应内容宽 / Shift+双击重置 ----------------

  // canvas measureText 量宽：表头 + 各行展示文本的最大宽度 + 格距，钳 [minWidth, AUTOSIZE_MAX]。
  // 字体取表格计算样式（与渲染一致）；文本样本由皮肤提供（slot 列通常只有表头）
  function measureAutoSize(col: ProColumn): number {
    const table = tableEl.value;
    const texts = options.contentTexts(col);
    if (!table || !texts.length) return clampWidth(col, pixelWidth(col));
    const style = getComputedStyle(table);
    const font = `${style.fontSize} ${style.fontFamily}`;
    const ctx = autosizeCanvas()?.getContext('2d');
    let max = 0;
    if (ctx) {
      ctx.font = font;
      for (const t of texts) max = Math.max(max, ctx.measureText(t).width);
    }
    if (max <= 0) return clampWidth(col, pixelWidth(col));
    const pad = parseFloat(style.getPropertyValue('--pt-cell-pad-x')) || 8;
    return Math.min(AUTOSIZE_MAX, Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.ceil(max + pad * 2 + 2)));
  }

  let canvasEl: HTMLCanvasElement | null = null;
  function autosizeCanvas(): HTMLCanvasElement | null {
    if (!canvasEl) {
      try {
        canvasEl = document.createElement('canvas');
      } catch {
        return null;
      }
    }
    return canvasEl;
  }

  // 双击手柄：自适应内容宽（提交进覆盖值，持久化随引擎订阅落盘）；
  // Shift+双击：清除覆盖值回列定义宽（弹性列回均分）
  function onHandleDblclick(e: MouseEvent, col: ProColumn) {
    if (e.shiftKey) {
      const colEl = colEls.get(col.key);
      if (colEl) colEl.style.width = options.widthOf(col) ?? '';
      options.resetWidth(col.key);
      void nextTick(() => syncTableWidth(new Map()));
      return;
    }
    const width = measureAutoSize(col);
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => syncTableWidth(new Map()));
  }

  // ---------------- 键盘微调（ARIA separator 模式）----------------

  // ←/→ 微调 ±2px（Shift ±10px）：提交进覆盖值。焦点保持在手柄上（连续调整）
  function onHandleKeydown(e: KeyboardEvent, col: ProColumn) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const step = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 2);
    const width = clampWidth(col, pixelWidth(col) + step);
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => syncTableWidth(new Map()));
  }

  return {
    resizeState,
    setColEl,
    onResizeStart,
    onHandleDblclick,
    onHandleKeydown,
  };
}
