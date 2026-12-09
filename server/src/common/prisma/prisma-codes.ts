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

export const PG_SQLSTATE = {
  UNIQUE_VIOLATION: '23505',
  DEADLOCK: '40P01',
  SERIALIZATION_FAILURE: '40001',
  LOCK_NOT_AVAILABLE: '55P03',
  STATEMENT_CANCELED: '57014',
} as const;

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
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  return e.meta as Record<string, unknown> | undefined;
}

function originalSqlState(e: unknown): string | null {
  const meta = errorMeta(e);
  const adapter = meta?.driverAdapterError as
    | { cause?: { originalCode?: unknown } }
    | undefined;
  const fromAdapter = adapter?.cause?.originalCode;
  if (typeof fromAdapter === 'string') return fromAdapter;
  if (typeof meta?.code === 'string') return meta.code;
  return null;
}

function constraintIndex(e: unknown): string | null {
  const adapter = errorMeta(e)?.driverAdapterError as
    | { cause?: { constraint?: { index?: unknown } } }
    | undefined;
  const index = adapter?.cause?.constraint?.index;
  return typeof index === 'string' ? index : null;
}

export function isPrismaKnownError(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

export function isUniqueViolation(e: unknown): boolean {
  if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) return true;
  return (
    isPrismaKnownError(e, PRISMA_CODES.RAW_QUERY) &&
    originalSqlState(e) === PG_SQLSTATE.UNIQUE_VIOLATION
  );
}

export function isConcurrencyConflict(e: unknown): boolean {
  const state = originalSqlState(e);
  const isPgConflict =
    state === PG_SQLSTATE.DEADLOCK || state === PG_SQLSTATE.SERIALIZATION_FAILURE;
  if (isPrismaKnownError(e, PRISMA_CODES.WRITE_CONFLICT)) {
    return state === null || isPgConflict;
  }
  if (isPrismaKnownError(e, PRISMA_CODES.RAW_QUERY)) {
    return isPgConflict;
  }
  return false;
}

export function isLockTimeout(e: unknown): boolean {
  return originalSqlState(e) === PG_SQLSTATE.LOCK_NOT_AVAILABLE;
}

export function isStatementTimeout(e: unknown): boolean {
  if (originalSqlState(e) === PG_SQLSTATE.STATEMENT_CANCELED) return true;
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
