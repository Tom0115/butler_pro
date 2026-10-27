<script setup lang="ts">
import { NButton, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import { computed, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CustomerDto, OpeningDebtDto } from '@butler/api-contracts';
import { CUSTOMER_STATUS, CUSTOMER_STATUS_NAMES, SALES_ORDER_STATUS_NAMES } from '@butler/api-contracts';
import { money } from '@/utils/format';
import { customerApi } from '@/api/customer';
import { fundApi } from '@/api/fund';
import { SALES_STATUS_COLOR } from '@/utils/status-color';
import { usePermission } from '@/composables/use-permission';
import dayjs from 'dayjs';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { toastSuccess } from '@/api/toast';
import OpeningDebtModal from '@/components/domain/OpeningDebtModal.vue';
defineOptions({ name: 'CustomerDetailDrawer' });

/** 客户详情抽屉：档案展示 + 交易概况（360 视图，2026-09-24）+ 资金往来（2026-10-13
 *  资金往来回归：余额/FIFO 推定/时序；2026-10-15 上生产补齐：六格含优惠/期初 +
 *  期初欠款子区（仅管理员录入/作废））+ 编辑跳独立表单页 */
const props = defineProps<{ detailRow: CustomerDto | null }>();
const emit = defineEmits<{ close: []; edit: [row: CustomerDto]; payment: [row: CustomerDto] }>();
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canFund = has('fund.manage');
const canOpening = has('fund.opening');

function dash(v: string | null | undefined): string {
  return v || '—';
}

// 交易概况：累计成交/近期单据——纯读侧聚合，抽屉打开即查
const { data: stats } = useQuery({
  queryKey: computed(() => ['customer', 'stats', props.detailRow?.id]),
  queryFn: () => customerApi.customerStats({ id: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

// 资金往来（2026-10-13）：余额 + 赊账单 FIFO 推定 + 时序——余额是权威数字，
// 单据级"已结清"是按收款先后的展示推定
const { data: ledger } = useQuery({
  queryKey: computed(() => ['fund', 'ledger', props.detailRow?.id]),
  queryFn: () => fundApi.customerLedger({ customerId: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

// 期初欠款（2026-10-15）：仅管理员可见的建账子区——录入 + 本客户期初单列表 + 作废
const { data: openingList } = useQuery({
  queryKey: computed(() => ['fund', 'opening', props.detailRow?.id]),
  queryFn: () => fundApi.openingList({ customerId: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null && canOpening),
});
const openingModalShow = ref(false);
function openOpeningModal() {
  openingModalShow.value = true;
}

/** 对账单（2026-10-15）：跳 A4 打印页，默认带本月期间 */
function openStatement() {
  if (!props.detailRow) return;
  const from = dayjs().startOf('month').format('YYYY-MM-DD');
  const to = dayjs().format('YYYY-MM-DD');
  router.push({ path: '/customer/statement', query: { customerId: String(props.detailRow.id), from, to } });
  emit('close');
}
const { mutate: cancelOpeningMutate } = useMutation({
  mutationFn: (input: { id: number; cancelReason: string | null }) => fundApi.openingCancel(input),
  onSuccess: () => {
    toastSuccess('已作废');
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
  },
});
function onCancelOpening(row: OpeningDebtDto) {
  confirmWithReason({
    title: '作废期初欠款',
    content: `确认作废期初欠款 ${row.debtNo}？客户余额将回滚这笔期初（${money(row.amount)}）。`,
    placeholder: '作废理由（可不填）',
    okText: '确认作废',
    required: false,
    onConfirm: (reason) =>
      new Promise<void>((resolve, reject) => {
        cancelOpeningMutate({ id: row.id, cancelReason: reason || null }, { onSuccess: () => resolve(), onError: reject });
      }),
  });
}

const EVENT_KIND_TEXT: Record<string, string> = { sale: '赊账销售', saleReturn: '赊账退货', payment: '收款', opening: '期初欠款' };
function statusTag(status: string): { type: 'success' | 'warning' | 'default'; text: string } {
  if (status === 'settled') return { type: 'success', text: '已结清' };
  if (status === 'partial') return { type: 'warning', text: '部分收款' };
  return { type: 'default', text: '未收' };
}
</script>

<template>
  <n-drawer
    :show="detailRow != null"
    :width="520"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content>
      <template #header>
        <span>客户详情</span>
      </template>
      <template v-if="detailRow">
        <h5 class="mb-2 text-lg font-semibold">
          基础信息
        </h5>
        <n-descriptions
          size="small"
          :column="1"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="客户名称">
            {{ detailRow.name }}
            <n-tag
              size="small"
              :bordered="false"
              :type="detailRow.status === CUSTOMER_STATUS.ENABLED ? 'success' : 'default'"
              class="ml-2"
            >
              {{ CUSTOMER_STATUS_NAMES[detailRow.status] }}
            </n-tag>
          </n-descriptions-item>
          <n-descriptions-item label="联系人">
            {{ dash(detailRow.contact) }}
          </n-descriptions-item>
          <n-descriptions-item label="联系电话">
            {{ dash(detailRow.phone) }}
          </n-descriptions-item>
          <n-descriptions-item label="邮箱">
            {{ dash(detailRow.email) }}
          </n-descriptions-item>
          <n-descriptions-item label="联系地址">
            {{ dash(detailRow.address) }}
          </n-descriptions-item>
        </n-descriptions>

        <h5 class="mt-4 mb-2 text-lg font-semibold">
          辅助信息
        </h5>
        <n-descriptions
          size="small"
          :column="1"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="微信号">
            {{ dash(detailRow.wechat) }}
          </n-descriptions-item>
          <n-descriptions-item label="客户税号">
            {{ dash(detailRow.taxNo) }}
          </n-descriptions-item>
          <n-descriptions-item label="开户银行">
            {{ dash(detailRow.bankName) }}
          </n-descriptions-item>
          <n-descriptions-item label="银行账号">
            {{ dash(detailRow.bankAccount) }}
          </n-descriptions-item>
          <n-descriptions-item label="备注">
            {{ dash(detailRow.remark) }}
          </n-descriptions-item>
        </n-descriptions>

        <!-- 交易概况：累计成交 + 近期单据 -->
        <h5 class="mt-4 mb-2 text-lg font-semibold">
          交易概况
        </h5>
        <n-descriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="累计成交">
            {{ stats ? `${stats.orderCount} 单 · ${money(stats.totalAmount)}` : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="最近成交">
            {{ stats ? (stats.lastSaleDate ?? '从未成交') : '…' }}
          </n-descriptions-item>
        </n-descriptions>

        <!-- 近期单据：发现入口在画像，单号直达销售单详情页（操作终点收口） -->
        <h5 class="mt-4 mb-2 text-lg font-semibold">
          近期单据
        </h5>
        <div
          v-if="stats?.recentOrders.length"
          class="flex flex-col gap-1.5 rounded-md border border-line px-3 py-3"
        >
          <div
            v-for="o in stats.recentOrders"
            :key="o.id"
            class="flex cursor-pointer items-center gap-2.5 text-sm"
            @click="router.push(`/sale/detail/${o.id}`); emit('close')"
          >
            <span class="whitespace-nowrap text-weak">{{ o.saleDate }}</span>
            <span class="whitespace-nowrap text-primary">{{ o.orderNo }}</span>
            <n-tag
              size="small"
              :bordered="false"
              :type="SALES_STATUS_COLOR[o.status]"
            >
              {{ SALES_ORDER_STATUS_NAMES[o.status] }}
            </n-tag>
            <span class="ml-auto tabular-nums">{{ money(o.totalAmount) }}</span>
          </div>
        </div>
        <div
          v-else
          class="rounded-md border border-line px-3 py-3 text-sm text-weak"
        >
          暂无单据
        </div>

        <!-- 资金往来（2026-10-13）：余额权威 + 赊账单 FIFO 推定 + 时序 -->
        <h5 class="mt-4 mb-2 flex items-center justify-between text-lg font-semibold">
          <span>资金往来</span>
          <span class="inline-flex gap-1.5">
            <n-button
              size="tiny"
              secondary
              @click="openStatement"
            >
              对账单
            </n-button>
            <n-button
              v-if="canFund && detailRow.status === CUSTOMER_STATUS.ENABLED"
              size="tiny"
              type="primary"
              @click="emit('payment', detailRow)"
            >
              记收款
            </n-button>
          </span>
        </h5>
        <n-descriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="欠款余额">
            <span
              class="tabular-nums font-semibold"
              :class="ledger && !ledger.balance.startsWith('-') && ledger.balance !== '0.00' ? 'text-error' : ''"
            >
              {{ ledger ? money(ledger.balance) : '…' }}
            </span>
          </n-descriptions-item>
          <n-descriptions-item label="赊账应收">
            {{ ledger ? money(ledger.creditSales) : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="赊账退货">
            {{ ledger ? money(ledger.creditReturns) : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="累计收款">
            {{ ledger ? money(ledger.received) : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="累计优惠">
            {{ ledger ? money(ledger.totalWriteOff) : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="期初欠款">
            {{ ledger ? money(ledger.totalOpening) : '…' }}
          </n-descriptions-item>
        </n-descriptions>

        <!-- 期初欠款（2026-10-15，仅管理员）：存量老账建账——录入/作废留痕 -->
        <div
          v-if="canOpening"
          class="mt-2"
        >
          <div class="mb-1.5 flex items-center justify-between">
            <span class="text-xs text-muted">期初欠款（上线老账）</span>
            <n-button
              size="tiny"
              type="primary"
              secondary
              @click="openOpeningModal"
            >
              录入
            </n-button>
          </div>
          <div
            v-if="openingList?.list.length"
            class="flex flex-col gap-1.5 rounded-md border border-line px-3 py-3"
          >
            <div
              v-for="o in openingList.list"
              :key="o.id"
              class="flex items-center gap-2.5 text-sm"
            >
              <span class="whitespace-nowrap text-weak">{{ o.debtDate }}</span>
              <span
                class="whitespace-nowrap"
                :class="o.status === 'completed' ? 'text-primary' : 'text-faint line-through'"
              >{{ o.debtNo }}</span>
              <n-tag
                size="small"
                :bordered="false"
                :type="o.status === 'completed' ? 'success' : 'default'"
              >
                {{ o.status === 'completed' ? '有效' : '已作废' }}
              </n-tag>
              <span class="ml-auto tabular-nums">{{ money(o.amount) }}</span>
              <n-button
                v-if="o.canCancel"
                text
                type="error"
                size="tiny"
                @click="onCancelOpening(o)"
              >
                作废
              </n-button>
            </div>
          </div>
          <div
            v-else
            class="rounded-md border border-line px-3 py-2 text-xs text-faint"
          >
            暂无期初欠款（存量老账在此建账）
          </div>
        </div>

        <!-- 赊账单 FIFO 推定（零存储纯展示；余额才是权威数字） -->
        <div
          v-if="ledger?.orders.length"
          class="mt-2 flex flex-col gap-1.5 rounded-md border border-line px-3 py-3"
        >
          <div
            v-for="o in ledger.orders"
            :key="o.id"
            class="flex cursor-pointer items-center gap-2.5 text-sm"
            @click="router.push(`/sale/detail/${o.id}`); emit('close')"
          >
            <span class="whitespace-nowrap text-weak">{{ o.saleDate }}</span>
            <span class="whitespace-nowrap text-primary">{{ o.orderNo }}</span>
            <n-tag
              size="small"
              :bordered="false"
              :type="statusTag(o.status).type"
            >
              {{ statusTag(o.status).text }}
            </n-tag>
            <span
              v-if="o.status === 'partial'"
              class="text-xs text-warning"
            >
              已收 {{ money(o.covered) }}/{{ money(o.totalAmount) }}
            </span>
            <span class="ml-auto tabular-nums">{{ money(o.totalAmount) }}</span>
          </div>
        </div>

        <!-- 往来时序（赊账销售/退货/收款 合一账本，余额递推可复算） -->
        <div
          v-if="ledger?.events.length"
          class="mt-2 flex flex-col gap-1.5 rounded-md border border-line px-3 py-3"
        >
          <div
            v-for="(e, i) in ledger.events"
            :key="`${e.kind}-${e.refId}`"
            class="flex items-center gap-2.5 text-sm"
          >
            <span class="whitespace-nowrap text-weak">{{ e.date }}</span>
            <span class="whitespace-nowrap text-muted">{{ EVENT_KIND_TEXT[e.kind] }}</span>
            <span class="whitespace-nowrap text-primary">{{ e.refNo }}</span>
            <span
              class="ml-auto tabular-nums"
              :class="e.amount.startsWith('-') ? 'text-error' : 'text-success'"
            >
              {{ e.amount.startsWith('-') ? '' : '+' }}{{ money(e.amount) }}
            </span>
            <span class="w-[90px] text-right tabular-nums text-weak">
              {{ ledger.events[i]!.runningBalance }}
            </span>
          </div>
        </div>
        <div
          v-else
          class="mt-2 rounded-md border border-line px-3 py-3 text-sm text-weak"
        >
          暂无赊账往来（现结客户不进往来账）
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button @click="emit('close')">
            关闭
          </n-button>
          <n-button
            v-if="detailRow"
            type="primary"
            @click="emit('edit', detailRow)"
          >
            编辑
          </n-button>
        </div>
      </template>
    </n-drawer-content>

    <opening-debt-modal
      v-model:show="openingModalShow"
      :customer-id="detailRow?.id ?? null"
      :customer-name="detailRow?.name ?? null"
      @saved="() => queryClient.invalidateQueries({ queryKey: ['fund'] })"
    />
  </n-drawer>
</template>
