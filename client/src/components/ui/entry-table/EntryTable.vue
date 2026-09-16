<script setup lang="ts" generic="Row extends EntryRow">
import { nextTick, ref, computed } from 'vue';
import type { EntryColumn, EntryRow } from './types';

defineOptions({ name: 'EntryTable' });

/**
 * 开单专用表格（脱离 DataTable/AG Grid 独立封装，键入密集场景）：
 * - table 做骨架（保留表格语义与 fixed 列宽），td 内层用 flex 做单元格（垂直居中/省略号全走 flex 最佳实践）
 * - 列由 columns 动态传入；序号列自动生成；minRows 补空行仅作展示
 * - 点击可编辑单元格原位出现无边框输入框（视觉即单元格本身，主色描边）；悬停可编辑格显示预览输入框（不聚焦）
 * - Enter（或 Tab）跳同一行下一可编辑格；行尾跳下一行第一个可编辑格
 * - 行数据由消费方持有（rows 传入，组件原位改值，存原始字符串）；换算/合计由消费方处理
 * 布局约定：sticky 表头依赖 separate 边框（collapse 会丢边框）；未给 width 的列均分剩余空间。
 */
const props = withDefaults(
  defineProps<{
    columns: EntryColumn[];
    rows: Row[];
    /** 视口内最少渲染行数（不足补空行，仅展示不可编辑），对齐智慧记开单表格的观感 */
    minRows?: number;
  }>(),
  { minRows: 0 },
);

const emit = defineEmits<{
  /** 激活格变化（行下标 + 列 key）；row = null 表示离开表格 */
  'active-cell-change': [cell: { row: number; key: string } | null];
}>();

/** 可跳格的列 = 可编辑且非插槽列（顺序即跳格顺序） */
const navColumns = computed(() =>
  props.columns.filter((c) => c.editable !== false && !c.slot),
);

const activeCell = ref<{ row: number; key: string } | null>(null);
const activeInputEl = ref<HTMLInputElement | null>(null);
/** 悬停预览格：鼠标移到的可编辑格显示输入框（同编辑态样式、不聚焦不抢键入），点击后才成为编辑态 */
const hoverCell = ref<{ row: number; key: string } | null>(null);

function isActive(row: number, key: string): boolean {
  return activeCell.value?.row === row && activeCell.value?.key === key;
}

function isHovered(row: number, key: string): boolean {
  const h = hoverCell.value;
  return h != null && h.row === row && h.key === key && !isActive(row, key);
}

function hoverEditableCell(row: number, col: EntryColumn) {
  hoverCell.value = col.editable === false || col.slot ? null : { row, key: col.key };
}

function leaveCell(row: number, key: string) {
  if (hoverCell.value && hoverCell.value.row === row && hoverCell.value.key === key) {
    hoverCell.value = null;
  }
}

function activate(row: number, col: EntryColumn) {
  if (col.editable === false || col.slot) return;
  activeCell.value = { row, key: col.key };
  emit('active-cell-change', { row, key: col.key });
}

/** 激活后聚焦并全选（单例输入框：同一时刻只有激活格渲染可聚焦 input，函数 ref 收单例） */
async function focusActive() {
  await nextTick();
  activeInputEl.value?.focus();
  activeInputEl.value?.select();
}
function setActiveInputEl(el: unknown) {
  activeInputEl.value = (el as HTMLInputElement | null) ?? null;
}
watch(activeCell, () => void focusActive());

/** Enter/Tab：同行下一可编辑格 → 下一行第一个可编辑格；末行末格停住（补行由消费方负责）。
 * 输入法组合态（isComposing，含确认候选词的 Enter）不跳格——否则中文输商品名会中途串格 */
function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn) {
  if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Tab')) return;
  e.preventDefault();
  const cols = navColumns.value;
  const idx = cols.findIndex((c) => c.key === col.key);
  const next = cols[idx + 1];
  if (next) {
    activeCell.value = { row: rowIndex, key: next.key };
    emit('active-cell-change', { row: rowIndex, key: next.key });
    return;
  }
  if (rowIndex + 1 < props.rows.length) {
    activeCell.value = { row: rowIndex + 1, key: cols[0]!.key };
    emit('active-cell-change', { row: rowIndex + 1, key: cols[0]!.key });
  }
}

/** Escape 离开编辑态（输入法组合态下的 Esc 先归输入法，不退出） */
function onCellKeydownEscape(e: KeyboardEvent) {
  if (e.isComposing || e.key !== 'Escape') return;
  activeCell.value = null;
  emit('active-cell-change', null);
}

/** 编辑态输入框失焦（点击表格外/切窗口）：回归原样。跳格时 activeCell 已切到新格，旧格 blur 不清状态 */
function onCellBlur(_e: FocusEvent, rowIndex: number, col: EntryColumn) {
  if (activeCell.value?.row === rowIndex && activeCell.value?.key === col.key) {
    activeCell.value = null;
    emit('active-cell-change', null);
  }
}

