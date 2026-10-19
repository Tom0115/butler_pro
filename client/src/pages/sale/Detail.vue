<script setup lang="ts">
// 销售单详情页（3.2，2026-09-28 落地，替代 SalesDetailDrawer 窄抽屉）：单 sheet + 分割线分区——
// ①单头 ②明细 ProTable + 合计条（2026-10-07 doc-table 退役，统一唯一表格物种） ③金额区（收据式左 420px，与开单页结算区同起点）
// ④双栏（开票信息｜关联退货单）+ 底部操作栏（编辑/打印/开票/退货/作废，口径与列表行内一致）
defineOptions({ name: 'SaleDetail' });
import { NButton, NTag, NSpin } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  SALES_ORDER_STATUS_NAMES,
} from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { toastSuccess, toastWarning } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';
import { copyText } from '@/utils/clipboard';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { markSalePrinted } from '@/utils/print/mark-printed';
import { money } from '@/utils/format';
import { cmpMoney, sumText } from '@/utils/money';
import DocShell from '@/components/shells/DocShell.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProSummarySegment } from '@/components/ui/pro-table';
import { SALES_STATUS_COLOR } from './constants';
import { qtyText, saleItemColumns } from './panes/item-columns';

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

// 已退数量走 detail.returnedQty（"本单已退 X 件"注记，与合计条同框——只统计关联本单的
// 退货，散退（不关联原单）不计入，是参考值非全量，2026-10-10 灵活退货模型口径）；
// 关联退货单列表区域已下线（2026-10-08 用户定稿——退货台账在销售退货页，详情页不重复）

// 数量合计（明细 12 列与合计条取共享 item-columns 的 qtyText）
const qtyTotal = computed(() => sumText(...(detail.value?.items ?? []).map((i) => i.qty)));
// 合计条金额/税额取开票参考同源拆分（不含税净额 / 税额），amountWithTax 即应收
const netAmount = computed(() => detail.value?.invoiceSummary?.netAmount ?? '0.00');
const taxTotalText = computed(
  () => detail.value?.invoiceSummary?.taxAmount ?? detail.value?.taxTotal ?? '0.00',
);

// 明细 12 列（2026-10-07 提为共享 item-columns——与列表底窗同族同源；弱值降噪
// 经槽位降档：折扣率 100/税率 0/税额 0 是"有值但无业务含义"的默认值）
const itemColumns = saleItemColumns();
const itemSummary = computed<ProSummarySegment[]>(() => [
  { label: '数量', value: qtyText(qtyTotal.value) },
  { label: '金额', value: money(netAmount.value) },
  { label: '税额', value: money(taxTotalText.value) },
]);

// 整单优惠（C7）：totalAmount 为折后净额（应收 = Σ行(金额+税额) − 优惠），折前 = 净额 + 优惠；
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

// ---- 操作（与列表行内同口径：作废仅管理员；编辑/开票 canEdit；打印/退货 completed） ----
const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string | null }) => salesApi.salesCancel(args),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

