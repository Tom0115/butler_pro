import Decimal from 'decimal.js';
import { MAX_DISCOUNT_PERCENT, MIN_DISCOUNT_PERCENT } from '@butler/api-contracts';
import {
  Money,
  Rate,
  invoiceReference as kernelInvoiceReference,
  lineAmountRaw as kernelLineAmountRaw,
  applyDiscountRateRaw as kernelApplyDiscountRateRaw,
  taxOfRaw as kernelTaxOfRaw,
} from '@butler/money-kernel';
import { MoneyDecimal } from '@butler/money-kernel/decimal';

// ---------------------------------------------------------------------------
// 前端金额展示适配层（宽容入参）：预览合计/行金额/折扣价必须与服务端
// half-up 规则完全一致，保证"预览 = 落库"。一切金额算术经本模块，
// 页面禁止散写 Math.round(v * 100) / 100。
//
// 计算内核唯一来源 = @butler/api-contracts（2026-09-20 下沉）：MoneyDecimal 共享
// 隔离实例（precision 50 + half-up）锁定舍入口径，折扣率范围常量同源消费——
// 与服务端算术的差异只剩"入参宽容度"这一层有意设计（本层面向展示，
// 非法/空输入归 0 而非 fail-fast），公式逐条镜像内核规则。
//
// backend.md string 模式：wire 上金额/数量均为 canonical 十进制文本（"12.30"，成本 "1.2345"），
// 本模块出口与之一致（toFixed 文本）；页面状态一律存文本，比较用 cmpMoney。
//
// - number 输入经 toString 进 Decimal，按十进制语义精确计算
// - 经 MoneyDecimal 而非自行 clone 的实例：内核改舍入配置时本层自动跟随
// ---------------------------------------------------------------------------

// 开票参考公式：页面经本层消费，禁止直引内核（structure.md 60）
export function invoiceReference(
  items: ReadonlyArray<{ amount: MoneyInput; taxAmount: MoneyInput; taxRate: number }>,
  discount: MoneyInput,
): { net: string; tax: string; gross: string; lines: Array<{ net: string; tax: string; gross: string }> } {
  const ref = kernelInvoiceReference(
    items.map((item) => ({
      netAmount: Money.from(dec(item.amount)),
      taxAmount: Money.from(dec(item.taxAmount)),
      taxRate: Rate.percent(String(item.taxRate)),
    })),
    Money.from(dec(discount)),
  );
  return {
    net: ref.net.toWire(),
    tax: ref.tax.toWire(),
    gross: ref.gross.toWire(),
    lines: ref.lines.map((line) => ({ net: line.net.toWire(), tax: line.tax.toWire(), gross: line.gross.toWire() })),
  };
}

// 共享 Decimal 实例（precision 50 + half-up）：页面需要显式舍入时复用，
// 禁止自行 Decimal.clone（口径会漂移）。经本层再导出，页面不必直引内核。
export { MoneyDecimal };

export type MoneyInput = Decimal | number | string | null | undefined;

// 入参归一（本层是"宽容适配层"：非法/空输入归 0，不 fail-fast）。
//
// 2026-10-22 加固：外部 Decimal 实例必须归一为 MoneyDecimal。
// 原来写的是 `if (v instanceof Decimal) return v`——decimal.js 的所有 clone 共享同一
// prototype，`instanceof` 对任意 clone 恒为 true，无法区分配置；一旦有调用方传进来别的
// precision 实例（如某处 new Decimal(...) 或跨包对象），后续 times/div 就按那个实例的
// precision 静默舍入（实测 precision-20 实例算 9999999999.99² 丢 .0001）。
// 与服务端 engine.dec() 同款修法：比 constructor。
function dec(v: MoneyInput): Decimal {
  if (v instanceof Decimal) {
    const d = v as Decimal;
    if ((d.constructor as unknown) === MoneyDecimal) return d;
    // 外部实例：按十进制文本重建，避免继承低精度配置
    try {
      return new MoneyDecimal(d.toString());
    } catch {
      return new MoneyDecimal(0);
    }
  }
  if (v == null) return new MoneyDecimal(0);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return new MoneyDecimal(0);
    return new MoneyDecimal(v.toString());
  }
  try {
    return new MoneyDecimal(v);
  } catch {
    return new MoneyDecimal(0);
  }
}

