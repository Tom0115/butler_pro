import { ERR, type ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';
import { isConcurrencyConflict, isLockTimeout, isPoolAcquireTimeout, isPrismaKnownError, isWaitTimeout, isUniqueViolation, PRISMA_CODES } from './prisma-codes.js';

export const CONCURRENCY_CONFLICT_RETRY = {
  code: ERR.SYSTEM.DATA_CONFLICT,
  message: '数据正被其他操作修改，请稍后重试',
};

export interface TxErrorMap {
  unique?: { code: ErrorCode; message: string; details?: unknown };
  uniqueByField?: (target: string) => { code: ErrorCode; message: string; details?: unknown } | undefined;
  notFound?: { code: ErrorCode; message: string };
  fk?: { code: ErrorCode; message: string };
  fkByField?: (fieldName: string) => { code: ErrorCode; message: string } | undefined;
}

export function translateDbError(e: unknown, on: TxErrorMap, context?: string): unknown {
  const tag = context ? `[guardDb:${context}] ` : '[guardDb] ';
  if ((on.unique || on.uniqueByField) && isUniqueViolation(e)) {
    const target = uniqueTarget(e);
    logger.warn(`${tag}唯一性冲突(${target || '未知约束'}): ${e instanceof Error ? e.message : String(e)}`);
    const mapped = on.uniqueByField?.(target) ?? on.unique;
    return mapped ? new BizException(mapped.code, mapped.message, mapped.details) : e;
  }
  if (on.notFound && isPrismaKnownError(e, PRISMA_CODES.NOT_FOUND)) {
    logger.warn(`${tag}记录不存在: ${e instanceof Error ? e.message : String(e)}`);
    return new BizException(on.notFound.code, on.notFound.message);
  }
  if ((on.fk || on.fkByField) && isPrismaKnownError(e, PRISMA_CODES.FK)) {
    const field = fkFieldName(e);
    logger.warn(`${tag}外键约束(${field || '未知列'}): ${e instanceof Error ? e.message : String(e)}`);
    const mapped = on.fkByField?.(field) ?? on.fk;
    return mapped ? new BizException(mapped.code, mapped.message) : e;
  }
  if (isConcurrencyConflict(e)) {
    logger.warn(`${tag}并发写冲突: ${e instanceof Error ? e.message : String(e)}`);
    return new BizException(CONCURRENCY_CONFLICT_RETRY.code, CONCURRENCY_CONFLICT_RETRY.message);
  }
  if (isWaitTimeout(e)) {
    const label = isLockTimeout(e)
      ? '等锁超时（lock_timeout）'
      : isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT)
        ? '事务超时（timeout 含排队等锁时间）'
        : '连接池取连接超时';
    logger.warn(`${tag}${label}: ${e instanceof Error ? e.message : String(e)}`);
    if (isPoolAcquireTimeout(e)) {
      return new BizException(ERR.SYSTEM.UNAVAILABLE, '系统繁忙（数据库连接排队），请稍后重试', {
        retryAfterMs: 5_000,
      });
    }
    return new BizException(
      ERR.SYSTEM.DATA_CONFLICT,
      isLockTimeout(e) ? '该数据正被其他操作占用，请稍后重试' : '操作等待超时，请稍后重试',
    );
  }
  return e;
}

export async function guardDb<T>(op: () => Promise<T>, on: TxErrorMap & { context?: string }): Promise<T> {
  try {
    return await op();
  } catch (e) {
    throw translateDbError(e, on, on.context);
  }
}

function uniqueTarget(e: unknown): string {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  if (!meta) return '';
  const target = meta.target;
  if (Array.isArray(target)) return target.map((t) => String(t)).join(',');
  if (typeof target === 'string') return target;
  return constraintIndex(e) ?? '';
}

function fkFieldName(e: unknown): string {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  if (!meta) return '';
  if (typeof meta.field_name === 'string') return meta.field_name;
  return constraintIndex(e) ?? '';
}

function constraintIndex(e: unknown): string | null {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  const cause = (meta?.driverAdapterError as { cause?: { constraint?: { index?: unknown } } } | undefined)?.cause;
  const index = cause?.constraint?.index;
  return typeof index === 'string' ? index : null;
}
