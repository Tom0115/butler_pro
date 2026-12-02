import { DAY_SHAPE, ERR, isRealCalendarDay } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function assertDateString(s: string): void {
  if (!DAY_SHAPE.test(s)) {
    throw new BizException(ERR.VALIDATION.FAILED, '日期格式须为 YYYY-MM-DD');
  }
  if (!isRealCalendarDay(s)) {
    throw new BizException(ERR.VALIDATION.FAILED, '日期不存在');
  }
}

export function parseDate(s: string): Date {
  assertDateString(s);
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function beijingDayStart(s: string): Date {
  assertDateString(s);
  return new Date(`${s}T00:00:00+08:00`);
}

export function beijingNextDayStart(s: string): Date {
  const d = beijingDayStart(s);
  return new Date(d.getTime() + MS_PER_DAY);
}

export function formatDateTime(date: Date): string {
  const t = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())} ${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}:${pad2(t.getUTCSeconds())}`;
}

export function formatDate(date: Date = new Date()): string {
  const t = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}
