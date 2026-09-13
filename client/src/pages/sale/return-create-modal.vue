<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, type FormInst } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { PaymentMethod } from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import CustomerSelect from '@/components/select/customer-select.vue';
import ProductSelect from '@/components/select/product-select.vue';
import PaymentMethodSelect from '@/components/select/payment-method-select.vue';
import MoneyInput from '@/components/money-input/money-input.vue';
import { LineAmountPreview, RemoveLineIcon } from '@/components/form/line-items';
import AppIcon from '@/components/app-icon/app-icon.vue';
import { toastInfo, toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, lineAmountText, subText, sumText } from '@/utils/money';

type Direction = 'in' | 'out';
interface ReturnItemRow {
  direction: Direction;
  productId?: number;
  qty?: string;
  unitPrice?: string;
}

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

/**
 * 新增销售退换货弹窗（3.3 / D6）：一张单覆盖退货与换货。
 * 关联原销售单 → 带出客户与商品（退回行默认原售价）；换出行按现售价。
 * 差价 = 换出 - 退回（>0 客户补收 / <0 退现款 / credit 冲减应收）。
 * 支持 ?from=<salesOrderId> 直达带入（销售单列表"退换货"入口）。
 */
const route = useRoute();
const queryClient = useQueryClient();
const formRef = ref<FormInst | null>(null);

const initialModel = () => ({
  salesOrderId: null as number | null,
  customerId: null as number | null,
  refundMethod: 'cash' as PaymentMethod,
  remark: '',
  items: [{ direction: 'in' as Direction }] as ReturnItemRow[],
});
const formModel = reactive<{
  salesOrderId: number | null;
  customerId: number | null;
  refundMethod: PaymentMethod;
  remark: string;
  items: ReturnItemRow[];
}>(initialModel());

const poOptionsQuery = useQuery({
  queryKey: ['sale', 'list', 'return-options'],
  queryFn: () => salesApi.salesList({ page: 1, pageSize: 50, status: 'completed' }),
  enabled: computed(() => props.open),
});
const { isFetching: poOptionsFetching } = poOptionsQuery;

// 关联原销售单：带出客户与商品（退回行，原售价）；?from= 直达带入优先
watch(
  [() => props.open, () => route.query.from],
  async ([open]) => {
    if (!open) return;
    const fromParam = route.query.from;
    const poId =
      fromParam != null && fromParam !== '' ? Number(fromParam) : formModel.salesOrderId;
    if (poId == null || Number.isNaN(poId)) return;
    if (formModel.salesOrderId != null && poId === formModel.salesOrderId) return;
    try {
      const d = await salesApi.salesDetail({ id: poId });
      formModel.salesOrderId = poId;
      formModel.customerId = d.customerId;
      formModel.items = (d.items ?? []).map((it) => ({
        direction: 'in' as const,
        productId: it.productId,
        qty: it.qty,
        unitPrice: it.unitPrice,
      }));
      toastInfo(`已带入原单 ${d.orderNo} 的明细，请核对退回数量`);
    } catch {
      // 错误已由拦截器统一提示
    }
  },
  { immediate: true },
);

const returnAmount = computed(() =>
  sumText(
    ...formModel.items
      .filter((r) => r.direction === 'in')
      .map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')),
  ),
);
const exchangeAmount = computed(() =>
  sumText(
    ...formModel.items
      .filter((r) => r.direction === 'out')
      .map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')),
  ),
);
const diffAmount = computed(() => subText(exchangeAmount.value, returnAmount.value));

