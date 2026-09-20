<script setup lang="ts" generic="Row extends EntryRow">
import { computed, ref, watch, watchEffect } from 'vue';
import { NButton, NCheckbox, NPopover, NScrollbar } from 'naive-ui';
import { VueDraggable } from 'vue-draggable-plus';
import type { MoveEvent } from 'sortablejs';
import UiIcon from '../ui-icon/UiIcon.vue';
import EntrySuggestLayer from './EntrySuggestLayer.vue';
import { sanitizeMoneyInput } from '@/components/ui/money-input/rules';
import { isStatic, useActiveCell } from './use-active-cell';
import { useColumnSettings } from './use-column-settings';
import { useColumnWidth } from './use-column-width';
import { useEntrySuggest } from './use-entry-suggest';
import type { EntryColumn, EntryRow } from './types';

defineOptions({ name: 'EntryTable' });

/**
 * 开单专用表格（脱离 DataTable/AG Grid 独立封装，键入密集场景）：
 * - table 做骨架（保留表格语义与 fixed 列宽，列宽由 colgroup 承载），td 内层用 flex 做单元格
 * - 列由 columns 动态传入；序号列自动生成，悬停行时序号让位给行操作：加号 = 在本行下方插入一行，减号 = 删除本行
 * - 列显隐与排序配置（showColumnSettings，默认开）：序号列表头居中图标弹出面板（替换 #，入口关闭时
 *   回退显示 #）。勾选显隐即时生效、至少保留一列（末列 checkbox 禁用）、hideable:false 恒显、
 *   defaultHidden 列默认隐藏（首启与重置的展示集 = 默认集，持久化后以用户数据为准）；
 *   行拖拽调顺序（vue-draggable-plus/SortableJS：手柄发起，拖拽中 DOM 即预览、松手才提交一次重排；
 *   movable:false 是位置墙——filter 禁拖自身、@move 谓词禁其他列跨过）；隐藏只是视图过滤
 *   （visibleColumns = 有效顺序 × 可见集，贯穿装配与模板），正在编辑的列被隐藏即退出编辑态；
 *   按 persistenceKey 持久化（butler-entry-table-cols:<key>，{order, hidden}，兼容旧纯数组格式，
 *   与列宽 key 分离）；外抛 column-visibility-change / column-order-change；
 *   被隐藏列的宽度覆盖值保留，重新显示原样恢复
 * - 序号列横向冻结（sticky left）：横向滚动时配置入口/行操作/合计标签保持可达，表头段同时吸顶+冻结、
 *   合计段同时吸底+冻结（z-index 2 压过滚入其下的表头/合计格）
 * - 点击可编辑单元格原位出现无边框输入框（视觉即单元格本身，主色描边）；
 *   悬停描边与空格的 placeholder 提示是纯 CSS（:hover），不切换元素、不进组件状态
 * - Enter（或 Tab）跳同一行下一可编辑格；行尾跳下一行第一个可编辑格；末行末格续行（在末尾插入一行）
 * - 行数据由消费方持有（rows 传入，组件原位改值，存原始字符串）：初始行数、换算/合计、增删的落地都归消费方；
 *   组件只表达意图 insert-row(index) / delete-row(index)，消费方同步改完 rows 后组件接管焦点（新行首个可编辑列）；
 *   消费方删行/换表时激活格按行对象身份自动失效（见 use-active-cell），不会把值写进错位的行
 * - 表头右缘手柄拖拽调列宽：拖拽期间直写 <col> 宽度（原生重排，不进 Vue 状态），松手提交为覆盖值
 *   并按 persistenceKey 持久化；双击手柄重置。增量由未定宽的弹性列吸收（见 types.ts width 说明）
 * - totals 传入即渲染吸底合计行（tfoot）：合计数字对齐在各自的列下，随列宽联动；滚动容器用 scroll-padding
 *   让 focus/scrollIntoView 避开吸顶表头与吸底合计，续行聚焦的新行不会被盖住
 * - 列定义 suggest = 单元格候选补全（业务无关）：输入防抖搜索，候选下拉是滚动容器内的绝对定位层——
 *   随内容原生滚动、被容器裁剪（盖不到表格外），可给 columns 渲染成带表头的表格形式；
 *   ↑↓ 换高亮、Enter/Tab 选中并落 pickJumpTo 指定格、Esc 先关列表再退出编辑；回车时防抖未到或请求在途 →
 *   "到达即选首条"，旧请求按序号丢弃。搜什么/怎么画/填什么全由消费方在 suggest 里提供。
 *   长文本候选：列声明 secondary 折成固定行高的两行主列（名称 + 规格副行，同字号主文字色），
 *   key 直取的纯文本自动做命中词高亮并带 title 全文兜底；下拉宽度恒定（配置宽/单元格宽取大）
 *   再钳进容器可视宽，不换行、不随内容伸缩
 * - 行级动态锁：列声明 lockedWhen(row)，谓词为真的行上该格锁定——无 suggest 的格不可激活（is-locked、
 *   不进跳格链，文字颜色与其他格一致），有 suggest 的格降级为重搜入口（输入只用于搜索，离开未选中即回填原值）；
 *   开单语义：绑定系统商品的行锁身份字段（名称/规格/单位），散客自定义行全放开，点已绑定行名称格重选商品
 * 布局约定：sticky 表头/合计依赖 separate 边框（collapse 会丢边框）。
 * 文件布局：编辑态/候选/列宽/列配置四个 composable 同目录（use-active-cell /
 * use-entry-suggest / use-column-width / use-column-settings；面板行拖拽由 vue-draggable-plus
 * 承担、列宽与列配置持久化由 @vueuse/core useLocalStorage 托管），
 * 候选下拉层为子组件 EntrySuggestLayer.vue——本文件只留装配、主表格模板与骨架样式。
 */
