import { buildSearchBag } from '../../../common/utils/search-forms.js';

// 品牌 search_text：仅名称
export function buildBrandSearchText(name: string): string {
  return buildSearchBag([name], 'full');
}
