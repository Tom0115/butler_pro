// 商品写侧单位引用锁：事务内读单位时 FOR SHARE，与单位改名/停用串行，防「读到启用→单位停用→商品仍挂停用单位」（与 brand-reference 同构）。
// 为什么必须有这把锁：FK 插入只取 FOR KEY SHARE，而停用单位是 UPDATE status（FOR NO KEY UPDATE）——两者不冲突，FK 拦不住；
// 事务外的普通 SELECT 更是连「读到的状态」都不保证成立。禁改成普通 SELECT 或 FOR KEY SHARE，否则这层一致性只剩运气。
import { Prisma } from '../../../generated/prisma-client/client.js';

// 事务内可用的最小能力（便于单测注入桩）
export type UnitLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export type UnitRefRow = { name: string; status: string };

// 纯构造：锁读单位行（FOR SHARE + 显式列，避免 select * 随 schema 漂移）
export function unitRefQuery(unitId: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM units WHERE id = ${unitId} FOR SHARE
  `;
}

// 锁内读单位行；不存在返回 null（调用方决定报什么码）
export async function lockUnitReference(
  db: UnitLockDb,
  unitId: bigint,
): Promise<UnitRefRow | null> {
  const rows = await db.$queryRaw<UnitRefRow[]>(unitRefQuery(unitId));
  return rows[0] ?? null;
}
