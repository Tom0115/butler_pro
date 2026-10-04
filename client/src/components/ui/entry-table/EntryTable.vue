<script setup lang="ts" generic="Row extends EntryRow">
import { computed, ref, watch, watchEffect } from 'vue';
import UiIcon from '../ui-icon/UiIcon.vue';
import EntrySuggestLayer from './EntrySuggestLayer.vue';
import { sanitizeMoneyInput } from '@/utils/money-input';
import { writeCell } from './cell';
import { isStatic, useActiveCell } from './use-active-cell';
import {
  ColumnSettingsPanel,
  alignClass,
  useColumnSettings,
  useColumnWidth,
} from '@/components/ui/table-kernel';
import { useSuggest } from './use-suggest';
import type { EntryColumn, EntryRow, EntryTotalSegment } from './types';

defineOptions({ name: 'EntryTable' });

// 序号列宽度（px）——与 CSS 的 --et-idx-w 单源：根元素内联绑定该 CSS 变量，
// 样式侧只 var() 引用不再写字面量，改宽度只动这里（内核 useColumnWidth 的 leadColumnWidth 同源引用）
const IDX_COL_WIDTH = 56;

// 开单专用表格（脱离 DataTable/AG Grid 的键入密集封装）。本文件只留装配、主表格模板与骨架样式；
// 设计决策与接入指南见同目录 README.md 与 AGENTS.md frontend.md「EntryTable」节，要点：
// - 行数据由消费方持有（rows 传入，组件原位改值不换行对象）；增删意图经 insert-row/delete-row 外抛
// - 编辑态/候选两个 composable 同目录；列宽/列配置原语在 table-kernel（与 DisplayTable 共享，
//   2026-09-29 抽内核）；候选下拉层为子组件
// - 序号列组件自有（配置入口 + 行操作 ⊕⊖ + 合计标签，sticky 冻结）；sticky 依赖 separate 边框

const props = withDefaults(
  defineProps<{
    columns: EntryColumn[];
    rows: Row[];
    // 表格标题（仅供读屏，视觉隐藏）
    caption?: string;
    // 列宽调整的持久化键（localStorage），不传则调整只在本次挂载内有效
    persistenceKey?: string;
    // 合计条（2026-09-28 表外固定，与列解耦——单据级汇总不随列序/显隐/横滚移动，取代列对齐
    // tfoot）：有序段数组从左到右分段展示 label+value；数值计算与格式化归消费方
    totals?: EntryTotalSegment[];
    // 合计条首格标签
    totalsLabel?: string;
    // 合计条尾部弱化备注（如"以出库后为准"的本地预览免责）
    totalsNote?: string;
    // 是否展示「配置展示列」入口（序号列表头图标），默认开；显隐/顺序持久化跟随 persistenceKey，
    // 未传则仅本次挂载有效
    showColumnSettings?: boolean;
    // 校验失败标记：key = `${行下标}:${列key}`、value = 悬停展示的错误信息（空串仅描边不 title）。
    // 受控输入——每次保存失败传**新对象**（引用变化即重置内部撤下记录）；格子收到有效输入即撤下
    // 该格标记、行增删（长度变化）全清（下标锚定的标记在增删行后必然错位，宁可全清待重新保存
    // 再标）；保存成功传空对象即可
    cellErrors?: Record<string, string>;
    // 固定行文档（盘点快照这类行由外部定义的单据）：隐藏行内 ⊕⊖、Ctrl+D 禁用、末行末格
    // Enter/Tab 不请求插行——行集合不可变，键盘流只在既有行间推进（首格/末格即边界）
    fixedRows?: boolean;
  }>(),
  {
    caption: '明细',
    persistenceKey: undefined,
    totals: undefined,
    totalsLabel: '合计',
    totalsNote: undefined,
    showColumnSettings: true,
    fixedRows: false,
  },
);

const emit = defineEmits<{
  // 激活格变化（行下标 + 列 key）；null 表示离开表格
  'active-cell-change': [cell: { row: number; key: string } | null];
  // 列宽调整完成（拖拽提交或双击重置；width = null 表示已重置回列定义宽度）
  'column-width-change': [change: { key: string; width: number | null }];
  // 展示列集合变化（面板勾选/重置，勾选即时生效）；payload = 当前隐藏列 key 数组
  'column-visibility-change': [hiddenKeys: string[]];
  // 列顺序变化（面板拖拽/键盘微调/重置）；payload = 当前完整列 key 顺序（含隐藏列）
  'column-order-change': [keys: string[]];
  // 请求在 index 处插入一行（行内加号 = 当前行下一行；末行末格 Enter/Tab = rows.length）：消费方 splice 即可，焦点由组件接管
  'insert-row': [index: number];
  // 请求删除某行（行内减号）：消费方 splice 即可；被删行若在编辑中，激活格身份守卫会自动退出
  'delete-row': [index: number];
  // 请求把上一行复制进 index 行（Ctrl+D，组件已守卫：index > 0 且该行所有可见列原值为空或
  // 等于列 emptyDefault 回退基线——覆盖已有录入是危险操作一律拒绝）。抄哪些字段归消费方：
  // 行内非列状态（如 productId）与行唯一键（如 key）只有消费方知道——与 insert-row/delete-row
  // 同款意图外抛模式
  'copy-row-above': [index: number];
}>();

