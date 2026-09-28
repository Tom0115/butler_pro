<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, type FormInst } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { DEFAULT_TAX_RATE, type OrderSettleMethod } from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import ProductSelect from '@/components/domain/ProductSelect.vue';
import PaymentMethodSelect from '@/components/domain/PaymentMethodSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { LineAmountPreview, RemoveLineIcon } from '@/components/ui/line-items';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { toastInfo, toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, lineAmountText, ratioPriceText, subText, sumText, taxText } from '@/utils/money';
defineOptions({ name: 'SaleReturnCreateModal' });

type Direction = 'in' | 'out';
interface ReturnItemRow {
  direction: Direction;
  productId?: number;
  qty?: string;
  unitPrice?: string;
  /** 行级税率（原单带入的退回行继承原行；换出/手选行缺省 DEFAULT_TAX_RATE，提交时兜底） */
  taxRate?: number;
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
  refundMethod: 'cash' as OrderSettleMethod,
  remark: '',
  items: [{ direction: 'in' as Direction }] as ReturnItemRow[],
});
const formModel = reactive<{
  salesOrderId: number | null;
  customerId: number | null;
  refundMethod: OrderSettleMethod;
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
      // 自定义行（productId 空，非库存商品）不支持退换——无库存可回滚，过滤掉。
      // 退回默认价按折后比例折算（D8，价税口径 2026-09-26）：原不含税单价 × 净价税合计/折前
      // 价税合计——原单整单优惠按行摊入，退回金额与实际应收对齐（无优惠时比例恒 1，原价原样带出）
      const hasDiscount = cmpMoney(d.discountAmount, '0') > 0;
      const grossTotal = sumText(d.totalAmount, d.discountAmount);
      formModel.items = (d.items ?? [])
        .filter((it): it is typeof it & { productId: number } => it.productId != null)
        .map((it) => ({
          direction: 'in' as const,
          productId: it.productId,
          qty: it.qty,
          unitPrice: ratioPriceText(it.unitPrice, d.totalAmount, grossTotal),
          // 税率继承原销售行（D9 退货联动口径；0 = 免税照带）
          taxRate: it.taxRate,
        }));
      toastInfo(
        hasDiscount
          ? `已带入原单 ${d.orderNo} 的明细（退回价已按整单优惠 ${money(d.discountAmount)} 折算），请核对退回数量`
          : `已带入原单 ${d.orderNo} 的明细，请核对退回数量`,
      );
    } catch {
      // 错误已由拦截器统一提示
    }
  },
  { immediate: true },
);

// 退回/换出金额预览（价税口径 2026-09-26）：Σ行(金额 + 税额)，与服务端价税合计口径一致
// （客户付过税，退回一并退）；差价 = 换出价税 − 退回价税
const lineGrossText = (r: ReturnItemRow) => {
  const amount = lineAmountText(r.unitPrice ?? '0', r.qty ?? '0');
  return sumText(amount, taxText(amount, r.taxRate ?? DEFAULT_TAX_RATE));
};
const returnAmount = computed(() =>
  sumText(...formModel.items.filter((r) => r.direction === 'in').map(lineGrossText)),
);
const exchangeAmount = computed(() =>
  sumText(...formModel.items.filter((r) => r.direction === 'out').map(lineGrossText)),
);
const diffAmount = computed(() => subText(exchangeAmount.value, returnAmount.value));

