<script setup lang="ts">
// 退货开单工作台（3.2；2026-10-10 对齐 POS 升级四模式单据工作台）：
// 【new】新单（默认）；【?from={销售单id}】原单带出（明细可删可改可增，保存 = create）；
// 【?copyFrom={退货单id}】复制退货（错单作废重开场景——明细/客户/原单关联回填、
// 日期 = 今天、保存 = create 新单号，对齐销售"复制开单"语义）；
// 【?edit={退货单id}】编辑（全量回填含原日期 + 乐观锁版本，保存 = update 冲正重出：
// 原标准行 reverse 扣回 → 新明细回增，printed 复位需重打——对齐销售编辑）。
// 单据式三段布局与销售开单同构——单据头（原销售单/客户）→ ProTable 明细（键盘流）→
// 结算区（退款金额大字）。超退（超出原售-已退余量）服务端返回确认码，弹确认后放行留痕；
// 自定义行（非库存商品）只退钱不动库存。tabKey 归一：四模式共用一签，页面内换单登记
// 装载键不改 URL（坑 62 惯例，?from 直达与手选共用一签）。
defineOptions({ name: 'SaleReturnCreate' });
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { NButton, NDatePicker, NSelect } from 'naive-ui';
import { ERR } from '@butler/api-contracts';
import type { ProductDto } from '@butler/api-contracts';
import { saleReturnApi, salesApi } from '@/api/sales';
import type { RequestError } from '@/api/client';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import BatchRateHeader from './line/BatchRateHeader.vue';
import { productSuggest } from '@/components/domain/product-suggest';
import DocShell from '@/components/shells/DocShell.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError, ProSuggest } from '@/components/ui/pro-table';
import { registerTabGuard } from '@/composables/tab-guard';
import { usePermission } from '@/composables/use-permission';
import { dialog, toastInfo, toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney } from '@/utils/money';
import { clodopAvailable, printReturnViaClodop } from '@/utils/print/print';
import { markReturnPrinted } from '@/utils/print/mark-printed';
import { tradePriceSuggest, tradeTaxSuggest, useTradeLastPriceQuery } from './line/sale-suggests';
import { returnLineColumns } from './return/return-line-columns';
import {
  makeReturnLine,
  onReturnBaseChange,
  onReturnUnitPriceChange,
  returnCellMarks,
  returnItemsOf,
  useReturnLines,
  type ReturnLine,
} from './return/use-return-lines';

const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();

// ---------------- 行状态与列 ----------------
const {
  lines,
  filled,
  effectiveCount,
  qtyTotalPreview,
  amountTotalPreview,
  taxTotalPreview,
  refundTotalPreview,
  insertLine,
  copyLineAbove,
  removeLine,
  resetLines,
  batchSetDiscountRate,
  batchSetTaxRate,
} = useReturnLines();

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
const cellErrors = ref<Record<string, string>>({});
const proCellErrors = computed<ProCellError[]>(() =>
  Object.entries(cellErrors.value).map(([k, message]) => {
    const [row, key] = k.split(':');
    return { row: Number(row), key: key!, message };
  }),
);

// 商品候选：productSuggest 标准字段写入 + 退货语义（档案零售价 → 单价；末行选品追加空行续录）
const baseSuggest = productSuggest({ price: 'salePrice' });
const nameSuggest: ProSuggest = {
  ...baseSuggest,
  onPick: (p, row, index) => {
    baseSuggest.onPick?.(p, row, index);
    const line = row as ReturnLine;
    // 单价 = 档案零售价（计算器输入），折后 = 单价 × 当前折扣率（默认 100）
    if (line.price != null && line.price !== '') {
      line.listPrice = line.price;
      onReturnBaseChange(line);
    }
    // 进货价快照：单价参考"进货价"行数据源（productSuggest 不写该字段，此处补捕获）
    line.purchasePrice = (p as ProductDto).purchasePrice ?? null;
    if (index === lines.value.length - 1) lines.value.push(makeReturnLine());
  },
};

// 税率/单价参考面板（trade* 共享工厂——与销售开单同源复用，2026-10-10）
const taxRateSuggest = tradeTaxSuggest();

// ---------------- 单据头：原销售单（远程搜索）+ 客户 ----------------
const salesOrderId = ref<number | null>(null);
const customerId = ref<number | null>(null);
// 结算方式（2026-10-13 资金往来回归）：关联原单时继承原单结算（赊账退货冲减客户往来
// 余额），无关联默认现结；散客钳制现结
const settlement = ref<'cash' | 'credit'>('cash');
const remark = ref('');
// 退货日期（业务日期，2026-10-09 对齐销售 saleDate）：默认今天，可补录昨天退的单；
// 不算草稿判据（默认值即合法值，与 POS 的 saleDate 同口径）
const returnDate = ref(dayjs().format('YYYY-MM-DD'));