// 表格骨架的 DOM 句柄：列宽拖拽用 table/col（候选层已 teleport 到 body 的 fixed 层，
// 定位自持于 useSuggest——不再需要 wrap 句柄与坐标系约定）
const tableEl = ref<HTMLTableElement | null>(null);

// ---------------- 装配：列配置（显隐/顺序） / 列宽 / 编辑态 / 候选 ----------------

// 配置面板的数据面（hiddenKeys + orderKeys + 持久化），可见列派生后贯穿下方所有装配与模板；
// composable 与面板视图都在 table-kernel（与 DisplayTable 共享）
const {
  hiddenKeys,
  orderedColumns,
  toggleColumn,
  setOrder,
  isAtDefault,
  resetColumns,
} = useColumnSettings({
  columns: () => props.columns,
  persistenceKey: () => props.persistenceKey,
  // 既有命名空间：老用户已存的列配置 key 一字不改（butler-entry-table-cols:<key>）
  storageNamespace: () => 'butler-entry-table',
  emitVisibility: (keys) => emit('column-visibility-change', keys),
  emitOrder: (keys) => emit('column-order-change', keys),
});
const visibleColumns = computed(() =>
  orderedColumns.value.filter((c) => !hiddenKeys.value.has(c.key)),
);

const { effectiveWidth, setColEl, onResizeStart, resetWidth } = useColumnWidth({
  columns: () => visibleColumns.value,
  persistenceKey: () => props.persistenceKey,
  // 既有命名空间：老用户已拖的列宽 key 一字不改（butler-entry-table-widths:<key>）
  storageNamespace: () => 'butler-entry-table',
  leadColumnWidth: () => IDX_COL_WIDTH,
  tableEl,
  emit: (change) => emit('column-width-change', change),
});

const cell = useActiveCell<Row>({
  rows: () => props.rows,
  columns: () => visibleColumns.value,
  canInsertRows: () => !props.fixedRows,
  emit: {
    activeCellChange: (c) => emit('active-cell-change', c),
    insertRow: (index) => emit('insert-row', index),
    deleteRow: (index) => emit('delete-row', index),
  },
});
// 激活列 key：激活列表头强调用（与激活行底色构成十字锚点）
const activeColKey = computed(() => cell.activeCell.value?.key ?? null);
const {
  isActive,
  isActiveRow,
  isLockedCell,
  activate,
  setActive,
  clearActive,
  setActiveInputEl,
  moveNext,
  movePrev,
  moveVertical,
  moveAdjacent,
  requestInsert,
  requestDelete,
} = cell;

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

// ---------------- 校验失败标记 ----------------

// 存活标记副本：props 是受控输入（保存失败标一批、保存成功清空），「输入即消」是交互衍生的
// 显示衰减——两者不能同置一处（撤下不该让消费方买单），组件内拷贝后自行衰减
const liveCellErrors = ref<Record<string, string>>({});
watch(
  () => props.cellErrors,
  (e) => {
    liveCellErrors.value = { ...(e ?? {}) };
  },
  { immediate: true },
);
// 行集合长度变化（增/删行）即全清：标记按行下标锚定，增删后下标平移、错位即误导
watch(
  () => props.rows.length,
  () => {
    liveCellErrors.value = {};
  },
);

function cellErrorOf(rowIndex: number, key: string): string | undefined {
  return liveCellErrors.value[`${rowIndex}:${key}`] || undefined;
}

// decimal 列输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态——合法态恒等（正常键入
// 零干扰、光标不跳），垃圾粘贴不再以原文停留（写回 row 后 v-model 即时同步 DOM）。
// 文本列不碰——候选搜索需要字母。规则与 MoneyInput 同源（utils/money-input.ts）。
// 纯非法字符击键（如全选后敲字母）：拒绝本次输入、恢复最近合法值——非法字符被吞，
// "本格只认数字"的标准反馈，110 不会被打字误伤清空；显式删除到空（el.value === ''）
// 是明确意图，不受影响。恢复后光标落末尾，属可接受的吞键副作用。
// 返回 false = 本次输入被吞（调用方即止，不进候选搜索与 onChange）
function sanitizeDecimalInput(e: Event, row: Row, col: EntryColumn): boolean {
  const el = e.target as HTMLInputElement;
  const s = sanitizeMoneyInput(el.value);
  if (s === '' && el.value !== '') {
    writeCell(row, col.key, lastValid);
    el.value = lastValid;
    return false;
  }
  if (s !== el.value) {
    writeCell(row, col.key, s);
    el.value = s;
  }
  lastValid = s;
  return true;
}

