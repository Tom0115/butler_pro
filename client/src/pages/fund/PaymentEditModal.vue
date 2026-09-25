<script lang="ts">
/** 编辑目标（含乐观锁 updatedAt） */
export interface PaymentEditTarget {
  id: number;
  updatedAt: string;
}
</script>

<script setup lang="ts">
import { NDatePicker, NForm, NFormItem, NInput, NModal, NSelect, type FormInst } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { PaymentMethod, PaymentRecordDto } from '@butler/api-contracts';
import { fundApi } from '@/api/fund';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import SupplierSelect from '@/components/domain/SupplierSelect.vue';
import PaymentMethodSelect from '@/components/domain/PaymentMethodSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'PaymentEditModal' });

type PayType = 'receipt' | 'payment';

const props = defineProps<{
  /** true = 登记新流水 */
  creating: boolean;
  /** 编辑目标；与 creating 互斥 */
  editing: PaymentEditTarget | null;
  /** 编辑回显所需行数据（父级从列表数据取出） */
  initial: PaymentRecordDto | null;
}>();
const emit = defineEmits<{ close: [] }>();

/**
 * 登记/编辑收付款弹窗（3.5）：收款（客户付给我）/ 付款（我付给供应商）。
 * 收付款流水是实际资金，credit（冲减应收）仅存在于退换差价场景，此处不提供；
 * 任何变更后服务端 FIFO 重算该往来方全部单据付款状态（E5）。
 * 由父级条件渲染（creating || editing != null 才挂载），与原实现一致。
 */
const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);

const formModel = reactive<{
  type: PayType;
  customerId: number | null;
  supplierId: number | null;
  amount: string;
  paymentMethod: PaymentMethod;
  bizDate: string;
  remark: string;
}>({
  type: 'receipt',
  customerId: null,
  supplierId: null,
  amount: '',
  paymentMethod: 'cash',
  bizDate: dayjs().format('YYYY-MM-DD'),
  remark: '',
});

// 登记新流水：清残留并灌默认值（收款 / 现金 / 今天）
watch(
  () => props.creating,
  (creating) => {
    if (!creating) return;
    Object.assign(formModel, {
      type: 'receipt',
      customerId: null,
      supplierId: null,
      amount: '',
      paymentMethod: 'cash',
      bizDate: dayjs().format('YYYY-MM-DD'),
      remark: '',
    });
    formRef.value?.restoreValidation();
  },
  { immediate: true },
);

// 编辑：打开时灌入当前行（amount 为 canonical 文本直填）
watch(
  [() => props.editing, () => props.initial],
  ([editing, initial]) => {
    if (props.creating || !editing || !initial) return;
    formModel.type = initial.type as PayType;
    formModel.customerId = initial.customerId;
    formModel.supplierId = initial.supplierId;
    formModel.amount = initial.amount;
    formModel.paymentMethod = initial.paymentMethod;
    formModel.bizDate = initial.bizDate;
    formModel.remark = initial.remark ?? '';
  },
  { immediate: true },
);

const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: () => {
    const body = {
      type: formModel.type,
      // 收付款流水是实际资金，credit（冲减应收）仅存在于退换差价场景
      paymentMethod: formModel.paymentMethod === 'credit' ? 'cash' : formModel.paymentMethod,
      customerId: formModel.type === 'receipt' ? formModel.customerId : null,
      supplierId: formModel.type === 'payment' ? formModel.supplierId : null,
      amount: formModel.amount,
      bizDate: formModel.bizDate,
      remark: formModel.remark.trim() || null,
    };
    if (props.editing) {
      return fundApi
        .paymentUpdate({ id: props.editing.id, ...body, expectedUpdatedAt: props.editing.updatedAt })
        .then(() => undefined);
    }
    return fundApi.paymentCreate(body).then(() => undefined);
  },
  onSuccess: () => {
    toastSuccess('保存成功（相关单据收款状态已重算）');
    emit('close');
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
  },
});

async function handleOk(): Promise<boolean> {
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    await saveAsync();
    return true;
  } catch {
    return false;
  }
}
</script>

<template>
  <n-modal
    :show="true"
    preset="card"
    :title="editing ? '编辑收付款' : '登记收付款'"
    style="width: 680px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      :label-width="76"
      :show-require-mark="true"
    >
      <div style="display: flex; gap: 16px; flex-wrap: wrap">
        <n-form-item
          label="类型"
          path="type"
          :rule="{ required: true }"
          style="min-width: 200px"
        >
          <n-select
            v-model:value="formModel.type"
            :options="[
              { value: 'receipt', label: '收款（客户付给我）' },
              { value: 'payment', label: '付款（我付给供应商）' },
            ]"
          />
        </n-form-item>
        <n-form-item
          v-if="formModel.type === 'receipt'"
          label="客户"
          path="customerId"
          :rule="{ required: true, type: 'number', message: '请选择客户', trigger: 'change' }"
          style="min-width: 220px"
        >
          <customer-select
            v-model:value="formModel.customerId"
            placeholder="选择客户"
            include-disabled
          />
        </n-form-item>
        <n-form-item
          v-else
          label="供应商"
          path="supplierId"
          :rule="{ required: true, type: 'number', message: '请选择供应商', trigger: 'change' }"
          style="min-width: 220px"
        >
          <supplier-select
            v-model:value="formModel.supplierId"
            placeholder="选择供应商"
          />
        </n-form-item>
        <n-form-item
          label="金额"
          path="amount"
          :rule="{ required: true, message: '请输入金额', trigger: 'blur' }"
        >
          <money-input
            :model-value="formModel.amount"
            :precision="2"
            min="0.01"
            style="width: 140px"
            @update:model-value="(v: string) => (formModel.amount = v)"
          />
        </n-form-item>
        <n-form-item
          label="支付方式"
          path="paymentMethod"
          :rule="{ required: true }"
        >
          <payment-method-select
            v-model:value="formModel.paymentMethod"
            credit="exclude"
            style="width: 130px"
          />
        </n-form-item>
        <n-form-item
          label="业务日期"
          path="bizDate"
          :rule="{ required: true }"
        >
          <n-date-picker
            :formatted-value="formModel.bizDate"
            type="date"
            value-format="yyyy-MM-dd"
            @update:formatted-value="(v: string | null) => (formModel.bizDate = v ?? '')"
          />
        </n-form-item>
      </div>
      <n-form-item
        label="备注"
        path="remark"
      >
        <n-input
          v-model:value="formModel.remark"
          type="textarea"
          :rows="2"
          :maxlength="500"
          placeholder="如：还 3 月账"
        />
      </n-form-item>
    </n-form>
    <template #footer>
      <div class="flex justify-end gap-[8px]">
        <n-button
          :disabled="saving"
          @click="emit('close')"
        >
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="saving"
          @click="handleOk"
        >
          确认
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
