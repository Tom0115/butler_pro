<script setup lang="ts">
import { NButton, NDescriptions, NDescriptionsItem, NDrawer, NDrawerContent, NTag } from 'naive-ui';
import type { CustomerDto } from '@butler/api-contracts';
import { money } from '@/utils/format';
defineOptions({ name: 'CustomerDetailDrawer' });

/** 客户详情抽屉：按新增客户表单的两段（基础信息 / 辅助信息）展示全部字段；编辑跳独立表单页 */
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