// 单元格输入统一入口（编排）：decimal 列净化（吞键即止）→ 撤校验失败标记 → 候选搜索（suggest 列）
// → onChange 行内联动。IME 组合中后三者不触发——compositionend 后浏览器会补发一次 input 事件，
// 最终值必触发一次
function onCellInput(e: Event, row: Row, ri: number, col: EntryColumn) {
  if ((e as InputEvent).isComposing) return;
  if (col.inputMode === 'decimal' && !sanitizeDecimalInput(e, row, col)) return;
  // 该格收到有效输入：撤下校验失败标记（值已在改；吞键拒绝/组合中不撤——值没变标记仍成立）
  delete liveCellErrors.value[`${ri}:${col.key}`];
  onSuggestCellInput(e, row, ri, col);
  col.onChange?.(row, ri);
}

// 正在编辑的列被隐藏（面板勾掉）：立即退出编辑态——restoreValue 回填原值，候选下拉随激活态清空自行关闭
watchEffect(() => {
  const a = cell.activeCell.value;
  if (a && !visibleColumns.value.some((c) => c.key === a.key)) clearActive();
});

// ---------------- 单元格键盘 / 失焦 ----------------

// Ctrl+D 复制上一行：仅空行受理——"空" = 所有可见列原值为空**或等于列声明的 emptyDefault
// 回退基线**（空行常以基线值初始化，如折扣率 100；基线值不算录入，可见列即用户眼中的"空"）。
// 已有任何实际录入/搜索词都拒绝（覆盖是危险操作），第 0 行无上一行无操作。字段级克隆归消费方
// （事件负载 = 目标行下标，上一行 = index - 1）——行内非列状态与行唯一键只有消费方知道
function requestCopyAbove(rowIndex: number) {
  if (rowIndex <= 0) return;
  const cur = props.rows[rowIndex];
  if (!cur) return;
  const isEmpty = visibleColumns.value.every((c) => {
    const v = cur[c.key];
    if (v == null || String(v).trim() === '') return true;
    return c.emptyDefault != null && String(v) === String(c.emptyDefault);
  });
  if (!isEmpty) return;
  emit('copy-row-above', rowIndex);
  // 整行被抄入 = 该行旧标记全部失效，同步撤下——抄入走 Object.assign 不触发单格 input，
  // 撤下通道监听不到（否则出现"值已修复、红描边还挂着"的矛盾观感）；抄来的值若仍有问题，
  // 下一次保存会重标
  for (const k of Object.keys(liveCellErrors.value)) {
    if (k.startsWith(`${rowIndex}:`)) delete liveCellErrors.value[k];
  }
}

// Enter/Tab 跳格与方向键导航（候选列表开着或搜索在途时先交给候选逻辑处理）。
// ↑↓：单行 input 内本无光标上下移语义，腾作跨行同列导航——目标行该列锁定则跳过找最近可跳行，
// 边界无操作不续行（方向键是导航不推进录入）；候选流占用（开着或在途）时已被上面的分支接管（换高亮）。
// ←→：一句话语义"向外走离开格子，向内走移动光标"——有选区（含激活即全选的默认态）跳格；
// 无选区且光标在对应边界跳格；中间不劫持（改文本中间字符必须靠原生光标移动）。
// 跳格限同行内（行首行尾无操作）——方向键=导航边界即停，跨行归 ↑↓ 与 Tab 家族。
// Tab 反向：Shift+Tab 回退（同行上一格 → 上一行末格，第 0 行行首无操作），Enter 恒前进不做反向。
// 输入法组合态（isComposing，含确认候选词的 Enter）不跳格——否则中文输商品名会中途串格；
// 修饰键（Ctrl/Alt/Meta）不劫持——留给浏览器与系统快捷（Ctrl+A 全选、Alt+← 历史导航、Win+方向贴靠），
// Shift 例外（Shift+Tab 反向跳格、←→ 的选区判定本就依赖 Shift 语义），Ctrl+D 例外（复制上一行，
// 编辑态内的录单快捷键，须在修饰键守卫之前拦截——浏览器默认是收藏书签）
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn) {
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
    // openOnActivate 的常驻面板层例外（isSuggestEditing）——←→ 维持跳格，交给下方
    // 全选/边界判定，否则单价这类落格即弹的列跳格永久失效
    if (isSuggestEditing()) return;
    const el = e.target as HTMLInputElement;
    const left = e.key === 'ArrowLeft';
    const hasSel = el.selectionStart !== el.selectionEnd;
    const atEdge = hasSel || el.selectionStart === (left ? 0 : el.value.length);
    if (!atEdge) return;
    e.preventDefault();
    moveAdjacent(rowIndex, col.key, left ? -1 : 1);
    return;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    moveVertical(rowIndex, col.key, e.key === 'ArrowDown' ? 1 : -1);
    return;
  }
  if (e.key !== 'Enter' && e.key !== 'Tab') return;
  e.preventDefault();
  if (e.shiftKey && e.key === 'Tab') movePrev(rowIndex, col.key);
  else moveNext(rowIndex, col.key);
}

