import type { PriceTarget } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney } from '@butler/money-kernel';

export interface PriceChange {
  target: PriceTarget;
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
      from: c.from != null ? exactMoney(c.from) : null,
      to: c.to != null ? exactMoney(c.to) : null,
    }))
    .filter((c) => c.from !== c.to);
  if (!rows.length) return;
  await tx.productPriceHistory.createMany({
    data: rows.map((c) => ({
      productId,
      target: c.target,
      fromPrice: c.from,
      toPrice: c.to,
      username,
    })),
  });
}
