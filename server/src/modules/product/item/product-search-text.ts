import { buildFieldTokens, dedupeSubsumed } from '../../../common/utils/search-forms.js';

// 商品 search_text：code/name/别名/spec 逐字段四形态 + 全局子串裁剪（别名是名称子串时整组消失，品牌不进本字段）
export function buildProductSearchText(parts: {
  name: string;
  code: string;
  spec?: string | null;
  aliases?: string[];
}): string {
  return dedupeSubsumed(
    [parts.code, parts.name, ...(parts.aliases ?? []), parts.spec ?? ''].flatMap(buildFieldTokens),
  ).join(' ');
}
