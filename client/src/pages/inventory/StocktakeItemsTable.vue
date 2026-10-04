<script setup lang="ts">
import type { StocktakeDto } from '@butler/api-contracts';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import type { EntryColumn, EntryRow } from '@/components/ui/entry-table';
import { money } from '@/utils/format';
import { cmpMoney, subText } from '@/utils/money';

defineOptions({ name: 'StocktakeItemsTable' });

interface StocktakeItemsTableProps {
  detail: StocktakeDto;
  /** draft 且有权限时可编辑实盘数 */
  canEdit: boolean;
}

const props = defineProps<StocktakeItemsTableProps>();

/** 盘点明细表（EntryTable，固定行文档）：账面数 / 实盘录入 / 差异预览（差异 = 实盘 − 账面，正盘盈负盘亏）。
 * 行模型内部持有（EntryTable 契约：行对象宿主持有、组件原位写值）；仅 detail.id 变化时重建——
 * 同 id 的后台 refetch 不回灌（冲掉未保存录入、打断编辑焦点），保存成功后宿主调 syncFromDetail 重灌 */

interface StocktakeLine extends EntryRow {
  itemId: number;
  name: string;
  code: string | null;
  unit: string | null;
  bookQty: string;
  /** null = 未盘；录入后为 canonical 文本 */
  actualQty: string | null;
}

const lines = ref<StocktakeLine[]>([]);
// 写过即算未保存录入（含改回原值——提交语义与旧版 editRows 一致）
const dirtyIds = new Set<number>();
let initedId: number | null = null;

function initLines(detail: StocktakeDto) {
  initedId = detail.id;
  dirtyIds.clear();
  lines.value = (detail.items ?? []).map((it) => ({
    itemId: it.id,
    name: it.productName,
    code: it.productCode,
    unit: it.unitName,
    bookQty: it.bookQty,
    actualQty: it.actualQty,
  }));
}

watch(
  () => props.detail,
  (d) => {
    if (!d || d.id === initedId) return;
    initLines(d);
  },
  { immediate: true },
);

// 差异预览（本地计算，与服务端同式）：实盘 − 账面；未盘无差异。染色沿用旧版口径：
// 盘盈琥珀 +、盘亏红、未盘弱色 —（与 EntryTable 文本通道（format/weakWhen）相比多一档正色，走 slot 自渲染）
function diffOf(line: StocktakeLine): string | null {
  return line.actualQty != null ? subText(line.actualQty, line.bookQty) : null;
}

function diffText(line: StocktakeLine): string {
  const d = diffOf(line);
  if (d == null) return '—';
  return cmpMoney(d, '0') > 0 ? `+${money(d).slice(1)}` : money(d);
}

function diffStyle(line: StocktakeLine): Record<string, string> | undefined {
  const d = diffOf(line);
  if (d == null) return { color: 'var(--et-text-weak)' };
  if (cmpMoney(d, '0') > 0) return { color: 'var(--bp-warning)' };
  if (cmpMoney(d, '0') < 0) return { color: 'var(--bp-error)' };
  return undefined;
}

const columns = computed<EntryColumn[]>(() => [
  // 商品名称 = 弹性列（不设 width，吸收宽屏余量与拖拽增量）
  { key: 'name', label: '商品', editable: false, format: (row) => (row as StocktakeLine).name },
  {
    key: 'code',
    label: '编码',
    width: 80,
    editable: false,
    format: (row) => (row as StocktakeLine).code || '—',
  },
  {
    key: 'unit',
    label: '单位',
    width: 60,
    align: 'center',
    editable: false,
    format: (row) => (row as StocktakeLine).unit || '—',
  },
  {
    key: 'bookQty',
    label: '账面数',
    width: 90,
    align: 'right',
    editable: false,
    format: (row) => String((row as StocktakeLine).bookQty ?? ''),
  },
  {
    key: 'actualQty',
    label: '实盘数',
    width: 110,
    align: 'right',
    inputMode: 'decimal',
    emptyDefault: '0',
    // 语义值域下限：退出激活归一钳制（负数不是实盘数）
    min: 0,
    editable: props.canEdit,
    placeholder: '实盘数',
    // 未盘 = 无数据语义，弱色降噪
    weakWhen: (row) => (row as StocktakeLine).actualQty == null,
    format: (row) => (row as StocktakeLine).actualQty ?? '未盘',
    onChange: (row) => dirtyIds.add((row as StocktakeLine).itemId),
  },
  // 差异列走 slot（正负染色超出 format 文本通道；纯展示列不进跳格链，slot 列天然如此）
  { key: 'diff', label: '差异', width: 100, align: 'right', slot: 'diff' },
]);

defineExpose({
  /** 未保存的实盘录入（写入过的行）；提交用 */
  editedItems: (): Array<{ itemId: number; actualQty: string }> => {
    const out: Array<{ itemId: number; actualQty: string }> = [];
    for (const itemId of dirtyIds) {
      const line = lines.value.find((l) => l.itemId === itemId);
      if (line) out.push({ itemId, actualQty: line.actualQty ?? '0' });
    }
    return out;
  },
  /** 保存成功后重灌（服务端已落库：canonical 展示 + 脏标记清零）；等 invalidate 完成 detail 刷新后调用 */
  syncFromDetail: () => {
    if (props.detail) initLines(props.detail);
  },
});
</script>

<template>
  <entry-table
    caption="盘点明细"
    persistence-key="inventory-stocktake-items"
    fixed-rows
    :columns="columns"
    :rows="lines"
  >
    <template #diff="{ row }">
      <span :style="diffStyle(row as StocktakeLine)">{{ diffText(row as StocktakeLine) }}</span>
    </template>
  </entry-table>
</template>