// ---------------- 单价参考（挂单价格，trade* 共享工厂——销售/退货同源复用） ----------------
// 三档与销售开单完全一致：最近成交价（该客户维度，同源 last-price 端点、同 key 共享缓存；
// 散客不查展示 0.00 展示行）/ 零售价（档案价）/ 进货价（product.cost 可见，仅作对照）。
// 显式选用写入单价并按当前折扣率重算折后。
// 【位置约束】本块消费 customerId（上方声明）——勿上移到单据头之前（TDZ）
const canSeeCost = usePermission().has('product.cost');
const { lastPriceList } = useTradeLastPriceQuery({
  customerId: () => customerId.value,
  lines: () => lines.value,
});
const priceSuggest = tradePriceSuggest({
  lines: () => lines.value,
  customerId: () => customerId.value,
  lastPriceList: () => lastPriceList.value,
  canSeeCost,
  emptyText: '无价格参考（自定义行）',
  onBaseChange: (row) => onReturnBaseChange(row as ReturnLine),
});

const columns = returnLineColumns({
  suggest: nameSuggest,
  taxRateSuggest,
  priceSuggest,
  onBaseChange: onReturnBaseChange,
  onUnitPriceChange: onReturnUnitPriceChange,
});

// ---------------- 批量涂刷（2026-10-10 对齐销售开单列头涂刷） ----------------
// 入口 = 折扣率/税率列头的涂刷图标（BatchRateHeader 弹层），作用域 = 行生效行——
// 只裁校验与回执：非法 toast 拦截（弹层保持开着等改），成功 toast 带行数并返回落格值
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
// 库存）——价格三段按原行条款带出（单价 = 原行档案价快照、折扣率 = 原行折扣率、折后 =
// 原行折后价）；原单有整单优惠时**不自动摊销**（2026-10-10 定稿：系统做计算器人做判断，
// 是否让出优惠份额由开单员参照原单实付自定折扣率）；税率继承原销售行。带出后行可删可改
// 可再加行（原单关联纯辅助，不是退货范围边界）。全空明细保一条空行垫底防表体空白
// （ProTable 对空 data 不渲染任何行）
let loadedKey = '';
async function loadOrder(id: number) {
  const d = await salesApi.salesDetail({ id });
  salesOrderId.value = id;
  customerId.value = d.customerId;
  settlement.value = d.settlement ?? 'cash';
  ensureOrderOption(id, `${d.orderNo}（${d.customerName ?? '散客'}）`);
  const items = d.items ?? [];
  if (items.length === 0) {
    lines.value = [makeReturnLine()];
    cellErrors.value = {};
    toastInfo(`原单 ${d.orderNo} 无明细，可手动添加商品`);
    return;
  }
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
      listPrice: it.listPrice ?? it.unitPrice,
      discountRate: it.discountRate,
      unitPrice: it.unitPrice,
      taxRate: it.taxRate,
      remark: it.remark ?? null,
    }),
  );
  cellErrors.value = {};
  toastInfo(
    `已带入原单 ${d.orderNo} 的明细${hasCustom ? '，含非库存商品行（只退钱不动库存）' : ''}，请核对退回数量与折扣率`,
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

// 装载键（tabKey 归一）：四模式共用一签，页面内换单 = 装载键复位重灌丢弃当前草稿，
// 回访自己（键恢复）不重灌；失活导航（中途去别页查东西）不触发复位——KeepAlive 现场
// 保留。手选/装载都不改写 URL（坑 62：router.replace 到同 key 不同 query 会被自己的
// 换单守卫拦截，POS ?copyFrom/?edit 同惯例）
type ReturnSourceMode = 'new' | 'from' | 'copy' | 'edit';
const sourceMode = computed<ReturnSourceMode>(() => {
  if (route.query.edit != null) return 'edit';
  if (route.query.copyFrom != null) return 'copy';
  if (route.query.from != null) return 'from';
  return 'new';
});
const queryId = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const sourceKey = computed(() => {
  switch (sourceMode.value) {
    case 'edit': {
      const id = queryId(route.query.edit);
      return id ? `edit:${id}` : 'blank';
    }
    case 'copy': {
      const id = queryId(route.query.copyFrom);
      return id ? `copy:${id}` : 'blank';
    }
    case 'from': {
      const id = queryId(route.query.from);
      return id ? `from:${id}` : 'blank';
    }
    default:
      return 'blank';
  }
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
    const sep = k.indexOf(':');
    const kind = k.slice(0, sep);
    const id = Number(k.slice(sep + 1));
    if (kind === 'from') void loadOrder(id);
    else if (kind === 'copy') void loadReturnCopy(id);
    else void loadReturnEdit(id);
  },
  { immediate: true },
);

// 复制退货（?copyFrom={退货单id}，作废行「复制退货」入口）：明细/客户/原单关联回填、
// 日期 = 今天、备注保留——保存 = create 新单号（对齐销售"复制开单"：给死单一个真实
// 动作而非置灰）。编辑态判据（行草稿成立）：返回行对象由 items 直接映射
// 编辑态目标（乐观锁版本随编辑装载定格，保存时校验并发；loadedKey 声明在 loadOrder 处）
const editTarget = ref<{ id: number; returnNo: string; updatedAt: string } | null>(null);

function applyReturnDetail(d: Awaited<ReturnType<typeof saleReturnApi.saleReturnDetail>>) {
  customerId.value = d.customerId;
  settlement.value = d.settlement ?? 'cash';
  remark.value = d.remark ?? '';
  if (d.salesOrderId != null) {
    salesOrderId.value = d.salesOrderId;
    ensureOrderOption(d.salesOrderId, `${d.salesOrderNo ?? d.salesOrderId}（${d.customerName ?? '散客'}）`);
  }
  lines.value = (d.items ?? []).map((it) =>
    makeReturnLine({
      productId: it.productId ?? undefined,
      name: it.productName,
      code: it.productCode ?? '',
      brand: it.brand ?? '',
      spec: it.spec ?? '',
      unit: it.unitName ?? '',
      qty: it.qty,
      // 单价 = 折后价、折扣率 100：金额数学等价且零漂移（编辑从折后重构）
      listPrice: it.unitPrice,
      discountRate: 100,
      unitPrice: it.unitPrice,
      taxRate: it.taxRate,
      remark: it.remark ?? null,
    }),
  );
  cellErrors.value = {};
}

// 复制：日期回今天（新单新日期），单据关系不动（原单关联原样保留）
async function loadReturnCopy(id: number) {
  const d = await saleReturnApi.saleReturnDetail({ id });
  applyReturnDetail(d);
  returnDate.value = dayjs().format('YYYY-MM-DD');
  toastInfo(`已带入退货单 ${d.returnNo} 的明细，保存后生成新单`);
}

// 编辑：全量回填含原日期（与 POS 编辑同口径——修单不改业务日期由用户显式改）+
// 乐观锁版本快照；保存 = update 冲正重出
async function loadReturnEdit(id: number) {
  const d = await saleReturnApi.saleReturnDetail({ id });
  applyReturnDetail(d);
  returnDate.value = d.returnDate;
  editTarget.value = { id: d.id, returnNo: d.returnNo, updatedAt: d.updatedAt };
}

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

// ---------------- 保存 / 保存并打印 ----------------
// 超退两段式（2026-10-10 灵活退货模型）：首提不带确认——服务端算可退余量（原售-已退，
// 编辑路径自动剔除本单自身旧明细），超出返回 RETURN_QTY_EXCEEDED + 明细文案，弹确认后
// 带 confirmOverReturn 重提放行（操作日志留痕"超额退货"）；不超余量的提交恒一次直达。
// 保存分叉：edit 模式 = update 冲正重出（乐观锁版本随装载定格，打印忽略——打印入口在
// 详情，与销售编辑同口径），其余 = create。
// 保存并打印（2026-10-10 对齐销售开单）：点击时同步开 about:blank 占位窗保住用户手势
// （异步后开窗防丢的标准做法），成功后 C-Lodop 静默打印（占位窗清掉防转正空白页），
// 失败/不在降级占位窗导航到打印页；三路径都回写打印状态（意图口径，mark-printed 注释）
let printWindow: Window | null = null;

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
    toastWarning('打印页被浏览器拦截，请到退货单列表打印');
  }
}

