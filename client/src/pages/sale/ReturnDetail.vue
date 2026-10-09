<script setup lang="ts">
// 退货单详情页（3.3；2026-10-09 随退货三件套落地，形态对齐销售单详情）：单 sheet +
// 分割线分区——①单头 ②明细 ProTable + 合计条 ③金额区（退款金额大字 + 税钱拆分注记）
// + 底部操作栏（打印退货凭证/作废）。页签以 fullPath 成签，KeepAlive 共享实例按路由参数重取
defineOptions({ name: 'SaleReturnDetail' });
import { NButton, NTag, NSpin } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { saleReturnApi } from '@/api/sales';
import { confirmWarning, toastSuccess } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';
import { markReturnPrinted } from '@/utils/print/mark-printed';
import { money } from '@/utils/format';
import { cmpMoney, subText, sumText } from '@/utils/money';
import DocShell from '@/components/shells/DocShell.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProSummarySegment } from '@/components/ui/pro-table';

const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');

const returnId = computed(() => Number(route.params.id));
const idValid = computed(() => Number.isFinite(returnId.value) && returnId.value > 0);

const { data: detail, isFetching, isError } = useQuery({
  queryKey: ['sale', 'return', 'detail', returnId],
  queryFn: () => saleReturnApi.saleReturnDetail({ id: returnId.value }),
  enabled: idValid,
});

// 明细列（2026-10-09 快照落地后与销售明细同族：#/商品名称/编码/规格/单位/数量/退回单价/
// 税率/税额/金额；空快照由服务端回退档案值，空位显示 —；弱值降噪经槽位降档——税率 0/
// 税额 0 是"有值但无业务含义"的默认值）
const dash = (v: unknown) => (v == null || v === '' ? '—' : String(v));
const itemColumns: ProColumn[] = [
  { key: 'productName', title: '商品名称', minWidth: 180 },
  { key: 'productCode', title: '编码', width: 100, format: (r) => dash(r.productCode) },
  { key: 'spec', title: '规格型号', width: 130, format: (r) => dash(r.spec) },
  { key: 'unitName', title: '单位', width: 60, align: 'center', format: (r) => dash(r.unitName) },
  { key: 'qty', title: '数量', width: 90, align: 'right' },
  { key: 'unitPrice', title: '退回单价', width: 100, align: 'right', format: (r) => money(r.unitPrice as string) },
  { key: 'taxRate', title: '税率', width: 80, align: 'right', slot: 'taxRate' },
  { key: 'taxAmount', title: '税额', width: 100, align: 'right', slot: 'taxAmount' },
  { key: 'amount', title: '金额', width: 110, align: 'right', format: (r) => money(r.amount as string) },
];

// 退款金额拆分（开票参考同源口径的展示派生）：不含税净额 = 退款 − Σ行税额
const taxTotal = computed(() => sumText(...(detail.value?.items ?? []).map((i) => i.taxAmount)));
const netTotal = computed(() =>
  detail.value != null ? subText(detail.value.returnAmount, taxTotal.value) : '0.00',
);
const hasTax = computed(() => cmpMoney(taxTotal.value, '0') > 0);

const qtyTotal = computed(() => sumText(...(detail.value?.items ?? []).map((i) => i.qty)));
const itemSummary = computed<ProSummarySegment[]>(() => [
  { label: '数量', value: String(Number(qtyTotal.value)) },
  { label: '金额', value: money(sumText(...(detail.value?.items ?? []).map((i) => i.amount))) },
  { label: '税额', value: money(taxTotal.value) },
]);

// ---- 操作：打印（completed 才有凭证意义；开页即回写打印状态，意图口径）/ 作废（管理员） ----
function onPrint() {
  if (detail.value == null) return;
  window.open(`/sale/return/print/${detail.value.id}`, '_blank');
  markReturnPrinted(detail.value.id);
}

