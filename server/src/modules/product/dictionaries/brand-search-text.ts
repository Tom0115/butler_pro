import { buildFieldTokens, dedupeSubsumed } from '../../../common/utils/search-forms.js';

// 品牌 search_text：仅名称四形态
export function buildBrandSearchText(name: string): string {
  return dedupeSubsumed([name].flatMap(buildFieldTokens)).join(' ');
}
