<script setup lang="ts">
defineOptions({ name: 'InventoryWarning' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NRadioButton, NRadioGroup } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { StockWarningDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
/** 库存预警（3.4）：负库存红（待补录入库，2026-10-06）/ 低于下限红（该进货）/ 高于上限黄（积压） */
const type = ref<'negative' | 'low' | 'high' | undefined>();

const { data: listData, isFetching, refetch } = useQuery({
  queryKey: ['inventory', 'warning', type],
  queryFn: () => inventoryApi.warningList({ type: type.value }),
});

// 预警文本 slot 取值（语义色 token：负/低 = error 红、高 = warning 黄）
const WARNING_TEXT: Record<'negative' | 'low' | 'high', { cls: string; text: string }> = {
  negative: { cls: 'text-error', text: '负库存，待补录入库' },
  low: { cls: 'text-error', text: '低于下限，该进货' },
  high: { cls: 'text-warning', text: '高于上限，积压' },
};

function warningTextOf(row: ProRow): { cls: string; text: string } {
  return WARNING_TEXT[(row as StockWarningDto).warningType];
}

const columns: ProColumn[] = [
  { key: 'productCode', title: '商品编码', width: 90 },
  { key: 'productName', title: '商品名称', minWidth: 140 },
  { key: 'spec', title: '规格', width: 100, format: (row) => String(row.spec ?? '') },
  { key: 'qty', title: '当前库存', width: 90, align: 'right', slot: 'qty' },
  { key: 'minStock', title: '下限', width: 80, align: 'right' },
  { key: 'maxStock', title: '上限', width: 80, align: 'right', format: (row) => String(row.maxStock ?? '') },
  { key: 'warningType', title: '预警', width: 150, slot: 'warningType' },
];

function onTypeChange(v: string) {
  type.value = v === 'all' ? undefined : (v as 'negative' | 'low' | 'high');
}
</script>

<template>
  <list-shell
    title="库存预警"
    description="设了库存下限/上限的商品在此预警（商品管理中设值）"
  >
    <template #filter>
      <div class="flex items-center gap-[8px]">
        <n-radio-group
          :value="type ?? 'all'"
          @update:value="onTypeChange"
        >
          <n-radio-button
            value="all"
            label="全部"
          />
          <n-radio-button
            value="negative"
            label="负库存"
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
    </template>
    <pro-table
      row-key="productId"
      persistence-key="inventory.warning"
      caption="库存预警"
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      empty="暂无预警商品"
    >
      <!-- 当前库存：预警清单里的库存数恒红（低于下限或高于上限才出现在此） -->
      <template #qty="{ row }">
        <span class="font-semibold text-error">{{ row.qty }}</span>
      </template>
      <template #warningType="{ row }">
        <span :class="warningTextOf(row).cls">{{ warningTextOf(row).text }}</span>
      </template>
    </pro-table>
  </list-shell>
</template>
