<script setup lang="ts">
defineOptions({ name: 'InventoryStock' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import StatStrip from '@/components/ui/StatStrip.vue';
import { NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { StockItemDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import StockQuickAdjust from './StockQuickAdjust.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';

/**
 * 实时库存（3.4）：库存是单据的副产品，日常零操作；本页 = 查询 + 行内快捷调整入口——
 * 管理员点「库存数量」格弹出迷你调整条（StockQuickAdjust，inventory.adjust 权限守卫，
 * 店员无入口纯只读）；列：商品编码、商品名称、规格型号（名称/规格独立列，对齐商品列表
 * 2026-10-03 定稿——拼接与弱化均为反模式）、库存数量、库存下限、库存上限、预警状态
 * （负红低红高黄）。
 */

const WARNING_TAG: Record<'negative' | 'low' | 'high', { type: 'error' | 'warning'; text: string }> = {
  negative: { type: 'error', text: '负库存，待补录入库' },
  low: { type: 'error', text: '低于下限，该进货' },
  high: { type: 'warning', text: '高于上限，积压' },
};

// 预警状态 slot 渲染取值（正常 = 无预警灰标）
function warningTagOf(row: ProRow): { type: 'error' | 'warning' | undefined; text: string } {
  const v = row.warningType as StockItemDto['warningType'];
  if (!v) return { type: undefined, text: '正常' };
  return WARNING_TAG[v];
}

const categoryId = ref<number | undefined>();
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage } = usePagination();

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'stock', { page, pageSize, categoryId, keyword: debouncedKeyword }],
  queryFn: () =>
    inventoryApi.stockList({
      page: page.value,
      pageSize: pageSize.value,
      categoryId: categoryId.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});

const columns = computed<ProColumn[]>(() => [
  { key: 'productCode', title: '商品编码', width: 100 },
  // 名称/规格独立列（一等公民，对齐商品列表 product-columns 2026-10-03 定稿：规格 200/110
  // 定宽待遇）；超长省略 + 悬停 title 走表格展示通道
  { key: 'productName', title: '商品名称', width: 160 },
  {
    key: 'spec',
    title: '规格型号',
    width: 200,
    minWidth: 110,
    format: (row) => String((row as StockItemDto).spec ?? ''),
  },
  { key: 'categoryName', title: '分类', width: 110 },
  { key: 'unitName', title: '单位', width: 70, align: 'center', format: (row) => String(row.unitName ?? '') },
  { key: 'qty', title: '库存数量', width: 100, align: 'right', slot: 'qty' },
  { key: 'minStock', title: '库存下限', width: 100, align: 'right', format: (row) => String(row.minStock ?? '') },
  { key: 'maxStock', title: '库存上限', width: 100, align: 'right', format: (row) => String(row.maxStock ?? '') },
  { key: 'warningType', title: '预警状态', width: 150, align: 'center', slot: 'warningType' },
]);

function onCategoryChange(v: number[] | null) {
  categoryId.value = v?.length ? (v[v.length - 1] as number) : undefined;
  setPage(1);
}

// ---- 行内快捷调整（3.4 库存调整唯一入口；台账 = 出入库流水按类型「调整」筛选） ----
const perm = usePermission();
const canAdjust = perm.has('inventory.adjust');
const adjustTarget = ref<{ row: StockItemDto; anchor: HTMLElement } | null>(null);

// 数量格点击：同格再点 = 收起，异格 = 浮条按新锚点重开；触发器 class .qty-adjust-trigger
// 同时是浮条「点外关闭」逻辑的豁免选择器（否则异格切换会先被关一次），改名须两处同步
function toggleAdjust(row: StockItemDto, e: MouseEvent) {
  const anchor = (e.currentTarget as HTMLElement).closest('td');
  if (!anchor) return;
  if (adjustTarget.value?.row.productId === row.productId) {
    adjustTarget.value = null;
    return;
  }
  adjustTarget.value = { row, anchor };
}
</script>

<template>
  <list-shell>
    <template #stat>
      <stat-strip :items="[{ label: '库存总数量', value: listData?.totals?.totalQty ?? '0.00' }]" />
    </template>
    <template #filter>
      <!-- SearchBar（原 FilterBar 更名）不承载页面控件：分类筛选组件外独立左侧自布局 -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <category-cascader
          placeholder="按分类筛选"
          :value="categoryId != null ? [categoryId] : null"
          style="width: 220px"
          @update:value="onCategoryChange"
        />
        <search-bar
          v-model:value="keyword"
          placeholder="商品名称 / 编码"
          @update:value="() => setPage(1)"
        />
      </div>
    </template>
    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="productId"
      persistence-key="inventory.stock"
      caption="实时库存"
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #qty="{ row }">
        <button
          v-if="canAdjust"
          type="button"
          class="qty-adjust-trigger"
          :class="{ 'is-open': adjustTarget?.row.productId === (row as StockItemDto).productId }"
          title="点击调整库存"
          @click="toggleAdjust(row as StockItemDto, $event)"
        >
          <span class="qty-text tabular-nums">{{ (row as StockItemDto).qty }}</span>
          <ui-icon
            name="pencil"
            :size="13"
          />
        </button>
        <span
          v-else
          class="tabular-nums"
        >{{ (row as StockItemDto).qty }}</span>
      </template>
      <template #warningType="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="warningTagOf(row).type"
        >
          {{ warningTagOf(row).text }}
        </n-tag>
      </template>
    </pro-table>
    <stock-quick-adjust
      :target="adjustTarget"
      @close="adjustTarget = null"
      @adjusted="adjustTarget = null"
    />
  </list-shell>
</template>

<style scoped>
/* 数量格调整入口（inventory.adjust 权限可见）：数量虚线下划线 = 可点暗示，铅笔随行悬停
   显主色（accent 词汇与侧栏 plus 钮 hover 同源）；开启态数量转主色 = 浮条锚点的回指信号 */
.qty-adjust-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: none;
  color: var(--bp-text-body);
  font-size: 13px;
  cursor: pointer;
}

.qty-adjust-trigger .qty-text {
  border-bottom: 1px dashed var(--bp-text-faint);
  padding-bottom: 1px;
}

.qty-adjust-trigger :deep(svg) {
  color: var(--bp-text-faint);
  transition: color 120ms;
}

.qty-adjust-trigger:hover {
  color: var(--bp-text-strong);
}

.qty-adjust-trigger:hover .qty-text {
  border-bottom-color: var(--bp-primary);
}

.qty-adjust-trigger:hover :deep(svg),
.qty-adjust-trigger.is-open :deep(svg) {
  color: var(--bp-primary);
}

.qty-adjust-trigger.is-open .qty-text {
  color: var(--bp-primary);
  border-bottom-color: var(--bp-primary);
}
</style>
