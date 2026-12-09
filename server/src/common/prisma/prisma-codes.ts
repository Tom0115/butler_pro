import { Prisma } from '../../generated/prisma-client/client.js';

export const PRISMA_CODES = {
  UNIQUE: 'P2002',
  NOT_FOUND: 'P2025',
  FK: 'P2003',
  WRITE_CONFLICT: 'P2034',
  RAW_QUERY: 'P2010',
  TX_TIMEOUT: 'P2028',
  POOL_TIMEOUT: 'P2024',
} as const;

export const PG_CONFLICT_CODES = {
  DEADLOCK: '40P01',
  SERIALIZATION_FAILURE: '40001',
} as const;

export const PG_UNIQUE_VIOLATION = '23505';

export function isUniqueViolation(e: unknown): boolean {
  if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) return true;
  return (
    isPrismaKnownError(e, PRISMA_CODES.RAW_QUERY) &&
    originalSqlState(e) === PG_UNIQUE_VIOLATION
  );
}

export const PG_TRANSIENT_CODES = {
  LOCK_NOT_AVAILABLE: '55P03',
  STATEMENT_CANCELED: '57014',
} as const;

export function isPrismaKnownError(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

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

export function uniqueTarget(e: unknown): string {
  const meta = errorMeta(e);
  if (!meta) return '';
  const target = meta.target;
  if (Array.isArray(target)) return target.map((t) => String(t)).join(',');
  if (typeof target === 'string') return target;
  return constraintIndex(e) ?? '';
}

export function fkFieldName(e: unknown): string {
  const meta = errorMeta(e);
  if (!meta) return '';
  if (typeof meta.field_name === 'string') return meta.field_name;
  return constraintIndex(e) ?? '';
}

function errorMeta(e: unknown): Record<string, unknown> | undefined {
  return (e as { meta?: Record<string, unknown> } | null | undefined)?.meta;
}

function constraintIndex(e: unknown): string | null {
  const adapter = errorMeta(e)?.driverAdapterError as
    | { cause?: { constraint?: { index?: unknown } } }
    | undefined;
  const index = adapter?.cause?.constraint?.index;
  return typeof index === 'string' ? index : null;
}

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

export function isLockTimeout(e: unknown): boolean {
  return originalSqlState(e) === PG_TRANSIENT_CODES.LOCK_NOT_AVAILABLE;
}

export function isStatementTimeout(e: unknown): boolean {
  if (originalSqlState(e) === PG_TRANSIENT_CODES.STATEMENT_CANCELED) return true;

  const message = e instanceof Error ? e.message : '';
  return /canceling statement due to statement timeout/i.test(message);
}

export function isPoolAcquireTimeout(e: unknown): boolean {
  if (isPrismaKnownError(e, PRISMA_CODES.POOL_TIMEOUT)) return true;
  const message = e instanceof Error ? e.message : '';
  return /timeout exceeded when trying to connect/i.test(message);
}

export function isWaitTimeout(e: unknown): boolean {
  return (
    isPrismaKnownError(e, PRISMA_CODES.TX_TIMEOUT) ||
    isPrismaKnownError(e, PRISMA_CODES.POOL_TIMEOUT) ||
    isLockTimeout(e)
  );
}
