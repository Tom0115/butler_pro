import type { Prisma } from '../../generated/prisma-client/client.js';
import { currentBudgetMs } from '../middleware/request-deadline.js';

// 把请求预算下推给 PG（2026-11-03，方案 A 的第二档）：
//
// 应用侧的预算只让**我们**停止等待，管不到已经发出去的 SQL——node-postgres 没有逐查询取消 API，
// 真要掐断只能靠服务端。而服务端现有的刹车是连接串里写死的 `statement_timeout=30s`：
// 它既不知道「本请求还剩 3 秒」，也不会因为外层已经放弃而提前结束，于是出现
// 「用户 45s 拿到超时、连接还被占着跑满 30s」的错位。
//
// 这里改成让 PG 用同一个时钟：事务内 `set_config('statement_timeout', 剩余预算, true)`
// （第三个参数 true = SET LOCAL，COMMIT/ROLLBACK 后自动还原，不会污染池里的连接）。
// 之后这条事务里的任何语句到点由 PG 自己 cancel（SQLSTATE 57014），连接立刻回到池里。
//
// 为什么是 set_config 而不是 `SET LOCAL statement_timeout = 38000`：SET 不接受参数占位符，
// 拼字符串就等于把「预算」这个外部数值当 SQL 片段；set_config 是普通函数，可以正常参数化。
//
// 为什么取 min(剩余预算, 30s)：只许收紧、不许放宽。预算 45s 时若把语句超时放宽到 45s，
// 一条跑飞的查询会从 30s 变成霸占连接 45s（比现状更糟）；预算 3s 时才真正收紧到 3s——这才是收益所在。

// 单条语句的上限：与连接串的 statement_timeout=30s 同值，作为「不放宽」的上界
export const STATEMENT_TIMEOUT_CAP_MS = 30_000;

// 在事务内应用预算：返回实际下推的毫秒数（null = 当前不在请求上下文里，没做事）
export async function applyStatementBudget(
  tx: Prisma.TransactionClient,
): Promise<number | null> {
  const left = currentBudgetMs();
  // 预算比上界还宽时，下推结果与连接串里已有的 30s 完全一致：连这条 set_config 都不发，
  // 健康路径（默认 45s 预算）因此是零额外往返，只有请求真的跑了一阵子才会收紧
  if (left == null || left >= STATEMENT_TIMEOUT_CAP_MS) return null;
  const ms = Math.max(1, Math.min(Math.floor(left), STATEMENT_TIMEOUT_CAP_MS));
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`;
  return ms;
}

// 业务事务的 options（2026-11-04）：交互事务的 timeout 与「请求预算」是两只互不相干的时钟——
// 拿锁/写库一拖过默认的 5s，Prisma 先抛 P2028（被翻成「操作繁忙」），而按预算下推的 statement_timeout
// 永远轮不到；预算还剩 20s 的请求于是在第 5 秒被莫名判死（品牌合并改全量商品、盘点确认插流水时，
// 商品行锁都可能被占住数秒）。所以这里让 timeout 跟着同一个预算走：
//   - 没有请求上下文（探针/脚本/导入）：保持 Prisma 默认 5s/2s，行为不变
//   - 有预算：min(剩余预算, 30s) + 1s——比 PG 的刹车多 1s，让 57014（语句被取消 = 可重试的时间类失败）
//     先到，语义比「事务活太久」准确；健康路径（45s 预算）落到 31s，与连接串上界同量级
//   - 预算快耗尽（< 5s）时反而低于默认值：这时收紧才是对的，请求反正要被 45s 截止线放弃
// 注意别拿 withStatementBudget 顶替：它在预算宽裕时**根本不开启事务**（见上），套到多语句业务事务上等于把事务去掉
const DEFAULT_TX_TIMEOUT_MS = 5_000;
const TX_MAX_WAIT_MS = 2_000;

export function businessTxOptions(): { maxWait: number; timeout: number } {
  const left = currentBudgetMs();
  if (left == null) return { maxWait: TX_MAX_WAIT_MS, timeout: DEFAULT_TX_TIMEOUT_MS };
  const timeout = Math.max(
    1_000,
    Math.min(Math.floor(left), STATEMENT_TIMEOUT_CAP_MS) + 1_000,
  );
  return { maxWait: Math.min(TX_MAX_WAIT_MS, timeout), timeout };
}

// 事务运行者的最小结构：只要求「能开一个交互事务」，避免为了一个 helper 把 PrismaService 拖进来（循环依赖）
export interface TransactionRunner {
  $transaction<R>(
    fn: (tx: Prisma.TransactionClient) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}

// 让一次（或几次）DB 往返跑在「带预算的事务」里：
// - 事务内先 set_config，于是这些语句的超时与截止时间同源
// - statements 全部走同一个连接，顺带消除「三次往返之间被别的事务插队」的可能
// Prisma 交互事务默认 timeout=5s / maxWait=2s，必须显式放宽：否则 5s 一到先抛 P2028
// （被过滤器翻成「操作繁忙」），PG 的 30s 刹车反而永远轮不到，错误语义就错位了
export async function withStatementBudget<T>(
  db: TransactionRunner,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const left = currentBudgetMs();
  // 没有预算、或预算比 30s 还宽：下推的结果就是连接串里已有的 30s，**什么都不会变**——
  // 这时白开一个事务只是给每条 SQL 加 BEGIN/set_config/COMMIT 三次往返（远程库上 ~1ms/次）。
  // 健康路径（默认 45s 预算）因此零额外往返，只有真的逼近上界才收紧。
  if (left == null || left >= STATEMENT_TIMEOUT_CAP_MS) {
    return work(db as unknown as Prisma.TransactionClient);
  }
  const budget = Math.max(1, Math.floor(left));
  return db.$transaction(
    async (tx) => {
      await applyStatementBudget(tx);
      return work(tx);
    },
    { maxWait: Math.max(budget, 500), timeout: budget + 1_000 },
  );
}