const { mutate: cancelMutate } = useMutation({
  mutationFn: (id: number) => saleReturnApi.saleReturnCancel({ id, cancelReason: null }),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

function onCancel() {
  if (detail.value == null) return;
  const id = detail.value.id;
  confirmWarning({
    title: '作废退货单',
    content: '作废后已回增的库存将被反向扣回，不可恢复。确认作废？',
    okText: '确认作废',
    onConfirm: () =>
      new Promise<void>((resolve, reject) => {
        cancelMutate(id, { onSuccess: () => resolve(), onError: reject });
      }),
  });
}
</script>

<template>
  <doc-shell
    content-class="px-5 pt-5 pb-6"
    actions-align="end"
  >
    <div v-if="detail">
      <!-- ① 单头 -->
      <section class="px-6 py-4">
        <div class="flex flex-wrap items-center gap-x-[36px] gap-y-2.5">
          <span class="text-[20px] font-semibold leading-none tabular-nums">{{ detail.returnNo }}</span>
          <n-tag
            :type="detail.status === 'completed' ? 'success' : 'default'"
            size="small"
            :bordered="false"
          >
            {{ detail.status === 'completed' ? '已确认' : '已作废' }}
          </n-tag>
        </div>
        <div class="mt-3 flex flex-wrap gap-x-[36px] gap-y-2 text-sm">
          <span>
            <span class="mr-2 text-weak">客户</span>
            <span class="tabular-nums">{{ detail.customerName ?? '散客' }}</span>
          </span>
          <span>
            <span class="mr-2 text-weak">退货日期</span>
            <span class="tabular-nums">{{ detail.returnDate }}</span>
          </span>
          <span v-if="detail.salesOrderNo != null">
            <span class="mr-2 text-weak">原销售单</span>
            <n-button
              text
              type="primary"
              size="small"
              @click="router.push(`/sale/detail/${detail.salesOrderId}`)"
            >
              {{ detail.salesOrderNo }}
            </n-button>
          </span>
          <span v-else>
            <span class="mr-2 text-weak">原销售单</span>无单退货
          </span>
          <span>
            <span class="mr-2 text-weak">经办人</span>{{ detail.operatorName }}
          </span>
          <span>
            <span class="mr-2 text-weak">制单时间</span>
            <span class="tabular-nums">{{ detail.createdAt }}</span>
          </span>
        </div>
      </section>

      <!-- ② 明细 + 合计条（display 最小配置；表区封顶 9 行同销售详情口径，表内滚动） -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="detail-items-cap">
          <pro-table
            row-key="id"
            caption="退货明细"
            :columns="itemColumns"
            :data="detail.items"
            :loading="isFetching"
            :column-settings="false"
            :show-index="true"
            :pagination="false"
            :summary="itemSummary"
            summary-label="合计"
          >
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

      <!-- ③ 金额区（与销售详情同构：退款金额大字 + 税钱拆分注记 + 备注） -->
      <section class="border-t border-(--tbl-border) px-6 py-4">
        <div class="w-[420px]">
          <div class="mt-2.5 flex items-baseline gap-3">
            <span class="w-[84px] flex-none text-sm text-muted">退款金额</span>
            <span class="text-3xl font-semibold leading-[1.2] tabular-nums">
              {{ money(detail.returnAmount) }}
            </span>
            <span
              v-if="hasTax"
              class="text-xs text-muted"
            >
              （商品 {{ money(netTotal) }} ｜ 税钱 {{ money(taxTotal) }}）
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
    </div>

    <div
      v-else-if="isError"
      class="flex items-center justify-center gap-3 py-[80px] text-base text-weak"
    >
      单据不存在或已被删除
      <n-button
        size="small"
        @click="router.push('/sale/return-list')"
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

    <template
      v-if="detail && (detail.canCancel || detail.status === 'completed')"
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
        @click="onPrint"
      >
        打印退货凭证
      </n-button>
    </template>
  </doc-shell>
</template>

<style scoped>
/* 明细表封顶（与销售详情同一口径）：正好 9 行，超长单金额区仍一屏可达，表内滚动 */
.detail-items-cap :deep(.pt-root) {
  height: auto;
  /* (表头 + 9 行) × 40 + 合计条 36 + 表格岛边框 2 = 438 */
  max-height: 438px;
}
</style>
