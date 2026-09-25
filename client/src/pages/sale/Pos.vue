<script setup lang="ts">
import DocShell from '@/components/shells/DocShell.vue';

defineOptions({ name: 'SalePos' });
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { ProductDto, SaleLastPriceItem } from '@butler/api-contracts';
import { DEFAULT_SURCHARGE_RATE, INVOICE_TAX_RATE } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { fundApi } from '@/api/fund';
import { partnerApi } from '@/api/partner';
import type { RequestError } from '@/api/client';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import PaymentMethodSelect from '@/components/domain/PaymentMethodSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { productSuggest } from '@/components/domain/product-suggest';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import type { EntrySuggest } from '@/components/ui/entry-table';
import { toastAction, toastWarning } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';
import { money } from '@/utils/format';
import { cmpMoney, discountPriceText, invoiceTaxSplit, lineAmountText, modText, moneyText, subText, sumText } from '@/utils/money';
import { posLineColumns } from './pos-line-columns';
import { useSaleLines, type PosLine } from './use-sale-lines';

/**
 * 销售开单（3.3，最高频页面）——单据式三段布局（2026-09-19 版式定稿）：
 * 单据头（客户/日期/单号，先定"卖给谁"）→ EntryTable 明细（键盘流，表格内部滚动）
 * → 结算栏（收银式：应收大字主视觉 + 实收/支付/备注 + 动作）。
 * 名称格输入回车选中商品（productSuggest 服务端混搜：编码/名称/规格/品牌）→
 * 身份字段/价格带出、焦点跳数量（数量默认 1）；单价/折扣率改动 → 折后单价 =
 * round2(单价 × 折扣率/100)；折后单价可直改（抹零，反算折扣率）；行备注随明细提交。
 * 行状态机见 use-sale-lines.ts，列定义见 pos-line-columns.ts。
 * 金额/数量（money.md string 模式）：行状态与提交 body 均为 canonical 文本；
 * 折扣率是比率保持 number（格内原始文本经 normRate 归一）。
 * 结算语义：实收默认=应收（现结零输入）；赊账或部分收款即时提示"挂应收差额 +
 * 该客户应收余额"（资金模块实时推导，仅选中客户后查询），未选客户红字前置拦截。
 * 整单优惠（2026-09-25，D8）：totalPreview 为折前合计，净额 = 折前 − 优惠（钳制
 * 0 ≤ 优惠 ≤ 折前，与服务端 applyOrderDiscount 同口径），结算/挂账/按钮金额全按净额；
 * 抹零 = 优惠的快捷填数（抹到角/抹到元下拉，主键单击按记忆档位直抹、已抹再点清除，
 * 一次性填数不追算——明细变化后优惠保留，砍价/人情价直接手输金额）。
 * 保存成功不跳页——清空现场连续开单，toast 给"打印送货单"入口（待出库单同样可打印）。
 */

interface PayForm {
  customerId?: number | null;
  paymentMethod: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  paidAmount?: string | null;
  discountAmount?: string | null;
}

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
// 校验失败标记（EntryTable cellErrors）：全部非法格红描边 + title 错误信息；输入即消、
// 增删行全清、每次保存失败重标（新对象）——首个非法格另经 focusCell 聚焦
const cellErrors = ref<Record<string, string>>({});

const pay = reactive<PayForm>({ customerId: null, paymentMethod: 'cash', paidAmount: null, discountAmount: null });
const remark = ref('');
const saleDate = ref(dayjs().format('YYYY-MM-DD'));

const {
  lines,
  filled,
  totalPreview,
  onBaseChange,
  onUnitPriceChange,
  onPicked,
  insertLine,
  copyLineAbove,
  removeLine,
  resetLines,
} = useSaleLines();

