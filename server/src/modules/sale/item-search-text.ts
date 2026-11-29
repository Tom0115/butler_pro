import { buildFieldTokens, dedupeSubsumed } from '../../common/utils/search-forms.js';

// 行项目 search_text：「过去的商品 blob」+ 快照品牌——编码/名称/别名/规格/品牌名逐字段四形态 + 子串裁剪；单位是属性非身份，不进词
export function buildItemSearchText(parts: {
  name: string;
  code?: string | null;
  spec?: string | null;
  brandName?: string | null;
  aliases?: string[];
}): string {
  return dedupeSubsumed(
    [parts.code ?? '', parts.name, ...(parts.aliases ?? []), parts.spec ?? '', parts.brandName ?? ''].flatMap(
      buildFieldTokens,
    ),
  ).join(' ');
}

// 别名拆分：按半角/全角逗号切、去空白项
export function splitAliasText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
