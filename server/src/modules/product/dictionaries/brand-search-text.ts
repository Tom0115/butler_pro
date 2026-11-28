import { buildSearchBag } from '../../../common/utils/search-text.js';

// 品牌 search_text：仅名称
export function buildBrandSearchText(name: string): string {
  return buildSearchBag([name], 'full');
}