// 商品候选：productSuggest 标准字段写入（productId/code/brand/name/spec/unit/price、数量默认 1）
// + Pos 语义（onPicked：档案价 → 折扣基准、折后单价重算、末行选品追加新空行）
const baseSuggest = productSuggest({ price: 'salePrice' });
const nameSuggest: EntrySuggest = {
  ...baseSuggest,
  onPick: (p, row, index) => {
    const line = row as PosLine;
    // 新行（空行选品）跟随当前要票模式；换商品保留原行标记（与数量/折扣/备注同保留语义，D9）
    const wasEmpty = line.productId == null && (line.name ?? '').trim() === '';
    baseSuggest.onPick?.(p, row, index);
    onPicked(p as ProductDto, line, index);
    if (wasEmpty) line.invoiced = invoiceMode.value;
  },
};

// ---------------- 要票（D9，2026-09-25） ----------------

// 单头全选 checkbox = 行级标记的批量器（三态：全选/半选/空）；
// invoiceMode 是"新行默认跟随"的粘性意图——只被单头全选改写，行内单独勾选不影响它
const invoiceMode = ref(false);
const invoiceAllChecked = computed(
  () => filled.value.length > 0 && filled.value.every((l) => l.invoiced),
);
const invoiceIndeterminate = computed(() => {
  const some = filled.value.some((l) => l.invoiced);
  return some && !invoiceAllChecked.value;
});
function setAllInvoiced(v: boolean) {
  invoiceMode.value = v;
  for (const l of lines.value) l.invoiced = v;
}

// ---------------- 最近成交价参考（3.3，2026-09-24：单价格下拉双候选，显式选用） ----------------

// 批量参考价：客户已选 + 已绑商品集变化时一次拉齐（queryKey 含两者，散客/无商品不查；
// 客户切换只换参考数据，绝不触碰已录单价——联动仅作用于下拉数据层）
const lastPriceProductIds = computed(() => {
  const ids = new Set<number>();
  for (const l of lines.value) if (l.productId != null) ids.add(l.productId);
  return [...ids].sort((a, b) => a - b);
});
const { data: lastPriceData } = useQuery({
  queryKey: computed(() => ['sale', 'last-price', pay.customerId, lastPriceProductIds.value]),
  queryFn: () =>
    salesApi.saleLastPrice({
      customerId: pay.customerId as number,
      productIds: lastPriceProductIds.value,
    }),
  enabled: computed(() => pay.customerId != null && lastPriceProductIds.value.length > 0),
});
const lastPriceByProduct = computed(() => {
  const m = new Map<number, SaleLastPriceItem>();
  for (const r of lastPriceData.value?.list ?? []) m.set(r.productId, r);
  return m;
});

