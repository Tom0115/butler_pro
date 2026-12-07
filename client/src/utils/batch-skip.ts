import { BATCH_SKIP_REASON } from '@butler/api-contracts';

export interface SkippedItem {
  name: string;
  reason: string;
  reasonCode?: string;
}

export interface BatchStatusSummary {
  updated: number;
  missing: number;
  already: number;
}

/**
 * 批量启停结果拆成三桶：真改了几行、行已被删（必须提示刷新）、本来就在目标状态。
 * 三者混成一团时「已启用 0 个」既看不出是数据过期还是已经是对的，前端就没法给对提示。
 */
export function summarizeBatchStatus(r: {
  updated: number;
  skipped: readonly { reason: string }[];
}): BatchStatusSummary {
  const missing = r.skipped.filter((s) => s.reason === BATCH_SKIP_REASON.MISSING).length;
  return { updated: r.updated, missing, already: r.skipped.length - missing };
}

/**
 * 批量操作跳过项提示（按原因分组）。
 * 跳过项可能混有多种原因，不能只取 skipped[0].reason 拼到全部名称前，
 * 否则「被引用」的原因会被安到「不存在」的条目上（提示语义错误）。
 *
 * 分组键优先用服务端的 reasonCode（档案域 missing/referenced、商品域四值），展示文案仍取 reason：
 * 前者是稳定分类，后者是给人看的说明。只按 reason 文本分组时，任何一处把计数
 * 写进 reason（「已被 7 个商品引用」「已被 3 个商品引用」…）都会把一组拆成几十段，
 * 一次批量删 200 行就拼出几十段 toast。
 *
 * 分组数也要封顶：超出部分只报组数。
 */
export function formatBatchSkipped(skipped: SkippedItem[], maxPerGroup = 3, maxGroups = 3): string {
  const groups = new Map<string, { reason: string; names: string[] }>();
  for (const item of skipped) {
    const key = item.reasonCode ?? item.reason;
    const group = groups.get(key);
    if (group) group.names.push(item.name);
    else groups.set(key, { reason: item.reason, names: [item.name] });
  }
  const entries = [...groups.values()];
  const shown = entries.slice(0, maxGroups).map(({ reason, names }) => {
    const preview = names.slice(0, maxPerGroup).join('、');
    const more = names.length > maxPerGroup ? ` 等 ${names.length} 个` : '';
    return `${preview}${more}${reason}`;
  });
  const rest = entries.length - shown.length;
  return rest > 0 ? `${shown.join('；')}；另有 ${rest} 类原因` : shown.join('；');
}
