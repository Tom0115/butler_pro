<script setup lang="ts">
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NSelect,
  type FormInst,
  type FormItemRule,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { PURCHASE_ORDER_STATUS } from '@butler/api-contracts';
import { purchaseApi, purchaseReturnApi } from '@/api/purchase';
import SupplierSelect from '@/components/domain/SupplierSelect.vue';
import ProductSelect from '@/components/domain/ProductSelect.vue';
import MoneyInput from '@/components/ui/money-input/MoneyInput.vue';
import { AddLineButton, LineAmountPreview, RemoveLineIcon } from '@/components/ui/line-items';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { lineAmountText, sumText } from '@/utils/money';
defineOptions({ name: 'PurchaseReturnCreateModal' });

interface ReturnItemRow {
  productId?: number;
  qty?: string;
  unitPrice?: string;
}

/**
 * 采购退货新建弹窗（3.2 / A7）：关联采购单可带出商品与原订购单价；
 * 确认即生效（库存减少，按当前均价扣成本）。
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);

// 关联采购单下拉（全部单，选带出商品与原价）
const poQuery = useQuery({
  queryKey: ['purchase', 'list', 'options'],
  queryFn: () => purchaseApi.purchaseList({ page: 1, pageSize: 50 }),
  enabled: computed(() => props.open),
});
const { isFetching: poFetching } = poQuery;

const initialModel = () => ({
  supplierId: null as number | null,
  purchaseOrderId: null as number | null,
  remark: '',
  items: [{}] as ReturnItemRow[],
});
const formModel = reactive<{
  supplierId: number | null;
  purchaseOrderId: number | null;
  remark: string;
  items: ReturnItemRow[];
}>(initialModel());

const totalPreview = computed(() =>
  sumText(...formModel.items.map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0'))),
);

const supplierRule: FormItemRule = { required: true, type: 'number', message: '请选择供应商', trigger: 'change' };
const productRule: FormItemRule = { required: true, type: 'number', message: '请选择商品', trigger: 'change' };
const qtyRule: FormItemRule = { required: true, message: '数量', trigger: 'blur' };
const priceRule: FormItemRule = { required: true, message: '单价', trigger: 'blur' };

const poOptions = computed(() =>
  (poQuery.data.value?.list ?? [])
    .filter((o) => o.status !== PURCHASE_ORDER_STATUS.CANCELLED)
    .map((o) => ({ value: o.id, label: `${o.orderNo}（${o.supplierName}）` })),
);

/** 关联采购单变化：带出该单商品与原订购单价（qty 留空手填） */
async function onPickPo(poId: number | null) {
  if (poId == null) return;
  try {
    const d = await purchaseApi.purchaseDetail({ id: poId });
    formModel.items = (d.items ?? []).map((it) => ({
      productId: it.productId,
      unitPrice: it.unitPrice,
    }));
  } catch {
    // 错误已由拦截器统一提示
  }
}

const { mutateAsync: createAsync, isPending: creating } = useMutation({
  mutationFn: (values: {
    supplierId: number;
    purchaseOrderId?: number | null;
    remark?: string;
    items: ReturnItemRow[];
  }) =>
    purchaseReturnApi.purchaseReturnCreate({
      supplierId: values.supplierId,
      purchaseOrderId: values.purchaseOrderId ?? null,
      remark: values.remark?.trim() || null,
      items: values.items.map((i) => ({
        productId: i.productId!,
        qty: i.qty!,
        unitPrice: i.unitPrice!,
      })),
    }),
  onSuccess: ({ returnNo }) => {
    toastSuccess(`退货成功（${returnNo}）`);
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
    await createAsync({
      supplierId: formModel.supplierId!,
      purchaseOrderId: formModel.purchaseOrderId,
      remark: formModel.remark,
      items: formModel.items,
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
    title="新增采购退货"
    style="width: 820px"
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
          label="关联采购单（可选，带出商品与原价）"
          path="purchaseOrderId"
        >
          <n-select
            v-model:value="formModel.purchaseOrderId"
            filterable
            clearable
            placeholder="选择原采购单"
            style="min-width: 220px"
            :options="poOptions"
            :loading="poFetching"
            @update:value="onPickPo"
          />
        </n-form-item>
        <n-form-item
          label="备注"
          path="remark"
        >
          <n-input
            v-model:value="formModel.remark"
            :maxlength="500"
            style="width: 180px"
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
            placeholder="退货数量"
            style="width: 110px"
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
            placeholder="退货单价"
            style="width: 110px"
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
        <strong>合计（预览）：{{ money(totalPreview) }}</strong>
        <span style="margin-left: 8px; font-size: 12px; color: rgba(0, 0, 0, 0.45)">
          以保存后为准；退货成本按当前均价扣减
        </span>
      </div>
    </n-form>
    <template #footer>
      <div class="flex justify-end gap-[8px]">
        <n-button
          :disabled="creating"
          @click="emit('close')"
        >
          取消
        </n-button>
        <n-button
          type="primary"
          :loading="creating"
          @click="handleOk"
        >
          确认退货
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
