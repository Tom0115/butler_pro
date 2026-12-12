import { computed, nextTick, onMounted, watch, type ComputedRef, type Ref } from 'vue';
import { useColumnResize, whenFontReady, PIN_CENTER_FLOOR } from './use-column-resize';
import type { ProColumn } from './types';

/**
 * 列工程抽屉：手柄归属、欠溢出填充列、拖宽装配、首启自适应基线、拖拽帧 sticky 直写、
 * 面板三分区与固定 cap 守卫。DOM 句柄与引擎由 ProTable 注入——本模块只管"列怎么排"。
 */
export interface ColumnLayoutEngine {
  pinOf: (key: string) => 'start' | 'end' | false;
  widthOf: (col: ProColumn) => string | undefined;
  commitWidths: (entries: Record<string, number>) => void;
  resetWidth: (key: string) => void;
  setBaselineWidths: (entries: Record<string, number>) => void;
  panelColumns: Ref<Array<{ col: ProColumn; pinned: string | false }>>;
  togglePin: (key: string, pos: 'start' | 'end' | null) => void;
  applyPanelLayout: (zones: { start: string[]; center: string[]; end: string[] }) => void;
  resetColumns: () => void;
}

export function useColumnLayout(options: {
  columns: ComputedRef<ProColumn[]>;
  engine: ColumnLayoutEngine;
  data: () => readonly unknown[];
  /** 取展示文本（惰性——调用点在拖宽/自适应期，晚于 setup） */
  cellText: () => (row: never, col: ProColumn) => string;
  tableEl: Ref<HTMLTableElement | null>;
  wrapEl: Ref<HTMLDivElement | null>;
  leadWidthPx: ComputedRef<number>;
  showSelCol: boolean;
  showIdxCol: boolean;
  isEntry: boolean;
  autoBaseline: boolean;
  /** 总宽落定后的同帧派生（滚动边界态）——惰性取用：hook 晚于本模块完成装配 */
  onLayoutChange: () => () => void;
}) {
  const { columns, engine, tableEl, wrapEl, leadWidthPx } = options;

  // 表格外缘（首列左缘）不是列边界，不放手柄
  const firstColKey = computed(() => columns.value[0]?.key ?? null);

  // 手柄归属（AG Grid v36 源码语义）：非右固定列恒有右缘手柄——末列也不例外（源码 resize
  // 元素每列都在、唯一隐藏条件 resizable:false，无末列抑制；早期"末列右缘不挂"是 MUI/antd
  // 派遗留，造成取消固定后的末列无任何调宽入口的功能死角，2026-10-03 修正）；右固定列手柄
  // 挂左缘且方向取反（.ag-grid-pinned-right-cells 定位规则同构，非首列）
  const isEndPinned = (col: ProColumn) => engine.pinOf(col.key) === 'end';

  // 末列（非右固定）：手柄钳制为全内置（is-last）——单表结构里绝对定位外伸会计入可滚动
  // 区域，骑界 3px 会把 scrollWidth 撑大、滚到最右时表格右缘与滚动条间留 3px 白缝
  const lastColKey = computed(() => {
    const cols = columns.value;
    return cols.length ? cols[cols.length - 1]!.key : null;
  });

  // 缝两侧手柄各归其半（seam split，2026-10-04 用户复现拖拽冲突）：中心↔右固定的缝上住着
  // 两把手柄，两侧各骑界 ±3 → 命中区重叠 6px，右固定表头 z3 全胜致中心列仅剩 2px 有效区。
  // 修法：右邻是右固定列的右缘手柄收进本列（is-seam，右缘 left…同 is-last 的 right:0 家族），
  // 左缘手柄一律收进本列——缝处 16px 交互带左右各 8px 零重叠
  const nextColIsEndPinned = (col: ProColumn) => {
    const cols = columns.value;
    const i = cols.findIndex((c) => c.key === col.key);
    return i >= 0 && i + 1 < cols.length && engine.pinOf(cols[i + 1]!.key) === 'end';
  };

  function hasHandle(col: ProColumn): boolean {
    if (col.resizable === false) return false;
    return !isEndPinned(col) || col.key !== firstColKey.value;
  }

  function handleAriaLabel(col: ProColumn): string {
    return isEndPinned(col)
      ? `调整「${col.title}」列宽（左缘手柄：向左拖加宽；双击自适应，Shift+双击重置）`
      : `调整「${col.title}」列宽（拖拽；双击自适应，Shift+双击重置）`;
  }

  // 欠溢出填充列（AG Grid 空白区等价）：**常驻**一根无名列承接容器余量——数据列恒精确 px
  // （拖谁谁动，其他列纹丝不动），右固定列恒贴右缘。宽度由 applyTableLayout 命令式切换：
  // 弹性列在场（未被拖）时 0px 让位（弹性列是页面显式声明的 flex，AG Grid flex 同义），
  // 否则 auto 接管——含拖唯一弹性列的会话（被拖列已物化 px，填充列实时吃余量，拖拽全程
  // 满宽无空白、松手前后零跳变）。常驻 + 无 :style 绑定 = 命令式写宽不经重渲染（坑㊿/51）
  const fillerColEl = ref<HTMLTableColElement | null>(null);
  function setFillerColEl(el: unknown) {
    fillerColEl.value = (el as HTMLTableColElement | null) ?? null;
  }
  // 填充列位置：首个右固定列之前（无右固定列则在行尾）——AG Grid 空白区总在滚动视口内、
  // 固定容器之外
  const fillerAfterKey = computed(() => {
    const cols = columns.value;
    const i = cols.findIndex((c) => engine.pinOf(c.key) === 'end');
    const idx = i < 0 ? cols.length - 1 : i - 1;
    return idx >= 0 ? cols[idx]!.key : null;
  });
  // 填充格在行内的槽位（列序）：其后的列（右固定组）实际 cellIndex 恒 +1——双击落点与
  // 拖拽帧 sticky 直写的换算都据此恒定计入（旧版按 renderFiller 条件判定，全定宽 + 右固定
  // 组合下拖拽帧直写差一格的潜伏错位一并收口）
  const fillerSlotIdx = computed(() => {
    const cols = columns.value;
    return cols.findIndex((c) => c.key === fillerAfterKey.value);
  });

  // 自适应量宽的文本样本：表头 + 可见行的展示文本（slot 列消费方自理，仅表头）
  function contentTexts(col: ProColumn): string[] {
    const texts = [col.title];
    const read = options.cellText();
    for (const r of options.data()) {
      const t = read(r as never, col);
      if (t) texts.push(t);
    }
    return texts;
  }

  const resize = useColumnResize({
    columns: () => columns.value,
    leadColumnWidth: () => leadWidthPx.value,
    tableEl,
    containerEl: wrapEl,
    widthOf: engine.widthOf,
    fillerEl: fillerColEl,
    pinnedOf: (col) => engine.pinOf(col.key) !== false,
    commitWidths: engine.commitWidths,
    resetWidth: engine.resetWidth,
    contentTexts,
    // 总宽落定后的同帧派生：滚动边界态（左右固定列阴影开关）跟着收敛，不赌 RO 送达时机
    onLayoutChange: () => options.onLayoutChange()(),
    // 拖拽帧回调：同侧后续固定列 sticky 偏移实时跟随（见 syncStickyOnDragFrame）
    onDragFrame: syncStickyOnDragFrame,
  });

  // 首启自适应基线（display，2026-10-09）：首次数据到手后一次性计算——对定宽列（弹性列
  // 本来就按余量自适应，不物化）走 autosizeValueOf 同一条量宽链（slot 只放不收、固定区
  // cap 同守卫）。引擎侧再兜一层"有覆盖值的列跳过"（用户意愿绝对优先）；基线是内存层，
  // 不落盘不污染 isAtDefault，刷新后随数据形态重算。时机 = 挂载后（量宽链要读 tableEl 的
  // 计算样式，setup 期 immediate 跑会降级回定义宽）+ 数据首非空（异步数据 watch 兜），
  // 且**字体就绪后**才量宽（回退字体量出的列宽会固化，见 whenFontReady）
  let baselineApplied = false;
  // 卸载标志：首启基线改为等字体就绪后量宽，回调可能落在卸载之后
  let disposed = false;
  // 面板重置后的基线重建入口（仅 display+autoBaseline 有基线层；entry 表重置=纯定义宽即出厂态）
  let rebuildBaseline: (() => void) | null = null;
  if (!options.isEntry && options.autoBaseline) {
    const applyBaseline = () => {
      if (baselineApplied || !options.data().length) return;
      baselineApplied = true;
      void whenFontReady(tableEl.value).then(() => {
        if (disposed) return;
        const entries: Record<string, number> = {};
        for (const col of columns.value) {
          if (col.width == null || col.width === '') continue;
          // lockWidth：定义宽即最终宽，不参与量宽（有限枚举列，见 ProColumn.lockWidth）
          if (col.lockWidth) continue;
          entries[col.key] = resize.autosizeValueOf(col, null);
        }
        if (Object.keys(entries).length) {
          engine.setBaselineWidths(entries);
          void nextTick(() => resize.relayout());
        }
      });
    };
    // 重置后重建基线：解除一次性标志立即重算（出厂态 = 基线态，防重置/刷新两种模式）
    rebuildBaseline = () => {
      baselineApplied = false;
      applyBaseline();
    };
    onMounted(() => {
      applyBaseline();
      watch(options.data, applyBaseline);
    });
  }

  // 面板列宽入口：单列/全部自适应（与双击手柄同一条链）
  function onPanelAutosize(key: string) {
    const col = columns.value.find((c) => c.key === key);
    if (col) resize.autosizeColumn(col);
  }

  // 面板重置：四维度（显隐/顺序/固定/列宽覆盖）回出厂后**重建首启基线**再重收敛布局。
  // 重置的语义是"回到出厂态"，而出厂态 = 首启基线量宽（首次访问看到的就是它）而非纯
  // 定义宽——只清基线不重建会出现两种模式（重置=定义宽、刷新=基线量宽）。entry 表无
  // 基线层（rebuildBaseline 为 null）不受影响；min-width/填充列随新宽度链重算
  function onPanelReset() {
    engine.resetColumns();
    rebuildBaseline?.();
    void nextTick(() => resize.relayout());
  }

  // 拖拽帧内同侧固定列 sticky 偏移实时跟随：引擎偏移（getStart/getAfter）读静止源，拖 pin 列
  // 期间滞后到提交才对齐（AG Grid 是容器布局、邻列实时跟走）。与列宽直写同层补齐——每帧按
  // live 宽度直写后续 start 列的 left / 前置 end 列的 right；松手提交后响应式绑定重渲染回写
  // 最终值（patchStyle 无条件重写，坑 51），无需显式清理
  function syncStickyOnDragFrame(widths: Map<string, number>) {
    const table = tableEl.value;
    if (!table) return;
    const cols = columns.value;
    const lead = leadWidthPx.value;
    const idxBase = (options.showSelCol ? 1 : 0) + (options.showIdxCol ? 1 : 0);
    const slot = fillerSlotIdx.value;
    const liveW = (c: ProColumn) =>
      widths.get(c.key) ?? (Number.parseFloat(engine.widthOf(c) ?? '') || 60);
    // 填充格常驻行内：槽位之后的列（右固定组）实际 cellIndex 恒 +1
    const write = (colIdx: number, side: 'left' | 'right', px: number) => {
      const value = `${Math.round(px)}px`;
      const cellIdx = colIdx + idxBase + (colIdx > slot ? 1 : 0);
      for (const tr of table.rows) {
        const cell = tr.cells[cellIdx];
        if (cell) cell.style[side] = value;
      }
    };
    let acc = 0;
    cols.forEach((c, i) => {
      if (engine.pinOf(c.key) === 'start') {
        write(i, 'left', lead + acc);
        acc += liveW(c);
      }
    });
    acc = 0;
    for (let i = cols.length - 1; i >= 0; i--) {
      const c = cols[i]!;
      if (engine.pinOf(c.key) === 'end') {
        write(i, 'right', acc);
        acc += liveW(c);
      }
    }
  }

  // 面板固定守卫谓词（AG Grid pinned-width cap 同口径）：固定后总宽不得超过容器 − 50
  //（中心地板）。面板 @move 阶段拖入即拒与行菜单禁用态共用本谓词；隐藏列/无容器宽时无从
  // 判定则放行（与旧 onPanelPin 行为一致）
  function canPinColumn(key: string, _pos: 'start' | 'end'): boolean {
    const cw = wrapEl.value?.clientWidth ?? 0;
    const target = columns.value.find((c) => c.key === key);
    if (!target || cw <= 0) return true;
    let sum = Number.parseFloat(engine.widthOf(target) ?? '') || 60;
    for (const c of columns.value) {
      if (c.key === key || engine.pinOf(c.key) === false) continue;
      sum += Number.parseFloat(engine.widthOf(c) ?? '') || 60;
    }
    return sum <= cw - PIN_CENTER_FLOOR;
  }

  // 面板单列固定（行菜单通道）：cap 超限静默拒绝（与拖拽到上限即停同纪律）
  function onPanelPin(key: string, pos: 'start' | 'end' | null) {
    if (pos && !canPinColumn(key, pos)) return;
    engine.togglePin(key, pos);
  }

  // 面板三分区拖拽提交：@move 阶段 canPin 已拦，这里只兜拖拽途中容器收窄的竞态——pin 变化列
  // 复检 cap，超限者退回 center 尾（与 @move 拒绝的落点一致：留在未固定区）
  function onPanelLayout(zones: { start: string[]; center: string[]; end: string[] }) {
    const curPin = new Map(engine.panelColumns.value.map((c) => [c.col.key, c.pinned] as const));
    const start: string[] = [];
    const end: string[] = [];
    const bounced: string[] = [];
    for (const k of zones.start) {
      if (curPin.get(k) === 'start' || canPinColumn(k, 'start')) start.push(k);
      else bounced.push(k);
    }
    for (const k of zones.end) {
      if (curPin.get(k) === 'end' || canPinColumn(k, 'end')) end.push(k);
      else bounced.push(k);
    }
    engine.applyPanelLayout({ start, center: [...zones.center, ...bounced], end });
  }

  function dispose() {
    disposed = true;
  }

  return {
    resize,
    firstColKey,
    lastColKey,
    isEndPinned,
    nextColIsEndPinned,
    hasHandle,
    handleAriaLabel,
    fillerColEl,
    setFillerColEl,
    fillerAfterKey,
    fillerSlotIdx,
    canPinColumn,
    onPanelPin,
    onPanelLayout,
    onPanelAutosize,
    onPanelReset,
    dispose,
  };
}
