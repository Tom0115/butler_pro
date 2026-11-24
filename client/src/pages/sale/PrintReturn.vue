<script setup lang="ts">
import { SALE_RETURN_STATUS } from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { saleReturnApi } from '@/api/sales';
import { toCapitalAmount } from '@/utils/capital';
import { cmpMoney } from '@/utils/money';
import { money } from '@/utils/format';
import { sumText } from '@/utils/money';
import { usePrintOffset } from '@/composables/use-print-offset';
import PrintToolbar from '@/components/ui/PrintToolbar.vue';
import { PrintPaperCss } from '@/components/ui/print-paper-css';
defineOptions({ name: 'PrintReturn' });

/** 退货凭证打印（3.2；2026-10-09 换货退役）：纸张口径与送货单一致（241×140），偏移存 localStorage */
const OFFSET_KEY = 'return-print-offset';

const route = useRoute();
const returnId = typeof route.params.id === 'string' ? route.params.id : '';

const { data: detailData } = useQuery({
  queryKey: ['sale', 'return', 'detail', returnId],
  queryFn: () => saleReturnApi.saleReturnDetail({ id: returnId }),
});

const { offsetY, offsetX } = usePrintOffset(OFFSET_KEY);

const d = detailData;
const hasData = computed(() => d.value != null && d.value.status === SALE_RETURN_STATUS.COMPLETED);
// 退款金额 = 价税合计口径；税额拆分仅含税时现（窄纸降噪）
const taxTotal = computed(() => sumText(...(d.value?.items ?? []).map((i) => i.taxAmount)));
const hasTax = computed(() => cmpMoney(taxTotal.value, '0') > 0);

const rnCss = `
  .rn-title { text-align: center; font-size: 18px; font-weight: 700; letter-spacing: 4px; margin: 2mm 0; }
  .rn-meta { display: flex; justify-content: space-between; margin-bottom: 2mm; }
  .rn-table { width: 100%; border-collapse: collapse; }
  .rn-table th, .rn-table td { border: 1px solid #000; padding: 1mm 2mm; }
  .rn-table th { font-weight: 700; text-align: center; }
  .rn-amounts { display: flex; justify-content: space-between; margin: 2mm 0; font-weight: 700; }
  .rn-capital { font-weight: 700; margin-bottom: 2mm; }
  .rn-footer { display: flex; justify-content: space-between; margin-top: 5mm; }
`;

function doPrint() {
  window.print();
}
</script>

<template>
  <div style="background: #f5f5f5; min-height: 100vh">
    <print-toolbar
      v-model:offset-y="offsetY"
      v-model:offset-x="offsetX"
      :can-print="hasData"
      @print="doPrint"
    />

    <div
      v-if="hasData && d"
      class="return-note"
      :style="{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }"
    >
      <div class="rn-title">
        销 售 退 货 凭 证
      </div>
      <div class="rn-meta">
        <span>单号：{{ d.returnNo }}</span>
        <span>日期：{{ d.returnDate }}</span>
        <span>客户：{{ d.customerName ?? '散客' }}</span>
        <span>原销售单：{{ d.salesOrderNo ?? '—' }}</span>
      </div>
      <table class="rn-table">
        <thead>
          <tr>
            <th style="width: 30px">
              #
            </th>
            <th>品名</th>
            <th style="width: 60px">
              数量
            </th>
            <th style="width: 70px">
              单价
            </th>
            <th style="width: 80px">
              金额
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(it, idx) in d.items"
            :key="it.id"
          >
            <td style="text-align: center">
              {{ idx + 1 }}
            </td>
            <!-- 品名 = 行快照（名称 + 规格并列，与销售明细快照同源；空快照服务端已回退档案值） -->
            <td>{{ it.productName }}{{ it.spec ? `（${it.spec}）` : '' }}</td>
            <td style="text-align: right">
              {{ it.qty }}
            </td>
            <td style="text-align: right">
              {{ it.finalUnitPrice }}
            </td>
            <td style="text-align: right">
              {{ it.lineAmount }}
            </td>
          </tr>
        </tbody>
      </table>
      <div class="rn-amounts">
        <span>退款：{{ money(d.returnAmount) }}</span>
        <span v-if="hasTax">其中税额：{{ money(taxTotal) }}</span>
      </div>
      <div class="rn-capital">
        退款大写：{{ toCapitalAmount(d.returnAmount) }}
      </div>
      <div class="rn-footer">
        <span>客户签字：____________</span>
        <span>经办：{{ d.operatorName }}</span>
      </div>
    </div>

    <print-paper-css
      note-class="return-note"
      screen-padding="5mm 8mm"
    />
    <component :is="'style'">
      {{ rnCss }}
    </component>
  </div>
</template>