/** 展示行 = 真实行 + 补位空行（minRows 观感），补位行只渲染不可编辑 */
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

function cellAlign(col: EntryColumn): string {
  return col.align ?? 'left';
}

function thStyle(col: EntryColumn): string {
  // fixed 布局下未给 width 的列均分剩余空间（table-layout: fixed 的原生行为），不输出 width:auto
  const w = typeof col.width === 'number' ? `${col.width}px` : col.width;
  return `text-align:${cellAlign(col)};` + (w ? `width:${w};` : '');
}

function tdStyle(col: EntryColumn): string {
  return `text-align:${cellAlign(col)};`;
}

defineExpose({
  /** 编程式聚焦某个单元格（供消费方做默认焦点等） */
  focusCell(row: number, key: string) {
    activeCell.value = { row, key };
  },
});
</script>

<template>
  <div
    class="entry-table-wrap"
    @mouseleave="hoverCell = null"
  >
    <table
      class="entry-table"
      role="table"
    >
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
            :style="thStyle(col)"
          >
            {{ col.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, ri) in displayRows"
          :key="ri"
        >
          <td class="idx">
            {{ ri + 1 }}
          </td>
          <template v-if="row">
            <td
              v-for="col in columns"
              :key="col.key"
              class="entry-cell"
              :class="{
                'is-active': isActive(ri, col.key),
                'is-hovered': isHovered(ri, col.key),
                'no-row-highlight': isActive(ri, col.key) || isHovered(ri, col.key),
              }"
              :style="tdStyle(col)"
              @click="activate(ri, col)"
              @mouseenter="hoverEditableCell(ri, col)"
              @mouseleave="leaveCell(ri, col.key)"
            >
              <div class="entry-cell-inner">
                <slot
                  v-if="col.slot"
                  :name="col.slot"
                  :row="row"
                  :index="ri"
                />
                <input
                  v-else-if="isActive(ri, col.key) || isHovered(ri, col.key)"
                  :ref="isActive(ri, col.key) ? setActiveInputEl : undefined"
                  v-model="row[col.key]"
                  class="entry-input"
                  :placeholder="col.placeholder"
                  @keydown="onCellKeydown($event, ri, col)"
                  @keydown.esc="onCellKeydownEscape"
                  @blur="onCellBlur($event, ri, col)"
                />
                <span
                  v-else
                  class="entry-text"
                >{{ cellText(row, col) }}</span>
              </div>
            </td>
          </template>
          <template v-else>
            <td
              v-for="col in columns"
              :key="col.key"
              class="entry-cell is-empty"
              :style="tdStyle(col)"
            >
              <div class="entry-cell-inner">
                <span class="entry-text">&nbsp;</span>
              </div>
            </td>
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
  /* 行高/内边距/配色收口成变量：改一处全联动 */
  --et-row-h: 34px;
  --et-cell-pad-x: 8px;
  --et-idx-w: 48px;
  --et-border: #e8e8e8;
  --et-primary: #1677ff;
  --et-row-hover: #e6f4ff;
  --et-th-bg: #fafafa;
  --et-text: rgba(0, 0, 0, 0.88);
  --et-text-weak: rgba(0, 0, 0, 0.45);

  width: 100%;
  /* separate + 零间距：sticky 表头在 collapse 下会丢边框 */
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: 14px;
  border-top: 1px solid var(--et-border);
  border-left: 1px solid var(--et-border);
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

/* td 保持 table-cell（骨架），flex 下沉到内层 div——td 直接改 display 会脱离表格格式上下文导致布局塌陷 */
.entry-cell-inner {
  display: flex;
  align-items: center;
  width: 100%;
  height: 100%;
}

.entry-table .idx {
  width: var(--et-idx-w);
  text-align: center;
  color: var(--et-text-weak);
}

/* 行悬停高亮：品牌色浅阶；编辑态/悬停预览格与补位空行不高亮（高亮不得盖到 input 上） */
.entry-table tbody tr:hover td.entry-cell:not(.no-row-highlight):not(.is-empty) {
  background: var(--et-row-hover);
}

/* 编辑态/悬停预览统一样式：inset box-shadow 即"输入框边框"，不参与布局、与 1px 边框不打架 */
.entry-table td.entry-cell.is-active,
.entry-table td.entry-cell.is-hovered {
  box-shadow: inset 0 0 0 1px var(--et-primary);
}

/* 与 .entry-text 同为 flex 居中的单行盒（高度自适应行高，不撑满单元格）：
   input 一旦 height:100%，Chrome 会在输入框内部再做一次垂直居中，其像素吸附比普通块低 1px，
   悬停/激活切换 span↔input 时文字上下跳动；高度自适应后两者逐像素重合（实测验证） */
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
  /* Chromium UA 样式给 input 写死 text-align: start，须显式继承 td 的对齐（右对齐列否则悬停即左跳） */
  text-align: inherit;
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
