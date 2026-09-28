<script setup lang="ts">
import DocShell from '@/components/shells/DocShell.vue';

defineOptions({ name: 'SalePos' });
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { ProductDto, SaleLastPriceItem } from '@butler/api-contracts';
import { TAX_RATE_OPTIONS } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { fundApi } from '@/api/fund';
import { partnerApi } from '@/api/partner';
import type { RequestError } from '@/api/client';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { productSuggest } from '@/components/domain/product-suggest';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import type { EntrySuggest } from '@/components/ui/entry-table';
import { toastSuccess, toastWarning } from '@/api/toast';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { usePermission } from '@/composables/use-permission';
import { money } from '@/utils/format';
import { invoiceReference } from '@butler/money-core';
import {
  cmpMoney,
  lineAmountText,
  modText,
  moneyText,
  subText,
  sumText,
  taxText,
} from '@/utils/money';
import { posLineColumns } from './pos-line-columns';
import { normTax, useSaleLines, type PosLine } from './use-sale-lines';

/**
 * 销售开单（3.3，最高频页面）——单据式三段布局（2026-09-19 定稿；2026-09-26 结算区重排）：
 * 单据头（客户/日期/单号，先定"卖给谁"；客户框右侧常显"还欠/多收"小字——E1 实时
 * 推导、超信用额度红字、零欠款不显示，店员陈述句文案，全收路径的催收上下文）→ EntryTable 明细（键盘流，表格内部滚动）
 * → 结算区左对齐栏式（2026-09-27 二次收敛）：420px 栏与单据头/备注同一起点，
 * 标签列固定 84px——优惠输入 / 应收大字 / 实收输入同一竖直线；
 * 优惠（纯输入；折前小字内联其右——仅优惠存在时出现，让利基数贴输入框，
 * 出现/消失零跳动，无优惠时与应收恒等不展示）→ 应收大字 + 抹零贴其右（直接
 * 改变应收，反馈最短）→ 税额参考缩进对齐金额列（按需）——三者构成账单区；
 * 分隔线 = 账单区|收款台区分界（算钱 → 收钱的阶段转换）→ 收款台单行（2026-09-28
 * 默认翻转，结算方式下拉已删）：散客=实收由系统代管显示应收、禁用（悬停 Tooltip
 * 解释+指路选客户，D3 物理化——错误做不出来）；选客户=输入解禁、默认 0.00 挂账
 * （错得可见：忘操作只虚挂应收，客户余额立即可见可收款冲平，不虚记现金收入）、
 * "全收"一键置应收（写入当下值，明细再变由差额提示兜底）；挂账提示随行换行；
 * 整单优惠不设展示行（优惠输入框即值）；备注全宽收底
 * → actions 常驻底栏三键（2026-09-28）：清空（有有效明细时确认，含结算/备注全复位，
 * 焦点回首行商品格）/ 保存并打印（成功后直达打印页——点击时同步开占位窗保住用户
 * 手势防弹窗拦截，失败关窗）/ 保存主按钮（2026-09-28 更名：两态化后保存即出库
 * 只有一种保存，与"保存并打印"同族命名；不带金额——应收大字/实收框就在正上方，
 * 按钮金额是第四遍冗余且宽度随金额跳动；成功纯文字回执带单号）。
 * 名称格输入回车选中商品（productSuggest 服务端混搜：编码/名称/规格/品牌）→
 * 身份字段/价格带出、焦点跳数量（数量默认 1）；单价/折扣率改动 → 折后单价 =
 * round2(单价 × 折扣率/100)；折后单价可直改（抹零，反算折扣率）；行备注随明细提交。
 * 行状态机见 use-sale-lines.ts，列定义见 pos-line-columns.ts。
 * 金额/数量（money.md string 模式）：行状态与提交 body 均为 canonical 文本；
 * 折扣率是比率保持 number（格内原始文本经 normRate 归一）。
 * 结算语义（2026-09-28 金额驱动 + 默认翻转，E3）：散客=代管收清；客户=0 挂账/
 * 全收一键/部分直输，挂应收即时提示"差额 + 该客户应收余额"（资金模块实时推导）；
 * 客户下拉置顶"零售散客"项（选中即回散客，CustomerSelect walkin）；落库结算标记
 * 由服务端按金额派生（收清=现结、未收清=赊账）。
 * 整单优惠（2026-09-25 D8；2026-09-26 价税口径）：grossPreview 为折前价税合计，
 * 净额 = 折前价税 − 优惠（钳制
 * 0 ≤ 优惠 ≤ 折前，与服务端 applyOrderDiscount 同口径），结算/挂账/按钮金额全按净额；
 * 抹零 = 优惠的快捷填数（抹到角/抹到元下拉，主键单击按记忆档位直抹、已抹再点清除，
 * 一次性填数不追算——明细变化后优惠保留，砍价/人情价直接手输金额）。
 * 保存成功不跳页——清空现场连续开单（纯文字回执带单号）；打印走"保存并打印"键
 * 直达打印页（出库后打印随货签收，占位窗防拦截见 actions 注释）。
 */

