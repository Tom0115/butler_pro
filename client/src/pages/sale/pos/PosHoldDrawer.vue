<script setup lang="ts">
import { NButton, NDrawer, NDrawerContent, NSpin } from 'naive-ui';
import type { SaleHoldDetailDto } from '@butler/api-contracts';
import { money } from '@/utils/format';
import { lineAmountText } from '@/utils/money';

defineOptions({ name: 'PosHoldDrawer' });

defineProps<{
  show: boolean;
  details: SaleHoldDetailDto[];
  loading: boolean;
  count: number;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
  take: [detail: SaleHoldDetailDto];
  delete: [id: number];
}>();
</script>

<template>
  <n-drawer
    :show="show"
    :width="430"
    placement="right"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <n-drawer-content
      :title="`取单（${count}）`"
      closable
    >
      <div
        v-if="loading"
        class="flex justify-center py-10"
      >
        <n-spin />
      </div>
      <div
        v-else-if="details.length === 0"
        class="py-6 text-center text-sm text-muted"
      >
        暂无挂单
      </div>
      <div
        v-else
        class="flex flex-col gap-3"
      >
        <div
          v-for="d in details"
          :key="d.id"
          class="rounded-md border p-3"
        >
          <div class="flex items-baseline justify-between">
            <span class="text-sm font-medium">{{ d.customerName }}</span>
            <span class="text-xs text-muted">挂单 {{ d.createdAt }}</span>
          </div>
          <div class="mt-1 text-right text-xs text-muted">
            单据总价：<span class="tabular-nums">{{ money(d.amountText) }}</span>
          </div>
          <div class="mt-2 flex flex-col gap-1.5">
            <div
              v-for="(it, idx) in d.items"
              :key="idx"
              class="flex items-start justify-between gap-2 text-sm"
            >
              <div class="min-w-0">
                <div class="truncate">
                  {{ it.name ?? '--' }}
                </div>
                <div class="text-xs text-muted">
                  {{ [it.spec, it.unit].filter(Boolean).join(' / ') || '--' }}
                </div>
              </div>
              <div class="whitespace-nowrap text-right text-xs tabular-nums">
                <div>{{ it.qty }} × {{ it.unitPrice }}</div>
                <div>{{ lineAmountText(it.unitPrice, it.qty) }}</div>
              </div>
            </div>
          </div>
          <div class="mt-3 flex justify-end gap-2">
            <n-button
              size="small"
              :disabled="loading"
              @click="emit('delete', d.id)"
            >
              删除
            </n-button>
            <n-button
              size="small"
              type="primary"
              :disabled="loading"
              @click="emit('take', d)"
            >
              取单
            </n-button>
          </div>
        </div>
      </div>
    </n-drawer-content>
  </n-drawer>
</template>
