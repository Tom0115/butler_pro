<script setup lang="ts">
import { NButton, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { CustomerDto } from '@butler/api-contracts';
import { SALES_ORDER_STATUS_NAMES } from '@butler/api-contracts';
import { money } from '@/utils/format';
import { partnerApi } from '@/api/partner';
import { SALES_STATUS_COLOR } from '@/pages/sale/constants';
defineOptions({ name: 'CustomerDetailDrawer' });

/** 客户详情抽屉：档案展示 + 交易概况（360 视图，2026-09-24）+ 编辑跳独立表单页 */
const props = defineProps<{ detailRow: CustomerDto | null }>();
const emit = defineEmits<{ close: []; edit: [row: CustomerDto] }>();
const router = useRouter();

function dash(v: string | null | undefined): string {
  return v || '—';
}

// 交易概况：余额/账龄/累计成交/近期单据——纯读侧聚合，抽屉打开即查
const { data: stats } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'stats', props.detailRow?.id]),
  queryFn: () => partnerApi.customerStats({ id: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

// 账龄仅展示有金额的段（全 0 = 无欠款，整块不渲染）
const agingRows = computed(() => {
  const a = stats.value?.aging;
  if (!a) return [];
  const rows = [
    { label: '30 天内', value: a.within30 },
    { label: '31-60 天', value: a.d31to60 },
    { label: '61-90 天', value: a.d61to90 },
    { label: '90 天以上', value: a.over90 },
  ];
  return rows.filter((r) => Number(r.value) !== 0);
});
const hasDebt = computed(() => agingRows.value.length > 0);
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
        <h5 class="mb-[8px] text-[15px] font-semibold">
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
              class="ml-[8px]"
            >
              {{ detailRow.status === 'enabled' ? '启用' : '停用' }}
            </n-tag>
          </n-descriptions-item>
          <n-descriptions-item label="初始欠款">
            {{ money(detailRow.openingBalance) }}
          </n-descriptions-item>
          <n-descriptions-item label="信用额度">
            {{ detailRow.creditLimit != null ? money(detailRow.creditLimit) : '不限' }}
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

        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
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

        <!-- 交易概况（360 视图）：余额/账龄 + 累计成交 + 近期单据 -->
        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          交易概况
        </h5>
        <n-descriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="当前欠款">
            <span :class="Number(stats?.aging.balance ?? 0) > 0 ? 'text-[color:var(--color-error)]' : ''">
              {{ stats ? money(stats.aging.balance) : '…' }}
            </span>
          </n-descriptions-item>
          <n-descriptions-item label="累计成交">
            {{ stats ? `${stats.orderCount} 单 · ${money(stats.totalAmount)}` : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="最近成交">
            {{ stats ? (stats.lastSaleDate ?? '从未成交') : '…' }}
          </n-descriptions-item>
          <n-descriptions-item label="信用额度">
            {{ detailRow.creditLimit != null ? money(detailRow.creditLimit) : '不限' }}
          </n-descriptions-item>
        </n-descriptions>
        <template v-if="hasDebt">
          <div class="mt-[8px] flex flex-wrap items-center gap-[8px] text-[13px]">
            <span class="text-black/45">账龄：</span>
            <n-tag
              v-for="r in agingRows"
              :key="r.label"
              size="small"
              :bordered="false"
              :type="r.label === '90 天以上' ? 'error' : r.label === '61-90 天' ? 'warning' : 'default'"
            >
              {{ r.label }} {{ money(r.value) }}
            </n-tag>
          </div>
        </template>

        <!-- 近期单据：发现入口在画像，单号直达销售单详情页（操作终点收口） -->
        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          近期单据
        </h5>
        <div
          v-if="stats?.recentOrders.length"
          class="flex flex-col gap-[6px] rounded-[6px] border border-black/10 px-[12px] py-[10px]"
        >
          <div
            v-for="o in stats.recentOrders"
            :key="o.id"
            class="flex cursor-pointer items-center gap-[10px] text-[13px]"
            @click="router.push(`/sale/detail/${o.id}`); emit('close')"
          >
            <span class="whitespace-nowrap text-black/45">{{ o.saleDate }}</span>
            <span class="whitespace-nowrap text-[color:var(--color-primary)]">{{ o.orderNo }}</span>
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
          class="rounded-[6px] border border-black/10 px-[12px] py-[10px] text-[13px] text-black/45"
        >
          暂无单据
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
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
