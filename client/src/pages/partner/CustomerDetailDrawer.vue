<script setup lang="ts">
import { NButton, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { CustomerDto } from '@butler/api-contracts';
import { SALES_ORDER_STATUS_NAMES } from '@butler/api-contracts';
import { money } from '@/utils/format';
import { partnerApi } from '@/api/partner';
import { fundApi } from '@/api/fund';
import { SALES_STATUS_COLOR } from '@/pages/sale/constants';
import { usePermission } from '@/composables/use-permission';
defineOptions({ name: 'CustomerDetailDrawer' });

/** 客户详情抽屉：档案展示 + 交易概况（360 视图，2026-09-24）+ 资金往来（2026-10-13
 *  资金往来回归：余额/FIFO 推定/时序）+ 编辑跳独立表单页 */
const props = defineProps<{ detailRow: CustomerDto | null }>();
const emit = defineEmits<{ close: []; edit: [row: CustomerDto]; payment: [row: CustomerDto] }>();
const router = useRouter();
const { has } = usePermission();
const canFund = has('fund.manage');

function dash(v: string | null | undefined): string {
  return v || '—';
}

// 交易概况：累计成交/近期单据——纯读侧聚合，抽屉打开即查
const { data: stats } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'stats', props.detailRow?.id]),
  queryFn: () => partnerApi.customerStats({ id: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

// 资金往来（2026-10-13）：余额 + 赊账单 FIFO 推定 + 时序——余额是权威数字，
// 单据级"已结清"是按收款先后的展示推定
const { data: ledger } = useQuery({
  queryKey: computed(() => ['fund', 'ledger', props.detailRow?.id]),
  queryFn: () => fundApi.customerLedger({ customerId: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

const EVENT_KIND_TEXT: Record<string, string> = { sale: '赊账销售', saleReturn: '赊账退货', payment: '收款' };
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
              :type="detailRow.status === 'enabled' ? 'success' : 'default'"
              class="ml-2"
            >
              {{ detailRow.status === 'enabled' ? '启用' : '停用' }}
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
          <n-button
            v-if="canFund && detailRow.status === 'enabled'"
            size="tiny"
            type="primary"
            @click="emit('payment', detailRow)"
          >
            记收款
          </n-button>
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
        </n-descriptions>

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
  </n-drawer>
</template>
