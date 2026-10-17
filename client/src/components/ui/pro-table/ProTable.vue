<script setup lang="ts" generic="Row extends ProRow">
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import { NCheckbox, NPagination } from 'naive-ui';
import UiIcon from '../ui-icon/UiIcon.vue';
import ProSuggestLayer from './ProSuggestLayer.vue';
import ColumnSettingsPanel from './ColumnSettingsPanel.vue';
import { sanitizeMoneyInput } from '@/utils/money-input';
import { writeCell, alignClass, isBaselineBlank, isBaselineValue } from './cell';
import { isStatic, useActiveCell } from './use-active-cell';
import { useSuggest } from './use-suggest';
import { useTableEngine } from './use-table-engine';
import { useColumnResize, whenFontReady, PIN_CENTER_FLOOR } from './use-column-resize';
import type {
  ProCellError,
  ProColumn,
  ProPagination,
  ProRow,
  ProRowKeyValue,
  ProSelectionKey,
  ProSorterState,
  ProSummarySegment,
} from './types';

defineOptions({ name: 'ProTable' });

// 统一表格（TanStack Table v9 引擎 + 自有皮肤与编辑域）：
// - display（默认）：只读数据表格——排序（客户端重排 / remote 只外抛）/ 行选择 / 分页
//   （本地切片 / remote 分页条）/ 固定列 / 空态 / 加载遮罩
// - entry：开单表格——键盘流跳格链/候选补全/校验标记/fixedRows 固定行，编辑域原位写行
// 设计决策与接入契约见同目录 README.md（canonical）。分层：use-table-engine（引擎与状态桥）、
// use-column-resize（列宽交互）、use-active-cell / use-suggest（编辑域状态机）、
// suggest-geometry / highlight（纯函数）、table-persistence（落盘）。

// 前导列宽（px，单源；根元素内联绑定为 CSS 变量，样式侧只 var() 引用）
const SEL_COL_WIDTH = 40;
// entry 56 基线（2026-10-05 用户走查收窄，原 72 是"序号左移 + ⊕⊖ 右置"老设计的遗留——
// 居中换位后只需容纳 ⊕⊖ 组 42px（18+6+18）+ 呼吸边）；display 48 基线
const IDX_ENTRY_WIDTH = 56;
const IDX_DISPLAY_WIDTH = 48;

// 序号列内容自适应（2026-10-05 大序号防溢出；AG Grid auto-size / element-plus index 列
// 同思路）：tabular-nums 数字等宽 → 列宽 = 两侧内距 + 位数 × 字宽（canvas 量 "0"-"9" 取
// 最宽，字体加载后缓存），4px 网格向上取整；基线之下不缩（entry ≤4 位 / display ≤3 位
// 维持形态默认宽），大序号按位数自动撑宽不再压字。宽度经 --pt-idx-w 单源流经列宽/粘滞偏移/
// scroll-padding 全链。entry 按数据总量、display 按当前渲染行的最大序号取位数
//（remote/global 或 per-page 两种序号语义都自然成立，位数变化才触发宽度档位切换）
let idxDigitWidthCache: number | null = null;
function idxDigitWidth(): number {
  if (idxDigitWidthCache == null) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return 8;
    ctx.font = `14px ${getComputedStyle(document.documentElement).fontFamily}`;
    let w = 8;
    for (const ch of '0123456789') w = Math.max(w, ctx.measureText(ch).width);
    idxDigitWidthCache = w;
  }
  return idxDigitWidthCache;
}

const props = withDefaults(
  defineProps<{
    /** 表格形态：display = 数据表格（默认）；entry = 开单表格。实例级静态选择（构造时定格） */
    mode?: 'display' | 'entry';
    /** 行数据。entry 形态组件原位写行对象（不换身份）；display 形态整组替换 */
    data: Row[];
    /** 列定义（见 ProColumn） */
    columns: ProColumn[];
    /** 表格标题（仅供读屏，视觉隐藏） */
    caption?: string;
    /** 行主键（display 强烈建议：选择/固定/排序后 DOM 复用都靠它）；缺省用行下标 */
    rowKey?: string | ((row: Row) => ProRowKeyValue);
    /** 加载遮罩（对接列表 isFetching 惯例） */
    loading?: boolean;
    /** display 空态文案（如搜索无命中的引导提示） */
    empty?: string;
    /** 列宽/显隐/顺序持久化键（localStorage），不传则调整只在本次挂载内有效 */
    persistenceKey?: string;
    /** 是否展示「配置展示列」入口，默认开 */
    columnSettings?: boolean;
    /** 首启自适应基线（display，默认开，2026-10-09）：首次数据到手后对从未定制过宽度
     *  的定宽列按内容定默认宽（内存层不落盘、刷新随数据重算；弹性列不参与——它本来
     *  就按余量自适应；有宽度覆盖值的列用户意愿绝对优先）。demo 回归载体显式关闭 */
    autoBaseline?: boolean;
    /** 排序（v-model:sorter）：remote 时只外抛不本地重排 */
    sorter?: ProSorterState | null;
    /** 远程模式总开关：排序/分页不做本地处理，只 v-model/emit（对齐 usePagination 服务端流） */
    remote?: boolean;
    /** 行选择（display；需配 rowKey） */
    selectable?: boolean;
    /** 已选键（v-model:selected-keys，键形态 = rowKey 取值） */
    selectedKeys?: ProSelectionKey[];
    /** 当前行（display 主从联动，2026-10-08）：外部驱动的单选高亮行（键形态 = rowKey 取值）。
     *  主色浅底与 entry 激活行/已选行同源 token，悬停不覆盖、固定列随行同色 */
    activeRowKey?: ProSelectionKey | null;
    /** 分页配置：local = 本地切片；remote = 只渲染分页条外抛翻页；false/不传 = 不分页 */
    pagination?: ProPagination | false;
    /** 页码（v-model:page，1 起） */
    page?: number;
    /** 每页条数（v-model:page-size） */
    pageSize?: number;
    /** display 是否显示序号列，默认 false（entry 恒有序号列 + 行操作） */
    showIndex?: boolean;
    /** 固定行文档（entry；盘点快照这类行由外部定义的单据）：隐藏行内 ⊕⊖、Ctrl+D 禁用、
     * 末行末格 Enter/Tab 不请求插行 */
    fixedRows?: boolean;
    /** 校验失败标记（entry，受控）：每次保存失败传新数组；输入即撤、行增删全清 */
    cellErrors?: ProCellError[];
    /** 合计条（表外固定，与列解耦）：有序段数组从左到右 label+value；计算与格式化归消费方 */
    summary?: ProSummarySegment[];
    /** 合计条首格标签 */
    summaryLabel?: string;
    /** 合计条尾部弱化备注（如"以出库后为准"） */
    summaryNote?: string;
  }>(),
  {
    mode: 'display',
    caption: '明细',
    rowKey: undefined,
    loading: false,
    empty: '暂无数据',
    persistenceKey: undefined,
    columnSettings: true,
    autoBaseline: true,
    sorter: undefined,
    remote: false,
    selectable: false,
    selectedKeys: undefined,
    activeRowKey: undefined,
    pagination: undefined,
    page: undefined,
    pageSize: undefined,
    showIndex: false,
    fixedRows: false,
    cellErrors: undefined,
    summary: undefined,
    summaryLabel: '合计',
    summaryNote: undefined,
  },
);

const emit = defineEmits<{
  // ---- entry 编辑域 ----
  // 激活格变化（行下标 + 列 key）；null 表示离开表格
  'active-cell-change': [cell: { row: number; key: string } | null];
  // 格值变化（表级观察事件，AG Grid cellValueChanged 范式；列级联动仍用 ProColumn.onChange）
  'cell-change': [info: { row: Row; index: number; key: string; value: unknown }];
  // 请求在 index 处插入一行（行内加号 = 当前行下一行；末行末格 Enter/Tab = data.length）：
  // 消费方 splice 即可，焦点由组件接管
  'insert-row': [index: number];
  // 请求删除某行（行内减号）：消费方 splice 即可；被删行若在编辑中，激活格身份守卫自动退出
  'delete-row': [index: number];
  // 请求把上一行复制进 index 行（Ctrl+D，组件已守卫空行）：抄哪些字段归消费方
  'copy-row-above': [index: number];
  // ---- display 行事件 ----
  // 行点击 / 行双击（key = 双击落点列 key，消费方据此豁免特定列——如行内编辑列不进详情）
  'row-click': [row: Row, index: number];
  'row-dblclick': [row: Row, index: number, key: string | undefined];
  // ---- v-model 受控 ----
  'update:sorter': [v: ProSorterState | null];
  'update:selected-keys': [keys: ProSelectionKey[]];
  // 选择变化（键 + 当前数据内可解析的行对象——跨页已选行不在本次 rows 里）
  'selection-change': [keys: ProSelectionKey[], rows: Row[]];
  'update:page': [page: number];
  'update:page-size': [pageSize: number];
  // ---- 列工程可观察性 ----
  'column-width-change': [change: { key: string; width: number | null }];
  'column-visibility-change': [hiddenKeys: string[]];
  'column-order-change': [keys: string[]];
}>();

// 形态定格（构造期常量——features 与编辑域装配按它分支，运行期切换 mode 不受支持）
const mode = props.mode as 'entry' | 'display';
const isEntry = mode === 'entry';

// 当前行判定（display 主从联动）：键比较 String 归一——rowKey 取值形态由消费方定，
// 行 id 是引擎侧的字符串化键，宽松归一防 number/string 两形态漏配
const isActiveRow = (rowId: string) =>
  !isEntry && props.activeRowKey != null && String(rowId) === String(props.activeRowKey);

// ---------------- 引擎 ----------------

