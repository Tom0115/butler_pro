import { dec, round2, moneyText } from '../../common/utils/money.js';
import { addDays, formatDate, parseDate } from '../../common/utils/date.js';

/**
 * 近 30 天成交统计的计算纯函数（REQUIREMENTS 3.1 成交偏差分析，价格闭环第 3 层）：
 * 数量加权均价 = round2(Σ行金额 ÷ Σ数量)，偏差 = (均价 − 零售价) ÷ 零售价 × 100。
 * 加权的意义：10 件里 9 件 9 块成交 → 均价 9.1（贴近多数成交），不是简单平均 9.5——
 * 简单平均会把一次性的高价单显著抬高"实际卖价"的读数。不连库；聚合输入由
 * ProductQueryService 用 Prisma aggregate 取得（明细行金额 = round2(qty × 折后单价)，
 * money.md 唯一取整点，Σ÷ 复用其口径，两次 round 的累积误差在两位小数下可忽略）。
 */

// 时间窗（近 30 天，sale_date 业务日期闭区间，与报表口径一致坑⑪）：今天算第 1 天。
// "今天"按东八区日历日取（formatDate 固定 +08，坑 72）；两端为该日历日的 UTC 零点
// 瞬间（parseDate 口径）——@db.Date 列与 timestamp 参数按零点对零点比较，传
// 东八区零点经驱动序列化后 gte/lte 双端各错半天，会把当日成交整个排除（坑 ⑪）
export function saleAvgWindow(now: Date): { start: Date; end: Date } {
  const today = parseDate(formatDate(now));
  return { start: addDays(today, -29), end: today };
}

export function computeSaleAvg(args: {
  /** 期间 Σ 行金额（折后，Prisma Decimal 文本或 canonical 字符串） */
  totalAmount: string;
  /** 期间 Σ 数量 */
  totalQty: string;
  /** 档案零售价 */
  salePrice: string;
}): { avgUnitPrice: string | null; qty: string; deviationPct: string } {
  const qty = dec(args.totalQty);
  if (qty.lte(0)) {
    // 期间无成交：均价无意义（null 驱动前端"无成交"分支），偏差不构成信号
    return { avgUnitPrice: null, qty: moneyText(args.totalQty), deviationPct: '0.00' };
  }
  const avg = round2(dec(args.totalAmount).div(qty));
  const sale = dec(args.salePrice);
  // 偏差是**百分数**不是金额：只用 Decimal 自身舍入，**不能走 round2**——
  // round2 内含 guard2（decimal(12,2) 金额值域封顶），而偏差可以远超该范围
  // （均价接近上限时 (均价−零售价)/零售价×100 可达 1e10 量级），会误抛 MONEY_OUT_OF_RANGE。
  // 零售价为 0 时偏差无定义，按 0 处理。
  const pct = sale.gt(0) ? avg.minus(sale).div(sale).times(100).toDecimalPlaces(2) : dec('0');
  // 带符号两位：-0 会归一成 0.00；正数补 +（前端按符号方向拼"低/高"文案）
  const pctText = pct.isZero() ? '0.00' : `${pct.gt(0) ? '+' : ''}${pct.toFixed(2)}`;
  // 均价走 moneyText（含值域护栏与 -0 归一），不裸用 toFixed
  return { avgUnitPrice: moneyText(avg), qty: moneyText(args.totalQty), deviationPct: pctText };
}

