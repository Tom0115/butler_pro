<script setup lang="ts">
defineOptions({ name: 'SaleEdit' });
import { NButton, NCard, NInput, NSpin, NTooltip } from 'naive-ui';
import type { SalesOrderItemDto } from '@butler/api-contracts';
import { useMutation, useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { salesApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import FormShell from '@/components/shells/FormShell.vue';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, moneyText, subText } from '@/utils/money';
import { posLineColumns } from './pos-line-columns';
import { saleCellMarks, saleItemsOf, useSaleLines, type PosLine } from './use-sale-lines';
import { useSaleSuggests } from './sale-suggests';

/** 销售单编辑（3.3）：保存时服务端自动冲正重出（B6/D1）；结算金额驱动 + 默认翻转
 * （E3，2026-09-28）：散客单=实收代管禁用（悬停解释）；客户单=可输、缺省 0.00 挂账、
 * 全收一键置应收，落库标记服务端派生；客户下拉置顶"零售散客"项（walkin）。
 * 2026-09-29 编辑岛收口：AG Grid + PosNumberCell 换 EntryTable，与开单共用
 * pos-line-columns / sale-suggests / use-sale-lines（同域单一实现）；按 3.3"未作废
 * 单可改商品、数量、单价"补齐换商品重搜（点绑定行名称格）、加行/复制行、行备注——
 * 旧版仅能改四个数字列。 */

const router = useRouter();
const route = useRoute();
const orderId = Number(route.params.id);

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
// 校验失败标记（EntryTable cellErrors）：全部非法格红描边 + title 错误信息；输入即消、
// 增删行全清、每次保存失败重标（新对象）——首个非法格另经 focusCell 聚焦
const cellErrors = ref<Record<string, string>>({});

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

// 实收按字面入账（金额驱动，E3）：留空=按新净额收清、挂账 0、部分实收；
// 散客禁用输入（D3 物理化），清客户回散客联动复位（见 customerId 声明后的 watch）
const pay = reactive<{ paidAmount: string | null }>({ paidAmount: null });
const remark = ref('');
const customerId = ref<number | null>(null);
// 散客↔客户边界：实收回默认（→散客=应收代管；→客户=0.00 挂账，由 paidDisplay 呈现）；
// 客户间切换保留已输值——与开单页同构（E3 默认翻转）
watch(customerId, (id, old) => {
  if ((id == null) !== (old == null)) pay.paidAmount = null;
});
const discountAmount = ref<string | null>(null);
const updatedAt = ref('');

// 契约明细 → 行状态。brand 不回填（明细 DTO 无此字段，品牌列默认隐藏）；
// 行备注带出（旧版编辑曾丢弃）；listPrice 为行落库档案售价快照（改单重建行时服务端刷新）
let seq = 1;
function dtoToLine(it: SalesOrderItemDto): PosLine {
  return {
    key: seq++,
    // PosLine 的可选字段语义是"未选"（undefined）而非 null——自定义行/无编码经 ?? 转换
    productId: it.productId ?? undefined,
    name: it.productName,
    code: it.productCode ?? undefined,
    spec: it.spec,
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
    pay.paidAmount = d.paidAmount;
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

// 整单优惠（D8）：与开单页同口径（钳制 0 ≤ 优惠 ≤ 折前价税合计）；已出库单冲正重出后
// 现结流水按新净额重建
const discountValue = computed(() => {
  const raw = discountAmount.value;
  if (raw == null || cmpMoney(raw, '0') <= 0) return '0.00';
  return cmpMoney(raw, grossPreview.value) > 0 ? moneyText(grossPreview.value) : moneyText(raw);
});
const hasDiscount = computed(() => cmpMoney(discountValue.value, '0') > 0);
const netTotal = computed(() => subText(grossPreview.value, discountValue.value));

// 展示与提交统一模型（与开单页同构，E3 默认翻转）：散客单=应收代管（禁用+悬停解释）；
// 客户单=可输、缺省 0.00 挂账、全收一键置应收
const paidDisplay = computed(() =>
  customerId.value == null ? netTotal.value : (pay.paidAmount ?? '0.00'),
);

function collectFull() {
  pay.paidAmount = moneyText(netTotal.value);
}

const { mutate: saveMutate, isPending: saving } = useMutation({
  mutationFn: () =>
    salesApi.salesUpdate({
      id: orderId,
      customerId: customerId.value,
      saleDate: dayjs().format('YYYY-MM-DD'),
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      // 金额驱动（E3）：实收按字面入账（散客=应收代管，客户=输入值），超收钳制同开单页
      paidAmount:
        cmpMoney(paidDisplay.value, netTotal.value) > 0 ? netTotal.value : paidDisplay.value,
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
      style="max-width: 1100px"
    >
      <h4 class="mb-[16px] text-xl font-semibold leading-[1.35] text-black/88">
        编辑销售单（保存后自动冲正重出）
      </h4>
      <entry-table
        ref="lineTableRef"
        caption="销售明细"
        persistence-key="sale-edit"
        :columns="columns"
        :rows="lines"
        :cell-errors="cellErrors"
        :totals="totals"
        totals-label="合计"
        @insert-row="insertLine"
        @copy-row-above="copyLineAbove"
        @delete-row="removeLine"
      />

      <n-card
        size="small"
        style="margin-top: 16px"
      >
        <div style="display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start">
          <div>
            <span>折前价税合计</span>
            <div
              class="text-[16px] font-semibold leading-[1.6]"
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
            <span>客户（赊账/部分收款必选）</span>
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
          <div>
            <span>实收金额</span>
            <div style="margin-top: 4px; display: flex; gap: 8px; align-items: center">
              <n-tooltip :disabled="customerId != null" trigger="hover">
                <template #trigger>
                  <money-input
                    :model-value="paidDisplay"
                    :precision="2"
                    min="0"
                    :disabled="customerId == null"
                    style="width: 160px"
                    @update:model-value="(v: string) => (pay.paidAmount = v === '' ? null : v)"
                  />
                </template>
                散客现结自动收清；挂账 / 部分收款请先选客户
              </n-tooltip>
              <n-button v-if="customerId != null" :focusable="false" @click="collectFull">
                全收
              </n-button>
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
      </n-card>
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
