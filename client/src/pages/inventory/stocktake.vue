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
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import StocktakeCreateModal from './StocktakeCreateModal.vue';
import StocktakeItemsTable from './StocktakeItemsTable.vue';

const STATUS_COLOR: Record<StocktakeStatus, 'warning' | 'success' | 'default'> = {
  draft: 'warning',
  confirmed: 'success',
  cancelled: 'default',
};

/** 库存盘点（3.4/A8）：生成快照 → 录实盘 → 确认调库存（确认=管理员） */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canStocktake = has('inventory.stocktake');
const canAdjust = has('inventory.adjust');

const detailId = ref<number | null>(null);
const createOpen = ref(false);
const editRows = reactive<Record<number, string>>({});
const { page, pageSize, pagination } = usePagination();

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
    void queryClient.invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', detailId] });
  },
});

const { mutate: confirmMutate } = useMutation({
  mutationFn: (id: number) => stocktakeApi.stocktakeConfirm({ id }),
  onSuccess: ({ diffAmount }) => {
    toastSuccess(`盘点已确认，盈亏金额 ${money(diffAmount)}（库存已调整）`);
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

function onEditItem(itemId: number, qty: string) {
  editRows[itemId] = qty; // 原地写入：不替换对象，避免列定义重建打断输入焦点
}

function openDetail(id: number) {
  detailId.value = id;
  Object.keys(editRows).forEach((k) => delete editRows[Number(k)]);
}

function saveActual() {
  if (!detailData.value) return;
  const items = Object.entries(editRows).map(([itemId, actualQty]) => ({
    itemId: Number(itemId),
    actualQty,
  }));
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

/** 列表行 = 完整 DTO 去掉 items（仅详情返回） */
type StocktakeListRow = Omit<StocktakeDto, 'items'>;

const listColumns = computed<DataTableColumn<StocktakeListRow>[]>(() => [
  { field: 'stocktakeNo', headerName: '盘点单号', width: 160 },
  {
    field: 'status',
    headerName: '状态',
    width: 90,
    cellRenderer: cellRendererFn<StocktakeListRow, StocktakeStatus>((p) =>
      h(
        NTag,
        { type: p.value != null ? STATUS_COLOR[p.value] : 'default' },
        () => (p.value != null ? STOCKTAKE_STATUS_NAMES[p.value] : ''),
      ),
    ),
  },
  { field: 'itemCount', headerName: '商品行数', width: 90 },
  {
    field: 'diffAmount',
    headerName: '盈亏金额',
    width: 120,
    valueFormatter: (p) => (p.value == null ? '—' : money(p.value)),
  },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'operatorName', headerName: '经办人', width: 90 },
  { field: 'createdAt', headerName: '创建时间', width: 160 },
  {
    colId: 'actions',
    headerName: '操作',
    width: 130,
    pinned: 'right',
    cellRenderer: cellRendererFn<StocktakeListRow, unknown>((p) => {
      const record = p.data;
      if (!record) return null;
      const buttons: ReturnType<typeof h>[] = [
        h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => openDetail(record.id) }, () => '打开'),
      ];
      if (record.status !== 'cancelled') {
        buttons.push(
          h(
            NButton,
            { text: true, type: 'primary', size: 'small', onClick: () => router.push(`/inventory/stocktake/print/${record.id}`) },
            () => '打印',
          ),
        );
      }
      return h('span', { style: { display: 'inline-flex', gap: '4px' } }, buttons);
    }),
  },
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

    <data-table
      row-key="id"
      persistence-key="inventory.stocktake"
      :columns="listColumns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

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
            <strong v-if="detailData.diffAmount != null">
              盈亏金额：{{ money(detailData.diffAmount) }}
            </strong>
          </div>
          <stocktake-items-table
            :detail="detailData"
            :can-edit="detailData.canSave && canStocktake"
            :edit-rows="editRows"
            @edit="onEditItem"
          />
        </template>
      </n-drawer-content>
    </n-drawer>
  </list-shell>
</template>
