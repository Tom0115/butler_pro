<script setup lang="ts">
defineOptions({ name: 'SalePos' });
import { NButton, NCard, NInput } from 'naive-ui';
import { useMutation } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { ProductDto } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import type { RequestError } from '@/api/client';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import PaymentMethodSelect from '@/components/domain/PaymentMethodSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { productSuggest } from '@/components/domain/product-suggest';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import type { EntrySuggest } from '@/components/ui/entry-table';
import { toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, moneyText } from '@/utils/money';
import { posLineColumns } from './pos-line-columns';
import { useSaleLines, type PosLine } from './use-sale-lines';

/**
 * 销售开单（3.3，最高频页面）——手写单据式行内交互（EntryTable）：
 * 名称格输入回车选中商品（productSuggest 服务端混搜：编码/名称/规格/品牌）→
 * 身份字段/价格带出、焦点跳数量（数量默认 1）；单价/折扣率改动 → 折后单价 =
 * round2(单价 × 折扣率/100)；折后单价可直改（抹零，反算折扣率）；行备注随明细提交。
 * 行状态机见 use-sale-lines.ts，列定义见 pos-line-columns.ts。
 * 金额/数量（9.10 string 模式）：行状态与提交 body 均为 canonical 文本；
 * 折扣率是比率保持 number（格内原始文本经 normRate 归一）。
 */

interface PayForm {
  customerId?: number | null;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  paidAmount?: string | null;
}

const router = useRouter();
const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);

const pay = reactive<PayForm>({ customerId: null, paymentMethod: 'cash', paidAmount: null });
const remark = ref('');

const { lines, filled, totalPreview, onBaseChange, onUnitPriceChange, onPicked, insertLine, removeLine, resetLines } =
  useSaleLines();

// 商品候选：productSuggest 标准字段写入（productId/code/brand/name/spec/unit/price、数量默认 1）
// + Pos 语义（onPicked：档案价 → 折扣基准、折后单价重算、末行选品追加新空行）
const baseSuggest = productSuggest({ price: 'salePrice' });
const nameSuggest: EntrySuggest = {
  ...baseSuggest,
  onPick: (p, row, index) => {
    baseSuggest.onPick?.(p, row, index);
    onPicked(p as ProductDto, row as PosLine, index);
  },
};
const columns = posLineColumns({ suggest: nameSuggest, onBaseChange, onUnitPriceChange });

const totals = computed(() => ({ amount: money(totalPreview.value), remark: '以出库后为准' }));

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
        discountRate: Number(l.discountRate),
        remark: l.remark?.trim() || null,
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
  onError: (err) => {
    // 校验失败：定位到首个非法明细格（服务端 details 字段路径 = items.N.field，N 为提交明细下标）
    const e = err as RequestError;
    if (e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return;
    for (const d of e.details as Array<{ field?: string }>) {
      const m =
        typeof d.field === 'string'
          ? /^items\.(\d+)\.(qty|unitPrice|discountRate|productId)$/.exec(d.field)
          : null;
      if (!m) continue;
      const rowIdx = lines.value.indexOf(filled.value[Number(m[1])]);
      if (rowIdx >= 0) {
        lineTableRef.value?.focusCell(rowIdx, m[2] === 'productId' ? 'name' : m[2]);
        break;
      }
    }
  },
});

const submitting = computed(() => submitMut.isPending.value);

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
  submitMut.mutate(targetStatus);
}

function onPaidAmount(v: string) {
  pay.paidAmount = v === '' ? null : v;
}
</script>

<template>
  <!-- 页根契约（9.4 开单页布局骨架）：main 是定高 row-flex，页根必须自带 flex h-full w-full，
       否则作为 flex 子项被 stretch 拉满、EntryTable 的 height:100% 链吃掉整屏，结算卡被
       overflow:hidden 推出视口。三段式：标题 flex-none → 表格区 flex-1（表格内部滚动）→
       结算卡 flex-none；表格区 min-h-[340px]（≈8 行）兜底小屏，不足时页根整体滚动 -->
  <div class="flex h-full w-full max-w-[1180px] flex-col overflow-y-auto">
    <h4 class="mb-[16px] flex-none text-xl font-semibold leading-[1.35] text-black/88">
      销售开单
    </h4>
    <div class="min-h-[340px] w-full flex-1">
      <entry-table
        ref="lineTableRef"
        caption="销售明细"
        persistence-key="sale-pos"
        :columns="columns"
        :rows="lines"
        :totals="totals"
        totals-label="合计"
        @insert-row="insertLine"
        @delete-row="removeLine"
      />
    </div>

    <n-card
      size="small"
      class="mt-[16px] flex-none"
    >
      <div class="flex flex-wrap items-start gap-[24px]">
        <div>
          <span>客户（散客可不选）</span>
          <div class="mt-[4px] w-[220px]">
            <customer-select
              v-model:value="pay.customerId"
              allow-clear
              placeholder="散客"
            />
          </div>
        </div>
        <div>
          <span>支付方式</span>
          <div class="mt-[4px] w-[140px]">
            <payment-method-select v-model:value="pay.paymentMethod" />
          </div>
        </div>
        <div>
          <span>实收金额（部分收款挂应收）</span>
          <div class="mt-[4px]">
            <money-input
              :model-value="pay.paidAmount ?? ''"
              :precision="2"
              min="0"
              :placeholder="`默认 ${money(totalPreview)}`"
              class="w-[160px]"
              @update:model-value="onPaidAmount"
            />
          </div>
        </div>
        <div class="min-w-[180px] flex-1">
          <span>备注</span>
          <div class="mt-[4px]">
            <n-input
              v-model:value="remark"
              :maxlength="500"
              placeholder="如：明天下午给张三送货"
            />
          </div>
        </div>
      </div>
      <div class="mt-[16px] flex justify-end gap-[8px]">
        <n-button
          :loading="submitting"
          @click="submit('pending')"
        >
          存为待出库
        </n-button>
        <n-button
          type="primary"
          :loading="submitting"
          @click="submit('completed')"
        >
          立即出库（{{ money(totalPreview) }}）
        </n-button>
      </div>
    </n-card>
  </div>
</template>
