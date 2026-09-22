/** 时间输出统一格式（api.md：API 时间字段由后端输出格式化字符串，前端纯展示） */
export function formatDateTime(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
  );
}

export function formatDate(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** date-only 输入转 Date（@db.Date 列；formatDate 输出侧同口径） */
export function parseDate(s: string): Date {
  return new Date(s);
}

/** 日期加减天数（本地日历日口径，报表时间窗口用） */
export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}
