import { z } from 'zod';

// ---------------------------------------------------------------------------
// 公共分页 schema（page/pageSize → { list, total }）——放独立文件避免与 index 循环依赖
// ---------------------------------------------------------------------------

// 契约 pageSize 上限/默认值——跨端唯一来源。前端「导出全量」按 PAGE_SIZE_MAX 逐页拉取，
// 禁止在前端另写 100（AGENTS 铁律 4：跨端常量唯一来源 = api-contracts）。
export const PAGE_SIZE_MAX = 100;
export const PAGE_SIZE_DEFAULT = 20;

// 分页入参：文案写全（2026-10-26）——zod 裸 min/max 会吐英文原文，而它经
// ZodValidationPipe / 前端 defineApi 原样进用户可见提示。
// coerce.number 的**类型层**文案也要写：'x' 这类输入先被 coerce 成 NaN，
// 撞的是"不是数字"而不是 int/min，只写 .int() 的文案拦不住它
export const PageQuerySchema = z.object({
  page: z.coerce
    .number({ message: '页码须为数字' })
    .int('页码须为整数')
    .min(1, '页码最小为 1')
    .default(1),
  pageSize: z.coerce
    .number({ message: '每页条数须为数字' })
    .int('每页条数须为整数')
    .min(1, '每页至少 1 条')
    .max(PAGE_SIZE_MAX, `每页最多 ${PAGE_SIZE_MAX} 条`)
    .default(PAGE_SIZE_DEFAULT),
});

export type PageQuery = z.infer<typeof PageQuerySchema>;

export function PageResultSchema<T extends z.ZodType>(item: T) {
  return z.object({ list: z.array(item), total: z.number() });
}

export interface Endpoint<
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType | undefined = undefined,
> {
  method: 'GET' | 'POST';
  path: string;
  bodySchema?: B;
  responseSchema?: R;
}

export function defineEndpoint<
  const M extends 'GET' | 'POST',
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType | undefined = undefined,
>(method: M, path: string, cfg: { body?: B; response?: R }): Endpoint<B, R> {
  return { method, path, bodySchema: cfg.body, responseSchema: cfg.response };
}

// 从 Endpoint 推导入参/出参（bodySchema/responseSchema 为可选属性，需先 Exclude undefined）。
// 入参用 z.input（调用方给的是 parse 前的对象——带 .default() 的字段在 output 类型里
// 是必填，在 input 里才可选；2026-10-26 修正：此前推 output，e2e 契约化 typecheck
// 上线时被字段必填性假阳性暴露）。出参仍是 output（parse 后消费方拿到的是归一态）。
export type InferBody<E> = E extends { bodySchema?: infer B }
  ? Exclude<B, undefined> extends z.ZodType<unknown, infer I>
    ? I
    : undefined
  : undefined;

export type InferResponse<E> = E extends { responseSchema?: infer R }
  ? Exclude<R, undefined> extends z.ZodType<infer T>
    ? T
    : unknown
  : unknown;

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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD')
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
const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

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
