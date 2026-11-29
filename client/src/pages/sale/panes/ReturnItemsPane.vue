<script setup lang="ts">
import { computed } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { saleReturnApi } from '@/api/sales';
import type { ProRow, ProSummarySegment } from '@/components/ui/pro-table';
import { money } from '@/utils/format';
import { sumText, moneyText } from '@/utils/money';
import { returnItemColumns } from './return-item-columns';
import DocItemsPane from './DocItemsPane.vue';

defineOptions({ name: 'ReturnItemsPane' });

// 退货单列表·明细底窗（2026-10-10 对齐销售列表主从联动）：壳与高度机构走 DocItemsPane
// 共用单源，本文件只负责"取哪张单、算什么合计、哪些槽位降档"。
const props = defineProps<{ order: { id: string } | null; open: boolean; keyword: string | null }>();
const emit = defineEmits<{ close: [] }>();

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['sale', 'return', 'detail', props.order?.id, props.keyword]),
  queryFn: () => saleReturnApi.saleReturnDetail({ id: props.order!.id, keyword: props.keyword ?? undefined }),
  enabled: computed(() => props.order != null && props.open),
  staleTime: 60_000,
  placeholderData: keepPreviousData,
});

const columns = returnItemColumns();

const taxTotal = computed(() => sumText(...(detail.value?.items ?? []).map((i) => i.taxAmount)));
const summary = computed<ProSummarySegment[]>(() => {
  // 2026-10-22：数量合计改 sumText（Decimal），原来浮点累加会把尾差带进"数量"栏
  const qtyTotal = sumText(...(detail.value?.items ?? []).map((it) => it.qty));
  const amountTotal = sumText(...(detail.value?.items ?? []).map((i) => i.lineAmount));
  return [
    { label: '数量', value: moneyText(qtyTotal) },
    { label: '金额', value: money(amountTotal) },
    { label: '税额', value: money(taxTotal.value) },
  ];
});

// 传给壳的行数据用 ProRow 视图类型（ProTable 契约），业务类型仍留在本页
const rows = computed<ProRow[] | undefined>(() => detail.value?.items as ProRow[] | undefined);

// 槽位行回到业务字段：壳按 ProRow 透传，这里一次性收窄（模板里不再散写断言）
interface PaneRow {
  taxRate?: number;
  taxAmount?: string;
  searchMatched?: boolean;
}
const asRow = (row: ProRow) => row as PaneRow;

// 搜索命中行高亮：详情带 keyword 时服务端逐行标记（2026-11-29 命中行定位）
const rowClass = (row: ProRow) => (asRow(row).searchMatched ? 'is-search-hit' : undefined);
</script>

<template>
  <doc-items-pane
    :order-id="order?.id ?? null"
    :open="open"
    caption="退货明细"
    pane-class="return-items-pane"
    :columns="columns"
    :data="rows"
    :loading="isFetching"
    :summary="summary"
    :initial-loading="isFetching && !detail"
    :measure-key="detail"
    :row-class="rowClass"
    @close="emit('close')"
  >
    <template #taxRate="{ row }">
      <span
        class="tabular-nums"
        :class="{ 'text-weak': asRow(row).taxRate === 0 }"
      >{{ asRow(row).taxRate }}%</span>
    </template>
    <template #taxAmount="{ row }">
      <span
        class="tabular-nums"
        :class="{ 'text-weak': asRow(row).taxRate === 0 }"
      >{{ money(asRow(row).taxAmount) }}</span>
    </template>
  </doc-items-pane>
</template>
