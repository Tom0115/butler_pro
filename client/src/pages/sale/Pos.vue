<script setup lang="ts">
import DocShell from '@/components/shells/DocShell.vue';

defineOptions({ name: 'SalePos' });
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { salesApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { toastSuccess, toastWarning, dialog } from '@/api/toast';
import { registerTabGuard } from '@/composables/tab-guard';
import type { SaleHoldDetailDto, SaleHoldRowDto } from '@butler/api-contracts';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { markSalePrinted } from '@/utils/print/mark-printed';
import { money } from '@/utils/format';
import { invoiceReference } from '@butler/money-core';
import { cmpMoney, lineAmountText, modText, moneyText, subText, taxText } from '@/utils/money';
import { posLineColumns } from './pos-line-columns';
import {
  isEffectiveLine,
  normTax,
  saleCellMarks,
  saleItemsOf,
  useSaleLines,
} from './use-sale-lines';
import { useSaleSuggests } from './sale-suggests';
import { orderBackfill } from './use-order-source';
import BatchRateHeader from './BatchRateHeader.vue';

/**
 * 销售开单（3.3，最高频页面）——单据式三段布局（2026-09-19 定稿；2026-09-26 结算区重排）：
 * 单据头（客户/日期，先定"卖给谁"）→ ProTable 明细（键盘流，表格内部滚动）
 * → 结算区左对齐栏式：420px 栏与单据头/备注同一起点，标签列固定 84px——
 * 优惠输入（折前小字内联其右——仅优惠存在时出现，让利基数贴输入框，
 * 出现/消失零跳动，无优惠时与应收恒等不展示）→ 应收大字 + 抹零贴其右（直接
 * 改变应收，反馈最短）→ 税额参考缩进对齐金额列（按需）——三者构成账单区；
 * 备注全宽收底 → actions 常驻底栏三键：清空（有有效明细时确认，含结算/备注全复位，
 * 焦点回首行商品格）/ 保存并打印（成功后直达打印页——点击时同步开占位窗保住用户
 * 手势防弹窗拦截，失败关窗）/ 保存主按钮（保存即出库只有一种保存；成功纯文字回执带单号）。
 * 恒现结（2026-10-04 精简）：资金域退役，无赊账/挂账/实收概念——客户仅为归属与
 * 开票抬头保留；结算区只算应收（折前价税 − 优惠），收钱在系统外完成。
 * 名称格输入回车选中商品（productSuggest 服务端混搜：编码/名称/规格/品牌）→
 * 身份字段/价格带出、焦点跳数量（数量默认 1）；单价/折扣率改动 → 折后单价 =
 * round2(单价 × 折扣率/100)；折后单价可直改（抹零，反算折扣率）；行备注随明细提交。
 * 行状态机见 use-sale-lines.ts，列定义见 pos-line-columns.ts。
 * 金额/数量（money.md string 模式）：行状态与提交 body 均为 canonical 文本；
 * 折扣率是比率保持 number（格内原始文本经 normRate 归一）。
 * 整单优惠（2026-09-25 D8；2026-09-26 价税口径）：grossPreview 为折前价税合计，
 * 净额 = 折前价税 − 优惠（钳制 0 ≤ 优惠 ≤ 折前，与服务端 applyOrderDiscount 同口径）；
 * 抹零 = 优惠的快捷填数（抹到角/抹到元下拉，主键单击按记忆档位直抹、已抹再点清除，
 * 一次性填数不追算——明细变化后优惠保留，砍价/人情价直接手输金额）。
 * 保存成功不跳页——清空现场连续开单（纯文字回执带单号）；打印走"保存并打印"键
 * 直达打印页（出库后打印随货签收，占位窗防拦截见 actions 注释）。
 * 批量涂刷（2026-10-06 二次定稿）：入口 = 折扣率/税率列头的涂刷图标（BatchRateHeader
 * 弹层，回车即刷、值有页面会话记忆），仅刷行生效行——与列显示时机门同判据，看得见的
 * 率才被刷、空行不写；折扣率对有基准价的被刷行重算折后单价；逻辑见 use-sale-lines。
 * 开票列开关（2026-10-06 定稿，三次修订关闭即清税）：单据头"开票"意图按钮（点亮主色
 * ghost + ✓）= 本单开票模式——税与开票绑定（税点跟发票走），关闭时非零税行经确认弹层
 * 显式清零（应收即时回落，金额影响写进文案）、无非零税行直通收列；默认收起、随页签存活。
 */

interface PayForm {
  customerId?: number | null;
  discountAmount?: string | null;
}

const router = useRouter();
const route = useRoute();
// ---------------- 三模式（2026-10-08 定稿：单据工作台）----------------
// /sale/pos 新单（默认，保存=create 连开）；?copyFrom={id} 复制开新单（回填明细/
// 客户/优惠/备注，日期=今天，保存=create 新单号）；?edit={id} 编辑（全量回填含原日期
// + 乐观锁，保存=update 冲正重出，成功跳详情——修单语义不适用连开）。Edit.vue 随之退役。
// 回填装配在下方 resetScene 就位后（TDZ），此处只放模式解析与装载键
type PosMode = 'new' | 'copy' | 'edit';
const sourceMode = computed<PosMode>(() => {
  if (route.query.edit != null) return 'edit';
  if (route.query.copyFrom != null) return 'copy';
  return 'new';
});
const sourceId = computed(() => {
  const raw = route.query.edit ?? route.query.copyFrom;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
});
// 页签以 fullPath 成签——同组件 KeepAlive 共享一个实例，切页签 = route.query 变化：
// 装载键守卫现场（同键不重灌防覆盖未保存编辑；换键先整场复位再等回填，防编辑页签的
// 单据残留到新单页签冒充草稿）
const editOrderNo = ref<string | null>(null);
const expectedUpdatedAt = ref('');
const sourceKey = computed(() =>
  sourceMode.value === 'new' ? 'new' : `${sourceMode.value}:${sourceId.value}`,
);
let loadedKey = '';

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
// 校验失败标记（ProTable cellErrors）：全部非法格红描边 + title 错误信息；输入即消、
// 增删行全清、每次保存失败重标（新数组）——首个非法格另经 focusCell 聚焦。
// saleCellMarks 产出旧 EntryTable 的 Record 形态（与编辑页共用），此处转 ProCellError 数组
const cellErrors = ref<Record<string, string>>({});
const proCellErrors = computed<ProCellError[]>(() =>
  Object.entries(cellErrors.value).map(([k, message]) => {
    const [row, key] = k.split(':');
    return { row: Number(row), key: key!, message };
  }),
);

const pay = reactive<PayForm>({
  customerId: null,
  discountAmount: null,
});

const remark = ref('');
const saleDate = ref(dayjs().format('YYYY-MM-DD'));
// 结算方式（2026-10-13 资金往来回归）：现结（默认，当场两清不进往来）/ 赊账（进客户
// 往来余额等收款冲抵）。散客禁赊账（无主之债不设，切回散客自动复位现结）
const settlement = ref<'cash' | 'credit'>('cash');
watch(
  () => pay.customerId,
  (v) => {
    if (v == null) settlement.value = 'cash';
  },
);

const {
  lines,
  filled,
  effectiveCount,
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
  loadHoldLines,
  batchSetDiscountRate,
  batchSetTaxRate,
} = useSaleLines();

// 候选三件套（商品/单价格/税率，2026-09-29 抽至 sale-suggests.ts 与编辑页共用）：
// 依赖注入本页状态——行数组、客户（最近成交价按客户查）、useSaleLines 的行联动
const { nameSuggest, priceSuggest, taxRateSuggest } = useSaleSuggests({
  lines: () => lines.value,
  customerId: () => pay.customerId ?? null,
  onPicked,
  onBaseChange,
});

const allColumns = posLineColumns({
  suggest: nameSuggest,
  priceSuggest,
  taxRateSuggest,
  onBaseChange,
  onUnitPriceChange,
});

// pos-line-columns 产出 ProColumn（2026-10-04 编辑页迁移后同域单源直供，label→title 映射层退役）

// ---------------- 开票列开关（2026-10-06 定稿；同日三次修订：关闭即清税） ----------------

// 客户要开票才点亮：税率/税额两列成组进表/出表（引擎 columns 走 getter 响应式读取，
// 持久化按已知列过滤——显隐切换不残留状态；税率列头涂刷图标随列同进退）。
// 语义 = 本单开票模式（税与开票绑定：税点跟发票走，不开票不加收——税率 > 0 ⟺ 模式开着，
// 不存在"列收起却仍在计税"的隐藏态）：点亮只显列（各行走基线 0）；关闭且无非零税行 =
// 直接收列零打扰；关闭且有非零税行 = 确认弹层显式清零（钱的变更发生在列表头还看得见的
// 那一刻 + 应收即时回落，全程可见——禁止静默清）。默认每次进页面收起；随页签 KeepAlive
// 存活、不落 localStorage、不随保存/清空复位（连开数张开票单不被打断）
const taxVisible = ref(false);
const columns = computed(() =>
  taxVisible.value
    ? allColumns
    : allColumns.filter((c) => c.key !== 'taxRate' && c.key !== 'taxAmount'),
);

// 非零税行数（确认弹层的触发条件与文案数据；normTax 数值比较，坑 55）
const taxedLineCount = computed(
  () => lines.value.filter((l) => isEffectiveLine(l) && normTax(l.taxRate) > 0).length,
);

// 直通分支：关→开（纯显列），或 开→关 但无非零税行（纯收列）。有非零税行的关闭不走这里
// ——模板侧渲染成 popconfirm 触发钮，确认后走 onCloseTaxConfirm
function toggleTaxCols() {
  taxVisible.value = !taxVisible.value;
}

// 确认清零：全部行生效行税率归 0（复用批量涂刷 '0'——同一语义同一归一链），列随开关收起、
// 应收即时回落税额合计；无回执 toast——列收起 + 金额变化即反馈（与"清空"同哲学）
function onCloseTaxConfirm() {
  taxVisible.value = false;
  batchSetTaxRate('0');
}

// ---------------- 批量涂刷（2026-10-06 二次定稿：列头图标 + 弹层，仅刷行生效行） ----------------

// 入口 = 折扣率/税率列头的涂刷图标（BatchRateHeader：弹层输入 + 回车/应用，值有页面会话
// 记忆——补录行后重开弹层回车即补刷）；作用域 = 行生效行（已选商品/已打名称，与列显示
// 时机门同判据——看得见的率才被刷），空行不写值。本处只裁校验与回执：非法 toast 拦截
// （弹层保持开着等改），成功 toast 带行数并返回落格值供弹层回写（显示=生效）并关闭
function applyBatchDiscount(raw: string): number | null {
  const applied = batchSetDiscountRate(raw);
  if (applied == null) {
    toastWarning('请输入折扣率（0.01–100，如 75 = 七五折）');
    return null;
  }
  toastSuccess(`折扣率已设为 ${applied}%（${effectiveCount.value} 行）`);
  return applied;
}

function applyBatchTax(raw: string): number | null {
  const applied = batchSetTaxRate(raw);
  if (applied == null) {
    toastWarning('请输入税率（0–100，如 13）');
    return null;
  }
  toastSuccess(`税率已设为 ${applied}%（${effectiveCount.value} 行）`);
  return applied;
}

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

// ---------------- 挂单（2026-10-16）：未提交现场的共享暂存（服务端共享池）----------------
// 挂单是购物车不是单据：无单号、不占库存、不记应收，取回提交那一刻才走创建出库记账。
// 共享池 sale.pos 全员可见（老板挂、员工取，跨设备）；取回只读不删，提交成功才由开单
// 事务删除（并发闸门见 SaleService.create）——取回后被打断单不丢。
const holdId = ref<number | null>(null);
const holdDrawer = ref(false);
const holdDetails = ref<SaleHoldDetailDto[]>([]);
const holdDetailsLoading = ref(false);
const holdSaving = ref(false);
const holdCount = ref(0);
const holdList = ref<SaleHoldRowDto[]>([]);

const queryClient = useQueryClient();
// 保存去向偏好（2026-10-10 checkbox 定稿）：勾选「保存后继续开单」= 保存后留在本页清空
// 现场连续开单；默认不勾 = 跳单据详情核单。偏好存 localStorage 跟随浏览器（同打印偏移
// 惯例），跨会话记忆
const continueAfterSave = ref(localStorage.getItem('butler-pos-continue-save') === '1');
watch(continueAfterSave, (v) => localStorage.setItem('butler-pos-continue-save', v ? '1' : '0'));
// 保存并打印的占位窗（2026-09-28）：点击时同步开 about:blank 占位保住用户手势，请求
// 成功后再导航到打印页——弹窗拦截器不放行"脱离手势调用栈"的 window.open，这是异步
// 后开窗防丢的标准做法；失败即关占位窗
let printWindow: Window | null = null;

const submitMut = useMutation({
  mutationFn: (_vars: { print: boolean }) => {
    const body = {
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      items: saleItemsOf(filled.value),
      settlement: pay.customerId == null ? 'cash' : settlement.value,
      // 取回提交：开单事务内删除对应挂单（并发闸门），提交成功挂单消失
      ...(sourceMode.value !== 'edit' && holdId.value != null ? { holdId: holdId.value } : {}),
    };
    // 编辑模式走 update（冲正重出 + 乐观锁），其余（新单/复制）一律 create
    return sourceMode.value === 'edit'
      ? salesApi.salesUpdate({ ...body, id: sourceId.value!, expectedUpdatedAt: expectedUpdatedAt.value })
      : salesApi.salesCreate(body);
  },
  onSuccess: (data, vars) => {
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    if (sourceMode.value === 'edit') {
      // 修单语义：成功后看单据去详情页（连续开单不适用）；打印走详情/列表既有入口
      toastSuccess(`已保存修改（${data.orderNo}，库存已冲正重出）`);
      void router.push(`/sale/detail/${data.id}`);
      return;
    }
    // 保存去向（2026-10-10 checkbox 定稿）：勾选「保存后继续开单」= 留在本页清空现场
    // 连续开单；默认跳单据详情核单。保存并打印不受影响（出凭证即目的地，留下打印）
    const stayAndContinue = vars.print || continueAfterSave.value;
    resetScene();
    if (holdId.value != null) {
      // 取回提交成功：挂单已被开单事务删除，清关联并刷新共享池
      holdId.value = null;
      void refreshHolds();
    }
    // 本单成交即成为下次的参考价（最近成交价实时推导，刷新参考缓存）
    void queryClient.invalidateQueries({ queryKey: ['sale', 'last-price'] });
    if (vars.print) {
      // C-Lodop 在场走静默打印（占位窗清掉防中途探测转正留下空白页）；失败降级开打印页。
      // 三条路径都回写打印状态（意图口径，mark-printed 注释）
      if (clodopAvailable()) {
        closePrintWindow();
        void printDeliveryViaClodop(data.id).then((r) => {
          if (r === 'printed') {
            toastSuccess(`已发送打印（${data.orderNo}）`);
          } else {
            toastWarning('C-Lodop 打印失败，已打开打印页');
            gotoPrintWindow(`/sale/print/${data.id}`);
          }
          markSalePrinted(data.id);
        });
      } else {
        gotoPrintWindow(`/sale/print/${data.id}`);
        markSalePrinted(data.id);
      }
    } else if (stayAndContinue) {
      toastSuccess(`已出库（${data.orderNo}）`);
    } else {
      toastSuccess(`已出库（${data.orderNo}）`);
      // 默认跳单据详情核单（新页签，本页签 KeepAlive 保留现场已清空）
      void router.push(`/sale/detail/${data.id}`);
    }
  },
  onError: (err) => {
    closePrintWindow();
    // 校验失败：全部非法格标红 + 定位首个（items.N 下标对 filled，回查 lines 取真实行号——
    // 映射与语义见 use-sale-lines 的 saleCellMarks，与编辑页共用）
    const r = saleCellMarks(err, lines.value, filled.value);
    if (!r) return;
    cellErrors.value = r.marks;
    if (r.first) lineTableRef.value?.focusCell(r.first.row, r.first.key);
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
  pay.discountAmount = null;
  remark.value = '';
  saleDate.value = dayjs().format('YYYY-MM-DD');
  settlement.value = 'cash';
}

// tabKey 单实例换单守卫（2026-10-09 页签归一定稿）：页签归一后新单/复制/编辑三模式共享
// 一个现场，换单（query 变化）= 装载键复位重灌丢弃当前草稿——导航可从任何页发起（列表
// 复制开单/编辑），守卫走全局注册表（composables/tab-guard.ts）。判据宽于"清空"的有效
// 明细：表头任何已填项也算——半张单也是单
function hasDraft(): boolean {
  return (
    lines.value.some(isEffectiveLine) ||
    pay.customerId != null ||
    (pay.discountAmount != null && pay.discountAmount !== '' && pay.discountAmount !== '0') ||
    remark.value.trim() !== ''
  );
}

registerTabGuard('SalePos', async () => {
  if (!hasDraft()) return true;
  return new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '放弃当前开单现场？',
      content: '当前单据有未保存的内容，切换后将丢失。',
      positiveText: '放弃并切换',
      negativeText: '留在本页',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
    });
  });
});

