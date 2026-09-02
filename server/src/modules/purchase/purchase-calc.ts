import { allocate, round2, round4 } from '../../common/utils/money.js';

/**
 * 采购入库成本计算纯函数（REQUIREMENTS A3/A6，9.10 钱相关设计）：
 * 移动加权均价仅在入库时重算；运费按金额比例摊入本批各商品后参与均价。
 * 不连库、不落库，purchase.service 调用并持久化结果；改公式必须带测试。
 */

/** A6：运费按金额比例摊入——本批各商品分摊额，Σ ≡ 运费（allocate 最大余数法保证） */
export function allocateFreight(freight: number, lineAmounts: number[]): number[] {
  return allocate(freight, lineAmounts).map((d) => Number(d));
}

/**
 * A3：移动加权均价（仅在入库时重算）。
 * 新均价 = (结存数量 × 原均价 + 本批实收金额 + 本批分摊运费) ÷ (结存数量 + 本批实收数量)；
 * 结存为 0 时退化为 (实收金额 + 分摊运费) ÷ 实收数量。结果 half-up 到 4 位（DB decimal(12,4)）。
 */
export function weightedAvgCost(args: {
  bookQty: number;
  bookAvgCost: number | null;
  inboundQty: number;
  /** 本批实收金额 = round2(实收数量 × 实收单价) */
  inboundAmount: number;
  /** 本批分摊运费（无运费为 0） */
  freightShare: number;
}): number {
  const bookQty = round2(args.bookQty);
  const inboundQty = round2(args.inboundQty);
  if (inboundQty.lte(0)) throw new Error('本批入库数量须大于 0');
  const bookAvg = args.bookAvgCost == null ? round4(0) : round4(args.bookAvgCost);
  const totalQty = bookQty.plus(inboundQty);
  const totalCost = bookQty.times(bookAvg).plus(round2(args.inboundAmount)).plus(round2(args.freightShare));
  return Number(round4(totalCost.div(totalQty)));
}

/** 行金额：round2(实收数量 × 实收单价)（唯一取整点，9.10 底线 3） */
export function calcLineAmount(qty: number, unitPrice: number): number {
  return Number(round2(round2(qty).times(round2(unitPrice))));
}
