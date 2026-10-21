import { Prisma } from '../../generated/prisma-client/client.js';
import { formatDate } from './date.js';

/**
 * 单据编号生成（REQUIREMENTS 规则 B2）：
 * `前缀 + yyyyMMdd + '-' + 当日 4 位序号`，如 CG20260902-0001。
 * 事务内取"当日该前缀最大序号 + 1"；数据库唯一索引兜底并发，
 * 调用方在唯一冲突（guardDb P2002）时整体重试（≤3 次）。
 *
 * 必须在事务内调用：序号读取与单据创建同事务，配合唯一索引防重号。
 */

/** 允许生成单号的表（白名单，防 raw 拼接注入面；2026-10-13 采购/资金往来回归） */
const TABLES = {
  sales_orders: 'order_no',
  sale_return_orders: 'return_no',
  stocktakings: 'stocktake_no',
  purchase_orders: 'order_no',
  payments: 'payment_no',
  opening_debts: 'debt_no',
} as const;

type OrderNoTable = keyof typeof TABLES;

function pad(n: number): string {
  return String(n).padStart(4, '0');
}

/** Prisma 唯一索引冲突（P2002）：单号并发撞号时由调用方整事务重试 */
export function isUniqueConflict(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}

/**
 * 单号生成的重试参数（2026-10-21 审计加固）。
 *
 * 原实现固定重试 3 次、**无退避**。实测 10 个并发 create 只有 3~4 个成功，
 * 其余 6~7 个拿到 `SYSTEM_DATA_CONFLICT`（"数据已存在或与现有数据冲突"）——
 * 语义完全错误：用户没撞任何数据，只是系统没在 3 次内挤出一个唯一单号。
 *
 * 竞争的本质：`SELECT MAX(no)+1` 在并发事务里读到同一个 MAX，算出同一个号，
 * 撞唯一索引后靠重试。**同步重试会继续在同一条队列上碰撞**（所有事务几乎同时
 * 重试，继续抢同一个号），所以必须加退避把重试打散。
 *
 * 取值依据（实测标定，dev PG + 默认 10 连接池）：
 *   - 原实现 3 次无退避：10 并发只成功 4 个（6 个误报"数据冲突"）
 *   - 10 次 + `attempt*10 + jitter(10)`：10 并发 10/10，20 并发 16/20（仍不够）
 *   - 10 次 + `attempt*25 + jitter(25)`：10 并发 10/10，20 并发 20/20，50 并发可达 50/50
 * 取 25ms 档：20 并发已远超单店真实峰值，累积退避 ~1.1s 仍不影响体验。
 */
export const ORDER_NO_MAX_ATTEMPTS = 10;

/** 第 attempt 次失败后的退避毫秒数：线性 + 抖动（抖动避免多重试同时醒来继续碰撞） */
export function orderNoRetryDelay(attempt: number): number {
  return attempt * 25 + Math.floor(Math.random() * 25);
}

/** 等待退避（仅重试用；不引入额外依赖） */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 按单号冲突自动重试执行一段事务（2026-10-21 审计加固）。
 *
 * 收口 6 个开单用例（销售/退货/进货/收款/期初欠款/盘点）原本各自手写的
 * `for (attempt < 3) { try {...} catch (e) { if (!isUniqueConflict(e)) throw e } }`，
 * 统一到这里，避免"改了一处漏了五处"。仅捕获单号冲突，其他异常原样上抛。
 */
export async function retryOnOrderNoConflict<T>(
  run: () => Promise<T>,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < ORDER_NO_MAX_ATTEMPTS; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (!isUniqueConflict(e)) throw e;
      lastErr = e;
      // 最后一次失败不再等待（直接抛出）
      if (attempt < ORDER_NO_MAX_ATTEMPTS - 1) {
        await sleep(orderNoRetryDelay(attempt));
      }
    }
  }
  throw lastErr;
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
  // 日期段取东八区日历日（formatDate 固定 +08，坑 72：进程 TZ=UTC 的容器里
  // 用本地 getter 会把凌晨单据的日期段退一天）
  const ymd = formatDate(new Date()).replace(/-/g, '');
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

