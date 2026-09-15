<script setup lang="ts">
import { NButton, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent } from 'naive-ui';
import type { CustomerDto } from '@butler/api-contracts';
import { money } from '@/utils/format';
defineOptions({ name: 'CustomerDetailDrawer' });

/** 客户详情抽屉：只读档案展示；编辑跳独立表单页（收款/对账入口在列表操作列，此处不放） */
defineProps<{ detailRow: CustomerDto | null }>();
const emit = defineEmits<{ close: []; edit: [row: CustomerDto] }>();

function dash(v: string | null | undefined): string {
  return v || '—';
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
          <n-descriptions-item label="初始欠款">
            {{ money(detailRow.openingBalance) }}
          </n-descriptions-item>
          <n-descriptions-item label="建档时间">
            {{ detailRow.createdAt }}
          </n-descriptions-item>
        </n-descriptions>

        <template v-if="detailRow.taxNo || detailRow.bankName || detailRow.bankAccount">
          <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
            开票 / 结算信息
          </h5>
          <n-descriptions
            size="small"
            :column="1"
            label-placement="left"
            bordered
          >
            <n-descriptions-item label="客户税号">
              {{ dash(detailRow.taxNo) }}
            </n-descriptions-item>
            <n-descriptions-item label="开户银行">
              {{ dash(detailRow.bankName) }}
            </n-descriptions-item>
            <n-descriptions-item label="银行账号">
              {{ dash(detailRow.bankAccount) }}
            </n-descriptions-item>
          </n-descriptions>
        </template>

        <template v-if="detailRow.wechat || detailRow.remark">
          <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
            其他
          </h5>
          <n-descriptions
            size="small"
            :column="1"
            label-placement="left"
            bordered
          >
            <n-descriptions-item
              v-if="detailRow.wechat"
              label="微信号"
            >
              {{ detailRow.wechat }}
            </n-descriptions-item>
            <n-descriptions-item
              v-if="detailRow.remark"
              label="备注"
            >
              {{ detailRow.remark }}
            </n-descriptions-item>
          </n-descriptions>
        </template>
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
