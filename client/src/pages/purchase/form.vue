<script setup lang="ts">
defineOptions({ name: 'PurchaseForm' });
import {
  NButton,
  NCard,
  NDatePicker,
  NForm,
  NFormItem,
  NInput,
} from 'naive-ui';
import type { FormInst, FormItemRule } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { PaymentMethod, ProductDto, PurchaseInitialPaymentInput, PurchaseItemInput } from '@butler/api-contracts';
import { purchaseApi } from '@/api/purchase';
import SupplierSelect from '@/components/domain/SupplierSelect.vue';
import PaymentMethodSelect from '@/components/domain/PaymentMethodSelect.vue';
import ProductSelect from '@/components/domain/ProductSelect.vue';
import MoneyInput from '@/components/ui/money-input/MoneyInput.vue';
import { AddLineButton, LineAmountPreview, RemoveLineIcon } from '@/components/ui/line-items';
import FormShell from '@/components/shells/FormShell.vue';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, lineAmountText, sumText } from '@/utils/money';
import { usePermission } from '@/composables/use-permission';

/**
 * 采购单新建/编辑（3.2）：供应商 + 明细行（商品/数量/单价）。
 * 行金额与合计仅作本地预览展示，提交不含金额字段——以服务端落库为准（9.10）。
 * 选商品自动带出最近进价（从未进过用均价），需 product.cost 权限；可改。
 */

interface ItemRow {
  productId?: number;
  orderedQty?: string;
  unitPrice?: string;
}

const route = useRoute();
const router = useRouter();
const editingId = route.params.id ? Number(route.params.id) : null;
const formRef = ref<FormInst | null>(null);

const formModel = reactive<{
  supplierId: number | null;
  orderDate: string;
  expectedArrivalDate: string | null;
  logisticsNo: string;
  remark: string;
  items: ItemRow[];
  initialPayment: { amount: string; paymentMethod?: PaymentMethod; remark: string };
}>({
  supplierId: null,
  orderDate: dayjs().format('YYYY-MM-DD'),
  expectedArrivalDate: null,
  logisticsNo: '',
  remark: '',
  items: [{}],
  initialPayment: { amount: '', remark: '' },
});

const detailQuery = useQuery({
  queryKey: ['purchase', 'detail', editingId],
  queryFn: () => purchaseApi.purchaseDetail({ id: editingId! }),
  enabled: computed(() => editingId != null),
});

// 编辑回显注入：保证 Select 显示已选商品名（远程搜索结果不含未搜到的已选商品）
const echoOptions = computed(
  () =>
    (detailQuery.data.value?.items ?? []).map((it) => ({
      productId: it.productId,
      productCode: it.productCode,
      productName: it.productName,
      spec: it.spec,
    })),
);

// 编辑回显（仅初始化一次）
watch(
  () => detailQuery.data.value,
  (d) => {
    if (!editingId || !d) return;
    formModel.supplierId = d.supplierId;
    formModel.orderDate = d.orderDate;
    formModel.expectedArrivalDate = d.expectedArrivalDate;
    formModel.logisticsNo = d.logisticsNo ?? '';
    formModel.remark = d.remark ?? '';
    formModel.items = (d.items ?? []).map((it) => ({
      productId: it.productId,
      orderedQty: it.orderedQty,
      unitPrice: it.unitPrice,
    }));
  },
  { immediate: true },
);

// 默认采购单价带出（3.2）：最近进价 → 档案进货价 → 移动均价；仅 product.cost 角色可见
const canSeeCost = usePermission().has('product.cost');

/** 商品选中：自动带出默认采购单价（可改） */
function onProductPicked(index: number, product?: ProductDto) {
  if (!canSeeCost || !product) return;
  const suggest = product.lastCostPrice ?? product.purchasePrice ?? product.avgCost;
  if (suggest != null && cmpMoney(suggest, '0') > 0) {
    formModel.items[index]!.unitPrice = suggest;
  }
}

