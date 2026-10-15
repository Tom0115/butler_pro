<script setup lang="ts">
import { NButton, NDatePicker } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { fundApi } from '@/api/fund';
import { useAuthStore } from '@/store/auth';
import { usePrintOffset } from '@/composables/use-print-offset';
import PrintToolbar from '@/components/ui/PrintToolbar.vue';
import { PrintPaperCss } from '@/components/ui/print-paper-css';
import dayjs from 'dayjs';

defineOptions({ name: 'CustomerStatementPrint' });

/**
 * 客户对账单打印票样（2026-10-15 第 1 期；2026-10-15 二轮起由对账单工作台「打印/导出
 * PDF」按钮唤起，独立布局无侧栏同盘点表打印页范式）。A4 纵向：抬头 + 汇总六格 + 单据级
 * 明细逐笔递推。口径见 /fund/customer-statement（期初 = 窗前全部 + 窗内期初欠款并入）。
 * 店铺抬头：系统暂无店铺档案数据源，占位待接店铺档案。
 */

const OFFSET_KEY = 'customer-statement-print-offset';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const customerId = Number(route.query.customerId) || null;
const dateFrom = ref<string>(String(route.query.from ?? '') || dayjs().startOf('month').format('YYYY-MM-DD'));
const dateTo = ref<string>(String(route.query.to ?? '') || dayjs().format('YYYY-MM-DD'));

const { data: statement, isFetching } = useQuery({
  queryKey: ['fund', 'statement-print', customerId, dateFrom, dateTo],
  // 票样整期间全量（单据行轻量，5000 上限保护与导出同款）
  queryFn: () =>
    fundApi.customerStatement({
      customerId: customerId!,
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
      page: 1,
      pageSize: 5000,
      includeItems: false,
    }),
  enabled: computed(() => customerId != null),
});

const { offsetY, offsetX } = usePrintOffset(OFFSET_KEY);
function doPrint() {
  window.print();
}
function goBack() {
  if (window.history.length > 1) window.history.back();
  else void router.push('/customer');
}
function pickRange(which: 'month' | 'last') {
  dateFrom.value = which === 'month' ? dayjs().startOf('month').format('YYYY-MM-DD') : dayjs().subtract(1, 'month').startOf('month').format('YYYY-MM-DD');
  dateTo.value = which === 'month' ? dayjs().format('YYYY-MM-DD') : dayjs().subtract(1, 'month').endOf('month').format('YYYY-MM-DD');
}
function onFrom(v: string | null) {
  dateFrom.value = v ?? dateFrom.value;
}
function onTo(v: string | null) {
  dateTo.value = v ?? dateTo.value;
}

const KIND = {
  sale: { label: '赊账销售' },
  saleReturn: { label: '赊账退货' },
  payment: { label: '收款' },
} as const;

const cellStyle = { border: '1px solid #000', padding: '1.5mm 2mm' };
const fmt = (v: string | undefined) => v ?? '0.00';
const negSeg = (v: string | undefined) => (Number(v ?? 0) === 0 ? fmt(v) : `-${fmt(v)}`);
// 期末配色：正 = 应欠（红）/ 负 = 预收（蓝）/ 0 = 两清（黑）
const closingStyle = computed(() => {
  const v = Number(statement.value?.closingBalance ?? 0);
  return v > 0 ? 'color: #d03050' : v < 0 ? 'color: #2080f0' : '';
});
const hasData = computed(() => statement.value != null);
</script>

