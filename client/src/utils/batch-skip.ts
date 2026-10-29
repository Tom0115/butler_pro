export interface SkippedItem {
  name: string;
  reason: string;
}

/**
 * 批量操作跳过项提示（按原因分组）。
 * 跳过项可能混有多种原因，不能只取 skipped[0].reason 拼到全部名称前，
 * 否则「被引用」的原因会被安到「不存在」的条目上（提示语义错误）。
 */
export function formatBatchSkipped(skipped: SkippedItem[], maxPerGroup = 3): string {
  const groups = new Map<string, string[]>();
  for (const item of skipped) {
    const names = groups.get(item.reason);
    if (names) names.push(item.name);
    else groups.set(item.reason, [item.name]);
  }
  return [...groups.entries()]
    .map(([reason, names]) => {
      const preview = names.slice(0, maxPerGroup).join('、');
      const more = names.length > maxPerGroup ? ` 等 ${names.length} 个` : '';
      return `${preview}${more}${reason}`;
    })
    .join('；');
}