// ---------------- 既有单回填装配（copy/edit；置于 resetScene/useSaleLines 就位后）----------------
const sourceQuery = useQuery({
  queryKey: ['sale', 'detail', sourceId],
  queryFn: () => salesApi.salesDetail({ id: sourceId.value! }),
  enabled: computed(() => sourceId.value != null),
});
const sourceLoading = computed(
  () => sourceId.value != null && sourceQuery.isFetching.value && loadedKey !== sourceKey.value,
);
watch(sourceKey, (k) => {
  // 失活导航（开单中途去别页查东西）不触发复位——KeepAlive 现场保留，回签时键恢复 ===
  // loadedKey 不重灌（2026-10-09 页签归一定稿配套：此前离开即清场，现场保护形同虚设）
  if (route.name !== 'SalePos') return;
  if (k === loadedKey) return;
  loadedKey = '';
  resetScene();
  editOrderNo.value = null;
  expectedUpdatedAt.value = '';
  // 换单重灌：挂单关联断开（挂单本体留在共享池，可再取回/删除）
  holdId.value = null;
});
watch(
  sourceQuery.data,
  (d) => {
    if (!d || loadedKey === sourceKey.value) return;
    loadedKey = sourceKey.value;
    const fill = orderBackfill(d);
    lines.value = fill.lines;
    pay.customerId = fill.customerId;
    pay.discountAmount = fill.discountAmount;
    remark.value = fill.remark;
    taxVisible.value = fill.taxVisible;
    settlement.value = d.settlement ?? 'cash';
    if (sourceMode.value === 'edit') {
      saleDate.value = d.saleDate;
      editOrderNo.value = d.orderNo;
      expectedUpdatedAt.value = d.updatedAt;
    }
  },
  { immediate: true },
);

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

