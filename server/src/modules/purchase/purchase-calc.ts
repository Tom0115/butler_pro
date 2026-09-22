import Decimal from 'decimal.js';
import { allocate, dec, moneyText, round2, round4, type DecInput } from '../../common/utils/money.js';

/**
 * 采购入库成本计算纯函数（REQUIREMENTS A3/A6，money.md 钱相关设计）：
 * 移动加权均价仅在入库时重算；运费按金额比例摊入本批各商品后参与均价。
 * 不连库、不落库，purchase.service 调用并持久化结果；改公式必须带测试。
 * string 模式（money.md）：入参一律 DecInput，出口为 canonical 文本（两位/四位小数），
 * 喂 Prisma decimal 字段与契约 DTO 均无需二次转换。
 */

/** A6：运费按金额比例摊入——本批各商品分摊额，Σ ≡ 运费（allocate 最大余数法保证） */
export function allocateFreight(freight: DecInput, lineAmounts: DecInput[]): Decimal[] {
  return allocate(freight, lineAmounts);
}

/**
 * A3：移动加权均价（仅在入库时重算）。
 * 新均价 = (结存数量 × 原均价 + 本批实收金额 + 本批分摊运费) ÷ (结存数量 + 本批实收数量)；
 * 结存为 0 时退化为 (实收金额 + 分摊运费) ÷ 实收数量。结果 half-up 到 4 位，
 * 出口为 canonical 四位小数文本（对应 DB decimal(12,4) 与契约 costDtoSchema）。
 */
export function weightedAvgCost(args: {
  bookQty: DecInput;
  bookAvgCost: DecInput | null;
  inboundQty: DecInput;
  /** 本批实收金额 = round2(实收数量 × 实收单价) */
  inboundAmount: DecInput;
  /** 本批分摊运费（无运费为 0） */
  freightShare: DecInput;
}): string {
  const bookQty = round2(args.bookQty);
  const inboundQty = round2(args.inboundQty);
  if (inboundQty.lte(0)) throw new Error('本批入库数量须大于 0');
  const bookAvg = args.bookAvgCost == null ? round4('0') : round4(args.bookAvgCost);
  const totalQty = bookQty.plus(inboundQty);
  const totalCost = bookQty.times(bookAvg).plus(round2(args.inboundAmount)).plus(round2(args.freightShare));
  return round4(totalCost.div(totalQty)).toFixed(4);
}

/** 行金额：round2(实收数量 × 实收单价)（唯一取整点，money.md 底线 3），出口 canonical 两位文本 */
export function calcLineAmount(qty: DecInput, unitPrice: DecInput): string {
  return moneyText(dec(qty).times(dec(unitPrice)));
}
