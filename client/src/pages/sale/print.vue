<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query';
import { PAYMENT_METHOD_NAMES, SALES_ORDER_STATUS_NAMES } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { toCapitalAmount } from '@/utils/capital';
import { money } from '@/utils/format';
import { cmpMoney, sumText } from '@/utils/money';
import { usePrintOffset } from '@/composables/use-print-offset';
import PrintToolbar from '@/components/ui/PrintToolbar.vue';
import { PrintPaperCss } from '@/components/ui/print-paper-css';
defineOptions({ name: 'SalePrint' });

/**
 * 送货单打印（3.3）：二联二等分压感纸 241mm×140mm，浏览器打印（@page 自定义纸张，
 * 页边距 0），支持上下/左右偏移微调（存 localStorage）。二次击打由打印机完成。
 * 打开自动弹出打印对话框；未出库的单据不可打印。
 */

const OFFSET_KEY = 'delivery-print-offset';

const route = useRoute();
const orderId = Number(route.params.id);

const { data: detailData } = useQuery({
  queryKey: ['sale', 'detail', orderId],
  queryFn: () => salesApi.salesDetail({ id: orderId }),
});

const { offsetY, offsetX } = usePrintOffset(OFFSET_KEY);

const d = detailData;
const hasData = computed(() => d.value != null && d.value.status === 'completed');

const dnCss = `
  .dn-title { text-align: center; font-size: 20px; font-weight: 700; letter-spacing: 8px; margin: 2mm 0; }
  .dn-meta { display: flex; justify-content: space-between; margin-bottom: 2mm; }
  .dn-table { width: 100%; border-collapse: collapse; }
  .dn-table th, .dn-table td { border: 1px solid #000; padding: 1mm 2mm; }
  .dn-table th { background: none; font-weight: 700; text-align: center; }
  .dn-total { display: flex; justify-content: space-between; margin: 2mm 0; font-weight: 700; }
  .dn-invoice { display: flex; justify-content: space-between; margin: 1mm 0; font-size: 12px; }
  .dn-footer { display: flex; justify-content: space-between; margin-top: 6mm; }
`;

function doPrint() {
  window.print();
}
</script>

<template>
  <div style="background: #f5f5f5; min-height: 100vh">
    <!-- 打印控制条（仅屏幕显示） -->
    <print-toolbar
      v-model:offset-y="offsetY"
      v-model:offset-x="offsetX"
      :can-print="hasData"
      @print="doPrint"
    >
      <span
        v-if="d && d.status !== 'completed'"
        style="color: #ff4d4f"
      >
        仅已出库单据可打印（当前：{{ SALES_ORDER_STATUS_NAMES[d.status] }}）
      </span>
    </print-toolbar>

    <!-- 送货单（241×140，打印区） -->
    <div
      v-if="hasData && d"
      class="delivery-note"
      :style="{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }"
    >
      <div class="dn-title">
        送 货 单
      </div>
      <div class="dn-meta">
        <span>单号：{{ d.orderNo }}</span>
        <span>日期：{{ d.saleDate }}</span>
        <span>客户：{{ d.customerName ?? '散客' }}</span>
      </div>
      <table class="dn-table">
        <thead>
          <tr>
            <th style="width: 30px">
              #
            </th>
            <th>品名</th>
            <th style="width: 80px">
              规格
            </th>
            <th style="width: 40px">
              单位
            </th>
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
            v-for="(it, idx) in d.items ?? []"
            :key="it.id"
          >
            <td style="text-align: center">
              {{ idx + 1 }}
            </td>
            <td>{{ it.productName }}</td>
            <td>{{ it.spec ?? '' }}</td>
            <td>{{ it.unitName ?? '' }}</td>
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
      <!-- 整单优惠单（D8）：货款合计（折前）→ 优惠 → 应收（折后净额），大写按应收；无优惠保持单段 -->
      <div class="dn-total">
        <span v-if="cmpMoney(d.discountAmount, '0') > 0">
          货款合计：{{ money(sumText(d.totalAmount, d.discountAmount)) }}　优惠：-{{
            money(d.discountAmount)
          }}　应收：{{ money(d.totalAmount) }}
        </span>
        <span v-else>合计金额：{{ money(d.totalAmount) }}</span>
        <span>大写：{{ toCapitalAmount(d.totalAmount) }}</span>
      </div>
      <!-- 开票参考（D9）：要票单显示，含税基数按法定税率价内拆分，供开票系统抄录 -->
      <div
        v-if="d.invoiceSummary"
        class="dn-invoice"
      >
        开票参考：金额 {{ d.invoiceSummary.base }} = 不含税 {{ d.invoiceSummary.amountExTax }} + 税额
        {{ d.invoiceSummary.taxAmount }}
      </div>
      <div class="dn-footer">
        <span>经手人签字：____________</span>
        <span>结算方式：{{ PAYMENT_METHOD_NAMES[d.paymentMethod] }}</span>
        <span>制单：{{ d.creatorName }}</span>
      </div>
    </div>

    <print-paper-css
      note-class="delivery-note"
      screen-padding="6mm 8mm"
    />
    <component :is="'style'">
      {{ dnCss }}
    </component>
  </div>
</template>