const props = withDefaults(
  defineProps<{
    columns: EntryColumn[];
    rows: Row[];
    // 表格标题（仅供读屏，视觉隐藏）
    caption?: string;
    // 列宽调整的持久化键（localStorage），不传则调整只在本次挂载内有效
    persistenceKey?: string;
    // 合计行（列 key → 已格式化文本），传入即渲染吸底 tfoot，数字落在各自列下；数值计算与格式化归消费方
    totals?: Record<string, string>;
    // 合计行首格（序号列）的标签
    totalsLabel?: string;
    // 是否展示「配置展示列」入口（序号列表头图标），默认开；显隐/顺序持久化跟随 persistenceKey，
    // 未传则仅本次挂载有效
    showColumnSettings?: boolean;
  }>(),
  {
    caption: '明细',
    persistenceKey: undefined,
    totals: undefined,
    totalsLabel: '合计',
    showColumnSettings: true,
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
}>();

// 滚动容器与表格骨架的 DOM 句柄：候选下拉定位用 wrap，列宽拖拽用 table/col
const wrapEl = ref<HTMLElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);

// ---------------- 装配：列配置（显隐/顺序） / 列宽 / 编辑态 / 候选 ----------------

// 配置面板的数据面（hiddenKeys + orderKeys + 持久化），可见列派生后贯穿下方所有装配与模板
const {
  hiddenKeys,
  orderedColumns,
  isHidden,
  toggleColumn,
  setOrder,
  canDragTo,
  isAtDefault,
  resetColumns,
} = useColumnSettings({
  columns: () => props.columns,
  persistenceKey: () => props.persistenceKey,
  emitVisibility: (keys) => emit('column-visibility-change', keys),
  emitOrder: (keys) => emit('column-order-change', keys),
});
const visibleColumns = computed(() =>
  orderedColumns.value.filter((c) => !hiddenKeys.value.has(c.key)),
);
// 面板勾选守卫：唯一可见列禁用其 checkbox，保证至少一列可见
const isHideable = (col: EntryColumn): boolean => col.hideable !== false;
function isLastVisible(col: EntryColumn): boolean {
  const v = visibleColumns.value;
  return v.length === 1 && v[0]!.key === col.key;
}

