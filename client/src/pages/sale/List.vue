<script setup lang="ts">
import FieldRow from '@/components/ui/field-row/FieldRow.vue';

defineOptions({ name: 'SaleList' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchBarFilters from '@/components/ui/SearchBarFilters.vue';
import { NButton, NCheckbox, NSelect, NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { PAGE_SIZE_MAX } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import RowActions from '@/components/ui/RowActions.vue';
import DateRangeFilter from '@/components/ui/DateRangeFilter.vue';
import { usePagination } from '@/composables/use-pagination';
import { DATE_SHORTCUT_OPTIONS } from '@/composables/use-date-shortcuts';
import { toastSuccess, toastWarning } from '@/api/toast';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import { useListExport, exportRowsToXlsx } from '@/composables/use-list-export';
import { EXPORT_ROW_LIMIT, collectAllPages } from '@/utils/collect-pages';
import OrderItemsPane from './panes/OrderItemsPane.vue';
import { useSaleListFilters } from './list/use-sale-list-filters';
import { useSaleListActions } from './list/use-sale-list-actions';
import {
  exportCellText,
  invoiceViewOf,
  saleListColumns,
  statusViewOf,
} from './list/sale-list-columns';

/** 销售单列表（3.2）：作废仅管理员 */
const router = useRouter();
const route = useRoute();

const { page, pageSize, setPage } = usePagination();

// 筛选态与查询参数（草稿→快照、日期即改即查、隐废即改即查、列表/导出共用参数）
const {
  hideCancelled,
  keyword,
  invoiceFilter,
  invoiceFilterOptions,
  PRINT_FILTER_OPTIONS,
  printedFilter,
  filterCustomerId,
  filterCreatorId,
  creatorOptions,
  advOpen,
  dateRange,
  shortcut,
  onShortcut,
  onDateRange,
  onHideCancelled,
  applied,
  applyFilters,
  clearFilters,
  activeCount,
  draftPending,
  listQueryParams,
} = useSaleListFilters(() => setPage(1));

const listQuery = useQuery({
  queryKey: ['sale', 'list', { page, pageSize, applied }],
  queryFn: () => salesApi.salesList(listQueryParams(page.value, pageSize.value)),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// 开单成功跳回列表时带 ?new=1：消费后强制刷新一次
onMounted(() => {
  if (route.query.new === '1') {
    void router.replace({ query: {} });
    void listQuery.refetch();
  }
});

// 商品明细底窗（2026-10-07 定稿主从联动；2026-10-08 定稿开合与反馈全在列表行上）：
// 行点击 = 选中该单（ProTable activeRowKey 主色浅底高亮）+ 底窗展开；再点同一行 =
// 收起并清高亮；单号链接（整页详情）与操作列已 .stop 防误触
const paneOrder = ref<{ id: number; orderNo: string } | null>(null);
const paneOpen = ref(false);
const activeRowKey = computed(() =>
  paneOpen.value && paneOrder.value ? paneOrder.value.id : null,
);
function onRowClick(row: ProRow) {
  if (paneOpen.value && paneOrder.value?.id === row.id) {
    paneOpen.value = false;
    return;
  }
  paneOrder.value = { id: row.id as number, orderNo: row.orderNo as string };
  paneOpen.value = true;
}

// 数据集换集规则（2026-10-08 定稿）：筛选/翻页/排序/重取后，选中单还在当前页则
// 底窗与高亮原样保持；不在（被滤掉/翻走）则自动收起——选择属于可见数据集
watch(
  () => listData.value?.list,
  (rows) => {
    if (paneOpen.value && rows && !rows.some((r) => r.id === paneOrder.value?.id)) {
      paneOpen.value = false;
    }
  },
);

// ---- 导出 Excel（2026-10-08，REQUIREMENTS 3.6"列表通用导出"首个接入）----
// 当前筛选全量（非当页）分页拉取；列跟表格可见列走（用户显隐调整即时生效，操作列
// 除外）；金额列出数值单元格（会计在 Excel 里可直接加总），其余按列 format 文本化。
// 分页拉全量与脚手架在 2026-10-23 收口到 use-list-export / collect-pages。
const { exporting, tableRef, visibleColumns, runExport } = useListExport();

async function onExport() {
  await runExport(async () => {
    const out = await collectAllPages(
      async (p, ps) => {
        const res = await salesApi.salesList(listQueryParams(p, ps));
        return { rows: res.list, total: res.total, raw: res };
      },
      PAGE_SIZE_MAX,
    );
    if (out.status === 'empty') {
      toastWarning('当前筛选没有可导出的单据');
      return;
    }
    if (out.status === 'over-limit') {
      toastWarning(
        `命中 ${out.total} 单，超出导出上限 ${EXPORT_ROW_LIMIT}——请收窄条件（如按月导出）`,
      );
      return;
    }
    const range = applied.value.dateRange
      ? `${applied.value.dateRange[0]}~${applied.value.dateRange[1]}`
      : '全部';
    await exportRowsToXlsx({
      columns: visibleColumns(),
      rows: out.rows,
      cellText: exportCellText,
      filename: `销售单_${range}.xlsx`,
      sheetName: '销售单',
    });
    toastSuccess(`已导出 ${out.rows.length} 单`);
  });
}

// 行内动作（作废/详情/打印/开票标记）与「内联高频 + 更多下拉」的列组合成
const { openDetail, moreOptionsOf, onMoreSelect, rowActionsOf } = useSaleListActions();

const columns = saleListColumns;
</script>

<template>
  <list-shell>
    <template #filter>
      <!-- 检索区（2026-10-06 三轮定稿：行为归组件、布局归页面）——SearchBar 拥有
           搜索 + 筛选开关行为（v-model:open 页面持有）；日期字段行独立左侧；
           展开区（开票筛选，低频收纳）由本页渲染在筛选容器层 = 全宽 + 文档流推挤
           表格，不困在 SearchBar 盒宽里也不走定位 -->
      <div class="flex flex-wrap justify-between gap-3">
        <date-range-filter
          :value="dateRange"
          label="单据日期"
          label-width="72px"
          @update:value="onDateRange"
        >
          <n-select
            :value="shortcut"
            :options="DATE_SHORTCUT_OPTIONS"
            placeholder="自定义区间"
            style="width: 110px"
            @update:value="onShortcut"
          />
          <n-checkbox
            :checked="hideCancelled"
            class="ml-2"
            @update:checked="onHideCancelled"
          >
            隐藏作废单据
          </n-checkbox>
        </date-range-filter>
        <search-bar
          v-model:value="keyword"
          v-model:open="advOpen"
          filterable
          :pending="draftPending"
          placeholder="单号/客户/商品/编码/发票号"
          :active-count="activeCount"
          @search="applyFilters"
        />
      </div>
      <search-bar-filters
        :open="advOpen"
        layout="col"
      >
        <div class="flex flex-wrap items-center gap-x-8 gap-y-2.5">
          <field-row
            label="客户"
            label-width="72px"
            label-align="right"
          >
            <customer-select
              v-model:value="filterCustomerId"
              all-option
              include-disabled
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="业务员"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="filterCreatorId"
              :options="creatorOptions"
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="开票"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="invoiceFilter"
              :options="invoiceFilterOptions"
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="打印"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="printedFilter"
              :options="PRINT_FILTER_OPTIONS"
              class="w-[160px]!"
            />
          </field-row>
          <!-- 操作落点（2026-10-07 用户定稿）：与条件同住一个 wrap 行——放得下就落在
               条件行末尾（ml-auto 右锚），放不下自动另起一行仍右对齐；表单 footer
               范式不变：清空在前、查询 primary 收尾最右 -->
          <div class="ml-auto flex items-center gap-2">
            <n-button @click="clearFilters">
              清空
            </n-button>
            <n-button
              type="primary"
              :loading="isFetching"
              @click="applyFilters"
            >
              查询
            </n-button>
          </div>
        </div>
      </search-bar-filters>
    </template>
    <template #toolbar>
      <n-button
        type="primary"
        @click="router.push('/sale/pos')"
      >
        去开单
      </n-button>
    </template>
    <template #toolbar-right>
      <!-- 导出 Excel：当前筛选全量、列跟表格可见列（3.6 列表通用导出，2026-10-08） -->
      <n-button
        :loading="exporting"
        title="导出 Excel（当前筛选全部单据）"
        @click="onExport"
      >
        <template #icon>
          <ui-icon name="upload" />
        </template>
        导出
      </n-button>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon name="refresh" />
        </template>
      </n-button>
    </template>
    <pro-table
      ref="tableRef"
      v-model:page="page"
      v-model:page-size="pageSize"
      class="min-h-0 flex-1"
      row-key="id"
      persistence-key="sale.list"
      caption="销售单列表"
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
      :summary="listData?.totals ?? []"
      summary-label="合计"
      :active-row-key="activeRowKey"
      @row-click="onRowClick"
    >
      <template #orderNo="{ row }">
        <!-- .stop：单号链接是整页详情入口，不让行点击速览抽屉叠开 -->
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click.stop="openDetail(row.id)"
        >
          {{ row.orderNo }}
        </n-button>
      </template>
      <template #invoiceStatus="{ row }">
        <!-- 开票标记两态 tag（2026-10-08 标记终版）：未开票=灰 / 已开票=绿 -->
        <n-tag
          v-if="invoiceViewOf(row).kind === 'none'"
          size="small"
          :bordered="false"
        >
          未开票
        </n-tag>
        <n-tag
          v-else
          type="success"
          size="small"
          :bordered="false"
        >
          已开票
        </n-tag>
      </template>
      <template #printed="{ row }">
        <!-- 打印两态 tag：已打印=绿 / 未打印=灰（中性事实，非待办不加橙） -->
        <n-tag
          v-if="row.printed"
          type="success"
          size="small"
          :bordered="false"
        >
          已打印
        </n-tag>
        <n-tag
          v-else
          size="small"
          :bordered="false"
        >
          未打印
        </n-tag>
      </template>
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="statusViewOf(row).type"
        >
          {{ statusViewOf(row).text }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <!-- .stop：操作列按钮不触发行点击主从。已出库 = 查看/修改/打印 + 更多（开票/作废）；
             作废行 = 查看/复制开单（错单作废重开场景——真实动作平铺不藏菜单；详情页
             复制开单同口径放行作废单） -->
        <row-actions
          :actions="rowActionsOf(row)"
          :more="moreOptionsOf(row)"
          @more-select="(key: string | number) => onMoreSelect(row, key)"
        />
      </template>
    </pro-table>

    <!-- 商品明细底窗：主从联动（行点击选中单，底窗显其明细；可拖高可收起） -->
    <order-items-pane
      :order="paneOrder"
      :open="paneOpen"
      @close="paneOpen = false"
    />
  </list-shell>
</template>
