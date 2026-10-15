<script setup lang="ts">
import { NButton, NDatePicker } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { fundApi } from '@/api/fund';
import { useAuthStore } from '@/store/auth';
import { usePrintOffset } from '@/composables/use-print-offset';
import PrintToolbar from '@/components/ui/PrintToolbar.vue';
import { PrintPaperCss } from '@/components/ui/print-paper-css';
import dayjs from 'dayjs';

defineOptions({ name: 'CustomerStatement' });

/**
 * 客户对账单打印页（2026-10-15，3.5 资金往来第 1 期）：A4 纵向、独立布局（无侧栏，
 * 同盘点表打印页范式）。期初 = 窗前全部流水 + 窗内期初欠款并入（服务端口径，期初
 * 不进明细行）；期末 = 期初 + 赊账 − 退货 − 收款 − 优惠；明细单据级 + 逐笔递推。
 * 入口 = 客户抽屉「资金往来」区（?customerId=&from=&to= 预设本月）；期间切换即改即查。
 */

const OFFSET_KEY = 'customer-statement-print-offset';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const customerId = Number(route.query.customerId) || null;

function monthRange(): [string, string] {
  const now = dayjs();
  return [now.startOf('month').format('YYYY-MM-DD'), now.format('YYYY-MM-DD')];
}
function lastMonthRange(): [string, string] {
  const start = dayjs().subtract(1, 'month').startOf('month');
  return [start.format('YYYY-MM-DD'), start.endOf('month').format('YYYY-MM-DD')];
}

const dateFrom = ref<string>(String(route.query.from ?? '') || monthRange()[0]);
const dateTo = ref<string>(String(route.query.to ?? '') || monthRange()[1]);
const pill = ref<'month' | 'last' | ''>(String(route.query.from ?? '') === monthRange()[0] ? 'month' : '');

function pickRange(which: 'month' | 'last') {
  const r = which === 'month' ? monthRange() : lastMonthRange();
  dateFrom.value = r[0];
  dateTo.value = r[1];
  pill.value = which;
}
function onFrom(v: string | null) {
  dateFrom.value = v ?? dateFrom.value;
  pill.value = '';
}
function onTo(v: string | null) {
  dateTo.value = v ?? dateTo.value;
  pill.value = '';
}

const { data: statement, isFetching } = useQuery({
  queryKey: ['fund', 'statement', customerId, dateFrom, dateTo],
  queryFn: () => fundApi.customerStatement({ customerId: customerId!, dateFrom: dateFrom.value, dateTo: dateTo.value }),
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

const KIND = {
  sale: { label: '赊账销售' },
  saleReturn: { label: '赊账退货' },
  payment: { label: '收款' },
} as const;

const cellStyle = { border: '1px solid #000', padding: '1.5mm 2mm' };
const fmt = (v: string | undefined) => v ?? '0.00';
// 净发生 = 期末 − 期初（千分位数值单元格）
const netChange = computed(() => {
  if (!statement.value) return '0.00';
  return (Number(statement.value.closingBalance) - Number(statement.value.openingBalance)).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
});
const hasData = computed(() => statement.value != null);
// 期末配色：正 = 应欠（红）/ 负 = 预收（蓝）/ 0 = 两清（黑）
const closingStyle = computed(() => {
  const v = Number(statement.value?.closingBalance ?? 0);
  return v > 0 ? 'color: #d03050' : v < 0 ? 'color: #2080f0' : '';
});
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
        返回客户
      </n-button>
      <n-button
        size="small"
        :type="pill === 'month' ? 'primary' : 'default'"
        secondary
        @click="pickRange('month')"
      >
        本月
      </n-button>
      <n-button
        size="small"
        :type="pill === 'last' ? 'primary' : 'default'"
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
          <!-- 店铺抬头：系统暂无店铺档案数据源，占位待第 2 期接入（票样已定稿含抬头位） -->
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
        <span>单据笔数：{{ statement.rows.length }}</span>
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
            -{{ fmt(statement.totalReturn) }}
          </div>
        </div>
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            本期收款
          </div>
          <div style="font-variant-numeric: tabular-nums">
            -{{ fmt(statement.totalPay) }}
          </div>
        </div>
        <div style="border-right: 1px solid #000; padding: 2mm 1mm">
          <div style="font-size: 11px; color: #555">
            本期优惠
          </div>
          <div style="font-variant-numeric: tabular-nums">
            -{{ fmt(statement.totalWriteOff) }}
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
        <tfoot>
          <tr>
            <td
              :style="{ ...cellStyle, fontWeight: 700 }"
              colspan="4"
            >
              本期合计（共 {{ statement.rows.length }} 笔）
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right', fontWeight: 700 }">
              {{ netChange }}
            </td>
            <td :style="{ ...cellStyle, textAlign: 'right', fontWeight: 700 }">
              {{ fmt(statement.closingBalance) }}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
    <print-paper-css
      note-class="statement-sheet"
      screen-padding="10mm"
      size="a4"
    />
  </div>
</template>
