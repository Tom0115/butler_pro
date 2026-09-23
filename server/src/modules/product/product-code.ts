import type { Prisma } from '../../generated/prisma-client/client.js';

// 商品编码流水（REQUIREMENTS 5.4）：自动生成 = 现有纯数字编码最大值顺延（起始 1001）；
// 手填可任意字符组合。并发重号由 code 唯一索引 + guardDb 兜底（规则 B7）。

/** 现有纯数字编码的最大值（无纯数字编码时为 1000，+1 后即起始 1001） */
export async function maxNumericCode(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<bigint> {
  const rows = await db.$queryRaw<Array<{ max: string | null }>>`
    SELECT COALESCE(MAX(code::bigint)::text, '1000') AS max FROM products WHERE code ~ '^[0-9]+$'
  `;
  return BigInt(rows[0]?.max ?? '1000');
}

/** 从 from 起顺延第一个不在已占用集合里的编码（导入批量自动编码用） */
export function nextAvailableCode(from: bigint, used: ReadonlySet<string>): bigint {
  let n = from;
  do {
    n += 1n;
  } while (used.has(n.toString()));
  return n;
}