// -0 归一
function norm(d: Decimal): Decimal {
  return d.isZero() ? new MoneyDecimal(0) : d;
}

// canonical 两位小数文本（half-up），与服务端 moneyText 同规则
export function moneyText(v: MoneyInput): string {
  return norm(dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)).toFixed(2);
}

export function rateText(v: MoneyInput): string {
  return moneyText(v);
}

// 行金额 = round2(单价 × 数量)（与内核 lineAmount 同规则，唯一取整点）
export function lineAmountText(unitPrice: MoneyInput, qty: MoneyInput): string {
  return kernelLineAmountRaw(dec(unitPrice), dec(qty)).toWire();
}

// 合计 = Σ行（Decimal 连加后一次性 half-up，与内核 add 同规则）
export function sumText(...vals: MoneyInput[]): string {
  const total = vals.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0));
  return moneyText(total);
}

// 差值 a − b，canonical 文本（差额类派生：抹零反算、余额变动等）
export function subText(a: MoneyInput, b: MoneyInput): string {
  return moneyText(dec(a).minus(dec(b)));
}

// 尾数 a mod b，canonical 文本（抹零"去掉零头"用：b = 0.1 抹到角 / 1 抹到元；非负）
export function modText(a: MoneyInput, b: MoneyInput): string {
  const dv = dec(b);
  // 除数 0 视为"不抹零"→ 返回 0.00（调用方随后做减法，等于不减）。
  // 注：这里返回 0 而非原值 a，因为本函数语义是"零头"——零头为 0 即不抹。
  if (dv.isZero()) return moneyText(0);
  return moneyText(dec(a).mod(dv.abs()));
}

// 按占比折算单价 = price × numerator ÷ denominator，两位 half-up（退货默认价：
// 原单价 × 净额/折前合计，整单优惠按比例摊到退回行；denominator ≤ 0 原价返回）
export function ratioPriceText(price: MoneyInput, numerator: MoneyInput, denominator: MoneyInput): string {
  const den = dec(denominator);
  if (den.lte(0)) return moneyText(price);
  return moneyText(dec(price).times(dec(numerator)).div(den));
}

// 折扣价 = round2(单价 × 折扣率 / 100)（与内核 applyDiscountRate 同规则）
export function discountPriceText(unitPrice: MoneyInput, ratePercent: number): string {
  if (!Number.isFinite(ratePercent)) return moneyText(unitPrice);
  try {
    return kernelApplyDiscountRateRaw(dec(unitPrice), ratePercent).toWire();
  } catch {
    return moneyText(0);
  }
}

// 行税额 = round2(不含税金额 × 税率 / 100)（与内核 taxOf 同规则；价外税计入应收——
// 应收 = Σ行(金额 + 税额) − 优惠）。展示层非法率归 0 而非 fail-fast（本层面向预览）。
// 2026-10-22 修正：原来只拦 `ratePercent < 0`，忘了上限——税率 150 会算出 150.00
// （比金额还大的"税"），与内核 taxOf（0–100 护栏）口径不一致，且注释声称"非法率归 0"
// 却不成立。现在上下界都拦，与内核 assertTaxRate 的范围完全对齐。
export function taxText(amount: MoneyInput, ratePercent: number): string {
  if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 100) return moneyText(0);
  return kernelTaxOfRaw(dec(amount), ratePercent).toWire();
}

/** 由折后价反算折扣率（百分比语义；单价非正返回 100，结果钳制 0.01–100，两位 half-up；
 *  钳制边界 = 内核 MIN/MAX_DISCOUNT_PERCENT，与服务端校验同源） */
export function discountRateOf(listPrice: MoneyInput, discountedPrice: MoneyInput): number {
  const lp = dec(listPrice);
  if (lp.lte(0)) return 100;
  const rate = dec(discountedPrice)
    .div(lp)
    .times(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toNumber();
  return Math.min(MAX_DISCOUNT_PERCENT, Math.max(MIN_DISCOUNT_PERCENT, rate));
}

// 精确比较（−1/0/1）：金额/数量大小判断唯一入口，禁止文本直接比较或 Number() 后比较
export function cmpMoney(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  return dec(a).cmp(dec(b)) as -1 | 0 | 1;
}

// 是否为负（负库存/负余额等着色分支）
export function isNegMoney(v: MoneyInput): boolean {
  return dec(v).isNegative();
}
