<script setup lang="ts">
defineOptions({ name: 'InventoryWarning' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NRadioButton, NRadioGroup } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { StockWarningDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
/** 库存预警（3.4）：低于下限红（该进货）/ 高于上限黄（积压） */
const type = ref<'low' | 'high' | undefined>();

const { data: listData, isFetching, refetch } = useQuery({
  queryKey: ['inventory', 'warning', type],
  queryFn: () => inventoryApi.warningList({ type: type.value }),
});

const columns: DataTableColumn<StockWarningDto>[] = [
  { field: 'productCode', headerName: '商品编码', width: 90 },
  { field: 'productName', headerName: '商品名称', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'spec', headerName: '规格', width: 100, valueFormatter: (p) => p.value ?? '—' },
  {
    field: 'qty',
    headerName: '当前库存',
    width: 90,
    cellRenderer: cellRendererFn<StockWarningDto, number>((p) =>
      h('span', { style: { color: '#cf1322', fontWeight: 600 } }, String(p.value)),
    ),
  },
  { field: 'minStock', headerName: '下限', width: 80 },
  { field: 'maxStock', headerName: '上限', width: 80, valueFormatter: (p) => p.value ?? '—' },
  {
    field: 'warningType',
    headerName: '预警',
    width: 150,
    cellRenderer: cellRendererFn<StockWarningDto, StockWarningDto['warningType']>((p) =>
      h(
        'span',
        { style: { color: p.value === 'low' ? '#ff4d4f' : '#faad14' } },
        p.value === 'low' ? '低于下限，该进货' : '高于上限，积压',
      ),
    ),
  },
];

function onTypeChange(v: string) {
  type.value = v === 'all' ? undefined : (v as 'low' | 'high');
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      库存预警
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; align-items: center">
      <n-radio-group
        :value="type ?? 'all'"
        @update:value="onTypeChange"
      >
        <n-radio-button
          value="all"
          label="全部"
        />
        <n-radio-button
          value="low"
          label="低于下限"
        />
        <n-radio-button
          value="high"
          label="高于上限"
        />
      </n-radio-group>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </div>
    <data-table
      row-key="productId"
      persistence-key="inventory.warning"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      empty-text="暂无预警商品"
    />
    <span style="color: rgba(0, 0, 0, 0.45); padding-top: 8px">
      设了库存下限/上限的商品在此预警（商品管理中设值）；金额口径：库存金额 = 库存 × 当前均价（M6 报表）。
    </span>
  </list-shell>
</template>
