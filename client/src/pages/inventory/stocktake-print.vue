<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { STOCKTAKE_STATUS_NAMES } from '@butler/api-contracts';
import { stocktakeApi } from '../../api/inventory';
import { usePrintOffset } from '../../composables/use-print-offset';
import PrintToolbar from '../../components/print/print-toolbar.vue';
import { PrintPaperCss } from '../../components/print/print-paper-css';

/**
 * 盘点表打印（3.4，M5 遗留补齐）：A4 版式，带出账面数，实盘/差异列留白供纸面手工填写；
 * 已确认的盘点单打印后实盘/差异列为记录值。
 */

const OFFSET_KEY = 'stocktake-print-offset';

const route = useRoute();
const stocktakeId = Number(route.params.id);

const { data: detailData } = useQuery({
  queryKey: ['inventory', 'stocktake', 'detail', stocktakeId],
  queryFn: () => stocktakeApi.stocktakeDetail({ id: stocktakeId }),
});

const { offsetY, offsetX } = usePrintOffset(OFFSET_KEY);
const d = detailData;
const hasData = computed(() => d.value != null && d.value.status !== 'cancelled');
const blank = computed(
  () => d.value?.status === 'draft' && d.value.items?.every((i) => i.actualQty == null),
);

function doPrint() {
  window.print();
}

const cellStyle = { border: '1px solid #000', padding: '1.5mm 2mm' };
const HEADERS = ['编码', '品名', '单位', '账面数', '实盘数', '差异'] as const;
</script>

<template>
  <div style="background: #f5f5f5; min-height: 100vh">
    <PrintToolbar
      v-model:offset-y="offsetY"
      v-model:offset-x="offsetX"
      :can-print="hasData"
      @print="doPrint"
    >
      <span
        v-if="d && d.status === 'cancelled'"
        style="color: #ff4d4f"
      >已作废的盘点单不可打印</span>
      <span
        v-if="blank"
        style="color: rgba(0, 0, 0, 0.45)"
      >实盘/差异列留白，打印后纸面手工填写</span>
    </PrintToolbar>

    <div
      v-if="hasData && d"
      class="stocktake-sheet"
      :style="{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }"
    >
      <div style="text-align: center; font-size: 22px; letter-spacing: 8px; margin: 2mm 0 4mm">
        库 存 盘 点 表
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 2mm">
        <span>单号：{{ d.stocktakeNo }}</span>
        <span>状态：{{ STOCKTAKE_STATUS_NAMES[d.status] }}</span>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 2mm">
        <span>制表：{{ d.operatorName }}</span>
        <span>创建时间：{{ d.createdAt }}</span>
        <span>盘点日期：____________</span>
      </div>
      <table style="width: 100%; border-collapse: collapse">
        <thead>
          <tr>
            <th
              v-for="hd in HEADERS"
              :key="hd"
              :style="{ ...cellStyle, textAlign: 'left' }"
            >
              {{ hd }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="i in d.items ?? []"
            :key="i.id"
          >
            <td :style="cellStyle">
              {{ i.productCode }}
            </td>
            <td :style="cellStyle">
              {{ i.productName }}{{ i.unitName ? `（${i.unitName}）` : '' }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ i.bookQty }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ i.actualQty ?? '' }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ i.diffQty ?? '' }}
            </td>
          </tr>
        </tbody>
      </table>
      <div style="margin-top: 3mm">
        <div v-if="d.remark">
          备注：{{ d.remark }}
        </div>
        <div style="display: flex; justify-content: space-between; margin-top: 8mm">
          <span>盘点人：____________</span>
          <span>监盘人：____________</span>
        </div>
      </div>
    </div>
    <PrintPaperCss
      note-class="stocktake-sheet"
      screen-padding="10mm"
      size="a4"
    />
  </div>
</template>
