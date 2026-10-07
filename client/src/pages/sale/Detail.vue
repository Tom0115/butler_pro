<script setup lang="ts">
// 销售单详情页（3.3，2026-09-28 落地，替代 SalesDetailDrawer 窄抽屉）：单 sheet + 分割线分区——
// ①单头 ②明细 ProTable + 合计条（2026-10-07 doc-table 退役，统一唯一表格物种） ③金额区（收据式左 420px，与开单页结算区同起点）
// ④双栏（开票信息｜关联退货单）+ 底部操作栏（编辑/打印/开票/退换货/作废，口径与列表行内一致）
defineOptions({ name: 'SaleDetail' });
import { NButton, NTag, NSpin } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  SALES_INVOICE_TYPE_NAMES,
  SALES_ORDER_STATUS_NAMES,
} from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess, toastWarning } from '@/api/toast';
import { copyText } from '@/utils/clipboard';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { markSalePrinted } from '@/utils/print/mark-printed';
import { money } from '@/utils/format';
import { cmpMoney, sumText } from '@/utils/money';
import DocShell from '@/components/shells/DocShell.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProSummarySegment } from '@/components/ui/pro-table';
import { SALES_STATUS_COLOR } from './constants';
import InvoiceModal from './InvoiceModal.vue';

const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');

// 页签以 fullPath 成签、KeepAlive 按组件名共享缓存实例——切换单号页签时同实例复用，
// queryKey 随路由参数变化自动重取（与 Edit 同模式）
const orderId = computed(() => Number(route.params.id));
const idValid = computed(() => Number.isFinite(orderId.value) && orderId.value > 0);

const { data: detail, isFetching, isError } = useQuery({
  queryKey: ['sale', 'detail', orderId],
  queryFn: () => salesApi.salesDetail({ id: orderId.value }),
  enabled: idValid,
});

// 关联退货单：契约 salesOrderId 过滤；仅展示未作废（与 returnedQty"已退 X 件"同口径，作废=不存在）
const { data: returnData } = useQuery({
  queryKey: ['sale-return', 'list', orderId],
  queryFn: () => saleReturnApi.saleReturnList({ page: 1, pageSize: 50, salesOrderId: orderId.value }),
  enabled: idValid,
});
const relatedReturns = computed(() =>
  (returnData.value?.list ?? []).filter((r) => r.status === 'completed'),
);

// 数量最简展示（20.00 → 20，与开单页合计条同观感）
const qtyText = (q: string) => String(Number(q));
const qtyTotal = computed(() => sumText(...(detail.value?.items ?? []).map((i) => i.qty)));
// 合计条金额/税额取开票参考同源拆分（不含税净额 / 税额），amountWithTax 即应收
const netAmount = computed(() => detail.value?.invoiceSummary?.netAmount ?? '0.00');
const taxTotalText = computed(
  () => detail.value?.invoiceSummary?.taxAmount ?? detail.value?.taxTotal ?? '0.00',
);

// 明细列（doc-table 退役统一 ProTable display；弱值降噪经槽位降档：折扣率 100/税率 0/
// 税额 0 是"有值但无业务含义"的默认值——真实可读可审、视觉退后，与速览抽屉同族）
const itemColumns: ProColumn[] = [
  { key: 'productName', title: '商品名称', minWidth: 200, format: (row) => String(row.productName ?? '') },
  { key: 'productCode', title: '编码', width: 100, format: (row) => String(row.productCode ?? '—') },
  { key: 'spec', title: '规格型号', width: 130, format: (row) => String(row.spec ?? '—') },
  { key: 'unitName', title: '单位', width: 56, align: 'center', format: (row) => String(row.unitName ?? '—') },
  { key: 'qty', title: '数量', width: 80, align: 'right', format: (row) => qtyText(row.qty as string) },
  {
    key: 'listPrice',
    title: '单价',
    width: 96,
    align: 'right',
    format: (row) => (row.listPrice == null ? '—' : money(row.listPrice as string)),
  },
  { key: 'discountRate', title: '折扣率', width: 80, align: 'right', slot: 'discountRate' },
  { key: 'unitPrice', title: '折后单价', width: 100, align: 'right', format: (row) => money(row.unitPrice as string) },
  { key: 'taxRate', title: '税率', width: 72, align: 'right', slot: 'taxRate' },
  { key: 'taxAmount', title: '税额', width: 92, align: 'right', slot: 'taxAmount' },
  { key: 'amount', title: '金额', width: 110, align: 'right', format: (row) => money(row.amount as string) },
];
const itemSummary = computed<ProSummarySegment[]>(() => [
  { label: '数量', value: qtyText(qtyTotal.value) },
  { label: '金额', value: money(netAmount.value) },
  { label: '税额', value: money(taxTotalText.value) },
]);

