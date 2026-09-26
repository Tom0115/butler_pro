<script setup lang="ts">
import { NButton, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import {
  PAYMENT_METHOD_NAMES,
  SALES_INVOICE_TYPE_NAMES,
  SALES_ORDER_STATUS_NAMES,
  type SalesOrderDto,
} from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { money } from '@/utils/format';
import { cmpMoney, sumText } from '@/utils/money';
import { toastSuccess, toastWarning } from '@/api/toast';
import { copyText } from '@/utils/clipboard';
import { SALES_STATUS_COLOR } from './constants';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import InvoiceModal from './InvoiceModal.vue';
defineOptions({ name: 'SalesDetailDrawer' });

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

const itemColumns: DataTableColumn<SalesOrderItem>[] = [
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'qty', headerName: '数量', width: 80 },
  // 档案售价快照（下单/改单时点）：null = 自定义行/存量历史行
  {
    field: 'listPrice',
    headerName: '档案售价',
    width: 84,
    valueFormatter: (p) => (p.value == null ? '—' : money(p.value)),
  },
  { field: 'unitPrice', headerName: '成交价', width: 84, valueFormatter: (p) => money(p.value) },
  { field: 'discountRate', headerName: '折扣', width: 80, valueFormatter: (p) => `${p.value}%` },
  { field: 'amount', headerName: '金额', width: 88, valueFormatter: (p) => money(p.value) },
  // 价税口径（2026-09-26 价外税计入应收）：行级税率 0 = 不加收（降噪 —）；税额 = round2(金额 ×
  // 税率/100) 落库快照，计入应收。列宽 ≥ DataTable minWidth 80 下限；抽屉 800 = fixed 列
  // 580 + 商品 140 + 余量，不溢出
  { field: 'taxRate', headerName: '税率', width: 80, valueFormatter: (p) => (p.value === 0 ? '—' : `${p.value}%`) },
  { field: 'taxAmount', headerName: '税额', width: 84, valueFormatter: (p) => money(p.value) },
];

// 整单优惠（D8）：totalAmount 为折后净额（应收 = Σ行(金额+税额) − 优惠，价税合计口径），
// 折前价税合计 = 净额 + 优惠存档
const hasDiscount = computed(() => detail.value != null && cmpMoney(detail.value.discountAmount, '0') > 0);
const grossAmount = computed(() =>
  detail.value != null ? sumText(detail.value.totalAmount, detail.value.discountAmount) : '0.00',
);
// 开票参考（服务端派生，前后端同源 invoiceReference）：应收即价税合计，参考拆"其中多少是税"；
// 全不加收单（税额 0）不展示免噪音
const hasTax = computed(
  () => detail.value?.invoiceSummary != null && cmpMoney(detail.value.invoiceSummary.taxAmount, '0') > 0,
);

// 开票记录（D11）：非作废单可补录；复制清单 = 服务端组好的交接文本发会计
const hasInvoice = computed(() => detail.value != null && detail.value.invoiceType !== 'none');
const invoiceModalOpen = ref(false);
async function onCopySheet() {
  if (detail.value == null) return;
  const sheet = await salesApi.salesInvoiceSheet({ id: detail.value.id });
  const ok = await copyText(sheet.text);
  if (ok) toastSuccess('开票清单已复制，粘贴发给会计即可');
  else toastWarning('复制失败，请从列表"开票"入口重试');
}
</script>

<template>
  <n-drawer
    :show="detailId != null"
    :width="800"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content :title="detail ? `销售单 ${detail.orderNo}` : '销售单详情'">
      <template v-if="detail">
        <div
          v-if="detail.canEdit"
          class="mb-[12px] flex gap-[8px]"
        >
          <n-button
            size="small"
            @click="invoiceModalOpen = true"
          >
            {{ hasInvoice ? '修改开票信息' : '补录开票' }}
          </n-button>
          <n-button
            size="small"
            @click="onCopySheet"
          >
            复制开票清单
          </n-button>
        </div>
        <n-descriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="客户">
            {{ detail.customerName ?? '散客' }}
          </n-descriptions-item>
          <n-descriptions-item label="状态">
            <n-tag :type="SALES_STATUS_COLOR[detail.status]">
              {{ SALES_ORDER_STATUS_NAMES[detail.status] }}
            </n-tag>
          </n-descriptions-item>
          <n-descriptions-item label="销售日期">
            {{ detail.saleDate }}
          </n-descriptions-item>
          <n-descriptions-item label="应收金额">
            {{ money(detail.totalAmount) }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="hasDiscount"
            label="折前价税合计"
          >
            {{ money(grossAmount) }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="hasDiscount"
            label="整单优惠"
          >
            −{{ money(detail.discountAmount) }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="hasTax"
            label="开票参考"
          >
            不含税 {{ money(detail.invoiceSummary!.netAmount) }} + 税额
            {{ money(detail.invoiceSummary!.taxAmount) }} = 价税合计
            {{ money(detail.invoiceSummary!.amountWithTax) }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="hasInvoice"
            label="发票"
          >
            {{ SALES_INVOICE_TYPE_NAMES[detail.invoiceType] }}（{{ detail.invoiceNo ?? '待开票，号未回填' }}）
          </n-descriptions-item>
          <n-descriptions-item
            v-if="hasInvoice && detail.invoiceDate != null"
            label="开票日期"
          >
            {{ detail.invoiceDate }}
          </n-descriptions-item>
          <n-descriptions-item label="已收">
            {{ money(detail.paidAmount) }}
          </n-descriptions-item>
          <n-descriptions-item label="支付方式">
            {{ PAYMENT_METHOD_NAMES[detail.paymentMethod] }}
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
            label="作废原因"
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
          :row-data="detail.items"
        />
        <invoice-modal
          :open="invoiceModalOpen && detailId != null"
          :order-id="detailId"
          @close="invoiceModalOpen = false"
        />
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