// 面板行拖拽（vue-draggable-plus / SortableJS）：手柄发起，拖拽中 SortableJS 直接搬 DOM 做预览
// （不进 Vue 状态），松手由封装先还原 DOM 再回写 panelList（v-model），@update 提交一次重排；
// 墙（movable:false）由 @move 谓词钳制（canDragTo）
// forceFallback + fallbackOnBody：触屏可拖；跟随指针的克隆挂 body——克隆拿不到面板子树的 --et-*
// 变量（9.9 ㉛），样式用字面量（见样式区 .is-drag-clone）
const panelList = ref<EntryColumn[]>([]);
watch(
  orderedColumns,
  (cols) => {
    panelList.value = [...cols];
  },
  { immediate: true },
);

// 提交用事件负载（不能读 panelList——与 v-model 的赋值器同监听一个事件，执行顺序不保证赋值先行）
function onPanelOrderChange(list: EntryColumn[]) {
  setOrder(list.map((c) => c.key));
}

// SortableJS move 谓词：返回 false 阻止本次换位——按"插到 related 前/后"模拟目标位置，
// 与拖拽起点之间隔着墙（movable:false）即拒绝
function onPanelMove(evt: MoveEvent): boolean {
  const key = evt.dragged?.dataset.key;
  const related = evt.related?.dataset.key;
  if (!key || !related || !evt.from) return true;
  const keys = Array.from(evt.from.children)
    .map((el) => (el as HTMLElement).dataset.key)
    .filter((v): v is string => !!v);
  const cut = keys.indexOf(related) + (evt.willInsertAfter ? 1 : 0);
  const at = keys
    .slice(0, Math.max(0, Math.min(cut, keys.length)))
    .filter((k) => k !== key).length;
  const remaining = keys.filter((k) => k !== key);
  remaining.splice(at, 0, key);
  return canDragTo(key, remaining.indexOf(key));
}

const isMovable = (col: EntryColumn): boolean => col.movable !== false;

const { effectiveWidth, setColEl, onResizeStart, resetWidth } = useColumnWidth({
  columns: () => visibleColumns.value,
  persistenceKey: () => props.persistenceKey,
  tableEl,
  emit: (change) => emit('column-width-change', change),
});

const cell = useActiveCell<Row>({
  rows: () => props.rows,
  columns: () => visibleColumns.value,
  emit: {
    activeCellChange: (c) => emit('active-cell-change', c),
    insertRow: (index) => emit('insert-row', index),
    deleteRow: (index) => emit('delete-row', index),
  },
});
const {
  isActive,
  isLockedCell,
  activate,
  setActive,
  clearActive,
  setActiveInputEl,
  moveNext,
  requestInsert,
  requestDelete,
} = cell;

const suggest = useEntrySuggest<Row>({
  rows: () => props.rows,
  columns: () => visibleColumns.value,
  activeCell: cell.activeCell,
  activeInputEl: cell.activeInputEl,
  wrapEl,
  navColumnsOf: cell.navColumnsOf,
  setActive: cell.setActive,
  moveNext: cell.moveNext,
});
const {
  sgOpen,
  sgLoading,
  sgItems,
  sgHighlight,
  sgKeyword,
  sgStyle,
  activeSuggest,
  onCellInput: onSuggestCellInput,
  onSuggestKeydown,
  pickSuggest,
  closeSuggest,
} = suggest;

// 激活格最近合法值：decimal 列"纯非法字符击键拒绝"的恢复目标；激活时重置、每次接受的输入后更新
let lastValid = '';
watch(cell.activeCell, (a) => {
  if (a) lastValid = String(a.rowObj[a.key] ?? '');
});

