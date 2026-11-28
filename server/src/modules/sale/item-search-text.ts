import { buildSearchBag } from '../../common/utils/search-forms.js';

// 行项目 search_text：名称/编码/规格/品牌名/别名/单位（首字母模式，省体积）
export function buildItemSearchText(parts: {
  name: string;
  code?: string | null;
  spec?: string | null;
  brandName?: string | null;
  aliases?: string[];
  unit?: string | null;
}): string {
  return buildSearchBag(
    [parts.name, parts.code, parts.spec, parts.brandName, ...(parts.aliases ?? []), parts.unit],
    'initials',
  );
}

// 别名拆分：按半角/全角逗号切、去空白项
export function splitAliasText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