const { mutateAsync: createAsync, isPending: creating } = useMutation({
  mutationFn: (values: {
    salesOrderId?: number | null;
    customerId?: number | null;
    refundMethod: OrderSettleMethod;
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
          taxRate: i.taxRate ?? DEFAULT_TAX_RATE,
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

/** 切换方向 = 重置该行（清商品/数量/单价/税率，对齐原版行为——换出不继承退回行的税率） */
function toggleDirection(item: ReturnItemRow) {
  item.direction = item.direction === 'out' ? 'in' : 'out';
  item.productId = undefined;
  item.qty = undefined;
  item.unitPrice = undefined;
  item.taxRate = undefined;
}

const poOptions = computed(() =>
  (poOptionsQuery.data.value?.list ?? [])
    .filter((o) => o.status === 'completed')
    .map((o) => ({ value: o.id, label: `${o.orderNo}（${o.customerName ?? '散客'}）` })),
);
</script>

<template>
  <n-modal
    :show="open"
    preset="card"
    title="新增销售退换货"
    style="width: 880px"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      label-width="auto"
      :show-require-mark="false"
    >
      <div style="display: flex; gap: 16px; flex-wrap: wrap">
        <n-form-item
          label="关联原销售单（可选）"
          path="salesOrderId"
          style="min-width: 250px"
        >
          <n-select
            v-model:value="formModel.salesOrderId"
            filterable
            clearable
            placeholder="选择后带出商品与原价"
            :options="poOptions"
            :loading="poOptionsFetching"
          />
        </n-form-item>
        <n-form-item
          label="客户（散客可空）"
          path="customerId"
          style="min-width: 200px"
        >
          <customer-select
            v-model:value="formModel.customerId"
            :enabled="open"
            allow-clear
            walkin
            placeholder="散客可空"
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

      <div style="margin-bottom: 4px; display: flex; gap: 8px">
        <n-button
          size="small"
          @click="addRow('in')"
        >
          <template #icon>
            <ui-icon
              name="plus"
              :size="13"
            />
          </template>
          加退回行
        </n-button>
        <n-button
          size="small"
          @click="addRow('out')"
        >
          <template #icon>
            <ui-icon
              name="plus"
              :size="13"
            />
          </template>
          加换出行
        </n-button>
      </div>

      <div
        v-for="(item, index) in formModel.items"
        :key="index"
        style="display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px"
      >
        <n-form-item
          :show-label="false"
          style="width: 80px; margin-bottom: 0"
        >
          <n-select
            :value="item.direction"
            :options="[
              { value: 'in', label: '退回' },
              { value: 'out', label: '换出' },
            ]"
            @update:value="() => toggleDirection(item)"
          />
        </n-form-item>
        <n-form-item
          :model="item"
          path="productId"
          :rules="[{ required: true, message: '商品' }]"
          :show-label="false"
          style="min-width: 280px; margin-bottom: 0"
        >
          <product-select
            v-model:value="item.productId"
            :enabled="open"
            placeholder="搜索商品"
            style="min-width: 280px"
          />
        </n-form-item>
        <n-form-item
          :model="item"
          path="qty"
          :rules="[{ required: true, message: '数量' }]"
          :show-label="false"
          style="margin-bottom: 0"
        >
          <money-input
            :model-value="item.qty ?? ''"
            :precision="2"
            min="0.01"
            placeholder="数量"
            style="width: 100px"
            @update:model-value="(v: string) => (item.qty = v)"
          />
        </n-form-item>
        <n-form-item
          :model="item"
          path="unitPrice"
          :rules="[{ required: true, message: '单价' }]"
          :show-label="false"
          style="margin-bottom: 0"
        >
          <money-input
            :model-value="item.unitPrice ?? ''"
            :precision="2"
            min="0"
            :placeholder="item.direction === 'out' ? '现售价' : '原售价'"
            style="width: 100px"
            @update:model-value="(v: string) => (item.unitPrice = v)"
          />
        </n-form-item>
        <line-amount-preview
          :unit-price="item.unitPrice"
          :qty="item.qty"
        />
        <remove-line-icon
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
        <n-form-item
          label="差价结算方式"
          path="refundMethod"
          style="margin-bottom: 0"
        >
          <payment-method-select
            v-model:value="formModel.refundMethod"
            credit="offset"
            style="width: 150px"
          />
        </n-form-item>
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
          确认退换货
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