// 单价格候选：价格参考面板（保持项 2026-09-24 删——伪选项，当前值就在格子里）：
// 首项 = 最近成交价（要票成交带"含票"标注，防 28/31 两轨混引）＋ 加 N 个点现算项（D9）；
// 无成交时首项为 0.00 展示行（onPick 无操作，Enter 等价普通跳格）；其后零售价/进货价。
// 选用分两个写入通道（2026-09-25 修复）：成交价口径（最近成交/加点）写折后价并反算折扣率；
// 基准价口径（零售/进货）写单价列并保留折扣率——此前最近成交价误走基准通道，折扣率 ≠100
// 的行选中后折后价被再乘一次折扣率（28 选中变 7.84），单轨商品不触发故潜伏至今
type PriceSuggestItem = {
  kind: 'last' | 'surcharge' | 'retail' | 'purchase' | 'none';
  label: string;
  /** null = 展示行（最近成交 0.00 / 进货价未设置），选用无意义不写值 */
  price: string | null;
  /** 写入通道：final = 成交价（写折后价反算折扣率）；base = 基准价（写单价列保折扣率） */
  channel: 'final' | 'base';
};
const canSeeCost = usePermission().has('product.cost');
const priceSuggest: EntrySuggest = {
  search: (keyword, row) => {
    const line = row as PosLine;
    if (line.productId == null) return [];
    const last = lastPriceByProduct.value.get(line.productId);
    const items: PriceSuggestItem[] = [];
    if (last) {
      const qty = String(Number(last.qty)); // canonical 两位 → 展示最简（20.00 → 20）
      const invoiceTag = last.invoiced ? '含票，' : ''; // D9：标注轨别，防不含票单误引含票价
      items.push({
        kind: 'last',
        label: `最近成交价：${last.unitPrice} × ${qty} ${line.unit ?? ''}（${invoiceTag}${last.saleDate.slice(5)}）`,
        price: last.unitPrice,
        channel: 'final',
      });
    } else {
      items.push({ kind: 'none', label: '最近成交价：0.00', price: null, channel: 'final' });
    }
    // 加 N 个点（D9）：正常商品要票的现算便利——折后价 ×（1+默认点），零手算；
    // 面价商品该值不是惯例含票价（28 加 10 点 = 30.80 ≠ 31），靠"最近含票价"参考兜底
    if (line.unitPrice != null && cmpMoney(line.unitPrice, '0') > 0) {
      const surchargePrice = discountPriceText(line.unitPrice, 100 + DEFAULT_SURCHARGE_RATE);
      items.push({
        kind: 'surcharge',
        label: `加 ${DEFAULT_SURCHARGE_RATE} 个点：${surchargePrice}（要票）`,
        price: surchargePrice,
        channel: 'final',
      });
    }
    items.push({
      kind: 'retail',
      label: `零售价：${line.salePrice ?? '0.00'}`,
      price: line.salePrice ?? null,
      channel: 'base',
    });
    // 进货价行按 product.cost 显隐（服务端对无权限者已把 purchasePrice 置 null，此处是第二道闸；
    // 有权限但未设置时展示 0.00、选用不写值）
    if (canSeeCost) {
      items.push({
        kind: 'purchase',
        label: `进货价：${line.purchasePrice ?? '0.00'}`,
        price: line.purchasePrice ?? null,
        channel: 'base',
      });
    }
    return items;
  },
  itemKey: (it) => (it as PriceSuggestItem).kind,
  render: (it) => (it as PriceSuggestItem).label,
  onPick: (it, row) => {
    const item = it as PriceSuggestItem;
    if (item.price == null) return; // 展示行（0.00）= 无操作，选中即纯跳格
    const line = row as PosLine;
    if (item.channel === 'base') {
      line.listPrice = item.price;
      onBaseChange(line); // 基准价：写单价列，保留折扣率
    } else {
      line.unitPrice = item.price;
      onUnitPriceChange(line); // 成交价：写折后价，反算折扣率
    }
  },
  // 选中后统一前进跳格（折扣率）：数量在单价之前的链路上必已录好，选用后反跳数量是
  // 倒退、且落回全选态有覆盖数量的误操作风险（pickJumpTo:'qty' 2026-09-24 移除）；
  // 想对齐参考价的"× 20 件"回去改数量，Shift+Tab 一步即到
  // 常驻参考面板（2026-09-24 定稿）:落格即弹 + 无预选 + 打字不关层——价格一直看得见,
  // 但任何采用都必须显式伸手(↓+Enter 或鼠标点击);层开时 Enter/Tab = 跳过(不采用任何
  // 价格),手输改价后回车是普通跳格不被覆盖。空行/自定义行单价为空,格值非空才弹天然过滤
  openOnActivate: true,
  noInitialHighlight: true,
  emptyText: '无价格参考（散客自定义行）',
  width: 360,
};

const columns = posLineColumns({
  suggest: nameSuggest,
  priceSuggest,
  onBaseChange,
  onUnitPriceChange,
});

const totals = computed(() => ({ amount: money(totalPreview.value), remark: '以出库后为准' }));

// ---------------- 整单优惠与抹零（D8，2026-09-25） ----------------

