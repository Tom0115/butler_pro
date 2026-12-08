import { DAY_SHAPE, isRealCalendarDay } from '@butler/api-contracts';
import type { PrismaClient } from '../../generated/prisma-client/client.js';
import { guardDb } from '../../common/prisma/translate-db-error.js';
import { formatDate } from '../../common/utils/date.js';

export const SALE_ORDER_NO_SCOPES = {
  order: 'XS',
  return: 'TH',
} as const;

export type SaleOrderNoKind = keyof typeof SALE_ORDER_NO_SCOPES;
export type SaleOrderNoScope = (typeof SALE_ORDER_NO_SCOPES)[SaleOrderNoKind];

export const ORDER_NO_SEQ_MIN = 1;
export const ORDER_NO_SEQ_MAX = 2_147_483_647;
export const ORDER_NO_SEQ_PAD_WIDTH = 4;

const ORDER_NO_SEPARATOR = '-';
const VALID_SCOPES: ReadonlySet<string> = new Set(Object.values(SALE_ORDER_NO_SCOPES));

export type OrderNoRootDb = Pick<PrismaClient, '$queryRaw' | '$connect'>;

export type NextSaleOrderNoOptions = {
  now?: Date;
};

function assertValidDay(day: string): void {
  if (!DAY_SHAPE.test(day) || !isRealCalendarDay(day)) {
    throw new Error(`取号日期非法（day=${String(day)}）`);
  }
}

function assertValidSeq(seq: unknown, context: string): asserts seq is number {
  if (
    typeof seq !== 'number' ||
    !Number.isSafeInteger(seq) ||
    seq < ORDER_NO_SEQ_MIN ||
    seq > ORDER_NO_SEQ_MAX
  ) {
    throw new Error(`单号序号非法（${context} seq=${String(seq)}）`);
  }
}

export function resolveOrderNoScope(kind: SaleOrderNoKind): SaleOrderNoScope {
  if (!Object.prototype.hasOwnProperty.call(SALE_ORDER_NO_SCOPES, kind)) {
    throw new Error(`未知单据取号类型（kind=${String(kind)}）`);
  }
  return SALE_ORDER_NO_SCOPES[kind];
}

export function resolveOrderNoDay(now: Date = new Date()): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('取号时间无效');
  }
  const day = formatDate(now);
  assertValidDay(day);
  return day;
}

export function decodeOrderNoSeq(
  rows: readonly unknown[],
  scope: SaleOrderNoScope,
  day: string,
): number {
  if (rows.length !== 1) {
    throw new Error(`单号计数器返回行数异常（scope=${scope} day=${day} count=${rows.length}）`);
  }
  const first = rows[0];
  const seq = first != null && typeof first === 'object' ? (first as { seq?: unknown }).seq : undefined;
  assertValidSeq(seq, `scope=${scope} day=${day}`);
  return seq;
}

export function formatSaleOrderNo(scope: SaleOrderNoScope, day: string, seq: number): string {
  if (!VALID_SCOPES.has(scope)) {
    throw new Error(`未知单号前缀（scope=${String(scope)}）`);
  }
  assertValidDay(day);
  assertValidSeq(seq, `scope=${scope} day=${day}`);
  const compactDay = day.replace(/-/g, '');
  const paddedSeq = String(seq).padStart(ORDER_NO_SEQ_PAD_WIDTH, '0');
  return `${scope}${compactDay}${ORDER_NO_SEPARATOR}${paddedSeq}`;
}

export async function nextSaleOrderNo(
  db: OrderNoRootDb,
  kind: SaleOrderNoKind,
  options?: NextSaleOrderNoOptions,
): Promise<string> {
  const scope = resolveOrderNoScope(kind);
  const day = resolveOrderNoDay(options?.now);
  const rows = await guardDb(
    () =>
      db.$queryRaw<Array<{ seq: unknown }>>`
        INSERT INTO order_no_counters (scope, day, seq)
        VALUES (${scope}, ${day}::date, 1)
        ON CONFLICT (scope, day)
        DO UPDATE SET seq = order_no_counters.seq + 1
        RETURNING seq
      `,
    { context: 'nextSaleOrderNo' },
  );
  const seq = decodeOrderNoSeq(rows, scope, day);
  return formatSaleOrderNo(scope, day, seq);
}