// 提交前校验（两个出口共用）：空单前置拦截
function assertSubmittable(): boolean {
  if (filled.value.length === 0) {
    toastWarning('请先录入商品');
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
  // 放弃现场 ≠ 删挂单：挂过的单留在共享池（可再取回/删除），只断开与现场的关联
  holdId.value = null;
  nextTick(() => lineTableRef.value?.focusCell(0, 'name'));
}

function holdItemsOf() {
  return filled.value.map((l) => ({
    productId: l.productId ?? null,
    name: l.name ?? null,
    code: l.code ?? null,
    brand: l.brand ?? null,
    spec: l.spec ?? null,
    unit: l.unit ?? null,
    listPrice: l.listPrice,
    salePrice: l.salePrice ?? null,
    purchasePrice: l.purchasePrice ?? null,
    qty: l.qty!,
    unitPrice: l.unitPrice!,
    discountRate: Number(l.discountRate),
    taxRate: normTax(l.taxRate),
    remark: l.remark ?? null,
  }));
}

async function refreshHolds() {
  try {
    const r = await salesApi.saleHoldList();
    holdList.value = r.list;
    holdCount.value = r.list.length;
  } catch {
    // 错误已由拦截器统一 toast
  }
}
// 进页拉一次池存量（badge 初始值）；此后挂单/提交/删除各自增量刷新
void refreshHolds();

/** 挂单/取单单按钮分派：有有效明细=挂单，空现场=开取单抽屉 */
function onHoldButton() {
  if (filled.value.length > 0) void onHold();
  else void openHoldDrawer();
}

/** 挂单（智慧记式单按钮）：现场有内容一键挂入共享池，名 = 时间（卡片头本就展示客户/时间） */
async function onHold() {
  if (holdSaving.value || filled.value.length === 0) return;
  holdSaving.value = true;
  try {
    await salesApi.saleHoldCreate({
      ...(holdId.value != null ? { id: holdId.value } : {}),
      name: dayjs().format('MM-DD HH:mm'),
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      items: holdItemsOf(),
      discountAmount: discountValue.value,
      settlement: pay.customerId == null ? 'cash' : settlement.value,
    });
    toastSuccess(holdId.value != null ? '挂单已更新' : '已挂单');
    holdId.value = null;
    resetScene();
    void refreshHolds();
  } catch {
    // 上限/已被处理等错误已由拦截器统一 toast
  } finally {
    holdSaving.value = false;
  }
}

/** 取单抽屉：并行拉取各挂单完整快照（卡片展示逐行明细可核对） */
async function openHoldDrawer() {
  holdDrawer.value = true;
  holdDetailsLoading.value = true;
  try {
    const r = await salesApi.saleHoldList();
    holdList.value = r.list;
    holdCount.value = r.list.length;
    holdDetails.value = await Promise.all(r.list.map((h) => salesApi.saleHoldDetail({ id: h.id })));
  } catch {
    // 错误已由拦截器统一 toast
  } finally {
    holdDetailsLoading.value = false;
  }
}

/** 取单 = 挂单快照整场回填（取单按钮只在空现场出现，守卫仅作兜底） */
function recallHold(d: SaleHoldDetailDto) {
  const load = () => {
    pay.customerId = d.customerId;
    pay.discountAmount = d.discountAmount === '0' ? null : d.discountAmount;
    remark.value = d.remark ?? '';
    saleDate.value = d.saleDate;
    settlement.value = d.customerId == null ? 'cash' : d.settlement;
    cellErrors.value = {};
    holdId.value = d.id;
    loadHoldLines(d.items);
    holdDrawer.value = false;
  };
  if (hasDraft()) {
    dialog.warning({
      title: '取回挂单',
      content: `取回「${d.name}」将替换当前未保存的开单内容`,
      positiveText: '替换并取回',
      negativeText: '取消',
      onPositiveClick: load,
    });
  } else {
    load();
  }
}

async function onDeleteHold(id: number) {
  try {
    await salesApi.saleHoldDelete({ id });
    if (holdId.value === id) holdId.value = null;
    holdDetails.value = holdDetails.value.filter((d) => d.id !== id);
    holdCount.value = holdDetails.value.length;
    toastSuccess('挂单已删除');
  } catch {
    // 已被处理等错误已由拦截器统一 toast
  }
}
</script>

<template>
  <doc-shell>
    <template #header>
      <div
        class="flex flex-none flex-wrap items-center gap-x-4 gap-y-2"
      >
        <!-- 编辑模式标识（2026-10-08）：让"改的是哪张单"始终在视野，保存走冲正重出 -->
        <span
          v-if="sourceMode === 'edit'"
          class="flex-none rounded-xs border border-line bg-surface px-2 py-0.5 text-sm text-muted"
        >
          编辑 <span class="font-semibold tabular-nums text-body">{{ editOrderNo ?? '…' }}</span>（保存后冲正重出）
        </span>
        <field-row label="客户">
          <customer-select
            v-model:value="pay.customerId"
            allow-clear
            allow-create
            walkin
            placeholder="散客"
          />
        </field-row>
        <field-row label="销售日期">
          <n-date-picker
            v-model:formatted-value="saleDate"
            :clearable="false"
            value-format="yyyy-MM-dd"
            type="date"
          />
        </field-row>
        <!-- 开票列开关（意图按钮，二态：常态白底描边 / 点亮主色 ghost + ✓ 常亮）。
             有非零税行的关闭 = 破坏性动作（税率清零、应收回落）→ 走确认弹层，金额影响
             写进文案；其余分支直通 toggleTaxCols（与底栏"清空"同款两态渲染模式） -->
        <n-popconfirm
          v-if="taxVisible && taxedLineCount > 0"
          placement="bottom-start"
          @positive-click="onCloseTaxConfirm"
        >
          <template #trigger>
            <n-button
              type="primary"
              ghost
              title="客户要开票时点亮：显示税率/税额列"
            >
              <template #icon>
                <ui-icon
                  name="check"
                  :size="14"
                />
              </template>
              开票
            </n-button>
          </template>
          关闭开票将把 {{ taxedLineCount }} 行税率清零，应收 {{ money(netTotal) }} →
          {{ money(subText(netTotal, taxTotalPreview)) }}（税额 −{{ money(taxTotalPreview) }}）
        </n-popconfirm>
        <n-button
          v-else
          :type="taxVisible ? 'primary' : 'default'"
          :ghost="taxVisible"
          title="客户要开票时点亮：显示税率/税额列"
          @click="toggleTaxCols"
        >
          <template
            v-if="taxVisible"
            #icon
          >
            <ui-icon
              name="check"
              :size="14"
            />
          </template>
          开票
        </n-button>
      </div>
    </template>
    <!-- 既有单回填中（copy/edit 首帧）：表格不渲染防空表闪现，行就位即出 -->
    <div
      v-if="sourceLoading"
      class="flex justify-center py-[80px]"
    >
      <n-spin />
    </div>
    <pro-table
      v-else
      ref="lineTableRef"
      mode="entry"
      caption="销售明细"
      persistence-key="sale-pos"
      :columns="columns"
      :data="lines"
      :cell-errors="proCellErrors"
      :summary="totals"
      summary-label="合计"
      summary-note="以出库后为准"
      @insert-row="insertLine"
      @copy-row-above="copyLineAbove"
      @delete-row="removeLine"
    >
      <!-- 列头批量涂刷入口（BatchRateHeader：图标 + 弹层，仅折扣率/税率两列） -->
      <template #header-discountRate>
        <batch-rate-header
          label="批量设置折扣率"
          placeholder="如 25"
          :count="effectiveCount"
          :apply="applyBatchDiscount"
        />
      </template>
      <template #header-taxRate>
        <batch-rate-header
          label="批量设置税率"
          placeholder="如 13"
          :count="effectiveCount"
          :apply="applyBatchTax"
        />
      </template>
    </pro-table>
    <template #footer>
      <div class="flex flex-col mt-5">
        <field-row
          label="原价"
          label-width="84px"
        >
          <span class="text-lg">{{ money(grossPreview) }}</span>
        </field-row>
        <field-row
          label="优惠"
          label-width="84px"
          class="mt-3"
        >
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
            <n-dropdown
              trigger="click"
              :options="roundOffOptions"
              @select="applyRoundOff"
            >
              <n-button
                :type="hasDiscount ? 'primary' : 'default'"
                class="px-1.5"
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
        </field-row>
        <field-row
          label="应收合计"
          label-width="84px"
          class="py-6"
        >
          <span class="tabular-nums text-3xl font-semibold leading-[1.2]">
            {{ money(netTotal) }}
          </span>
          <div
            v-if="hasTax"
            class="leading-[1.5]"
          >
            （商品：{{ money(invoiceRef.net) }} ｜ 税钱：{{ money(invoiceRef.tax) }}）
          </div>
        </field-row>
        <field-row
          label="结算"
          label-width="84px"
        >
          <n-button-group size="small">
            <n-button
              :type="settlement === 'cash' ? 'primary' : 'default'"
              @click="settlement = 'cash'"
            >
              现结
            </n-button>
            <n-button
              :type="settlement === 'credit' ? 'primary' : 'default'"
              :disabled="pay.customerId == null"
              :title="pay.customerId == null ? '散客不支持赊账，选客户后可挂账' : '挂账待收，进客户往来余额'"
              @click="settlement = 'credit'"
            >
              赊账
            </n-button>
          </n-button-group>
          <span class="ml-2 text-xs text-muted">
            {{ settlement === 'credit' ? '挂账待收，进客户往来余额' : '当场两清，不进往来' }}
          </span>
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
      <!-- 保存去向开关（2026-10-10 checkbox 定稿）：勾选 = 连续开单；默认跳详情核单。
           编辑模式不出（修单保存后跳详情不受开关影响） -->
      <label
        v-if="sourceMode !== 'edit'"
        class="mr-1 flex cursor-pointer select-none items-center gap-1.5 text-sm text-muted"
      >
        <n-checkbox
          v-model:checked="continueAfterSave"
          size="small"
        />
        保存后继续开单
      </label>
      <!-- 清空/保存并打印是新单与复制的动作（连开语义）；编辑模式不出——取消编辑 =
           离开页面（页签关闭/返回），修单成功后跳详情 -->
      <!-- 挂单/取单（2026-10-16 智慧记式单按钮 + badge）：单按钮按现场状态分派——
           有有效明细=挂单（一键存共享池），空现场=取单（右抽屉核对后回填）；
           NBadge 常驻显示共享池挂单数（两种状态下都可见，上限 99） -->
      <n-badge
        v-if="sourceMode !== 'edit'"
        :value="holdCount"
        :max="99"
        :show="holdCount > 0"
        type="info"
      >
        <n-button
          :loading="holdSaving && filled.length > 0"
          :disabled="submitting"
          @click="onHoldButton"
        >
          {{ filled.length > 0 ? '挂单' : `取单${holdCount ? `（${holdCount}）` : ''}` }}
        </n-button>
      </n-badge>
      <n-popconfirm
        v-if="sourceMode !== 'edit' && filled.length > 0"
        @positive-click="clearAll"
      >
        <template #trigger>
          <n-button :disabled="submitting">
            清空
          </n-button>
        </template>
        清空当前单据？已录明细与结算信息将被丢弃
      </n-popconfirm>
      <n-button
        v-else-if="sourceMode !== 'edit'"
        :disabled="submitting"
        @click="clearAll"
      >
        清空
      </n-button>
      <n-button
        v-if="sourceMode !== 'edit'"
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
        {{ sourceMode === 'edit' ? '保存修改' : '保存' }}
      </n-button>
    </template>
    <!-- 取单抽屉（智慧记式）：挂单卡片含逐行明细可核对，取单=整场回填 -->
    <n-drawer
      v-model:show="holdDrawer"
      :width="430"
      placement="right"
    >
      <n-drawer-content
        :title="`取单（${holdCount}）`"
        closable
      >
        <div
          v-if="holdDetailsLoading"
          class="flex justify-center py-10"
        >
          <n-spin />
        </div>
        <div
          v-else-if="holdDetails.length === 0"
          class="py-6 text-center text-sm text-muted"
        >
          暂无挂单
        </div>
        <div
          v-else
          class="flex flex-col gap-3"
        >
          <div
            v-for="d in holdDetails"
            :key="d.id"
            class="rounded-md border p-3"
          >
            <div class="flex items-baseline justify-between">
              <span class="text-sm font-medium">{{ d.customerName }}</span>
              <span class="text-xs text-muted">挂单 {{ d.createdAt }}</span>
            </div>
            <div class="mt-1 text-right text-xs text-muted">
              单据总价：<span class="tabular-nums">{{ money(d.amountText) }}</span>
            </div>
            <div class="mt-2 flex flex-col gap-1.5">
              <div
                v-for="(it, idx) in d.items"
                :key="idx"
                class="flex items-start justify-between gap-2 text-sm"
              >
                <div class="min-w-0">
                  <div class="truncate">
                    {{ it.name ?? '--' }}
                  </div>
                  <div class="text-xs text-muted">
                    {{ [it.spec, it.unit].filter(Boolean).join(' / ') || '--' }}
                  </div>
                </div>
                <div class="whitespace-nowrap text-right text-xs tabular-nums">
                  <div>{{ it.qty }} × {{ it.unitPrice }}</div>
                  <div>{{ lineAmountText(it.unitPrice, it.qty) }}</div>
                </div>
              </div>
            </div>
            <div class="mt-3 flex justify-end gap-2">
              <n-button
                size="small"
                :disabled="holdDetailsLoading"
                @click="onDeleteHold(d.id)"
              >
                删除
              </n-button>
              <n-button
                size="small"
                type="primary"
                :disabled="holdDetailsLoading"
                @click="recallHold(d)"
              >
                取单
              </n-button>
            </div>
          </div>
        </div>
      </n-drawer-content>
    </n-drawer>
  </doc-shell>
</template>