// 单元格输入统一入口：候选搜索（suggest 列）+ onChange 行内联动（EntryColumn.onChange）。
// IME 组合中两者都不触发——compositionend 后浏览器会补发一次 input 事件，最终值必触发一次
function onCellInput(e: Event, row: Row, ri: number, col: EntryColumn) {
  if ((e as InputEvent).isComposing) return;
  // decimal 列输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态——合法态恒等（正常键入
  // 零干扰、光标不跳），垃圾粘贴不再以原文停留（写回 row 后 v-model 即时同步 DOM）。
  // 文本列不碰——候选搜索需要字母。规则与 MoneyInput 同源（money-input/rules.ts）
  if (col.inputMode === 'decimal') {
    const el = e.target as HTMLInputElement;
    const s = sanitizeMoneyInput(el.value);
    // 纯非法字符击键（如全选后敲字母）：拒绝本次输入、恢复最近合法值——非法字符被吞，
    // "本格只认数字"的标准反馈，110 不会被打字误伤清空；显式删除到空（el.value === ''）
    // 是明确意图，不受影响。恢复后光标落末尾，属可接受的吞键副作用
    if (s === '' && el.value !== '') {
      // 泛型 Row 索引只读，经具体类型写入（同 use-active-cell 的 restoreValue 回填）
      (row as EntryRow)[col.key] = lastValid;
      el.value = lastValid;
      return;
    }
    if (s !== el.value) {
      // 泛型 Row 索引只读，经具体类型写入（同 use-active-cell 的 restoreValue 回填）
      (row as EntryRow)[col.key] = s;
      el.value = s;
    }
    lastValid = s;
  }
  onSuggestCellInput(e, row, ri, col);
  col.onChange?.(row, ri);
}

// 正在编辑的列被隐藏（面板勾掉）：立即退出编辑态——restoreValue 回填原值，候选下拉随激活态清空自行关闭
watchEffect(() => {
  const a = cell.activeCell.value;
  if (a && !visibleColumns.value.some((c) => c.key === a.key)) clearActive();
});

// ---------------- 单元格键盘 / 失焦 ----------------

