import { DEFAULT_TAX_RATE } from '@butler/api-contracts';
import type { ProRow } from '@/components/ui/pro-table';
import type { RequestError } from '@/api/client';
import { cmpMoney, lineAmountText, sumText, taxText } from '@/utils/money';

/** 退货行状态（金额/数量为 canonical 文本，money.md string 模式；税率为百分比 number）。
 *  extends ProRow = 行对象即表格行。price 是商品候选 onPick 的写入位（ProductLineFields
 *  契约），退回单价权威字段是 unitPrice——onPick 包装层搬运 */
export interface ReturnLine extends ProRow {
  key: number;
  productId?: number;
  name?: string;
  code?: string;
  brand?: string | null;
  spec?: string | null;
  unit?: string | null;
  price?: string;
  qty: string | null;
  /** 退回单价（原单带入 = 原售价按整单优惠比例折算；手选行 = 现售价；可改） */
  unitPrice: string | null;
  /** 行级税率（原单带入行继承原销售行；手选行默认 0 = 不加收——退客户一并退税） */
  taxRate: number;
}

let lineKeySeq = 1;
const emptyLine = (): ReturnLine => ({
  key: lineKeySeq++,
  qty: null,
  unitPrice: null,
  taxRate: DEFAULT_TAX_RATE,
});

/** 造行（原单带入回填用）：空行打底 + 部分字段覆写，key 唯一 */
export function makeReturnLine(init?: Partial<Omit<ReturnLine, 'key'>>): ReturnLine {
  return { ...emptyLine(), ...init };
}

/** 税率归一（与 use-sale-lines normTax 同口径）：自由输入钳进 [0, 100]，非法回默认 0 */
export function normTaxRate(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_TAX_RATE;
  return Math.min(100, Math.max(0, n));
}

/** 行生效（"行有数据"的唯一判据，与列显示时机门/派生列共用）：标准行已选商品 /
 *  自定义行已手打名称（2026-10-10 灵活退货模型，与 use-sale-lines 同口径） */
export function isEffectiveLine(line: ReturnLine): boolean {
  return line.productId != null || (line.name ?? '').trim() !== '';
}

/** 提交明细映射：filled 行 → SaleReturnItemInput（与 filled 同序——服务端校验错误
 *  items.N 下标回查行号依赖这一对齐）。标准行发商品引用（name/unit/spec 恒 null——
 *  服务端忽略）；自定义行（productId 空）发手打名称/单位/规格——只退钱不动库存
 *  （2026-10-10 灵活退货模型） */
export function returnItemsOf(lines: ReturnLine[]) {
  const isStd = (l: ReturnLine) => l.productId != null;
  return lines.map((l) => ({
    productId: l.productId ?? null,
    name: isStd(l) ? null : (l.name ?? '').trim() || null,
    unit: isStd(l) ? null : l.unit?.trim() || null,
    spec: isStd(l) ? null : l.spec?.trim() || null,
    qty: l.qty!,
    unitPrice: l.unitPrice!,
    taxRate: normTaxRate(l.taxRate),
  }));
}

// 校验失败 → 格标记（与 saleCellMarks 同模式）：服务端 items.N.field 回查真实行号
export function returnCellMarks(
  err: unknown,
  lines: ReturnLine[],
  filled: ReturnLine[],
): { marks: Record<string, string>; first: { row: number; key: string } | null } | null {
  const e = err as RequestError;
  if (e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return null;
  const marks: Record<string, string> = {};
  let first: { row: number; key: string } | null = null;
  for (const d of e.details as Array<{ field?: string; message?: string }>) {
    const m =
      typeof d.field === 'string'
        ? /^items\.(\d+)\.(qty|unitPrice|taxRate|productId|name|unit|spec)$/.exec(d.field)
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
    amountTotalPreview,
    qtyTotalPreview,
    taxTotalPreview,
    refundTotalPreview,
    insertLine,
    copyLineAbove,
    removeLine,
    resetLines,
  };
}
