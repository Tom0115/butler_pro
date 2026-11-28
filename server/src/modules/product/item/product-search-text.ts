import { buildSearchBag } from '../../../common/utils/search-forms.js';

// 商品 search_text：名称 + 编码 + 规格 + 别名（全量拼音）
export function buildProductSearchText(parts: {
  name: string;
  code: string;
  spec?: string | null;
  aliases?: string[];
}): string {
  return buildSearchBag([parts.name, parts.code, parts.spec, ...(parts.aliases ?? [])], 'full');
}
