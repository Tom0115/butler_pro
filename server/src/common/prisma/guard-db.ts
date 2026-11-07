import type { ErrorCode } from '@butler/api-contracts';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger';
import { isConcurrencyConflict, isLockTimeout, isPoolConnectTimeout, isPrismaKnownError, isTransientTimeout, isUniqueViolation, PRISMA_CODES } from './prisma-codes.js';

export interface DbGuardMap {

  unique?: { code: ErrorCode; message: string; details?: unknown };



  uniqueByField?: (target: string) => { code: ErrorCode; message: string; details?: unknown } | undefined;

  notFound?: { code: ErrorCode; message: string };

  fk?: { code: ErrorCode; message: string };


  fkByField?: (fieldName: string) => { code: ErrorCode; message: string } | undefined;

  writeConflict?: { code: ErrorCode; message: string };

  context?: string;
}


export async function guardDb<T>(op: () => Promise<T>, on: DbGuardMap): Promise<T> {
  const tag = on.context ? `[guardDb:${on.context}] ` : '[guardDb] ';
  let result: T;
  try {
    result = await op();
  } catch (e) {


    if ((on.unique || on.uniqueByField) && isUniqueViolation(e)) {

      const target = uniqueTarget(e);
      logger.warn(`${tag}唯一性冲突(${target || '未知约束'}): ${e instanceof Error ? e.message : String(e)}`);
      const mapped = on.uniqueByField?.(target) ?? on.unique;
      if (mapped) throw new BizException(mapped.code, mapped.message, mapped.details);
      throw e;
    }
    if (on.notFound && isPrismaKnownError(e, PRISMA_CODES.NOT_FOUND)) {
      logger.warn(`${tag}记录不存在: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(on.notFound.code, on.notFound.message);
    }
    if ((on.fk || on.fkByField) && isPrismaKnownError(e, PRISMA_CODES.FK)) {
      const field = fkFieldName(e);
      logger.warn(`${tag}外键约束(${field || '未知列'}): ${e instanceof Error ? e.message : String(e)}`);
      const mapped = on.fkByField?.(field) ?? on.fk;
      if (mapped) throw new BizException(mapped.code, mapped.message);
      throw e;
    }

    if (isConcurrencyConflict(e)) {
      const mapping = on.writeConflict ?? {
        code: ERR.SYSTEM.DATA_CONFLICT,
        message: '数据正被其他操作修改，请稍后重试',
      };
      logger.warn(`${tag}并发写冲突: ${e instanceof Error ? e.message : String(e)}`);
      throw new BizException(mapping.code, mapping.message);
    }

    if (isTransientTimeout(e)) {
      const code = isLockTimeout(e)
        ? '等锁超时（lock_timeout）'
        : isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT)
          ? '事务超时（timeout 含排队等锁时间）'
          : '连接池取连接超时';
      logger.warn(`${tag}${code}: ${e instanceof Error ? e.message : String(e)}`);




      if (isPoolConnectTimeout(e)) {
        throw new BizException(ERR.SYSTEM.UNAVAILABLE, '系统繁忙（数据库连接排队），请稍后重试', {
          retryAfterMs: 5_000,
        });
      }
      throw new BizException(
        ERR.SYSTEM.DATA_CONFLICT,
        isLockTimeout(e) ? '该数据正被其他操作占用，请稍后重试' : '操作等待超时，请稍后重试',
      );
    }
    throw e;
  }
  return result;
}


function uniqueTarget(e: unknown): string {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  if (!meta) return '';
  const target = meta.target;
  if (Array.isArray(target)) return target.map((t) => String(t)).join(',');
  if (typeof target === 'string') return target;
  const cause = (meta.driverAdapterError as { cause?: { constraint?: { index?: unknown } } } | undefined)
    ?.cause;
  const index = cause?.constraint?.index;
  return typeof index === 'string' ? index : '';
}



function fkFieldName(e: unknown): string {
  const meta = (e as { meta?: Record<string, unknown> }).meta;
  if (!meta) return '';
  if (typeof meta.field_name === 'string') return meta.field_name;
  const cause = (meta.driverAdapterError as { cause?: { constraint?: { index?: unknown } } } | undefined)
    ?.cause;
  const index = cause?.constraint?.index;
  return typeof index === 'string' ? index : '';
}
