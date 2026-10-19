import Decimal from 'decimal.js';
import { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE, MoneyDecimal } from '@butler/money-core';

// ---------------------------------------------------------------------------
// 前端金额展示适配层（宽容入参）：预览合计/行金额/折扣价必须与服务端
// half-up 规则完全一致，保证"预览 = 落库"。一切金额算术经本模块，
// 页面禁止散写 Math.round(v * 100) / 100。
//
// 计算内核唯一来源 = @butler/money-core（2026-09-20 下沉）：MoneyDecimal 共享
// 隔离实例（precision 50 + half-up）锁定舍入口径，折扣率范围常量同源消费——
// 与服务端算术的差异只剩"入参宽容度"这一层有意设计（本层面向展示，
// 非法/空输入归 0 而非 fail-fast），公式逐条镜像内核规则。
//
// money.md string 模式：wire 上金额/数量均为 canonical 十进制文本（"12.30"，成本 "1.2345"），
// 本模块出口与之一致（toFixed 文本）；JS number 仅允许出现在展示终点
// （ECharts 图表等，经 moneyToNumber 转换）。页面状态一律存文本，比较用 cmpMoney。
//
// - number 输入经 toString 进 Decimal，按十进制语义精确计算
// - 经 MoneyDecimal 而非自行 clone 的实例：内核改舍入配置时本层自动跟随
// ---------------------------------------------------------------------------

// 开票参考公式：页面经本层消费，禁止直引内核（structure.md 60）；契约包未再导出此公式
export { invoiceReference } from '@butler/money-core';

export type MoneyInput = Decimal | number | string | null | undefined;

function dec(v: MoneyInput): Decimal {
  if (v instanceof Decimal) return v;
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

// 行金额 = round2(单价 × 数量)（与内核 lineAmount 同规则，唯一取整点）
export function lineAmountText(unitPrice: MoneyInput, qty: MoneyInput): string {
  return moneyText(dec(unitPrice).times(dec(qty)));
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
  return moneyText(dec(unitPrice).times(String(ratePercent)).div(100));
}

// 行税额 = round2(不含税金额 × 税率 / 100)（与内核 taxOf 同规则；价外税计入应收——
// 应收 = Σ行(金额 + 税额) − 优惠）。展示层非法率归 0 而非 fail-fast（本层面向预览）
export function taxText(amount: MoneyInput, ratePercent: number): string {
  if (!Number.isFinite(ratePercent) || ratePercent < 0) return moneyText(0);
  return moneyText(dec(amount).times(String(ratePercent)).div(100));
}

/** 由折后价反算折扣率（百分比语义；单价非正返回 100，结果钳制 0.01–100，两位 half-up；
 *  钳制边界 = 内核 MIN/MAX_DISCOUNT_RATE，与服务端校验同源） */
export function discountRateOf(listPrice: MoneyInput, discountedPrice: MoneyInput): number {
  const lp = dec(listPrice);
  if (lp.lte(0)) return 100;
  const rate = dec(discountedPrice)
    .div(lp)
    .times(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toNumber();
  return Math.min(MAX_DISCOUNT_RATE, Math.max(MIN_DISCOUNT_RATE, rate));
}

// 精确比较（−1/0/1）：金额/数量大小判断唯一入口，禁止文本直接比较或 Number() 后比较
export function cmpMoney(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  return dec(a).cmp(dec(b)) as -1 | 0 | 1;
}

// 是否为负（负库存/负余额等着色分支）
export function isNegMoney(v: MoneyInput): boolean {
  return dec(v).isNegative();
}

/**
 * 仅限展示终点（ECharts 数据等）转 number。
 * canonical 两位文本转 number 无精度损失；禁止用于任何算术/比较。
 */
export function moneyToNumber(v: MoneyInput): number {
  return dec(v).toNumber();
}
