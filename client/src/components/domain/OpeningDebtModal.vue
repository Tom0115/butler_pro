<script setup lang="ts">
import { NButton, NDatePicker, NInput, NModal } from 'naive-ui';
import { ref } from 'vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { fundApi } from '@/api/fund';
import type { OpeningDebtDto } from '@butler/api-contracts';
import { toastSuccess } from '@/api/toast';
import { moneyText } from '@/utils/money';
import dayjs from 'dayjs';

defineOptions({ name: 'OpeningDebtModal' });

const props = defineProps<{
  show: boolean;
  /** 期初欠款对象客户 */
  customerId: number | null;
  customerName: string | null;
}>();
const emit = defineEmits<{ 'update:show': [v: boolean]; saved: [row: OpeningDebtDto] }>();

/** 期初欠款弹层（2026-10-15 上生产补齐）：存量老账建账——金额 > 0，业务日期可填老账
 *  发生日；同一客户可分批多条；仅管理员（fund.opening），作废留痕不删 */
const amount = ref<string>('');
const debtDate = ref(dayjs().format('YYYY-MM-DD'));
const remark = ref<string | null>(null);
const saving = ref(false);

function reset() {
  amount.value = '';
  debtDate.value = dayjs().format('YYYY-MM-DD');
  remark.value = null;
}

function onShowChange(v: boolean) {
  emit('update:show', v);
  if (v) reset();
}

async function onSave() {
  const amt = amount.value.trim();
  if (!amt || Number(amt) <= 0) return;
  if (props.customerId == null) return;
  saving.value = true;
  try {
    const created = await fundApi.openingCreate({
      customerId: props.customerId,
      // canonical 两位文本走 moneyText（Decimal half-up），不用 Number().toFixed(2)
      amount: moneyText(amt),
      debtDate: debtDate.value,
      remark: remark.value,
    });
    toastSuccess(`已录期初欠款 ${created.debtNo}`);
    emit('saved', created);
    emit('update:show', false);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <n-modal
    :show="show"
    @update:show="onShowChange"
  >
    <div class="w-[420px] rounded-lg bg-surface p-5 shadow-overlay">
      <div class="mb-3 flex items-baseline justify-between">
        <span class="text-base font-medium text-strong">录期初欠款</span>
        <span class="text-sm text-muted">{{ customerName ?? '' }}</span>
      </div>
      <div class="flex flex-col gap-3">
        <field-row
          label="欠款金额"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <money-input
            v-model:model-value="amount"
            placeholder="老账应收起点，大于 0"
            class="w-[200px]"
            @keydown.enter="onSave"
          />
        </field-row>
        <field-row
          label="口径日期"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <n-date-picker
            v-model:formatted-value="debtDate"
            type="date"
            :clearable="false"
            value-format="yyyy-MM-dd"
            class="w-[200px]"
          />
        </field-row>
        <field-row
          label="备注"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <n-input
            v-model:value="remark"
            placeholder="可空，如 上线前赊账老账"
            maxlength="200"
            clearable
            class="w-[260px]"
          />
        </field-row>
        <div class="text-xs text-faint">
          期初欠款计入客户余额（正项）；同一客户可分批补录，作废留痕不删
        </div>
      </div>
      <div class="mt-4 flex justify-end gap-2">
        <n-button @click="emit('update:show', false)">
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="saving"
          @click="onSave"
        >
          保存
        </n-button>
      </div>
    </div>
  </n-modal>
</template>
