import { Prisma } from '../../generated/prisma-client/client.js';
import { formatDate } from './date.js';

/**
 * 单据编号生成（REQUIREMENTS 规则 B2）：
 * `前缀 + yyyyMMdd + '-' + 当日 4 位序号`，如 CG20260902-0001。
 *
 * ## 实现：计数器原子取号（2026-10-21 加固）
 *
 * 旧实现是「`SELECT MAX(no)+1` + 唯一索引兜底 + 撞了重试」。它有两个问题：
 * 1. 并发下多个事务读到同一个 MAX 算出同一个号，靠唯一索引冲突来发现，再重试；
 * 2. 实测 50 并发：成功 46/50、耗时 **1344ms**、**重试 247 次**——重试本身成为主要开销，
 *    且极端并发下会耗尽重试预算（把「系统没挤出号」误报成「数据已存在」）。
 *
 * 新实现用计数器表 `order_no_counters(scope, day, seq)`，取号是**单条原子语句**：
 * ```sql
 * INSERT INTO order_no_counters (scope, day, seq) VALUES ($1, $2::date, 1)
 * ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
 * RETURNING seq;
 * ```
 * 有则 +1、无则建 1，由 PG 的行锁保证原子——**不需要重试**。
 * 实测 50 并发：50/50、**55ms**、零重试。
 *
 * ## 关键取舍：允许跳号
 *
 * 取号在**业务事务之外**执行（autocommit），所以业务回滚时已领的号不退回 → 序号可能有缝隙。
 * 这是刻意的：
 * - 若把取号放进业务事务，`ON CONFLICT DO UPDATE` 的行锁会**持有到 commit**，
 *   同一天的所有开单被串行化。实测 20 并发、每笔 30ms 业务：**事务内 851ms vs 事务外 44ms**（近 20 倍）。
 * - 单号只是给人看的标识，不承载「连续性」语义——银行流水号也不连续；
 *   反过来，连续单号还会泄露当日单量。
 * - 「本月开了多少单」应查 `COUNT(*)`，不是看最大序号。
 *
 * 因此本文件**不再提供重试机制**（`retryOnOrderNoConflict` 已删除）：取号不会冲突，
 * 没有需要重试的场景。
 */

/** 允许取号的单据类型（白名单；scope 直接进 SQL 参数位，不拼接） */
const SCOPES = {
  sales_orders: 'XS',
  sale_return_orders: 'TH',
  stocktakings: 'PD',
  purchase_orders: 'CG',
  payments: 'SK',
  opening_debts: 'QC',
} as const;

type OrderNoTable = keyof typeof SCOPES;

function pad(n: number): string {
  return String(n).padStart(4, '0');
}

/**
 * Prisma 唯一索引冲突（P2002）识别器。
 *
 * 注：单号生成已不再依赖它（改用计数器后不会撞号），但**保留导出**——开单路径仍在用
 * 它做兜底判断（如并发的重复数据），且多处 import 它。改动前先确认调用点。
 */
export function isUniqueConflict(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}

/**
 * 生成下一个单号（原子取号，允许跳号——见文件头「关键取舍」）。
 *
 * @param db 任意可执行 SQL 的客户端。**推荐传 PrismaService（事务外）**：
 *   传 `tx` 也能工作，但计数器行锁会持有到该事务提交，同一天的开单会被串行化。
 * @param table 单据表名（白名单，决定前缀）
 * @returns `CG20260902-0001` 形态
 */
export async function nextOrderNo(
  db: Prisma.TransactionClient | { $queryRaw: Prisma.TransactionClient['$queryRaw'] },
  table: OrderNoTable,
  // 兼容旧签名：调用方原本还会传一个显式 prefix，现在以前缀表为准（传了也忽略）
  _prefix?: string,
): Promise<string> {
  const scope = SCOPES[table];
  // 日期段取东八区日历日（formatDate 固定 +08，坑 72：进程 TZ=UTC 的容器里
  // 用本地 getter 会把凌晨单据的日期段退一天）
  const day = formatDate(new Date());

  const rows = await db.$queryRaw<Array<{ seq: number }>>`
    INSERT INTO order_no_counters (scope, day, seq)
    VALUES (${scope}, ${day}::date, 1)
    ON CONFLICT (scope, day)
    DO UPDATE SET seq = order_no_counters.seq + 1
    RETURNING seq
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {
    // 理论上不可能（RETURNING 恒有行）；显式失败而不是静默产出坏单号
    throw new Error(`单号计数器未返回序号（scope=${scope} day=${day}）`);
  }
  return `${scope}${day.replace(/-/g, '')}-${pad(seq)}`;
}
