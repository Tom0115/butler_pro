import { z } from 'zod';

// 日期字段校验器（与 text-field.ts、money-field.ts 同属「字段级校验器」一族）：入参契约里作为字段值使用（saleDate: dateString），与端点定义无关；新校验器（月份串、日期时间串等）一律加在这里。

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

// 日历日入参（两条约束缺一不可）：字形必须是 YYYY-MM-DD 零填充，且日历上真实存在——2 月 31 日、非闰年 2 月 29 日这类必须拒，放过去服务端 new Date('2026-02-31') 会宽松进位成 3 月 3 日（静默改日）、raw SQL 侧 PG 抛 22008 → 500；实现用 UTC 构造回读比对（进程 TZ 免疫）；字形不对直接放行（zod v4 链式 check 不短路，否则同一字段会多报一条「日期不存在」）；已知限制：Date.UTC 对 0–99 年自动 +1900，0099-01-01 会被判不存在，业务不会出现，不修。
function isRealCalendarDay(s: string): boolean {
  if (!DAY_SHAPE.test(s)) return true;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

export const dateString = z
  .string()
  .regex(DAY_SHAPE, '日期格式须为 YYYY-MM-DD')
  .refine(isRealCalendarDay, '日期不存在');

// 日期窗口顺序校验（from ≤ to）：此前 8 处窗口都无先后校验，反区间静默空结果；YYYY-MM-DD 零填充下字符串字典序 = 时间序，纯比较无抛错路径；任一端缺省跳过（窗口本可选）；字段名两态（dateFrom/dateTo 与 startDate/endDate）由调用处指定，错误挂到 to 端；两个易踩点——① fromKey/toKey 用 keyof S['shape'] 而非 string（拼错会运行期取到 undefined，被「非字符串跳过」当成窗口可选静默放行），② 返回类型写 S 但运行期是带 check 的对象：extend(加新键)/safeExtend/required/catchall/strict 正常，omit/pick/partial/merge 与覆盖已有键的 extend 会在运行期抛 cannot be used on object schemas containing refinements（需要覆盖键用 safeExtend）。
export function refineDateWindow<S extends z.ZodObject<z.ZodRawShape>>(
  schema: S,
  fromKey: keyof S['shape'] & string,
  toKey: keyof S['shape'] & string,
  message = '开始日期不能晚于结束日期',
): S {
  return schema.refine(
    (v: Record<string, unknown>) => {
      const from = v[fromKey];
      const to = v[toKey];
      if (typeof from !== 'string' || typeof to !== 'string') return true;
      // 字形不合法时不做顺序判断：调用方 schema 自己会报「格式」错，这里再拿两个乱串比字典序只会把「开始日期不能晚于结束日期」挂到没填错的 to 字段上，前端按 details[].field 标红就标错框。
      if (!DAY_SHAPE.test(from) || !DAY_SHAPE.test(to)) return true;
      return from <= to;
    },
    { message, path: [toKey] },
  );
}
