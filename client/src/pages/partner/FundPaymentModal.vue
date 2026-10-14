<script setup lang="ts">
import { NButton, NDatePicker, NInput, NModal } from 'naive-ui';
import { ref } from 'vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { fundApi } from '@/api/fund';
import type { PaymentDto } from '@butler/api-contracts';
import { toastSuccess } from '@/api/toast';
import dayjs from 'dayjs';

defineOptions({ name: 'FundPaymentModal' });

const props = defineProps<{
  show: boolean;
  /** 收款对象客户 */
  customerId: number | null;
  customerName: string | null;
}>();
const emit = defineEmits<{ 'update:show': [v: boolean]; saved: [row: PaymentDto] }>();

/** 收款弹层（2026-10-13 资金往来回归）：金额可负（退客户钱/预收调整）——正收负退，
 *  0 无意义拒绝；客户级事实不做单据核销（赊账单的"已结清"是 FIFO 展示推定） */
const amount = ref<string>('');
const paymentDate = ref(dayjs().format('YYYY-MM-DD'));
const method = ref<string | null>(null);
const remark = ref<string | null>(null);
const saving = ref(false);

function reset() {
  amount.value = '';
  paymentDate.value = dayjs().format('YYYY-MM-DD');
  method.value = null;
  remark.value = null;
}

function onShowChange(v: boolean) {
  emit('update:show', v);
  if (v) reset();
}

async function onSave() {
  const amt = amount.value.trim();
  if (!amt || amt === '0.00' || amt === '0' || Number(amt) === 0) return;
  if (props.customerId == null) return;
  saving.value = true;
  try {
    const created = await fundApi.paymentCreate({
      customerId: props.customerId,
      amount: Number(amt).toFixed(2),
      paymentDate: paymentDate.value,
      method: method.value,
      remark: remark.value,
    });
    toastSuccess(`已记收款 ${created.paymentNo}`);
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
        <span class="text-base font-medium text-strong">记收款</span>
        <span class="text-sm text-muted">{{ customerName ?? '' }}</span>
      </div>
      <div class="flex flex-col gap-3">
        <field-row
          label="收款金额"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <money-input
            v-model:model-value="amount"
            placeholder="正收负退，两位小数"
            class="w-[200px]"
            @keydown.enter="onSave"
          />
        </field-row>
        <field-row
          label="收款日期"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <n-date-picker
            v-model:formatted-value="paymentDate"
            type="date"
            :clearable="false"
            value-format="yyyy-MM-dd"
            class="w-[200px]"
          />
        </field-row>
        <field-row
          label="收款方式"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <n-input
            v-model:value="method"
            placeholder="可空，如 微信 / 现金 / 转账"
            maxlength="50"
            clearable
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
            placeholder="可空"
            maxlength="200"
            clearable
            class="w-[260px]"
          />
        </field-row>
        <div class="text-xs text-faint">
          收款按客户记总数，不与具体单据挂钩；赊账单的"已结清"按收款先后推定展示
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
