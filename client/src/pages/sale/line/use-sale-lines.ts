import type { ProductDto, SaleItemInput } from '@butler/api-contracts';
import { DISCOUNT_RATE_DEFAULT_TEXT, ERR, SALE_ITEM_KIND, TAX_RATE_DEFAULT_TEXT } from '@butler/api-contracts';
import type { ProRow } from '@/components/ui/pro-table';
import type { RequestError } from '@/api/client';
import { productMissingMarks } from './product-missing-marks';
import { MoneyDecimal, cmpMoney, lineAmountText, sumText, taxText } from '@/utils/money';
import { deriveRateFromUnitPrice, normRate, normTax, recalcDiscountedPrice } from './trade-line';

export { normTax };

/** 开单行状态（金额/数量/率全 canonical 文本，backend.md string 模式；率在格子里存
 *  原始输入中间态，计算与提交前分别经 normRate/normTax 归一为两位文本）。
 *  extends ProRow = 行对象即表格行 */
export interface PosLine extends ProRow {
  key: number;
  productId?: string;
  name?: string;
  code?: string;
  brand?: string | null;
  spec?: string | null;
  unit?: string | null;
  /** 商品档案售价（折扣基准，canonical 文本）；null = 新空行未定 */
  listPrice: string | null;
  /** 档案售价快照（选品时带出，改价不影响） */
  salePrice?: string | null;
  /** 单价格下拉"零售价"参考行读的就是这个键（productSuggest 的选品写入位）：选品时有值，
   *  回填既有单时也必须写（dtoToLine 取行快照 listPrice），否则编辑旧单里该行永远 0.00 */
  price?: string | null;
  /** 档案进货价快照（选品时带出，服务端可能给 null——老单据/自定义行）——下拉"进货价"行数据源 */
  purchasePrice?: string | null;
  qty: string | null;
  /** 折后成交单价（canonical 文本，可直改抹零）——不含税口径 */
  unitPrice: string | null;
  discountRate: string;
  /** 行级税率（自由输入 0–100 两位小数，0 = 不加收；候选下拉展示常用法定档）：价外税
   *  计入应收（填几客户多付几），换商品保留手改值（税率跟交易性质不跟商品档案） */
  taxRate: string;
  remark?: string | null;
}

let lineKeySeq = 1;
const emptyLine = (): PosLine => ({
  key: lineKeySeq++,
  listPrice: null,
  qty: null,
  unitPrice: null,
  discountRate: DISCOUNT_RATE_DEFAULT_TEXT,
  taxRate: TAX_RATE_DEFAULT_TEXT,
  remark: null,
});

/** 行生效（"行有数据"的唯一判据）：标准行已选商品 / 自定义行已手打名称。列显示时机门
 *  （pos-line-columns）与批量涂刷作用域（2026-10-06 二次定稿）共用——列里看得见的率
 *  才会被刷；filled 在此之上再要求数量 > 0 */
export function isEffectiveLine(line: PosLine): boolean {
  return line.productId != null || (line.name ?? '').trim() !== '';
}

