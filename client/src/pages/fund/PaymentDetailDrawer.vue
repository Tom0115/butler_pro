<script setup lang="ts">
import { NButton, NDrawer, NTag } from 'naive-ui';
import {
  PAYMENT_STATUS_NAMES,
  type PaymentDto,
  type PaymentStatus,
} from '@butler/api-contracts';
import { money } from '@/utils/format';

defineOptions({ name: 'PaymentDetailDrawer' });

/** 收款单详情抽屉（2026-10-15 收款单页面化）：收款单无明细行，行数据/详情端点单源
 *  DTO 直展；未作废可改（跳开单页）、作废仅管理员（fund.void，留痕不删余额回滚） */
defineProps<{
  show: boolean;
  /** 列表行传入即可开抽屉（详情正文由父级 vue-query 拉取传入） */
  detail: PaymentDto | undefined;
  canManage: boolean;
  canVoid: boolean;
}>();
const emit = defineEmits<{
  'update:show': [v: boolean];
  cancel: [row: PaymentDto];
  edit: [row: PaymentDto];
}>();
</script>

<template>
  <n-drawer
    :show="show"
    :width="520"
    placement="right"
    @update:show="emit('update:show', $event)"
  >
    <n-drawer-content
      title="收款单详情"
      closable
    >
      <template v-if="detail">
        <!-- 单头：单号大字 + 状态标 + 金额 -->
        <div class="flex items-center gap-3">
          <span class="text-lg font-medium text-strong">{{ detail.paymentNo }}</span>
          <n-tag
            size="small"
            :bordered="false"
            :type="detail.status === 'completed' ? 'success' : 'default'"
          >
            {{ PAYMENT_STATUS_NAMES[detail.status as PaymentStatus] }}
          </n-tag>
          <span
            class="ml-auto text-xl font-medium tabular-nums"
            :class="Number(detail.amount) < 0 ? 'text-error' : 'text-strong'"
          >
            {{ money(detail.amount) }}
          </span>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[13px]">
          <div><span class="text-muted">客户：</span>{{ detail.customerName }}</div>
          <div><span class="text-muted">收款日期：</span>{{ detail.paymentDate }}</div>
          <div><span class="text-muted">收款方式：</span>{{ detail.method ?? '—' }}</div>
          <div><span class="text-muted">经手人：</span>{{ detail.creatorName }}</div>
          <div><span class="text-muted">创建时间：</span>{{ detail.createdAt }}</div>
          <div class="col-span-2">
            <span class="text-muted">备注：</span>{{ detail.remark ?? '—' }}
          </div>
          <div
            v-if="detail.status === 'cancelled'"
            class="col-span-2"
          >
            <span class="text-muted">作废原因：</span>{{ detail.cancelReason ?? '—' }}
          </div>
        </div>
        <div class="mt-3 rounded-md border border-line px-3 py-2 text-xs text-faint">
          收款按客户记总数，不与具体销售单挂钩（不做单据核销）；赊账单的「已结清」在客户往来账按收款先后推定展示
        </div>

        <!-- 底部操作 -->
        <div
          v-if="(detail.canEdit || detail.canCancel) && (canManage || canVoid)"
          class="mt-4 flex justify-end gap-2"
        >
          <n-button
            v-if="detail.canEdit && canManage"
            type="primary"
            secondary
            @click="emit('edit', detail)"
          >
            修改
          </n-button>
          <n-button
            v-if="detail.canCancel && canVoid"
            type="error"
            secondary
            @click="emit('cancel', detail)"
          >
            作废
          </n-button>
        </div>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
