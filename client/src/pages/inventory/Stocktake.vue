<script setup lang="ts">
defineOptions({ name: 'InventoryStocktake' });
import ListShell from '@/components/shells/ListShell.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import {
  NButton,
  NCheckbox,
  NDatePicker,
  NTag,
} from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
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
import StocktakeCreateModal from './StocktakeCreateModal.vue';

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

/** 库存盘点（3.3/A2）：生成快照 → 录实盘 → 确认调库存。明细走整页详情（2026-10-12 由
 *  抽屉改整页）——新建经弹窗选范围，确认生成即跳详情页录实盘（建单直达，免断流） */
const router = useRouter();
const { has } = usePermission();
const canStocktake = has('inventory.stocktake');

const createOpen = ref(false);
const { page, pageSize } = usePagination();

// 轻筛选（2026-10-12）：即改即查（单条件 + 视图开关，不用草稿模式——那是多条件组合的
// 形态）；「隐藏作废单据」对齐销售列表终版范式——checkbox 替代状态下拉，作废单是查错/
// 审计才反选看的噪音，录入中在时间倒序下黄 tag 一眼可见不做冗余筛选
const dateRange = ref<[string, string] | null>(null);
const hideCancelled = ref(true);

function onDateRange(v: [string, string] | null) {
  dateRange.value = v;
  page.value = 1;
}
function onHideCancelled(v: boolean) {
  hideCancelled.value = v;
  page.value = 1;
}

const { data: listData, isFetching, refetch } = useQuery({
  queryKey: ['inventory', 'stocktake', 'list', { page, pageSize, dateRange, hideCancelled }],
  queryFn: () =>
    stocktakeApi.stocktakeList({
      page: page.value,
      pageSize: pageSize.value,
      dateFrom: dateRange.value?.[0],
      dateTo: dateRange.value?.[1],
      hideCancelled: hideCancelled.value,
    }),
  placeholderData: (prev) => prev,
});

// 建单直达：弹窗确认生成 → 直接落详情页录实盘
function onCreated(id: number) {
  createOpen.value = false;
  void router.push(`/inventory/stocktake/${id}`);
}

const listColumns = computed<ProColumn[]>(() => [
  // 列序对齐销售列表惯例（2026-10-12）：标识 → 状态 → 规模 → 时间 → 备注（弹性靠后
  // 吸收宽屏余量，夹中间会把经办人/时间推离操作列）；单号链接跳详情（双入口，销售同款）
  { key: 'stocktakeNo', title: '盘点单号', width: 160, slot: 'stocktakeNo' },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'itemCount', title: '商品行数', width: 90, align: 'right' },
  { key: 'operatorName', title: '经办人', width: 90 },
  { key: 'createdAt', title: '创建时间', width: 160 },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'actions', title: '操作', width: 130, align: 'center', fixed: 'right', slot: 'actions' },
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <field-row
        label="盘点日期"
        label-width="72px"
        label-align="right"
        class="text-muted"
      >
        <n-date-picker
          :formatted-value="dateRange"
          type="daterange"
          clearable
          class="w-[260px]"
          value-format="yyyy-MM-dd"
          @update:formatted-value="onDateRange"
        />
        <n-checkbox
          :checked="hideCancelled"
          class="ml-2"
          @update:checked="onHideCancelled"
        >
          隐藏作废单据
        </n-checkbox>
      </field-row>
    </template>
    <template #toolbar-right>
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
    </template>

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
      <template #stocktakeNo="{ row }">
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click="router.push(`/inventory/stocktake/${row.id}`)"
        >
          {{ row.stocktakeNo }}
        </n-button>
      </template>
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
        <span class="inline-flex gap-2">
          <n-button
            text
            type="primary"
            size="small"
            @click="router.push(`/inventory/stocktake/${row.id}`)"
          >
            查看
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
      @created="onCreated"
      @close="createOpen = false"
    />
  </list-shell>
</template>
