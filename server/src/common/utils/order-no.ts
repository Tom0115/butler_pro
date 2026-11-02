import { Prisma } from '../../generated/prisma-client/client.js';
import { formatDate } from './date.js';

// 单号（B2）：计数器表原子取号（ON CONFLICT DO UPDATE），零重试；取号在业务事务外——进事务会把当天开单串行化（851ms vs 44ms），代价是允许跳号

// 允许取号的单据类型（白名单；scope 直接进 SQL 参数位，不拼接）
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

// P2002 唯一冲突识别器：单号已不依赖它（改用计数器），但开单路径仍用它做兜底判断，改前先 grep 调用点
export function isUniqueConflict(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}

// 取下一个单号：db 推荐传 PrismaService（事务外）；传 tx 也能跑，但计数器行锁会持到提交、当天开单被串行化
export async function nextOrderNo(
  db: Prisma.TransactionClient | { $queryRaw: Prisma.TransactionClient['$queryRaw'] },
  table: OrderNoTable,
  // 兼容旧签名：调用方原本还会传一个显式 prefix，现在以前缀表为准（传了也忽略）
  _prefix?: string,
): Promise<string> {
  const scope = SCOPES[table];
  // 日期段按东八区日历日（formatDate 固定 +08）——容器 TZ=UTC 用本地 getter 会让凌晨单据退一天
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