// 生效优惠：非负 + 上限钳制到折前合计（与服务端 applyOrderDiscount 同口径，提交双兜底）；
// 净额 = 折前 − 优惠即应收口径，结算栏所有数字（大字/默认实收/挂账差额/按钮）均以净额为源
const discountValue = computed(() => {
  const raw = pay.discountAmount;
  if (raw == null || cmpMoney(raw, '0') <= 0) return '0.00';
  return cmpMoney(raw, totalPreview.value) > 0 ? moneyText(totalPreview.value) : moneyText(raw);
});
const hasDiscount = computed(() => cmpMoney(discountValue.value, '0') > 0);
const netTotal = computed(() => subText(totalPreview.value, discountValue.value));

// 开票参考（D9）：要票行金额合计（折前口径）→ money-core invoiceTaxSplit 按法定税率价内
// 拆分，基数按要票占比摊整单优惠——与服务端 detail 完全同源同参，预览即落库口径；
// 无要票行为 null，结算栏不显示
const invoiceAmount = computed(() =>
  sumText(
    ...filled.value
      .filter((l) => l.invoiced)
      .map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0')),
  ),
);
const invoiceSummary = computed(() =>
  invoiceTaxSplit({
    netTotal: netTotal.value,
    grossTotal: totalPreview.value,
    invoiceLinesAmount: invoiceAmount.value,
    taxRatePercent: INVOICE_TAX_RATE,
  }),
);
// 勾了要票但折扣率未加点（≤100）的行数：100 也可能是故意送票，只黄字提醒不拦截
const invoicedNoSurcharge = computed(
  () => filled.value.filter((l) => l.invoiced && (l.discountRate ?? 100) <= 100).length,
);

type RoundOffTier = 'jiao' | 'yuan';
const ROUND_OFF_LABELS: Record<RoundOffTier, string> = { jiao: '抹到角', yuan: '抹到元' };
const roundOffTier = ref<RoundOffTier>('yuan'); // 记忆档位：主键单击直抹用，下拉选中即更新

// 零头 = 折前合计 mod 档位（角 = 去分位，元 = 去角分），金额算术走 utils/money
function roundOffCut(tier: RoundOffTier): string {
  return modText(totalPreview.value, tier === 'jiao' ? '0.1' : '1');
}
function applyRoundOff(tier: RoundOffTier) {
  roundOffTier.value = tier;
  pay.discountAmount = roundOffCut(tier);
}
const roundOffOptions = computed(() =>
  (['jiao', 'yuan'] as const).map((tier) => {
    const cut = roundOffCut(tier);
    return {
      key: tier,
      label: `${ROUND_OFF_LABELS[tier]}  −${cut} → ${money(subText(totalPreview.value, cut))}`,
      disabled: cut === '0.00',
    };
  }),
);
const roundOffDisabled = computed(
  () => cmpMoney(totalPreview.value, '0') <= 0 || roundOffOptions.value.every((o) => o.disabled),
);
// 主键单击：已抹 = 清除归零（优惠格随之清空）；未抹 = 按记忆档位直抹（无零头时自然钳 0 无变化）
function onRoundOffMain() {
  if (hasDiscount.value) {
    pay.discountAmount = null;
    return;
  }
  applyRoundOff(roundOffTier.value);
}
function onDiscountAmount(v: string) {
  pay.discountAmount = v === '' ? null : v;
}

// 结算口径：实收输入缺省时，赊账=0（全额挂应收）、其余=全额现结（净额）；差额>0 即赊账/部分收款
const effectivePaid = computed(
  () => pay.paidAmount ?? (pay.paymentMethod === 'credit' ? '0' : netTotal.value),
);
const shortfall = computed(() =>
  cmpMoney(netTotal.value, effectivePaid.value) > 0
    ? subText(netTotal.value, effectivePaid.value)
    : '0.00',
);
const needCustomer = computed(
  () => pay.paymentMethod === 'credit' || cmpMoney(shortfall.value, '0') > 0,
);

