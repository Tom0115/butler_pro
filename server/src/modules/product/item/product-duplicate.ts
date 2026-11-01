import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

/**
 * 建档防重规范化与比对（REQUIREMENTS 3.1 / D5）：纯函数，无依赖，可单测。
 * 规范化：剥不可见字符（与 requiredTextField 输入卫生同一字符集——存量老数据未清洗，
 * 比对侧同口径归一即可对上，无需迁移）、全角转半角、去所有空白、统一小写
 * ——"名称+规格+品牌"三键比对口径。全角折叠与剥除复用契约实现，口径见
 * docs/conventions/text.md（归一动作只许一处实现）。
 */

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';
  // 清洗规则只有一份（docs/conventions/text.md）：剥不可见 + 全角折半角复用契约里的
  // foldFullwidth，本函数只额外做「删掉全部空白 + 小写」——防重比对不在乎空白。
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
