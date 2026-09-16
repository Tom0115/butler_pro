<script setup lang="ts" generic="Row extends EntryRow">
import { computed, nextTick, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import AppIcon from '../AppIcon.vue';
import type { EntryColumn, EntryRow } from './types';

defineOptions({ name: 'EntryTable' });

/**
 * 开单专用表格（脱离 DataTable/AG Grid 独立封装，键入密集场景）：
 * - table 做骨架（保留表格语义与 fixed 列宽，列宽由 colgroup 承载），td 内层用 flex 做单元格
 * - 列由 columns 动态传入；序号列自动生成；minRows 补空行仅作展示（对读屏隐藏）
 * - 点击可编辑单元格原位出现无边框输入框（视觉即单元格本身，主色描边）；
 *   悬停描边与空格的 placeholder 提示是纯 CSS（:hover），不切换元素、不进组件状态
 * - Enter（或 Tab）跳同一行下一可编辑格；行尾跳下一行第一个可编辑格；末行末格续行（发 append-row）
 * - 行增删只表达意图、不改 rows：末行末格 Enter/Tab 与点击补位空行 → append-row；悬停行序号格变删除图标、
 *   激活格上 Ctrl+Delete → delete-row(index)。消费方同步增删 rows 后，组件自动接管焦点（新行落被点列/首格，
 *   删行后落下一行同列、末行落上一行）
 * - 行数据由消费方持有（rows 传入，组件原位改值，存原始字符串）；换算/合计由消费方处理；
 *   消费方删行/换表时激活格按行对象身份自动失效（见 watchEffect），不会把值写进错位的行
 * - 表头右缘手柄拖拽调列宽：拖拽期间直写 <col> 宽度（原生重排，不进 Vue 状态），松手提交为覆盖值
 *   并按 persistenceKey 持久化；双击手柄重置。增量由未定宽的弹性列吸收（见 types.ts width 说明）
 * 布局约定：sticky 表头依赖 separate 边框（collapse 会丢边框）。
 */
const props = withDefaults(
  defineProps<{
    columns: EntryColumn[];
    rows: Row[];
    // 视口内最少渲染行数（不足补空行，仅展示不可编辑），对齐智慧记开单表格的观感
    minRows?: number;
    // 表格标题（仅供读屏，视觉隐藏）
    caption?: string;
    // 列宽调整的持久化键（localStorage），不传则调整只在本次挂载内有效
    persistenceKey?: string;
  }>(),
  { minRows: 0, caption: '明细', persistenceKey: undefined },
);

const emit = defineEmits<{
  // 激活格变化（行下标 + 列 key）；null 表示离开表格
  'active-cell-change': [cell: { row: number; key: string } | null];
  // 列宽调整完成（拖拽提交或双击重置；width = null 表示已重置回列定义宽度）
  'column-width-change': [change: { key: string; width: number | null }];
  // 请求在末尾追加一行（末行末格 Enter/Tab、点击补位空行）：消费方 push 一行即可，焦点由组件接管
  'append-row': [];
  // 请求删除某行（悬停序号格的删除图标、激活格上 Ctrl+Delete）：消费方 splice 即可，焦点回落由组件接管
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

function isActive(row: Row | null, key: string): boolean {
  const a = activeCell.value;
  return a != null && row != null && toRaw(a.rowObj) === toRaw(row) && a.key === key;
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

// Enter/Tab：同行下一可编辑格 → 下一行第一个可编辑格 → 末行末格请求续行；Ctrl/Cmd+Delete 删当前行。
// 输入法组合态（isComposing，含确认候选词的 Enter）不跳格——否则中文输商品名会中途串格
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn) {
  if (e.isComposing) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'Delete') {
    e.preventDefault();
    requestDelete(rowIndex, col.key);
    return;
  }
  if (e.key !== 'Enter' && e.key !== 'Tab') return;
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
  appendRowAndActivate(cols[0]?.key);
}

// ---------------- 行增删（组件只表达意图，rows 由消费方增删） ----------------

// 请求追加一行；消费方若在事件里同步 push，则把焦点落到新行的目标列（异步追加的场景由消费方自行 focusCell）
function appendRowAndActivate(key: string | undefined) {
  const before = props.rows.length;
  emit('append-row');
  if (key && props.rows.length > before) setActive(before, key);
}

// 点击补位空行：追加一行并激活被点击的列（序号/静态列落到首个可编辑列）
function onPadClick(col: EntryColumn | null) {
  const key = col && !isStatic(col) ? col.key : navColumns.value[0]?.key;
  appendRowAndActivate(key);
}

// 请求删除某行；带 focusKey（键盘删行）时在消费方同步删除后接管焦点：下一行同列，末行则上一行，删空则退出编辑
function requestDelete(rowIndex: number, focusKey?: string) {
  const before = props.rows.length;
  emit('delete-row', rowIndex);
  if (!focusKey || props.rows.length >= before) return;
  const next = rowIndex < props.rows.length ? rowIndex : rowIndex - 1;
  if (next >= 0) setActive(next, focusKey);
  else clearActive();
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

// ---------------- 展示 ----------------

// 展示行 = 真实行 + 补位空行（minRows 观感），补位行只渲染不可编辑
const displayRows = computed(() => {
  const pad = Math.max(0, props.minRows - props.rows.length);
  return props.rows.length < props.minRows
    ? ([...props.rows, ...Array<null>(pad).fill(null)] as Array<Row | null>)
    : props.rows;
});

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
const IDX_COL_WIDTH = 48;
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
  <div class="entry-table-wrap">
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
          v-for="(row, ri) in displayRows"
          :key="ri"
          :aria-hidden="row ? undefined : 'true'"
        >
          <template v-if="row">
            <td class="idx">
              <span class="idx-num">{{ ri + 1 }}</span>
              <button
                type="button"
                class="idx-del"
                tabindex="-1"
                title="删除本行"
                aria-label="删除本行"
                @click="requestDelete(ri)"
              >
                <app-icon
                  name="trash"
                  :size="14"
                />
              </button>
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
          </template>
          <template v-else>
            <td
              class="idx"
              @click="onPadClick(null)"
            >
              {{ ri + 1 }}
            </td>
            <td
              v-for="col in columns"
              :key="col.key"
              class="entry-cell is-empty"
              :class="alignClass(col)"
              @click="onPadClick(col)"
            />
          </template>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.entry-table-wrap {
  width: 100%;
  height: 100%;
  overflow: auto;
  background: #fff;
}

.entry-table {
  /* 行高/内边距/配色收口成变量：改一处全联动。
     主色系接全局 token（index.css @theme，与 App.vue naive 主题同源），中性色为组件局部值 */
  --et-row-h: 34px;
  --et-cell-pad-x: 8px;
  --et-idx-w: 48px;
  --et-border: #e8e8e8;
  --et-primary: var(--color-primary, #1677ff);
  --et-row-hover: var(--color-primary-bg, #e6f4ff);
  --et-th-bg: #fafafa;
  --et-text: rgba(0, 0, 0, 0.88);
  --et-text-weak: rgba(0, 0, 0, 0.45);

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

/* 序号格即行把手：悬停该行时序号让位给删除图标（悬停才出现，平时零噪音；无悬停的触屏不会误触） */
.idx-del {
  display: none;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--et-text-weak);
  cursor: pointer;
}

.idx-del:hover {
  color: var(--et-text);
}

.entry-table tbody tr:hover .idx-num {
  display: none;
}

.entry-table tbody tr:hover .idx-del {
  display: flex;
}

/* 可编辑格与补位空行：文本光标提示"点击即可填写" */
.entry-table tbody td.entry-cell:not(.is-static) {
  cursor: text;
}

/* 行悬停高亮：品牌色浅阶；激活格与补位行不高亮（高亮不得盖到 input 上） */
.entry-table tbody tr:hover td.entry-cell:not(.is-active):not(.is-empty) {
  background: var(--et-row-hover);
}

/* 可编辑格自身悬停：白底 + 主色描边（与激活态同款），静态格只跟随行高亮 */
.entry-table tbody tr:hover td.entry-cell:not(.is-static):hover {
  background: #fff;
}

/* 编辑态 / 可编辑格悬停统一描边：inset box-shadow 即"输入框边框"，不参与布局、与 1px 边框不打架 */
.entry-table td.entry-cell.is-active,
.entry-table tbody td.entry-cell:not(.is-static):not(.is-empty):hover {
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
