<script setup lang="ts">
import {
  NDescriptions,
  NDescriptionsItem,
  NDrawer,
  NDrawerContent,
  NTag,
} from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  type PurchaseOrderItemDto,
  type PurchaseReceiptItemDto,
} from '@butler/api-contracts';
import { purchaseApi } from '@/api/purchase';
import { money } from '@/utils/format';
import { PURCHASE_STATUS_COLOR } from './constants';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
defineOptions({ name: 'PurchaseDetailDrawer' });

/** 采购单详情抽屉：单据头 + 明细 + 入库批次（3.2） */
const props = defineProps<{ detailId: number | null }>();
const emit = defineEmits<{ close: [] }>();

const { data: detail } = useQuery({
  queryKey: ['purchase', 'detail', computed(() => props.detailId)],
  queryFn: () => purchaseApi.purchaseDetail({ id: props.detailId! }),
  enabled: computed(() => props.detailId != null),
});

const itemColumns: DataTableColumn<PurchaseOrderItemDto>[] = [
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'productCode', headerName: '编码', width: 70 },
  {
    colId: 'qty',
    headerName: '订购/已收',
    width: 110,
    valueGetter: (p) => (p.data ? `${p.data.orderedQty} / ${p.data.receivedQty}` : ''),
  },
  { field: 'unitPrice', headerName: '单价', width: 90, valueFormatter: (p) => money(p.value) },
  { field: 'amount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
];

const receiptItemColumns: DataTableColumn<PurchaseReceiptItemDto>[] = [
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'qty', headerName: '数量', width: 80 },
  { field: 'unitPrice', headerName: '单价', width: 90, valueFormatter: (p) => money(p.value) },
  { field: 'amount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
];
</script>

<template>
  <n-drawer
    :show="detailId != null"
    :width="720"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content :title="detail ? `采购单 ${detail.orderNo}` : '采购单详情'">
      <template v-if="detail">
        <n-descriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="供应商">
            {{ detail.supplierName }}
          </n-descriptions-item>
          <n-descriptions-item label="状态">
            <n-tag :type="PURCHASE_STATUS_COLOR[detail.status]">
              {{ PURCHASE_ORDER_STATUS_NAMES[detail.status] }}
            </n-tag>
          </n-descriptions-item>
          <n-descriptions-item label="单据日期">
            {{ detail.orderDate }}
          </n-descriptions-item>
          <n-descriptions-item label="预计到货">
            {{ detail.expectedArrivalDate ?? '—' }}
          </n-descriptions-item>
          <n-descriptions-item label="金额">
            {{ money(detail.totalAmount) }}
          </n-descriptions-item>
          <n-descriptions-item label="运费">
            {{ money(detail.freight) }}
          </n-descriptions-item>
          <n-descriptions-item label="物流单号">
            {{ detail.logisticsNo ?? '—' }}
          </n-descriptions-item>
          <n-descriptions-item label="开单人">
            {{ detail.creatorName }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="detail.remark"
            label="备注"
            :span="2"
          >
            {{ detail.remark }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="detail.cancelReason"
            label="取消原因"
            :span="2"
          >
            {{ detail.cancelReason }}
          </n-descriptions-item>
        </n-descriptions>
        <h5 style="margin: 16px 0 8px; font-size: 15px; font-weight: 600">
          明细
        </h5>
        <data-table
          row-key="id"
          size="small"
          :grid-options="{ domLayout: 'autoHeight' }"
          :columns="itemColumns"
          :row-data="detail.items ?? []"
        />
        <template v-if="(detail.receipts ?? []).length > 0">
          <h5 style="margin: 16px 0 8px; font-size: 15px; font-weight: 600">
            入库批次
          </h5>
          <div
            v-for="rc in detail.receipts ?? []"
            :key="rc.id"
            style="margin-bottom: 12px"
          >
            <strong>{{ rc.receiptNo }}</strong>
            <span style="margin-left: 8px; color: rgba(0, 0, 0, 0.45)">
              {{ rc.createdAt }} · {{ rc.operatorName }} · 合计 {{ money(rc.totalAmount) }}（运费
              {{ money(rc.freight) }}）
            </span>
            <data-table
              :row-key="(r: PurchaseReceiptItemDto) => `${rc.id}-${r.productId}`"
              size="small"
              style="margin-top: 4px"
              :grid-options="{ domLayout: 'autoHeight' }"
              :columns="receiptItemColumns"
              :row-data="rc.items"
            />
          </div>
        </template>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
