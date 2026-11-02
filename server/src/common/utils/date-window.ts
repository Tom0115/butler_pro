// 列表日期窗机械组装：两个函数对应两种列形态，选错即“今日变昨日/错 8 小时”（坑 72）；故意不合并，形态选择必须是调用点的显式决策
import { addDays, beijingDayStart, parseDate } from './date.js';

// @db.Date 纯日期列闭区间窗（YYYY-MM-DD，两侧 UTC 零点，无时分秒边界）；两侧全空返回 undefined
export function dateColumnWindow(
  dateFrom?: string,
  dateTo?: string,
): { gte?: Date; lte?: Date } | undefined {
  const range: { gte?: Date; lte?: Date } = {};
  if (dateFrom) range.gte = parseDate(dateFrom);
  if (dateTo) range.lte = parseDate(dateTo);
  return Object.keys(range).length > 0 ? range : undefined;
}

// timestamptz 时刻列日历日窗：东八区日 → beijingDayStart 瞬间，dateTo 含全天（上界次日零点严格小于）
export function instantDayWindow(
  dateFrom?: string,
  dateTo?: string,
): { gte?: Date; lt?: Date } | undefined {
  const range: { gte?: Date; lt?: Date } = {};
  if (dateFrom) range.gte = beijingDayStart(dateFrom);
  if (dateTo) range.lt = addDays(beijingDayStart(dateTo), 1);
  return Object.keys(range).length > 0 ? range : undefined;
}
