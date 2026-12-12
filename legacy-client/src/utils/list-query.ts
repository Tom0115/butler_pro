// 列表查询参数公共片段（销售/退货/商品/收款/进货/盘点六页共用，导出复用同一口径）。
// 只收口三件反复出现的机械转换；字段映射各页保留——业务不同，硬合并会造出一个
// 谁都不敢改的万能工厂（比四份清楚的组装更难维护）。

/** 分页对：每个列表查询都会带 */
export function pageParams(page: number, pageSize: number): { page: number; pageSize: number } {
  return { page, pageSize };
}

/** 日期窗口 → dateFrom/dateTo；空窗口不产出键（契约两侧都是 .optional()，缺省更干净） */
export function dateWindowParams(
  range: readonly [string, string] | null | undefined,
): { dateFrom?: string; dateTo?: string } {
  if (!range) return {};
  return { dateFrom: range[0], dateTo: range[1] };
}

/** 文本筛选「空即不筛」：trim 后空串折成 undefined（空串会被服务端当关键字参与匹配） */
export function optionalText(v: string | null | undefined): string | undefined {
  const t = (v ?? '').trim();
  return t === '' ? undefined : t;
}
