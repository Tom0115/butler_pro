<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { saleReturnApi } from '../../api/sales';
import { toCapitalAmount } from '../../utils/capital';
import { cmpMoney } from '../../utils/money';
import { money } from '../../utils/format';
import { usePrintOffset } from '../../composables/use-print-offset';
import PrintToolbar from '../../components/print/print-toolbar.vue';
import { PrintPaperCss } from '../../components/print/print-paper-css';

/** 退换货凭证打印（3.3）：纸张口径与送货单一致（241×140），偏移存 localStorage */
const OFFSET_KEY = 'return-print-offset';

const route = useRoute();
const returnId = Number(route.params.id);

const { data: detailData } = useQuery({
  queryKey: ['sale', 'return', 'detail', returnId],
  queryFn: () => saleReturnApi.saleReturnDetail({ id: returnId }),
});

const { offsetY, offsetX } = usePrintOffset(OFFSET_KEY);

const d = detailData;
const hasData = computed(() => d.value != null && d.value.status === 'completed');
const inItems = computed(() => d.value?.items.filter((i) => i.direction === 'in') ?? []);
const outItems = computed(() => d.value?.items.filter((i) => i.direction === 'out') ?? []);

const diffText = computed(() => {
  if (!d.value) return '';
  return `差价：${money(d.value.diffAmount)}（${
    cmpMoney(d.value.diffAmount, '0') > 0
      ? '客户补收'
      : cmpMoney(d.value.diffAmount, '0') < 0
        ? d.value.refundMethod === 'credit'
          ? '冲减应收'
          : '退现款'
        : '无需结算'
  }）`;
});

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
    <PrintToolbar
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
        销 售 退 换 货 凭 证
      </div>
      <div class="rn-meta">
        <span>单号：{{ d.returnNo }}</span>
        <span>日期：{{ d.createdAt.slice(0, 10) }}</span>
        <span>客户：{{ d.customerName ?? '散客' }}</span>
        <span>原销售单：{{ d.salesOrderNo ?? '—' }}</span>
      </div>
      <table class="rn-table">
        <thead>
          <tr>
            <th style="width: 30px">
              #
            </th>
            <th style="width: 50px">
              方向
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
            v-for="(it, idx) in inItems"
            :key="it.id"
          >
            <td style="text-align: center">
              {{ idx + 1 }}
            </td>
            <td style="text-align: center; color: #c00">
              退回
            </td>
            <td>{{ it.productName }}</td>
            <td style="text-align: right">
              {{ it.qty }}
            </td>
            <td style="text-align: right">
              {{ it.unitPrice }}
            </td>
            <td style="text-align: right">
              {{ it.amount }}
            </td>
          </tr>
          <tr
            v-for="(it, idx) in outItems"
            :key="it.id"
          >
            <td style="text-align: center">
              {{ inItems.length + idx + 1 }}
            </td>
            <td style="text-align: center">
              换出
            </td>
            <td>{{ it.productName }}</td>
            <td style="text-align: right">
              {{ it.qty }}
            </td>
            <td style="text-align: right">
              {{ it.unitPrice }}
            </td>
            <td style="text-align: right">
              {{ it.amount }}
            </td>
          </tr>
        </tbody>
      </table>
      <div class="rn-amounts">
        <span>退回：{{ money(d.returnAmount) }}</span>
        <span>换出：{{ money(d.exchangeAmount) }}</span>
        <span>{{ diffText }}</span>
      </div>
      <div class="rn-capital">
        差价大写：{{ toCapitalAmount(d.diffAmount) }}
      </div>
      <div class="rn-footer">
        <span>客户签字：____________</span>
        <span>经办：{{ d.operatorName }}</span>
      </div>
    </div>

    <PrintPaperCss
      note-class="return-note"
      screen-padding="5mm 8mm"
    />
    <component :is="'style'">
      {{ rnCss }}
    </component>
  </div>
</template>
