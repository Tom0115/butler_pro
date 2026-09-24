import { dec, round2, moneyText } from '../../common/utils/money.js';

/**
 * 近 30 天成交统计的计算纯函数（REQUIREMENTS 3.1 成交偏差分析，价格闭环第 3 层）：
 * 数量加权均价 = round2(Σ行金额 ÷ Σ数量)，偏差 = (均价 − 零售价) ÷ 零售价 × 100。
 * 加权的意义：10 件里 9 件 9 块成交 → 均价 9.1（贴近多数成交），不是简单平均 9.5——
 * 简单平均会把一次性的高价单显著抬高"实际卖价"的读数。不连库；聚合输入由
 * ProductQueryService 用 Prisma aggregate 取得（明细行金额 = round2(qty × 折后单价)，
 * money.md 唯一取整点，Σ÷ 复用其口径，两次 round 的累积误差在两位小数下可忽略）。
 */

/** 时间窗（近 30 天，sale_date 业务日期闭区间，与报表口径一致坑⑪）：今天算第 1 天，
 * 两端归一当天零点（@db.Date 列按日比较，归一消除时刻分量） */
export function saleAvgWindow(now: Date): { start: Date; end: Date } {
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return { start, end };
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
  const pct = sale.gt(0) ? round2(avg.minus(sale).div(sale).times(100)) : dec(0);
  // 带符号两位：-0 会归一成 0.00；正数补 +（前端按符号方向拼"低/高"文案）
  const pctText = pct.isZero() ? '0.00' : `${pct.gt(0) ? '+' : ''}${pct.toFixed(2)}`;
  return { avgUnitPrice: avg.toFixed(2), qty: moneyText(args.totalQty), deviationPct: pctText };
}
