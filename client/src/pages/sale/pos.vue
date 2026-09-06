<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NCard, NInput } from 'naive-ui';
import { useMutation, useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { productApi } from '../../api/product';
import { salesApi } from '../../api/sales';
import CustomerSelect from '../../components/select/customer-select.vue';
import PaymentMethodSelect from '../../components/select/payment-method-select.vue';
import MoneyInput from '../../components/money-input/money-input.vue';
import { useDebounced } from '../../composables/use-debounced';
import { toastSuccess, toastWarning } from '../../api/toast';
import { money } from '../../utils/format';
import { cmpMoney, moneyText } from '../../utils/money';
import PosLineTable from './pos-line-table.vue';
import { useSaleLines } from './use-sale-lines';

/**
 * 销售开单（3.3，最高频页面）——手写单据式行内交互：
 * 第一个格子输入回车选中商品 → 自动填充规格/单位/单价，焦点跳数量；
 * 折扣率改动 → 折后单价 = round2(单价 × 折扣率/100)；折后单价可直改（抹零）。
 * 行编辑状态机见 use-sale-lines.ts，行表格见 pos-line-table.vue。
 * 金额/数量（9.10 string 模式）：行状态与提交 body 均为 canonical 文本；
 * 折扣率是比率保持 number。
 */

interface PayForm {
  customerId?: number | null;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  paidAmount?: string | null;
}

const router = useRouter();

const pay = reactive<PayForm>({ customerId: null, paymentMethod: 'cash', paidAmount: null });
const remark = ref('');
const submitting = ref(false);
const productSearch = ref('');
const debouncedProductSearch = useDebounced(productSearch, 250);

const { data: productData } = useQuery({
  queryKey: ['product', 'pos-options', debouncedProductSearch],
  queryFn: () =>
    productApi.productList({
      page: 1,
      pageSize: 20,
      status: 'enabled',
      keywords: debouncedProductSearch.value || undefined,
    }),
});

const productOptions = computed(() =>
  (productData.value?.list ?? []).map((p) => ({
    value: p.id,
    label: `${p.code} ${p.name}${p.spec ? ` ${p.spec}` : ''} · ${money(p.salePrice)}`,
  })),
);
const productById = computed(() => {
  const map = new Map<
    number,
    { name: string; code: string; spec: string | null; unitName: string | null; salePrice: string }
  >();
  for (const p of productData.value?.list ?? []) {
    map.set(p.id, { name: p.name, code: p.code, spec: p.spec, unitName: p.unitName, salePrice: p.salePrice });
  }
  return map;
});

const {
  lines,
  resetLines,
  patch,
  pickProduct,
  onRateChange,
  onUnitPriceChange,
  removeLine,
  filled,
  totalPreview,
  qtyRefs,
} = useSaleLines(productById);

const submitMut = useMutation({
  mutationFn: (targetStatus: 'pending' | 'completed') => {
    const total = totalPreview.value;
    const paidInput =
      pay.paidAmount == null ? (pay.paymentMethod === 'credit' ? '0' : total) : pay.paidAmount;
    return salesApi.salesCreate({
      customerId: pay.customerId ?? null,
      saleDate: dayjs().format('YYYY-MM-DD'),
      remark: remark.value.trim() || null,
      paymentMethod: pay.paymentMethod,
      paidAmount: cmpMoney(paidInput, total) > 0 ? total : moneyText(paidInput),
      targetStatus,
      items: filled.value.map((l) => ({
        productId: l.productId!,
        qty: l.qty!,
        unitPrice: l.unitPrice!,
        discountRate: l.discountRate,
        remark: null,
      })),
    });
  },
  onSuccess: (data) => {
    toastSuccess(`已保存（${data.orderNo}）`);
    resetLines();
    pay.customerId = null;
    pay.paymentMethod = 'cash';
    pay.paidAmount = null;
    remark.value = '';
    void router.push('/sale/list');
  },
});

function submit(targetStatus: 'pending' | 'completed') {
  if (filled.value.length === 0) {
    toastWarning('请先录入商品');
    return;
  }
  if (
    (pay.paymentMethod === 'credit' || (pay.paidAmount != null && cmpMoney(pay.paidAmount, totalPreview.value) < 0)) &&
    pay.customerId == null
  ) {
    toastWarning('赊账或部分收款必须先选择客户');
    return;
  }
  submitting.value = true;
  submitMut.mutate(targetStatus);
  submitting.value = false;
}

function onPaidAmount(v: string) {
  pay.paidAmount = v === '' ? null : v;
}

function onProductSearch(t: string) {
  productSearch.value = t;
}
</script>

<template>
  <div style="max-width: 1180px">
    <h4 class="page-title">
      销售开单
    </h4>
    <PosLineTable
      :lines="lines"
      :product-options="productOptions"
      :on-product-search="onProductSearch"
      :qty-refs="qtyRefs"
      :patch="patch"
      :pick-product="pickProduct"
      :on-rate-change="onRateChange"
      :on-unit-price-change="onUnitPriceChange"
      :remove-line="removeLine"
    />

    <div style="margin-top: 8px; text-align: right">
      <strong style="font-size: 16px">合计（预览）：{{ money(totalPreview) }}</strong>
      <span style="margin-left: 8px; font-size: 12px; color: rgba(0, 0, 0, 0.45)">以出库后为准</span>
    </div>

    <NCard
      size="small"
      style="margin-top: 16px"
    >
      <div style="display: flex; gap: 24px; flex-wrap: wrap; align-items: flex-start">
        <div>
          <span>客户（散客可不选）</span>
          <div style="margin-top: 4px; width: 220px">
            <CustomerSelect
              v-model:value="pay.customerId"
              allow-clear
              placeholder="散客"
            />
          </div>
        </div>
        <div>
          <span>支付方式</span>
          <div style="margin-top: 4px; width: 140px">
            <PaymentMethodSelect v-model:value="pay.paymentMethod" />
          </div>
        </div>
        <div>
          <span>实收金额（部分收款挂应收）</span>
          <div style="margin-top: 4px">
            <MoneyInput
              :model-value="pay.paidAmount ?? ''"
              :precision="2"
              min="0"
              :placeholder="`默认 ${money(totalPreview)}`"
              style="width: 160px"
              @update:model-value="onPaidAmount"
            />
          </div>
        </div>
        <div style="flex: 1; min-width: 180px">
          <span>备注</span>
          <div style="margin-top: 4px">
            <NInput
              v-model:value="remark"
              :maxlength="500"
              placeholder="如：明天下午给张三送货"
            />
          </div>
        </div>
      </div>
      <div style="margin-top: 16px; display: flex; justify-content: flex-end; gap: 8px">
        <NButton
          :loading="submitting"
          @click="submit('pending')"
        >
          存为待出库
        </NButton>
        <NButton
          type="primary"
          :loading="submitting"
          @click="submit('completed')"
        >
          立即出库（{{ money(totalPreview) }}）
        </NButton>
      </div>
    </NCard>
  </div>
</template>
