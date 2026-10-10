<script setup lang="ts">
// 退货开单（3.3；2026-10-10 灵活退货模型定稿）：单据式三段布局与销售开单同构——
// 单据头（原销售单/客户）→ ProTable 明细（键盘流）→ 结算区（退款金额大字）。
// 退货单是完全独立单据：原单关联纯辅助（带出明细可删可改可增），支持手选商品与
// 自定义行（非库存商品只退钱不动库存）；超退（超出原售-已退余量）服务端返回确认码，
// 弹确认后放行留痕。换货业务 = 本页退一张 + 销售开单重开一张。
defineOptions({ name: 'SaleReturnCreate' });
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { NButton, NDatePicker, NSelect } from 'naive-ui';
import { ERR, TAX_RATE_OPTIONS } from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import type { RequestError } from '@/api/client';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import { productSuggest } from '@/components/domain/product-suggest';
import DocShell from '@/components/shells/DocShell.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError, ProSuggest } from '@/components/ui/pro-table';
import { registerTabGuard } from '@/composables/tab-guard';
import { dialog, toastInfo, toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney, ratioPriceText, sumText } from '@/utils/money';
import { returnLineColumns } from './return-line-columns';
import {
  makeReturnLine,
  returnCellMarks,
  returnItemsOf,
  useReturnLines,
  type ReturnLine,
} from './use-return-lines';

const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();

// ---------------- 行状态与列 ----------------
const {
  lines,
  filled,
  qtyTotalPreview,
  amountTotalPreview,
  taxTotalPreview,
  refundTotalPreview,
  insertLine,
  copyLineAbove,
  removeLine,
  resetLines,
} = useReturnLines();

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
const cellErrors = ref<Record<string, string>>({});
const proCellErrors = computed<ProCellError[]>(() =>
  Object.entries(cellErrors.value).map(([k, message]) => {
    const [row, key] = k.split(':');
    return { row: Number(row), key: key!, message };
  }),
);

// 商品候选：productSuggest 标准字段写入 + 退货语义（现售价 → 退回单价的兜底起点——
// 仅手选行走到这里；原单带入行的退回价走整单优惠折算）；末行选品追加空行续录
const baseSuggest = productSuggest({ price: 'salePrice' });
const nameSuggest: ProSuggest = {
  ...baseSuggest,
  onPick: (p, row, index) => {
    baseSuggest.onPick?.(p, row, index);
    const line = row as ReturnLine;
    if (line.price != null && line.price !== '') line.unitPrice = line.price;
    if (index === lines.value.length - 1) lines.value.push(makeReturnLine());
  },
};

// 税率候选（与开单同范式）：常用法定档纯展示参考，落格即弹、无预选、Enter 跳过
const taxRateSuggest: ProSuggest = {
  search: () => TAX_RATE_OPTIONS.map((rate) => ({ rate })),
  itemKey: (it) => String((it as { rate: number }).rate),
  render: (it) => {
    const r = (it as { rate: number }).rate;
    return r === 0 ? '0%（免税）' : `${r}%`;
  },
  onPick: (it, row) => {
    (row as ReturnLine).taxRate = (it as { rate: number }).rate;
  },
  openOnActivate: true,
  activateOnBaseline: true,
  noInitialHighlight: true,
  width: 180,
};

const columns = returnLineColumns({ suggest: nameSuggest, taxRateSuggest });

// ---------------- 单据头：原销售单（远程搜索）+ 客户 ----------------
const salesOrderId = ref<number | null>(null);
const customerId = ref<number | null>(null);
const remark = ref('');
// 退货日期（业务日期，2026-10-09 对齐销售 saleDate）：默认今天，可补录昨天退的单；
// 不算草稿判据（默认值即合法值，与 POS 的 saleDate 同口径）
const returnDate = ref(dayjs().format('YYYY-MM-DD'));

const orderOptions = ref<Array<{ label: string; value: number }>>([]);
const orderSearching = ref(false);
// 远程搜单走销售列表全文检索（单号/客户/商品一词直达），只列未作废单（作废单不可退）
async function searchOrders(kw: string) {
  orderSearching.value = true;
  try {
    const res = await salesApi.salesList({
      page: 1,
      pageSize: 20,
      keyword: kw || undefined,
      hideCancelled: true,
    });
    orderOptions.value = res.list.map((o) => ({
      label: `${o.orderNo}（${o.customerName ?? '散客'}）`,
      value: o.id,
    }));
  } finally {
    orderSearching.value = false;
  }
}

function ensureOrderOption(id: number, label: string) {
  if (!orderOptions.value.some((o) => o.value === id)) {
    orderOptions.value.unshift({ label, value: id });
  }
}

