export interface SkippedItem {
  name: string;
  reason: string;
}

/**
 * 批量操作跳过项提示（按原因分组）。
 * 跳过项可能混有多种原因，不能只取 skipped[0].reason 拼到全部名称前，
 * 否则「被引用」的原因会被安到「不存在」的条目上（提示语义错误）。
 *
 * 分组数也要封顶：单位的「已被 N 个商品引用」把计数写进了 reason，一次批量删 200 行时
 * 不同计数会各成一类，不封顶就会拼出几十段的 toast；超出部分只报组数。
 */
export function formatBatchSkipped(skipped: SkippedItem[], maxPerGroup = 3, maxGroups = 3): string {
  const groups = new Map<string, string[]>();
  for (const item of skipped) {
    const names = groups.get(item.reason);
    if (names) names.push(item.name);
    else groups.set(item.reason, [item.name]);
  }
  const entries = [...groups.entries()];
  const shown = entries.slice(0, maxGroups).map(([reason, names]) => {
    const preview = names.slice(0, maxPerGroup).join('、');
    const more = names.length > maxPerGroup ? ` 等 ${names.length} 个` : '';
    return `${preview}${more}${reason}`;
  });
  const rest = entries.length - shown.length;
  return rest > 0 ? `${shown.join('；')}；另有 ${rest} 类原因` : shown.join('；');
}
