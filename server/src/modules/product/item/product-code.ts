import { AUTO_CODE_PREFIX, codeIssue, ERR, isReservedAutoCode } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

// 商品编码（5.4）：留空由服务端分配 P + 顺序号（P1001、P10000…，不补零——编码不参与排序）；手填任意字符组合，但 ^P\d+$ 是自动编码保留段（大小写不敏感，判定在契约层 AUTO_CODE_*）。

// 计数器 scope：预留给未来的分段（如多店各一段），当前固定一个
const COUNTER_SCOPE = 'product';

// 编码形态闸门（唯一实现）：契约层只守"表单/接口入参"这一个入口，导入是逐行构造输入、走不到 zod——命令层再判一次，才能保证"任何入口建出来的编码"过的是同一份规则（禁空白/字符集/至少一个可搜字符/P+数字保留段）。空串不可达：留空由调用方先取号。
// generated=true 时跳过保留段判定：系统自己发的号正是 P+数字，判它等于把自动分配全废掉；保留段规则针对的是"人手填了系统号段"。
export function assertCodeShape(code: string, opts: { generated?: boolean } = {}): void {
  const issue = codeIssue(code);
  if (issue) throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  if (opts.generated !== true && isReservedAutoCode(code)) {
    throw new BizException(
      ERR.PRODUCT.CODE_INVALID,
      `编码"${code}"是系统自动编码保留段（P+数字），请换一个`,
    );
  }
}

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
