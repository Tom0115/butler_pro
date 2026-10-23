// 「当前筛选全量」分页拉取的纯逻辑（列表导出共用）：不碰 Vue/reactivity，便于单测。
// 各页只负责提供 fetchPage（把 page/pageSize 喂给自家接口并归一成 { rows, total }）。
//
// 语义（与重构前五处内联实现逐条等价）：
// ① 首屏先取第 1 页，用它的 total 判空态/超限，避免白拉全量；
// ② 空态与超限都不返回任何行（调用方据此 toast 后 return）；
// ③ 未超限则按 Math.ceil(total / pageSize) 逐页续拉，避免多打一次空请求。

export const EXPORT_ROW_LIMIT = 5000;

export type CollectStatus = 'ok' | 'empty' | 'over-limit';

// F = 首屏响应的原文（对账单要用它的期初/期末/客户名拼表尾与文件名）
export interface CollectOutcome<T, F = unknown> {
  status: CollectStatus;
  total: number;
  rows: T[];
  first?: F;
}

export type FetchPage<T, F = unknown> = (
  page: number,
  pageSize: number,
) => Promise<{ rows: T[]; total: number; raw: F }>;

export async function collectAllPages<T, F = unknown>(
  fetchPage: FetchPage<T, F>,
  pageSize: number,
  limit: number = EXPORT_ROW_LIMIT,
): Promise<CollectOutcome<T, F>> {
  const first = await fetchPage(1, pageSize);
  if (first.total === 0) return { status: 'empty', total: 0, rows: [], first: first.raw };
  if (first.total > limit) {
    return { status: 'over-limit', total: first.total, rows: [], first: first.raw };
  }
  const rows = [...first.rows];
  const pages = Math.ceil(first.total / pageSize);
  for (let p = 2; p <= pages; p++) {
    rows.push(...(await fetchPage(p, pageSize)).rows);
  }
  return { status: 'ok', total: first.total, rows, first: first.raw };
}