const { mutateAsync: createAsync, isPending: creating } = useMutation({
  mutationFn: (values: {
    salesOrderId?: number | null;
    customerId?: number | null;
    refundMethod: PaymentMethod;
    remark?: string;
    items: ReturnItemRow[];
  }) =>
    saleReturnApi.saleReturnCreate({
      salesOrderId: values.salesOrderId ?? null,
      customerId: values.customerId ?? null,
      refundMethod: values.refundMethod,
      remark: values.remark?.trim() || null,
      items: values.items
        .filter((i) => i.productId != null && cmpMoney(i.qty ?? '0', '0') > 0)
        .map((i) => ({
          direction: i.direction,
          productId: i.productId!,
          qty: i.qty!,
          unitPrice: i.unitPrice!,
        })),
    }),
  onSuccess: ({ returnNo }) => {
    toastSuccess(`退换货已确认（${returnNo}）`);
    emit('close');
    Object.assign(formModel, initialModel());
    formRef.value?.restoreValidation();
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

// 表单提交：整表校验通过才创建；失败保持打开（错误 toast 由拦截器统一弹出）
async function handleOk(): Promise<boolean> {
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    await createAsync({
      salesOrderId: formModel.salesOrderId,
      customerId: formModel.customerId,
      refundMethod: formModel.refundMethod,
      remark: formModel.remark,
      items: formModel.items,
    });
    return true;
  } catch {
    return false;
  }
}

function addRow(direction: Direction) {
  formModel.items.push({ direction });
}

function removeRow(index: number) {
  if (formModel.items.length > 1) {
    formModel.items.splice(index, 1);
  }
}

/** 切换方向 = 重置该行（清商品/数量/单价，对齐原版行为） */
function toggleDirection(item: ReturnItemRow) {
  item.direction = item.direction === 'out' ? 'in' : 'out';
  item.productId = undefined;
  item.qty = undefined;
  item.unitPrice = undefined;
}

const poOptions = computed(() =>
  (poOptionsQuery.data.value?.list ?? [])
    .filter((o) => o.status === 'completed')
    .map((o) => ({ value: o.id, label: `${o.orderNo}（${o.customerName ?? '散客'}）` })),
);
</script>

<template>
  <NModal
    :show="open"
    preset="card"
    title="新增销售退换货"
    style="width: 880px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <NForm
      ref="formRef"
      :model="formModel"
      label-placement="left"
      label-width="auto"
      :show-require-mark="false"
    >
      <div style="display: flex; gap: 16px; flex-wrap: wrap">
        <NFormItem
          label="关联原销售单（可选）"
          path="salesOrderId"
          style="min-width: 250px"
        >
          <NSelect
            v-model:value="formModel.salesOrderId"
            filterable
            clearable
            placeholder="选择后带出商品与原价"
            :options="poOptions"
            :loading="poOptionsFetching"
          />
        </NFormItem>
        <NFormItem
          label="客户（散客可空）"
          path="customerId"
          style="min-width: 200px"
        >
          <CustomerSelect
            v-model:value="formModel.customerId"
            :enabled="open"
            allow-clear
            placeholder="散客可空"
          />
        </NFormItem>
        <NFormItem
          label="备注"
          path="remark"
        >
          <NInput
            v-model:value="formModel.remark"
            :maxlength="500"
            style="width: 180px"
            placeholder="选填"
          />
        </NFormItem>
      </div>

      <div style="margin-bottom: 4px; display: flex; gap: 8px">
        <NButton
          size="small"
          @click="addRow('in')"
        >
          <template #icon>
            <AppIcon
              name="plus"
              :size="13"
            />
          </template>
          加退回行
        </NButton>
        <NButton
          size="small"
          @click="addRow('out')"
        >
          <template #icon>
            <AppIcon
              name="plus"
              :size="13"
            />
          </template>
          加换出行
        </NButton>
      </div>

      <div
        v-for="(item, index) in formModel.items"
        :key="index"
        style="display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px"
      >
        <NFormItem
          :show-label="false"
          style="width: 80px; margin-bottom: 0"
        >
          <NSelect
            :value="item.direction"
            :options="[
              { value: 'in', label: '退回' },
              { value: 'out', label: '换出' },
            ]"
            @update:value="() => toggleDirection(item)"
          />
        </NFormItem>
        <NFormItem
          :model="item"
          path="productId"
          :rules="[{ required: true, message: '商品' }]"
          :show-label="false"
          style="min-width: 280px; margin-bottom: 0"
        >
          <ProductSelect
            v-model:value="item.productId"
            :enabled="open"
            placeholder="搜索商品"
            style="min-width: 280px"
          />
        </NFormItem>
        <NFormItem
          :model="item"
          path="qty"
          :rules="[{ required: true, message: '数量' }]"
          :show-label="false"
          style="margin-bottom: 0"
        >
          <MoneyInput
            :model-value="item.qty ?? ''"
            :precision="2"
            min="0.01"
            placeholder="数量"
            style="width: 100px"
            @update:model-value="(v: string) => (item.qty = v)"
          />
        </NFormItem>
        <NFormItem
          :model="item"
          path="unitPrice"
          :rules="[{ required: true, message: '单价' }]"
          :show-label="false"
          style="margin-bottom: 0"
        >
          <MoneyInput
            :model-value="item.unitPrice ?? ''"
            :precision="2"
            min="0"
            :placeholder="item.direction === 'out' ? '现售价' : '原售价'"
            style="width: 100px"
            @update:model-value="(v: string) => (item.unitPrice = v)"
          />
        </NFormItem>
        <LineAmountPreview
          :unit-price="item.unitPrice"
          :qty="item.qty"
        />
        <RemoveLineIcon
          :can-remove="formModel.items.length > 1"
          @remove="removeRow(index)"
        />
      </div>

      <div
        style="margin-top: 12px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px"
      >
        <div style="display: flex; gap: 16px; align-items: center">
          <span>
            退回：<span style="color: #ff4d4f">{{ money(returnAmount) }}</span>
          </span>
          <span>换出：{{ money(exchangeAmount) }}</span>
          <span>
            差价：
            <span
              :style="{
                color:
                  cmpMoney(diffAmount, '0') > 0
                    ? '#faad14'
                    : cmpMoney(diffAmount, '0') < 0
                      ? '#52c41a'
                      : undefined,
              }"
            >
              {{ money(diffAmount) }}（{{ cmpMoney(diffAmount, '0') > 0 ? '客户补收' : cmpMoney(diffAmount, '0') < 0 ? '退客户' : '无需结算' }}）
            </span>
          </span>
        </div>
        <NFormItem
          label="差价结算方式"
          path="refundMethod"
          style="margin-bottom: 0"
        >
          <PaymentMethodSelect
            v-model:value="formModel.refundMethod"
            credit="offset"
            style="width: 150px"
          />
        </NFormItem>
      </div>
    </NForm>
    <template #footer>
      <div class="flex justify-end gap-[8px]">
        <NButton
          :disabled="creating"
          @click="emit('close')"
        >
          取消
        </NButton>
        <NButton
          type="primary"
          :loading="creating"
          @click="handleOk"
        >
          确认退换货
        </NButton>
      </div>
    </template>
  </NModal>
</template>