// 提交明细映射（开单/编辑共用）：filled 行 → SaleItemInput。**必须与 filled 同序遍历**——
// 服务端校验错误的 items.N 下标对 filled 而言，saleCellMarks 回查行号依赖这一对齐
export function saleItemsOf(lines: PosLine[]): SaleItemInput[] {
  return lines.map((l): SaleItemInput => {
    const common = {
      qty: l.qty!,
      preDiscountUnitPrice: l.listPrice ?? l.unitPrice ?? '0',
      finalUnitPrice: l.unitPrice!,
      discountRate: normRate(l.discountRate),
      taxRate: normTax(l.taxRate),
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

// 校验失败 → EntryTable 标记（开单/编辑共用）：全部非法格红描边 + 首个非法格定位。
// 服务端 details 字段路径 = items.N.field（N 为提交明细下标）；filled 过滤后的下标 ≠ 行下标，
// 须回查 lines 取真实行号。返回 null = 非校验错误，调用方不应触碰现有标记
export function saleCellMarks(
  err: unknown,
  lines: PosLine[],
  filled: PosLine[],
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

export function formatDuplicateProductError<T>(
  err: RequestError,
  lines: readonly T[],
  filled: readonly T[],
): string | null {
  if (err.code !== ERR.ORDER.ITEM_PRODUCT_DUPLICATED || !Array.isArray(err.details)) return null;
  const parts: string[] = [];
  for (const item of err.details as Array<{ name?: unknown; spec?: unknown; indices?: unknown }>) {
    if (typeof item?.name !== 'string' || !Array.isArray(item.indices)) continue;
    const rows = item.indices
      .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0)
      .map((idx) => {
        const line = filled[idx];
        const rowIdx = line != null ? lines.indexOf(line) : -1;
        return rowIdx >= 0 ? rowIdx + 1 : idx + 1;
      });
    if (rows.length < 2) continue;
    const spec = typeof item.spec === 'string' && item.spec.trim() ? `（${item.spec.trim()}）` : '';
    parts.push(`第 ${rows.join('、')} 行「${item.name}${spec}」`);
    if (parts.length >= 5) break;
  }
  if (parts.length === 0) return null;
  return `${parts.join('；')}重复，请合并同商品行`;
}

/**
 * 销售开单行状态（3.2 最高频页面，键盘优先）。EntryTable 版：行对象由本模块创建、
 * 组件经 v-model 原位改值——**不做不可变替换**（行对象身份是组件激活格/编辑态的归属依据，
 * 替换即打断编辑）。行内联动走列定义 onChange 回调：单价/折扣率改动 → 折后单价 =
 * round2(单价 × 折扣率/100)（与服务端 applyDiscountRate 同口径）；折后单价直改（抹零）→
 * 反算折扣率仅作显示。行金额/合计为本地预览，以服务端落库为准（backend.md）。
 */
export function useSaleLines(options?: { initialRows?: number }) {
  // （onPicked 机制不变，连续录入密度不受影响）；编辑页传 0（空数组起步，等详情回填——
  // 空行垫高只对"新单首屏结算区完整"有意义，编辑页行数由单据决定）
  const INITIAL_ROWS = options?.initialRows ?? 8;
  const lines = ref<PosLine[]>(Array.from({ length: INITIAL_ROWS }, emptyLine));

  /** 单价/折扣率改动 → 折后单价重算（单价 0 = 赠品行，折后单价同样落 canonical '0.00'）；
   *  算式单源 trade-line（与退货开单共用） */
  function onBaseChange(line: PosLine) {
    recalcDiscountedPrice(line);
  }

  /** 折后单价直改（抹零）→ 反算折扣率仅作显示；无基准价按无折扣 */
  function onUnitPriceChange(line: PosLine) {
    deriveRateFromUnitPrice(line);
  }

  /** 选中商品（productSuggest 标准字段写入后的 Pos 语义，3.2 换商品规则）：
   *  档案售价 → 折扣基准，折后单价 = 档案价 × 保留的折扣率（单价刷新、数量/折扣/备注保留）；
   *  末行选品 → 追加一条新空行（录完即备好下一行） */
  function onPicked(p: ProductDto, line: PosLine, index: number) {
    line.listPrice = p.salePrice;
    recalcDiscountedPrice(line);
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
    // 复位回开单初始形态（INITIAL_ROWS 空行）——清空与保存成功后的连续开单共用同一起点，
    // 与首屏一致（空行垫高明细区保证结算区完整进首屏的设计意图对每张新单同样成立）
    lines.value = Array.from({ length: INITIAL_ROWS }, emptyLine);
  }

  // 批量涂刷输入归一：空串显式拒绝（Number('') === 0 坑 55，先判串再 Number）、非数拒绝；
  // 两位小数四舍五入对齐契约 discountRateSchema/taxRateSchema 精度——格内路径越精度由
  // 服务端拒，批量路径落格前一次到位，涂出来的值必能提交。
  // 2026-10-22：用 MoneyDecimal 的 half-up 而非 `Math.round(n*100)/100`——后者对
  // 1.005 这类值算出 1.00（浮点表示是 100.49999…），正确应是 1.01。
  function parseBatchRate(raw: string): string | null {
    const t = raw.trim();
    if (t === '' || !/^-?\d+(\.\d+)?$/.test(t)) return null;
    return new MoneyDecimal(t).toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP).toFixed(2);
  }

  /** 批量涂刷折扣率（2026-10-06 定稿：一键覆盖、无护栏；二次定稿：仅刷行生效行——
   *  已选商品或已手打名称的行，空行/未生效行不写值回基线，后录入的行需重开弹层补刷）：
   *  有基准价的被刷行重算折后单价（直改折后单价的抹零值被新率覆盖 = 覆盖语义），
   *  无基准价（未录单价）的行无从计算只落率。返回落格值，入参非法返回 null 交调用方提示 */
  function batchSetDiscountRate(raw: string): string | null {
    const n = parseBatchRate(raw);
    if (n == null) return null;
    const applied = normRate(n);
    for (const line of lines.value) {
      if (!isEffectiveLine(line)) continue;
      line.discountRate = applied;
      if (line.listPrice != null && cmpMoney(line.listPrice, 0) > 0) onBaseChange(line);
    }
    return applied;
  }

  /** 批量涂刷税率：仅刷行生效行写 normTax 钳后值，无行内联动（税率不参与单价链）——
   *  合计/税额/应收/开票参考全为 computed 自动重算 */
  function batchSetTaxRate(raw: string): string | null {
    const n = parseBatchRate(raw);
    if (n == null) return null;
    const applied = normTax(n);
    for (const line of lines.value) {
      if (isEffectiveLine(line)) line.taxRate = applied;
    }
    return applied;
  }

  // 有效行：标准行（已选商品）或自定义行（手打名称，非库存商品），且数量 > 0——进合计、随单提交；
  // 未完成行（没选商品也没打名称）只是草稿，不参与
  const filled = computed(() =>
    lines.value.filter(
      (l) => isEffectiveLine(l) && cmpMoney(l.qty ?? '0', '0') > 0,
    ),
  );
  // 行生效行数：批量涂刷弹层的作用范围提示（与涂刷判据同源）
  const effectiveCount = computed(() => lines.value.filter(isEffectiveLine).length);
  // 行金额/行税额预览（与服务端 lineAmount/taxOf 同口径）
  const lineAmounts = computed(() =>
    filled.value.map((l) => lineAmountText(l.unitPrice ?? '0', l.qty ?? '0')),
  );
  const lineTaxes = computed(() =>
    filled.value.map((l, i) => taxText(lineAmounts.value[i]!, normTax(l.taxRate))),
  );
  // 折前不含税合计 = Σ行金额（合计行"金额"列）
  const totalPreview = computed(() => sumText(...lineAmounts.value));
  // 数量合计预览：Σ有效行数量（与金额合计同 filled 口径），合计行展示用
  const qtyTotalPreview = computed(() => sumText(...filled.value.map((l) => l.qty ?? '0')));
  // 税额合计预览 = Σ行税额（合计行"税额"列）
  const taxTotalPreview = computed(() => sumText(...lineTaxes.value));
  // 折前价税合计 = Σ行(金额 + 税额)——整单优惠的扣减基数、应收的折前源
  // （价税口径 2026-09-26：应收 = 折前价税合计 − 优惠，税额计入应收）
  const grossPreview = computed(() => sumText(...lineAmounts.value, ...lineTaxes.value));

  return {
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
    batchSetDiscountRate,
    batchSetTaxRate,
  };
}
