import { Prisma } from '../../generated/prisma-client/client.js';

// ---------------------------------------------------------------------------
// Prisma wire 协议词汇（叶子文件，无内部依赖）：错误码常量与类型化识别器。
// guardDb（翻译器，guard-db.ts）与全局异常过滤器（第二道防线）都只是这份
// 协议的消费者——防线之间共享词汇、不共享实现：词汇归本文件，翻译归 guard-db。
// ---------------------------------------------------------------------------

// Prisma 已知错误码（wire 值锁定；测试用字面量锚定真实值，见 prisma-codes.test.ts）
export const PRISMA_CODES = {
  UNIQUE: 'P2002',
  NOT_FOUND: 'P2025',
  FK: 'P2003',
  // 写冲突（2026-10-27 补）：ORM 语句撞死锁/序列化失败时 Prisma 抛 P2034，
  // meta.driverAdapterError.cause.originalCode 为 40P01(deadlock)/40001(serialization)。
  // 实测：两个连接反向更新 inventories 行，PostgreSQL 1016ms 后杀掉一个 → P2034。
  WRITE_CONFLICT: 'P2034',
  // raw SQL（$queryRaw/$executeRaw）撞同类冲突时抛的是 P2010（不是 P2034）。
  // 之所以必须两个都认：同一事务里 raw 与 ORM 语句可能各自先撞线。
  RAW_QUERY: 'P2010',
  // 排队超时两兄弟（2026-10-30 补）：语义都是"等得太久，重试即可"，与 P2034 同属瞬时故障，
  // 但不该进 isConcurrencyConflict（那个函数专指"写冲突"，还要靠 SQLSTATE 取证）。
  // - P2028 交互事务超时/已关闭：timeout 从 BEGIN 起算，**排队等锁的时间也算在里面**
  //   （分类结构锁 pg_advisory_xact_lock 就落在这条路上）。
  // - P2024 连接池取连接超时：池被占满（每个等锁事务都占一条连接）。
  TX_TIMEOUT: 'P2028',
  POOL_TIMEOUT: 'P2024',
} as const;

// PG 侧原始码（识别「是不是并发冲突」而非「是不是别的原因导致的 P2010」）
export const PG_CONFLICT_CODES = {
  DEADLOCK: '40P01',
  SERIALIZATION_FAILURE: '40001',
} as const;

// PG 侧原始码（其它瞬时故障）
export const PG_TRANSIENT_CODES = {
  // 锁等待超时：SET LOCAL lock_timeout 到点后，正在等锁的语句被取消（2026-10-30 补）。
  // 它与 P2028 的区别很重要：P2028 是"事务活得太久"，55P03 是"这把锁我没等到"——
  // 后者指向排队，前者可能是自己干得慢，日志必须分得开。
  LOCK_NOT_AVAILABLE: '55P03',
} as const;

// 类型化识别 Prisma 已知错误码（guardDb 内部与 catch 分支共用，取代鸭子类型判断）
export function isPrismaKnownError(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

// 从 Prisma 错误里取驱动层原始 SQLSTATE（P2034/P2010 都要靠它区分是不是并发冲突）。
// 不同版本/不同路径的嵌套层级不一：Prisma 7 走 adapter 时在 meta.driverAdapterError.cause，
// 老路径在 meta.code。这里全部尝试，取不到返回 null。
export function originalSqlState(e: unknown): string | null {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const meta = e.meta as
    | { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown } } }
    | undefined;
  const fromAdapter = meta?.driverAdapterError?.cause?.originalCode;
  if (typeof fromAdapter === 'string') return fromAdapter;
  if (typeof meta?.code === 'string') return meta.code;
  return null;
}

// 是否「并发写冲突」：Prisma 码是 P2034 或 P2010，且原始码必须属于死锁/序列化失败。
// 两个码的取证要求不同，因为它们的**语义覆盖范围**不同：
// - P2034 专指写冲突，取不到原始码时按冲突处理是安全的；
// - P2010 是 raw 语句的通用失败码（语法错、类型错、结果集反序列化失败都走它），
//   取不到原始码时必须判 false。实测教训（2026-10-30）：`SELECT pg_advisory_xact_lock()`
//   返回 void 列，$queryRaw 反序列化失败抛 P2010 且 Code 为 N/A，被当成"写冲突"翻译成
//   「请稍后重试」，用户重试一百次也不会好——真 bug 被藏成了瞬时冲突。
export function isConcurrencyConflict(e: unknown): boolean {
  const state = originalSqlState(e);
  const isPgConflict = state === PG_CONFLICT_CODES.DEADLOCK || state === PG_CONFLICT_CODES.SERIALIZATION_FAILURE;
  if (isPrismaKnownError(e, PRISMA_CODES.WRITE_CONFLICT)) {
    return state === null || isPgConflict;
  }
  if (isPrismaKnownError(e, PRISMA_CODES.RAW_QUERY)) {
    return isPgConflict;
  }
  return false;
}

// 是否「等锁超时」：PG 取消语句时抛 55P03（lock_not_available），Prisma 把它包成
// P2010（raw 语句；原始码在 meta 里）。识别它才能说清"是没抢到锁"而不是"事务过期"。
export function isLockTimeout(e: unknown): boolean {
  return originalSqlState(e) === PG_TRANSIENT_CODES.LOCK_NOT_AVAILABLE;
}

// 是否「排队等太久」：交互事务超时（P2028）或取连接超时（P2024）。两者都不是数据问题，
// 重试即可；但也不能被当成写冲突——写冲突指"两笔写撞在一起"，这里可能一笔写都没有。
// 与 isConcurrencyConflict 分开，是为了让文案能说清"稍后重试"而不是"这条数据被人改了"。
export function isTransientTimeout(e: unknown): boolean {
  return (
    isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT) ||
    isPrismaKnownError(e, PRISMA_CODES.POOL_TIMEOUT) ||
    isLockTimeout(e)
  );
}