// 选单（手动或 ?from 直达）：带出客户与全部明细（含自定义行——非库存商品行只退钱不动
// 库存，2026-10-10 起不再过滤）——退回价默认原售价，原单有整单优惠时按 净额/折前 比例
// 折算（对齐实际应收）；税率继承原销售行；数量带原售量由用户核对改小。带出后行可删可改
// 可再加行（原单关联纯辅助，不是退货范围边界）。全空明细保一条空行垫底防表体空白
// （ProTable 对空 data 不渲染任何行）
let loadedKey = '';
async function loadOrder(id: number) {
  const d = await salesApi.salesDetail({ id });
  salesOrderId.value = id;
  customerId.value = d.customerId;
  ensureOrderOption(id, `${d.orderNo}（${d.customerName ?? '散客'}）`);
  const items = d.items ?? [];
  if (items.length === 0) {
    lines.value = [makeReturnLine()];
    cellErrors.value = {};
    toastInfo(`原单 ${d.orderNo} 无明细，可手动添加商品`);
    return;
  }
  const hasDiscount = cmpMoney(d.discountAmount, '0') > 0;
  const grossTotal = sumText(d.totalAmount, d.discountAmount);
  const hasCustom = items.some((it) => it.productId == null);
  lines.value = items.map((it) =>
    makeReturnLine({
      productId: it.productId ?? undefined,
      name: it.productName,
      code: it.productCode ?? '',
      brand: it.brand ?? '',
      spec: it.spec ?? '',
      unit: it.unitName ?? '',
      qty: it.qty,
      unitPrice: ratioPriceText(it.unitPrice, d.totalAmount, grossTotal),
      taxRate: it.taxRate,
    }),
  );
  cellErrors.value = {};
  toastInfo(
    `${hasDiscount ? `已带入原单 ${d.orderNo} 的明细（退回价已按整单优惠 ${money(d.discountAmount)} 折算）` : `已带入原单 ${d.orderNo} 的明细`}${hasCustom ? '，含非库存商品行（只退钱不动库存）' : ''}，请核对退回数量`,
  );
}

function onOrderSelect(id: number | null) {
  salesOrderId.value = id;
  if (id == null) return;
  // 手选不走 URL 改写：router.replace 到 ?from=<id> 会被自己的换单守卫拦截（loadOrder
  // 先带入明细使草稿成立，守卫把 replace 误判为"换单丢弃现场"弹确认）。手选直接登记
  // 装载键（与 ?from 直达同源语义），URL 保持原样——POS 的 ?copyFrom/?edit 同样不改写
  loadedKey = `from:${id}`;
  void loadOrder(id);
}

function onOrderClear() {
  salesOrderId.value = null;
}

// ?from=<salesOrderId> 直达带入（销售单详情"退货"入口）；页签归一（tabKey）下换单 =
// 装载键复位重灌丢弃当前草稿，回访自己（键恢复）不重灌
const sourceKey = computed(() => {
  const n = Number(route.query.from);
  return Number.isFinite(n) && n > 0 ? `from:${n}` : 'blank';
});
watch(sourceKey, (k) => {
  // 失活导航（中途去别页查东西）不触发复位——KeepAlive 现场保留
  if (route.name !== 'SaleReturnCreate') return;
  if (k === loadedKey) return;
  loadedKey = '';
  resetScene();
});
watch(
  sourceKey,
  (k) => {
    if (k === 'blank' || k === loadedKey) return;
    loadedKey = k;
    void loadOrder(Number(k.slice('from:'.length)));
  },
  { immediate: true },
);

// ---------------- 合计与结算区 ----------------
// 退款金额 = Σ行(金额 + 税额) 价税合计口径（与服务端同源）：客户付过税退回一并退；
// 其中税额注记仅含税时现（对齐销售详情金额区观感）
const hasTax = computed(() => cmpMoney(taxTotalPreview.value, '0') > 0);
const netTotalPreview = computed(() => amountTotalPreview.value);
const totals = computed(() => [
  { label: '数量', value: String(Number(qtyTotalPreview.value)) },
  { label: '金额', value: money(amountTotalPreview.value) },
  { label: '税额', value: money(taxTotalPreview.value) },
]);

