import { DISCOUNT_RATE_DEFAULT_TEXT, ERR, SALE_ITEM_KIND, TAX_RATE_DEFAULT_TEXT, type SaleItemInput } from '@butler/api-contracts';
import type { ProRow } from '@/components/ui/pro-table';
import type { RequestError } from '@/api/client';
import { productMissingMarks } from '../line/product-missing-marks';
import { MoneyDecimal, cmpMoney, lineAmountText, sumText, taxText } from '@/utils/money';
import {
  deriveRateFromUnitPrice,
  normRate,
  normTax,
  recalcDiscountedPrice,
} from '../line/trade-line';

/** 退货行状态（金额/数量为 canonical 文本，backend.md string 模式；税率/折扣率为百分比 number）。
 *  价格三段计算器（2026-10-10 对齐销售开单）：listPrice = 单价（录入的销售价，可改）、
 *  discountRate = 折扣率（默认 100 = 无折扣）、unitPrice = 折后退回单价（= 单价×率，
 *  最终退回口径）。price 是商品候选 onPick 的写入位（ProductLineFields 契约），装载时搬运
 *  到 listPrice */
export interface ReturnLine extends ProRow {
  key: number;
  productId?: string;
  name?: string;
  code?: string;
  brand?: string | null;
  spec?: string | null;
  unit?: string | null;
  price?: string;
  /** 单价（录入的销售价，计算器输入） */
  listPrice?: string | null;
  /** 折扣率（canonical 文本，默认 100.00 = 无折扣） */
  discountRate: string;
  /** 进货价快照（选品时捕获，可能为 null——单价参考"进货价"行数据源） */
  purchasePrice?: string | null;
  qty: string | null;
  /** 折后退回单价（= 单价 × 折扣率，最终退回口径，可改） */
  unitPrice: string | null;
  /** 行级税率（canonical 文本，原单带入行继承原销售行；手选/自定义行默认 0.00 = 不加收） */
  taxRate: string;
  /** 行备注（对齐销售明细行备注，2026-10-10） */
  remark?: string | null;
}

let lineKeySeq = 1;
const emptyLine = (): ReturnLine => ({
  key: lineKeySeq++,
  listPrice: null,
  discountRate: DISCOUNT_RATE_DEFAULT_TEXT,
  qty: null,
  unitPrice: null,
  taxRate: TAX_RATE_DEFAULT_TEXT,
  remark: null,
});

/** 折扣率归一 → 见 trade-line 的 normRate（此处 re-export 供提交映射/涂刷共用） */
export { normRate };

/** 造行（原单带入回填用）：空行打底 + 部分字段覆写，key 唯一 */
export function makeReturnLine(init?: Partial<Omit<ReturnLine, 'key'>>): ReturnLine {
  return { ...emptyLine(), ...init };
}

/** 税率归一（与 use-sale-lines normTax 同源同口径，trade-line 单源）：钳进 [0, 100] 两位文本 */
export const normTaxRate = normTax;

/** 行生效（"行有数据"的唯一判据，与列显示时机门/派生列共用）：标准行已选商品 /
 *  自定义行已手打名称（2026-10-10 灵活退货模型，与 use-sale-lines 同口径） */
export function isEffectiveLine(line: ReturnLine): boolean {
  return line.productId != null || (line.name ?? '').trim() !== '';
}

/** 折后单价直改 → 反推折扣率（单价 0/空按无折扣 100）；算式单源 trade-line（与销售开单共用） */
export function onReturnUnitPriceChange(line: ReturnLine) {
  deriveRateFromUnitPrice(line);
}

/** 单价/折扣率改动 → 折后退回单价重算（单价 0 = 赠品行，折后同样落 canonical '0.00'） */
export function onReturnBaseChange(line: ReturnLine) {
  recalcDiscountedPrice(line);
}

/** 提交明细映射：filled 行 → SaleItemInput（与 filled 同序——服务端校验错误
 *  items.N 下标回查行号依赖这一对齐）。标准行发商品引用 + 折扣率存档（unitPrice = 折后
 *  计算结果）；自定义行（productId 空）发手打名称/单位/规格——只退钱不动库存（折扣率
 *  无基准价，恒 100） */
export function returnItemsOf(lines: ReturnLine[]): SaleItemInput[] {
  return lines.map((l): SaleItemInput => {
    const common = {
      qty: l.qty!,
      preDiscountUnitPrice: l.listPrice ?? l.unitPrice ?? '0',
      finalUnitPrice: l.unitPrice!,
      discountRate: normRate(l.discountRate),
      taxRate: normTaxRate(l.taxRate),
      remark: l.remark?.trim() || null,
    };
    if (l.productId != null) {
      return { kind: SALE_ITEM_KIND.STANDARD, productId: l.productId, ...common };
    }
    return {
      kind: SALE_ITEM_KIND.CUSTOM,
      name: (l.name ?? '').trim(),
      unit: (l.unit ?? '').trim(),
      spec: l.spec?.trim() || null,
      ...common,
    };
  });
}

