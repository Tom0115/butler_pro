import { Prisma } from '../../generated/prisma-client/client.js';

/**
 * 单据编号生成（REQUIREMENTS 规则 B2）：
 * `前缀 + yyyyMMdd + '-' + 当日 4 位序号`，如 CG20260902-0001。
 * 事务内取"当日该前缀最大序号 + 1"；数据库唯一索引兜底并发，
 * 调用方在唯一冲突（guardDb P2002）时整体重试（≤3 次）。
 *
 * 必须在事务内调用：序号读取与单据创建同事务，配合唯一索引防重号。
 */

/** 允许生成单号的表（白名单，防 raw 拼接注入面） */
const TABLES = {
  purchase_orders: 'order_no',
  purchase_receipts: 'receipt_no',
  sales_orders: 'order_no',
  sale_return_orders: 'return_no',
  purchase_return_orders: 'return_no',
  stocktakings: 'stocktake_no',
  payment_records: 'payment_no',
} as const;

type OrderNoTable = keyof typeof TABLES;

function pad(n: number): string {
  return String(n).padStart(4, '0');
}

/** Prisma 唯一索引冲突（P2002）：单号并发撞号时由调用方整事务重试（≤3 次） */
export function isUniqueConflict(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}

/**
 * 生成下一个单号。table/column 须来自 TABLES 白名单（类型层面约束）。
 * prefix 如 'CG'；返回 `CG20260902-0001` 形态。
 */
export async function nextOrderNo(
  tx: Prisma.TransactionClient,
  table: OrderNoTable,
  prefix: string,
): Promise<string> {
  const column = TABLES[table];
  const today = new Date();
  const ymd =
    `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
  const like = `${prefix}${ymd}%`;

  const rows = await tx.$queryRaw<Array<{ no: string }>>`
    SELECT ${Prisma.raw(`"${column}"`)} AS no
    FROM ${Prisma.raw(`"${table}"`)}
    WHERE ${Prisma.raw(`"${column}"`)} LIKE ${like}
    ORDER BY ${Prisma.raw(`"${column}"`)} DESC
    LIMIT 1
  `;
  // 尾序号 = 去掉 `CG20260902-` 前缀后的 4 位
  const head = `${prefix}${ymd}-`;
  const lastSeq = rows.length > 0 ? Number(rows[0].no.slice(head.length)) : 0;
  return `${head}${pad(lastSeq + 1)}`;
}
