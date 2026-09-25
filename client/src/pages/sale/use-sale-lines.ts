import type { ProductDto } from '@butler/api-contracts';
import { DEFAULT_TAX_RATE, TAX_RATE_OPTIONS } from '@butler/api-contracts';
import type { EntryRow } from '@/components/ui/entry-table';
import {
  cmpMoney,
  discountPriceText,
  discountRateOf,
  lineAmountText,
  sumText,
  taxText,
} from '@/utils/money';

/** 开单行状态（金额/数量为 canonical 文本，money.md string 模式；折扣率/税率为百分比
 *  number，格子里存的是原始输入文本，计算与提交前分别经 normRate/normTax 归一）。
 *  extends EntryRow = 行对象即表格行 */
export interface PosLine extends EntryRow {
  key: number;
  productId?: number;
  name?: string;
  code?: string;
  brand?: string | null;
  spec?: string | null;
  unit?: string | null;
  /** 商品档案售价（折扣基准，canonical 文本）；null = 新空行未定 */
  listPrice: string | null;
  /** 档案售价快照（选品时带出，改价不影响）——单价格下拉"零售价"行的数据源 */
  salePrice?: string | null;
  /** 档案进货价快照（选品时带出；无 product.cost 权限时服务端给 null）——下拉"进货价"行数据源 */
  purchasePrice?: string | null;
  qty: string | null;
  /** 折后成交单价（canonical 文本，可直改抹零）——不含税口径 */
  unitPrice: string | null;
  discountRate: number;
  /** 行级税率（法定枚举 13/9/6/3/1/0，0 = 免税）：要票时价外加收的参考口径，
   *  换商品保留手改值（税率跟交易性质不跟商品档案） */
  taxRate: number;
  remark?: string | null;
}

let lineKeySeq = 1;
const emptyLine = (): PosLine => ({
  key: lineKeySeq++,
  listPrice: null,
  qty: null,
  unitPrice: null,
  discountRate: 100,
  taxRate: DEFAULT_TAX_RATE,
  remark: null,
});

/** 折扣率归一：格内是原始输入文本，计算/提交前钳进 [0.01, 100]；非法按无折扣 100 */
function normRate(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0.01, n)) : 100;
}

/** 税率归一：法定枚举外一律回默认税率（DEFAULT_TAX_RATE，与 normRate 非法按 100 同哲学——
 *  兜底在提交前，枚举强校验在契约层 taxRateSchema）；供列定义与提交映射共用 */
export function normTax(v: unknown): number {
  const n = Number(v);
  return (TAX_RATE_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_TAX_RATE;
}

/**
 * 销售开单行状态（3.3 最高频页面，键盘优先）。EntryTable 版：行对象由本模块创建、
 * 组件经 v-model 原位改值——**不做不可变替换**（行对象身份是组件激活格/编辑态的归属依据，
 * 替换即打断编辑）。行内联动走列定义 onChange 回调：单价/折扣率改动 → 折后单价 =
 * round2(单价 × 折扣率/100)（与服务端 applyDiscountRate 同口径）；折后单价直改（抹零）→
 * 反算折扣率仅作显示。行金额/合计为本地预览，以服务端落库为准（money.md）。
 */
export function useSaleLines() {
  const INITIAL_ROWS = 9;
  const lines = ref<PosLine[]>(Array.from({ length: INITIAL_ROWS }, emptyLine));

  /** 单价/折扣率改动 → 折后单价重算（单价 0 = 赠品行，折后单价同样落 canonical '0.00'） */
  function onBaseChange(line: PosLine) {
    const listPrice = line.listPrice || '0';
    line.unitPrice =
      cmpMoney(listPrice, 0) > 0
        ? discountPriceText(listPrice, normRate(line.discountRate))
        : '0.00';
  }

  /** 折后单价直改（抹零）→ 反算折扣率仅作显示；无基准价按无折扣 */
  function onUnitPriceChange(line: PosLine) {
    const listPrice = line.listPrice || '0';
    line.discountRate =
      line.unitPrice != null && cmpMoney(listPrice, 0) > 0
        ? discountRateOf(listPrice, line.unitPrice)
        : 100;
  }

  /** 选中商品（productSuggest 标准字段写入后的 Pos 语义，3.3 换商品规则）：
   *  档案售价 → 折扣基准，折后单价 = 档案价 × 保留的折扣率（单价刷新、数量/折扣/备注保留）；
   *  末行选品 → 追加一条新空行（录完即备好下一行） */
  function onPicked(p: ProductDto, line: PosLine, index: number) {
    line.listPrice = p.salePrice;
    line.unitPrice = discountPriceText(p.salePrice, normRate(line.discountRate));
    // 档案价快照：单价格下拉的零售价/进货价参考行（改单价不动快照；进货价无权限时为 null）
    line.salePrice = p.salePrice;
    line.purchasePrice = p.purchasePrice ?? null;
    if (index === lines.value.length - 1) lines.value.push(emptyLine());
  }

  function insertLine(index: number) {
    lines.value.splice(index, 0, emptyLine());
  }

  /** Ctrl+D 复制上一行（组件守卫空行后外抛）：原位 Object.assign 保行对象身份——激活格/编辑态
   *  归属不断（铁律：不做不可变替换）；key 是行唯一键不抄，回写目标行自己的 key */
  function copyLineAbove(index: number) {
    if (index < 1) return;
    const src = lines.value[index - 1];
    const dst = lines.value[index];
    if (!src || !dst) return;
    Object.assign(dst, src, { key: dst.key });
  }

  function removeLine(index: number) {
    // 至少保留一行空行（删光后无处续录）
    if (lines.value.length > 1) lines.value.splice(index, 1);
    else lines.value.splice(index, 1, emptyLine());
  }

  function resetLines() {
    lines.value = [emptyLine()];
  }

  // 有效行：标准行（已选商品）或自定义行（手打名称，非库存商品），且数量 > 0——进合计、随单提交；
  // 未完成行（没选商品也没打名称）只是草稿，不参与
  const filled = computed(() =>
    lines.value.filter(
      (l) => (l.productId != null || (l.name ?? '').trim() !== '') && cmpMoney(l.qty ?? '0', '0') > 0,
    ),
  );
  const totalPreview = computed(() =>
    sumText(...filled.value.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))),
  );
  // 数量合计预览：Σ有效行数量（与金额合计同 filled 口径），合计行展示用
  const qtyTotalPreview = computed(() => sumText(...filled.value.map((l) => l.qty ?? '0')));
  // 税额合计预览（不含税价口径）：Σ round2(行金额 × 归一税率)，与服务端 taxOf 同口径
  const taxTotalPreview = computed(() =>
    sumText(
      ...filled.value.map((l) =>
        taxText(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'), normTax(l.taxRate)),
      ),
    ),
  );

  return {
    lines,
    filled,
    totalPreview,
    qtyTotalPreview,
    taxTotalPreview,
    onBaseChange,
    onUnitPriceChange,
    onPicked,
    insertLine,
    copyLineAbove,
    removeLine,
    resetLines,
  };
}
