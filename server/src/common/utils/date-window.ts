// 列表日期窗机械组装（2026-10-24 list 查询模式收口；此前 5 处手写同构代码）。
// 两个函数对应两种列形态，选错即"今日变昨日/错 8 小时"（坑 ⑪/72）——刻意不做
// 参数化合一：形态选择必须是调用点的显式决策，合一会让它变隐式。
import { addDays, beijingDayStart, parseDate } from './date.js';

// @db.Date 纯日期列的闭区间窗（YYYY-MM-DD，gte/lte 同为 UTC 零点 Date，无时分秒边界问题）。
// 两侧均可选；两侧全空返回 undefined（调用点 ...(w ? { xxDate: w } : {}) 直接展开）。
export function dateColumnWindow(
  dateFrom?: string,
  dateTo?: string,
): { gte?: Date; lte?: Date } | undefined {
  const range: { gte?: Date; lte?: Date } = {};
  if (dateFrom) range.gte = parseDate(dateFrom);
  if (dateTo) range.lte = parseDate(dateTo);
  return Object.keys(range).length > 0 ? range : undefined;
}

// timestamptz 时刻列的日历日窗：东八区日历日 → beijingDayStart 折算瞬间；
// dateTo 含全天（上界 = 次日零点严格小于）。全空返回 undefined。
export function instantDayWindow(
  dateFrom?: string,
  dateTo?: string,
): { gte?: Date; lt?: Date } | undefined {
  const range: { gte?: Date; lt?: Date } = {};
  if (dateFrom) range.gte = beijingDayStart(dateFrom);
  if (dateTo) range.lt = addDays(beijingDayStart(dateTo), 1);
  return Object.keys(range).length > 0 ? range : undefined;
}