function closePrintWindow() {
  if (printWindow && !printWindow.closed) printWindow.close();
  printWindow = null;
}

const submitMut = useMutation({
  mutationFn: (vars: { print: boolean; confirmOverReturn: boolean }) => {
    const common = {
      customerId: customerId.value,
      returnDate: returnDate.value,
      remark: remark.value.trim() || null,
      confirmOverReturn: vars.confirmOverReturn,
      items: returnItemsOf(filled.value),
      settlement: customerId.value == null ? 'cash' : settlement.value,
    };
    if (sourceMode.value === 'edit' && editTarget.value != null) {
      return saleReturnApi.saleReturnUpdate({
        id: editTarget.value.id,
        expectedUpdatedAt: editTarget.value.updatedAt,
        ...common,
      });
    }
    return saleReturnApi.saleReturnCreate({
      salesOrderId: salesOrderId.value,
      ...common,
    });
  },
  onSuccess: (data, vars) => {
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    if (sourceMode.value === 'edit') {
      toastSuccess(`退货单已更新（${data.returnNo}，库存已冲正重出）`);
      void router.push(`/sale/return-detail/${data.id}`);
      return;
    }
    if (vars.print) {
      // 保存并打印：留在本页出凭证（现场已清空）；C-Lodop 在场静默打印（占位窗清掉防
      // 中途探测转正留下空白页），失败/不在降级开打印页；三路径都回写打印状态
      resetScene();
      if (clodopAvailable()) {
        closePrintWindow();
        void printReturnViaClodop(data.id).then((r) => {
          if (r === 'printed') {
            toastSuccess(`退货已确认，已发送打印（${data.returnNo}）`);
          } else {
            toastWarning('C-Lodop 打印失败，已打开打印页');
            gotoPrintWindow(`/sale/return/print/${data.id}`);
          }
          markReturnPrinted(data.id);
        });
      } else {
        gotoPrintWindow(`/sale/return/print/${data.id}`);
        markReturnPrinted(data.id);
      }
      return;
    }
    toastSuccess(`退货已确认（${data.returnNo}）`);
    // 退货低频无连开语义：跳详情看单据（打印凭证入口在详情）
    void router.push(`/sale/return-detail/${data.id}`);
  },
  onError: (err) => {
    closePrintWindow();
    if ((err as RequestError).code === ERR.ORDER.RETURN_QTY_EXCEEDED) {
      dialog.warning({
        title: '超出可退余量',
        content: (err as RequestError).message,
        positiveText: '仍要退货',
        negativeText: '取消',
        onPositiveClick: () => submitMut.mutate({ print: false, confirmOverReturn: true }),
      });
      return;
    }
    // 编辑并发冲突（expectedUpdatedAt 不一致）提示后留在本页，重新装载即拿到新版本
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
  submitMut.mutate({ print: false, confirmOverReturn: false });
}

function submitAndPrint() {
  if (filled.value.length === 0) {
    toastWarning('请先录入退货商品');
    return;
  }
  // C-Lodop 静默打印不需要浏览器开窗手势；占位窗仅为降级路径备着
  if (!clodopAvailable()) openPrintWindow();
  submitMut.mutate({ print: true, confirmOverReturn: false });
}

const submitting = computed(() => submitMut.isPending.value);

// 清空现场（底栏"清空"与换单复位共用；edit 模式无清空——修单没有"放弃重开"语义，
// 离开页签走换单守卫确认）
function resetScene() {
  resetLines();
  cellErrors.value = {};
  salesOrderId.value = null;
  customerId.value = null;
  remark.value = '';
  editTarget.value = null;
  returnDate.value = dayjs().format('YYYY-MM-DD');
  settlement.value = 'cash';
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
            allow-create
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
        <field-row label="结算">
          <span
            class="inline-flex items-center rounded-xs px-2 py-0.5 text-xs"
            :class="settlement === 'credit' ? 'bg-warning/10 text-warning' : 'bg-surface-muted text-muted'"
            title="赊账退货冲减客户往来余额（关联原单自动继承）"
          >
            {{ settlement === 'credit' ? '赊账（冲减往来）' : '现结' }}
          </span>
        </field-row>
        <!-- 编辑横幅（对齐 POS 编辑态）：单号徽标 + 修单语义提示 -->
        <span
          v-if="sourceMode === 'edit'"
          class="inline-flex items-center gap-1 text-sm text-warning"
        >
          编辑
          <span class="font-semibold tabular-nums">{{ editTarget?.returnNo ?? '—' }}</span>
          （保存后冲正重出，原凭证作废需重打）
        </span>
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
    >
      <!-- 列头批量涂刷（2026-10-10 对齐销售开单）：仅折扣率/税率两列，作用域=行生效行 -->
      <template #header-discountRate>
        <batch-rate-header
          label="批量设置折扣率"
          placeholder="如 75 = 七五折"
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
      <!-- 编辑态无清空：修单没有"放弃重开"语义（离开页签走换单守卫确认） -->
      <n-popconfirm
        v-if="sourceMode !== 'edit' && filled.length > 0"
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
        v-else-if="sourceMode !== 'edit'"
        :disabled="submitting"
        @click="clearAll"
      >
        清空
      </n-button>
      <n-button
        v-if="sourceMode !== 'edit'"
        ghost
        type="primary"
        :disabled="submitting"
        @click="submitAndPrint"
      >
        保存并打印
      </n-button>
      <n-button
        type="primary"
        :loading="submitting"
        @click="submit"
      >
        {{ sourceMode === 'edit' ? '保存修改' : '保存' }}
      </n-button>
    </template>
  </doc-shell>
</template>
