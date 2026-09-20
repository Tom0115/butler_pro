<script setup lang="ts">
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NModal,
  type FormInst,
  type FormItemRule,
} from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { purchaseApi } from '@/api/purchase';
import SupplierSelect from '@/components/domain/SupplierSelect.vue';
import ProductSelect from '@/components/domain/ProductSelect.vue';
import MoneyInput from '@/components/ui/money-input/MoneyInput.vue';
import { AddLineButton, LineAmountPreview, RemoveLineIcon } from '@/components/ui/line-items';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { lineAmountText, sumText } from '@/utils/money';
defineOptions({ name: 'DirectInboundModal' });

/**
 * 免单直入弹窗（3.2）：急用货跳过开单直接入库（仅管理员）。
 * 明细行金额/合计为本地预览，以入库后为准（9.10）。
 */
defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);

const initialModel = () => ({
  supplierId: null as number | null,
  freight: '0',
  remark: '',
  items: [{}] as Array<{ productId?: number; qty?: string; unitPrice?: string }>,
});
const formModel = reactive<{
  supplierId: number | null;
  freight: string;
  remark: string;
  items: Array<{ productId?: number; qty?: string; unitPrice?: string }>;
}>(initialModel());

const directTotal = computed(() =>
  sumText(...formModel.items.map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0'))),
);

const supplierRule: FormItemRule = { required: true, type: 'number', message: '请选择供应商', trigger: 'change' };
const productRule: FormItemRule = { required: true, type: 'number', message: '请选择商品', trigger: 'change' };
const qtyRule: FormItemRule = { required: true, message: '数量', trigger: 'blur' };
const priceRule: FormItemRule = { required: true, message: '单价', trigger: 'blur' };

const { mutateAsync: directAsync, isPending: submitting } = useMutation({
  mutationFn: (values: {
    supplierId: number;
    freight: string;
    remark?: string;
    items: Array<{ productId: number; qty: string; unitPrice: string }>;
  }) =>
    purchaseApi.directInbound({
      supplierId: values.supplierId,
      freight: values.freight || '0',
      remark: values.remark?.trim() || null,
      items: values.items,
    }),
  onSuccess: ({ receiptNo }) => {
    toastSuccess(`入库成功（${receiptNo}）`);
    emit('close');
    Object.assign(formModel, initialModel());
    formRef.value?.restoreValidation();
    void queryClient.invalidateQueries({ queryKey: ['purchase'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

async function handleOk(): Promise<boolean> {
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    await directAsync({
      supplierId: formModel.supplierId!,
      freight: formModel.freight,
      remark: formModel.remark,
      items: formModel.items as Array<{ productId: number; qty: string; unitPrice: string }>,
    });
    return true;
  } catch {
    return false;
  }
}
</script>

<template>
  <n-modal
    :show="open"
    preset="card"
    title="免单直入（急用货直接入库）"
    style="width: 760px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      label-width="auto"
      :show-require-mark="true"
    >
      <div style="display: flex; gap: 16px; flex-wrap: wrap">
        <n-form-item
          label="供应商"
          path="supplierId"
          :rule="supplierRule"
          style="min-width: 240px"
        >
          <supplier-select
            v-model:value="formModel.supplierId"
            :enabled="open"
            placeholder="选择供应商"
          />
        </n-form-item>
        <n-form-item
          label="运费（按实收金额比例摊入成本）"
          path="freight"
        >
          <money-input
            :model-value="formModel.freight"
            :precision="2"
            min="0"
            style="width: 140px"
            @update:model-value="(v: string) => (formModel.freight = v)"
          />
        </n-form-item>
        <n-form-item
          label="备注"
          path="remark"
        >
          <n-input
            v-model:value="formModel.remark"
            :maxlength="500"
            style="width: 200px"
            placeholder="选填"
          />
        </n-form-item>
      </div>

      <div
        v-for="(item, index) in formModel.items"
        :key="index"
        style="display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px"
      >
        <n-form-item
          :model="item"
          path="productId"
          :rule="productRule"
          :show-label="false"
          style="min-width: 320px; margin-bottom: 0"
        >
          <product-select
            v-model:value="item.productId"
            :enabled="open"
            only-enabled
            style="min-width: 320px"
          />
        </n-form-item>
        <n-form-item
          :model="item"
          path="qty"
          :rule="qtyRule"
          :show-label="false"
          style="margin-bottom: 0"
        >
          <money-input
            :model-value="item.qty ?? ''"
            :precision="2"
            min="0.01"
            placeholder="数量"
            style="width: 100px"
            @update:model-value="(v: string) => (item.qty = v === '' ? undefined : v)"
          />
        </n-form-item>
        <n-form-item
          :model="item"
          path="unitPrice"
          :rule="priceRule"
          :show-label="false"
          style="margin-bottom: 0"
        >
          <money-input
            :model-value="item.unitPrice ?? ''"
            :precision="2"
            min="0"
            placeholder="单价"
            style="width: 100px"
            @update:model-value="(v: string) => (item.unitPrice = v === '' ? undefined : v)"
          />
        </n-form-item>
        <line-amount-preview
          :unit-price="item.unitPrice"
          :qty="item.qty"
        />
        <remove-line-icon
          :can-remove="formModel.items.length > 1"
          @remove="formModel.items.splice(index, 1)"
        />
      </div>
      <add-line-button @click="formModel.items.push({})">
        添加商品行
      </add-line-button>

      <div style="margin-top: 12px; text-align: right">
        <strong>合计（预览）：{{ money(directTotal) }}</strong>
        <span style="margin-left: 8px; font-size: 12px; color: rgba(0, 0, 0, 0.45)">以入库后为准</span>
      </div>
    </n-form>
    <template #footer>
      <div class="flex justify-end gap-[8px]">
        <n-button
          :disabled="submitting"
          @click="emit('close')"
        >
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="submitting"
          @click="handleOk"
        >
          确认入库
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
