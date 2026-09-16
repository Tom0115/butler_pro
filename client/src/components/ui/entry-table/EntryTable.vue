<script setup lang="ts" generic="Row extends EntryRow">
import { computed, nextTick, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import type { EntryColumn, EntryRow } from './types';

defineOptions({ name: 'EntryTable' });

/**
 * 开单专用表格（脱离 DataTable/AG Grid 独立封装，键入密集场景）：
 * - table 做骨架（保留表格语义与 fixed 列宽，列宽由 colgroup 承载），td 内层用 flex 做单元格
 * - 列由 columns 动态传入；序号列自动生成；minRows 补空行仅作展示（对读屏隐藏）
 * - 点击可编辑单元格原位出现无边框输入框（视觉即单元格本身，主色描边）；
 *   悬停描边与空格的 placeholder 提示是纯 CSS（:hover），不切换元素、不进组件状态
 * - Enter（或 Tab）跳同一行下一可编辑格；行尾跳下一行第一个可编辑格
 * - 行数据由消费方持有（rows 传入，组件原位改值，存原始字符串）；换算/合计由消费方处理；
 *   消费方删行/换表时激活格按行对象身份自动失效（见 watchEffect），不会把值写进错位的行
 * 布局约定：sticky 表头依赖 separate 边框（collapse 会丢边框）；列宽分配规则见 types.ts EntryColumn.width。
 */
const props = withDefaults(
  defineProps<{
    columns: EntryColumn[];
    rows: Row[];
    // 视口内最少渲染行数（不足补空行，仅展示不可编辑），对齐智慧记开单表格的观感
    minRows?: number;
    // 表格标题（仅供读屏，视觉隐藏）
    caption?: string;
  }>(),
  { minRows: 0, caption: '明细' },
);

const emit = defineEmits<{
  // 激活格变化（行下标 + 列 key）；null 表示离开表格
  'active-cell-change': [cell: { row: number; key: string } | null];
}>();

// 静态列 = 只展示或插槽列：不可激活、悬停无描边、不参与跳格
function isStatic(col: EntryColumn): boolean {
  return col.editable === false || !!col.slot;
}

// 可跳格的列（顺序即跳格顺序）
const navColumns = computed(() => props.columns.filter((c) => !isStatic(c)));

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

// Enter/Tab：同行下一可编辑格 → 下一行第一个可编辑格；末行末格停住（补行由消费方负责）。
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
  if (rowIndex + 1 < props.rows.length) setActive(rowIndex + 1, cols[0]!.key);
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

// fixed 布局下未给 width 的列不输出 width（均分剩余空间是原生行为）
function colWidth(col: EntryColumn): string | undefined {
  return typeof col.width === 'number' ? `${col.width}px` : col.width || undefined;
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
    <table class="entry-table">
      <caption class="sr-only">
        {{ caption }}
      </caption>
      <colgroup>
        <col class="idx-col">
        <col
          v-for="col in columns"
          :key="col.key"
          :style="{ width: colWidth(col) }"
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
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, ri) in displayRows"
          :key="ri"
          :aria-hidden="row ? undefined : 'true'"
        >
          <td class="idx">
            {{ ri + 1 }}
          </td>
          <template v-if="row">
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
              v-for="col in columns"
              :key="col.key"
              class="entry-cell is-empty"
              :class="alignClass(col)"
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