// Enter/Tab 跳格（候选列表开着或搜索在途时先交给候选逻辑处理）。
// 输入法组合态（isComposing，含确认候选词的 Enter）不跳格——否则中文输商品名会中途串格
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn) {
  if (e.isComposing) return;
  if (col.suggest && onSuggestKeydown(e)) return;
  if (e.key !== 'Enter' && e.key !== 'Tab') return;
  e.preventDefault();
  moveNext(rowIndex, col.key);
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

// 对齐映射为 class（默认左对齐不加类），td/th 不写内联样式
const ALIGN_CLASS = { left: undefined, center: 'ta-center', right: 'ta-right' } as const;
function alignClass(align?: 'left' | 'center' | 'right'): string | undefined {
  return ALIGN_CLASS[align ?? 'left'];
}

defineExpose({
  // 编程式聚焦某个单元格（供消费方做默认焦点等）
  focusCell: setActive,
});
</script>

<template>
  <div class="entry-table-root">
    <div ref="wrapEl" class="entry-table-wrap" :class="{ 'has-footer': totals }">
      <table ref="tableEl" class="entry-table">
        <caption class="sr-only">
          {{
            caption
          }}
        </caption>
        <colgroup>
          <col class="idx-col" />
          <col
            v-for="col in visibleColumns"
            :key="col.key"
            :ref="setColEl(col.key)"
            :style="{ width: effectiveWidth(col) }"
          />
        </colgroup>
        <thead>
          <tr>
            <th class="idx" scope="col">
              <!-- 列显隐配置入口：居中在序号列表头（与行操作 ⊕⊖ 同住组件自有的序号列，
                   不与任何业务列表头/拖拽手柄冲突）；关闭入口时回退显示 # -->
              <n-popover
                v-if="showColumnSettings"
                trigger="click"
                placement="bottom-start"
                :show-arrow="false"
              >
                <template #trigger>
                  <n-button
                    text
                    class="col-settings"
                    aria-label="配置展示列"
                    title="配置展示列"
                  >
                    <ui-icon name="bolt" :size="14" />
                  </n-button>
                </template>
                <div class="col-settings-panel">
                  <div class="col-settings-head">
                    <span>展示列</span>
                    <n-button
                      text
                      type="primary"
                      size="tiny"
                      :disabled="isAtDefault"
                      @click="resetColumns"
                    >
                      重置
                    </n-button>
                  </div>
                  <!-- 行拖拽调顺序（SortableJS）：手柄发起，拖拽中 DOM 即预览（幽灵行 = 半透明主色浅底），
                       松手才提交重排；movable:false 的列是位置墙——filter 禁拖自身，@move 谓词禁其他列跨过。
                       naive 渲染的 DOM 不带本组件 scoped 属性（scopeId 不穿透其双层封装），样式一律走
                       attrs（class/style 落根）+ 声明式 props（vertical-rail-style），勿写 scoped 规则；
                       rail 负偏移 = 画到列表右缘外、落进弹层内边距区，不压行内容（坑㉖同款思路） -->
                  <n-scrollbar
                    class="col-settings-list"
                    style="min-width: 132px; max-height: 280px; overflow: visible"
                    :size="8"
                    :vertical-rail-style="{ right: '-6px' }"
                  >
                    <vue-draggable
                      v-model="panelList"
                      tag="div"
                      class="col-settings-list-inner"
                      style="display: flex; flex-direction: column; gap: 6px"
                      handle=".drag-handle"
                      filter=".is-wall"
                      :prevent-on-filter="false"
                      :animation="150"
                      ghost-class="is-drop-slot"
                      chosen-class="is-chosen"
                      drag-class="is-drag-clone"
                      :force-fallback="true"
                      :fallback-on-body="true"
                      :fallback-tolerance="3"
                      :scroll="true"
                      :scroll-sensitivity="20"
                      :scroll-speed="6"
                      @move="onPanelMove"
                      @update:model-value="onPanelOrderChange"
                    >
                    <div
                      v-for="col in panelList"
                      :key="col.key"
                      class="col-settings-row"
                      :class="{ 'is-wall': !isMovable(col) }"
                      :data-key="col.key"
                    >
                      <button
                        v-if="isMovable(col)"
                        type="button"
                        class="drag-handle"
                        :aria-label="`调整「${col.label}」列位置（拖拽）`"
                        title="拖拽调整列位置"
                      >
                        <ui-icon name="grip-vertical" :size="12" />
                      </button>
                      <span v-else class="drag-handle is-placeholder" />
                      <n-checkbox
                        size="small"
                        :checked="!isHidden(col.key)"
                        :disabled="!isHideable(col) || isLastVisible(col)"
                        @update:checked="() => toggleColumn(col.key)"
                      >
                        {{ col.label }}
                      </n-checkbox>
                    </div>
                    </vue-draggable>
                  </n-scrollbar>
                </div>
              </n-popover>
              <template v-else> # </template>
            </th>
            <th
              v-for="col in visibleColumns"
              :key="col.key"
              scope="col"
              :class="alignClass(col.align)"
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
          <tr v-for="(row, ri) in rows" :key="ri">
            <td class="idx">
              <span class="idx-num">{{ ri + 1 }}</span>
              <span class="row-ops">
                <button
                  type="button"
                  class="row-op is-add"
                  tabindex="-1"
                  title="在下方插入一行"
                  aria-label="在下方插入一行"
                  @click="requestInsert(ri + 1)"
                >
                  <ui-icon name="plus" :size="12" :stroke-width="2.5" />
                </button>
                <button
                  type="button"
                  class="row-op is-del"
                  tabindex="-1"
                  title="删除本行"
                  aria-label="删除本行"
                  @click="requestDelete(ri)"
                >
                  <ui-icon name="minus" :size="12" :stroke-width="2.5" />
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
                },
              ]"
              @click="activate(ri, col)"
            >
              <div class="entry-cell-inner">
                <slot v-if="col.slot" :name="col.slot" :row="row" :index="ri" />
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
                  autocomplete="off"
                  @input="onCellInput($event, row, ri, col)"
                  @keydown="onCellKeydown($event, ri, col)"
                  @keydown.esc="onCellKeydownEscape"
                  @blur="onCellBlur($event, ri, col)"
                />
                <span
                  v-else
                  class="entry-text"
                  :class="{ 'is-blank': !cellText(row, col) }"
                  :data-placeholder="col.placeholder ?? col.emptyDefault"
                  :title="cellText(row, col) || undefined"
                  >{{ cellText(row, col) }}</span
                >
              </div>
            </td>
          </tr>
        </tbody>
        <tfoot v-if="totals">
          <tr>
            <td class="idx">
              {{ totalsLabel }}
            </td>
            <td v-for="col in visibleColumns" :key="col.key" :class="alignClass(col.align)">
              {{ totals[col.key] ?? '' }}
            </td>
          </tr>
        </tfoot>
      </table>
      <!-- 候选下拉层（子组件纯展示）：定位样式/候选/高亮由 use-entry-suggest 状态驱动，悬停与点选外抛；
           模板内 mousedown.prevent 在子组件根上，保住输入框焦点 -->
      <entry-suggest-layer
        v-if="sgOpen && activeSuggest"
        :suggest="activeSuggest"
        :items="sgItems"
        :highlight="sgHighlight"
        :keyword="sgKeyword"
        :loading="sgLoading"
        :pos-style="sgStyle"
        @hover="sgHighlight = $event"
        @pick="pickSuggest"
      />
    </div>
  </div>
