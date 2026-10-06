<script setup lang="ts">
defineOptions({ name: 'SaleEdit' });
import { NButton, NInput, NSpin } from 'naive-ui';
import type { SalesOrderItemDto } from '@butler/api-contracts';
import { useMutation, useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { salesApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError } from '@/components/ui/pro-table';
import FormShell from '@/components/shells/FormShell.vue';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, moneyText, subText } from '@/utils/money';
import { posLineColumns } from './pos-line-columns';
import { saleCellMarks, saleItemsOf, useSaleLines, type PosLine } from './use-sale-lines';
import { useSaleSuggests } from './sale-suggests';

/** 销售单编辑（3.3）：保存时服务端自动冲正重出（B6/D1）。恒现结（2026-10-04 精简）：
 * 无实收/挂账概念，结算卡只算 折前价税 − 整单优惠 = 应收。
 * 2026-09-29 编辑岛收口：AG Grid + PosNumberCell 换 EntryTable，与开单共用
 * pos-line-columns / sale-suggests / use-sale-lines（同域单一实现）；按 3.3"未作废
 * 单可改商品、数量、单价"补齐换商品重搜（点绑定行名称格）、加行/复制行、行备注——
 * 旧版仅能改四个数字列。2026-10-04 表格大统一收尾：EntryTable 退役，改 ProTable entry。 */

const router = useRouter();
const route = useRoute();
const orderId = Number(route.params.id);

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
// 校验失败标记（ProTable cellErrors）：全部非法格红描边 + title 错误信息；输入即消、
// 增删行全清、每次保存失败重标（新数组）——首个非法格另经 focusCell 聚焦。
// saleCellMarks 产出 Record 形态（与开单同源），转 ProCellError 数组（与 Pos 同款）
const cellErrors = ref<Record<string, string>>({});
const proCellErrors = computed<ProCellError[]>(() =>
  Object.entries(cellErrors.value).map(([k, message]) => {
    const [row, key] = k.split(':');
    return { row: Number(row), key, message };
  }),
);

// 行状态与开单同源（use-sale-lines）：编辑页空数组起步，等详情回填——空行垫高只对
// "新单首屏结算区完整"有意义，编辑页行数由单据决定
const {
  lines,
  filled,
  totalPreview,
  qtyTotalPreview,
  taxTotalPreview,
  grossPreview,
  onBaseChange,
  onUnitPriceChange,
  onPicked,
  insertLine,
  copyLineAbove,
  removeLine,
} = useSaleLines({ initialRows: 0 });

const remark = ref('');
const customerId = ref<number | null>(null);
const discountAmount = ref<string | null>(null);
const updatedAt = ref('');

// 契约明细 → 行状态。身份字段（code/spec/brand）读行快照（2026-10-06 起服务端行创建时点
// 定格，存量历史行回退档案值）；brand 列默认隐藏、回填备查；行备注带出（旧版编辑曾丢弃）；
// listPrice 为行落库档案售价快照（改单重建行时服务端刷新）
let seq = 1;
function dtoToLine(it: SalesOrderItemDto): PosLine {
  return {
    key: seq++,
    // PosLine 的可选字段语义是"未选"（undefined）而非 null——自定义行/无编码经 ?? 转换
    productId: it.productId ?? undefined,
    name: it.productName,
    code: it.productCode ?? undefined,
    spec: it.spec,
    brand: it.brand,
    unit: it.unitName,
    listPrice: it.listPrice,
    qty: it.qty,
    unitPrice: it.unitPrice,
    discountRate: it.discountRate,
    taxRate: it.taxRate,
    remark: it.remark,
  };
}

const detailQuery = useQuery({
  queryKey: ['sale', 'detail', orderId],
  queryFn: () => salesApi.salesDetail({ id: orderId }),
});
const { data: detailData, isFetching } = detailQuery;

// 仅初始化一次：编辑页数据不随后台 refetch 回灌覆盖未保存编辑
watch(
  detailData,
  (d) => {
    if (!d || lines.value.length > 0) return;
    lines.value = (d.items ?? []).map(dtoToLine);
    customerId.value = d.customerId;
    remark.value = d.remark ?? '';
    discountAmount.value =
      d.discountAmount != null && cmpMoney(d.discountAmount, '0') > 0 ? d.discountAmount : null;
    updatedAt.value = d.updatedAt;
  },
  { immediate: true },
);

// 候选三件套与开单共用（sale-suggests）：商品重搜换商品、单价格参考（最近成交价按
// 当前客户查）、税率法定档
const { nameSuggest, priceSuggest, taxRateSuggest } = useSaleSuggests({
  lines: () => lines.value,
  customerId: () => customerId.value,
  onPicked,
  onBaseChange,
});

