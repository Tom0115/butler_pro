<script setup lang="ts">
defineOptions({ name: 'StockRecordDrawer' });
import { NButton, NDrawer, NDrawerContent } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { type InventoryRecordDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import { usePagination } from '@/composables/use-pagination';
import { recordLinkOf } from './record-link';

/** 商品流水抽屉（3.3，2026-10-12 定稿）：实时库存操作列下钻单商品出入库流水——
 *  库存行的核心追问「这个数怎么来的」就地回答，免跨页查；流水列表页保留全局审计
 *  视角（跨商品查一类动作），两视角并存。只读查看走抽屉形态（需求通用规范）。
 *  单号链接跳对应单据详情整页（新页签，抽屉保持开合不动）。 */
const router = useRouter();
const props = defineProps<{
  show: boolean;
  product: { id: string; name: string; code: string | null; spec: string | null } | null;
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

// 商品上下文内省去商品三列（标题即商品），列序 = 时间序追溯动线：单据/客户对齐
// 智慧记商品流水（无单据的动作——期初/调整——单据/客户列显 —）；单号链接跳对应单据详情
const columns: ProColumn[] = [
  { key: 'createdAt', title: '时间', width: 150 },
  { key: 'orderNo', title: '单据', width: 140, slot: 'orderNo' },
  { key: 'bizTypeName', title: '类型', width: 90, align: 'center' },
  { key: 'customerName', title: '客户', width: 100, format: (row) => String((row as InventoryRecordDto).customerName ?? '—') },
  { key: 'changeQty', title: '变动数量', width: 90, align: 'right', slot: 'changeQty' },
  { key: 'afterQty', title: '结存', width: 90, align: 'right' },
  { key: 'remark', title: '说明', minWidth: 130, format: (row) => String(row.remark ?? '') },
  { key: 'operatorName', title: '操作人', width: 90, format: (row) => String(row.operatorName ?? '') },
];
</script>

<template>
  <n-drawer
    :show="show"
    :width="860"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content :title="product ? `${product.name} 的出入库流水` : '出入库流水'">
      <!-- 商品身份区：名称在标题位（一等公民），规格独立行正常色平权，编码才弱色 -->
      <div
        v-if="product"
        class="mb-3 shrink-0"
      >
        <div class="text-sm text-body">
          规格：{{ product.spec ?? '—' }}
        </div>
        <div class="mt-0.5 text-xs text-faint tabular-nums">
          编码：{{ product.code || '—' }}
        </div>
      </div>
      <pro-table
        v-model:page="page"
        v-model:page-size="pageSize"
        class="min-h-0 flex-1"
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
        <template #orderNo="{ row }">
          <!-- 单号链接跳对应单据详情（新页签，抽屉保持）；无单据纯文本 — -->
          <n-button
            v-if="recordLinkOf(row as InventoryRecordDto)"
            text
            type="primary"
            size="small"
            style="padding-left: 0"
            @click="router.push(recordLinkOf(row as InventoryRecordDto)!)"
          >
            {{ (row as InventoryRecordDto).orderNo }}
          </n-button>
          <span
            v-else
            class="text-faint"
          >—</span>
        </template>
      </pro-table>
    </n-drawer-content>
  </n-drawer>
</template>

<style scoped>
/* 表格高度自适应抽屉（商品列表同款高度链）：body 弹性列，pt-root（自带 height 100%
   + flex col）flex-1 填满，pt-wrap 行区内滚、表头/汇总条固定——抽屉 body 不再整体滚动 */
:deep(.n-drawer-body-content-wrapper) {
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

:deep(.n-drawer-body) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
