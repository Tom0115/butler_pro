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

// 时间输出统一格式（api.md：API 时间字段由后端输出格式化字符串，前端纯展示）。
// **精度契约 = 秒**（`YYYY-MM-DD HH:mm:ss`），毫秒在渲染层被截掉——这是展示约定，不是缺陷。
// 因此它**只能用于展示**：不得拿它的输出做任何比较/相等判断/并发令牌。曾经踩过的坑是把它
// 的输出当乐观锁令牌，同秒两次编辑互相看不见（坑 74）；并发令牌一律用整型 `version` 列。
export function formatDateTime(date: Date): string {
  const { ymd, hms } = cstParts(date);
  return `${ymd} ${hms}`;
}

export function formatDate(date: Date): string {
  return cstParts(date).ymd;
}

// date-only 输入转 Date（@db.Date 列口径：该日历日 UTC 零点瞬间，与 date 列
// 比较零点对零点不错位；东八区零点瞬间反而会错位一天，坑 ⑪）。
// 严格模式：非法日抛错，不做宽松进位——new Date('2026-02-31') 被 V8 改写成 3 月 3 日，
// 静默改日（契约层 dateString 已拦，此守卫覆盖绕过契约的调用路径与未来新入口）。
export function parseDate(s: string): Date {
  const d = new Date(s);
  assertCalendarDay(d, s);
  return d;
}

// 业务日期（'YYYY-MM-DD'，东八区日历日）→ 当日零点瞬间。与时刻列（timestamptz）
// 窗口比较的唯一正确入参形态（ORM 直传瞬间；raw SQL 以 ISO 带 Z 串 + ::timestamptz
// 收口，禁 ::timestamp——裸 timestamp 字面量按会话时区解释，坑 73）；与 @db.Date
// 列比较请用 parseDate。同样严格拒绝不存在的日历日：'2026-02-31T00:00:00+08:00'
// 在 V8 里进位成 3 月 3 日，窗口整体漂移一天而报表"看起来有数"。
export function beijingDayStart(s: string): Date {
  const d = new Date(`${s}T00:00:00+08:00`);
  assertCalendarDay(d, s);
  return d;
}

// 日历日守卫：把入参串按 UTC 三元组与解析结果回读比对（**不用**本地时区 getter，进程 TZ 免疫）。
// 非法/越界日期一律抛错，绝不静默进位——错误的「日」在财务数据里看起来完全正常。
// 只对 'YYYY-MM-DD' 形态做日历断言（其他形态交给调用方的契约层；此处仅保证不返回 Invalid Date）。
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

// 日期加减天数（毫秒算术，进程 TZ 免疫）
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}
