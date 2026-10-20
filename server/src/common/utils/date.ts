// 时区总约定（api.md）：时刻列为 timestamptz（瞬间语义，类型强制，会话时区仅剩
// 显示观感，坑 72/73）；本文件是全链路仅有的时区边界——对外渲染固定按东八区、
// 业务日界显式折算，不读进程本地时区（容器默认 UTC 也必须正确，坑 72）。

// 东八区固定偏移：中国 1991 年后无夏令时，恒 +8，无需时区库
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;

// 瞬间 → 东八区墙钟字段（UTC getter + 固定偏移，等价 +08 时区字段，进程 TZ 免疫）
function cstParts(date: Date) {
  const t = new Date(date.getTime() + CST_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    ymd: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`,
    hms: `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`,
  };
}

// 时间输出统一格式（api.md：API 时间字段由后端输出格式化字符串，前端纯展示）
export function formatDateTime(date: Date): string {
  const { ymd, hms } = cstParts(date);
  return `${ymd} ${hms}`;
}

export function formatDate(date: Date): string {
  return cstParts(date).ymd;
}

// date-only 输入转 Date（@db.Date 列口径：该日历日 UTC 零点瞬间，与 date 列
// 比较零点对零点不错位；东八区零点瞬间反而会错位一天，坑 447）
export function parseDate(s: string): Date {
  return new Date(s);
}

// 业务日期（'YYYY-MM-DD'，东八区日历日）→ 当日零点瞬间。与时刻列（timestamptz）
// 窗口比较的唯一正确入参形态（ORM 直传瞬间；raw SQL 以 ISO 带 Z 串 + ::timestamptz
// 收口，禁 ::timestamp——裸 timestamp 字面量按会话时区解释，坑 73）；与 @db.Date
// 列比较请用 parseDate
export function beijingDayStart(s: string): Date {
  return new Date(`${s}T00:00:00+08:00`);
}

// 日期加减天数（毫秒算术，进程 TZ 免疫）
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}
