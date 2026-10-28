<script setup lang="ts">
defineOptions({ name: 'InventoryRecords' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NSelect } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { INVENTORY_BIZ_TYPE_NAMES, type InventoryBizType, type InventoryRecordDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { recordLinkOf } from './record-link';
const BIZ_TYPES = Object.entries(INVENTORY_BIZ_TYPE_NAMES).map(([value, label]) => ({ value: value as InventoryBizType, label }));

/** 出入库流水（3.3，只读）：全部库存变动明细，A1 可追溯；单号链接按类型分派跳对应单据详情 */
const router = useRouter();
const route = useRoute();
// 深链筛选初始化（e2e 视觉护栏用）：首启列宽量宽在数据到手后进行，URL 带筛选词
// 直达让首屏即筛选态——量宽不再吃全量首页内容，对库新增免疫（坑 70 同族）
const bizType = ref<InventoryBizType | null>(null);
const keyword = ref((route.query.keyword as string) || '');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage } = usePagination();

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'records', { page, pageSize, bizType, keyword: debouncedKeyword }],
  queryFn: () =>
    inventoryApi.recordList({
      page: page.value,
      pageSize: pageSize.value,
      bizType: bizType.value ?? undefined,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});

// 变动数量 slot：入库绿 +、出库红（语义色 token，与 NTag success 同源）；changeQty 是 wire 字符串，比较先转数
function changeQtyView(row: ProRow): { cls: string; text: string } {
  const v = (row as InventoryRecordDto).changeQty;
  if (v == null) return { cls: '', text: '—' };
  return Number(v) > 0
    ? { cls: 'font-semibold text-success', text: `+${v}` }
    : { cls: 'font-semibold text-error', text: String(v) };
}

const columns: ProColumn[] = [
  { key: 'createdAt', title: '时间', width: 160 },
  // 单据/客户（2026-10-12，智慧记商品流水对标）：来源单据号与客户随流水带出；期初/调整无单据显 —
  // 单号链接按类型分派跳对应单据详情（共享 record-link 分派）
  { key: 'orderNo', title: '单据', width: 140, slot: 'orderNo' },
  { key: 'productCode', title: '商品编码', width: 90 },
  { key: 'productName', title: '商品名称', minWidth: 140 },
  // 规格型号独立列（名称/规格平权，对齐实时库存/商品列表；服务端 DTO 2026-10-11 补 spec）
  { key: 'spec', title: '规格型号', width: 200, minWidth: 110, format: (row) => String((row as InventoryRecordDto).spec ?? '') },
  { key: 'changeQty', title: '变动数量', width: 90, align: 'right', slot: 'changeQty' },
  { key: 'afterQty', title: '结存', width: 90, align: 'right' },
  // 类型列锁宽（坑 70 根治）：首启基线会按内容量宽定宽列，而本列是有限枚举
  // （冲正·销售 / 冲正·退货 / 销售退回 / 采购入库……）。库里新出现一个更宽的标签就把量宽
  // 从 82 撑到 87，差额被弹性列（商品名称）吸收，整表列分隔线随之左移 5px、像素基线反复
  // 翻面。lockWidth 让本列恒用定义宽 90，与库里有几行、出现哪些类型标签彻底解耦
  { key: 'bizTypeName', title: '类型', width: 90, lockWidth: true, align: 'center' },
  { key: 'customerName', title: '客户', width: 100, format: (row) => String((row as InventoryRecordDto).customerName ?? '—') },
  { key: 'remark', title: '说明', width: 220, format: (row) => String(row.remark ?? '') },
  { key: 'operatorName', title: '操作人', width: 90, format: (row) => String(row.operatorName ?? '') },
];

function onBizTypeChange(v: string | null) {
  bizType.value = v as InventoryBizType | null;
  setPage(1);
}
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-2">
        <search-input
          v-model:value="keyword"
          :search-button="false"
          placeholder="商品名称 / 编码"
          style="width: 200px"
          @update:value="() => setPage(1)"
        />
        <n-select
          :value="bizType"
          placeholder="类型"
          style="width: 120px"
          clearable
          :options="BIZ_TYPES"
          @update:value="onBizTypeChange"
        />
      </div>
    </template>
    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="inventory.records"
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
        <!-- 单号链接按类型分派跳对应单据详情；无单据纯文本 — -->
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
  </list-shell>
</template>
