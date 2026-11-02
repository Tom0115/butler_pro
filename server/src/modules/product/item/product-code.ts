import { AUTO_CODE_PREFIX } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';

// 商品编码（5.4）：留空由服务端分配 P + 顺序号（P1001、P10000…，不补零——编码不参与排序）；手填任意字符组合，但 ^P\d+$ 是自动编码保留段（大小写不敏感，判定在契约层 AUTO_CODE_*）。

// 计数器 scope：预留给未来的分段（如多店各一段），当前固定一个
const COUNTER_SCOPE = 'product';

// 取下一个自动编码（计数器原子取号）：旧实现「现存最大值 + 1」在删掉最大号后会重发同一个码，而单据行的 product_code 是快照——计数器水位只增不退。单条「有则 +1、无则建」由 PG 行锁保证原子、无需重试；必须在业务事务之外调用，否则锁持有到 commit、并发建档被串行化。
export async function nextAutoCode(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<string> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, 1001)
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + 1
    RETURNING "seq"
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {
    // 理论上不可能（RETURNING 恒有行）；显式失败而不是静默产出坏编码
    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}