// 行金额预览（仅展示；提交不含金额，落库以服务端为准）
const totalPreview = computed(() =>
  sumText(...formModel.items.map((r) => lineAmountText(r.unitPrice ?? '0', r.orderedQty ?? '0'))),
);

const supplierRule: FormItemRule = { required: true, type: 'number', message: '请选择供应商', trigger: 'change' };
const itemProductRule: FormItemRule = { required: true, type: 'number', message: '请选择商品', trigger: 'change' };
const itemQtyRule: FormItemRule = { required: true, message: '数量', trigger: 'blur' };
const itemPriceRule: FormItemRule = { required: true, message: '单价', trigger: 'blur' };
const ipAmountRule: FormItemRule = {
  validator: (_r, v: string | undefined | null) => !v || cmpMoney(v, '0') > 0,
  message: '付款金额须大于 0',
  trigger: 'blur',
};
const ipMethodRule: FormItemRule = {
  validator: (_r, v: PaymentMethod | undefined | null) => {
    const amt = formModel.initialPayment.amount;
    if (amt && cmpMoney(amt, '0') > 0 && !v) return false;
    return true;
  },
  message: '已填付款金额时必须选择支付方式',
  trigger: 'change',
};

async function onSubmit() {
  // 开单登记付款（3.2 先款后货，仅新建）：填了金额且 > 0 才记付款流水
  const ipAmount = formModel.initialPayment.amount;
  const ipMethod = formModel.initialPayment.paymentMethod;
  const initialPayment: PurchaseInitialPaymentInput | null =
    ipAmount && cmpMoney(ipAmount, '0') > 0 && ipMethod
      ? {
          amount: ipAmount,
          paymentMethod: ipMethod as PurchaseInitialPaymentInput['paymentMethod'],
          remark: formModel.initialPayment.remark.trim() || null,
        }
      : null;
  const body = {
    supplierId: formModel.supplierId!,
    orderDate: formModel.orderDate,
    expectedArrivalDate: formModel.expectedArrivalDate,
    logisticsNo: formModel.logisticsNo.trim() || null,
    remark: formModel.remark.trim() || null,
    items: formModel.items as PurchaseItemInput[],
  };
  try {
    await formRef.value?.validate();
    if (editingId) {
      await purchaseApi.purchaseUpdate({
        id: editingId,
        ...body,
        expectedUpdatedAt: detailQuery.data.value!.updatedAt,
      });
    } else {
      await purchaseApi.purchaseCreate({ ...body, initialPayment });
    }
    toastSuccess('保存成功');
    void router.push('/purchase/list');
  } catch {
    // 校验失败保持页面；业务错误已由拦截器统一提示
  }
}
</script>

