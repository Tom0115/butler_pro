import { Prisma } from '../../generated/prisma-client/client.js';

// Prisma 错误码词汇（叶子文件，无内部依赖）：词汇归这里，翻译归 guard-db，全局过滤器做第二道防线

// Prisma 已知错误码（wire 值锁定；测试用字面量锚定真实值，见 prisma-codes.test.ts）
export const PRISMA_CODES = {
  UNIQUE: 'P2002',
  NOT_FOUND: 'P2025',
  FK: 'P2003',
  // 写冲突 P2034（ORM 撞死锁/序列化失败，原始码 40P01/40001）；实测两连接反向更新同批库存行，PG 1016ms 后杀掉一个
  WRITE_CONFLICT: 'P2034',
  // raw SQL（$queryRaw/$executeRaw）撞同类冲突抛的是 P2010 而非 P2034，两个都得认
  RAW_QUERY: 'P2010',
  // P2028 交互事务超时（排队等锁也算进去）、P2024 取连接超时：都是“等太久重试即可”，但不算写冲突
  TX_TIMEOUT: 'P2028',
  POOL_TIMEOUT: 'P2024',
} as const;

// PG 侧原始码（识别「是不是并发冲突」而非「是不是别的原因导致的 P2010」）
export const PG_CONFLICT_CODES = {
  DEADLOCK: '40P01',
  SERIALIZATION_FAILURE: '40001',
} as const;

// PG 唯一约束冲突：raw SQL（$executeRaw/$queryRaw）撞唯一索引抛 P2010 + 23505，不会给 P2002。
// 不单独识别就会落成 500「系统繁忙」，把「合并/重算后同名」翻译成故障（坑 163 同族）
export const PG_UNIQUE_VIOLATION = '23505';

export function isUniqueViolation(e: unknown): boolean {
  if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) return true;
  return (
    isPrismaKnownError(e, PRISMA_CODES.RAW_QUERY) &&
    originalSqlState(e) === PG_UNIQUE_VIOLATION
  );
}

// PG 侧原始码（其它瞬时故障）
export const PG_TRANSIENT_CODES = {
  // 锁等待超时 55P03：与 P2028 必须分开——55P03 是“这把锁没等到”，P2028 是“事务活得太久”
  LOCK_NOT_AVAILABLE: '55P03',
  // 语句被取消 57014：statement_timeout 到点由 PG 自己杀掉语句（2026-11-03 起请求预算会下推 statement_timeout，
  // 见 common/db/statement-budget.ts）。不认这个码，超时会被翻成 500「系统繁忙」，把可重试错误变成误报
  STATEMENT_CANCELED: '57014',
} as const;

// 类型化识别 Prisma 已知错误码（guardDb 内部与 catch 分支共用，取代鸭子类型判断）
export function isPrismaKnownError(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

// 取驱动层原始 SQLSTATE：Prisma 7 在 meta.driverAdapterError.cause、老路径在 meta.code，全试一遍，取不到返回 null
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

// 是否并发写冲突：P2034 取不到原始码也判 true；P2010 是 raw 通用失败码，取不到原始码必须判 false（否则真 bug 被翻译成请稍后重试）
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

// 是否等锁超时：PG 取消语句抛 55P03，Prisma 包成 P2010（原始码在 meta 里）
export function isLockTimeout(e: unknown): boolean {
  return originalSqlState(e) === PG_TRANSIENT_CODES.LOCK_NOT_AVAILABLE;
}

// 是否语句被 PG 取消（57014）：请求预算下推 statement_timeout 后，这条是「本该更早放弃的查询被及时刹车」，
// 属于可重试的时间类失败，不能落 500（2026-11-03）
export function isStatementTimeout(e: unknown): boolean {
  if (originalSqlState(e) === PG_TRANSIENT_CODES.STATEMENT_CANCELED) return true;
  // 驱动在某些路径上不把 SQLSTATE 带进 meta（P2010/未知错误），退化成按文案识别（pg 原文：canceling statement due to statement timeout）
  const message = e instanceof Error ? e.message : '';
  return /canceling statement due to statement timeout/i.test(message);
}

// 是否「等连接等超了」：pg.Pool 的 connectionTimeoutMillis 到点会抛
// `timeout exceeded when trying to connect`（不是 Prisma 已知码，必须按文案认）；P2024 是 Prisma 侧同一件事。
// 与普通 P2028 区分开：这类失败业务一行都没跑，重试是安全的，文案要劝「稍等再试」而不是「操作繁忙」
export function isPoolConnectTimeout(e: unknown): boolean {
  if (isPrismaKnownError(e, PRISMA_CODES.POOL_TIMEOUT)) return true;
  const message = e instanceof Error ? e.message : '';
  return /timeout exceeded when trying to connect/i.test(message);
}

// 是否排队等太久：P2028 事务超时 / P2024 取连接超时，重试即可；与写冲突分开，文案才能说清“稍后重试”
export function isTransientTimeout(e: unknown): boolean {
  return (
    isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT) ||
    isPrismaKnownError(e, PRISMA_CODES.POOL_TIMEOUT) ||
    isLockTimeout(e)
  );
}