const engine = useTableEngine<Row>({
  columns: () => props.columns,
  data: () => props.data,
  mode,
  rowKey: () => props.rowKey,
  remote: props.remote === true,
  selectable: !isEntry && props.selectable === true,
  pagination: () => props.pagination,
  persistenceKey: () => props.persistenceKey,
  propSorter: () => props.sorter,
  propSelectedKeys: () => props.selectedKeys,
  propPage: () => props.page,
  propPageSize: () => props.pageSize,
  onSorter: (v) => emit('update:sorter', v),
  onSelectedKeys: (keys) => emit('update:selected-keys', keys),
  onSelectionChange: (keys, rows) => emit('selection-change', keys, rows),
  onPage: (p) => emit('update:page', p),
  onPageSize: (ps) => emit('update:page-size', ps),
  emitWidth: (change) => emit('column-width-change', change),
  emitVisibility: (keys) => emit('column-visibility-change', keys),
  emitOrder: (keys) => emit('column-order-change', keys),
});

const { table, rowModel, displayColumns, visibleColumns } = engine;

// ---------------- 前导列结构（选择列 / 序号列）----------------

// display 序号列默认关，但配置面板入口住在序号列表头——需要面板就得有这列
const showSelCol = !isEntry && props.selectable === true;
const showIdxCol = isEntry || props.showIndex === true || props.columnSettings === true;
// 序号列自适应宽（见常量区注释）：display 按当前渲染行的最大序号位数、entry 按数据总量
const idxColWidth = computed(() => {
  const base = isEntry ? IDX_ENTRY_WIDTH : IDX_DISPLAY_WIDTH;
  const maxValue = isEntry
    ? props.data.length
    : rowModel.value.rows.reduce((m, r) => Math.max(m, r.getDisplayIndex() + 1), 0);
  const digits = String(Math.max(1, maxValue)).length;
  // 内距随形态分档（display 格距 2026-10-05 起 12px，entry 维持 8）
  const idxPadX = isEntry ? 8 : 12;
  const needed = idxPadX * 2 + digits * idxDigitWidth();
  return Math.max(base, Math.ceil(needed / 4) * 4);
});
const leadWidthPx = computed(() => (showSelCol ? SEL_COL_WIDTH : 0) + (showIdxCol ? idxColWidth.value : 0));
// 数据列（固定在左侧）的 sticky 起点：跨过前导列
const leadStickyCss = computed(() =>
  showSelCol
    ? showIdxCol
      ? `calc(${SEL_COL_WIDTH}px + ${idxColWidth.value}px)`
      : `${SEL_COL_WIDTH}px`
    : showIdxCol
      ? `${idxColWidth.value}px`
      : '0px',
);

// ---------------- 列宽拖拽 ----------------

// 根/滚动容器/表三件 DOM 句柄：阴影类挂在根、滚动监听在容器，声明统一放这里
const rootEl = ref<HTMLElement | null>(null);
const wrapEl = ref<HTMLDivElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);

// 表格外缘（首列左缘）不是列边界，不放手柄
const firstColKey = computed(() => displayColumns.value[0]?.key ?? null);

// 手柄归属（AG Grid v36 源码语义）：非右固定列恒有右缘手柄——末列也不例外（源码 resize
// 元素每列都在、唯一隐藏条件 resizable:false，无末列抑制；早期"末列右缘不挂"是 MUI/antd
// 派遗留，造成取消固定后的末列无任何调宽入口的功能死角，2026-10-03 修正）；右固定列手柄
// 挂左缘且方向取反（.ag-grid-pinned-right-cells 定位规则同构，非首列）
const isEndPinned = (col: ProColumn) => engine.pinOf(col.key) === 'end';

// 末列（非右固定）：手柄钳制为全内置（is-last）——单表结构里绝对定位外伸会计入可滚动
// 区域，骑界 3px 会把 scrollWidth 撑大、滚到最右时表格右缘与滚动条间留 3px 白缝
const lastColKey = computed(() => {
  const cols = displayColumns.value;
  return cols.length ? cols[cols.length - 1]!.key : null;
});

// 缝两侧手柄各归其半（seam split，2026-10-04 用户复现拖拽冲突）：中心↔右固定的缝上住着
// 两把手柄，两侧各骑界 ±3 → 命中区重叠 6px，右固定表头 z3 全胜致中心列仅剩 2px 有效区。
// 修法：右邻是右固定列的右缘手柄收进本列（is-seam，右缘 left…同 is-last 的 right:0 家族），
// 左缘手柄一律收进本列——缝处 16px 交互带左右各 8px 零重叠
const nextColIsEndPinned = (col: ProColumn) => {
  const cols = displayColumns.value;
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
  const cols = displayColumns.value;
  const i = cols.findIndex((c) => engine.pinOf(c.key) === 'end');
  const idx = i < 0 ? cols.length - 1 : i - 1;
  return idx >= 0 ? cols[idx]!.key : null;
});
// 填充格在行内的槽位（displayColumns 序）：其后的列（右固定组）cellIndex 恒 +1——
// 双击落点与拖拽帧 sticky 直写的换算都据此恒定计入（旧版按 renderFiller 条件判定，
// 全定宽 + 右固定组合下拖拽帧直写差一格的潜伏错位一并收口）
const fillerSlotIdx = computed(() => {
  const cols = displayColumns.value;
  const i = cols.findIndex((c) => c.key === fillerAfterKey.value);
  return i;
});

// 自适应量宽的文本样本：表头 + 可见行的展示文本（slot 列消费方自理，仅表头）
function contentTexts(col: ProColumn): string[] {
  const texts = [col.title];
  for (const r of props.data) {
    const t = cellText(r, col);
    if (t) texts.push(t);
  }
  return texts;
}