interface PayForm {
  customerId?: number | null;
  paidAmount?: string | null;
  discountAmount?: string | null;
}

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
// 校验失败标记（EntryTable cellErrors）：全部非法格红描边 + title 错误信息；输入即消、
// 增删行全清、每次保存失败重标（新对象）——首个非法格另经 focusCell 聚焦
const cellErrors = ref<Record<string, string>>({});

const pay = reactive<PayForm>({
  customerId: null,
  paidAmount: null,
  discountAmount: null,
});

// 散客↔客户边界：实收回默认（→散客 = 应收代管；→客户 = 0.00 挂账，由 paidDisplay
// 呈现）——客户间切换保留已输值（同一筐货的实收意向不随客户名变）
watch(
  () => pay.customerId,
  (id, old) => {
    if ((id == null) !== (old == null)) pay.paidAmount = null;
  },
);
const remark = ref('');
const saleDate = ref(dayjs().format('YYYY-MM-DD'));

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
  resetLines,
} = useSaleLines();

// 商品候选：productSuggest 标准字段写入（productId/code/brand/name/spec/unit/price、数量默认 1）
// + Pos 语义（onPicked：档案价 → 折扣基准、折后单价重算、末行选品追加新空行）
const baseSuggest = productSuggest({ price: 'salePrice' });
const nameSuggest: EntrySuggest = {
  ...baseSuggest,
  onPick: (p, row, index) => {
    baseSuggest.onPick?.(p, row, index);
    onPicked(p as ProductDto, row as PosLine, index);
  },
};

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
// 首项 = 最近成交价（Enter 即采用，回车顺路）；无成交时首项为 0.00 展示行（onPick 无
// 操作，Enter 等价普通跳格，天然垫底）；其后零售价/进货价（↓ 换高亮选用）。打字即关层
// （inputTrigger:false）——看价靠落格、改价靠打字，手输后 Enter 是普通跳格不被覆盖
type PriceSuggestItem = {
  kind: 'last' | 'retail' | 'purchase' | 'none';
  label: string;
  /** null = 展示行（最近成交 0.00 / 进货价未设置），选用无意义不写值 */
  price: string | null;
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
      items.push({
        kind: 'last',
        label: `最近成交价：${last.unitPrice} × ${qty} ${line.unit ?? ''}（${last.saleDate.slice(5)}）`,
        price: last.unitPrice,
      });
    } else {
      items.push({ kind: 'none', label: '最近成交价：0.00', price: null });
    }
    items.push({
      kind: 'retail',
      label: `零售价：${line.salePrice ?? '0.00'}`,
      price: line.salePrice ?? null,
    });
    // 进货价行按 product.cost 显隐（服务端对无权限者已把 purchasePrice 置 null，此处是第二道闸；
    // 有权限但未设置时展示 0.00、选用不写值）
    if (canSeeCost) {
      items.push({
        kind: 'purchase',
        label: `进货价：${line.purchasePrice ?? '0.00'}`,
        price: line.purchasePrice ?? null,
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
    line.listPrice = item.price;
    onBaseChange(line); // 联动折后单价（onPick 不走 onChange 输入通道，须手动补）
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

// 税率候选（与单价格参考面板同范式，纯展示参考）：search 无视关键词——落格/打字
// 始终展示同一组常用法定税率，不随输入过滤；无预选——层开时 Enter/Tab 跳过不打扰
// 键盘流，↓ 导航或点选才显式采用。税率本身自由输入（0–100 两位小数，契约把关），
// 候选只是快捷采用常用档位。候选 0 标"0%（免税）"说明含义，浏览态由列 format 降噪
// 显示"—"
type TaxRateItem = { rate: number };
const taxRateSuggest: EntrySuggest = {
  search: () => TAX_RATE_OPTIONS.map((rate) => ({ rate })),
  itemKey: (it) => String((it as TaxRateItem).rate),
  render: (it) => {
    const r = (it as TaxRateItem).rate;
    return r === 0 ? '0%（免税）' : `${r}%`;
  },
  onPick: (it, row) => {
    (row as PosLine).taxRate = (it as TaxRateItem).rate;
  },
  openOnActivate: true,
  noInitialHighlight: true,
  width: 180,
};

const columns = posLineColumns({
  suggest: nameSuggest,
  priceSuggest,
  taxRateSuggest,
  onBaseChange,
  onUnitPriceChange,
});

// 合计行（吸底 tfoot，文本按列落位）：数量/金额/税额三项合计，与 filled 有效行口径一致
// （金额/税额同为折前；价税口径 2026-09-26 税额计入应收——应收见结算区 = 折前价税 − 优惠）；
// 数量 canonical 求和后最简展示（20.00 → 20，与数量格 minimalDecimal 同观感）；
// 2026-09-28 表外固定合计条（与列解耦，列序/显隐/横滚不影响）——单据级金额
// （优惠/应收/实收）不进合计条，归结算区；"以出库后为准"降为合计条尾部弱化备注
const totals = computed(() => [
  { label: '数量', value: String(Number(qtyTotalPreview.value)) },
  { label: '金额', value: money(totalPreview.value) },
  { label: '税额', value: money(taxTotalPreview.value) },
]);

// ---------------- 整单优惠与抹零（D8，2026-09-25） ----------------

// 生效优惠：非负 + 上限钳制到折前价税合计（与服务端 applyOrderDiscount 同口径，提交双兜底）；
// 净额 = 折前价税 − 优惠即应收口径（价税合计口径，2026-09-26），结算栏所有数字
// （大字/默认实收/挂账差额/按钮）均以净额为源
const discountValue = computed(() => {
  const raw = pay.discountAmount;
  if (raw == null || cmpMoney(raw, '0') <= 0) return '0.00';
  return cmpMoney(raw, grossPreview.value) > 0
    ? moneyText(grossPreview.value)
    : moneyText(raw);
});
const hasDiscount = computed(() => cmpMoney(discountValue.value, '0') > 0);
const netTotal = computed(() => subText(grossPreview.value, discountValue.value));

// 开票参考（价税口径 2026-09-26，应收即价税合计，参考回答"其中多少是税"）：
// money-core invoiceReference 与服务端 detail 同源同值——无优惠 = Σ行税额/Σ行金额直取，
// 有优惠 = 优惠按行价税占比摊到行、行内倒挤（税基按净额）；net + tax ≡ 应收 一分不差
const invoiceRef = computed(() =>
  invoiceReference(
    filled.value.map((l) => ({
      amount: lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'),
      taxAmount: taxText(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'), normTax(l.taxRate)),
      taxRate: normTax(l.taxRate),
    })),
    discountValue.value,
  ),
);
const hasTax = computed(() => cmpMoney(invoiceRef.value.tax, '0') > 0);

type RoundOffTier = 'jiao' | 'yuan';
const ROUND_OFF_LABELS: Record<RoundOffTier, string> = { jiao: '抹到角', yuan: '抹到元' };
const roundOffTier = ref<RoundOffTier>('yuan'); // 记忆档位：主键单击直抹用，下拉选中即更新

// 零头 = 折前价税合计 mod 档位（角 = 去分位，元 = 去角分），金额算术走 utils/money
function roundOffCut(tier: RoundOffTier): string {
  return modText(grossPreview.value, tier === 'jiao' ? '0.1' : '1');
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
      label: `${ROUND_OFF_LABELS[tier]}  −${cut} → ${money(subText(grossPreview.value, cut))}`,
      disabled: cut === '0.00',
    };
  }),
);
const roundOffDisabled = computed(
  () =>
    cmpMoney(grossPreview.value, '0') <= 0 || roundOffOptions.value.every((o) => o.disabled),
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

// 展示与提交统一模型（2026-09-28 默认翻转）：散客=系统代管显示应收（禁用，悬停解释，
// 忘操作不可能错）；客户=可输、缺省 0.00 挂账（错得可见：忘操作只虚挂应收——客户余额
// 立即可见、收款即冲平，而非虚记现金收入的静默腐蚀），全收一键置应收。结算方式由金额
// 派生，无人工选择（E3）
const paidDisplay = computed(() =>
  pay.customerId == null ? netTotal.value : (pay.paidAmount ?? '0.00'),
);
const shortfall = computed(() =>
  cmpMoney(netTotal.value, paidDisplay.value) > 0
    ? subText(netTotal.value, paidDisplay.value)
    : '0.00',
);
const needCustomer = computed(() => cmpMoney(shortfall.value, '0') > 0);

// 全收一键：实收 = 当下应收（写入的是当下值；其后明细再变由差额提示即时兜底，不做自动跟随）
function collectFull() {
  pay.paidAmount = moneyText(netTotal.value);
}

// 客户应收余额（资金模块 E1 实时推导）：选中客户即查——客户框右侧欠款常显与挂账提示共用
const { data: receivableData } = useQuery({
  queryKey: ['fund', 'receivable'],
  queryFn: () => fundApi.receivableList({}),
  enabled: computed(() => pay.customerId != null),
});

// 客户档案（信用额度）：欠款红字与赊账软提示用；随客户切换联动刷新
const { data: customerDetail } = useQuery({
  queryKey: computed(() => ['partner', 'customer', 'detail', pay.customerId]),
  queryFn: () => partnerApi.customerDetail({ id: pay.customerId as number }),
  enabled: computed(() => pay.customerId != null),
});

const customerBalanceRow = computed(() => {
  if (pay.customerId == null) return null;
  return (receivableData.value?.list ?? []).find((r) => r.partyId === pay.customerId) ?? null;
});

// 客户框右侧欠款小字（2026-09-28）：>0 显示"还欠"（超信用额度红字）；<0 显示"多收"；
// =0 不显示——有事才说。文案是店员陈述句而非字段名（"还欠 ¥X / 多收 ¥X"念出来就是
// 人话；"当前欠款/预收"是记账术语，留在文档里）。全收路径的催收上下文（批发收款跨单据是常态）
const customerArrears = computed(() => {
  const row = customerBalanceRow.value;
  if (row == null) return null;
  if (cmpMoney(row.balance, '0') > 0) {
    const limit = customerDetail.value?.creditLimit;
    return {
      text: `还欠 ${money(row.balance)}`,
      error: limit != null && cmpMoney(row.balance, limit) > 0,
    };
  }
  if (cmpMoney(row.balance, '0') < 0) {
    return { text: `多收 ${money(subText('0.00', row.balance))}`, error: false };
  }
  return null;
});

const settleHint = computed(() => {
  if (!needCustomer.value || cmpMoney(netTotal.value, '0') <= 0) return null;
  if (pay.customerId == null) return { error: true, text: '赊账 / 部分收款必须先选择客户' };
  const row = customerBalanceRow.value;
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
// 保存并打印的占位窗（2026-09-28）：点击时同步开 about:blank 占位保住用户手势，请求
// 成功后再导航到打印页——弹窗拦截器不放行"脱离手势调用栈"的 window.open，这是异步
// 后开窗防丢的标准做法；失败即关占位窗
let printWindow: Window | null = null;

const submitMut = useMutation({
  mutationFn: (_vars: { print: boolean }) => {
    const total = netTotal.value;
    return salesApi.salesCreate({
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      paidAmount:
        cmpMoney(paidDisplay.value, total) > 0 ? total : moneyText(paidDisplay.value),
      items: filled.value.map((l) => ({
        productId: l.productId ?? null,
        // 自定义行（productId 空）：名称必填（服务端校验）、单位可选；标准行不传，由档案带出
        name: l.productId == null ? (l.name ?? '').trim() || null : null,
        unit: l.productId == null ? l.unit?.trim() || null : null,
        qty: l.qty!,
        unitPrice: l.unitPrice!,
        discountRate: Number(l.discountRate),
        taxRate: normTax(l.taxRate),
        remark: l.remark?.trim() || null,
      })),
    });
  },
  onSuccess: (data, vars) => {
    // 连续开单：留在本页清空现场（看单据去销售单列表）。挂应收会改客户余额，资金查询失效
    resetScene();
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
    // 本单成交即成为下次的参考价（最近成交价实时推导，刷新参考缓存）
    void queryClient.invalidateQueries({ queryKey: ['sale', 'last-price'] });
    if (vars.print) {
      // C-Lodop 在场走静默打印（占位窗清掉防中途探测转正留下空白页）；失败降级开打印页
      if (clodopAvailable()) {
        closePrintWindow();
        void printDeliveryViaClodop(data.id).then((r) => {
          if (r === 'printed') {
            toastSuccess(`已发送打印（${data.orderNo}）`);
          } else {
            toastWarning('C-Lodop 打印失败，已打开打印页');
            gotoPrintWindow(`/sale/print/${data.id}`);
          }
        });
      } else {
        gotoPrintWindow(`/sale/print/${data.id}`);
      }
    } else {
      toastSuccess(`已出库（${data.orderNo}）`);
    }
  },
  onError: (err) => {
    closePrintWindow();
    // 校验失败：全部非法格标红 + 定位首个（服务端 details 字段路径 = items.N.field，N 为提交明细
    // 下标；filled 过滤后的下标 ≠ 行下标，须回查 lines 取真实行号）
    const e = err as RequestError;
    if (e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return;
    const marks: Record<string, string> = {};
    let first: { row: number; key: string } | null = null;
    for (const d of e.details as Array<{ field?: string; message?: string }>) {
      const m =
        typeof d.field === 'string'
          ? /^items\.(\d+)\.(qty|unitPrice|discountRate|taxRate|productId)$/.exec(d.field)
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
// 提交中标记点击来源：两键各自转圈、互禁用，避免双 loading 并转
const printMode = ref(false);

// 清空现场（保存成功与底栏"清空"共用）：明细/结算/备注/日期全复位到初始开单态
function resetScene() {
  resetLines();
  cellErrors.value = {};
  pay.customerId = null;
  pay.paidAmount = null;
  pay.discountAmount = null;
  remark.value = '';
  saleDate.value = dayjs().format('YYYY-MM-DD');
}

function openPrintWindow() {
  printWindow = window.open('', '_blank');
}

// 占位窗存在则原窗导航；被拦/被手动关闭则退回直接开窗，再失败给兜底提示（不静默丢打印）
function gotoPrintWindow(url: string) {
  if (printWindow && !printWindow.closed) {
    printWindow.location.href = url;
    printWindow = null;
    return;
  }
  if (!window.open(url, '_blank')) {
    toastWarning('打印页被浏览器拦截，请到销售单列表打印');
  }
}

function closePrintWindow() {
  if (printWindow && !printWindow.closed) printWindow.close();
  printWindow = null;
}

// 提交前校验（两个出口共用）：空单与赊账/部分收款未选客户前置拦截
function assertSubmittable(): boolean {
  if (filled.value.length === 0) {
    toastWarning('请先录入商品');
    return false;
  }
  if (needCustomer.value && pay.customerId == null) {
    toastWarning('赊账或部分收款必须先选择客户');
    return false;
  }
  return true;
}

function submit() {
  if (!assertSubmittable()) return;
  printMode.value = false;
  submitMut.mutate({ print: false });
}

function submitAndPrint() {
  if (!assertSubmittable()) return;
  printMode.value = true;
  // C-Lodop 静默打印不需要浏览器开窗手势；占位窗仅为降级路径备着（探测在途时按降级备）
  if (!clodopAvailable()) openPrintWindow();
  submitMut.mutate({ print: true });
}

// 底栏"清空"：整单放弃重开（有有效明细时模板侧弹确认），焦点回首行商品格衔接键盘流
function clearAll() {
  resetScene();
  nextTick(() => lineTableRef.value?.focusCell(0, 'name'));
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
        <field-row label="客户">
          <div class="flex items-center gap-x-[8px]">
            <customer-select
              v-model:value="pay.customerId"
              allow-clear
              allow-create
              walkin
              placeholder="散客"
            />
            <span
              v-if="customerArrears"
              class="whitespace-nowrap text-[13px]"
              :class="{ 'text-[color:var(--color-error)]': customerArrears.error }"
            >
              {{ customerArrears.text }}
            </span>
          </div>
        </field-row>
        <field-row label="单据日期">
          <n-date-picker
            v-model:formatted-value="saleDate"
            :clearable="false"
            value-format="yyyy-MM-dd"
            type="date"
          />
        </field-row>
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
      totals-note="以出库后为准"
      @insert-row="insertLine"
      @copy-row-above="copyLineAbove"
      @delete-row="removeLine"
    />
    <template #footer>
      <div class="flex flex-col mt-[20px]">
        <field-row label="原价" label-width="84px">
          <span class="text-[16px]">{{ money(grossPreview) }}</span>
        </field-row>
        <field-row label="优惠" label-width="84px" class="mt-[12px]">
          <money-input
            style="width: 180px"
            :model-value="pay.discountAmount ?? ''"
            :precision="2"
            min="0"
            placeholder="0.00"
            @update:model-value="onDiscountAmount"
          />
          <n-button-group>
            <n-button
              :type="hasDiscount ? 'primary' : 'default'"
              :disabled="roundOffDisabled"
              @click="onRoundOffMain"
            >
              {{ hasDiscount ? `已抹 ${money(discountValue)}` : '抹零' }}
            </n-button>
            <n-dropdown trigger="click" :options="roundOffOptions" @select="applyRoundOff">
              <n-button
                :type="hasDiscount ? 'primary' : 'default'"
                class="px-[6px]"
                :disabled="roundOffDisabled"
                :focusable="false"
              >
                <ui-icon name="chevron-down" :size="13" />
              </n-button>
            </n-dropdown>
          </n-button-group>
        </field-row>
        <n-divider />
        <field-row label="应收合计" label-width="84px">
          <span class="tabular-nums text-[28px] font-semibold leading-[1.2]">
            {{ money(netTotal) }}
          </span>
          <div v-if="hasTax" class="leading-[1.5]">
            （商品：{{ money(invoiceRef.net) }} ｜ 税钱：{{ money(invoiceRef.tax) }}）
          </div>
        </field-row>
        <n-divider />
        <field-row label="本次实收" label-width="84px">
          <n-tooltip :disabled="pay.customerId != null" trigger="hover">
            <template #trigger>
              <money-input
                style="width: 180px"
                :model-value="paidDisplay"
                :precision="2"
                min="0"
                :disabled="pay.customerId == null"
                @update:model-value="onPaidAmount"
              />
            </template>
            散客现结自动收清；挂账 / 部分收款请先选客户
          </n-tooltip>
          <n-button v-if="pay.customerId != null" :focusable="false" @click="collectFull">
            全收
          </n-button>
          <div
            v-if="settleHint"
            class="leading-[1.5]"
            :class="settleHint.error ? 'text-[color:var(--color-error)]' : 'text-black/60'"
          >
            {{ settleHint.text }}
          </div>
        </field-row>
        <field-row label="备注" label-width="84px" class="mt-[12px]">
          <n-input
            type="textarea"
            class="!w-[610px] h-[80px]"
            v-model:value="remark"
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
      <n-popconfirm v-if="filled.length > 0" @positive-click="clearAll">
        <template #trigger>
          <n-button :disabled="submitting">清空</n-button>
        </template>
        清空当前单据？已录明细与结算信息将被丢弃
      </n-popconfirm>
      <n-button v-else :disabled="submitting" @click="clearAll">清空</n-button>
      <n-button
        type="primary"
        ghost
        :loading="submitting && printMode"
        :disabled="submitting"
        @click="submitAndPrint"
      >
        保存并打印
      </n-button>
      <n-button
        type="primary"
        :loading="submitting && !printMode"
        :disabled="submitting"
        @click="submit"
      >
        保存
      </n-button>
    </template>
  </doc-shell>
</template>
