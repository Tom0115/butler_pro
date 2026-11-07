
import { addDays, beijingDayStart, parseDate } from './date.js';


export function dateColumnWindow(
  dateFrom?: string,
  dateTo?: string,
): { gte?: Date; lte?: Date } | undefined {
  const range: { gte?: Date; lte?: Date } = {};
  if (dateFrom) range.gte = parseDate(dateFrom);
  if (dateTo) range.lte = parseDate(dateTo);
  return Object.keys(range).length > 0 ? range : undefined;
}


export function instantDayWindow(
  dateFrom?: string,
  dateTo?: string,
): { gte?: Date; lt?: Date } | undefined {
  const range: { gte?: Date; lt?: Date } = {};
  if (dateFrom) range.gte = beijingDayStart(dateFrom);
  if (dateTo) range.lt = addDays(beijingDayStart(dateTo), 1);
  return Object.keys(range).length > 0 ? range : undefined;
}
