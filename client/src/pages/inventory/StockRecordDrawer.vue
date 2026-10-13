<script setup lang="ts">
defineOptions({ name: 'StockRecordDrawer' });
import { NDrawer, NDrawerContent } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { type InventoryRecordDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import { usePagination } from '@/composables/use-pagination';

/** 商品流水抽屉（3.4，2026-10-12 定稿）：实时库存操作列下钻单商品出入库流水——
 *  库存行的核心追问「这个数怎么来的」就地回答，免跨页查；流水列表页保留全局审计
 *  视角（跨商品查一类动作），两视角并存。只读查看走抽屉形态（需求通用规范）。 */
const props = defineProps<{
  show: boolean;
  product: { id: number; name: string; code: string | null; spec: string | null } | null;
}>();
const emit = defineEmits<{ close: [] }>();

const { page, pageSize, setPage } = usePagination();

// 换商品回第 1 页（连查多个商品时每次都从头看）
watch(
  () => props.product?.id,
  () => setPage(1),
);

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'records', { productId: computed(() => props.product?.id), page, pageSize }],
  queryFn: () =>
    inventoryApi.recordList({
      page: page.value,
      pageSize: pageSize.value,
      productId: props.product!.id,
    }),
  enabled: computed(() => props.show && props.product != null),
});

// 变动数量染色与流水页同口径（入库绿 + / 出库红 −；wire 字符串先转数再比较）
function changeQtyView(row: ProRow): { cls: string; text: string } {
  const v = (row as InventoryRecordDto).changeQty;
  if (v == null) return { cls: '', text: '—' };
  return Number(v) > 0
    ? { cls: 'font-semibold text-success', text: `+${v}` }
    : { cls: 'font-semibold text-error', text: String(v) };
}

// 商品上下文内省去商品三列（标题即商品），列序 = 时间序追溯动线
const columns: ProColumn[] = [
  { key: 'createdAt', title: '时间', width: 150 },
  { key: 'bizTypeName', title: '类型', width: 90, align: 'center' },
  { key: 'changeQty', title: '变动数量', width: 90, align: 'right', slot: 'changeQty' },
  { key: 'afterQty', title: '结存', width: 90, align: 'right' },
  { key: 'remark', title: '说明', minWidth: 130, format: (row) => String(row.remark ?? '') },
  { key: 'operatorName', title: '操作人', width: 90, format: (row) => String(row.operatorName ?? '') },
];
</script>

<template>
  <n-drawer
    :show="show"
    :width="680"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content :title="product ? `${product.name} 的出入库流水` : '出入库流水'">
      <div
        v-if="product"
        class="mb-3 text-sm text-weak tabular-nums"
      >{{ product.code || '—' }}<span v-if="product.spec"> · {{ product.spec }}</span></div>
      <pro-table
        v-model:page="page"
        v-model:page-size="pageSize"
        row-key="id"
        caption="出入库流水"
        remote
        :columns="columns"
        :data="listData?.list ?? []"
        :loading="isFetching"
        :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
      >
        <template #changeQty="{ row }">
          <span :class="changeQtyView(row).cls">{{ changeQtyView(row).text }}</span>
        </template>
      </pro-table>
    </n-drawer-content>
  </n-drawer>
</template>
