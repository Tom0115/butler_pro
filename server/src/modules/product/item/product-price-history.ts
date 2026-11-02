import type { Prisma } from '../../../generated/prisma-client/client.js';
import { moneyText } from '../../../common/utils/money.js';

// 价格历史写入收口（3.1）：建档 / 导入 / 编辑 / 行内改价四条路径都经此写 product_price_history，新增路径结构上漏不掉；调用方须在自身事务内调用。from/to 先经 moneyText 收口两位再比较，数值未变或 to 为 null（字段被清空）不落行，清空场景的追溯由操作日志兜底。

// target 与契约 PRICE_TARGET_NAMES / DB 枚举 PriceTarget 同值域（封闭：售价/进货价）
export interface PriceChange {
  target: 'sale' | 'purchase';
  from: string | null;
  to: string | null;
}

export async function recordPriceHistory(
  tx: Prisma.TransactionClient,
  productId: bigint,
  username: string | null,
  changes: PriceChange[],
): Promise<void> {
  const rows = changes
    .map((c) => ({
      target: c.target,
      from: c.from != null ? moneyText(c.from) : null,
      to: c.to != null ? moneyText(c.to) : null,
    }))
    .filter((c) => c.to != null && c.to !== c.from);
  if (!rows.length) return;
  await tx.productPriceHistory.createMany({
    data: rows.map((c) => ({
      productId,
      target: c.target,
      fromPrice: c.from,
      toPrice: c.to as string,
      username,
    })),
  });
}
