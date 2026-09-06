<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { NButton } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import html2canvas from 'html2canvas-pro';
import { PURCHASE_ORDER_STATUS_NAMES } from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import AppIcon from '../../components/app-icon/app-icon.vue';
import { money } from '../../utils/format';
import { usePrintOffset } from '../../composables/use-print-offset';
import PrintToolbar from '../../components/print/print-toolbar.vue';
import { PrintPaperCss } from '../../components/print/print-paper-css';

/**
 * 采购单打印 / 导出（3.2）：A4 版式，含供应商信息与明细合计；
 * 浏览器打印可"另存为 PDF"，或一键导出 PNG 长图微信发送供应商。
 */

const OFFSET_KEY = 'purchase-print-offset';

const route = useRoute();
const orderId = Number(route.params.id);
const sheetRef = ref<HTMLElement | null>(null);

const { data: detailData } = useQuery({
  queryKey: ['purchase', 'detail', orderId],
  queryFn: () => purchaseApi.purchaseDetail({ id: orderId }),
});

const { offsetY, offsetX } = usePrintOffset(OFFSET_KEY);
const d = detailData;
const canPrint = computed(() => d.value != null);

async function exportPng() {
  if (!sheetRef.value || !d.value) return;
  const canvas = await html2canvas(sheetRef.value, { scale: 2, backgroundColor: '#ffffff' });
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = `${d.value.orderNo}.png`;
  a.click();
}

function doPrint() {
  window.print();
}

const cellStyle = { border: '1px solid #000', padding: '1.5mm 2mm' };
const HEADERS = ['#', '品名', '编码', '规格', '单位', '数量', '单价', '金额'] as const;

function headerAlign(i: number): 'left' | 'center' | 'right' {
  return i === 1 || i === 3 ? 'left' : i === 0 ? 'center' : 'right';
}
</script>

<template>
  <div style="background: #f5f5f5; min-height: 100vh">
    <PrintToolbar
      v-model:offset-y="offsetY"
      v-model:offset-x="offsetX"
      :can-print="canPrint"
      @print="doPrint"
    >
      <NButton
        :disabled="!canPrint"
        @click="exportPng"
      >
        <template #icon>
          <AppIcon
            name="download"
            :size="14"
          />
        </template>
        导出长图（PNG）
      </NButton>
      <span
        v-if="canPrint"
        style="color: rgba(0, 0, 0, 0.45)"
      >
        可用浏览器打印对话框"另存为 PDF"发送供应商
      </span>
    </PrintToolbar>

    <div
      v-if="d"
      id="purchase-sheet"
      ref="sheetRef"
      class="purchase-sheet"
      :style="{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }"
    >
      <div style="text-align: center; font-size: 22px; letter-spacing: 8px; margin: 2mm 0 4mm">
        采 购 单
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 2mm">
        <span>单号：{{ d.orderNo }}</span>
        <span>日期：{{ d.orderDate }}</span>
        <span>状态：{{ PURCHASE_ORDER_STATUS_NAMES[d.status] }}</span>
      </div>
      <div style="margin-bottom: 2mm">
        供应商：{{ d.supplierName }}
        <template v-if="d.logisticsNo">
          　物流单号：{{ d.logisticsNo }}
        </template>
        <template v-if="d.expectedArrivalDate">
          　预计到货：{{ d.expectedArrivalDate }}
        </template>
      </div>
      <table style="width: 100%; border-collapse: collapse">
        <thead>
          <tr>
            <th
              v-for="(hd, i) in HEADERS"
              :key="hd"
              :style="{ ...cellStyle, textAlign: headerAlign(i) }"
            >
              {{ hd }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(it, idx) in d.items ?? []"
            :key="it.id"
          >
            <td :style="{ ...cellStyle, textAlign: 'center' }">
              {{ idx + 1 }}
            </td>
            <td :style="cellStyle">
              {{ it.productName }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ it.productCode }}
            </td>
            <td :style="cellStyle">
              {{ it.spec ?? '—' }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'center' }">
              {{ it.unitName ?? '—' }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ it.orderedQty }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ it.unitPrice }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ it.amount }}
            </td>
          </tr>
          <tr>
            <td
              :colspan="7"
              :style="{ ...cellStyle, textAlign: 'right', fontWeight: 700 }"
            >
              订购合计
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right', fontWeight: 700 }">
              {{ money(d.totalAmount) }}
            </td>
          </tr>
          <tr>
            <td
              :colspan="7"
              :style="{ ...cellStyle, textAlign: 'right' }"
            >
              运费
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ money(d.freight) }}
            </td>
          </tr>
        </tbody>
      </table>
      <div style="margin-top: 3mm">
        <div v-if="d.remark">
          备注：{{ d.remark }}
        </div>
        <div style="display: flex; justify-content: space-between; margin-top: 8mm">
          <span>制单：{{ d.creatorName }}</span>
          <span>供应商确认（签字/盖章）：____________</span>
        </div>
      </div>
    </div>
    <PrintPaperCss
      note-class="purchase-sheet"
      screen-padding="10mm"
      size="a4"
    />
  </div>
</template>
