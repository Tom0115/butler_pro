import type { SelectOption } from 'naive-ui';

/**
 * 品牌下拉本地过滤（2026-10-30 拼音/首字母搜索）：
 * brandOptions 每项带 searchText（名称+拼音全拼+首字母，小写空格分隔），
 * NSelect 的 filterable 只按 label 匹配；这里把 searchText 一起纳入，输入 gongniu / gn 都能命中。
 *
 * 只做 contains，不做多音字/模糊音/同义词——与后端 brandKeywordWhere 同口径。
 * 传入的 option 是 NSelect 的选项对象，searchText 通过索引签名取 unknown 后收窄。
 */
export function filterBrandOption(pattern: string, option: SelectOption): boolean {
  const term = pattern.trim().toLowerCase();
  if (!term) return true;
  const token = typeof option.searchText === 'string' ? option.searchText.toLowerCase() : '';
  const label = typeof option.label === 'string' ? option.label.toLowerCase() : '';
  return token.includes(term) || label.includes(term);
}