<template>
  <form-shell>
    <div style="max-width: 980px">
      <h4 class="mb-[16px] text-xl font-semibold leading-[1.35] text-black/88">
        {{ editingId ? '编辑采购单' : '新增采购单' }}
      </h4>
      <n-form
        ref="formRef"
        :model="formModel"
        label-placement="top"
        :show-require-mark="true"
      >
        <n-card
          size="small"
          style="margin-bottom: 16px"
        >
          <div style="display: flex; gap: 16px; flex-wrap: wrap">
            <n-form-item
              label="供应商"
              path="supplierId"
              :rule="supplierRule"
              style="min-width: 260px"
            >
              <supplier-select
                v-model:value="formModel.supplierId"
                placeholder="选择供应商"
              />
            </n-form-item>
            <n-form-item
              label="单据日期"
              path="orderDate"
              :rule="{ required: true }"
            >
              <n-date-picker
                :formatted-value="formModel.orderDate"
                type="date"
                value-format="yyyy-MM-dd"
                @update:formatted-value="(v: string | null) => (formModel.orderDate = v ?? '')"
              />
            </n-form-item>
            <n-form-item
              label="预计到货（超期提醒）"
              path="expectedArrivalDate"
            >
              <n-date-picker
                :formatted-value="formModel.expectedArrivalDate"
                type="date"
                value-format="yyyy-MM-dd"
                clearable
                @update:formatted-value="(v: string | null) => (formModel.expectedArrivalDate = v)"
              />
            </n-form-item>
            <n-form-item
              label="物流单号"
              path="logisticsNo"
            >
              <n-input
                v-model:value="formModel.logisticsNo"
                :maxlength="64"
                style="width: 180px"
              />
            </n-form-item>
          </div>
        </n-card>

        <n-card
          size="small"
          title="采购明细"
        >
          <div
            v-for="(item, index) in formModel.items"
            :key="index"
            style="display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px"
          >
            <n-form-item
              :model="item"
              path="productId"
              :rule="itemProductRule"
              :show-label="false"
              style="min-width: 320px; margin-bottom: 0"
            >
              <product-select
                v-model:value="item.productId"
                only-enabled
                search-hints
                :extra-options="echoOptions"
                :on-pick="(p: ProductDto | undefined) => onProductPicked(index, p)"
                style="min-width: 320px"
              />
            </n-form-item>
            <n-form-item
              :model="item"
              path="orderedQty"
              :rule="itemQtyRule"
              :show-label="false"
              style="margin-bottom: 0"
            >
              <money-input
                :model-value="item.orderedQty ?? ''"
                :precision="2"
                min="0.01"
                placeholder="数量"
                style="width: 110px"
                @update:model-value="(v: string) => (item.orderedQty = v === '' ? undefined : v)"
              />
            </n-form-item>
            <n-form-item
              :model="item"
              path="unitPrice"
              :rule="itemPriceRule"
              :show-label="false"
              style="margin-bottom: 0"
            >
              <money-input
                :model-value="item.unitPrice ?? ''"
                :precision="2"
                min="0"
                placeholder="单价"
                style="width: 110px"
                @update:model-value="(v: string) => (item.unitPrice = v === '' ? undefined : v)"
              />
            </n-form-item>
            <line-amount-preview
              :unit-price="item.unitPrice"
              :qty="item.orderedQty"
              :width="100"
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
            <span style="margin-left: 8px; font-size: 12px; color: rgba(0, 0, 0, 0.45)">以保存后为准</span>
          </div>
        </n-card>

        <n-card
          v-if="!editingId"
          size="small"
          title="开单登记付款（先款后货，选填）"
          style="margin-top: 16px"
        >
          <div style="display: flex; gap: 16px; flex-wrap: wrap">
            <n-form-item
              label="付款金额"
              path="initialPayment.amount"
              :rule="ipAmountRule"
            >
              <money-input
                :model-value="formModel.initialPayment.amount"
                :precision="2"
                min="0"
                placeholder="如 1000.00"
                style="width: 150px"
                @update:model-value="(v: string) => (formModel.initialPayment.amount = v)"
              />
            </n-form-item>
            <n-form-item
              label="支付方式"
              path="initialPayment.paymentMethod"
              :rule="ipMethodRule"
            >
              <payment-method-select
                v-model:value="formModel.initialPayment.paymentMethod"
                credit="exclude"
                placeholder="选择支付方式"
              />
            </n-form-item>
            <n-form-item
              label="付款备注"
              path="initialPayment.remark"
            >
              <n-input
                v-model:value="formModel.initialPayment.remark"
                :maxlength="200"
                placeholder="选填"
                style="width: 240px"
              />
            </n-form-item>
          </div>
          <span style="font-size: 12px; color: rgba(0, 0, 0, 0.45)">
            付款立即记入资金流水：货未到时表现为该供应商预付（负余额），货到入库后自动核销本单。
          </span>
        </n-card>

        <n-card
          size="small"
          style="margin-top: 16px"
        >
          <n-form-item
            label="备注"
            path="remark"
            style="min-width: 420px"
          >
            <n-input
              v-model:value="formModel.remark"
              type="textarea"
              :rows="2"
              :maxlength="500"
              placeholder="选填"
            />
          </n-form-item>
        </n-card>
      </n-form>
    </div>
    <template #footer>
      <n-button @click="router.push('/purchase/list')">
        取消
      </n-button>
      <n-button
        type="primary"
        @click="onSubmit"
      >
        保存
      </n-button>
    </template>
  </form-shell>
</template>