const resize = useColumnResize({
  columns: () => displayColumns.value,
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
  onLayoutChange: () => onWrapScroll(),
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
if (!isEntry && props.autoBaseline) {
  const applyBaseline = () => {
    if (baselineApplied || !props.data.length) return;
    baselineApplied = true;
    void whenFontReady(tableEl.value).then(() => {
      if (disposed) return;
      const entries: Record<string, number> = {};
      for (const col of displayColumns.value) {
        if (col.width == null || col.width === '') continue;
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
    watch(() => props.data, applyBaseline);
  });
}

// 面板列宽入口：单列/全部自适应（与双击手柄同一条链）
function onPanelAutosize(key: string) {
  const col = displayColumns.value.find((c) => c.key === key);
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
  const cols = displayColumns.value;
  const lead = leadWidthPx.value;
  const idxBase = (showSelCol ? 1 : 0) + (showIdxCol ? 1 : 0);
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
    const c = cols[i];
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
  const target = displayColumns.value.find((c) => c.key === key);
  if (!target || cw <= 0) return true;
  let sum = Number.parseFloat(engine.widthOf(target) ?? '') || 60;
  for (const c of displayColumns.value) {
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

// ---------------- 编辑域（entry；display 下装配闲置，激活入口不渲染）----------------

const cell = useActiveCell<Row>({
  rows: () => props.data,
  columns: () => visibleColumns.value,
  canInsertRows: () => !props.fixedRows,
  emit: {
    activeCellChange: (c) => emit('active-cell-change', c),
    insertRow: (index) => {
      emit('insert-row', index);
      // 新行滚入视野（明细超上限后的内部滚动场景）：scroll-padding 已避让 sticky 表头；
      // 消费方 splice 位置即 emit 的 index（use-sale-lines 语义），DOM 更新后定位该行
      nextTick(() => {
        wrapEl.value?.querySelectorAll('.pt-table tbody tr')[index]?.scrollIntoView({ block: 'nearest' });
      });
    },
    deleteRow: (index) => emit('delete-row', index),
  },
});
// 激活列 key：激活列表头强调用（与激活行底色构成十字锚点）
const activeColKey = computed(() => cell.activeCell.value?.key ?? null);

const {
  sgOpen,
  sgLoading,
  sgItems,
  sgHighlight,
  sgKeyword,
  sgTruncated,
  sgStyle,
  activeSuggest,
  onCellInput: onSuggestCellInput,
  onCellClick: onSuggestCellClick,
  onSuggestKeydown,
  isSuggestEditing,
  pickSuggest,
  closeSuggest,
} = useSuggest<Row>({
  columns: () => visibleColumns.value,
  activeCell: cell.activeCell,
  activeInputEl: cell.activeInputEl,
  navColumnsOf: cell.navColumnsOf,
  setActive: cell.setActive,
  moveNext: cell.moveNext,
  movePrev: cell.movePrev,
});

// 激活格最近合法值：decimal 列"纯非法字符击键拒绝"的恢复目标；激活时重置、每次接受的输入后更新
let lastValid = '';
watch(cell.activeCell, (a) => {
  if (a) lastValid = String(a.rowObj[a.key] ?? '');
});

// 正在编辑的列被隐藏（面板勾掉）：立即退出编辑态——restoreValue 回填原值，候选随激活态清空关闭
watchEffect(() => {
  const a = cell.activeCell.value;
  if (a && isEntry && !visibleColumns.value.some((c) => c.key === a.key)) cell.clearActive();
});

// ---------------- 校验失败标记（entry）----------------

// 存活标记副本：props 是受控输入（保存失败标一批、成功清空），「输入即消」是交互衍生的显示
// 衰减——两者不能同置一处（撤下不该让消费方买单），组件内拷贝后自行衰减
const liveCellErrors = ref<Record<string, string>>({});
watch(
  () => props.cellErrors,
  (list) => {
    const o: Record<string, string> = {};
    for (const e of list ?? []) o[`${e.row}:${e.key}`] = e.message ?? '';
    liveCellErrors.value = o;
  },
  { immediate: true },
);
// 行集合长度变化（增/删行）即全清：标记按行下标锚定，增删后下标平移、错位即误导
watch(
  () => props.data.length,
  () => {
    liveCellErrors.value = {};
  },
);

function cellErrorOf(rowIndex: number, key: string): string | undefined {
  const k = `${rowIndex}:${key}`;
  return k in liveCellErrors.value ? liveCellErrors.value[k] || '' : undefined;
}

// ---------------- 单元格输入 / 键盘 / 失焦（entry）----------------

// decimal 列输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态（规则与 MoneyInput 同源）。
// 纯非法字符击键（全选后敲字母）拒绝本次输入、恢复最近合法值——"本格只认数字"的标准反馈；
// 显式删除到空是明确意图不受影响。写行无条件执行（净化结果即写入值——无 v-model 的手写值
// 通道里，"值未被污染"也必须落行）。返回 false = 本次输入被吞（调用方即止）
function sanitizeDecimalInput(e: Event, row: Row, col: ProColumn): boolean {
  const el = e.target as HTMLInputElement;
  const s = sanitizeMoneyInput(el.value);
  if (s === '' && el.value !== '') {
    writeCell(row, col.key, lastValid);
    el.value = lastValid;
    return false;
  }
  writeCell(row, col.key, s);
  if (s !== el.value) el.value = s;
  lastValid = s;
  return true;
}

// 单元格输入统一入口（编排）：写值（input 无 v-model，写值收口在此——IME 组合中不写不触发，
// compositionend 后浏览器补发的 input 事件落最终值）→ decimal 净化（吞键即止）→ 撤校验标记
// → 候选搜索 → onChange 行内联动 + 表级 cell-change
function onCellInput(e: Event, row: Row, ri: number, col: ProColumn) {
  if ((e as InputEvent).isComposing) return;
  if (col.inputMode === 'decimal') {
    if (!sanitizeDecimalInput(e, row, col)) return;
  } else {
    writeCell(row, col.key, (e.target as HTMLInputElement).value);
  }
  emit('cell-change', { row, index: ri, key: col.key, value: row[col.key] });
  // 该格收到有效输入：撤下校验失败标记（吞键拒绝/组合中不撤——值没变标记仍成立）
  delete liveCellErrors.value[`${ri}:${col.key}`];
  onSuggestCellInput(e, row, ri, col);
  col.onChange?.(row, ri);
}

// Ctrl+D 复制上一行：仅空行受理——"空" = 所有可见列原值为空**或等于列声明的 emptyDefault
// 回退基线**（基线相等走 isBaselineValue 数值比较，与基线视同空家族同源——字符串裸比
// 会被归一形态骗过漏判）。已有任何实际录入/搜索词都拒绝（覆盖是危险操作），第 0 行无
// 上一行无操作。字段级克隆归消费方（行内非列状态与行唯一键只有消费方知道）
function requestCopyAbove(rowIndex: number) {
  if (rowIndex <= 0) return;
  const cur = props.data[rowIndex];
  if (!cur) return;
  const isEmpty = visibleColumns.value.every((c) => {
    const v = cur[c.key];
    if (v == null || String(v).trim() === '') return true;
    return isBaselineValue(c, String(v));
  });
  if (!isEmpty) return;
  emit('copy-row-above', rowIndex);
  // 整行被抄入 = 该行旧标记全部失效，同步撤下（抄入走 Object.assign 不触发单格 input；
  // 抄来的值若仍有问题，下一次保存会重标）
  for (const k of Object.keys(liveCellErrors.value)) {
    if (k.startsWith(`${rowIndex}:`)) delete liveCellErrors.value[k];
  }
}

// Enter/Tab 跳格与方向键导航（候选列表开着或搜索在途时先交给候选逻辑处理）。修饰键纪律：
// Ctrl/Alt/Meta 不劫持（Ctrl+D 例外，须在修饰键守卫前拦截——浏览器默认是收藏书签）；
// IME 组合态不跳格；Shift 例外（Shift+Tab 反向、←→ 选区判定依赖 Shift 语义）
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: ProColumn) {
  if (e.isComposing) return;
  if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === 'd' || e.key === 'D')) {
    e.preventDefault();
    // 固定行文档禁抄行：把另一商品的数抄进本行是误操作高发路径，拦截且不外抛
    if (!props.fixedRows) requestCopyAbove(rowIndex);
    return;
  }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (col.suggest && onSuggestKeydown(e)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // 搜索流占用（搜索格的层开着/防抖在途）：←→ 归原生光标（用户在编辑搜索词）；
    // openOnActivate 的常驻面板层例外（isSuggestEditing）——←→ 维持跳格
    if (isSuggestEditing()) return;
    const el = e.target as HTMLInputElement;
    const left = e.key === 'ArrowLeft';
    const hasSel = el.selectionStart !== el.selectionEnd;
    const atEdge = hasSel || el.selectionStart === (left ? 0 : el.value.length);
    if (!atEdge) return;
    e.preventDefault();
    cell.moveAdjacent(rowIndex, col.key, left ? -1 : 1);
    return;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    cell.moveVertical(rowIndex, col.key, e.key === 'ArrowDown' ? 1 : -1);
    return;
  }
  if (e.key !== 'Enter' && e.key !== 'Tab') return;
  e.preventDefault();
  if (e.shiftKey && e.key === 'Tab') cell.movePrev(rowIndex, col.key);
  else cell.moveNext(rowIndex, col.key);
}

// 单元格点击统一入口（entry）：激活 + suggest 格的「点击即候选」（非空格立即搜索重开）；
// 键盘导航不走这里——跳格/↑↓ 落格不弹（移动≠查看）
function onCellClick(row: Row, ri: number, col: ProColumn) {
  if (!isEntry) return;
  cell.activate(ri, col);
  onSuggestCellClick(row, ri, col);
}

// Escape：候选列表开着先关列表，再按一次才离开编辑态
function onCellKeydownEscape(e: KeyboardEvent) {
  if (e.isComposing || e.key !== 'Escape') return;
  if (sgOpen.value) {
    closeSuggest();
    return;
  }
  cell.clearActive();
}

// 编辑态输入框失焦（点击表格外）：回归原样。跳格时 activeCell 已切到新格，旧格 blur 不清状态。
// 切浏览器标签/最小化（relatedTarget 空 + 页面失焦）不是"把焦点移到别处"——保持编辑态
function onCellBlur(e: FocusEvent, rowIndex: number, col: ProColumn) {
  if (e.relatedTarget === null && !document.hasFocus()) return;
  const a = cell.activeCell.value;
  if (a && a.row === rowIndex && a.key === col.key) cell.clearActive();
}

// ---------------- 展示 ----------------

// 基线视同空（2026-10-05 第四面对齐）：列声明 baselineBlankWhen 的行上值=基线 → 按
// 空呈现。三面在此收口：浏览文本、警示（零值/下限）、编辑初值（editValue 代理）；
// 值层不动。比较含归一形态（cell.ts 单源）
function cellText(row: Row, col: ProColumn): string {
  if (isEntry && isBaselineBlank(col, row)) return '';
  const v = row[col.key];
  return col.format ? col.format(row) : v == null ? '' : String(v);
}

// 编辑初值对齐基线视同空：无效行的基线值进编辑态从空开始（假数据不上输入框）。
// 代理对象走原生 v-model 语法（保留 IME 组合守卫）：读 = 门控值，写 = 直写行真值
function editValue(row: Row, col: ProColumn): { value: string | null } {
  const blank = isEntry && isBaselineBlank(col, row);
  return {
    get value() {
      return blank ? '' : ((row[col.key] as string | null) ?? null);
    },
    set value(v: string | null) {
      writeCell(row, col.key, v);
    },
  };
}

// 展示态 title：硬锁定格带归属说明；普通格全文兜底（列宽拖拽后看全）
function displayTitle(row: Row, col: ProColumn): string | undefined {
  const text = cellText(row, col);
  if (isEntry && cell.isLockedCell(row, col)) {
    return text ? `${text}\n（由档案带出，不可编辑）` : '由档案带出，不可编辑';
  }
  return text || undefined;
}

// 金额列零值警示（warnZero）：原值为 0 时浏览态染红（判原值不判显示文本，空白不标）；
// 基线视同空不触发——红 0 是"真实录了 0"（赠品/漏价）的确认提示，无效行的基线不是决定
function isZeroValue(row: Row, col: ProColumn): boolean {
  if (!col.warnZero) return false;
  if (isEntry && isBaselineBlank(col, row)) return false;
  const v = row[col.key];
  return v != null && v !== '' && Number(v) === 0;
}

// 低于下限警示（warnBelow）：谓词返回文案即染红（与零值同视觉通道），文案进 title；
// 基线视同空同样豁免
function warnBelowText(row: Row, col: ProColumn): string | null {
  if (isEntry && isBaselineBlank(col, row)) return null;
  return col.warnBelow?.(row) ?? null;
}

// ---------------- 排序 / 选择 / 分页（display）----------------

function sortDirOf(col: ProColumn): 'asc' | 'desc' | false {
  return table.getColumn(col.key)?.getIsSorted() ?? false;
}

function toggleSort(col: ProColumn) {
  if (!isEntry && col.sorter) table.getColumn(col.key)?.toggleSorting();
}

const selectAllChecked = computed(() => engine.isAllPageRowsSelected());
const selectAllIndeterminate = computed(
  () => !selectAllChecked.value && engine.isSomePageRowsSelected(),
);

function onSelectAllChange() {
  engine.toggleAllPageRowsSelected(!selectAllChecked.value);
}

function onPageUpdate(p: number) {
  engine.setPageIndex0(p - 1);
}
function onPageSizeUpdate(ps: number) {
  engine.setPageSize(ps);
}

// 行双击落点列 key（消费方豁免特定列——如行内编辑列双击不进详情）
function rowDblclickKey(e: MouseEvent): string | undefined {
  const td = (e.target as HTMLElement).closest('td');
  if (!td || td.classList.contains('pt-filler')) return undefined;
  const leadCount = (showSelCol ? 1 : 0) + (showIdxCol ? 1 : 0);
  let idx = td.cellIndex - leadCount;
  // 填充格常驻行内（滚动区尾/右固定区前）：右固定列的 cellIndex 比 data 列序多 1，扣回
  const centerCount = displayColumns.value.filter((c) => engine.pinOf(c.key) !== 'end').length;
  if (idx >= centerCount) idx -= 1;
  return displayColumns.value[idx]?.key;
}

// ---------------- 固定列 sticky ----------------

// 数据列固定偏移：start = 前导列宽 + 区内前缀宽（column.getStart 读 sizing atom，渲染期响应）；
// end = 区内后缀宽（getAfter）
function stickyStyle(col: ProColumn): Record<string, string> | undefined {
  const pos = engine.pinOf(col.key);
  if (pos === 'start') {
    const offset = table.getColumn(col.key)?.getStart('start') ?? 0;
    return { left: `calc(${leadStickyCss.value} + ${Math.round(offset)}px)` };
  }
  if (pos === 'end') {
    const after = table.getColumn(col.key)?.getAfter('end') ?? 0;
    return { right: `${Math.round(after)}px` };
  }
  return undefined;
}

// 固定区边缘（滚动阴影挂边）：start 区最后一列 / end 区第一列
function isPinEdge(col: ProColumn, side: 'start' | 'end'): boolean {
  const list = displayColumns.value;
  const i = list.findIndex((c) => c.key === col.key);
  if (i < 0) return false;
  if (side === 'start') return engine.pinOf(col.key) === 'start' && engine.pinOf(list[i + 1]?.key ?? '') !== 'start';
  return engine.pinOf(col.key) === 'end' && engine.pinOf(list[i - 1]?.key ?? '') !== 'end';
}

// 左固定区是一个整体：前导列（checkbox+序号）+ 左固定数据列。无左固定数据列时，边缘
// （滚动阴影）兜底到最右前导列——序号列优先、无序号列再 checkbox 列（AG Grid 的
// selection/序号列本就是一等固定列，同吃阴影反馈；此前漏挂导致商品列表这类无左固定
// 数据列的页面滚动时序号列下内容穿过零反馈）
const hasPinStartData = computed(() => displayColumns.value.some((c) => engine.pinOf(c.key) === 'start'));
const idxIsPinStartEdge = computed(() => !hasPinStartData.value && showIdxCol);
const selIsPinStartEdge = computed(() => !hasPinStartData.value && !showIdxCol);

// ---------------- 滚动阴影（antd/element 语义：两侧独立开关）----------------
// 左阴影 = scrollLeft > 0（左固定列在遮内容）；右阴影 = 未滚到最右（右固定列之下还压着
// 内容——初始未滚动时就该亮，滚到最右端才熄灭）。重算通道三路合围：scroll 事件、
// use-column-resize 每次总宽落定的同步钩子（onLayoutChange，拖拽逐帧同帧）、下方 RO
function onWrapScroll() {
  const el = wrapEl.value;
  if (!el || !rootEl.value) return;
  const atStart = el.scrollLeft <= 0;
  const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
  rootEl.value.classList.toggle('is-scroll-start', !atStart);
  rootEl.value.classList.toggle('is-scroll-end', atEnd);
}

// 容器与表元素双观察：容器变（窗口/布局变化）→ 总宽不变式重收敛（吸收列取舍随容器宽翻
// 转，relayout 内含 onLayoutChange）；表元素变（宽度提交后总宽变化而容器尺寸不变——
// "已溢出→更溢出"场景 wrap 不变尺寸）→ 边界态经 relayout 钩子重算。写入幂等，观察自收敛
let wrapObserver: ResizeObserver | null = null;
onMounted(() => {
  onWrapScroll();
  if (!('ResizeObserver' in window) || !wrapEl.value) return;
  wrapObserver = new ResizeObserver(() => resize.relayout());
  wrapObserver.observe(wrapEl.value);
  if (tableEl.value) wrapObserver.observe(tableEl.value);
});
onBeforeUnmount(() => {
  disposed = true;
  wrapObserver?.disconnect();
  wrapObserver = null;
});

defineExpose({
  // 编程式聚焦某个单元格（entry；供消费方做默认焦点、校验定位等）
  focusCell: (row: number, key: string) => {
    if (isEntry) cell.setActive(row, key);
  },
  // 已选行对象（display；跨页已选且不在当前 data 的行不含在内）
  getSelectedRows: (): Row[] => table.getSelectedRowModel().rows.map((r) => r.original),
  // 当前可见列定义（display 序，含显隐/顺序用户调整后的事实；供导出列等只读消费）
  getVisibleColumns: (): ProColumn[] => [...visibleColumns.value],
  // 清空排序（回到未排序态）
  clearSorter: () => engine.clearSorting(),
});
</script>

<template>
  <div
    ref="rootEl"
    class="pt-root"
    :class="[
      isEntry ? 'mode-entry' : 'mode-display',
      { 'is-fixed-rows': isEntry && fixedRows, 'has-summary': summary != null },
    ]"
    :style="{
      '--pt-sel-w': showSelCol ? `${SEL_COL_WIDTH}px` : undefined,
      '--pt-idx-w': showIdxCol ? `${idxColWidth}px` : undefined, }"
  >
    <div class="pt-body">
      <div
        ref="wrapEl"
        class="pt-wrap"
        @scroll="onWrapScroll"
      >
        <table
          ref="tableEl"
          class="pt-table"
          :aria-busy="loading ? 'true' : undefined"
        >
          <caption class="sr-only">
            {{ caption }}
          </caption>
          <colgroup>
            <col
              v-if="showSelCol"
              class="pt-col-sel"
            >
            <col
              v-if="showIdxCol"
              class="pt-col-idx"
            >
            <template
              v-for="col in displayColumns"
              :key="col.key"
            >
              <col
                :ref="resize.setColEl(col.key)"
                :style="{ width: engine.widthOf(col) }"
              >
              <!-- 欠溢出填充列（AG Grid 空白区）：常驻，宽度由 applyTableLayout 命令式切换
                   （弹性列在场 0px 让位 / 否则 auto 接管）——无 :style 绑定，命令式写宽
                   不经重渲染（坑㊿/51） -->
              <col
                v-if="col.key === fillerAfterKey"
                :ref="setFillerColEl"
                class="pt-col-filler"
              >
            </template>
          </colgroup>
          <thead>
            <tr>
              <!-- 选择列表头：当前页三态全选（翻页/排序后已选保持）；无序号列且无左固定
                   数据列时兜底为左固定区边缘（承接滚动阴影） -->
              <th
                v-if="showSelCol"
                class="pt-lead pt-sel-head"
                :class="{ 'is-pin-start-edge': selIsPinStartEdge }"
                scope="col"
              >
                <n-checkbox
                  :checked="selectAllChecked"
                  :indeterminate="selectAllIndeterminate"
                  aria-label="全选当前页"
                  @update:checked="onSelectAllChange"
                />
              </th>
              <!-- 序号列表头：配置面板入口（关闭入口时回退 #）；无左固定数据列时兜底为
                   左固定区边缘（承接滚动阴影） -->
              <th
                v-if="showIdxCol"
                class="pt-lead pt-idx"
                :class="{ 'is-pin-start-edge': idxIsPinStartEdge }"
                scope="col"
              >
                <column-settings-panel
                  v-if="columnSettings"
                  :columns="engine.panelColumns.value"
                  :hidden-keys="engine.hiddenKeys.value"
                  :is-at-default="engine.isAtDefault.value"
                  :can-pin="canPinColumn"
                  :pin-enabled="!isEntry"
                  @toggle="engine.toggleColumn"
                  @layout="onPanelLayout"
                  @hidden="engine.setHiddenColumns"
                  @reset="onPanelReset"
                  @pin="onPanelPin"
                  @autosize="onPanelAutosize"
                  @autosize-all="() => resize.autosizeAll()"
                />
                <template v-else>
                  #
                </template>
              </th>
              <template
                v-for="col in displayColumns"
                :key="col.key"
              >
                <th
                  scope="col"
                  :class="[
                    alignClass(col.align),
                    {
                      'is-col-active': activeColKey === col.key,
                      'is-sortable': !isEntry && !!col.sorter,
                      'is-sorted': sortDirOf(col) !== false,
                      'is-last': col.key === lastColKey,
                      'is-pin-start': engine.pinOf(col.key) === 'start',
                      'is-pin-end': engine.pinOf(col.key) === 'end',
                      'is-pin-start-edge': isPinEdge(col, 'start'),
                      'is-pin-end-edge': isPinEdge(col, 'end'),
                    },
                  ]"
                  :style="stickyStyle(col)"
                  :aria-sort="
                    sortDirOf(col) === 'asc'
                      ? 'ascending'
                      : sortDirOf(col) === 'desc'
                        ? 'descending'
                        : col.sorter
                          ? 'none'
                          : undefined
                  "
                  @click="toggleSort(col)"
                >
                  <!-- 表头内容容器（AG Grid comp-wrapper 同构）：flex 单行——列窄到容不下时
                     标题单行截断省略号，永不换行（AG Grid .ag-header-cell-text 同款） -->
                  <div class="pt-th-comp">
                    <span class="pt-th-label">{{ col.title }}</span>
                    <!-- 列头扩展槽（header-<key>）：列头挂轻量工具入口（如批量涂刷图标）；
                         不提供该槽的列零开销——渲染内容自担 flex-none，不参与标题截断 -->
                    <slot
                      v-if="$slots[`header-${col.key}`]"
                      :name="`header-${col.key}`"
                    />
                    <!-- 排序指示（lucide 三态） -->
                    <span
                      v-if="!isEntry && col.sorter"
                      class="pt-sort-ind"
                      :class="`is-${sortDirOf(col) || 'none'}`"
                      aria-hidden="true"
                    >
                      <ui-icon
                        :name="sortDirOf(col) === 'asc' ? 'arrow-up' : sortDirOf(col) === 'desc' ? 'arrow-down' : 'chevrons-up-down'"
                        :size="12"
                      />
                    </span>
                  </div>
                  <!-- 列宽手柄（AG Grid v36 原生语义）：中心/左固定列挂右缘；右固定列挂左缘且
                     拖拽方向取反（拖左=加宽）；首列左缘/末列右缘（表格外缘）不挂。ARIA
                     separator（可聚焦，←→ 微调，左缘手柄方向镜像） -->
                  <button
                    v-if="hasHandle(col)"
                    type="button"
                    class="pt-resizer"
                    :class="{
                      'is-left': isEndPinned(col),
                      'is-last': !isEndPinned(col) && col.key === lastColKey,
                      'is-seam': !isEndPinned(col) && nextColIsEndPinned(col),
                    }"
                    :aria-label="handleAriaLabel(col)"
                    :aria-orientation="'vertical'"
                    role="separator"
                    tabindex="-1"
                    @pointerdown="resize.onResizeStart($event, col, isEndPinned(col))"
                    @dblclick="resize.onHandleDblclick($event, col)"
                    @keydown="resize.onHandleKeydown($event, col, isEndPinned(col))"
                  />
                </th>
                <!-- 填充列表头（AG Grid 空白区）：常驻，无文案无手柄，行悬停底色照常流过 -->
                <th
                  v-if="col.key === fillerAfterKey"
                  class="pt-filler"
                  aria-hidden="true"
                />
              </template>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rowModel.rows"
              :key="row.id"
              :class="{
                'is-row-active': isEntry ? cell.isActiveRow(row.original) : isActiveRow(row.id),
                'is-selected': !isEntry && selectable && row.getIsSelected(),
              }"
              @click="!isEntry && emit('row-click', row.original, row.index)"
              @dblclick="!isEntry && emit('row-dblclick', row.original, row.index, rowDblclickKey($event))"
            >
              <!-- 选择列 -->
              <td
                v-if="showSelCol"
                class="pt-lead pt-sel-cell"
                :class="{ 'is-pin-start-edge': selIsPinStartEdge }"
              >
                <n-checkbox
                  :checked="row.getIsSelected()"
                  :aria-label="`选择第 ${row.getDisplayIndex() + 1} 行`"
                  @update:checked="row.toggleSelected()"
                />
              </td>
              <!-- 序号列（entry 另有行内 ⊕⊖） -->
              <td
                v-if="showIdxCol"
                class="pt-lead pt-idx"
                :class="{ 'is-pin-start-edge': idxIsPinStartEdge }"
              >
                <span class="pt-idx-num">{{ (isEntry ? row.index : row.getDisplayIndex()) + 1 }}</span>
                <span
                  v-if="isEntry && !fixedRows"
                  class="pt-row-ops"
                >
                  <button
                    type="button"
                    class="pt-row-op is-add"
                    tabindex="-1"
                    title="在下方插入一行"
                    aria-label="在下方插入一行"
                    @click="cell.requestInsert(row.index + 1)"
                  >
                    <ui-icon
                      name="plus"
                      :size="12"
                      :stroke-width="2.5"
                    />
                  </button>
                  <button
                    type="button"
                    class="pt-row-op is-del"
                    tabindex="-1"
                    title="删除本行"
                    aria-label="删除本行"
                    @click="cell.requestDelete(row.index)"
                  >
                    <ui-icon
                      name="minus"
                      :size="12"
                      :stroke-width="2.5"
                    />
                  </button>
                </span>
              </td>
              <template
                v-for="col in displayColumns"
                :key="col.key"
              >
                <td
                  class="pt-cell"
                  :class="[
                    alignClass(col.align),
                    {
                      'is-active': isEntry && cell.isActive(row.original, col.key),
                      'is-static': isStatic(col) || (isEntry && cell.isLockedCell(row.original, col)),
                      'is-locked': isEntry && cell.isLockedCell(row.original, col),
                      'is-error': isEntry && cellErrorOf(row.index, col.key) !== undefined,
                      'is-last': col.key === lastColKey,
                      // slot 格默认吃格内衬（与 .pt-text/.pt-input 同 token）；bleed 列声明贴边自理
                      'is-slot': col.slot != null && col.bleed !== true,
                      'is-pin-start': engine.pinOf(col.key) === 'start',
                      'is-pin-end': engine.pinOf(col.key) === 'end',
                      'is-pin-start-edge': isPinEdge(col, 'start'),
                      'is-pin-end-edge': isPinEdge(col, 'end'),
                    },
                  ]"
                  :style="stickyStyle(col)"
                  @click="onCellClick(row.original, row.index, col)"
                >
                  <div class="pt-cell-inner">
                    <slot
                      v-if="col.slot"
                      :name="col.slot"
                      :row="row.original"
                      :index="row.index"
                    />
                    <input
                      v-else-if="isEntry && cell.isActive(row.original, col.key)"
                      :ref="(el) => cell.setActiveInputEl(el, row.index, col.key)"
                      v-model="editValue(row.original, col).value"
                      class="pt-input"
                      :placeholder="col.placeholder ?? col.emptyDefault"
                      :aria-label="col.title"
                      :inputmode="col.inputMode === 'decimal' ? 'decimal' : col.inputMode"
                      :aria-autocomplete="col.suggest ? 'list' : undefined"
                      :aria-expanded="col.suggest ? sgOpen : undefined"
                      :aria-owns="col.suggest && sgOpen ? 'pt-suggest-layer' : undefined"
                      :aria-activedescendant="
                        col.suggest && sgOpen && sgHighlight >= 0 ? `pt-suggest-opt-${sgHighlight}` : undefined
                      "
                      :aria-invalid="cellErrorOf(row.index, col.key) !== undefined ? 'true' : undefined"
                      autocomplete="off"
                      @input="onCellInput($event, row.original, row.index, col)"
                      @keydown="onCellKeydown($event, row.index, col)"
                      @keydown.esc="onCellKeydownEscape"
                      @blur="onCellBlur($event, row.index, col)"
                    >
                    <span
                      v-else
                      class="pt-text"
                      :class="{
                        'is-blank': !cellText(row.original, col),
                        'is-weak': col.weakWhen?.(row.original) ?? false,
                        'is-zero-warn': isZeroValue(row.original, col) || warnBelowText(row.original, col) != null,
                      }"
                      :data-placeholder="col.placeholder ?? col.emptyDefault"
                      :title="cellErrorOf(row.index, col.key) ?? warnBelowText(row.original, col) ?? displayTitle(row.original, col)"
                    >
                      {{ cellText(row.original, col) }}
                    </span>
                  </div>
                </td>
                <!-- 填充列数据格：常驻空白格身，行悬停/已选底色照常流过（AG Grid 空白区同款） -->
                <td
                  v-if="col.key === fillerAfterKey"
                  class="pt-filler"
                  aria-hidden="true"
                />
              </template>
            </tr>
          </tbody>
        </table>
        <!-- 候选下拉层（entry；子组件纯展示，Teleport 到 body 的 fixed 层） -->
        <pro-suggest-layer
          v-if="isEntry && sgOpen && activeSuggest"
          :suggest="activeSuggest"
          :items="sgItems"
          :highlight="sgHighlight"
          :keyword="sgKeyword"
          :loading="sgLoading"
          :truncated="sgTruncated"
          :pos-style="sgStyle"
          @hover="sgHighlight = $event"
          @pick="pickSuggest"
        />
      </div>
      <!-- 空态覆盖层（display，数据区锚定）：AG Grid ag-overlay-no-rows / MUI GridNoRowsOverlay
           同构——住在 body 层（wrap 的兄弟，不在滚动容器内：横向/纵向滚动都不带走它）、
           让开吸顶表头、与数据区同框居中（非表格宽居中）、pointer-events:none 永不拦截指针 -->
      <div
        v-if="!isEntry && !loading && rowModel.rows.length === 0"
        class="pt-empty"
      >
        <ui-icon
          name="inbox"
          :size="28"
        />
        <span>{{ empty }}</span>
      </div>
      <!-- 加载遮罩（数据区锚定，分页条不入蒙层——antd Spin 同款）：与空态同框，
           spinner 中心即空态图标中心（加载→空切换零跳动） -->
      <div
        v-if="loading"
        class="pt-loading"
        role="status"
        aria-label="加载中"
      >
        <span class="pt-loading-spin" />
      </div>
    </div>
    <!-- 表外固定合计条（与列解耦）：单据级/列表级汇总不随列序/显隐/横滚移动 -->
    <div
      v-if="summary"
      class="pt-summary"
    >
      <span class="pt-summary-label">{{ summaryLabel }}</span>
      <span
        v-for="seg in summary"
        :key="seg.label"
        class="pt-summary-item"
      >
        <span class="seg-label">{{ seg.label }}</span>
        <span class="seg-value">{{ seg.value }}</span>
      </span>
      <span
        v-if="summaryNote"
        class="pt-summary-note"
      >{{ summaryNote }}</span>
    </div>
    <!-- 分页条（display + pagination 启用）：左"共 N 条" + 右 NPagination（naive 与应用一致） -->
    <div
      v-if="!isEntry && engine.pagEnabled"
      class="pt-pager"
    >
      <span class="pt-pager-total">共 {{ engine.rowCount() }} 条</span>
      <n-pagination
        :page="engine.pageValue.value"
        :page-size="engine.pageSizeValue.value"
        :item-count="engine.rowCount()"
        :show-size-picker="true"
        :page-sizes="[10, 20, 50, 100]"
        @update:page="onPageUpdate"
        @update:page-size="onPageSizeUpdate"
      />
    </div>
  </div>
