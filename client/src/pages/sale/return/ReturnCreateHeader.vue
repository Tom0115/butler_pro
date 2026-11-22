<script setup lang="ts">
import { NDatePicker, NSelect } from 'naive-ui';
import { SETTLEMENT, SETTLEMENT_NAMES, type Settlement } from '@butler/api-contracts';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';

defineOptions({ name: 'ReturnCreateHeader' });

defineProps<{
  salesOrderId: number | null;
  customerId: number | null;
  settlement: Settlement;
  returnDate: string;
  sourceMode: 'new' | 'from' | 'copy' | 'edit';
  editTarget: { returnNo: string } | null;
  orderOptions: Array<{ label: string; value: number }>;
  orderSearching: boolean;
}>();

const emit = defineEmits<{
  'update:salesOrderId': [value: number | null];
  'update:customerId': [value: number | null];
  'update:returnDate': [value: string];
  'update:settlement': [value: Settlement];
  search: [keyword: string];
  select: [id: number];
  clear: [];
}>();

function onOrderValue(v: number | null) {
  emit('update:salesOrderId', v);
  if (v == null) emit('clear');
  else emit('select', v);
}
</script>

<template>
  <div class="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
    <field-row label="原销售单（可选）">
      <n-select
        :value="salesOrderId"
        filterable
        remote
        clearable
        placeholder="可选：搜单号 / 客户 / 商品带数"
        style="width: 280px"
        :options="orderOptions"
        :loading="orderSearching"
        @search="(kw: string) => emit('search', kw)"
        @update:value="onOrderValue"
        @clear="emit('clear')"
      />
    </field-row>
    <field-row label="客户">
      <customer-select
        :value="customerId ?? null"
        allow-clear
        walkin
        allow-create
        placeholder="散客"
        @update:value="(v: number | undefined) => emit('update:customerId', v ?? null)"
      />
    </field-row>
    <field-row label="退货日期">
      <n-date-picker
        :formatted-value="returnDate"
        :clearable="false"
        value-format="yyyy-MM-dd"
        type="date"
        @update:formatted-value="(v: string) => emit('update:returnDate', v)"
      />
    </field-row>
    <field-row label="结算">
      <n-select
        :value="settlement"
        :disabled="customerId == null"
        :options="[
          { label: SETTLEMENT_NAMES[SETTLEMENT.CASH], value: SETTLEMENT.CASH },
          { label: SETTLEMENT_NAMES[SETTLEMENT.CREDIT], value: SETTLEMENT.CREDIT },
        ]"
        style="width: 100px"
        @update:value="(v: Settlement) => emit('update:settlement', v)"
      />
    </field-row>
    <!-- 编辑横幅（对齐 POS 编辑态）：单号徽标 + 修单语义提示 -->
    <span
      v-if="sourceMode === 'edit'"
      class="inline-flex items-center gap-1 text-sm text-warning"
    >
      编辑
      <span class="font-semibold tabular-nums">{{ editTarget?.returnNo ?? '—' }}</span>
      （保存后冲正重出，原凭证作废需重打）
    </span>
  </div>
</template>
