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
} as const;

// PG 侧原始码（识别「是不是并发冲突」而非「是不是别的原因导致的 P2010」）
export const PG_CONFLICT_CODES = {
  DEADLOCK: '40P01',
  SERIALIZATION_FAILURE: '40001',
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

// 是否「并发写冲突」：Prisma 码是 P2034/P2010 且（若能取到原始码）原始码属于
// 死锁/序列化失败。取不到原始码时按「是写冲突」处理——P2034 本就专指写冲突，
// P2010 里非冲突原因（如 SQL 语法错）本来就该冒到 500，交给它自己冒。
export function isConcurrencyConflict(e: unknown): boolean {
  const isConflictCode =
    isPrismaKnownError(e, PRISMA_CODES.WRITE_CONFLICT) || isPrismaKnownError(e, PRISMA_CODES.RAW_QUERY);
  if (!isConflictCode) return false;
  const state = originalSqlState(e);
  if (state === null) return true;
  return state === PG_CONFLICT_CODES.DEADLOCK || state === PG_CONFLICT_CODES.SERIALIZATION_FAILURE;
}
