import { nextTick, watch, type Ref } from 'vue';
import type { ProColumn } from './types';

// 一次拖拽会话的瞬时状态（不进响应式：拖拽期间直写 DOM，Vue 状态零变动；松手才提交引擎）
interface ResizeDrag {
  col: ProColumn;
  // Shift 邻列补偿模式的受偿列（总宽不变，AG Grid colResizeDefault:'shift' 同款）；null = 只改本列
  neighbor: ProColumn | null;
  colEl: HTMLTableColElement;
  neighborEl: HTMLTableColElement | null;
  handle: HTMLElement;
  // 右固定列的左缘手柄：拖拽方向取反（拖左=加宽，AG Grid normaliseResizeAmount 同款）
  inverted: boolean;
  startX: number;
  startWidth: number;
  neighborStartWidth: number;
  delta: number;
  raf: number;
  // 拖拽开始时各列的像素宽快照（供总宽地板累加）
  widths: Map<string, number>;
}

const MIN_COL_WIDTH = 60;
// 双击自适应的宽度上限（防止超长文本把列撑到离谱；AG Grid 同款护栏）
const AUTOSIZE_MAX = 480;
// 固定列调宽上限的"中心区地板"（AG Grid ResizeFeature 原值）：左固定Σ+右固定Σ+增量 ≤ 容器−50
export const PIN_CENTER_FLOOR = 50;

// canvas 量宽（measureAutoSize）的字体串取自计算样式，但 webfont 未就绪时 canvas 会**静默**
// 回退后备字体：Inter 与回退栈的数字宽差 ~10%（实测 "2026-10-08" 14px：Inter 79.49 / 回退
// 71.57），量出的列宽因此差 8px 档。首启列宽基线落在回退窗口时，整表文字横移、同码跨跑像素
// 漂移（sale-list 34032px 视觉 flake 根因，2026-10-17 定位：把字体响应推迟 2.5s 即 100% 复现）。
// 故量宽前显式按同一字体串 load 一次并等 fonts.ready——字体缺失/加载失败时 ready 同样 resolve
// （量宽落回后备字体），不会永久挂起。量宽入口只此一条链（首启基线/双击/面板自适应），
// 双击与面板路径天然发生在字体就绪之后，故只需首启基线前置。
export async function whenFontReady(el: Element | null): Promise<void> {
  const fonts = document.fonts;
  if (!fonts || !el) return;
  const style = getComputedStyle(el);
  const spec = `${style.fontSize} ${style.fontFamily}`;
  await Promise.all([fonts.load(spec).catch(() => undefined), fonts.ready]);
}