// 关联退货 mini 表列（display 最小配置：无序号/无面板/无分页）
const returnColumns: ProColumn[] = [
  { key: 'returnNo', title: '退货单号', minWidth: 140, format: (row) => String(row.returnNo ?? '') },
  { key: 'createdAt', title: '日期', width: 104, format: (row) => String(row.createdAt ?? '').slice(0, 10) },
  { key: 'returnAmount', title: '退回', width: 90, align: 'right', format: (row) => money(row.returnAmount as string) },
  { key: 'exchangeAmount', title: '换出', width: 90, align: 'right', format: (row) => money(row.exchangeAmount as string) },
  { key: 'diffAmount', title: '差价', width: 100, align: 'right', slot: 'diffAmount' },
];

// 整单优惠（D8）：totalAmount 为折后净额（应收 = Σ行(金额+税额) − 优惠），折前 = 净额 + 优惠；
// 无优惠时两行不展示（与应收恒等，纯噪音）
const hasDiscount = computed(() => detail.value != null && cmpMoney(detail.value.discountAmount, '0') > 0);
const grossAmount = computed(() =>
  detail.value != null ? sumText(detail.value.totalAmount, detail.value.discountAmount) : '0.00',
);
// 全不加收单（税额 0）不展示"商品｜税钱"拆分注记，免噪音
const hasTax = computed(() => detail.value != null && cmpMoney(taxTotalText.value, '0') > 0);
const hasReturned = computed(
  () => detail.value != null && cmpMoney(detail.value.returnedQty ?? '0', '0') > 0,
);
const hasInvoice = computed(() => detail.value != null && detail.value.invoiceType !== 'none');

// 退换差价着色（与退货列表同惯例，语义色 token）：负 = 退款绿、正 = 补收橙、0 无色
const diffClass = (v: string) =>
  cmpMoney(v, '0') < 0 ? 'text-success' : cmpMoney(v, '0') > 0 ? 'text-warning' : '';

// ---- 操作（与列表行内同口径：作废仅管理员；编辑/开票 canEdit；打印/退换货 completed） ----
const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string }) => salesApi.salesCancel(args),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

function onCancel() {
  if (detail.value == null) return;
  confirmWithReason({
    title: '作废销售单',
    placeholder: '请填写作废原因（必填）',
    okText: '确认作废',
    emptyMessage: '请填写作废原因',
    onConfirm: (reason) =>
      new Promise<void>((resolve) => {
        cancelMutate({ id: detail.value!.id, cancelReason: reason }, { onSuccess: () => resolve() });
      }),
  });
}

// 打印送货单：C-Lodop 在场静默送打（失败提示并降级），不在直接开打印页（降级渲染器）。
// 两条路径都回写打印状态（意图口径，mark-printed 注释）
async function onPrint() {
  if (detail.value == null) return;
  if (clodopAvailable()) {
    const r = await printDeliveryViaClodop(detail.value.id);
    if (r === 'printed') {
      toastSuccess('已发送打印');
      markSalePrinted(detail.value.id);
      return;
    }
    toastWarning('C-Lodop 打印失败，已打开打印页');
  }
  window.open(`/sale/print/${detail.value.id}`, '_blank');
  markSalePrinted(detail.value.id);
}

// 开票补录弹窗（D11）：非作废单随时可补录；复制清单 = 服务端组好的交接文本发会计
const invoiceModalOpen = ref(false);
async function onCopySheet() {
  if (detail.value == null) return;
  const sheet = await salesApi.salesInvoiceSheet({ id: detail.value.id });
  const ok = await copyText(sheet.text);
  if (ok) toastSuccess('开票清单已复制，粘贴发给会计即可');
  else toastWarning('复制失败，请重试');
}
</script>

