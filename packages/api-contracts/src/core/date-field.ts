import { z } from 'zod';

// ---------------------------------------------------------------------------
// 日期字段校验器（2026-10-27 从 core/endpoint.ts 拆出）：与 text-field.ts、money.ts
// 同属「字段级校验器」一族——入参契约里作为**字段值**使用（saleDate: dateString），
// 与端点定义（Endpoint/defineEndpoint）没有关系。此前三者混在 endpoint.ts 里，
// 纯粹因为最早只有那个文件。新校验器（月份串、日期时间串等）一律加在这里。
// ---------------------------------------------------------------------------

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

// 日历日入参（两条约束缺一不可）：
// ① 字形——必须是 YYYY-MM-DD 零填充形态；
// ② 日历存在性——2 月 31 日、非闰年 2 月 29 日、4 月 31 日这类「字形合法但日期不存在」的串
//    必须在此拒绝。放过去会在两侧各自出事：服务端 new Date('2026-02-31') 宽松进位成 3 月 3 日
//    （静默改日，财务数据看着正常却是错的）；raw SQL 侧 PG 直接抛 22008 → 500。
// 实现用 UTC 构造回读比对（不是本地时区，进程 TZ 免疫——坑 72）。
// 字形不对直接放行：zod v4 链式 check **不短路**，本条 .refine 在前一个 .regex 失败后
// 仍会被调用，'abc'.split('-') 得到 [NaN, undefined, undefined] → 回读比对全 false →
// 同一字段再多报一条「日期不存在」。既然字形已经报错，日历存在性就不该再开口（缺陷
// 2026-10-27 实测：'abc' 曾同时吐「格式须为 YYYY-MM-DD」与「日期不存在」两条自相矛盾的提示）。
// 已知限制（不修）：Date.UTC 对 0–99 年自动 +1900，所以 0099-01-01 这类会被判「不存在」。
// 业务不会出现公元 99 年的单据，为此加一条分支反而多一条没人测的路径。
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

// 日期窗口顺序校验（2026-10-26）：from ≤ to 交叉校验——此前 8 处窗口（销售/退货/
// 进货/收款/盘点/流水/报表/日志）都无先后校验，反区间静默空结果。YYYY-MM-DD
// 零填充形态下字符串字典序 = 时间序，纯比较无抛错路径（坑 104 免疫）；任一端
// 缺省（非字符串）跳过——窗口本可选。字段名两态（dateFrom/dateTo 与
// startDate/endDate）由调用处指定，错误挂到 to 端（与商品库存下限 refine 同构）。
//
// 两个易踩点：
// ① fromKey/toKey 用 keyof S['shape'] 而非 string——拼错的键运行期取到 undefined，
//    会被下面的「非字符串跳过」当成"窗口可选"静默放行，反区间照样通过（校验静默
//    关闭是最难发现的一类失效）。收成 keyof 后拼错变成编译错误。
// ② 返回类型写 S（照抄 zod 的 `refine(...): this`），但运行期拿到的是**带 check 的
//    对象**：.extend(加新键)/.safeExtend/.required/.catchall/.strict 正常且 check 存活；
//    .omit/.pick/.partial/.merge 与「覆盖已有键的 .extend」在**运行期**抛
//    "cannot be used on object schemas containing refinements"（类型层拦不住，坑 ⑧）。
//    需要覆盖键时用 .safeExtend()。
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
      // 字形不合法时不做顺序判断：调用方 schema 自己会报"格式"错，这里再拿两个
      // 乱串比字典序只会误导——'zzz' > '2026-01-01' 成立，会把"开始日期不能晚于
      // 结束日期"挂到**没填错的 to 字段**上，前端按 details[].field 标红就标错框。
      if (!DAY_SHAPE.test(from) || !DAY_SHAPE.test(to)) return true;
      return from <= to;
    },
    { message, path: [toKey] },
  );
}
