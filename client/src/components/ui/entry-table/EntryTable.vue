<script setup lang="ts" generic="Row extends EntryRow">
import { computed, nextTick, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import AppIcon from '../AppIcon.vue';
import type { EntryColumn, EntryRow } from './types';

defineOptions({ name: 'EntryTable' });

/**
 * 开单专用表格（脱离 DataTable/AG Grid 独立封装，键入密集场景）：
 * - table 做骨架（保留表格语义与 fixed 列宽，列宽由 colgroup 承载），td 内层用 flex 做单元格
 * - 列由 columns 动态传入；序号列自动生成，悬停行时序号让位给行操作：加号 = 在本行下方插入一行，减号 = 删除本行
 * - 点击可编辑单元格原位出现无边框输入框（视觉即单元格本身，主色描边）；
 *   悬停描边与空格的 placeholder 提示是纯 CSS（:hover），不切换元素、不进组件状态
 * - Enter（或 Tab）跳同一行下一可编辑格；行尾跳下一行第一个可编辑格；末行末格续行（在末尾插入一行）
 * - 行数据由消费方持有（rows 传入，组件原位改值，存原始字符串）：初始行数、换算/合计、增删的落地都归消费方；
 *   组件只表达意图 insert-row(index) / delete-row(index)，消费方同步改完 rows 后组件接管焦点（新行首个可编辑列）；
 *   消费方删行/换表时激活格按行对象身份自动失效（见 watchEffect），不会把值写进错位的行
 * - 表头右缘手柄拖拽调列宽：拖拽期间直写 <col> 宽度（原生重排，不进 Vue 状态），松手提交为覆盖值
 *   并按 persistenceKey 持久化；双击手柄重置。增量由未定宽的弹性列吸收（见 types.ts width 说明）
 * - totals 传入即渲染吸底合计行（tfoot）：合计数字对齐在各自的列下，随列宽联动；滚动容器用 scroll-padding
 *   让 focus/scrollIntoView 避开吸顶表头与吸底合计，续行聚焦的新行不会被盖住
 * 布局约定：sticky 表头/合计依赖 separate 边框（collapse 会丢边框）。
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
  }>(),
  { caption: '明细', persistenceKey: undefined, totals: undefined, totalsLabel: '合计' },
);

const emit = defineEmits<{
  // 激活格变化（行下标 + 列 key）；null 表示离开表格
  'active-cell-change': [cell: { row: number; key: string } | null];
  // 列宽调整完成（拖拽提交或双击重置；width = null 表示已重置回列定义宽度）
  'column-width-change': [change: { key: string; width: number | null }];
  // 请求在 index 处插入一行（行内加号 = 当前行下一行；末行末格 Enter/Tab = rows.length）：消费方 splice 即可，焦点由组件接管
  'insert-row': [index: number];
  // 请求删除某行（行内减号）：消费方 splice 即可；被删行若在编辑中，激活格身份守卫会自动退出
  'delete-row': [index: number];
}>();

// 静态列 = 只展示或插槽列：不可激活、悬停无描边、不参与跳格
function isStatic(col: EntryColumn): boolean {
  return col.editable === false || !!col.slot;
}

// 可跳格的列（顺序即跳格顺序）
const navColumns = computed(() => props.columns.filter((c) => !isStatic(c)));

// ---------------- 激活格 ----------------

// 激活格：行下标 + 列 key + 激活瞬间的行对象。shallowRef——深层 ref 会把行对象包成新代理，身份比对即失效
interface ActiveCell {
  row: number;
  key: string;
  rowObj: Row;
}
const activeCell = shallowRef<ActiveCell | null>(null);
const activeInputEl = ref<HTMLInputElement | null>(null);

function isActive(row: Row, key: string): boolean {
  const a = activeCell.value;
  return a != null && toRaw(a.rowObj) === toRaw(row) && a.key === key;
}

function setActive(row: number, key: string) {
  const rowObj = props.rows[row];
  if (!rowObj) return;
  const cur = activeCell.value;
  // 已在该格（同下标、同列、同一行对象）则不动：点击激活格内的文本时保住光标位置，也不触发重渲染与全选；
  // 行对象不同（删行后同下标换了行）则照常切换
  if (cur && cur.row === row && cur.key === key && toRaw(cur.rowObj) === toRaw(rowObj)) return;
  activeCell.value = { row, key, rowObj };
  emit('active-cell-change', { row, key });
}

function clearActive() {
  if (!activeCell.value) return;
  activeCell.value = null;
  emit('active-cell-change', null);
}

function activate(row: number, col: EntryColumn) {
  if (isStatic(col)) return;
  setActive(row, col.key);
}

// 行集合变化后校正：激活行对象已不在原下标（消费方删行/换表）即退出编辑，防止下标错位把值写进别的行
watchEffect(() => {
  const a = activeCell.value;
  if (a && toRaw(props.rows[a.row]) !== toRaw(a.rowObj)) clearActive();
});

// 激活后聚焦并全选（单例输入框：同一时刻只有激活格渲染 input，函数 ref 收单例）
async function focusActive() {
  await nextTick();
  activeInputEl.value?.focus();
  activeInputEl.value?.select();
}
function setActiveInputEl(el: unknown) {
  activeInputEl.value = (el as HTMLInputElement | null) ?? null;
}
watch(activeCell, () => void focusActive());

// Enter/Tab：同行下一可编辑格 → 下一行第一个可编辑格 → 末行末格请求在末尾插入一行续写。
// 输入法组合态（isComposing，含确认候选词的 Enter）不跳格——否则中文输商品名会中途串格
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn) {
  if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Tab')) return;
  e.preventDefault();
  const cols = navColumns.value;
  const idx = cols.findIndex((c) => c.key === col.key);
  const next = cols[idx + 1];
  if (next) {
    setActive(rowIndex, next.key);
    return;
  }
  if (rowIndex + 1 < props.rows.length) {
    setActive(rowIndex + 1, cols[0]!.key);
    return;
  }
  requestInsert(props.rows.length);
}

// Escape 离开编辑态（输入法组合态下的 Esc 先归输入法，不退出）
function onCellKeydownEscape(e: KeyboardEvent) {
  if (e.isComposing || e.key !== 'Escape') return;
  clearActive();
}

// 编辑态输入框失焦（点击表格外/切窗口）：回归原样。跳格时 activeCell 已切到新格，旧格 blur 不清状态
function onCellBlur(_e: FocusEvent, rowIndex: number, col: EntryColumn) {
  const a = activeCell.value;
  if (a && a.row === rowIndex && a.key === col.key) clearActive();
}

// ---------------- 行增删（组件只表达意图，rows 由消费方增删） ----------------

// 请求在 index 处插入一行；消费方若在事件里同步插入，则把焦点落到新行首个可编辑列（异步插入的场景由消费方自行 focusCell）
function requestInsert(index: number) {
  const before = props.rows.length;
  emit('insert-row', index);
  const key = navColumns.value[0]?.key;
  if (key && props.rows.length > before) setActive(index, key);
}

function requestDelete(index: number) {
  emit('delete-row', index);
}

// ---------------- 展示 ----------------

function cellText(row: Row, col: EntryColumn): string {
  const v = row[col.key];
  return col.format ? col.format(row) : v == null ? '' : String(v);
}

// 对齐映射为 class（默认左对齐不加类），td/th 不写内联样式
const ALIGN_CLASS = { left: undefined, center: 'ta-center', right: 'ta-right' } as const;
function alignClass(col: EntryColumn): string | undefined {
  return ALIGN_CLASS[col.align ?? 'left'];
}

// ---------------- 列宽（定义 + 拖拽覆盖 + 持久化）----------------

const MIN_COL_WIDTH = 60;
const IDX_COL_WIDTH = 56;
const storageKey = () => (props.persistenceKey ? `butler-entry-table-widths:${props.persistenceKey}` : null);

// 拖拽覆盖值（列 key → px），优先于列定义 width；整体替换以触发 colgroup 重渲染
const widthOverrides = shallowRef<Map<string, number>>(loadWidths());

function loadWidths(): Map<string, number> {
  const key = storageKey();
  if (!key) return new Map();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const entries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'number' && v > 0) entries.push([k, v]);
    return new Map(entries);
  } catch {
    // 存储不可用或内容损坏：按无持久化处理
    return new Map();
  }
}

function persistWidths() {
  const key = storageKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(widthOverrides.value)));
  } catch {
    // 隐私模式/配额不足：静默降级为仅本次挂载有效
  }
}

// 列实际宽度：拖拽覆盖值 > 列定义（数字按 px，字符串原样）；undefined = 弹性列，均分剩余空间
function effectiveWidth(col: EntryColumn): string | undefined {
  const override = widthOverrides.value.get(col.key);
  if (override != null) return `${override}px`;
  return typeof col.width === 'number' ? `${col.width}px` : col.width || undefined;
}

// <col> 与 <table> 的 DOM 句柄：拖拽期间直写宽度（不经 Vue 状态，原生重排零重渲染）
const tableEl = ref<HTMLTableElement | null>(null);
const colEls = new Map<string, HTMLTableColElement>();
function setColEl(key: string) {
  return (el: unknown) => {
    if (el) colEls.set(key, el as HTMLTableColElement);
    else colEls.delete(key);
  };
}

// 列的像素宽：px 定义直接取数；百分比/未定宽从当前渲染尺寸物化
function pixelWidth(col: EntryColumn): number {
  const w = effectiveWidth(col);
  const n = w?.endsWith('px') ? Number.parseFloat(w) : Number.NaN;
  if (Number.isFinite(n)) return n;
  return colEls.get(col.key)?.getBoundingClientRect().width ?? MIN_COL_WIDTH;
}

// 无弹性列（全部定宽）时，表格总宽跟随列宽之和（横向滚动消化），拖拽才不会被浏览器按比例"回弹"；
// 有弹性列时保持 width:100%，增量由弹性列吸收
function syncTableWidth(widths: Map<string, number>) {
  const table = tableEl.value;
  if (!table) return;
  if (props.columns.some((c) => effectiveWidth(c) == null)) {
    table.style.width = '';
    return;
  }
  let sum = IDX_COL_WIDTH;
  for (const c of props.columns) sum += Math.round(widths.get(c.key) ?? pixelWidth(c));
  table.style.width = `${sum}px`;
}

function clampWidth(col: EntryColumn, width: number): number {
  return Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.round(width));
}

// 消费方换列定义（弹性列增减）后重新判定表格总宽的钉住/放开
watch(
  () => props.columns,
  () => void nextTick(() => syncTableWidth(new Map())),
);

interface ResizeDrag {
  col: EntryColumn;
  colEl: HTMLTableColElement;
  handle: HTMLElement;
  startX: number;
  startWidth: number;
  delta: number;
  raf: number;
  // 拖拽开始时各列的像素宽快照（供全定宽场景累加表格总宽）
  widths: Map<string, number>;
}
let drag: ResizeDrag | null = null;

// 指针事件 + setPointerCapture：鼠标/触屏统一，拖出表头仍持续跟踪；pointermove 经 rAF 合帧后直写 <col>
function onResizeStart(e: PointerEvent, col: EntryColumn) {
  if (drag || col.resizable === false || e.button !== 0) return;
  const colEl = colEls.get(col.key);
  const handle = e.currentTarget as HTMLElement | null;
  if (!colEl || !handle) return;
  e.preventDefault();
  const widths = new Map(props.columns.map((c) => [c.key, pixelWidth(c)] as const));
  const startWidth = widths.get(col.key) ?? MIN_COL_WIDTH;
  // 未定宽/百分比列先物化为 px，之后的增量才有确定基准
  colEl.style.width = `${startWidth}px`;
  drag = { col, colEl, handle, startX: e.clientX, startWidth, delta: 0, raf: 0, widths };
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
    d.colEl.style.width = effectiveWidth(d.col) ?? '';
    syncTableWidth(d.widths);
    return;
  }
  const width = clampWidth(d.col, d.startWidth + d.delta);
  d.colEl.style.width = `${width}px`;
  d.widths.set(d.col.key, width);
  widthOverrides.value = new Map(widthOverrides.value).set(d.col.key, width);
  syncTableWidth(d.widths);
  persistWidths();
  emit('column-width-change', { key: d.col.key, width });
}

// 双击手柄：清除覆盖值，回到列定义宽度（弹性列回到均分）
function resetWidth(col: EntryColumn) {
  if (!widthOverrides.value.has(col.key)) return;
  const next = new Map(widthOverrides.value);
  next.delete(col.key);
  widthOverrides.value = next;
  // Vue 对 undefined→undefined 的样式不打补丁，拖拽时直写的内联宽度须手动还原
  const colEl = colEls.get(col.key);
  if (colEl) colEl.style.width = effectiveWidth(col) ?? '';
  // 等 colgroup 按新定义重渲染后再按实际尺寸同步表格总宽（全定宽场景）
  void nextTick(() => syncTableWidth(new Map()));
  persistWidths();
  emit('column-width-change', { key: col.key, width: null });
}

defineExpose({
  // 编程式聚焦某个单元格（供消费方做默认焦点等）
  focusCell(row: number, key: string) {
    setActive(row, key);
  },
});
</script>

<template>
  <div
    class="entry-table-wrap"
    :class="{ 'has-footer': totals }"
  >
    <table
      ref="tableEl"
      class="entry-table"
    >
      <caption class="sr-only">
        {{ caption }}
      </caption>
      <colgroup>
        <col class="idx-col">
        <col
          v-for="col in columns"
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
            #
          </th>
          <th
            v-for="col in columns"
            :key="col.key"
            scope="col"
            :class="alignClass(col)"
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
        >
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
                <app-icon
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
                <app-icon
                  name="minus"
                  :size="12"
                  :stroke-width="2.5"
                />
              </button>
            </span>
          </td>
          <td
            v-for="col in columns"
            :key="col.key"
            class="entry-cell"
            :class="[
              alignClass(col),
              { 'is-active': isActive(row, col.key), 'is-static': isStatic(col) },
            ]"
            @click="activate(ri, col)"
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
                :ref="setActiveInputEl"
                v-model="row[col.key]"
                class="entry-input"
                :placeholder="col.placeholder"
                :aria-label="col.label"
                :inputmode="col.inputMode"
                autocomplete="off"
                @keydown="onCellKeydown($event, ri, col)"
                @keydown.esc="onCellKeydownEscape"
                @blur="onCellBlur($event, ri, col)"
              >
              <span
                v-else
                class="entry-text"
                :class="{ 'is-blank': !cellText(row, col) }"
                :data-placeholder="col.placeholder"
              >{{ cellText(row, col) }}</span>
            </div>
          </td>
        </tr>
      </tbody>
      <tfoot v-if="totals">
        <tr>
          <td class="idx">
            {{ totalsLabel }}
          </td>
          <td
            v-for="col in columns"
            :key="col.key"
            :class="alignClass(col)"
          >
            {{ totals[col.key] ?? '' }}
          </td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>

<style scoped>
.entry-table-wrap {
  /* 行高/内边距/配色收口成变量：改一处全联动（放最外层，scroll-padding 的吸顶/吸底占位也要用）。
     主色/危险色接全局 token（index.css @theme，与 naive 主题同源），中性色为组件局部值 */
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

  width: 100%;
  height: 100%;
  overflow: auto;
  background: #fff;
  /* 吸顶表头会盖住向上滚入视口的行：scrollIntoView/focus 的滚动按表头高度避让 */
  scroll-padding-top: var(--et-row-h);
}

.entry-table-wrap.has-footer {
  /* 吸底合计行同理避让 */
  scroll-padding-bottom: var(--et-row-h);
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
  /* 顶线画在 th 上（随表头一起粘住，卷动后头顶不断线），表格自身只留左线 */
  border-left: 1px solid var(--et-border);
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