// 作废（2026-10-10 定稿：理由恢复为可填可不填——填了随操作日志留痕并在单头展示）
function onCancel() {
  if (detail.value == null) return;
  const id = detail.value.id;
  confirmWithReason({
    title: '作废销售单',
    content: '作废后整单回滚库存，不可恢复。',
    placeholder: '作废理由（可不填）',
    okText: '确认作废',
    required: false,
    onConfirm: (reason) =>
      new Promise<void>((resolve, reject) => {
        cancelMutate({ id, cancelReason: reason || null }, { onSuccess: () => resolve(), onError: reject });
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

// 开票标记（2026-10-08 标记终版）：链接点即切换（布尔位不值得弹窗）；复制清单 = 服务端
// 组好的交接文本发会计
const { mutate: invoiceMutate } = useMutation({
  mutationFn: (args: { invoiced: boolean }) =>
    salesApi.salesInvoiceUpdate({
      id: detail.value!.id,
      invoiced: args.invoiced,
      expectedUpdatedAt: detail.value!.updatedAt,
    }),
  onSuccess: (d) => {
    toastSuccess(d.invoiceStatus === 'invoiced' ? '已标记开票' : '已取消开票标记');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
  },
});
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
    <!-- 全幅单据页（2026-10-08 用户定稿：居中卡片 max-w-doc 退役，内容撑满内容区，
         分区靠分割线不再靠卡片框） -->
    <div v-if="detail">
      <!-- ① 单头（2026-10-08 定稿：制单时间并入信息行、作废原因展示随原因录入退役） -->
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
          <!-- 作废原因（2026-10-10 理由恢复可选填，有值才展示） -->
          <span
            v-if="detail.status === 'cancelled' && detail.cancelReason"
            class="text-sm text-error"
          >作废原因：{{ detail.cancelReason }}</span>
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
            <span class="mr-2 text-weak">业务员</span>{{ detail.creatorName }}
          </span>
          <span>
            <span class="mr-2 text-weak">制单时间</span>
            <span class="tabular-nums">{{ detail.createdAt }}</span>
          </span>
        </div>
      </section>

      <!-- ② 明细 + 合计条（ProTable display 最小配置；合计与旧焊接条同值：数量/金额/税额 + 本单已退 X 件注记）。
           表区封顶正好 9 行（同列表底窗口径）——超长单金额区/开票信息仍一屏可达，表内滚动 -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="detail-items-cap">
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
            :summary-note="hasReturned ? `本单已退 ${qtyText(detail.returnedQty!)} 件` : undefined"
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
        </div>
      </section>

      <!-- ③ 金额区（2026-10-08 定稿：与开单页同序 原价→优惠→应收合计→备注） -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="w-[420px]">
          <div class="mt-2.5 flex items-baseline gap-3">
            <span class="w-[84px] flex-none text-sm text-muted">原价</span>
            <span class="tabular-nums">{{ money(grossAmount) }}</span>
          </div>
          <div
            v-if="hasDiscount"
            class="mt-2.5 flex items-baseline gap-3"
          >
            <span class="w-[84px] flex-none text-sm text-muted">优惠</span>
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
          <div
            v-if="detail.remark"
            class="mt-2.5 flex items-baseline gap-3"
          >
            <span class="w-[84px] flex-none text-sm text-muted">备注</span>
            <span>{{ detail.remark }}</span>
          </div>
        </div>
      </section>

      <!-- ④ 开票信息（2026-10-08 定稿：关联退货单区域下线，独占一行） -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <h4 class="mb-2.5 text-base font-semibold">
          开票信息
          <span
            v-if="detail.canEdit"
            class="ml-3 cursor-pointer text-sm font-normal text-primary"
            @click="invoiceMutate({ invoiced: detail.invoiceStatus !== 'invoiced' })"
          >
            {{ detail.invoiceStatus === 'invoiced' ? '取消开票标记' : '标记已开票' }}
          </span>
        </h4>
        <div class="flex flex-wrap items-center gap-x-[28px] gap-y-1.5 text-sm">
          <span class="inline-flex items-center gap-1.5">
            <span class="text-weak">状态</span>
            <n-tag
              v-if="detail.invoiceStatus === 'invoiced'"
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
          <span
            class="cursor-pointer text-primary"
            @click="onCopySheet"
          >
            复制开票清单
          </span>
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

    <!-- 底部操作栏（2026-10-08 修正）：容器级显隐——按钮条件取或（作废行的复制开单
         2026-10-08 起也在其内），无任何可显按钮则整个 actions 区域不出 -->
    <template
      v-if="
        detail &&
          ((detail.canCancel && canVoid) ||
            detail.status === 'completed' ||
            detail.status === 'cancelled' ||
            detail.canEdit)
      "
      #actions
    >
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
        @click="router.push(`/sale/return-create?from=${detail!.id}`)"
      >
        退货
      </n-button>
      <!-- 复制开单（2026-10-08 定稿）：老客重复购买同款货 / 错单作废重开——作废单也放行
           （与列表操作列同口径，作废行的唯一动作） -->
      <n-button
        v-if="detail?.status === 'completed' || detail?.status === 'cancelled'"
        @click="router.push(`/sale/pos?copyFrom=${detail!.id}`)"
      >
        复制开单
      </n-button>
      <n-button
        v-if="detail?.canEdit"
        @click="invoiceMutate({ invoiced: detail!.invoiceStatus !== 'invoiced' })"
      >
        {{ detail!.invoiceStatus === 'invoiced' ? '取消开票标记' : '标记已开票' }}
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
        @click="router.push(`/sale/pos?edit=${detail!.id}`)"
      >
        修改
      </n-button>
    </template>
  </doc-shell>
</template>

<style scoped>
/* 明细表封顶（2026-10-08 定稿）：正好 9 行，与列表底窗同一口径——超长单（如 50 行
   大单）金额区/开票信息仍一屏可达，表内滚动；直接给定值在 pt-root 上（撤它默认的
   height:100%"容器给多高填多高"锚——宿主自身不定高时百分比封顶无效，内容会被
   裁剪而非滚动，实测踩过） */
.detail-items-cap :deep(.pt-root) {
  height: auto;
  /* (表头 + 9 行) × 40 + 合计条 36 + 表格岛边框 2 = 438 */
  max-height: 438px;
}
</style>
