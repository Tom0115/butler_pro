import { z } from 'zod';

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

function isRealCalendarDay(s: string): boolean {
  if (!DAY_SHAPE.test(s)) return true;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

export const dateStringSchema = z
  .string()
  .regex(DAY_SHAPE, '日期格式须为 YYYY-MM-DD')
  .refine(isRealCalendarDay, '日期不存在');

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
