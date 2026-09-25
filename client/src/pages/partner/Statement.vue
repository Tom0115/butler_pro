<script setup lang="ts">
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/vue-query';
import { partnerApi } from '@/api/partner';

defineOptions({ name: 'CustomerStatement' });

/**
 * 客户对账单打印页（A4 独立布局，客户域增强③）：期初 → 窗口内逐笔（滚动余额）→ 期末。
 * 日期范围走 query 参数（?start=&end=，缺省当月）；打印 = window.print，
 * 导出以浏览器"另存 PDF"代之（与采购单打印同模式，v1 不引入 xlsx 依赖）。
 */
const route = useRoute();
const customerId = Number(route.params.id);
const startDate = ref<string>(String(route.query.start ?? dayjs().startOf('month').format('YYYY-MM-DD')));
const endDate = ref<string>(String(route.query.end ?? dayjs().format('YYYY-MM-DD')));

const { data, isFetching, refetch } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'statement', customerId, startDate.value, endDate.value]),
  queryFn: () =>
    partnerApi.customerStatement({
      id: customerId,
      startDate: startDate.value,
      endDate: endDate.value,
    }),
});

function print() {
  window.print();
}
</script>

<template>
  <div class="mx-auto max-w-[820px] bg-white px-[32px] py-[24px]">
    <!-- 屏显工具条（打印时隐藏） -->
    <div class="mb-[16px] flex flex-wrap items-center gap-[12px] print:hidden">
      <span class="text-[14px] text-black/65">对账期间</span>
      <n-date-picker
        v-model:formatted-value="startDate"
        type="date"
        value-format="yyyy-MM-dd"
        :clearable="false"
        style="width: 150px"
      />
      <span>至</span>
      <n-date-picker
        v-model:formatted-value="endDate"
        type="date"
        value-format="yyyy-MM-dd"
        :clearable="false"
        style="width: 150px"
      />
      <n-button size="small" :loading="isFetching" @click="() => refetch()">
        刷新
      </n-button>
      <n-button size="small" type="primary" @click="print">
        打印 / 另存 PDF
      </n-button>
    </div>

    <template v-if="data">
      <div class="mb-[6px] text-center text-[20px] font-semibold">
        客户对账单
      </div>
      <div class="mb-[16px] flex justify-between text-[13px] text-black/65">
        <span>客户：{{ data.customer.name }}{{ data.customer.phone ? `（${data.customer.phone}）` : '' }}</span>
        <span>期间：{{ startDate }} 至 {{ endDate }}</span>
      </div>

      <table class="w-full border-collapse text-[13px]">
        <thead>
          <tr class="bg-black/3">
            <th class="border border-black/15 px-[8px] py-[6px] text-left">
              日期
            </th>
            <th class="border border-black/15 px-[8px] py-[6px] text-left">
              摘要
            </th>
            <th class="border border-black/15 px-[8px] py-[6px] text-left">
              单号
            </th>
            <th class="border border-black/15 px-[8px] py-[6px] text-right">
              增加应收
            </th>
            <th class="border border-black/15 px-[8px] py-[6px] text-right">
              减少应收
            </th>
            <th class="border border-black/15 px-[8px] py-[6px] text-right">
              结余
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="border border-black/15 px-[8px] py-[6px]" colspan="5">
              期初欠款（{{ startDate }} 前）
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] text-right tabular-nums">
              {{ data.openingBalance }}
            </td>
          </tr>
          <tr v-for="(e, i) in data.entries" :key="i">
            <td class="border border-black/15 px-[8px] py-[6px] whitespace-nowrap">
              {{ e.date }}
            </td>
            <td class="border border-black/15 px-[8px] py-[6px]">
              {{ e.kind }}
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] whitespace-nowrap">
              {{ e.refNo ?? '' }}
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] text-right tabular-nums">
              {{ Number(e.increase) !== 0 ? e.increase : '' }}
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] text-right tabular-nums">
              {{ Number(e.decrease) !== 0 ? e.decrease : '' }}
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] text-right tabular-nums">
              {{ e.balance }}
            </td>
          </tr>
          <tr v-if="!data.entries.length">
            <td class="border border-black/15 px-[8px] py-[10px] text-center text-black/45" colspan="6">
              本期间无往来记录
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr class="font-semibold">
            <td class="border border-black/15 px-[8px] py-[6px]" colspan="3">
              本期合计：销售 {{ data.totals.sales }} · 退回 {{ data.totals.returned }} · 换出
              {{ data.totals.exchanged }} · 收款 {{ data.totals.received }}
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] text-right tabular-nums">
              期末欠款
            </td>
            <td class="border border-black/15 px-[8px] py-[6px] text-right tabular-nums" colspan="2">
              {{ data.closingBalance }}
            </td>
          </tr>
        </tfoot>
      </table>

      <div class="mt-[40px] flex justify-between px-[40px] text-[13px]">
        <span>客户签字：＿＿＿＿＿＿＿＿</span>
        <span>对账日期：＿＿＿＿＿＿＿＿</span>
      </div>
    </template>
    <div v-else-if="isFetching" class="py-[60px] text-center text-[14px] text-black/45">
      加载中…
    </div>
  </div>
</template>
