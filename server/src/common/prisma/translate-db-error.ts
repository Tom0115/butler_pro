import { ERR, type ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';
import {
  fkFieldName,
  isConcurrencyConflict,
  isLockTimeout,
  isPrismaKnownError,
  isUniqueViolation,
  PRISMA_CODES,
  uniqueTarget,
} from './prisma-codes.js';

export const CONCURRENCY_CONFLICT_RETRY = {
  code: ERR.SYSTEM.DATA_CONFLICT,
  message: '数据正被其他操作修改，请稍后重试',
} as const;

export interface DbErrorMapping {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

export interface TxErrorMap {
  unique?: DbErrorMapping;
  uniqueByField?: (target: string) => DbErrorMapping | undefined;
  notFound?: DbErrorMapping;
  fk?: DbErrorMapping;
  fkByField?: (fieldName: string) => DbErrorMapping | undefined;
}

type DbErrorKind =
  | { kind: 'unique'; target: string }
  | { kind: 'notFound' }
  | { kind: 'fk'; field: string }
  | { kind: 'writeConflict' }
  | { kind: 'lockTimeout' }
  | { kind: 'txTimeout' }
  | { kind: 'poolTimeout' }
  | { kind: 'unknown' };

const WAIT_TIMEOUT_RESPONSES: Record<
  'lockTimeout' | 'txTimeout' | 'poolTimeout',
  { reason: string; mapping: DbErrorMapping }
> = {
  lockTimeout: {
    reason: '等锁超时（lock_timeout）',
    mapping: { code: ERR.SYSTEM.DATA_CONFLICT, message: '该数据正被其他操作占用，请稍后重试' },
  },
  txTimeout: {
    reason: '事务超时（timeout 含排队等锁时间）',
    mapping: { code: ERR.SYSTEM.DATA_CONFLICT, message: '操作等待超时，请稍后重试' },
  },
  poolTimeout: {
    reason: '连接池取连接超时',
    mapping: {
      code: ERR.SYSTEM.UNAVAILABLE,
      message: '系统繁忙（数据库连接排队），请稍后重试',
      details: { retryAfterMs: 5_000 },
    },
  },
};

export function translateDbError(e: unknown, on: TxErrorMap, context?: string, origin = 'db'): unknown {
  const kind = classifyDbError(e);
  const tag = `[${origin}${context ? `:${context}` : ''}] `;
  switch (kind.kind) {
    case 'unique': {
      if (!on.unique && !on.uniqueByField) return e;
      logDbWarn(tag, `唯一性冲突(${kind.target || '未知约束'})`, e);
      const mapped = on.uniqueByField?.(kind.target) ?? on.unique;
      return mapped ? toBizException(mapped) : e;
    }
    case 'notFound': {
      if (!on.notFound) return e;
      logDbWarn(tag, '记录不存在', e);
      return toBizException(on.notFound);
    }
    case 'fk': {
      if (!on.fk && !on.fkByField) return e;
      logDbWarn(tag, `外键约束(${kind.field || '未知列'})`, e);
      const mapped = on.fkByField?.(kind.field) ?? on.fk;
      return mapped ? toBizException(mapped) : e;
    }
    case 'writeConflict': {
      logDbWarn(tag, '并发写冲突', e);
      return toBizException(CONCURRENCY_CONFLICT_RETRY);
    }
    case 'lockTimeout':
    case 'txTimeout':
    case 'poolTimeout': {
      const res = WAIT_TIMEOUT_RESPONSES[kind.kind];
      logDbWarn(tag, res.reason, e);
      return toBizException(res.mapping);
    }
    default:
      return e;
  }
}

export async function guardDb<T>(op: () => Promise<T>, on: TxErrorMap & { context?: string }): Promise<T> {
  try {
    return await op();
  } catch (e) {
    throw translateDbError(e, on, on.context, 'guard');
  }
}

function classifyDbError(e: unknown): DbErrorKind {
  if (isUniqueViolation(e)) return { kind: 'unique', target: uniqueTarget(e) };
  if (isPrismaKnownError(e, PRISMA_CODES.NOT_FOUND)) return { kind: 'notFound' };
  if (isPrismaKnownError(e, PRISMA_CODES.FK)) return { kind: 'fk', field: fkFieldName(e) };
  if (isConcurrencyConflict(e)) return { kind: 'writeConflict' };
  if (isLockTimeout(e)) return { kind: 'lockTimeout' };
  if (isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT)) return { kind: 'txTimeout' };
  if (isPrismaKnownError(e, PRISMA_CODES.POOL_TIMEOUT)) return { kind: 'poolTimeout' };
  return { kind: 'unknown' };
}

function toBizException(mapping: DbErrorMapping): BizException {
  return new BizException(mapping.code, mapping.message, mapping.details);
}

function logDbWarn(tag: string, reason: string, e: unknown): void {
  logger.warn(`${tag}${reason}: ${errorMessage(e)}`);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
