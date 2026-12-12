<script setup lang="ts">
import { computed } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { salesApi } from '@/api/sales';
import type { ProRow, ProSummarySegment } from '@/components/ui/pro-table';
import { money } from '@/utils/format';
import { sumText } from '@/utils/money';
import { qtyText, saleItemColumns } from './item-columns';
import DocItemsPane from './DocItemsPane.vue';

defineOptions({ name: 'OrderItemsPane' });

// 销售单列表·商品明细底窗（主从，2026-10-07 定稿）：壳与高度机构走 DocItemsPane 共用单源，
// 本文件只负责"取哪张单、算什么合计、哪些槽位降档"。
const props = defineProps<{ order: { id: string } | null; open: boolean; keyword: string | null }>();
const emit = defineEmits<{ close: [] }>();

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['sale', 'detail', props.order?.id, props.keyword]),
  queryFn: () => salesApi.salesDetail({ id: props.order!.id, keyword: props.keyword ?? undefined }),
  enabled: computed(() => props.order != null && props.open),
  staleTime: 60_000,
  placeholderData: keepPreviousData,
});

const columns = saleItemColumns();

// 合计与详情页同值口径：数量 Σ行 qty / 金额 = 开票参考净额 / 税额 = 开票参考税额
// 2026-10-22：数量合计改 sumText（Decimal）——原来 `reduce(acc + Number(qty))` 是浮点累加，
// 0.1+0.2 类尾差会带进"数量"栏（与详情页 Detail.vue 的 sumText 口径也不一致）。
const summary = computed<ProSummarySegment[]>(() => {
  const d = detail.value;
  const qtyTotal = sumText(...(d?.items ?? []).map((it) => it.qty));
  return [
    { label: '数量', value: qtyText(qtyTotal) },
    { label: '金额', value: money(d?.invoiceSummary?.netAmount ?? '0.00') },
    { label: '税额', value: money(d?.invoiceSummary?.taxAmount ?? d?.taxTotal ?? '0.00') },
  ];
});

// 传给壳的行数据用 ProRow 视图类型（ProTable 契约），业务类型仍留在本页
const rows = computed<ProRow[] | undefined>(() => detail.value?.items as ProRow[] | undefined);

// 槽位行回到业务字段：壳按 ProRow 透传，这里一次性收窄（模板里不再散写断言）
interface PaneRow {
  discountRate?: number;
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
    caption="商品明细"
    pane-class="sale-items-pane"
    :columns="columns"
    :data="rows"
    :loading="isFetching"
    :summary="summary"
    :initial-loading="isFetching && !detail"
    :measure-key="detail"
    :row-class="rowClass"
    @close="emit('close')"
  >
    <template #discountRate="{ row }">
      <span
        class="tabular-nums"
        :class="{ 'text-weak': asRow(row).discountRate === 100 }"
      >{{ asRow(row).discountRate }}%</span>
    </template>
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
