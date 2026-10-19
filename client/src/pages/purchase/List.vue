<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';
import {
  NButton,
  NCheckbox,
  NDatePicker,
  NDropdown,
  NTag,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  PURCHASE_STATUS_NAMES,
  type PurchaseDto,
  type PurchaseStatus,
} from '@butler/api-contracts';
import { purchaseApi } from '@/api/purchase';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { dialog, toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import PurchaseDetailDrawer from './DetailDrawer.vue';

defineOptions({ name: 'PurchaseList' });

const STATUS_COLOR: Record<PurchaseStatus, 'success' | 'default'> = {
  completed: 'success',
  cancelled: 'default',
};
function statusOf(row: ProRow): { type: 'success' | 'default'; text: string } {
  const v = (row as Omit<PurchaseDto, 'items'>).status;
  return { type: v != null ? STATUS_COLOR[v] : 'default', text: v != null ? PURCHASE_STATUS_NAMES[v] : '' };
}

/** 采购进货（2026-10-13 最小回归）：进货单列表（开单即入库，两态）——轻筛选即改即查
 *  （盘点列表同款：关键词 + 日期窗 + 隐藏作废，低频不配草稿模式）；详情走抽屉（低频
 *  不配整页）；开单/编辑跳 Form（tabKey 归一） */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('purchase.manage');

const keywordsDraft = ref('');
const keywords = ref('');
const dateRange = ref<[string, string] | null>(null);
const hideCancelled = ref(true);
const advOpen = ref(false);
const { page, pageSize, setPage } = usePagination();

function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}
function onDateRange(v: [string, string] | null) {
  dateRange.value = v;
  setPage(1);
}
function onHideCancelled(v: boolean) {
  hideCancelled.value = v;
  setPage(1);
}

// 注意：@tanstack/vue-query v5 的 useQuery 返回「普通对象 + 自定义 ref」——模板/绑定里
// 嵌套取 `listQuery.data` 不会自动解包（拿到 ref 壳），必须解构成顶层 ref 再用（坑 ㊺ 家族）
const { data: purchaseData, isFetching: listFetching, refetch: refetchList } = useQuery({
  queryKey: ['purchase', 'list', { page, pageSize, keywords, dateRange, hideCancelled }],
  queryFn: () =>
    purchaseApi.purchaseList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keywords.value || undefined,
      dateFrom: dateRange.value?.[0],
      dateTo: dateRange.value?.[1],
      hideCancelled: hideCancelled.value,
    }),
  placeholderData: (prev) => prev,
});

// ---------------- 作废（管理员） ----------------

const cancelMutate = useMutation({
  mutationFn: (input: { id: number; cancelReason: string | null }) =>
    purchaseApi.purchaseCancel(input),
  onSuccess: () => {
    toastSuccess('已作废');
    drawerId.value = null;
    void queryClient.invalidateQueries({ queryKey: ['purchase'] });
  },
});

function onCancel(row: PurchaseDto) {
  dialog.warning({
    title: '作废进货单',
    content: `确认作废进货单 ${row.orderNo}？库存将整单回滚（${money(row.totalAmount)}）。`,
    positiveText: '作废',
    negativeText: '取消',
    onPositiveClick: () => cancelMutate.mutateAsync({ id: row.id, cancelReason: null }),
  });
}

// ---------------- 详情抽屉 ----------------

const drawerId = ref<number | null>(null);
const drawerShow = computed({
  get: () => drawerId.value != null,
  set: (v: boolean) => {
    if (!v) drawerId.value = null;
  },
});
const { data: detailData } = useQuery({
  queryKey: ['purchase', 'detail', drawerId],
  queryFn: () => purchaseApi.purchaseDetail({ id: drawerId.value! }),
  enabled: computed(() => drawerId.value != null),
});

function openDetail(row: PurchaseDto) {
  drawerId.value = row.id;
}

// ---------------- 列表列 ----------------

const listColumns = computed<ProColumn[]>(() => [
  { key: 'orderNo', title: '进货单号', width: 160, slot: 'orderNo' },
  { key: 'supplierName', title: '供应商', width: 140, format: (row) => String(row.supplierName ?? '—') },
  { key: 'totalAmount', title: '进货金额', width: 110, align: 'right', format: (row) => money(String(row.totalAmount)) },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'purchaseDate', title: '进货日期', width: 110 },
  { key: 'creatorName', title: '制单人', width: 90 },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'actions', title: '操作', width: 150, align: 'center', fixed: 'right', slot: 'actions' },
]);

const moreOptionsOf = (row: PurchaseDto) =>
  row.status === 'completed' && canManage
    ? [{ label: '作废', key: 'void' }]
    : [];

function onMoreSelect(row: PurchaseDto, key: string | number) {
  if (key === 'void') onCancel(row);
}
</script>

<template>
  <list-shell>
    <template #filter>
      <search-bar
        v-model:value="keywordsDraft"
        v-model:open="advOpen"
        filterable
        placeholder="进货单号 / 供应商"
        search-width="300px"
        @search="applySearch"
      >
        <template #append>
          <n-checkbox
            :checked="hideCancelled"
            class="ml-2"
            @update:checked="onHideCancelled"
          >
            隐藏作废单据
          </n-checkbox>
        </template>
      </search-bar>
      <search-bar-filters :open="advOpen">
        <field-row
          label="进货日期"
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
        </field-row>
        <field-row
          label="单号/供应商"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <search-input
            v-model:value="keywordsDraft"
            placeholder="与顶部搜索一致，回车查询"
            style="width: 300px"
            @keyup.enter="applySearch"
            @search="applySearch"
          />
        </field-row>
      </search-bar-filters>
    </template>
    <template #toolbar>
      <n-button
        v-if="canManage"
        type="primary"
        @click="router.push('/purchase/create')"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增进货单
      </n-button>
    </template>
    <template #toolbar-right>
      <n-button @click="() => refetchList()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="purchase.list"
      caption="进货单列表"
      remote
      :columns="listColumns"
      :data="purchaseData?.list ?? []"
      :loading="listFetching"
      :pagination="{ mode: 'remote', total: purchaseData?.total ?? 0 }"
      :summary="[
        { label: '单数', value: String(purchaseData?.total ?? 0) },
        { label: '进货金额', value: purchaseData?.totals?.find((t) => t.label === '进货金额')?.value ?? '0.00' },
      ]"
      summary-label="合计"
    >
      <template #orderNo="{ row }">
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click="openDetail(row as PurchaseDto)"
        >
          {{ (row as PurchaseDto).orderNo }}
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
        <span class="inline-flex items-center gap-2">
          <n-button
            text
            type="primary"
            size="small"
            @click="openDetail(row as PurchaseDto)"
          >
            查看
          </n-button>
          <n-button
            v-if="(row as PurchaseDto).canEdit"
            text
            type="primary"
            size="small"
            @click="router.push({ path: '/purchase/create', query: { edit: String((row as PurchaseDto).id) } })"
          >
            修改
          </n-button>
          <n-dropdown
            v-if="moreOptionsOf(row as PurchaseDto).length"
            trigger="click"
            :options="moreOptionsOf(row as PurchaseDto)"
            @select="(key: string | number) => onMoreSelect(row as PurchaseDto, key)"
          >
            <n-button
              text
              size="small"
            >
              更多
            </n-button>
          </n-dropdown>
        </span>
      </template>
    </pro-table>

    <purchase-detail-drawer
      v-model:show="drawerShow"
      :detail="detailData"
      :can-manage="canManage"
      @cancel="onCancel"
    />
  </list-shell>
</template>