// 校验失败 → 格标记（与 saleCellMarks 同模式）：服务端 items.N.field 回查真实行号
export function returnCellMarks(
  err: unknown,
  lines: ReturnLine[],
  filled: ReturnLine[],
): { marks: Record<string, string>; first: { row: number; key: string } | null } | null {
  const missing = productMissingMarks(err, lines);
  if (missing) return missing;
  const e = err as RequestError;
  if (e.code !== ERR.VALIDATION.FAILED || !Array.isArray(e.details)) return null;
  const marks: Record<string, string> = {};
  let first: { row: number; key: string } | null = null;
  for (const d of e.details as Array<{ field?: string; message?: string }>) {
    const m =
      typeof d.field === 'string'
        ? /^items\.(\d+)\.(qty|preDiscountUnitPrice|finalUnitPrice|discountRate|taxRate|productId|name|unit|spec|remark)$/.exec(d.field)
        : null;
    if (!m) continue;
    const rowIdx = lines.indexOf(filled[Number(m[1])]);
    if (rowIdx < 0) continue;
    const key = m[2] === 'productId' ? 'name' : m[2];
    marks[`${rowIdx}:${key}`] = d.message ?? '';
    if (!first) first = { row: rowIdx, key };
  }
  return { marks, first };
}

/**
 * 退货开单行状态（开单页整页化 2026-10-09）。行对象由本模块创建、组件经 v-model 原位
 * 改值——不做不可变替换（行身份是激活格/编辑态的归属依据，替换即打断编辑）。
 * 与 use-sale-lines 同哲学的退货裁剪版：无折扣率；支持自定义行（productId 空 + 手打名称，
 * 只退钱不动库存——2026-10-10 灵活退货模型），金额预览以服务端落库为准
 */
export function useReturnLines(options?: { initialRows?: number }) {
  const INITIAL_ROWS = options?.initialRows ?? 5;
  const lines = ref<ReturnLine[]>(Array.from({ length: INITIAL_ROWS }, emptyLine));

  function insertLine(index: number) {
    lines.value.splice(index, 0, emptyLine());
  }

  /** Ctrl+D 复制上一行：原位 Object.assign 保行对象身份，key 不抄 */
  function copyLineAbove(index: number) {
    if (index < 1) return;
    const src = lines.value[index - 1];
    const dst = lines.value[index];
    if (!src || !dst) return;
    Object.assign(dst, src, { key: dst.key });
  }

  function removeLine(index: number) {
    if (lines.value.length > 1) lines.value.splice(index, 1);
    else lines.value.splice(index, 1, emptyLine());
  }

  function resetLines() {
    lines.value = Array.from({ length: INITIAL_ROWS }, emptyLine);
  }

  /** 行生效行数：批量涂刷弹层的作用范围提示（与涂刷判据同源，对齐销售） */
  const effectiveCount = computed(() => lines.value.filter(isEffectiveLine).length);

  // 批量涂刷输入归一（与销售 useSaleLines 同款）：空串显式拒绝、非数拒绝；两位小数
  // 四舍五入对齐契约精度——涂出来的值必能提交。
  // 2026-10-22：MoneyDecimal half-up，不用 `Math.round(n*100)/100`（1.005 会错成 1.00）
  function parseBatchRate(raw: string): string | null {
    const t = raw.trim();
    if (t === '' || !/^-?\d+(\.\d+)?$/.test(t)) return null;
    return new MoneyDecimal(t).toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP).toFixed(2);
  }

  /** 批量涂刷折扣率：仅刷行生效行；有面价的被刷行重算折后（直改折后的抹零值被新率
   *  覆盖 = 覆盖语义）。返回落格值，入参非法返回 null 交调用方提示 */
  function batchSetDiscountRate(raw: string): string | null {
    const n = parseBatchRate(raw);
    if (n == null) return null;
    const applied = normRate(n);
    for (const line of lines.value) {
      if (!isEffectiveLine(line)) continue;
      line.discountRate = applied;
      if (line.listPrice != null && cmpMoney(line.listPrice, '0') > 0) onReturnBaseChange(line);
    }
    return applied;
  }

  /** 批量涂刷税率：仅刷行生效行写 normTaxRate 钳后值，无行内联动 */
  function batchSetTaxRate(raw: string): string | null {
    const n = parseBatchRate(raw);
    if (n == null) return null;
    const applied = normTaxRate(n);
    for (const line of lines.value) {
      if (isEffectiveLine(line)) line.taxRate = applied;
    }
    return applied;
  }

  /** 有效行：已选商品且数量 > 0——进合计、随单提交 */
  const filled = computed(() =>
    lines.value.filter((l) => isEffectiveLine(l) && cmpMoney(l.qty ?? '0', '0') > 0),
  );
  const lineAmounts = computed(() =>
    filled.value.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0')),
  );
  const lineTaxes = computed(() =>
    filled.value.map((l, i) => taxText(lineAmounts.value[i]!, normTaxRate(l.taxRate))),
  );
  // 不含税金额合计（合计行"金额"列）
  const amountTotalPreview = computed(() => sumText(...lineAmounts.value));
  const qtyTotalPreview = computed(() => sumText(...filled.value.map((l) => l.qty ?? '0')));
  const taxTotalPreview = computed(() => sumText(...lineTaxes.value));
  /** 退款金额 = Σ行(金额 + 税额)，价税合计口径（与服务端同口径） */
  const refundTotalPreview = computed(() => sumText(...lineAmounts.value, ...lineTaxes.value));

  return {
    lines,
    filled,
    effectiveCount,
    amountTotalPreview,
    qtyTotalPreview,
    taxTotalPreview,
    refundTotalPreview,
    insertLine,
    copyLineAbove,
    removeLine,
    resetLines,
    batchSetDiscountRate,
    batchSetTaxRate,
  };
}
