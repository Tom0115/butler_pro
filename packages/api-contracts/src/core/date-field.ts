import { z } from 'zod';

export const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

export const DATE_SHAPE_MESSAGE = '日期格式须为 YYYY-MM-DD';
export const DATE_NOT_REAL_MESSAGE = '日期不存在';

function isRealCalendarDay(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

export function calendarDayIssue(s: string): string | null {
  if (!DAY_SHAPE.test(s)) {
    return DATE_SHAPE_MESSAGE;
  }
  if (!isRealCalendarDay(s)) {
    return DATE_NOT_REAL_MESSAGE;
  }
  return null;
}

export function isValidCalendarDay(s: string): boolean {
  return calendarDayIssue(s) === null;
}

export const dateStringSchema = z.string().check((ctx) => {
  const issue = calendarDayIssue(ctx.value);
  if (issue) {
    ctx.issues.push({ code: 'custom', input: ctx.value, message: issue });
  }
});

export function optionalDateField() {
  return dateStringSchema.optional();
}

export function refineDateWindow<S extends z.ZodObject<z.ZodRawShape>>(
  schema: S,
  fromKey: keyof S['shape'] & string,
  toKey: keyof S['shape'] & string,
): S {
  return schema.refine(
    (v: Record<string, unknown>) => {
      const from = v[fromKey];
      const to = v[toKey];
      if (typeof from !== 'string' || typeof to !== 'string') return true;
      if (!DAY_SHAPE.test(from) || !DAY_SHAPE.test(to)) return true;
      return from <= to;
    },
    { message: '开始日期不能晚于结束日期', path: [toKey] },
  );
}
