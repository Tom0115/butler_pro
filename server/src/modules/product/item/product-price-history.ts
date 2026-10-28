import type { Prisma } from '../../../generated/prisma-client/client.js';
import { moneyText } from '../../../common/utils/money.js';

// ---------------------------------------------------------------------------
// 价格历史写入收口（REQUIREMENTS 3.1，2026-09-24）：建档 / Excel 导入 / 编辑表单 /
// 行内快速改价四条路径一律经此写 product_price_history——结构上保证新增改价路径
// 漏不掉（不靠人记得）。调用方必须在自身事务内调用（改价与历史同事务原子）。
// 规则：from/to 先经 moneyText 收口 canonical 两位再比较，数值未变不落行；
// to 为 null（字段被清空）不落行——时间线语义是"价格从 X 到 Y"，清空进货价等
// 罕见场景的完整追溯在操作日志（product_update 的 before/after）兜底。
// ---------------------------------------------------------------------------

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