</template>

<style scoped>
/* ============================================================================
   ProTable 皮肤。token 体系（--pt-*）：
   - 两形态共用 token 经 .mode-entry / .mode-display 分别赋值（display = 舒适规格
     40px 行高 / 8px 格距 / hairline 分隔，规格对齐 shadcn Table 源码（h-10 / px-2 /
     font-medium，2026-10-05 实抓映射）；entry 保持开单密度 34px / 8px / 全格线——键入效率优先）
   - 中性色/品牌色直引 :root 全局 token（--tbl-* 与 --bp-*，styles/css-vars.ts
     注入）：挂 :root 即沿 DOM 树继承，teleport 浮层同饮一源，不再需要字面量
     fallback 自持（CSS 注释内写 token 名禁止「星号后紧跟斜杠」的连写——那会
     提前闭合注释、毒化后续规则）
   ========================================================================== */
.pt-root {
  --pt-border: var(--tbl-border);
  --pt-border-weak: var(--tbl-border-weak);
  --pt-th-bg: var(--tbl-header-bg);
  --pt-primary: var(--bp-primary);
  --pt-error: var(--bp-error);
  --pt-error-text: var(--bp-error-text);
  --pt-row-active-bg: var(--bp-primary-bg);
  --pt-selected-bg: var(--bp-primary-bg);
  --pt-highlight-bg: var(--bp-primary-bg);
  --pt-text: var(--bp-text-body);
  --pt-text-weak: var(--bp-text-weak);
  /* 前导列（序号/选择）文字：次级文本档（antd colorTextSecondary / element regular 同档）——
     序号是可读信息非装饰，45% 弱色档发灰（2026-10-03 用户走查），仍次级于正文 */
  --pt-lead-color: var(--bp-text-muted);
  /* 操作件色阶（滚动条拇指 + 列宽手柄刻度同阶同色，2026-10-04 用户走查定稿）：取
     naive-ui 全站滚动条原值（alphaScrollbar 0.25 / hover 0.4）——表格滚动条与全站
     其他滚动条（DocShell/页签/面板，均为 naive n-scrollbar）完全一致 */
  --pt-scroll-thumb: rgba(0, 0, 0, 0.25);
  --pt-scroll-thumb-hover: rgba(0, 0, 0, 0.4);
  --pt-summary-h: 36px;
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

/* ---- 形态 token ---- */
.mode-entry {
  --pt-row-h: var(--tbl-row-h);
  --pt-cell-pad-x: var(--tbl-cell-pad-x);
  --pt-row-hover: var(--tbl-row-hover);
  --pt-hairline: var(--pt-border-weak);
}

/* entry 明细上限内部滚动（2026-10-05 用户定稿，录入网格最佳实践：网格自管滚动、
   页面在录入会话中静止）：max-height 视口推导——开单页实测上方固定件（顶栏/页签/
   DocShell 头部字段区）约 193px、下方（折扣卡 + 提交栏 + 环衬）约 187px，取 380px
   留安全余量，效果 = 滚到最深时合计条与提交栏仍在屏内；下限 = 表头 + 3 行 + 合计
   （矮视口时宁可页面滚也不把表压残——60px 级的 cap 会令点击行触发自动滚动、锚格
   漂移）。sticky 表头与表外合计条是既有地基。min-height 保底 8 数据行 + 表头（空单
   不塌成一条线，录入区保持在场），短视口时让位于 cap（min() 保证 min ≤ max）。
   antd scroll.y / AG Grid 默认 / ERP 开单惯例同构 */
.pt-root.mode-entry {
  --pt-entry-cap: max(calc(100dvh - 380px), calc(var(--pt-row-h) * 4 + var(--pt-summary-h) + 2px));
  max-height: var(--pt-entry-cap);
  min-height: min(calc(var(--pt-row-h) * 9 + 2px), var(--pt-entry-cap));
}

.pt-root.mode-entry.has-summary {
  min-height: min(calc(var(--pt-row-h) * 9 + var(--pt-summary-h) + 2px), var(--pt-entry-cap));
}

/* display 形态对齐 shadcn Table 源码（2026-10-05）：行 h-10 = 40px ✓、表头
   font-medium = 500（原 600）、行悬停 muted@50% 叠白恰为原 surface-muted 值零改动。
   格距 12px（2026-10-05 用户走查"手柄与表头标题太挤"）：shadcn 的 8px（px-2）是无
   刻度表格的规格，贴界常驻刻度需要更宽的文字走廊——AG Grid v36 源码表头/数据格同值
   16px（cell-horizontal-padding = grid-size 8 × 2，同值保文本对齐是硬约束），取 12
   保我们的紧凑密度（4px 网格）；刻度两侧文字走廊 18px → 26px（AG 34px） */
.mode-display {
  --pt-row-h: 40px;
  --pt-cell-pad-x: 12px;
  --pt-row-hover: var(--bp-surface-muted);
  --pt-hairline: var(--bp-line-weak);
}

/* ---- 数据区（滚动容器 + 覆盖层锚）---- */
/* body 是 wrap 的定位锚父（antd Spin 包裹层同构）：空态/加载遮罩作为它的绝对定位子级，
   不在滚动容器内——横/纵向滚动都不带走，且天然只框数据区（分页条/合计条不入镜） */
.pt-body {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* ---- 滚动容器 ---- */
.pt-wrap {
  width: 100%;
  flex: 1;
  min-height: 0;
  overflow: auto;
  /* 表格被 min-width 撑开后其宽度作为滚动容器的内在尺寸向 flex 祖先（min-width:auto）传染，
     溢出收敛不到本容器——contain 后行向内在尺寸按"无内容"计，横向滚动条正常出现（pitfalls ㉚） */
  contain: inline-size;
  background: var(--bp-surface);
  scroll-padding-top: var(--pt-row-h);
  scroll-padding-left: calc(var(--pt-sel-w, 0px) + var(--pt-idx-w, 0px));
  position: relative;
}

.pt-wrap::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.pt-wrap::-webkit-scrollbar-thumb {
  /* 拇指圆头 = 宽度之半的几何值，恰与 xs 档同值——归源 token */
  border-radius: var(--bp-radius-xs);
  background: var(--pt-scroll-thumb);
}

.pt-wrap::-webkit-scrollbar-thumb:hover {
  background: var(--pt-scroll-thumb-hover);
}

.pt-wrap::-webkit-scrollbar-corner {
  background: transparent;
}

@supports not selector(::-webkit-scrollbar) {
  .pt-wrap {
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 0, 0, 0.25) transparent;
  }
}

/* ---- 主表 ---- */
.pt-table {
  width: 100%;
  /* separate + 零间距：sticky 表头在 collapse 下会丢边框 */
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  /* 字号 = base 14px（antd/element/naive 数据网格共识：中文 13px 笔画发糊，靠字重分层不靠缩字号） */
  font-size: var(--bp-text-base);
  font-variant-numeric: tabular-nums;
}

.pt-table .pt-col-sel {
  width: var(--pt-sel-w);
}

.pt-table .pt-col-idx {
  width: var(--pt-idx-w);
}

.pt-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: var(--pt-row-h);
  padding: 0 var(--pt-cell-pad-x);
  background: var(--pt-th-bg);
  font-weight: 500;
  font-size: var(--pt-th-fs, inherit);
  color: var(--pt-text);
  text-align: left;
  user-select: none;
  border-bottom: 1px solid var(--pt-border);
}