// ---------------- 保存 ----------------
// 超退两段式（2026-10-10 灵活退货模型）：首提不带确认——服务端算可退余量（原售-已退），
// 超出返回 RETURN_QTY_EXCEEDED + 明细文案，弹确认后带 confirmOverReturn 重提放行
// （操作日志留痕"超额退货"）；不超余量的提交恒一次直达
const submitMut = useMutation({
  mutationFn: (confirmOverReturn: boolean) =>
    saleReturnApi.saleReturnCreate({
      salesOrderId: salesOrderId.value,
      customerId: customerId.value,
      returnDate: returnDate.value,
      remark: remark.value.trim() || null,
      confirmOverReturn,
      items: returnItemsOf(filled.value),
    }),
  onSuccess: (data) => {
    toastSuccess(`退货已确认（${data.returnNo}）`);
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    // 退货低频无连开语义：跳详情看单据（打印凭证入口在详情）
    void router.push(`/sale/return-detail/${data.id}`);
  },
  onError: (err) => {
    if ((err as RequestError).code === ERR.ORDER.RETURN_QTY_EXCEEDED) {
      dialog.warning({
        title: '超出可退余量',
        content: (err as RequestError).message,
        positiveText: '仍要退货',
        negativeText: '取消',
        onPositiveClick: () => submitMut.mutate(true),
      });
      return;
    }
    const r = returnCellMarks(err, lines.value, filled.value);
    if (!r) return;
    cellErrors.value = r.marks;
    if (r.first) lineTableRef.value?.focusCell(r.first.row, r.first.key);
  },
});

function submit() {
  if (filled.value.length === 0) {
    toastWarning('请先录入退货商品');
    return;
  }
  submitMut.mutate(false);
}

const submitting = computed(() => submitMut.isPending.value);

// 清空现场（底栏"清空"与换单复位共用）
function resetScene() {
  resetLines();
  cellErrors.value = {};
  salesOrderId.value = null;
  customerId.value = null;
  remark.value = '';
  returnDate.value = dayjs().format('YYYY-MM-DD');
}

function clearAll() {
  resetScene();
  nextTick(() => lineTableRef.value?.focusCell(0, 'name'));
}

// 归一签换单守卫（与销售开单同款）：现场有任何已填项（半张单也是单）切换前确认
function hasDraft(): boolean {
  return (
    filled.value.length > 0 ||
    salesOrderId.value != null ||
    customerId.value != null ||
    remark.value.trim() !== ''
  );
}

registerTabGuard('SaleReturnCreate', async () => {
  if (!hasDraft()) return true;
  return new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '放弃当前退货现场？',
      content: '当前单据有未保存的内容，切换后将丢失。',
      positiveText: '放弃并切换',
      negativeText: '留在本页',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
    });
  });
});

// 首屏候选：最近 20 张未作废单（打开下拉即有内容；打字走 searchOrders 远程）
onMounted(() => void searchOrders(''));
</script>

<template>
  <doc-shell>
    <template #header>
      <div class="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
        <field-row label="原销售单">
          <n-select
            :value="salesOrderId"
            filterable
            remote
            clearable
            placeholder="搜单号 / 客户 / 商品"
            style="width: 280px"
            :options="orderOptions"
            :loading="orderSearching"
            @search="searchOrders"
            @update:value="onOrderSelect"
            @clear="onOrderClear"
          />
        </field-row>
        <field-row label="客户">
          <customer-select
            v-model:value="customerId"
            allow-clear
            walkin
            placeholder="散客"
          />
        </field-row>
        <field-row label="退货日期">
          <n-date-picker
            v-model:formatted-value="returnDate"
            :clearable="false"
            value-format="yyyy-MM-dd"
            type="date"
          />
        </field-row>
      </div>
    </template>
    <pro-table
      ref="lineTableRef"
      mode="entry"
      caption="退货明细"
      persistence-key="sale-return-create"
      :columns="columns"
      :data="lines"
      :cell-errors="proCellErrors"
      :summary="totals"
      summary-label="合计"
      @insert-row="insertLine"
      @copy-row-above="copyLineAbove"
      @delete-row="removeLine"
    />
    <template #footer>
      <div class="flex flex-col mt-5">
        <field-row
          label="退款金额"
          label-width="84px"
          class="py-6"
        >
          <span class="tabular-nums text-3xl font-semibold leading-[1.2]">
            {{ money(refundTotalPreview) }}
          </span>
          <div
            v-if="hasTax"
            class="leading-[1.5]"
          >
            （商品：{{ money(netTotalPreview) }} ｜ 税钱：{{ money(taxTotalPreview) }}）
          </div>
        </field-row>
        <field-row
          label="备注"
          label-width="84px"
        >
          <n-input
            v-model:value="remark"
            type="textarea"
            class="!w-[610px] h-[80px]"
            :maxlength="500"
            show-count
            clearable
            autosize
            placeholder="单据备注（回车换行）"
          />
        </field-row>
      </div>
    </template>
    <template #actions>
      <n-popconfirm
        v-if="filled.length > 0"
        @positive-click="clearAll"
      >
        <template #trigger>
          <n-button :disabled="submitting">
            清空
          </n-button>
        </template>
        清空当前单据？已录明细与单据头将被丢弃
      </n-popconfirm>
      <n-button
        v-else
        :disabled="submitting"
        @click="clearAll"
      >
        清空
      </n-button>
      <n-button
        type="primary"
        :loading="submitting"
        @click="submit"
      >
        保存
      </n-button>
    </template>
  </doc-shell>
</template>