</template>

<style scoped>
/* 行高/内边距/配色收口成变量：改一处全联动。声明在组件根上（配置入口按钮与滚动容器都要继承），
   同时声明在配置面板上——NPopover 内容 teleport 到 body，不在根子树内，变量断链会让面板里
   引用 var(--et-*) 的规则静默降级（边线/悬停色/拖拽高亮全失效）。主色/危险色接全局 token
   （index.css @theme，与 naive 主题同源），中性色为组件局部值 */
.entry-table-root,
.col-settings-panel {
  --et-row-h: 34px;
  --et-cell-pad-x: 8px;
  --et-idx-w: 56px;
  --et-border: #e8e8e8;
  --et-primary: var(--color-primary, #1677ff);
  --et-error: var(--color-error, #d03050);
  --et-row-hover: var(--color-primary-bg, #e6f4ff);
  --et-th-bg: #fafafa;
  --et-text: rgba(0, 0, 0, 0.88);
  --et-text-weak: rgba(0, 0, 0, 0.45);
  position: relative;
  width: 100%;
  height: 100%;
}

.entry-table-wrap {
  width: 100%;
  height: 100%;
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

.entry-table-wrap.has-footer {
  /* 吸底合计行同理避让 */
  scroll-padding-bottom: var(--et-row-h);
}

/* 主表格原生滚动条样式化：细条圆角、悬停显色、透明轨道（Chrome 部署为主）。
   Firefox 无 ::-webkit-scrollbar，走标准属性降级；@supports 拦截是为了避免
   Chrome 121+ 里标准属性出现反而禁用 webkit 伪元素样式 */
.entry-table-wrap::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.entry-table-wrap::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.18);
}

.entry-table-wrap::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 0, 0, 0.32);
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

/* 列宽手柄：贴 th 右缘 8px 命中区（全在本列内，不越界到下一列被其背景遮挡），视觉为悬停/拖拽时的 2px 主色线 */
.col-resizer {
  position: absolute;
  top: 0;
  right: 0;
  width: 8px;
  height: 100%;
  cursor: col-resize;
  touch-action: none;
}

/* 列显隐配置入口：居中在序号列表头（替换 #，入口关闭时回退显示 #），
   与行操作 ⊕⊖ 同住组件自有的序号列，不与任何业务列表头/拖拽手柄冲突 */
.col-settings {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--et-text-weak);
  cursor: pointer;
}

.col-settings:hover {
  color: var(--et-primary);
}

/* 配置面板（NPopover teleport 到 body；面板内容是本组件模板节点，带 scoped 属性，样式照常生效） */
.col-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.col-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--et-border);
  font-weight: 500;
  color: var(--et-text);
}

/* 面板行：拖拽手柄 + 显隐复选框；拖拽中的行不隐藏——半透明 + 主色浅底随落点游走（自身即落位指示） */
.col-settings-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: 3px;
}

