<script setup lang="ts">
import { computed } from 'vue';
import { NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { PAYMENT_METHOD_NAMES, SALES_ORDER_STATUS_NAMES, type SalesOrderDto } from '@butler/api-contracts';
import { salesApi } from '../../api/sales';
import { money } from '../../utils/format';
import { SALES_STATUS_COLOR } from './constants';
import { AgTable, type AgTableColumn } from '../../components/ag-table';

type SalesOrderItem = NonNullable<SalesOrderDto['items']>[number];

const props = defineProps<{
  detailId: number | null;
}>();

const emit = defineEmits<{ close: [] }>();

/** 销售单详情抽屉：单据头 + 明细（3.3） */
const { data: detail } = useQuery({
  queryKey: ['sale', 'detail', computed(() => props.detailId)],
  queryFn: () => salesApi.salesDetail({ id: props.detailId! }),
  enabled: computed(() => props.detailId != null),
});

const itemColumns: AgTableColumn<SalesOrderItem>[] = [
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'qty', headerName: '数量', width: 80 },
  { field: 'unitPrice', headerName: '成交价', width: 90, valueFormatter: (p) => money(p.value) },
  { field: 'discountRate', headerName: '折扣', width: 70, valueFormatter: (p) => `${p.value}%` },
  { field: 'amount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
];
</script>

<template>
  <NDrawer
    :show="detailId != null"
    :width="720"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <NDrawerContent :title="detail ? `销售单 ${detail.orderNo}` : '销售单详情'">
      <template v-if="detail">
        <NDescriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <NDescriptionsItem label="客户">
            {{ detail.customerName ?? '散客' }}
          </NDescriptionsItem>
          <NDescriptionsItem label="状态">
            <NTag :type="SALES_STATUS_COLOR[detail.status]">
              {{ SALES_ORDER_STATUS_NAMES[detail.status] }}
            </NTag>
          </NDescriptionsItem>
          <NDescriptionsItem label="销售日期">
            {{ detail.saleDate }}
          </NDescriptionsItem>
          <NDescriptionsItem label="金额">
            {{ money(detail.totalAmount) }}
          </NDescriptionsItem>
          <NDescriptionsItem label="已收">
            {{ money(detail.paidAmount) }}
          </NDescriptionsItem>
          <NDescriptionsItem label="支付方式">
            {{ PAYMENT_METHOD_NAMES[detail.paymentMethod] }}
          </NDescriptionsItem>
          <NDescriptionsItem label="开单人">
            {{ detail.creatorName }}
          </NDescriptionsItem>
          <NDescriptionsItem
            v-if="detail.remark"
            label="备注"
            :span="2"
          >
            {{ detail.remark }}
          </NDescriptionsItem>
          <NDescriptionsItem
            v-if="detail.cancelReason"
            label="作废原因"
            :span="2"
          >
            {{ detail.cancelReason }}
          </NDescriptionsItem>
        </NDescriptions>
        <h5 style="margin: 16px 0 8px; font-size: 15px; font-weight: 600">
          明细
        </h5>
        <AgTable
          row-key="id"
          size="small"
          :grid-options="{ domLayout: 'autoHeight' }"
          :columns="itemColumns"
          :row-data="detail.items"
        />
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