// 挂应收时的客户应收余额（资金模块实时推导）：仅"要挂应收且已选客户"时查询；
// 未选客户的红字前置拦截不需要数据
const { data: receivableData } = useQuery({
  queryKey: ['fund', 'receivable'],
  queryFn: () => fundApi.receivableList({}),
  enabled: computed(() => needCustomer.value && pay.customerId != null),
});

// 客户档案（信用额度）：赊账软提示用；随客户切换联动刷新
const { data: customerDetail } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'detail', pay.customerId]),
  queryFn: () => partnerApi.customerDetail({ id: pay.customerId as number }),
  enabled: computed(() => pay.customerId != null),
});
const settleHint = computed(() => {
  if (!needCustomer.value || cmpMoney(netTotal.value, '0') <= 0) return null;
  if (pay.customerId == null) return { error: true, text: '赊账 / 部分收款必须先选择客户' };
  const row = (receivableData.value?.list ?? []).find((r) => r.partyId === pay.customerId);
  const balanceText = row ? `，该客户当前应收余额 ${money(row.balance)}` : '';
  // 信用额度软提示（2026-09-24）：余额 + 本次挂应收 > 额度 → 红字提醒；不拦截（清账/人情
  // 场景照常保存，"请确认你是有意的"——与低于进货价警示同哲学）
  const limit = customerDetail.value?.creditLimit;
  if (limit != null && cmpMoney(sumText(row?.balance ?? '0', shortfall.value), limit) > 0) {
    return {
      error: true,
      text: `将挂应收 ${money(shortfall.value)}${balanceText}，已超信用额度 ${money(limit)}`,
    };
  }
  return { error: false, text: `将挂应收 ${money(shortfall.value)}${balanceText}` };
});

