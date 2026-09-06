<script setup lang="ts">
import { computed } from 'vue';
import type { StocktakeDto } from '@butler/api-contracts';
import { money } from '../../utils/format';
import { cmpMoney, subText } from '../../utils/money';
import { AgTable, cellRendererFn, editableStringCell, type AgTableColumn } from '../../components/ag-table';
import { h } from 'vue';

interface StocktakeItemsTableProps {
  detail: StocktakeDto;
  /** draft 且有权限时可编辑实盘数 */
  canEdit: boolean;
  /** 未保存的实盘录入（itemId → 实盘数）；父级响应 edit 事件原地写入 */
  editRows: Record<number, string>;
}

const props = defineProps<StocktakeItemsTableProps>();
const emit = defineEmits<{ edit: [itemId: number, qty: string] }>();

/** 盘点明细表：账面数 / 实盘录入 / 差异预览（差异 = 实盘 − 账面，正盘盈负盘亏） */

const actualCell = editableStringCell<NonNullable<StocktakeDto['items']>[number]>({
  read: (record) => props.editRows[record.id] ?? record.actualQty ?? undefined,
  write: (record, v) => emit('edit', record.id, v === '' ? '0' : v),
  min: '0',
  precision: 2,
  width: 100,
});

const columns = computed<AgTableColumn<NonNullable<StocktakeDto['items']>[number]>[]>(() => [
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'productCode', headerName: '编码', width: 70 },
  { field: 'unitName', headerName: '单位', width: 55, valueFormatter: (p) => p.value ?? '—' },
  { field: 'bookQty', headerName: '账面数', width: 80 },
  {
    colId: 'actualQty',
    headerName: '实盘数',
    width: 130,
    ...(props.canEdit
      ? { cellRenderer: actualCell }
      : {
          cellRenderer: cellRendererFn<NonNullable<StocktakeDto['items']>[number], unknown>((p) =>
            h('span', p.data?.actualQty ?? '未盘'),
          ),
        }),
  },
  {
    colId: 'diffQty',
    headerName: '差异',
    width: 90,
    cellRenderer: cellRendererFn<NonNullable<StocktakeDto['items']>[number], unknown>((p) => {
      const record = p.data;
      if (!record) return null;
      const d =
        record.diffQty ??
        (props.editRows[record.id] != null ? subText(props.editRows[record.id], record.bookQty) : null);
      if (d == null) return h('span', '—');
      const positive = cmpMoney(d, '0') > 0;
      const negative = cmpMoney(d, '0') < 0;
      return h(
        'span',
        { style: { color: positive ? '#faad14' : negative ? '#ff4d4f' : undefined } },
        positive ? `+${money(d).slice(1)}` : money(d),
      );
    }),
  },
]);
</script>

<template>
  <AgTable
    row-key="id"
    size="small"
    :grid-options="{ domLayout: 'autoHeight' }"
    :columns="columns"
    :row-data="detail.items ?? []"
  />
</template>