// 单元格点击统一入口：激活 + suggest 格的「点击即候选」（非空格立即搜索重开——滚动/Esc
// 关闭后回来、换商品重搜入口点入即见）；键盘导航不走这里——跳格/↑↓ 落格不弹（移动≠查看）
function onCellClick(row: Row, ri: number, col: EntryColumn) {
  activate(ri, col);
  onSuggestCellClick(row, ri, col);
}

// Escape：候选列表开着先关列表，再按一次才离开编辑态（输入法组合态下的 Esc 先归输入法）
function onCellKeydownEscape(e: KeyboardEvent) {
  if (e.isComposing || e.key !== 'Escape') return;
  if (sgOpen.value) {
    closeSuggest();
    return;
  }
  clearActive();
}

// 编辑态输入框失焦（点击表格外）：回归原样。跳格时 activeCell 已切到新格，旧格 blur 不清状态。
// 切浏览器标签/切窗口/最小化同样会给输入框发 blur（relatedTarget 为空、页面整体失焦），但那不是"把焦点
// 移到别处"——保持编辑态与候选下拉，回标签页时 Chromium 会自动把焦点还原给输入框（不重跑 select 全选）；
// 页面内真实移焦（hasFocus 仍真，含点空白处 relatedTarget 为空的情形）照旧退出
function onCellBlur(e: FocusEvent, rowIndex: number, col: EntryColumn) {
  if (e.relatedTarget === null && !document.hasFocus()) return;
  const a = cell.activeCell.value;
  if (a && a.row === rowIndex && a.key === col.key) clearActive();
}

// ---------------- 展示 ----------------

function cellText(row: Row, col: EntryColumn): string {
  const v = row[col.key];
  return col.format ? col.format(row) : v == null ? '' : String(v);
}

// 展示态 title：硬锁定格带归属说明（全文 + 提示两行，title 换行渲染——可发现性靠悬停，
// 「不灰显」决策不变）；普通格全文兜底（列宽拖拽后看全）
function displayTitle(row: Row, col: EntryColumn): string | undefined {
  const text = cellText(row, col);
  if (isLockedCell(row, col)) {
    return text ? `${text}\n（由档案带出，不可编辑）` : '由档案带出，不可编辑';
  }
  return text || undefined;
}

// 金额列零值警示（warnZero）：原值为 0 时浏览态染红。判原值不判显示文本——0/0.00 都算；
// 空白（null/''，未提交的空）不标；非数字文本 NaN 恒 false 安全
function isZeroValue(row: Row, col: EntryColumn): boolean {
  if (!col.warnZero) return false;
  const v = row[col.key];
  return v != null && v !== '' && Number(v) === 0;
}

// 低于下限警示（warnBelow）：消费方谓词返回警示文案即触发——染红复用零值警示同一
// class（同视觉通道），文案进 title（如"低于进货价 6.00"）；null 不警示。值驱动：
// 谓词依赖行数据，改值即重算即消；编辑态不标（与 warnZero 同纪律，正在改时不吵）。
// 软警示不拦截——"合法但可疑，请确认你是有意的"，保存与否归消费方
function warnBelowText(row: Row, col: EntryColumn): string | null {
  return col.warnBelow?.(row) ?? null;
}

defineExpose({
  // 编程式聚焦某个单元格（供消费方做默认焦点等）
  focusCell: setActive,
});
</script>