const queryClient = useQueryClient();
const submitMut = useMutation({
  mutationFn: (targetStatus: 'pending' | 'completed') => {
    const total = netTotal.value;
    const paidInput =
      pay.paidAmount == null ? (pay.paymentMethod === 'credit' ? '0' : total) : pay.paidAmount;
    return salesApi.salesCreate({
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      paymentMethod: pay.paymentMethod,
      paidAmount: cmpMoney(paidInput, total) > 0 ? total : moneyText(paidInput),
      targetStatus,
      items: filled.value.map((l) => ({
        productId: l.productId ?? null,
        // 自定义行（productId 空）：名称必填（服务端校验）、单位可选；标准行不传，由档案带出
        name: l.productId == null ? ((l.name ?? '').trim() || null) : null,
        unit: l.productId == null ? (l.unit?.trim() || null) : null,
        qty: l.qty!,
        unitPrice: l.unitPrice!,
        discountRate: Number(l.discountRate),
        invoiced: l.invoiced ?? false,
        remark: l.remark?.trim() || null,
      })),
    });
  },
  onSuccess: (data, targetStatus) => {
    // 连续开单：留在本页清空现场（看单据去销售单列表）；打印入口随 toast 给出
    // （3.3：待出库单同样可打印送货单随货签收）。挂应收会改客户余额，资金查询失效
    resetLines();
    cellErrors.value = {};
    pay.customerId = null;
    pay.paymentMethod = 'cash';
    pay.paidAmount = null;
    pay.discountAmount = null;
    invoiceMode.value = false;
    remark.value = '';
    saleDate.value = dayjs().format('YYYY-MM-DD');
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
    // 本单成交即成为下次的参考价（最近成交价实时推导，刷新参考缓存）
    void queryClient.invalidateQueries({ queryKey: ['sale', 'last-price'] });
    toastAction(
      targetStatus === 'completed'
        ? `已出库（${data.orderNo}）`
        : `已存为待出库（${data.orderNo}）`,
      '打印送货单',
      () => window.open(`/sale/print/${data.id}`, '_blank'),
    );
  },
  onError: (err) => {
    // 校验失败：全部非法格标红 + 定位首个（服务端 details 字段路径 = items.N.field，N 为提交明细
    // 下标；filled 过滤后的下标 ≠ 行下标，须回查 lines 取真实行号）
    const e = err as RequestError;
    if (e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return;
    const marks: Record<string, string> = {};
    let first: { row: number; key: string } | null = null;
    for (const d of e.details as Array<{ field?: string; message?: string }>) {
      const m =
        typeof d.field === 'string'
          ? /^items\.(\d+)\.(qty|unitPrice|discountRate|productId)$/.exec(d.field)
          : null;
      if (!m) continue;
      const rowIdx = lines.value.indexOf(filled.value[Number(m[1])]);
      if (rowIdx < 0) continue;
      const key = m[2] === 'productId' ? 'name' : m[2];
      marks[`${rowIdx}:${key}`] = d.message ?? '';
      if (!first) first = { row: rowIdx, key };
    }
    cellErrors.value = marks;
    if (first) lineTableRef.value?.focusCell(first.row, first.key);
  },
});

const submitting = computed(() => submitMut.isPending.value);

function submit(targetStatus: 'pending' | 'completed') {
  if (filled.value.length === 0) {
    toastWarning('请先录入商品');
    return;
  }
  if (needCustomer.value && pay.customerId == null) {
    toastWarning('赊账或部分收款必须先选择客户');
    return;
  }
  submitMut.mutate(targetStatus);
}

function onPaidAmount(v: string) {
  pay.paidAmount = v === '' ? null : v;
}

</script>

<template>
  <doc-shell :rail-inset="-8">
    <template #header>
      <div
        class="flex flex-none flex-wrap justify-between items-center gap-x-[15px] gap-y-[8px]"
      >
        <n-form-item
          label="客户"
          label-placement="left"
          :show-feedback="false"
        >
          <customer-select
            v-model:value="pay.customerId"
            allow-clear
            allow-create
            placeholder="散客"
          />
        </n-form-item>
        <n-form-item
          label="要票"
          label-placement="left"
          :show-feedback="false"
        >
          <!-- D9：全选 checkbox 三态（全选/半选/空）= 行级要票标记的批量器 -->
          <n-checkbox
            :checked="invoiceAllChecked"
            :indeterminate="invoiceIndeterminate"
            @update:checked="setAllInvoiced"
          />
        </n-form-item>
        <n-form-item
          label="单据日期"
          label-placement="left"
          :show-feedback="false"
        >
          <n-date-picker
            v-model:formatted-value="saleDate"
            :clearable="false"
            value-format="yyyy-MM-dd"
            type="date"
          />
        </n-form-item>
      </div>
    </template>
    <entry-table
      ref="lineTableRef"
      caption="销售明细"
      persistence-key="sale-pos"
      :columns="columns"
      :rows="lines"
      :cell-errors="cellErrors"
      :totals="totals"
      totals-label="合计"
      @insert-row="insertLine"
      @copy-row-above="copyLineAbove"
      @delete-row="removeLine"
    >
      <!-- 要票勾选列（D9）：slot 自定义渲染，不进跳格链；空行勾选无业务意义但保持一致可点 -->
      <template #invoiced="{ row }">
        <n-checkbox
          :checked="row.invoiced ?? false"
          @update:checked="(v: boolean) => (row.invoiced = v)"
        />
      </template>
    </entry-table>
    <template #footer>
      <div class="my-[18px] flex flex-wrap items-start gap-x-[24px] gap-y-[12px]">
        <div>
          <div class="text-[13px] text-black/45">
            整单优惠（抹零 / 砍价让利）
          </div>
          <div class="mt-[4px] flex items-center gap-[8px]">
            <div class="w-[148px]">
              <money-input
                :model-value="pay.discountAmount ?? ''"
                :precision="2"
                min="0"
                placeholder="0.00"
                @update:model-value="onDiscountAmount"
              />
            </div>
            <n-button-group size="small">
              <n-button
                :type="hasDiscount ? 'primary' : 'default'"
                :disabled="roundOffDisabled"
                @click="onRoundOffMain"
              >
                {{ hasDiscount ? `已抹 ${money(discountValue)}` : '抹零' }}
              </n-button>
              <n-dropdown
                trigger="click"
                :options="roundOffOptions"
                @select="applyRoundOff"
              >
                <n-button
                  :type="hasDiscount ? 'primary' : 'default'"
                  class="px-[6px]"
                  :disabled="roundOffDisabled"
                  :focusable="false"
                >
                  <ui-icon
                    name="chevron-down"
                    :size="13"
                  />
                </n-button>
              </n-dropdown>
            </n-button-group>
          </div>
        </div>
      </div>
      <div class="flex flex-wrap items-start gap-x-[24px] gap-y-[12px]">
        <div class="min-w-[240px]">
          <div class="text-[13px] text-black/45">
            应收合计
          </div>
          <div class="text-[26px] font-semibold leading-[1.2] text-black/88">
            {{ money(netTotal) }}
          </div>
          <div
            v-if="hasDiscount"
            class="text-[13px] leading-[1.5] text-black/45 line-through"
          >
            原价 {{ money(totalPreview) }}
          </div>
          <div
            v-if="settleHint"
            class="mt-[2px] text-[13px] leading-[1.5]"
            :class="settleHint.error ? 'text-[color:var(--color-error)]' : 'text-black/45'"
          >
            {{ settleHint.text }}
          </div>
          <!-- 开票参考（D9）：含税基数按法定税率价内拆分，纯展示——开票系统抄录用 -->
          <div
            v-if="invoiceSummary"
            class="mt-[2px] text-[13px] leading-[1.5] text-black/45"
          >
            开票参考：{{ money(invoiceSummary.base) }} = 不含税
            {{ money(invoiceSummary.amountExTax) }} + 税额 {{ money(invoiceSummary.taxAmount) }}（{{
              INVOICE_TAX_RATE
            }}%）
          </div>
          <!-- 勾了要票但折扣率未加点：软提醒不拦截（100 可能是故意送票） -->
          <div
            v-if="invoicedNoSurcharge > 0"
            class="text-[13px] leading-[1.5] text-[color:var(--color-warning)]"
          >
            {{ invoicedNoSurcharge }} 个要票行未加点，请确认
          </div>
        </div>
        <div>
          <div class="text-[13px] text-black/45">
            实收（部分收款挂应收）
          </div>
          <div class="mt-[4px] w-[150px]">
            <money-input
              :model-value="pay.paidAmount ?? ''"
              :precision="2"
              min="0"
              :placeholder="
                pay.paymentMethod === 'credit'
                  ? '默认 0，全额挂应收'
                  : `默认 ${money(netTotal)}`
              "
              @update:model-value="onPaidAmount"
            />
          </div>
        </div>
        <div>
          <div class="text-[13px] text-black/45">
            支付方式
          </div>
          <div class="mt-[4px] w-[130px]">
            <payment-method-select v-model:value="pay.paymentMethod" />
          </div>
        </div>
        <div class="min-w-[180px] flex-1">
          <div class="text-[13px] text-black/45">
            单据备注
          </div>
          <div class="mt-[4px]">
            <n-input
              v-model:value="remark"
              :maxlength="500"
              placeholder="如：明天下午给张三送货"
            />
          </div>
        </div>
      </div>
      <div class="mt-[12px] flex justify-end gap-[8px]">
        <n-button
          :loading="submitting"
          @click="submit('pending')"
        >
          存为待出库
        </n-button>
        <n-button
          type="primary"
          size="large"
          :loading="submitting"
          @click="submit('completed')"
        >
          立即出库（{{ money(netTotal) }}）
        </n-button>
      </div>
    </template>
    <template #actions>
      <n-button>操作</n-button>
    </template>
  </doc-shell>
</template>
