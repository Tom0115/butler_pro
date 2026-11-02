import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

// 建档防重规范化与比对（3.1 / D5，纯函数）：剥不可见字符 + 全角折半角（复用契约 foldFullwidth/stripInvisible，口径见 text.md）+ 删全部空白 + 小写，即「名称+规格+品牌」三键比对口径。

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';
  // 清洗只有一份：剥不可见 + 全角折半角复用契约，本函数只额外删空白并小写——防重比对不在乎空白
  return foldFullwidth(stripInvisible(s))
    .replace(/\s+/g, '')
    .toLowerCase();
}

export interface DuplicateCandidate {
  id: bigint | number;
  code: string;
  name: string;
  spec: string | null;
  brandName?: string | null;
}

export interface DuplicateCheckOutcome {
  level: 'none' | 'strong' | 'weak';
  items: Array<{
    id: number;
    code: string;
    name: string;
    spec: string | null;
    brandName: string | null;
  }>;
}

// 防重强判定键（导入防重索引用）：名称|规格|品牌 三键规范化拼接
export function dupKeyOf(name: string, spec: string | null, brandName: string | null): string {
  return `${normalizeForDup(name)}|${normalizeForDup(spec ?? '')}|${normalizeForDup(brandName ?? '')}`;
}

/**
 * 两级防重判定（3.1）：strong = 名称+规格+品牌全同；weak = 仅同名。
 * candidates 由调用方查询（启用商品），比对口径统一走 normalizeForDup / dupKeyOf。
 */
export function findDuplicates(
  candidates: DuplicateCandidate[],
  input: { name: string; spec: string; brandName: string },
): DuplicateCheckOutcome {
  const nName = normalizeForDup(input.name);
  const inputKey = dupKeyOf(input.name, input.spec, input.brandName);

  const strong: typeof candidates = [];
  const weak: typeof candidates = [];
  for (const c of candidates) {
    if (normalizeForDup(c.name) !== nName) continue;
    if (dupKeyOf(c.name, c.spec, c.brandName ?? null) === inputKey) strong.push(c);
    else weak.push(c);
  }

  const level = strong.length ? 'strong' : weak.length ? 'weak' : 'none';
  const hit = strong.length ? strong : weak;
  return {
    level,
    items: hit.map((c) => ({
      id: Number(c.id),
      code: c.code,
      name: c.name,
      spec: c.spec,
      brandName: c.brandName ?? null,
    })),
  };
}
