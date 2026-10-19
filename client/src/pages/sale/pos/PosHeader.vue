<script setup lang="ts">
import { NButton, NDatePicker, NPopconfirm } from 'naive-ui';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';
import { subText } from '@/utils/money';

defineOptions({ name: 'PosHeader' });

defineProps<{
  sourceMode: 'new' | 'copy' | 'edit';
  editOrderNo: string | null;
  customerId: number | null;
  saleDate: string;
  taxVisible: boolean;
  taxedLineCount: number;
  netTotal: string;
  taxTotalPreview: string;
}>();

const emit = defineEmits<{
  'update:customerId': [value: number | null];
  'update:saleDate': [value: string];
  toggleTax: [];
  closeTaxConfirm: [];
}>();
</script>

<template>
  <div class="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
    <!-- 编辑模式标识：让"改的是哪张单"始终在视野，保存走冲正重出 -->
    <span
      v-if="sourceMode === 'edit'"
      class="flex-none rounded-xs border border-line bg-surface px-2 py-0.5 text-sm text-muted"
    >
      编辑 <span class="font-semibold tabular-nums text-body">{{ editOrderNo ?? '…' }}</span>（保存后冲正重出）
    </span>
    <field-row label="客户">
      <customer-select
        :value="customerId"
        allow-clear
        allow-create
        walkin
        placeholder="散客"
        @update:value="(v: number | undefined) => emit('update:customerId', v ?? null)"
      />
    </field-row>
    <field-row label="销售日期">
      <n-date-picker
        :formatted-value="saleDate"
        :clearable="false"
        value-format="yyyy-MM-dd"
        type="date"
        @update:formatted-value="(v: string) => emit('update:saleDate', v)"
      />
    </field-row>
    <!-- 开票列开关（意图按钮，二态）：有非零税行的关闭 = 破坏性动作，走确认弹层 -->
    <n-popconfirm
      v-if="taxVisible && taxedLineCount > 0"
      placement="bottom-start"
      @positive-click="emit('closeTaxConfirm')"
    >
      <template #trigger>
        <n-button
          type="primary"
          ghost
          title="客户要开票时点亮：显示税率/税额列"
        >
          <template #icon>
            <ui-icon
              name="check"
              :size="14"
            />
          </template>
          开票
        </n-button>
      </template>
      关闭开票将把 {{ taxedLineCount }} 行税率清零，应收 {{ money(netTotal) }} →
      {{ money(subText(netTotal, taxTotalPreview)) }}（税额 −{{ money(taxTotalPreview) }}）
    </n-popconfirm>
    <n-button
      v-else
      :type="taxVisible ? 'primary' : 'default'"
      :ghost="taxVisible"
      title="客户要开票时点亮：显示税率/税额列"
      @click="emit('toggleTax')"
    >
      <template
        v-if="taxVisible"
        #icon
      >
        <ui-icon
          name="check"
          :size="14"
        />
      </template>
      开票
    </n-button>
  </div>
</template>