<template>
  <div style="background: #f5f5f5; min-height: 100vh">
    <print-toolbar
      v-model:offset-y="offsetY"
      v-model:offset-x="offsetX"
      :can-print="hasData"
      @print="doPrint"
    >
      <n-button
        size="small"
        @click="goBack"
      >
        返回
      </n-button>
      <n-button
        size="small"
        secondary
        @click="pickRange('month')"
      >
        本月
      </n-button>
      <n-button
        size="small"
        secondary
        @click="pickRange('last')"
      >
        上月
      </n-button>
      <n-date-picker
        :value="dateFrom ? dayjs(dateFrom).valueOf() : null"
        type="date"
        size="small"
        :clearable="false"
        style="width: 140px"
        @update:value="(v: number) => onFrom(dayjs(v).format('YYYY-MM-DD'))"
      />
      <span style="color: rgba(0, 0, 0, 0.45)">~</span>
      <n-date-picker
        :value="dateTo ? dayjs(dateTo).valueOf() : null"
        type="date"
        size="small"
        :clearable="false"
        style="width: 140px"
        @update:value="(v: number) => onTo(dayjs(v).format('YYYY-MM-DD'))"
      />
      <span
        v-if="isFetching"
        style="color: rgba(0, 0, 0, 0.45)"
      >对账单生成中…</span>
    </print-toolbar>

    <div
      v-if="hasData && statement"
      class="statement-sheet"
      :style="{ transform: `translate(${offsetX}mm, ${offsetY}mm)` }"
    >
      <div style="display: flex; justify-content: space-between; align-items: flex-start">
        <div>
          <!-- 店铺抬头：系统暂无店铺档案数据源，占位待接店铺档案 -->
          <div style="font-size: 18px">
            （店铺名称）
          </div>
          <div style="font-size: 11px; color: #555; margin-top: 1mm">
            电话 ____________ · 地址 ____________
          </div>
        </div>
        <div style="text-align: right; font-size: 11px; color: #555">
          打印时间 {{ dayjs().format('YYYY-MM-DD HH:mm') }}<br>
          制单：{{ auth.user?.username ?? '—' }}
        </div>
      </div>
      <div style="text-align: center; font-size: 22px; letter-spacing: 8px; margin: 5mm 0 1mm">
        客 户 对 账 单
      </div>
      <div style="text-align: center; font-size: 11px; color: #555; margin-bottom: 5mm">
        STATEMENT OF ACCOUNT
      </div>

      <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 2mm 5mm; border: 1px solid #000; padding: 3mm; font-size: 12px; margin-bottom: 4mm">
        <span>客户名称：<b>{{ statement.customerName }}</b></span>
        <span style="grid-column: span 2; white-space: nowrap">对账期间：<b>{{ statement.dateFrom }} ~ {{ statement.dateTo }}</b></span>
        <span>币种：人民币（元）</span>
        <span>单据笔数：{{ statement.total }}</span>
      </div>

      <div style="display: grid; grid-template-columns: repeat(6, 1fr); border: 1px solid #000; margin-bottom: 4mm; text-align: center">
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            期初余额
          </div>
          <div style="font-variant-numeric: tabular-nums">
            {{ fmt(statement.openingBalance) }}
          </div>
        </div>
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            本期赊账销售
          </div>
          <div style="font-variant-numeric: tabular-nums">
            +{{ fmt(statement.totalSale) }}
          </div>
        </div>
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            本期退货
          </div>
          <div style="font-variant-numeric: tabular-nums">
            {{ negSeg(statement.totalReturn) }}
          </div>
        </div>
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            本期收款
          </div>
          <div style="font-variant-numeric: tabular-nums">
            {{ negSeg(statement.totalPay) }}
          </div>
        </div>
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            本期优惠
          </div>
          <div style="font-variant-numeric: tabular-nums">
            {{ negSeg(statement.totalWriteOff) }}
          </div>
        </div>
        <div style="padding: 2mm 1mm; background: #fdf5f6">
          <div style="font-size: 11px; color: #555">
            期末余额（应欠）
          </div>
          <div
            style="font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums"
            :style="closingStyle"
          >
            {{ fmt(statement.closingBalance) }}
          </div>
        </div>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 12px">
        <thead>
          <tr>
            <th :style="{ ...cellStyle, textAlign: 'left' }">
              日期
            </th>
            <th :style="{ ...cellStyle, textAlign: 'left' }">
              业务类型
            </th>
            <th :style="{ ...cellStyle, textAlign: 'left' }">
              单号
            </th>
            <th :style="{ ...cellStyle, textAlign: 'left' }">
              摘要
            </th>
            <th :style="{ ...cellStyle, textAlign: 'right' }">
              发生额
            </th>
            <th :style="{ ...cellStyle, textAlign: 'right' }">
              余额
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in statement.rows"
            :key="`${r.kind}-${r.refId}`"
          >
            <td :style="cellStyle">
              {{ r.date }}
            </td>
            <td :style="cellStyle">
              {{ KIND[r.kind].label }}
            </td>
            <td :style="cellStyle">
              {{ r.refNo }}
            </td>
            <td :style="cellStyle">
              {{ r.abstract }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ r.amount }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right' }">
              {{ r.balance }}
            </td>
          </tr>
          <tr v-if="statement.rows.length === 0">
            <td
              colspan="6"
              :style="{ ...cellStyle, textAlign: 'center' }"
            >
              该期间无往来流水
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <print-paper-css
      note-class="statement-sheet"
      screen-padding="10mm"
      size="a4"
    />
  </div>
</template>
