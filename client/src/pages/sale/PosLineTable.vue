<script setup lang="ts">
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { cmpMoney, discountPriceText, lineAmountText } from '@/utils/money';
import type { PosLine } from './use-sale-lines';
import { PosNumberCell, PosProductCell, renderBoldMoney, renderDeleteButton } from './pos-cells';
defineOptions({ name: 'PosLineTable' });

interface PosLineTableProps {
  lines: PosLine[];
  /** 商品候选（远程搜索结果） */
  productOptions: Array<{ value: number; label: string }>;
  onProductSearch: (text: string) => void;
  /** 数量输入框 focus 句柄表（选中商品后焦点跳数量） */
  qtyRefs: Map<number, { focus: () => void }>;
  patch: (key: number, part: Partial<PosLine>) => void;
  pickProduct: (key: number, productId: number) => void;
  onRateChange: (key: number, listPrice: string, rate: number | null) => void;
  onUnitPriceChange: (key: number, listPrice: string, price: string | null) => void;
  removeLine: (key: number) => void;
}

const props = defineProps<PosLineTableProps>();

/** 开单行表格（3.3 手写单据式行内交互，键盘流：回车选中 → 焦点跳数量） */
const shared = {
  productOptions: props.productOptions,
  onProductSearch: props.onProductSearch,
  patch: props.patch,
  pickProduct: props.pickProduct,
};

const columns: DataTableColumn<PosLine>[] = [
  {
    colId: 'product',
    headerName: '商品名称（输入回车选中）',
    width: 300,
    cellRenderer: PosProductCell,
    cellRendererParams: shared,
  },
  { field: 'spec', headerName: '规格型号', width: 110, valueFormatter: (p) => p.value ?? '—' },
  {
    colId: 'qty',
    headerName: '数量',
    width: 100,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      ...shared,
      qtyRefs: props.qtyRefs,
      stringMode: true,
      min: '0',
      read: (row: PosLine) => row.qty,
      write: (row: PosLine, v: string | number | null) =>
        props.patch(row.key, { qty: v == null ? null : String(v) }),
    },
  },
  { field: 'unitName', headerName: '单位', width: 60, valueFormatter: (p) => p.value ?? '—' },
  {
    colId: 'listPrice',
    headerName: '单价',
    width: 110,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      ...shared,
      stringMode: true,
      min: '0',
      read: (row: PosLine) => (cmpMoney(row.listPrice, 0) === 0 ? null : row.listPrice),
      write: (row: PosLine, v: string | number | null) =>
        props.patch(row.key, {
          listPrice: v == null ? '0' : String(v),
          unitPrice: discountPriceText(v == null ? '0' : String(v), row.discountRate),
        }),
    },
  },
  {
    colId: 'discountRate',
    headerName: '折扣率',
    width: 90,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      ...shared,
      min: 0.01,
      max: 100,
      read: (row: PosLine) => row.discountRate,
      write: (row: PosLine, v: string | number | null) =>
        props.onRateChange(row.key, row.listPrice, typeof v === 'number' ? v : null),
    },
  },
  {
    colId: 'unitPrice',
    headerName: '折后单价',
    width: 110,
    cellRenderer: PosNumberCell,
    cellRendererParams: {
      ...shared,
      stringMode: true,
      min: '0',
      read: (row: PosLine) => row.unitPrice,
      write: (row: PosLine, v: string | number | null) =>
        props.onUnitPriceChange(row.key, row.listPrice, v == null ? null : String(v)),
    },
  },
  {
    colId: 'amount',
    headerName: '金额',
    width: 110,
    cellClass: 'ag-right-aligned-cell',
    headerClass: 'ag-right-aligned-header',
    valueGetter: (p) =>
      p.data && p.data.productId != null
        ? lineAmountText(p.data.unitPrice ?? '0', p.data.qty ?? '0')
        : '0.00',
    cellRenderer: renderBoldMoney,
  },
  {
    colId: 'actions',
    headerName: '',
    width: 40,
    resizable: false,
    cellRenderer: renderDeleteButton(props.removeLine),
  },
];
</script>

<template>
  <data-table
    row-key="key"
    size="small"
    :grid-options="{ domLayout: 'autoHeight' }"
    :columns="columns"
    :row-data="lines"
  />
</template>
