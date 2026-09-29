<script setup lang="ts">
// 销售单详情页（3.3，2026-09-28 落地，替代 SalesDetailDrawer 窄抽屉）：单 sheet + 分割线分区——
// ①单头 ②明细 doc-table + 表外焊接合计条 ③金额区（收据式左 420px，与开单页结算区同起点）
// ④双栏（开票信息｜关联退货单）+ 底部操作栏（编辑/打印/开票/退换货/作废，口径与列表行内一致）
defineOptions({ name: 'SaleDetail' });
import { NButton, NTag, NSpin } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  SALES_INVOICE_TYPE_NAMES,
  SALES_ORDER_STATUS_NAMES,
  SALES_PAYMENT_STATUS_NAMES,
} from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess, toastWarning } from '@/api/toast';
import { copyText } from '@/utils/clipboard';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { money } from '@/utils/format';
import { cmpMoney, subText, sumText } from '@/utils/money';
import DocShell from '@/components/shells/DocShell.vue';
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

// 整单优惠（D8）：totalAmount 为折后净额（应收 = Σ行(金额+税额) − 优惠），折前 = 净额 + 优惠；
// 无优惠时两行不展示（与应收恒等，纯噪音）
const hasDiscount = computed(() => detail.value != null && cmpMoney(detail.value.discountAmount, '0') > 0);
const grossAmount = computed(() =>
  detail.value != null ? sumText(detail.value.totalAmount, detail.value.discountAmount) : '0.00',
);
// 全不加收单（税额 0）不展示"商品｜税钱"拆分注记，免噪音
const hasTax = computed(() => detail.value != null && cmpMoney(taxTotalText.value, '0') > 0);
const unpaid = computed(() => detail.value != null && detail.value.paymentStatus !== 'paid');
const unpaidText = computed(() =>
  detail.value != null ? subText(detail.value.totalAmount, detail.value.paidAmount) : '0.00',
);
const hasReturned = computed(
  () => detail.value != null && cmpMoney(detail.value.returnedQty ?? '0', '0') > 0,
);
const hasInvoice = computed(() => detail.value != null && detail.value.invoiceType !== 'none');

// 退换差价着色（与退货列表同惯例）：负 = 退款绿、正 = 补收橙、0 无色
const diffClass = (v: string) =>
  cmpMoney(v, '0') < 0 ? 'text-[#52c41a]' : cmpMoney(v, '0') > 0 ? 'text-[#faad14]' : '';