<template>
  <div
    class="entry-table-root"
    :class="{ 'is-fixed-rows': fixedRows }"
    :style="{ '--et-idx-w': `${IDX_COL_WIDTH}px` }"
  >
    <div class="entry-table-wrap">
      <table
        ref="tableEl"
        class="entry-table"
      >
        <caption class="sr-only">
          {{
            caption
          }}
        </caption>
        <colgroup>
          <col class="idx-col">
          <col
            v-for="col in visibleColumns"
            :key="col.key"
            :ref="setColEl(col.key)"
            :style="{ width: effectiveWidth(col) }"
          >
        </colgroup>
        <thead>
          <tr>
            <th
              class="idx"
              scope="col"
            >
              <!-- 列显隐配置入口（面板视图与拖拽逻辑在子组件，数据面经 props/emits 对接）；
                   关闭入口时回退显示 # -->
              <column-settings-panel
                v-if="showColumnSettings"
                :columns="orderedColumns"
                :hidden-keys="hiddenKeys"
                :is-at-default="isAtDefault"
                @toggle="toggleColumn"
                @order="setOrder"
                @reset="resetColumns"
              />
              <template v-else>
                #
              </template>
            </th>
            <th
              v-for="col in visibleColumns"
              :key="col.key"
              scope="col"
              :class="[alignClass(col.align), { 'is-col-active': activeColKey === col.key }]"
            >
              {{ col.label }}
              <span
                v-if="col.resizable !== false"
                class="col-resizer"
                aria-hidden="true"
                @pointerdown="onResizeStart($event, col)"
                @dblclick="resetWidth(col)"
              />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, ri) in rows"
            :key="ri"
            :class="{ 'is-row-active': isActiveRow(row) }"
          >
            <td class="idx">
              <span class="idx-num">{{ ri + 1 }}</span>
              <!-- 固定行文档（fixedRows）无行操作：不渲染 .row-ops（CSS 的序号让位也随之不生效，悬停恒显序号） -->
              <span
                v-if="!fixedRows"
                class="row-ops"
              >
                <button
                  type="button"
                  class="row-op is-add"
                  tabindex="-1"
                  title="在下方插入一行"
                  aria-label="在下方插入一行"
                  @click="requestInsert(ri + 1)"
                >
                  <ui-icon
                    name="plus"
                    :size="12"
                    :stroke-width="2.5"
                  />
                </button>
                <button
                  type="button"
                  class="row-op is-del"
                  tabindex="-1"
                  title="删除本行"
                  aria-label="删除本行"
                  @click="requestDelete(ri)"
                >
                  <ui-icon
                    name="minus"
                    :size="12"
                    :stroke-width="2.5"
                  />
                </button>
              </span>
            </td>
            <td
              v-for="col in visibleColumns"
              :key="col.key"
              class="entry-cell"
              :class="[
                alignClass(col.align),
                {
                  'is-active': isActive(row, col.key),
                  'is-static': isStatic(col) || isLockedCell(row, col),
                  'is-locked': isLockedCell(row, col),
                  'is-error': cellErrorOf(ri, col.key) !== undefined,
                },
              ]"
              @click="onCellClick(row, ri, col)"
            >
              <div class="entry-cell-inner">
                <slot
                  v-if="col.slot"
                  :name="col.slot"
                  :row="row"
                  :index="ri"
                />
                <input
                  v-else-if="isActive(row, col.key)"
                  :ref="(el) => setActiveInputEl(el, ri, col.key)"
                  v-model="row[col.key]"
                  class="entry-input"
                  :placeholder="col.placeholder ?? col.emptyDefault"
                  :aria-label="col.label"
                  :inputmode="col.inputMode"
                  :aria-autocomplete="col.suggest ? 'list' : undefined"
                  :aria-expanded="col.suggest ? sgOpen : undefined"
                  :aria-invalid="cellErrorOf(ri, col.key) !== undefined ? 'true' : undefined"
                  autocomplete="off"
                  @input="onCellInput($event, row, ri, col)"
                  @keydown="onCellKeydown($event, ri, col)"
                  @keydown.esc="onCellKeydownEscape"
                  @blur="onCellBlur($event, ri, col)"
                >
                <span
                  v-else
                  class="entry-text"
                  :class="{
                    'is-blank': !cellText(row, col),
                    'is-weak': col.weakWhen?.(row) ?? false,
                    'is-zero-warn': isZeroValue(row, col) || warnBelowText(row, col) != null,
                  }"
                  :data-placeholder="col.placeholder ?? col.emptyDefault"
                  :title="cellErrorOf(ri, col.key) ?? warnBelowText(row, col) ?? displayTitle(row, col)"
                >{{ cellText(row, col) }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <!-- 候选下拉层（子组件纯展示，Teleport 到 body 的 fixed 层）：定位样式/候选/高亮由 use-suggest
           状态驱动（视口滚动即关闭），悬停与点选外抛；模板内 mousedown.prevent 在子组件根上，保住输入框焦点 -->
      <entry-suggest-layer
        v-if="sgOpen && activeSuggest"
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
    <!-- 表外固定合计条（与列解耦）：单据级汇总不随列序/显隐/横滚移动，滚动区只滚明细 -->
    <div
      v-if="totals"
      class="entry-totals"
    >
      <span class="entry-totals-label">{{ totalsLabel }}</span>
      <span
        v-for="seg in totals"
        :key="seg.label"
        class="entry-totals-item"
      >
        <span class="seg-label">{{ seg.label }}</span>
        <span class="seg-value">{{ seg.value }}</span>
      </span>
      <span
        v-if="totalsNote"
        class="entry-totals-note"
      >{{ totalsNote }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 行高/内边距/配色收口成变量：改一处全联动。声明在组件根上，子树（含候选下拉层）经 DOM 继承；
   列配置面板在 table-kernel，token 自持声明（--tk-*）不依赖本根子树。
   --et-idx-w 不在此声明——单源在 script 的 IDX_COL_WIDTH 常量，根元素内联绑定。
   全局色/尺寸接 index.css @theme token（主色/危险色/焦点浅蓝接品牌 token；2026-09-28 起
   边框/表头底/行高/格距/悬停灰/字号改饮 --tbl-* 表格 token——三种表格物种统一样式源，
   fallback 值保持组件独立自足）；文本红等语义局部值仍组件内声明 */
.entry-table-root {
  /* --tbl-* 别名（fallback = token 缺失时的等效旧值，组件可独立使用） */
  --et-row-h: var(--tbl-row-h, 34px);
  --et-cell-pad-x: var(--tbl-cell-pad-x, 8px);
  --et-border: var(--tbl-border, #e8e8e8);
  --et-border-weak: var(--tbl-border-weak, #efefef);
  --et-row-hover: var(--tbl-row-hover, #f5f5f5);
  --et-th-bg: var(--tbl-header-bg, #fafafa);
  /* 合计条更高一档：底部视觉锚点（行业惯例——金蝶/管家婆均强化合计） */
  --et-totals-h: 36px;
  --et-primary: var(--color-primary, #18181b);
  --et-error: var(--color-error, #dc2626);
  /* 零值警示的文本红比描边红深一档：红字会落在激活行 zinc-100 底上，#dc2626 在 #f4f4f5 上
     仅 4.4:1 差一丝到文本 AA（4.5），描边走图形通道 3:1 即可用原值；同色相仅加深，仍读作同一"红=异常" */
  --et-error-text: #b91c1c;
  /* 行状态底色按语义分档（2026-10-04 换锌灰体系，沿用分层原则——瞬态弱于持续焦点）：
     焦点=激活行 zinc-100（持续），路过=行悬停 zinc-50（瞬态），强度阶梯单调——
     悬停灰 < 激活灰 < 激活格白底+2px 近黑描边 */
  --et-row-active-bg: var(--color-primary-bg, #f4f4f5);
  /* 条目高亮浅灰（原浅蓝，2026-10-04 随主色换锌）：候选下拉键盘高亮与列设置面板落位指示共用
     （同"主色浅阶=选中/焦点"语义，与激活行同源同值；面板 teleport 断链，在 ColumnSettingsPanel 内另有同名声明） */
  --et-highlight-bg: var(--color-primary-bg, #f4f4f5);
  --et-text: rgba(0, 0, 0, 0.88);
  --et-text-weak: rgba(0, 0, 0, 0.45);
  /* 滚动条 thumb 色（主表格与候选下拉共用配方：8px 细条圆角、hover 显色、透明轨道） */
  --et-scroll-thumb: rgba(0, 0, 0, 0.18);
  --et-scroll-thumb-hover: rgba(0, 0, 0, 0.32);
  position: relative;
  width: 100%;
  height: 100%;
  /* 表外固定合计条：root 分两段——滚动区（wrap）吃满剩余高，合计条 flex-none 恒在底 */
  display: flex;
  flex-direction: column;
}

.entry-table-wrap {
  width: 100%;
  flex: 1;
  min-height: 0;
  overflow: auto;
  /* 行向尺寸包含：表格被 min-width 撑开后，其宽度若作为滚动容器的内在尺寸向 flex 祖先
     （min-width: auto 的自动最小尺寸）传染，会把整条 flex 链撑到与表格同宽——滚动容器
     自己永远不比表格窄，横向滚动条无从出现（内容被最外层 overflow:hidden 裁掉）。
     contain 后本元素行向内在尺寸按"无内容"计，祖先不再被撑开，溢出收敛到本容器出滚动条 */
  contain: inline-size;
  background: #fff;
  /* 吸顶表头会盖住向上滚入视口的行：scrollIntoView/focus 的滚动按表头高度避让 */
  scroll-padding-top: var(--et-row-h);
  /* 序号列冻结后同理：横向滚入视口的格避开冻结列宽 */
  scroll-padding-left: var(--et-idx-w);
}

/* 主表格原生滚动条样式化（细条圆角、悬停显色、透明轨道，Chrome 部署为主；thumb 色走
   --et-scroll-thumb token，候选下拉 EntrySuggestLayer 同配方消费）。Firefox 无
   ::-webkit-scrollbar，走标准属性降级；@supports 拦截是为了避免 Chrome 121+ 里
   标准属性出现反而禁用 webkit 伪元素样式 */
.entry-table-wrap::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.entry-table-wrap::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: var(--et-scroll-thumb);
}

.entry-table-wrap::-webkit-scrollbar-thumb:hover {
  background: var(--et-scroll-thumb-hover);
}

.entry-table-wrap::-webkit-scrollbar-corner {
  background: transparent;
}

@supports not selector(::-webkit-scrollbar) {
  .entry-table-wrap {
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 0, 0, 0.25) transparent;
  }
}

.entry-table {
  width: 100%;
  /* separate + 零间距：sticky 表头在 collapse 下会丢边框 */
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: 14px;
  /* 等宽数字：数量/金额列键入时字形宽度稳定 */
  font-variant-numeric: tabular-nums;
  /* 顶线画在 th 上（随表头一起粘住，卷动后头顶不断线）；左线不画在表格盒子上——
     它随内容滚走，横向滚动后冻结的序号列左缘会秃线，由序号列自持（见 th.idx/td.idx） */
}

.entry-table .idx-col {
  width: var(--et-idx-w);
}

.entry-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: var(--et-row-h);
  padding: 0 var(--et-cell-pad-x);
  background: var(--et-th-bg);
  font-weight: 500;
  color: var(--et-text);
  text-align: left;
  user-select: none;
  border-top: 1px solid var(--et-border);
  border-right: 1px solid var(--et-border);
  border-bottom: 1px solid var(--et-border);
}

/* 激活列表头：is-col-active 为纯状态标记（无视觉——2026-09-28 移除底缘 2px 主色指示条，
   用户要求；列位置感知由激活行浅蓝底 + 激活格白底描边承担）。类保留：e2e 的 activeHeader
   辅助靠它定位活跃列（~40 处断言），亦是"当前列持有激活格"的语义状态供未来消费 */

/* 列宽手柄：贴 th 右缘 8px 命中区（全在本列内，不越界到下一列被其背景遮挡），视觉为悬停/拖拽时的 2px 主色线 */
.col-resizer {
  position: absolute;
  top: 0;
  right: 0;
  width: 8px;
  height: 100%;
  cursor: col-resize;
}

.col-resizer::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 2px;
}

.col-resizer:hover::after,
.col-resizer.is-resizing::after {
  background: var(--et-primary);
}

.entry-table td {
  padding: 0;
  height: var(--et-row-h);
  vertical-align: middle;
  overflow: hidden;
  /* 数据格内格线用弱线（外框/表头线保持强线）——与 doc-table/DataTable 行底弱线同口径
     （2026-09-28 统一样式源，#e8e8e8 → #efefef 数据格线微调） */
  border-right: 1px solid var(--et-border-weak, #efefef);
  border-bottom: 1px solid var(--et-border-weak, #efefef);
}

.entry-table .ta-center {
  text-align: center;
}

.entry-table .ta-right {
  text-align: right;
}

/* td 保持 table-cell（骨架），flex 下沉到内层 div——td 直接改 display 会脱离表格格式上下文导致布局塌陷 */
.entry-cell-inner {
  display: flex;
  align-items: center;
  width: 100%;
  height: 100%;
}

.entry-table .idx {
  text-align: center;
  color: var(--et-text-weak);
}

/* 序号列横向冻结（sticky left）：横向滚动时配置入口/行操作保持可达。两段声明——
   表头在 th 规则的吸顶基础上补 left、z-index 2 压过滚入其下的其余表头（z-1）；
   表体自声明 sticky，白底遮住滚入其下的单元格 */
.entry-table th.idx,
.entry-table td.idx {
  left: 0;
  /* 表格的左外立线会随内容滚走：冻结列自持左线，横向滚动后左缘不断线 */
  border-left: 1px solid var(--et-border);
}

.entry-table thead th.idx {
  z-index: 2;
}

.entry-table tbody td.idx {
  position: sticky;
  z-index: 1;
  background: #fff;
}

/* 表外固定合计条（2026-09-28 与列解耦）：单据级汇总不随列序/显隐/横滚移动——纵向恒在底
   （flex 列布局的 flex-none 尾段）、横向不参与滚动（不在滚动容器内）。36px 高 + 15px/600
   数值保持"底部视觉锚点"强度（行业惯例——金蝶/管家婆均强化合计）。边框左/右/下与表格
   外框（顶线在 th、右/底在 td、左线由冻结序号列自持）闭环成整框，不画顶线——与滚动区的
   分隔由底色差承担；段标签 0.6 黑（弱于数值但达 AA——操作性文字不用 0.45） */
.entry-totals {
  flex: none;
  display: flex;
  align-items: center;
  gap: 28px;
  height: var(--et-totals-h);
  padding: 0 var(--et-cell-pad-x);
  background: var(--et-th-bg);
  border-left: 1px solid var(--et-border);
  border-right: 1px solid var(--et-border);
  border-bottom: 1px solid var(--et-border);
  font-size: 15px;
  white-space: nowrap;
}

.entry-totals-label {
  font-weight: 600;
  color: var(--et-text);
}

.entry-totals-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}

.entry-totals-item .seg-label {
  color: rgba(0, 0, 0, 0.6);
}

.entry-totals-item .seg-value {
  font-weight: 600;
  color: var(--et-text);
  font-variant-numeric: tabular-nums;
}

.entry-totals-note {
  margin-left: auto;
  font-size: 13px;
  color: var(--et-text-weak);
}

/* 序号格即行把手：悬停该行时序号让位给行操作（加=下方插入、减=删除），悬停才出现，平时零噪音。
   序号让位按 .is-fixed-rows 作用域排除——固定行文档不渲染 .row-ops，悬停必须恒显序号（否则悬停成空格） */
.row-ops {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 100%;
}

.entry-table-root:not(.is-fixed-rows) .entry-table tbody tr:hover .idx-num {
  display: none;
}

.entry-table tbody tr:hover .row-ops {
  display: flex;
}

/* 圆形底色 + 白色线形图标：加号主色、减号危险色 */
.row-op {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: #fff;
  cursor: pointer;
}

.row-op.is-add {
  background: var(--et-primary);
}

.row-op.is-del {
  background: var(--et-error);
}

.row-op:hover {
  opacity: 0.85;
}

/* 可编辑格：文本光标提示"点击即可填写"；硬锁定格 not-allowed 即时表达不可编辑
   （不灰显决策不变，可发现性靠光标与 title） */
.entry-table tbody td.entry-cell:not(.is-static) {
  cursor: text;
}

.entry-table td.entry-cell.is-locked {
  cursor: not-allowed;
}

/* 当前激活行：品牌浅蓝作行级锚点——宽表（9+ 列）横向扫视不丢行，蓝=正在作业的行（焦点语义，
   接 --color-primary-bg 与 naive 选中色同源）；冻结序号格随行同色（sticky 遮挡底必须不透明），
   激活格自身白底由下一句保持（描边格干净） */
.entry-table tbody tr.is-row-active td {
  background: var(--et-row-active-bg);
}

.entry-table tbody tr.is-row-active td.entry-cell.is-active {
  background: #fff;
}

/* 行悬停高亮：中性灰（瞬态"鼠标在哪"，灰=路过，不与蓝的焦点语义打架）。:not(.is-row-active)
   把优先级写进选择器——激活行是焦点、不需要"找行"的悬停反馈（可编辑格的白底+描边预告仍生效）；
   旧序（悬停特异性压过激活行）是蓝 hover > 灰激活行的妥协，两色互换后沿用会把焦点行洗灰，故反转。
   选 td 全量与激活行规则同构：冻结序号格也随行同色——它持有不透明白底遮 sticky 滚入格，若只刷
   td.entry-cell 则悬停行整行灰而序号格独白；#f5f5f5 不透明，满足遮挡底要求（同激活行规则依据） */
.entry-table tbody tr:not(.is-row-active):hover td {
  background: var(--et-row-hover);
}

/* 可编辑格自身悬停：白底 + 主色描边（与激活态同款），静态格只跟随行高亮 */
.entry-table tbody tr:hover td.entry-cell:not(.is-static):hover {
  background: #fff;
}

/* 编辑态 / 可编辑格悬停统一描边：inset box-shadow 即"输入框边框"，不参与布局、与 1px 边框不打架；
   2px——a11y 焦点指示下限更稳，视觉上也更"确定" */
.entry-table td.entry-cell.is-active,
.entry-table tbody td.entry-cell:not(.is-static):hover {
  box-shadow: inset 0 0 0 2px var(--et-primary);
}

/* 校验失败格：红描边常显且压过悬停/激活的主色描边（错误态 > 交互态——正在修的那格保持红，
   输入即撤）；title 由脚本层给错误信息 */
.entry-table tbody td.entry-cell.is-error,
.entry-table tbody td.entry-cell.is-error:hover {
  box-shadow: inset 0 0 0 2px var(--et-error);
}

/* 空的可编辑格悬停时用 placeholder 提示（纯 CSS，不切换元素） */
.entry-table tbody td.entry-cell:not(.is-static):hover .entry-text.is-blank::before {
  content: attr(data-placeholder);
  color: var(--et-text-weak);
}

/* 金额列零值警示（warnZero）：只染数字不描边——与校验失败的红 inset 描边分属两个通道
   （文本 vs 描边），一格既是 0 又有校验错误时共存各自成立；编辑态不标。文本红用加深一档的
   --et-error-text：红字落在激活行浅蓝底上也要过文本 AA 4.5（原 --et-error 仅 4.4） */
.entry-table td.entry-cell .entry-text.is-zero-warn {
  color: var(--et-error-text);
}

/* 弱色降噪（weakWhen）：浏览态文本降为弱色——"有格式输出但无业务含义"的占位（开单空行
   金额 0.00）。:not(.is-zero-warn) 让红字警示优先（警示 > 降噪）——注意 :not 的参数计入
   特异度，本规则特异度反而高于警示规则，排除完全由 :not 自身承担，勿改成共存的写法 */
.entry-table td.entry-cell .entry-text.is-weak:not(.is-zero-warn) {
  color: var(--et-text-weak);
}

/* 绑定行被锁的身份格：值由商品档案带出、本单不可改——文字颜色与其他格一致（不灰显），不可编辑靠交互表达
   （is-static 已排除 text 光标与悬停描边；点击无响应） */

/* 与 .entry-text 同为 flex 居中的单行盒（高度自适应行高，不撑满单元格）：
   input 一旦 height:100%，Chrome 会在输入框内部再做一次垂直居中，其像素吸附比普通块低 1px，
   激活切换 span↔input 时文字上下跳动；高度自适应后两者逐像素重合（实测验证） */
.entry-input {
  flex: 1;
  /* input 作 flex 子项的自动最小宽度 = 固有宽度（约 170px），窄列（数量/单价等）里会溢出单元格 */
  min-width: 0;
  padding: 0 var(--et-cell-pad-x);
  border: none;
  outline: none;
  background: transparent;
  font: inherit;
  color: inherit;
  /* Chromium UA 样式给 input 写死 text-align: start，须显式继承 td 的对齐（右对齐列否则激活即左跳） */
  text-align: inherit;
}

.entry-input::placeholder {
  color: var(--et-text-weak);
}

.entry-text {
  flex: 1;
  min-width: 0;
  padding: 0 var(--et-cell-pad-x);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
