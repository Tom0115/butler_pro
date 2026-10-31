import { AUTO_CODE_PREFIX } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';

// 商品编码（REQUIREMENTS 5.4）：新建留空由服务端分配 `P` + 顺序号（P1001、P10000…，
// 不补零——编码不参与排序，补零没有收益）。手填可任意字符组合，但 `^P\d+$` 是
// 自动编码保留段（大小写不敏感，判定在契约层，见 product.ts 的 AUTO_CODE_* 常量）。

// 计数器 scope：预留给未来的分段（如多店各一段），当前固定一个
const COUNTER_SCOPE = 'product';

// 取下一个自动编码（2026-10-31 改为计数器原子取号）。
//
// 旧实现是「现有纯数字编码最大值 + 1」，只看现存行：商品是硬删，删掉最大号再
// 建档会**再次发出同一个号**，而历史单据行的 product_code 快照仍指向被删的旧
// 商品——同一编码在两处指两个商品。计数器水位只增不退，问题从根上消失。
//
// 单条语句「有则 +1、无则建」，由 PG 行锁保证原子（与 order_no_counters 同口径，
// 见 server/src/common/utils/order-no.ts 文件头），不需要重试。**必须在业务事务
// 之外调用**：放进事务会让计数器行锁持有到 commit，并发建档被串行化。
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