/* 表格岛（2026-10-05 双形态定稿：display 先行、销售开单随后点名对齐）——shadcn 官方
   data-table 容器定式 overflow-hidden + rounded-md + border，body 层即岛（含滚动条/
   空态/加载层），表头带 zinc-50 被裁出圆角；嵌套递减：main 14 → 页根 13 → 表格岛 8
   （token --bp-radius-md）。entry 保留开单必备（满格线/激活格描边/34 行密度），外缘
   格线让位岛框（见 mode-entry 外缘规则）；焊接合计条时岛收上圆角、合计条收底圆角拼合 */
.pt-body {
  overflow: hidden;
  border: 1px solid var(--pt-border);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface);
}

/* 焊接合计条时的岛拼合：岛去底框、底角让位（合计条侧框续岛侧框、自收底圆角） */
.pt-root.has-summary .pt-body {
  border-bottom: none;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

/* display 表头 500/14px：shadcn TableHead 源码 font-medium，与正文同字重靠行高与底色分层 */
.mode-display .pt-table th {
  font-weight: 500;
}

.mode-entry .pt-table th {
  border-right: 1px solid var(--pt-border);
}

.pt-table .ta-center {
  text-align: center;
}

.pt-table .ta-right {
  text-align: right;
}

/* 对齐列的表头内容随列对齐（flex 容器内 text-align 不作用于子项，经 justify-content 承接） */
.pt-table th.ta-center .pt-th-comp {
  justify-content: center;
}

.pt-table th.ta-right .pt-th-comp {
  justify-content: flex-end;
}

/* 对齐列的格内容同理承接（2026-10-08 随 slot 格内衬一并补齐：slot 内容是 flex 子项，
   td 的 text-align 对它无效——此前 slot 格的 center/right 实际不生效靠内容自宽遮丑）；
   .pt-text 是 flex:1 满宽子项、其内联文本走 td 的 text-align，不受影响 */
.pt-table td.ta-center .pt-cell-inner {
  justify-content: center;
}

.pt-table td.ta-right .pt-cell-inner {
  justify-content: flex-end;
}

/* 可排序列：hover 高亮 + 指针（"看得出来能排"） */
.pt-table th.is-sortable {
  cursor: pointer;
}

.pt-table th.is-sortable:hover .pt-th-label {
  color: var(--pt-primary);
}

.pt-table th.is-sortable:hover {
  background: var(--bp-surface-shade);
}

.pt-sort-ind {
  flex: none;
  margin-left: 4px;
  color: var(--pt-text-weak);
}

.pt-table th.is-sorted .pt-sort-ind {
  color: var(--pt-primary);
}

/* 表头内容容器（AG Grid .ag-header-cell-comp-wrapper 同构）：flex 单行、垂直居中 */
.pt-th-comp {
  display: flex;
  align-items: center;
  height: 100%;
  min-width: 0;
}

/* 标题单行截断省略号（AG Grid .ag-header-cell-text 同款 hidden + ellipsis + 单行）：
   列窄容不下时显示 …，永不换行——换行会把表头与数据行高撑开，AG Grid 默认不换行、
   wrap 是显式 opt-in */
.pt-th-label {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- 列宽手柄（AG Grid v36 Alpine/Quartz 同款规格，2026-10-03 用户点名） ---- */
/* 命中区 8px 骑界（右邻列压 3px）、col-resize；刻度常显：2px × 30% 表头高、垂直居中、
   中性灰（前景 15%，非品牌色）。源主题零条 hover/拖拽变色规则——affordance = 常显
   刻度 + 指针，不搞渐进披露 */
.pt-resizer {
  position: absolute;
  top: 0;
  right: -3px;
  width: 8px;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: col-resize;
}

/* 右固定列的左缘手柄（AG Grid .ag-grid-pinned-right-cells 定位规则同构，拖拽方向在交互层
   取反：拖左=加宽）。一律收进本列（left:0，不骑界压左邻）——seam split：中心↔右固定的缝
   上两把手柄各骑界 ±3 时命中区重叠 6px、右固定 z3 全胜致中心列仅剩 2px 有效区（2026-10-04
   用户复现拖拽冲突）；收进后缝处 16px 交互带左右各 8px 零重叠 */
.pt-resizer.is-left {
  right: auto;
  left: 0;
}

/* 刻度贴列边界内侧（AG Grid 骑界中心，1px 级差异）：sticky 表头各格自成层叠上下文，
   跨界 1px 会被右邻表头不透明底盖住——AG Grid 靠 resize 元素 z-index:2 逃逸，此处不可得。
   颜色 = AG Grid v36 Quartz 原值（实抓 ag-theme-quartz.css：handle-color 链到
   secondary-border-color 链到 前景色 15% 混色；2026-10-05 用户点名回归原样式，
   2026-10-04 的"与滚动条拇指同阶 0.25"决策作废——滚动条拇指自身仍 0.25 不动）。
   长度 35%（2026-10-05 用户走查两轮定稿："有点短"上调 40% 后又"有点高，和表头标题
   高度差不多就行"——35% × display 40px = 14px 恰为标题字高，entry 34px 得 11.9px，
   与 AG Grid 绝对档 14.4px 同域） */
.pt-resizer::after {
  content: '';
  position: absolute;
  right: 3px;
  width: 2px;
  height: 35%;
  top: calc(50% - 17.5%);
  background-color: color-mix(in srgb, transparent, var(--pt-text) 15%);
}

.pt-resizer.is-left::after {
  right: auto;
  left: 0;
}

/* 末列（非右固定）手柄钳制为全内置：单表结构里绝对定位外伸计入可滚动区域——骑界 3px 会
   把 scrollWidth 撑大，滚到最右时表格右缘与滚动条间留 3px 白缝（AG Grid 多容器结构手柄
   不在滚动元素内、不付此代价）。命中区等宽 8px 整体内移、刻度贴边界位置不变，外伸那 3px
   本就压在滚动条 gutter 上无可抓实处，钳掉零损失 */
.pt-resizer.is-last {
  right: 0;
}

.pt-resizer.is-last::after {
  right: 0;
}

/* seam split（与 is-last 同属"收进本列"家族）：右邻是右固定列的右缘手柄收进本列——
   与对侧左缘手柄（已收进其列）拼成缝处 16px 交互带，左右各 8px 零重叠，消除骑界
   ±3 的 6px 冲突区；刻度贴缝左沿，与对侧刻度相邻成 4px 双刻度（"此缝两侧可调"；
   2026-10-05 曾试双刻度各退 4px 留呼吸，用户否决回归连体） */
.pt-resizer.is-seam {
  right: 0;
}

.pt-resizer.is-seam::after {
  right: 0;
}

/* 键盘焦点刻度主色：超出 AG Grid 的可达性补充（本表手柄支持 ←→ 微调，焦点必须可见；
   AG Grid 无键盘调宽故无此态）。指针态无变色（同源主题） */
.pt-resizer:focus-visible::after {
  background-color: var(--pt-primary);
}

/* entry 满格线形态不画刻度（2026-10-05 用户定稿：竖线即 affordance，刻度冗余）——
   AG Grid 同款取舍：结构层默认 handle-display:none，Quartz 无竖线主题才开 block。
   命中区与拖拽/双击/键盘交互全保留（指针 col-resize + 实时跟手即反馈）；点击手柄
   ←→ 微调时恢复显示主色刻度作在场反馈（排在 display:none 之后靠源序取胜） */
.mode-entry .pt-resizer::after {
  display: none;
}

.mode-entry .pt-resizer:focus-visible::after {
  display: block;
}

/* ---- display 形态手柄：2026-10-05 用户点名"和 AG Grid 样式一样"，双形态统一回
   v36 原规格刻度（2px×30% 常驻、零交互态规则）——display 专属覆盖块（hover 披露、
   全高结构线两轮）退役，见 git 历史；颜色同步回归 AG Grid 原值（见下方刻度规则注） ---- */

/* ---- 欠溢出填充列（AG Grid 空白区等价，常驻 0/auto）---- */
/* 格身不画右线（相邻列已有自己的边线，0 宽塌缩时避免双线）；悬停/已选底色随行流过。
   entry 变体提高选择器优先级：满格线形态的 td/th 右线规则不落在 0 宽填充格上（会多画
   1px 线） */
.pt-table th.pt-filler,
.pt-table td.pt-filler,
.mode-entry .pt-table th.pt-filler,
.mode-entry .pt-table td.pt-filler {
  border-right: none;
  cursor: default;
}

/* ---- 数据格 ---- */
.pt-table td {
  height: var(--pt-row-h);
  padding: 0;
  vertical-align: middle;
  overflow: hidden;
}

/* entry：数据格全格线（键入密集，视觉密度高）；display：仅行底 hairline，无竖线（无线表格） */
.mode-entry .pt-table td {
  border-right: 1px solid var(--pt-border-weak);
  border-bottom: 1px solid var(--pt-border-weak);
}

/* entry 外缘格线让位岛框（2026-10-05 岛化；2026-10-06 修判定单源化）：末数据列右线恒归零、
   岛框独挑右缘——无论填充列 0 宽贴边（弹性列独吃余量时）还是 auto 留白，都不出双线。
   判定用 .is-last 类（模板由 lastColKey 派生，与手柄同源）：:last-child 恒落在合成填充列上，
   弹性列在场填充 0 宽时末数据列右线贴岛框成 2px 深线（开单页备注列复现）；末行右缘同理；
   末行底线的处理见下方归零规则 */
.mode-entry .pt-table th.is-last,
.mode-entry .pt-table td.is-last {
  border-right: none;
}

.mode-display .pt-table td {
  border-bottom: 1px solid var(--pt-hairline);
}

/* 末行底线归零（2026-10-05 用户定稿"下方是岛框"结构规则，naive DataTable 同款——
   cM('last-row') border-bottom: 0）：末行下方是岛框时（display 恒如此；entry 无合计条
   同构），岛框即末行收尾线——贴底态 hairline 与岛框相邻成双线带（用户指认颜色加重），
   空白态末行悬空白收笔（naive/AG Grid 同长相）。entry 有合计条时保留：那是数据与
   合计的分缝线，岛框不在那条边上（此前单行场景恢复的即是它） */
.mode-display .pt-table tbody tr:last-child td,
.mode-entry:not(.has-summary) .pt-table tbody tr:last-child td {
  border-bottom: none;
}

/* td 保持 table-cell（骨架），flex 下沉到内层 div——td 直接改 display 会脱离表格格式上下文致布局塌陷 */
.pt-cell-inner {
  display: flex;
  align-items: center;
  width: 100%;
  height: 100%;
}

/* slot 格默认格内衬（2026-10-08 定稿）：与 .pt-text/.pt-input 同 token 单源——操作列等
   slot 内容不再贴边、且与相邻文本列值基线对齐（此前 slot 值贴格缘 vs 文本值 12px 的
   隐性错位一并修正）；贴边自理（整格自绘背景/满格交互）由 ProColumn.bleed 显式退出 */
.pt-table td.pt-cell.is-slot .pt-cell-inner {
  padding: 0 var(--pt-cell-pad-x);
}

/* display：slot 内容在格内裁剪（列窄于内容时不逃出表格）。逃出内容会计入滚动容器的
   可滚动区域——固定列场景下多出的幽灵滚动区间使 sticky 目标越过行缘被 containing
   block 钳制，固定列随滚动位移（2026-10-04 用户复现：操作列 60px < 按钮自然宽
   108px，scrollWidth +48、滚到最右固定列左移 48px）。AG Grid 固定容器 / antd 固定列
   同款裁剪行为；entry 不动（无 slot 溢出场景） */
.mode-display .pt-table td.pt-cell .pt-cell-inner {
  overflow: hidden;
}

.pt-table td.pt-cell:not(.is-static) {
  cursor: text;
}

.mode-display .pt-table td.pt-cell {
  cursor: default;
}

.pt-table td.pt-cell.is-locked {
  cursor: not-allowed;
}

/* ---- 前导列（选择/序号）：sticky 冻结 ---- */
.pt-table th.pt-lead,
.pt-table td.pt-lead {
  text-align: center;
  color: var(--pt-lead-color);
  position: sticky;
  background: var(--bp-surface);
}

/* 前导列表头与其他表头同底色（--pt-th-bg，不孤零零一块白）；数据行前导格保持白底
   （sticky 遮挡底必须不透明） */
.pt-table th.pt-lead {
  z-index: 3;
  background: var(--pt-th-bg);
}

.pt-table td.pt-lead {
  z-index: 1;
}

.pt-table .pt-sel-head,
.pt-table .pt-sel-cell {
  left: 0;
}

/* 序号列左缘不画线：岛框即表格左缘（2026-10-05 岛化前此线是 entry 的表左框，与岛框
   同色相邻成 2px 叠带——用户指认"左边 border 很深"；display 无 sel 列时它也在左缘、
   原本就是 none；两形态统一由岛框接管） */
.pt-table .pt-idx {
  left: var(--pt-sel-w, 0px);
}

.pt-table td.pt-idx {
  background: var(--bp-surface);
}

/* ---- entry 行操作：悬停时居中换位（序号隐藏、⊕⊖ 居中现身），零过渡动画 ----
   （2026-10-05 用户走查：右置按钮组 + 序号左移滑移 + 淡入淡出"显得难受"——撤动画、
   换回居中换位的瞬时交互；固定行形态无 ⊕⊖，序号恒显） */
.pt-idx-num {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 序号换位只在 entry 生效（display 无 ⊕⊖ 可换，悬停藏序号 = 凭空消失，2026-10-05
   用户在 display 演示页指认）；固定行形态同样恒显 */
.pt-root.mode-entry:not(.is-fixed-rows) .pt-table tbody tr:hover .pt-idx-num {
  opacity: 0;
}

.pt-row-ops {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  opacity: 0;
  pointer-events: none;
}

.pt-table tbody tr:hover .pt-row-ops {
  opacity: 1;
  pointer-events: auto;
}

.pt-row-op {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: var(--bp-text-invert);
  cursor: pointer;
}

.pt-row-op.is-add {
  background: var(--pt-primary);
}

.pt-row-op.is-del {
  background: var(--pt-error);
}

.pt-row-op:hover {
  opacity: 0.85;
}

/* ---- 行状态底色（不透明——sticky 遮挡底必须不透明） ---- */
/* 激活行（entry）：品牌浅蓝焦点锚点 */
.mode-entry .pt-table tbody tr.is-row-active td {
  background: var(--pt-row-active-bg);
}

.mode-entry .pt-table tbody tr.is-row-active td.pt-cell.is-active {
  background: var(--bp-surface);
}

/* 已选行（display）：主色淡染 */
.mode-display .pt-table tbody tr.is-selected td {
  background: var(--pt-selected-bg);
}

/* 当前行（display 主从联动，2026-10-08）：主色浅底（与 entry 激活行同源 token），
   排在已选行之后——同行兼态时当前行优先（单行焦点 > 多行集合成员） */
.mode-display .pt-table tbody tr.is-row-active td {
  background: var(--pt-row-active-bg);
}

/* 悬停：entry 灰（瞬态路过），display 更轻一档 */
.pt-table tbody tr:not(.is-row-active):not(.is-selected):hover td {
  background: var(--pt-row-hover);
}

/* entry 可编辑格自身悬停：白底 + 主色描边（与激活态同款） */
.mode-entry .pt-table tbody tr:hover td.pt-cell:not(.is-static):hover {
  background: var(--bp-surface);
}

/* ---- 编辑态 / 校验态描边 ---- */
/* 描边粗细 1px（2026-10-05 用户走查"2px 有点粗"）：表格全线语言本就是 1px（hairline/
   格线/岛框），34px 行高上 2px inset 占 6% 偏重；1px + 高饱和主色/错误色照样醒目——
   靠颜色做辨识不靠粗细（AG Grid 格焦点同款 1px）。激活/悬停/错误三态同刻度 */
.mode-entry .pt-table td.pt-cell.is-active,
.mode-entry .pt-table tbody td.pt-cell:not(.is-static):hover {
  box-shadow: inset 0 0 0 1px var(--pt-primary);
}

/* 校验失败格：红描边常显且压过悬停/激活的主色描边（错误态 > 交互态） */
.mode-entry .pt-table tbody td.pt-cell.is-error,
.mode-entry .pt-table tbody td.pt-cell.is-error:hover {
  box-shadow: inset 0 0 0 1px var(--pt-error);
}

/* 空的可编辑格悬停时用 placeholder 提示（纯 CSS，不切换元素） */
.mode-entry .pt-table tbody td.pt-cell:not(.is-static):hover .pt-text.is-blank::before {
  content: attr(data-placeholder);
  color: var(--pt-text-weak);
}

/* ---- 文本通道 ---- */
/* 零值/下限警示红（与校验描边分属文本/描边两通道）；弱色降噪让位于红字（警示 > 降噪） */
.pt-table td.pt-cell .pt-text.is-zero-warn {
  color: var(--pt-error-text);
}

.pt-table td.pt-cell .pt-text.is-weak:not(.is-zero-warn) {
  color: var(--pt-text-weak);
}

.pt-table td.pt-cell .pt-text.is-blank {
  color: var(--pt-text-weak);
}

.pt-text {
  flex: 1;
  min-width: 0;
  padding: 0 var(--pt-cell-pad-x);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 与 .pt-text 同为 flex 居中的单行盒（高度自适应行高，不撑满单元格）：input 一旦
   height:100%，Chrome 的内部垂直居中像素吸附低 1px，激活切换 span↔input 时文字跳动 */
.pt-input {
  flex: 1;
  min-width: 0;
  padding: 0 var(--pt-cell-pad-x);
  border: none;
  outline: none;
  background: transparent;
  font: inherit;
  color: inherit;
  /* Chromium UA 给 input 写死 text-align:start，须显式继承 td 对齐（右对齐列否则激活即左跳） */
  text-align: inherit;
}

.pt-input::placeholder {
  color: var(--pt-text-weak);
}

/* ---- 固定列（display）---- */
/* 层叠阶梯（显式声明，禁 DOM 顺序赌运气）：tbody 普通格不定位 < tbody 固定格/前导格 1 <
   thead 普通格 2 < thead 固定格/前导格 3 < 组件浮层（loading 5）。渲染序把 start 固定列
   排在 DOM 最前——固定表头若与普通表头同层，滚动时后渲染的普通表头会盖住固定表头 */
.pt-table th.is-pin-start,
.pt-table td.is-pin-start {
  position: sticky;
  z-index: 1;
  background: var(--bp-surface);
}

.pt-table th.is-pin-start {
  z-index: 3;
  background: var(--pt-th-bg);
}

.pt-table th.is-pin-end,
.pt-table td.is-pin-end {
  position: sticky;
  z-index: 1;
  background: var(--bp-surface);
}

.pt-table th.is-pin-end {
  z-index: 3;
  background: var(--pt-th-bg);
}

/* 已选/悬停行的固定列随行同色（sticky 遮挡底必须不透明） */
.pt-table tbody tr.is-selected td.is-pin-start,
.pt-table tbody tr.is-selected td.is-pin-end {
  background: var(--pt-selected-bg);
}

/* 当前行固定列随行同色 */
.pt-table tbody tr.is-row-active td.is-pin-start,
.pt-table tbody tr.is-row-active td.is-pin-end {
  background: var(--pt-row-active-bg);
}

.pt-table tbody tr:not(.is-row-active):not(.is-selected):hover td.is-pin-start,
.pt-table tbody tr:not(.is-row-active):not(.is-selected):hover td.is-pin-end {
  background: var(--pt-row-hover);
}

/* 固定列滚动阴影（naive-ui DataTable 同款架构，2026-10-03 用户点名替换旧 4px 外投影）：
   固定区边缘格外挂 36px 阴影条（::after 向滚动区右伸 / ::before 左伸），激活时叠 inset
   阴影——最浓在固定列边界、向滚动内容渐隐（naive light 原值 rgba(0,0,0,.18)，浓于旧值
   .12）；未激活无阴影，box-shadow 过渡 .2s 淡入淡出（naive --n-bezier 同曲线）。
   静止态无竖线（2026-10-03 用户定稿：display 无竖线设计贯彻到固定列边缘与前导列） */
.pt-table th.is-pin-start-edge::after,
.pt-table td.is-pin-start-edge::after {
  content: '';
  position: absolute;
  top: 0;
  /* bottom 不外伸：-1px 会在末行戳出表底 1px 计入 scrollHeight，岛化吃掉旧 2px 余量后
     暴露成幽灵竖向滚动条（2026-10-05 开单页实测 scrollH 307 vs 内容 306，二分定位
     至本伪元素）；inset 阴影横向渐隐，底缘 1px 无视觉意义 */
  bottom: 0;
  right: -36px;
  width: 36px;
  pointer-events: none;
  transition: box-shadow 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}

.pt-table th.is-pin-end-edge::before,
.pt-table td.is-pin-end-edge::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -36px;
  width: 36px;
  pointer-events: none;
  transition: box-shadow 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}

/* 左固定列阴影：滚离左端即亮（左固定列开始遮住内容） */
.pt-root.is-scroll-start .pt-table th.is-pin-start-edge::after,
.pt-root.is-scroll-start .pt-table td.is-pin-start-edge::after {
  box-shadow: inset 12px 0 8px -12px rgba(0, 0, 0, 0.18);
}

/* 右固定列阴影：未滚到最右就亮（初始即亮，提示右固定列之下还有内容），到最右熄灭 */
.pt-root:not(.is-scroll-end) .pt-table th.is-pin-end-edge::before,
.pt-root:not(.is-scroll-end) .pt-table td.is-pin-end-edge::before {
  box-shadow: inset -12px 0 8px -12px rgba(0, 0, 0, 0.18);
}

/* 边缘格放开 overflow：阴影条要伸出格外盖在滚动内容上（naive 同款）；格内内容裁剪由
   .pt-cell-inner/.pt-text 自行完成 */
.pt-table td.is-pin-start-edge,
.pt-table td.is-pin-end-edge {
  overflow: visible;
}

/* ---- 空态覆盖层（display，AG Grid overlay 同构）---- */
/* body 层绝对定位（不在滚动容器内，横/纵向滚动都不带走）；让开吸顶表头、框满剩余数据区，
   文案相对视口居中（旧占位行按整表宽居中，横向溢出时偏出视口）。pointer-events:none =
   无 hover 反馈、不挡任何指针行为；层在表头（z2/3）之下 */
.pt-empty {
  position: absolute;
  top: var(--pt-row-h);
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--pt-text-weak);
  pointer-events: none;
}

.pt-empty span {
  font-size: var(--bp-text-sm);
}

/* ---- 加载遮罩（对接 isFetching 惯例）：与空态同框（同一矩形内居中）——圆圈中心即
   空态图标中心，加载→空切换零跳动；数据区锚定，分页条不入蒙层（antd Spin 同款），
   表头保持可见可交互（AG Grid overlay 居表头之下同款） ---- */
.pt-loading {
  position: absolute;
  top: var(--pt-row-h);
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.6);
}

.pt-loading-spin {
  width: 22px;
  height: 22px;
  border: 2px solid var(--pt-border);
  border-top-color: var(--pt-primary);
  border-radius: 50%;
  animation: pt-loading-spin 0.8s linear infinite;
}

@keyframes pt-loading-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---- 合计条（表外固定，与列解耦） ---- */
.pt-summary {
  flex: none;
  display: flex;
  align-items: center;
  gap: 28px;
  height: var(--pt-summary-h);
  padding: 0 var(--pt-cell-pad-x);
  background: var(--pt-th-bg);
  border-left: 1px solid var(--pt-border);
  border-right: 1px solid var(--pt-border);
  border-bottom: 1px solid var(--pt-border);
  /* 与岛拼合的底角（2026-10-05 岛化）：侧框续岛侧框、底角收岛同值圆角 */
  border-radius: 0 0 var(--bp-radius-md) var(--bp-radius-md);
  font-size: var(--bp-text-lg);
  white-space: nowrap;
}

.pt-summary-label {
  font-weight: 600;
  color: var(--pt-text);
}

.pt-summary-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}

.pt-summary-item .seg-label {
  color: var(--bp-text-muted);
}

.pt-summary-item .seg-value {
  font-weight: 600;
  color: var(--pt-text);
  font-variant-numeric: tabular-nums;
}

.pt-summary-note {
  margin-left: auto;
  font-size: var(--bp-text-sm);
  color: var(--pt-text-weak);
}

/* ---- 分页条 ---- */
.pt-pager {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0 8px 0;
}

.pt-pager-total {
  font-size: var(--bp-text-sm);
  color: var(--pt-text-weak);
}

/* sr-only（读屏专用视觉隐藏） */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
