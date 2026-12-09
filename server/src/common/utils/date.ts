import {
  DATE_NOT_REAL_MESSAGE,
  DATE_SHAPE_MESSAGE,
  DAY_SHAPE,
  ERR,
  isRealCalendarDay,
} from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

type BeijingParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function beijingParts(date: Date): BeijingParts {
  const t = new Date(date.getTime() + BEIJING_OFFSET_MS);
  return {
    year: t.getUTCFullYear(),
    month: t.getUTCMonth() + 1,
    day: t.getUTCDate(),
    hour: t.getUTCHours(),
    minute: t.getUTCMinutes(),
    second: t.getUTCSeconds(),
  };
}

function assertDateString(s: string): void {
  if (!DAY_SHAPE.test(s)) {
    throw new BizException(ERR.VALIDATION.FAILED, DATE_SHAPE_MESSAGE);
  }
  if (!isRealCalendarDay(s)) {
    throw new BizException(ERR.VALIDATION.FAILED, DATE_NOT_REAL_MESSAGE);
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
  return new Date(beijingDayStart(s).getTime() + MS_PER_DAY);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

export function formatDateTime(date: Date): string {
  const p = beijingParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

export function formatDate(date: Date = new Date()): string {
  const p = beijingParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}
