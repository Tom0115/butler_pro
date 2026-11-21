
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function beijingParts(date: Date) {
  const t = new Date(date.getTime() + BEIJING_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    ymd: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`,
    hms: `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`,
  };
}

export function formatDateTime(date: Date): string {
  const { ymd, hms } = beijingParts(date);
  return `${ymd} ${hms}`;
}

export function formatDate(date: Date): string {
  return beijingParts(date).ymd;
}

export function parseDate(s: string): Date {
  const d = new Date(s);
  assertCalendarDay(d, s);
  return d;
}

export function beijingDayStart(s: string): Date {
  const d = new Date(`${s}T00:00:00+08:00`);
  assertCalendarDay(d, s);
  return d;
}

function assertCalendarDay(d: Date, s: string): void {
  if (Number.isNaN(d.getTime())) {
    throw new Error(`非法日期：${s}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return;
  const [y, m, day] = s.split('-').map(Number);
  const expected = new Date(Date.UTC(y as number, (m as number) - 1, day as number));
  if (
    Number.isNaN(expected.getTime()) ||
    expected.getUTCFullYear() !== y ||
    expected.getUTCMonth() !== (m as number) - 1 ||
    expected.getUTCDate() !== day
  ) {
    throw new Error(`日期不存在：${s}`);
  }
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}