<template>
  <doc-shell
    content-class="px-5 pt-5 pb-6"
    actions-align="end"
  >
    <div
      v-if="detail"
      class="mx-auto max-w-doc rounded-md border border-(--tbl-border) bg-surface"
    >
      <!-- ① 单头 -->
      <section class="px-6 py-4">
        <div class="flex flex-wrap items-center gap-x-[36px] gap-y-2.5">
          <span class="text-[20px] font-semibold leading-none tabular-nums">{{ detail.orderNo }}</span>
          <n-tag
            :type="SALES_STATUS_COLOR[detail.status]"
            size="small"
            :bordered="false"
          >
            {{ SALES_ORDER_STATUS_NAMES[detail.status] }}
          </n-tag>
          <span
            v-if="detail.completedAt"
            class="ml-auto text-sm text-weak"
          >
            出库时间 {{ detail.completedAt }}
          </span>
        </div>
        <div class="mt-3 flex flex-wrap gap-x-[36px] gap-y-2 text-sm">
          <span>
            <span class="mr-2 text-weak">客户</span>
            <span class="tabular-nums">{{ detail.customerName ?? '散客' }}</span>
          </span>
          <span>
            <span class="mr-2 text-weak">销售日期</span>
            <span class="tabular-nums">{{ detail.saleDate }}</span>
          </span>
          <span>
            <span class="mr-2 text-weak">开单人</span>{{ detail.creatorName }}
          </span>
          <span>
            <span class="mr-2 text-weak">创建时间</span>
            <span class="tabular-nums">{{ detail.createdAt }}</span>
          </span>
          <span v-if="detail.remark">
            <span class="mr-2 text-weak">备注</span>{{ detail.remark }}
          </span>
          <span v-if="detail.cancelReason">
            <span class="mr-2 text-weak">作废原因</span>
            <span class="text-error">{{ detail.cancelReason }}</span>
          </span>
        </div>
      </section>

      <!-- ② 明细 + 合计条（ProTable display 最小配置；合计与旧焊接条同值：数量/金额/税额 + 已退 X 件注记） -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <pro-table
          row-key="id"
          caption="销售明细"
          :columns="itemColumns"
          :data="detail.items ?? []"
          :loading="isFetching"
          :column-settings="false"
          :show-index="true"
          :pagination="false"
          :summary="itemSummary"
          summary-label="合计"
          :summary-note="hasReturned ? `已退 ${qtyText(detail.returnedQty!)} 件` : undefined"
        >
          <template #discountRate="{ row }">
            <span
              class="tabular-nums"
              :class="{ 'text-weak': row.discountRate === 100 }"
            >{{ row.discountRate }}%</span>
          </template>
          <template #taxRate="{ row }">
            <span
              class="tabular-nums"
              :class="{ 'text-weak': row.taxRate === 0 }"
            >{{ row.taxRate }}%</span>
          </template>
          <template #taxAmount="{ row }">
            <span
              class="tabular-nums"
              :class="{ 'text-weak': row.taxRate === 0 }"
            >{{ money(row.taxAmount) }}</span>
          </template>
        </pro-table>
      </section>

      <!-- ③ 金额区（收据式，左 420px 与开单页结算区同起点） -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="w-[420px]">
          <div
            v-if="hasDiscount"
            class="mt-2.5 flex items-baseline gap-3"
          >
            <span class="w-[84px] flex-none text-sm text-muted">折前价税合计</span>
            <span class="tabular-nums">{{ money(grossAmount) }}</span>
          </div>
          <div
            v-if="hasDiscount"
            class="mt-2.5 flex items-baseline gap-3"
          >
            <span class="w-[84px] flex-none text-sm text-muted">整单优惠</span>
            <span class="tabular-nums">−{{ money(detail.discountAmount) }}</span>
          </div>
          <div class="mt-2.5 flex items-baseline gap-3">
            <span class="w-[84px] flex-none text-sm text-muted">应收合计</span>
            <span class="text-3xl font-semibold leading-[1.2] tabular-nums">
              {{ money(detail.totalAmount) }}
            </span>
            <span
              v-if="hasTax"
              class="text-xs text-muted"
            >
              （商品 {{ money(netAmount) }} ｜ 税钱 {{ money(taxTotalText) }}）
            </span>
          </div>
        </div>
      </section>

      <!-- ④ 双栏：开票信息 ｜ 关联退货单 -->
      <section class="flex border-t border-(--tbl-border)">
        <div class="flex-[1.1] px-6 py-4">
          <h4 class="mb-2.5 text-base font-semibold">
            开票信息
            <span
              v-if="detail.canEdit"
              class="ml-3 cursor-pointer text-sm font-normal text-primary"
              @click="invoiceModalOpen = true"
            >
              {{ hasInvoice ? '补录 / 修改开票' : '补录开票' }}
            </span>
          </h4>
          <div class="flex flex-wrap gap-x-[28px] gap-y-1.5 text-sm">
            <span>
              <span class="mr-1.5 text-weak">发票类型</span>
              {{ SALES_INVOICE_TYPE_NAMES[detail.invoiceType] }}
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span class="text-weak">状态</span>
              <n-tag
                v-if="detail.invoiceStatus === 'pending'"
                type="warning"
                size="small"
                :bordered="false"
              >
                待开票
              </n-tag>
              <n-tag
                v-else-if="detail.invoiceStatus === 'invoiced'"
                type="success"
                size="small"
                :bordered="false"
              >
                已开票
              </n-tag>
              <span
                v-else
                class="text-weak"
              >未开票</span>
            </span>
          </div>
          <div class="mt-2 flex flex-wrap gap-x-[28px] gap-y-1.5 text-sm">
            <span>
              <span class="mr-1.5 text-weak">发票号</span>
              <span class="tabular-nums">{{ detail.invoiceNo ?? '—' }}</span>
            </span>
            <span>
              <span class="mr-1.5 text-weak">开票日期</span>
              <span class="tabular-nums">{{ detail.invoiceDate ?? '—' }}</span>
            </span>
          </div>
          <span
            class="mt-2.5 block cursor-pointer text-sm text-primary"
            @click="onCopySheet"
          >
            复制开票清单
          </span>
        </div>
        <div class="flex-1 border-l border-(--tbl-border) px-6 py-4">
          <h4 class="mb-2.5 text-base font-semibold">
            关联退货单
          </h4>
          <pro-table
            v-if="relatedReturns.length"
            row-key="id"
            caption="关联退货单"
            :columns="returnColumns"
            :data="relatedReturns"
            :column-settings="false"
            :pagination="false"
          >
            <template #diffAmount="{ row }">
              <span
                class="tabular-nums"
                :class="diffClass(row.diffAmount)"
              >{{ money(row.diffAmount) }}</span>
            </template>
          </pro-table>
          <span
            v-else
            class="block py-2 text-sm text-weak"
          >暂无</span>
        </div>
      </section>
    </div>

    <div
      v-else-if="isError"
      class="flex items-center justify-center gap-3 py-[80px] text-base text-weak"
    >
      单据不存在或已被删除
      <n-button
        size="small"
        @click="router.push('/sale/list')"
      >
        返回列表
      </n-button>
    </div>
    <div
      v-else-if="isFetching"
      class="flex justify-center py-[80px]"
    >
      <n-spin />
    </div>

    <template #actions>
      <n-button
        v-if="detail?.canCancel && canVoid"
        type="error"
        ghost
        @click="onCancel"
      >
        作废
      </n-button>
      <n-button
        v-if="detail?.status === 'completed'"
        @click="router.push(`/sale/return?from=${detail!.id}`)"
      >
        发起退换货
      </n-button>
      <n-button
        v-if="detail?.canEdit"
        @click="invoiceModalOpen = true"
      >
        {{ hasInvoice ? '修改开票信息' : '补录开票' }}
      </n-button>
      <n-button
        v-if="detail?.status === 'completed'"
        @click="onPrint"
      >
        打印送货单
      </n-button>
      <n-button
        v-if="detail?.canEdit"
        type="primary"
        @click="router.push(`/sale/edit/${detail!.id}`)"
      >
        编辑
      </n-button>
    </template>
  </doc-shell>

  <invoice-modal
    :open="invoiceModalOpen && idValid"
    :order-id="orderId"
    @close="invoiceModalOpen = false"
  />
</template>
