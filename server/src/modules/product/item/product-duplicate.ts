import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

// 商品唯一性键（3.1 / D5）：名称 + 规格 + 品牌 三元组规范化后拼成一列落库（products.dup_key），唯一性由数据库唯一索引兜住（2026-11-02 起）。
// 历史：这里曾是「拉全量启用商品到内存比对 + 两级提示（强/弱）+ confirmed 放行」——提示型防重是 check-then-act（违反铁律 13），且随目录线性变慢、提示疲劳后形同虚设；改为硬约束后只剩「怎么算键」这一件事。

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';
  // 清洗只有一份：剥不可见 + 全角折半角复用契约，本函数只额外删空白并小写——防重比对不在乎空白
  return foldFullwidth(stripInvisible(s))
    .replace(/\s+/g, '')
    .toLowerCase();
}

// 键分隔符用 \u0001：stripInvisible 会剥掉 \u0000-\u001F，所以它不可能出现在任何一段里——不必再做长度前缀也不会拼串歧义（"a|b"+"c" 与 "a"+"b|c" 曾经会撞）。
export const DUP_SEPARATOR = '\u0001';

// 品牌按 id 参与（不按品牌名）：品牌改名天然不失效，合并只需重算受影响行——若把品牌名拼进键，改名就得全表重算（坑 128 的老路）。
export function dupKeyOf(
  name: string,
  spec: string | null | undefined,
  brandId: number | bigint | null | undefined,
): string {
  return `${normalizeForDup(name)}${DUP_SEPARATOR}${normalizeForDup(spec ?? '')}${DUP_SEPARATOR}${brandId != null ? String(brandId) : ''}`;
}
