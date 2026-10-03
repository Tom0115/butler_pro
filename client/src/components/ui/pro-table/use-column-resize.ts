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
// - 表格总宽不变式（antd 模式）：总宽 = max(容器宽, Σ列宽)。欠溢出的余量由唯一吸收列显式
//   吃掉——fixed 布局对"列宽和 < 表宽"的分配是实现定义行为，交给浏览器摊会把实际列宽摊离
//   声明值、sticky 偏移随之错位；弹性列在场时弹性列天然就是吸收列（width:auto）
export function useColumnResize(options: {
  columns: () => ProColumn[];
  leadColumnWidth: () => number;
  tableEl: Ref<HTMLTableElement | null>;
  containerEl: Ref<HTMLDivElement | null>;
  widthOf: (col: ProColumn) => string | undefined;
  // 拖拽/双击提交的覆盖值：吸收列挑选避开用户明确调过宽的列（调过的宽度不该再被弹性化）
  overrideOf: (col: ProColumn) => number | undefined;
  // 固定列判定：吸收列不能是固定列——固定列宽度是 sticky 偏移的输入，不能随容器浮动
  pinnedOf: (col: ProColumn) => boolean;
  commitWidths: (entries: Record<string, number>) => void;
  resetWidth: (key: string) => void;
  // 自适应量宽的文本样本（表头 + 当前可见行的展示文本；slot 列消费方自理时仅表头）
  contentTexts: (col: ProColumn) => string[];
  // 表格总宽每次落定后的同步派生钩子（滚动边界态/阴影重算——谁改宽度谁负责同帧收敛，
  // 不依赖 scroll 事件与 ResizeObserver 的送达时机）
  onLayoutChange?: () => void;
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

  // 列的像素宽：px 定义直接取数；百分比/未定宽/吸收列（渲染宽含吸收的余量，定义值会小于
  // 所见）从当前渲染尺寸物化
  function pixelWidth(col: ProColumn): number {
    if (definedPx(col) != null && col.key !== absorberKey.value) return definedPx(col)!;
    return colEls.get(col.key)?.getBoundingClientRect().width ?? MIN_COL_WIDTH;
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

  // ---------------- 表格总宽（唯一写口 applyTableLayout）----------------

  let drag: ResizeDrag | null = null;

  // 吸收列：全定宽且表格欠溢出（Σ < 容器宽）时唯一 width:auto 的列，吃掉容器余量让表格
  // 撑满 100%——右固定列因此永不脱离容器右缘。有弹性列的页面不需要它（弹性列天然承担）。
  // 状态进响应式：渲染的 col 宽度绑定经 colWidthOf 读它——patchStyle 对 style 属性是无条件
  // 重写（无逐属性比对），绑定不感知吸收列的话任何重渲染都会把直写的 auto 拉回 px（坑㊿
  // 家族）；拖拽会话中抑制 ref 变更（避免吸收列切换触发重渲染打断直写跟手），松手 relayout 补记
  const absorberKey = ref<string | null>(null);

  // 列宽绑定值（渲染唯一真源）：吸收列 'auto'，其余引擎 widthOf
  function colWidthOf(col: ProColumn): string | undefined {
    return col.key === absorberKey.value ? 'auto' : options.widthOf(col);
  }

  // 各列参与"表格最小宽"的像素和。拖拽中的列取实时值；吸收列与弹性列按声明值计地板
  // （它们的渲染宽是撑开后的余量而非来源，纳入会让地板虚高——拖宽增量吃不掉余量、
  // 重置缩不回，pitfalls ㉚）；拖拽发起列例外（它刚物化的基准值必须如实计入）
  function totalWidth(widths: Map<string, number>, floorKey: string | null, excludeKey: string | null): number {
    let sum = options.leadColumnWidth();
    for (const c of options.columns()) {
      const asFloor =
        c.key === absorberKey.value ||
        c.key === floorKey ||
        (options.widthOf(c) == null && c.key !== excludeKey);
      const live = asFloor ? undefined : widths.get(c.key);
      sum += Math.round(live ?? definedPx(c) ?? MIN_COL_WIDTH);
    }
    return sum;
  }

  // 吸收列挑选：从可见列尾端起倒着找，跳过固定列/排除列（拖拽中的列要精确跟手不能弹性）/
  // 尚无 <col> 句柄的列；优先无覆盖值的列（用户没调过的宽度才适合拿去弹性）
  function pickAbsorber(excludeKey: string | null): ProColumn | null {
    let fallback: ProColumn | null = null;
    const cols = options.columns();
    for (let i = cols.length - 1; i >= 0; i--) {
      const c = cols[i];
      if (c.key === excludeKey || options.pinnedOf(c) || !colEls.has(c.key)) continue;
      if (!fallback) fallback = c;
      if (options.overrideOf(c) == null) return c;
    }
    return fallback;
  }

  // 吸收列 DOM 状态切换。protectKey = 跳过还原的列（拖拽发起列刚物化的宽度不能被声明值覆盖）
  function restoreAbsorber(protectKey: string | null) {
    const key = absorberKey.value;
    if (!key || key === protectKey) return;
    const el = colEls.get(key);
    const col = options.columns().find((c) => c.key === key);
    if (el && col) el.style.width = options.widthOf(col) ?? '';
    if (!drag) absorberKey.value = null;
  }

  function setAbsorber(col: ProColumn, protectKey: string | null) {
    const el = colEls.get(col.key);
    if (!el) return;
    if (absorberKey.value === col.key) {
      el.style.width = 'auto';
      return;
    }
    restoreAbsorber(protectKey);
    el.style.width = 'auto';
    if (!drag) absorberKey.value = col.key;
  }

  // - 弹性列在场（未被拖拽排除）：width:''（CSS 100%），余量天然由弹性列吸收
  // - 全定宽欠溢出（容器 > Σ）：指定吸收列吃余量、表格撑满 100%；拖拽中也是如此——被拖
  //   列始终精确 px，增量/减量先被吸收列的余量吸收，余量耗尽才出滚动条（无跳变）
  // - 全定宽溢出，或全固定这类无吸收列的退化场景：width = Σpx 精确钉住
  // - min-width 恒为 Σ（吸收/弹性列按声明地板计）：窗口收窄到余量耗尽即出滚动条，
  //   吸收列永远不会被压到声明宽以下
  function applyTableLayout(live: Map<string, number> | null, excludeKey: string | null) {
    const table = tableEl.value;
    if (!table) return;
    const widths = live ?? new Map<string, number>();
    const hasFlex = options
      .columns()
      .some((c) => options.widthOf(c) == null && c.key !== excludeKey);
    let sum = totalWidth(widths, null, excludeKey);
    let target: ProColumn | null = null;
    if (!hasFlex) {
      const cw = options.containerEl.value?.clientWidth ?? 0;
      if (cw > sum + 0.5) {
        target = pickAbsorber(excludeKey);
        if (target) sum = totalWidth(widths, target.key, excludeKey);
      }
    }
    table.style.minWidth = `${sum}px`;
    if (target) {
      setAbsorber(target, excludeKey);
      table.style.width = '';
    } else {
      restoreAbsorber(excludeKey);
      table.style.width = hasFlex ? '' : `${sum}px`;
    }
    options.onLayoutChange?.();
  }

  // 静止态重排（列集/容器尺寸/宽度提交后的收敛口）；拖拽会话中不跑（逐帧 applyTableLayout 全权负责）
  function relayout() {
    if (drag) return;
    applyTableLayout(null, null);
  }

  // 可见列集合变化（显隐/顺序/列定义增删）后重收敛；immediate 兼做挂载首跑
  watch(
    options.columns,
    () => void nextTick(() => relayout()),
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
    // 未定宽/百分比/吸收列先物化为 px，之后的增量才有确定基准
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
    // 会话首帧布局：被拖列若是吸收列，此刻把吸收职责移交给其他列（本列保持精确跟手）
    applyTableLayout(widths, col.key);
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
        applyTableLayout(d.widths, d.col.key);
        return;
      }
      resizeState.value = { key: d.col.key, width };
      applyTableLayout(d.widths, d.col.key);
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
      relayout();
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
    relayout();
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
      void nextTick(() => relayout());
      return;
    }
    const width = measureAutoSize(col);
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => relayout());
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
    void nextTick(() => relayout());
  }

  return {
    resizeState,
    setColEl,
    colWidthOf,
    onResizeStart,
    onHandleDblclick,
    onHandleKeydown,
    relayout,
  };
}
