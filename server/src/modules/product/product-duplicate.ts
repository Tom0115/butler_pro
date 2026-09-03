/**
 * 建档防重规范化与比对（REQUIREMENTS 3.1 / F5）：纯函数，无依赖，可单测。
 * 规范化：全角转半角、去所有空白、统一小写——"名称+规格+品牌"三键比对口径。
 */

/** 防重比对规范化：全角转半角、去空格、统一小写 */
export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .replace(/\u3000/g, ' ')
    // 全角 ASCII 区（！~）转半角
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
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

/**
 * 两级防重判定（3.1）：strong = 名称+规格+品牌全同；weak = 仅同名。
 * candidates 由调用方查询（启用商品），比对口径统一走 normalizeForDup。
 */
export function findDuplicates(
  candidates: DuplicateCandidate[],
  input: { name: string; spec: string; brandName: string },
): DuplicateCheckOutcome {
  const nName = normalizeForDup(input.name);
  const nSpec = normalizeForDup(input.spec);
  const nBrand = normalizeForDup(input.brandName);

  const strong: typeof candidates = [];
  const weak: typeof candidates = [];
  for (const c of candidates) {
    const cName = normalizeForDup(c.name);
    if (cName !== nName) continue;
    const sameSpecBrand =
      normalizeForDup(c.spec) === nSpec && normalizeForDup(c.brandName ?? '') === nBrand;
    if (sameSpecBrand) strong.push(c);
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
