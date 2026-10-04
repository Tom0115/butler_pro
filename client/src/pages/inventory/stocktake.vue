<script setup lang="ts">
defineOptions({ name: 'InventoryStocktake' });
import ListShell from '@/components/shells/ListShell.vue';
import {
  NButton,
  NDrawer,
  NDrawerContent,
  NTag,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  STOCKTAKE_STATUS_NAMES,
  type StocktakeDto,
  type StocktakeStatus,
} from '@butler/api-contracts';
import { stocktakeApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import StocktakeCreateModal from './StocktakeCreateModal.vue';
import StocktakeItemsTable from './StocktakeItemsTable.vue';

const STATUS_COLOR: Record<StocktakeStatus, 'warning' | 'success' | 'default'> = {
  draft: 'warning',
  confirmed: 'success',
  cancelled: 'default',
};

// 状态 slot 取值（颜色映射沿用旧口径）
function statusOf(row: ProRow): { type: 'warning' | 'success' | 'default'; text: string } {
  const v = (row as Omit<StocktakeDto, 'items'>).status;
  return { type: v != null ? STATUS_COLOR[v] : 'default', text: v != null ? STOCKTAKE_STATUS_NAMES[v] : '' };
}

/** 库存盘点（3.4/A8）：生成快照 → 录实盘 → 确认调库存（确认=管理员） */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canStocktake = has('inventory.stocktake');
const canAdjust = has('inventory.adjust');

const detailId = ref<number | null>(null);
const createOpen = ref(false);
// 盘点明细行状态归 StocktakeItemsTable（EntryTable 契约）；保存经方法协议取录入、保存成功后重灌
const itemsTableRef = ref<{
  editedItems: () => Array<{ itemId: number; actualQty: string }>;
  syncFromDetail: () => void;
} | null>(null);
const { page, pageSize } = usePagination();

const listQuery = useQuery({
  queryKey: ['inventory', 'stocktake', 'list', { page, pageSize }],
  queryFn: () => stocktakeApi.stocktakeList({ page: page.value, pageSize: pageSize.value }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

const detailQuery = useQuery({
  queryKey: ['inventory', 'stocktake', 'detail', detailId],
  queryFn: () => stocktakeApi.stocktakeDetail({ id: detailId.value! }),
  enabled: computed(() => detailId.value != null),
});
const { data: detailData } = detailQuery;

const invalidate = () => {
  void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  void queryClient.invalidateQueries({ queryKey: ['product'] });
};

const { mutate: saveMutate } = useMutation({
  mutationFn: (args: { id: number; items: Array<{ itemId: number; actualQty: string }> }) =>
    stocktakeApi.stocktakeSaveActual(args),
  onSuccess: () => {
    toastSuccess('实盘已保存');
    invalidate();
    // 明细重灌等 detail 刷新到位（服务端 canonical 展示 + 脏标记清零）
    void queryClient
      .invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', detailId] })
      .then(() => itemsTableRef.value?.syncFromDetail());
  },
});

const { mutate: confirmMutate } = useMutation({
  mutationFn: (id: number) => stocktakeApi.stocktakeConfirm({ id }),
  onSuccess: () => {
    toastSuccess('盘点已确认（库存已按差异调整）');
    invalidate();
    void queryClient.invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', detailId] });
  },
});

const { mutate: cancelMutate } = useMutation({
  mutationFn: (id: number) => stocktakeApi.stocktakeCancel({ id }),
  onSuccess: () => {
    toastSuccess('已作废');
    invalidate();
  },
});

function openDetail(id: number) {
  detailId.value = id;
}

function saveActual() {
  if (!detailData.value) return;
  const items = itemsTableRef.value?.editedItems() ?? [];
  if (items.length === 0) {
    toastWarning('请先录入实盘数量');
    return;
  }
  saveMutate({ id: detailData.value.id, items });
}

function confirmStocktake() {
  if (!detailData.value) return;
  dialog.warning({
    title: '确认盘点',
    content: '确认后按最新账面重算差异并调整库存（不可逆），继续？',
    positiveText: '确认盘点',
    onPositiveClick: () => confirmMutate(detailData.value!.id),
  });
}

const listColumns = computed<ProColumn[]>(() => [
  { key: 'stocktakeNo', title: '盘点单号', width: 160 },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'itemCount', title: '商品行数', width: 90, align: 'right' },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'operatorName', title: '经办人', width: 90 },
  { key: 'createdAt', title: '创建时间', width: 160 },
  { key: 'actions', title: '操作', width: 130, align: 'center', fixed: 'right', slot: 'actions' },
]);

const drawerOpen = computed({
  get: () => detailId.value != null,
  set: (v: boolean) => {
    if (!v) detailId.value = null;
  },
});
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      库存盘点
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; align-items: center">
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
      <n-button
        v-if="canStocktake"
        type="primary"
        @click="createOpen = true"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新建盘点单
      </n-button>
    </div>

    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="inventory.stocktake"
      caption="盘点单列表"
      remote
      :columns="listColumns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="statusOf(row).type"
        >
          {{ statusOf(row).text }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex gap-[8px]">
          <n-button
            text
            type="primary"
            size="small"
            @click="openDetail(row.id)"
          >
            打开
          </n-button>
          <n-button
            v-if="row.status !== 'cancelled'"
            text
            type="primary"
            size="small"
            @click="router.push(`/inventory/stocktake/print/${row.id}`)"
          >
            打印
          </n-button>
        </span>
      </template>
    </pro-table>

    <stocktake-create-modal
      :open="createOpen"
      @close="createOpen = false"
    />

    <n-drawer
      v-model:show="drawerOpen"
      :width="760"
    >
      <n-drawer-content :title="detailData ? `盘点单 ${detailData.stocktakeNo}` : '盘点单'">
        <template v-if="detailData">
          <div
            v-if="detailData.canConfirm && canAdjust"
            style="display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 12px"
          >
            <n-button @click="() => cancelMutate(detailData!.id)">
              作废
            </n-button>
            <n-button @click="saveActual">
              保存实盘
            </n-button>
            <n-button
              type="primary"
              @click="confirmStocktake"
            >
              确认盘点
            </n-button>
          </div>
          <div style="margin-bottom: 12px; display: flex; gap: 12px; flex-wrap: wrap; align-items: center">
            <n-tag :type="STATUS_COLOR[detailData.status]">
              {{ STOCKTAKE_STATUS_NAMES[detailData.status] }}
            </n-tag>
            <span style="color: rgba(0, 0, 0, 0.45)">经办：{{ detailData.operatorName }}</span>
            <span
              v-if="detailData.confirmedByName"
              style="color: rgba(0, 0, 0, 0.45)"
            >
              确认人：{{ detailData.confirmedByName }}（{{ detailData.confirmedAt }}）
            </span>
          </div>
          <stocktake-items-table
            ref="itemsTableRef"
            :detail="detailData"
            :can-edit="detailData.canSave && canStocktake"
          />
        </template>
      </n-drawer-content>
    </n-drawer>
  </list-shell>
</template>