const columns = posLineColumns({
  suggest: nameSuggest,
  priceSuggest,
  taxRateSuggest,
  onBaseChange,
  onUnitPriceChange,
});

// 合计条（表外固定，与列解耦）：数量/金额/税额，与 filled 有效行口径一致；
// 单据级金额（价税合计/应收）归结算卡（§10 与开单同判：单据级不进合计条）
const totals = computed(() => [
  { label: '数量', value: String(Number(qtyTotalPreview.value)) },
  { label: '金额', value: money(totalPreview.value) },
  { label: '税额', value: money(taxTotalPreview.value) },
]);

// 整单优惠（D8）：与开单页同口径（钳制 0 ≤ 优惠 ≤ 折前价税合计）
const discountValue = computed(() => {
  const raw = discountAmount.value;
  if (raw == null || cmpMoney(raw, '0') <= 0) return '0.00';
  return cmpMoney(raw, grossPreview.value) > 0 ? moneyText(grossPreview.value) : moneyText(raw);
});
const hasDiscount = computed(() => cmpMoney(discountValue.value, '0') > 0);
const netTotal = computed(() => subText(grossPreview.value, discountValue.value));

const { mutate: saveMutate, isPending: saving } = useMutation({
  mutationFn: () =>
    salesApi.salesUpdate({
      id: orderId,
      customerId: customerId.value,
      saleDate: dayjs().format('YYYY-MM-DD'),
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      expectedUpdatedAt: updatedAt.value,
      items: saleItemsOf(filled.value),
    }),
  onSuccess: () => {
    toastSuccess('保存成功');
    void router.push('/sale/list');
  },
  onError: (err) => {
    // 校验失败：全部非法格标红 + 定位首个（与开单共用 saleCellMarks；非校验错误归全局
    // 提示，不动现有标记）
    const r = saleCellMarks(err, lines.value, filled.value);
    if (!r) return;
    cellErrors.value = r.marks;
    if (r.first) lineTableRef.value?.focusCell(r.first.row, r.first.key);
  },
});
</script>

<template>
  <form-shell>
    <n-spin
      v-if="isFetching && lines.length === 0"
      style="display: block; margin: 80px auto; width: fit-content"
    />
    <div
      v-else
      class="max-w-form"
    >
      <h4 class="mb-[16px] text-lg font-semibold leading-[1.35] text-zinc-900">
        编辑销售单（保存后自动冲正重出）
      </h4>
      <pro-table
        ref="lineTableRef"
        mode="entry"
        caption="销售明细"
        persistence-key="sale-edit"
        :columns="columns"
        :data="lines"
        :cell-errors="proCellErrors"
        :summary="totals"
        summary-label="合计"
        @insert-row="insertLine"
        @copy-row-above="copyLineAbove"
        @delete-row="removeLine"
      />

      <!-- shadcn Card 配方（无标题卡：仅内容区块，p-24） -->
      <div class="mt-[16px] rounded-xl border border-zinc-200 bg-white p-[24px]">
        <div style="display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start">
          <div>
            <span>折前价税合计</span>
            <div
              class="text-lg font-semibold leading-[1.6]"
              style="margin-top: 4px"
            >
              {{ money(grossPreview) }}
              <span
                v-if="hasDiscount"
                class="ml-[8px]"
              >
                折后应收：{{ money(netTotal) }}
              </span>
            </div>
          </div>
          <div>
            <span>客户</span>
            <div style="margin-top: 4px; width: 200px">
              <customer-select
                v-model:value="customerId"
                allow-clear
                walkin
                placeholder="散客"
              />
            </div>
          </div>
          <div>
            <span>整单优惠</span>
            <div style="margin-top: 4px">
              <money-input
                :model-value="discountAmount ?? ''"
                :precision="2"
                min="0"
                placeholder="0.00"
                style="width: 160px"
                @update:model-value="(v: string) => (discountAmount = v === '' ? null : v)"
              />
            </div>
          </div>
          <div style="flex: 1; min-width: 200px">
            <span>备注</span>
            <div style="margin-top: 4px">
              <n-input
                v-model:value="remark"
                :maxlength="500"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
    <template #footer>
      <n-button @click="router.push('/sale/list')">
        取消
      </n-button>
      <n-button
        type="primary"
        :loading="saving"
        @click="() => saveMutate()"
      >
        保存
      </n-button>
    </template>
  </form-shell>
</template>
