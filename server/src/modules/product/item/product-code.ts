import type { Prisma } from '../../../generated/prisma-client/client.js';

// 商品编码流水（REQUIREMENTS 5.4）：自动生成 = 现有纯数字编码最大值顺延（起始 1001）；
// 手填可任意字符组合。并发重号由 code 唯一索引 + guardDb 兜底（规则 B7）。

// 现有纯数字编码的最大值（无纯数字编码时为 1000，+1 后即起始 1001）。
// 长度上限 18 位（2026-10-31）：`code::bigint` 对 19 位以上会抛 22003（out of range）
// ——此前一条 20 位纯数字编码就能让本查询、以及导入的自动编码一起持久 500。
// 超过 18 位的纯数字编码按"不是流水号"忽略，既有的手填码照样可用。
export async function maxNumericCode(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<bigint> {
  const rows = await db.$queryRaw<Array<{ max: string | null }>>`
    SELECT COALESCE(MAX(code::bigint)::text, '1000') AS max FROM products WHERE code ~ '^[0-9]{1,18}$'
  `;
  return BigInt(rows[0]?.max ?? '1000');
}

// 从 from 起顺延第一个不在已占用集合里的编码（导入批量自动编码用）
export function nextAvailableCode(from: bigint, used: ReadonlySet<string>): bigint {
  let n = from;
  do {
    n += 1n;
  } while (used.has(n.toString()));
  return n;
}
