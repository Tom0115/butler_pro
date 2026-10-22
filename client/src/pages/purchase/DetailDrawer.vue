<script setup lang="ts">
import { NButton, NDrawer, NTag } from 'naive-ui';
import {
  PURCHASE_STATUS_NAMES,
  type PurchaseDto,
  type PurchaseStatus,
} from '@butler/api-contracts';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import { money } from '@/utils/format';
import { sumText } from '@/utils/money';

defineOptions({ name: 'PurchaseDetailDrawer' });

const props = defineProps<{
  show: boolean;
  /** 列表行传入即可开抽屉（详情正文由父级 vue-query 拉取传入） */
  detail: PurchaseDto | undefined;
  canManage: boolean;
}>();
const emit = defineEmits<{ 'update:show': [v: boolean]; cancel: [row: PurchaseDto] }>();

const itemColumns: ProColumn[] = [
  { key: 'productName', title: '商品名称', width: 200 },
  { key: 'productCode', title: '编码', width: 90, format: (row) => String((row as { productCode?: string }).productCode ?? '—') },
  { key: 'spec', title: '规格', width: 120, format: (row) => String((row as { spec?: string }).spec ?? '—') },
  { key: 'unitName', title: '单位', width: 60, align: 'center', format: (row) => String((row as { unitName?: string }).unitName ?? '—') },
  { key: 'qty', title: '数量', width: 90, align: 'right' },
  { key: 'unitPrice', title: '进货单价', width: 100, align: 'right' },
  { key: 'amount', title: '金额', width: 110, align: 'right' },
];

// 数量合计：走 sumText（Decimal），不用浮点累加——0.1+0.2 类尾差会带进单据数量栏
const totalQty = computed(() =>
  (props.detail?.items ?? []).reduce((s, i) => sumText(s, i.qty), '0.00'),
);
</script>

<template>
  <n-drawer
    :show="show"
    :width="860"
    placement="right"
    @update:show="emit('update:show', $event)"
  >
    <n-drawer-content
      title="进货单详情"
      closable
    >
      <template v-if="detail">
        <!-- 单头：单号大字 + 状态标；信息行 -->
        <div class="flex items-center gap-3">
          <span class="text-lg font-medium text-strong">{{ detail.orderNo }}</span>
          <n-tag
            size="small"
            :bordered="false"
            :type="detail.status === 'completed' ? 'success' : 'default'"
          >
            {{ PURCHASE_STATUS_NAMES[detail.status as PurchaseStatus] }}
          </n-tag>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[13px]">
          <div><span class="text-muted">供应商：</span>{{ detail.supplierName ?? '—' }}</div>
          <div><span class="text-muted">进货日期：</span>{{ detail.purchaseDate }}</div>
          <div><span class="text-muted">制单人：</span>{{ detail.creatorName }}</div>
          <div><span class="text-muted">创建时间：</span>{{ detail.createdAt }}</div>
          <div class="col-span-2">
            <span class="text-muted">备注：</span>{{ detail.remark ?? '—' }}
          </div>
          <div
            v-if="detail.status === 'cancelled'"
            class="col-span-2"
          >
            <span class="text-muted">作废原因：</span>{{ detail.cancelReason ?? '—' }}
          </div>
        </div>

        <!-- 明细只读表 -->
        <pro-table
          class="mt-4"
          caption="进货明细"
          :columns="itemColumns"
          :data="detail.items ?? []"
          row-key="id"
          :summary="[
            { label: '数量', value: totalQty },
            { label: '金额', value: money(detail.totalAmount) },
          ]"
          summary-label="合计"
        />

        <!-- 底部操作 -->
        <div
          v-if="detail.canCancel && canManage"
          class="mt-4 flex justify-end"
        >
          <n-button
            type="error"
            secondary
            @click="emit('cancel', detail)"
          >
            作废
          </n-button>
        </div>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