// ---- 操作（与列表行内同口径：作废仅管理员；编辑/开票 canEdit；打印/退换货 completed） ----
const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string }) => salesApi.salesCancel(args),
  onSuccess: () => {
    toastSuccess('已作废（库存与账款已回滚）');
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

// 打印送货单：C-Lodop 在场静默送打（失败提示并降级），不在直接开打印页（降级渲染器）
async function onPrint() {
  if (detail.value == null) return;
  if (clodopAvailable()) {
    const r = await printDeliveryViaClodop(detail.value.id);
    if (r === 'printed') {
      toastSuccess('已发送打印');
      return;
    }
    toastWarning('C-Lodop 打印失败，已打开打印页');
  }
  window.open(`/sale/print/${detail.value.id}`, '_blank');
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
    content-class="px-[16px] pt-[16px] pb-[24px]"
    actions-align="end"
  >
    <div
      v-if="detail"
      class="mx-auto max-w-[1160px] rounded-[6px] border border-(--tbl-border) bg-white"
    >
      <!-- ① 单头 -->
      <section class="px-[24px] py-[18px]">
        <div class="flex flex-wrap items-center gap-x-[36px] gap-y-[10px]">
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
            class="ml-auto text-[13px] text-black/45"
          >
            出库时间 {{ detail.completedAt }}
          </span>
        </div>
        <div class="mt-[12px] flex flex-wrap gap-x-[36px] gap-y-[8px] text-[13px]">
          <span>
            <span class="mr-[8px] text-black/45">客户</span>
            <span class="tabular-nums">{{ detail.customerName ?? '散客' }}</span>
          </span>
          <span>
            <span class="mr-[8px] text-black/45">销售日期</span>
            <span class="tabular-nums">{{ detail.saleDate }}</span>
          </span>
          <span>
            <span class="mr-[8px] text-black/45">开单人</span>{{ detail.creatorName }}
          </span>
          <span>
            <span class="mr-[8px] text-black/45">创建时间</span>
            <span class="tabular-nums">{{ detail.createdAt }}</span>
          </span>
          <span v-if="detail.remark">
            <span class="mr-[8px] text-black/45">备注</span>{{ detail.remark }}
          </span>
          <span v-if="detail.cancelReason">
            <span class="mr-[8px] text-black/45">作废原因</span>
            <span class="text-[color:var(--color-error)]">{{ detail.cancelReason }}</span>
          </span>
        </div>
      </section>

      <!-- ② 明细 + 表外焊接合计条 -->
      <section class="border-t border-(--tbl-border) px-[24px] py-[18px]">
        <table class="doc-table is-flush-bottom">
          <colgroup>
            <col style="width: 5%">
            <col style="width: 17%">
            <col style="width: 7%">
            <col style="width: 10%">
            <col style="width: 5%">
            <col style="width: 8%">
            <col style="width: 9%">
            <col style="width: 8%">
            <col style="width: 9%">
            <col style="width: 8%">
            <col style="width: 9%">
            <col style="width: 12%">
          </colgroup>
          <thead>
            <tr>
              <th class="ctr">
                #
              </th>
              <th>商品名称</th>
              <th>编码</th>
              <th>规格型号</th>
              <th class="ctr">
                单位
              </th>
              <th class="num">
                数量
              </th>
              <th class="num">
                单价
              </th>
              <th class="num">
                折扣率
              </th>
              <th class="num">
                折后单价
              </th>
              <th class="num">
                税率
              </th>
              <th class="num">
                税额
              </th>
              <th class="num">
                金额
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(it, idx) in detail.items"
              :key="it.id"
            >
              <td class="ctr">
                {{ idx + 1 }}
              </td>
              <td :title="it.productName">
                {{ it.productName }}
              </td>
              <td>{{ it.productCode ?? '—' }}</td>
              <td>{{ it.spec ?? '—' }}</td>
              <td class="ctr">
                {{ it.unitName ?? '—' }}
              </td>
              <td class="num">
                {{ qtyText(it.qty) }}
              </td>
              <td class="num">
                {{ it.listPrice == null ? '—' : money(it.listPrice) }}
              </td>
              <td class="num" :class="{ 'is-weak': it.discountRate === 100 }">
                {{ it.discountRate }}%
              </td>
              <td class="num">
                {{ money(it.unitPrice) }}
              </td>
              <td class="num" :class="{ 'is-weak': it.taxRate === 0 }">
                {{ it.taxRate }}%
              </td>
              <td class="num" :class="{ 'is-weak': it.taxRate === 0 }">
                {{ money(it.taxAmount) }}
              </td>
              <td class="num">
                {{ money(it.amount) }}
              </td>
            </tr>
          </tbody>
        </table>
        <div class="flex h-[36px] items-center gap-[28px] border border-t-0 border-(--tbl-border) bg-(--tbl-header-bg) px-[8px] text-[15px]">
          <span class="font-semibold">合计</span>
          <span class="inline-flex items-baseline gap-[6px]">
            <span class="text-[14px] text-black/60">数量</span>
            <span class="font-semibold tabular-nums">{{ qtyText(qtyTotal) }}</span>
          </span>
          <span class="inline-flex items-baseline gap-[6px]">
            <span class="text-[14px] text-black/60">金额</span>
            <span class="font-semibold tabular-nums">{{ money(netAmount) }}</span>
          </span>
          <span class="inline-flex items-baseline gap-[6px]">
            <span class="text-[14px] text-black/60">税额</span>
            <span class="font-semibold tabular-nums">{{ money(taxTotalText) }}</span>
          </span>
          <span
            v-if="hasReturned"
            class="ml-auto text-[13px] text-black/45"
          >
            已退 {{ qtyText(detail.returnedQty!) }} 件
          </span>
        </div>
      </section>

      <!-- ③ 金额区（收据式，左 420px 与开单页结算区同起点） -->
      <section class="border-t border-(--tbl-border) px-[24px] py-[18px]">
        <div class="w-[420px]">
          <div
            v-if="hasDiscount"
            class="mt-[10px] flex items-baseline gap-[12px]"
          >
            <span class="w-[84px] flex-none text-[13px] text-black/60">折前价税合计</span>
            <span class="tabular-nums">{{ money(grossAmount) }}</span>
          </div>
          <div
            v-if="hasDiscount"
            class="mt-[10px] flex items-baseline gap-[12px]"
          >
            <span class="w-[84px] flex-none text-[13px] text-black/60">整单优惠</span>
            <span class="tabular-nums">−{{ money(detail.discountAmount) }}</span>
          </div>
          <div class="mt-[10px] flex items-baseline gap-[12px]">
            <span class="w-[84px] flex-none text-[13px] text-black/60">应收合计</span>
            <span class="text-[28px] font-semibold leading-[1.2] tabular-nums">
              {{ money(detail.totalAmount) }}
            </span>
            <span
              v-if="hasTax"
              class="text-[12px] text-black/60"
            >
              （商品 {{ money(netAmount) }} ｜ 税钱 {{ money(taxTotalText) }}）
            </span>
          </div>
          <div class="mt-[12px] border-t border-(--tbl-border)" />
          <div class="mt-[10px] flex items-baseline gap-[12px]">
            <span class="w-[84px] flex-none text-[13px] text-black/60">已收</span>
            <span class="tabular-nums">{{ money(detail.paidAmount) }}</span>
            <span
              v-if="unpaid"
              class="rounded-[3px] border border-[#f4c0c8] bg-[#fdf0ef] px-[8px] text-[12px] leading-[18px] text-[color:var(--color-error)]"
            >
              挂账
            </span>
          </div>
          <div
            v-if="unpaid"
            class="mt-[10px] flex items-baseline gap-[12px]"
          >
            <span class="w-[84px] flex-none text-[13px] text-black/60">未收</span>
            <span class="tabular-nums text-[color:var(--color-error)]">
              {{ money(unpaidText) }}
            </span>
            <span class="text-[12px] text-black/60">挂该客户应收（FIFO 核销中）</span>
          </div>
          <div class="mt-[10px] flex items-baseline gap-[12px]">
            <span class="w-[84px] flex-none text-[13px] text-black/60">收款状态</span>
            <span :class="unpaid ? 'text-[color:var(--color-error)]' : ''">
              {{ SALES_PAYMENT_STATUS_NAMES[detail.paymentStatus] }}
            </span>
          </div>
        </div>
      </section>

      <!-- ④ 双栏：开票信息 ｜ 关联退货单 -->
      <section class="flex border-t border-(--tbl-border)">
        <div class="flex-[1.1] px-[24px] py-[18px]">
          <h4 class="mb-[10px] text-[14px] font-semibold">
            开票信息
            <span
              v-if="detail.canEdit"
              class="ml-[12px] cursor-pointer text-[13px] font-normal text-[color:var(--color-primary)]"
              @click="invoiceModalOpen = true"
            >
              {{ hasInvoice ? '补录 / 修改开票' : '补录开票' }}
            </span>
          </h4>
          <div class="flex flex-wrap gap-x-[28px] gap-y-[6px] text-[13px]">
            <span>
              <span class="mr-[6px] text-black/45">发票类型</span>
              {{ SALES_INVOICE_TYPE_NAMES[detail.invoiceType] }}
            </span>
            <span class="inline-flex items-center gap-[6px]">
              <span class="text-black/45">状态</span>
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
                class="text-black/45"
              >未开票</span>
            </span>
          </div>
          <div class="mt-[8px] flex flex-wrap gap-x-[28px] gap-y-[6px] text-[13px]">
            <span>
              <span class="mr-[6px] text-black/45">发票号</span>
              <span class="tabular-nums">{{ detail.invoiceNo ?? '—' }}</span>
            </span>
            <span>
              <span class="mr-[6px] text-black/45">开票日期</span>
              <span class="tabular-nums">{{ detail.invoiceDate ?? '—' }}</span>
            </span>
          </div>
          <span
            class="mt-[10px] block cursor-pointer text-[13px] text-[color:var(--color-primary)]"
            @click="onCopySheet"
          >
            复制开票清单
          </span>
        </div>
        <div class="flex-1 border-l border-(--tbl-border) px-[24px] py-[18px]">
          <h4 class="mb-[10px] text-[14px] font-semibold">
            关联退货单
          </h4>
          <table
            v-if="relatedReturns.length"
            class="doc-table"
          >
            <colgroup>
              <col style="width: 34%">
              <col style="width: 22%">
              <col style="width: 15%">
              <col style="width: 15%">
              <col style="width: 14%">
            </colgroup>
            <thead>
              <tr>
                <th>退货单号</th>
                <th>日期</th>
                <th class="num">
                  退回
                </th>
                <th class="num">
                  换出
                </th>
                <th class="num">
                  差价
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="r in relatedReturns"
                :key="r.id"
              >
                <td class="tabular-nums">
                  {{ r.returnNo }}
                </td>
                <td class="tabular-nums">
                  {{ r.createdAt.slice(0, 10) }}
                </td>
                <td class="num">
                  {{ money(r.returnAmount) }}
                </td>
                <td class="num">
                  {{ money(r.exchangeAmount) }}
                </td>
                <td
                  class="num"
                  :class="diffClass(r.diffAmount)"
                >
                  {{ money(r.diffAmount) }}
                </td>
              </tr>
            </tbody>
          </table>
          <span
            v-else
            class="block py-[8px] text-[13px] text-black/45"
          >暂无</span>
        </div>
      </section>
    </div>

    <div
      v-else-if="isError"
      class="flex items-center justify-center gap-[12px] py-[80px] text-[14px] text-black/45"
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