// 列宽拖拽（Pointer Events + rAF 直写 <col>，行业最舒服基线的实现层）：
// - 拖拽期间零 Vue 状态抖动（直写 col 元素宽度），松手提交进引擎 columnSizing（静止源）
// - AG Grid 默认模式：拖拽只动本列，其他列纹丝不动——总宽增减由容器余量与横向滚动条消化
//   （余量承接者是 auto 列：弹性列或皮肤渲染的合成填充列，见 applyTableLayout）；
//   Shift+拖拽 = 邻列补偿（总宽不变，AG Grid colResizeDefault:'shift' 同款）
// - 双击 = 自适应内容宽（canvas measureText 量表头 + 各行文本，AG Grid/MUI/Excel 共识）；
//   Shift+双击 = 重置回列定义宽度
// - 手柄可聚焦 + ←→ 键盘微调（±2px，Shift ±10px，WAI-ARIA separator 模式）
// - 表格总宽不变式：总宽 = max(容器宽, Σ列宽)，min-width = Σ 托底、width 放开（CSS 100%）。
//   余量必须落在 auto 列上——fixed 布局对"列宽和 < 表宽"的分配是实现定义行为，缺 auto 列
//   时浏览器按比例摊会把实际列宽摊离声明值、sticky 偏移随之错位
export function useColumnResize(options: {
  columns: () => ProColumn[];
  leadColumnWidth: () => number;
  tableEl: Ref<HTMLTableElement | null>;
  containerEl: Ref<HTMLDivElement | null>;
  widthOf: (col: ProColumn) => string | undefined;
  // 常驻填充列的 <col> 句柄：宽度由 applyTableLayout 命令式切换（0px 让位 / auto 接管），
  // 元素无 :style 绑定、不经重渲染（坑㊿/51 防线）——吸收者恒在，拖弹性列全程无空白
  fillerEl: Ref<HTMLTableColElement | null>;
  // 固定列判定：固定列调宽受 pinned-width cap 约束（AG Grid 原公式，见 pinnedCapFor）
  pinnedOf: (col: ProColumn) => boolean;
  commitWidths: (entries: Record<string, number>) => void;
  resetWidth: (key: string) => void;
  // 自适应量宽的文本样本（表头 + 当前可见行的展示文本；slot 列消费方自理时仅表头）
  contentTexts: (col: ProColumn) => string[];
  // 表格总宽每次落定后的同步派生钩子（滚动边界态/阴影重算——谁改宽度谁负责同帧收敛，
  // 不依赖 scroll 事件与 ResizeObserver 的送达时机）
  onLayoutChange?: () => void;
  // 拖拽帧回调（live 宽度快照）：皮肤用它直写同侧后续固定列的 sticky 偏移（实时跟随）
  onDragFrame?: (widths: Map<string, number>) => void;
}) {
  const { tableEl } = options;

  // ---------------- 宽度解析 ----------------

  // 列定义宽的 px 数值（含覆盖值）；百分比/未定宽返回 undefined
  function definedPx(col: ProColumn): number | undefined {
    const w = options.widthOf(col);
    const n = w?.endsWith('px') ? Number.parseFloat(w) : Number.NaN;
    return Number.isFinite(n) ? n : undefined;
  }

  // 未定宽列的渲染宽：<col> 无布局盒（getBoundingClientRect 恒 0），从同列序的表头单元格量。
  // 弹性列的渲染宽含吸收的余量，物化必须以所见为准（否则拖弹性列瞬间跳下限宽）
  function renderedWidthOf(key: string): number {
    const colEl = colEls.get(key);
    const table = tableEl.value;
    const group = colEl?.parentElement;
    if (!colEl || !table || !group) return MIN_COL_WIDTH;
    const ths = table.querySelectorAll<HTMLTableCellElement>('thead th');
    const th = ths[Array.prototype.indexOf.call(group.children, colEl)];
    const w = th?.getBoundingClientRect().width ?? 0;
    return w > 0 ? Math.round(w) : MIN_COL_WIDTH;
  }

  // 列的像素宽：px 定义直接取数（精确值）；未定宽/百分比列取当前渲染宽（物化基准 = 所见）
  function pixelWidth(col: ProColumn): number {
    return definedPx(col) ?? renderedWidthOf(col.key);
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

  // 各列参与"表格最小宽"的像素和：拖拽中的列取实时值，弹性列按声明地板计——它的渲染宽
  // 是撑开后的余量而非来源，纳入会让地板虚高（拖宽增量吃不掉余量、重置缩不回，pitfalls ㉚）；
  // 拖拽发起列例外（它刚物化的基准值必须如实计入）
  function totalWidth(widths: Map<string, number>, excludeKey: string | null): number {
    let sum = options.leadColumnWidth();
    for (const c of options.columns()) {
      const asFloor = options.widthOf(c) == null && c.key !== excludeKey;
      const live = asFloor ? undefined : widths.get(c.key);
      sum += Math.round(live ?? definedPx(c) ?? MIN_COL_WIDTH);
    }
    return sum;
  }

  // 固定列调宽上限（AG Grid ResizeFeature 原公式）：左固定Σ + 右固定Σ ≤ 容器宽 − 50。
  // 返回本列当前可用最大宽（其余固定列按 live/定义宽计入）；非固定列不受限
  function pinnedCapFor(col: ProColumn, widths: Map<string, number> | null): number {
    if (!options.pinnedOf(col)) return Infinity;
    const cw = options.containerEl.value?.clientWidth ?? 0;
    if (cw <= 0) return Infinity;
    let others = 0;
    for (const c of options.columns()) {
      if (c.key === col.key || !options.pinnedOf(c)) continue;
      const live = widths?.get(c.key);
      others += Math.round(live ?? definedPx(c) ?? MIN_COL_WIDTH);
    }
    return Math.max(MIN_COL_WIDTH, cw - PIN_CENTER_FLOOR - others);
  }

  // min-width = Σ（弹性列按地板）托底：余量充足时 auto 列吃满、窗口收窄到余量耗尽即出
  // 滚动条（弹性列/填充列永远不会被压到声明地板以下）；溢出时 min-width 直接顶开总宽。
  //
  // 吸收者恒在（2026-10-04 二阶段，替代会话钉宽方案）：常驻填充列由本函数命令式切换——
  // 弹性列在场（未被拖）时 0px 让位，否则 auto 接管余量（全定宽，或拖唯一弹性列的会话：
  // 被拖列已物化 px、填充列实时吃余量——表格全程满宽无空白，松手前后零跳变）。填充 <col>
  // 无 :style 绑定，命令式写宽不经重渲染、不会被 patch 踩（坑㊿/51 防线）；空表瞬态无
  // 吸收者，width 钉 Σpx 防浏览器按比例摊
  function applyTableLayout(live: Map<string, number> | null, excludeKey: string | null) {
    const table = tableEl.value;
    if (!table) return;
    const cols = options.columns();
    const sum = totalWidth(live ?? new Map<string, number>(), excludeKey);
    table.style.minWidth = `${sum}px`;
    const elasticInDom = cols.some((c) => options.widthOf(c) == null && c.key !== excludeKey);
    const filler = options.fillerEl.value;
    if (filler) filler.style.width = elasticInDom ? '0px' : 'auto';
    table.style.width = cols.length > 0 ? '' : `${sum}px`;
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
  function onResizeStart(e: PointerEvent, col: ProColumn, inverted = false) {
    if (drag || col.resizable === false || e.button !== 0) return;
    const colEl = colEls.get(col.key);
    const handle = e.currentTarget as HTMLElement | null;
    if (!colEl || !handle) return;
    e.preventDefault();
    const widths = new Map(options.columns().map((c) => [c.key, pixelWidth(c)] as const));
    const startWidth = widths.get(col.key) ?? MIN_COL_WIDTH;
    // 未定宽/百分比列先物化为 px（基准 = 当前所见宽），之后的增量才有确定基准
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
      inverted,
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
    // 会话首帧布局：总宽地板换用实时快照（弹性列被拖时其物化值须如实计入）
    applyTableLayout(widths, col.key);
    options.onDragFrame?.(widths);
  }

  function onResizeMove(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    // 左缘手柄（右固定列）方向取反：拖左 = 加宽
    d.delta = (e.clientX - d.startX) * (d.inverted ? -1 : 1);
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      d.raf = 0;
      if (drag !== d) return;
      // 固定列受 pinned cap 钳制（AG Grid 同款：到上限即停，非固定列 Infinity 不受限）
      const width = clampWidth(d.col, Math.min(d.startWidth + d.delta, pinnedCapFor(d.col, d.widths)));
      d.colEl.style.width = `${width}px`;
      d.widths.set(d.col.key, width);
      // 邻列补偿：受偿列让出/收回等量宽度（各自钳下限与 cap），表格总宽不变
      if (d.neighbor && d.neighborEl) {
        const neighborWidth = clampWidth(
          d.neighbor,
          Math.min(d.neighborStartWidth - d.delta, pinnedCapFor(d.neighbor, d.widths)),
        );
        d.neighborEl.style.width = `${neighborWidth}px`;
        d.widths.set(d.neighbor.key, neighborWidth);
      }
      applyTableLayout(d.widths, d.col.key);
      options.onDragFrame?.(d.widths);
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
      relayout();
      return;
    }
    const width = clampWidth(d.col, Math.min(d.startWidth + d.delta, pinnedCapFor(d.col, d.widths)));
    const entries: Record<string, number> = { [d.col.key]: width };
    d.colEl.style.width = `${width}px`;
    d.widths.set(d.col.key, width);
    if (d.neighbor && d.neighborEl) {
      const neighborWidth = clampWidth(
        d.neighbor,
        Math.min(d.neighborStartWidth - d.delta, pinnedCapFor(d.neighbor, d.widths)),
      );
      entries[d.neighbor.key] = neighborWidth;
      d.neighborEl.style.width = `${neighborWidth}px`;
      d.widths.set(d.neighbor.key, neighborWidth);
    }
    options.commitWidths(entries);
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
    autosizeColumn(col);
  }

  // 单列自适应终值：量宽受固定区 cap 钳制（AG Grid 语义：固定总宽不得越过容器 − 50）；
  // slot 列只放不收——文本量宽量不到自绘内容（按钮/链接），下限 = 当前实际渲染宽，防收窄
  // 裁内容（双击/面板菜单/全部自适应/首启基线同一保护）
  function autosizeValueOf(col: ProColumn, widths: Map<string, number> | null): number {
    let width = Math.min(measureAutoSize(col), pinnedCapFor(col, widths));
    if (col.slot) width = Math.max(width, pixelWidth(col));
    return clampWidth(col, width);
  }

  // 单列自适应（面板行菜单入口；与双击手柄同语义同钳制同落盘）
  function autosizeColumn(col: ProColumn): void {
    const width = autosizeValueOf(col, null);
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => relayout());
  }

  // 全部可见列自适应（面板头部入口，AG Grid autosizeAllColumns 同款）：先中心列后固定列
  // 两遍——固定列的 cap 须按其他列的**新宽**判定（逐列独立判会共同越过固定区上限）
  function autosizeAll(): void {
    const widths = new Map<string, number>();
    for (const col of options.columns()) {
      if (options.pinnedOf(col)) continue;
      widths.set(col.key, autosizeValueOf(col, widths));
    }
    for (const col of options.columns()) {
      if (widths.has(col.key)) continue;
      widths.set(col.key, autosizeValueOf(col, widths));
    }
    options.commitWidths(Object.fromEntries(widths));
    void nextTick(() => relayout());
  }

  // ---------------- 键盘微调（ARIA separator 模式）----------------

  // ←/→ 微调 ±2px（Shift ±10px）：提交进覆盖值。焦点保持在手柄上（连续调整）。
  // 左缘手柄（右固定列）方向镜像：← 加宽 → 收窄（与拖拽取反语义一致）
  function onHandleKeydown(e: KeyboardEvent, col: ProColumn, inverted = false) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const sign = (e.key === 'ArrowRight' ? 1 : -1) * (inverted ? -1 : 1);
    const step = sign * (e.shiftKey ? 10 : 2);
    const width = clampWidth(col, Math.min(pixelWidth(col) + step, pinnedCapFor(col, null)));
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => relayout());
  }

  return {
    setColEl,
    onResizeStart,
    onHandleDblclick,
    onHandleKeydown,
    relayout,
    // 面板入口（行菜单/头部按钮）与首启基线复用（量宽同源：双击/菜单/全部/基线一条链）
    autosizeValueOf,
    autosizeColumn,
    autosizeAll,
  };
}