/* 拖拽的三个 SortableJS 态（行元素与克隆都带 scoped 属性，选择器照常命中）：
   - is-drop-slot = 列表内被拖行（落位指示）：半透明 + 主色浅底，在面板子树内 --et-* 变量可用
   - is-chosen = 手柄按下：仅光标语义
   - is-drag-clone = 跟随指针的克隆：挂在 body 上，拿不到面板子树的 --et-* 变量继承链（9.9 ㉛），颜色用字面量 */
.col-settings-row.is-drop-slot {
  opacity: 0.55;
  background: var(--et-row-hover);
}

.col-settings-row.is-chosen {
  cursor: grabbing;
}

.col-settings-row.is-drag-clone {
  background: #fff;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
}

.drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 22px;
  margin-left: -6px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--et-text-weak);
  cursor: grab;
  /* 触屏拖拽：手柄上不触发面板滚动 */
  touch-action: none;
}

.drag-handle:hover,
.drag-handle:focus-visible {
  color: var(--et-primary);
}

.drag-handle:active {
  cursor: grabbing;
}

/* 位置墙（movable:false）的占位手柄：不可交互，仅保行首对齐 */
.drag-handle.is-placeholder {
  pointer-events: none;
  opacity: 0.25;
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
  border-right: 1px solid var(--et-border);
  border-bottom: 1px solid var(--et-border);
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

/* 序号列横向冻结（sticky left）：横向滚动时配置入口/行操作/合计标签保持可达。三段声明——
   表头在 th 规则的吸顶基础上补 left、合计在 tfoot 规则的吸底基础上补 left，两者 z-index 2
   压过滚入其下的其余表头/合计格（z-1）；表体自声明 sticky，白底遮住滚入其下的单元格 */
.entry-table th.idx,
.entry-table td.idx {
  left: 0;
  /* 表格的左外立线会随内容滚走：冻结列自持左线，横向滚动后左缘不断线 */
  border-left: 1px solid var(--et-border);
}

.entry-table thead th.idx,
.entry-table tfoot td.idx {
  z-index: 2;
}

.entry-table tbody td.idx {
  position: sticky;
  z-index: 1;
  background: #fff;
}

/* 合计行：吸底，数字继承列对齐落在各自列下；
   顶部 1px 线用 box-shadow 画——在流内与末行底边框重合成一条线，盖住滚动中的数据行时则成为分隔线
   （用 border-top 会在流内与末行底边叠成 2px） */
.entry-table tfoot td {
  position: sticky;
  bottom: 0;
  z-index: 1;
  height: var(--et-row-h);
  padding: 0 var(--et-cell-pad-x);
  background: var(--et-th-bg);
  font-weight: 500;
  color: var(--et-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 -1px 0 var(--et-border);
}

.entry-table tfoot td.idx {
  color: var(--et-text);
}

/* 序号格即行把手：悬停该行时序号让位给行操作（加=下方插入、减=删除），悬停才出现，平时零噪音 */
.row-ops {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
}

.entry-table tbody tr:hover .idx-num {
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

/* 可编辑格：文本光标提示"点击即可填写" */
.entry-table tbody td.entry-cell:not(.is-static) {
  cursor: text;
}

/* 行悬停高亮：品牌色浅阶；激活格不高亮（高亮不得盖到 input 上） */
.entry-table tbody tr:hover td.entry-cell:not(.is-active) {
  background: var(--et-row-hover);
}

/* 可编辑格自身悬停：白底 + 主色描边（与激活态同款），静态格只跟随行高亮 */
.entry-table tbody tr:hover td.entry-cell:not(.is-static):hover {
  background: #fff;
}

/* 编辑态 / 可编辑格悬停统一描边：inset box-shadow 即"输入框边框"，不参与布局、与 1px 边框不打架 */
.entry-table td.entry-cell.is-active,
.entry-table tbody td.entry-cell:not(.is-static):hover {
  box-shadow: inset 0 0 0 1px var(--et-primary);
}

/* 空的可编辑格悬停时用 placeholder 提示（纯 CSS，不切换元素） */
.entry-table td.entry-cell:not(.is-static):hover .entry-text.is-blank::before {
  content: attr(data-placeholder);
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
