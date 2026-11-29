import { buildFieldTokens, dedupeSubsumed } from '../../common/utils/search-forms.js';

// 客户 search_text：名称 + 联系人 + 电话逐字段四形态 + 子串裁剪
export function buildCustomerSearchText(parts: {
  name: string;
  contact?: string | null;
  phone?: string | null;
}): string {
  return dedupeSubsumed(
    [parts.name, parts.contact ?? '', parts.phone ?? ''].flatMap(buildFieldTokens),
  ).join(' ');
}
